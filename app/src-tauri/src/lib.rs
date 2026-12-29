use std::{path::PathBuf, sync::Mutex};
use tauri::{AppHandle, Emitter, Manager};

mod presets;
mod soundfonts;
#[cfg(desktop)]
mod yt;

const EXTS: &[&str] = &["gp", "gp3", "gp4", "gp5", "gpx", "musicxml", "xml"];

#[derive(serde::Serialize)]
struct OpenedFile {
  name: String,
  path: String, // a preset keeps it to reopen the score later
  // shortcut: bytes cross IPC as a JSON number array (~4x size); fine for score files, switch to ipc::Response if files get large.
  bytes: Vec<u8>,
}

/// Files opened natively (menu, Finder, argv) wait here until the page pulls them,
/// so a file opened before the page has loaded is not lost.
#[derive(Default)]
struct Pending(Mutex<Vec<OpenedFile>>);

#[cfg_attr(target_os = "android", allow(dead_code))] // Android has no argv/Opened file entry yet
fn is_score(p: &PathBuf) -> bool {
  p.is_file()
    && p.extension()
      .and_then(|e| e.to_str())
      .is_some_and(|e| EXTS.contains(&e.to_ascii_lowercase().as_str()))
}

#[cfg_attr(target_os = "android", allow(dead_code))]
fn read_file(path: &PathBuf) -> std::io::Result<OpenedFile> {
  let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
  // iOS: no path, so the page keeps the bytes: the app's folder moves with every update and an opened file is a passing copy.
  let kept = if cfg!(target_os = "ios") { String::new() } else { path.to_string_lossy().into_owned() };
  Ok(OpenedFile { name, path: kept, bytes: std::fs::read(path)? })
}

/// iPhone/iPad: scores the user put in the app's folder over the cable (Finder, iTunes, Apple Devices; UIFileSharingEnabled).
/// shortcut: top folder only, walk the subfolders when people ask for them.
#[cfg(target_os = "ios")]
#[tauri::command]
fn shared_scores(app: AppHandle) -> Result<Vec<String>, String> {
  let dir = app.path().document_dir().map_err(|e| e.to_string())?;
  let mut names: Vec<String> = std::fs::read_dir(dir)
    .map_err(|e| e.to_string())?
    .flatten()
    .filter(|e| is_score(&e.path()))
    .map(|e| e.file_name().to_string_lossy().into_owned())
    .collect();
  names.sort_by_key(|n| n.to_lowercase());
  Ok(names)
}

/// One of shared_scores, by its name (a plain file name: nothing outside that folder).
#[cfg(target_os = "ios")]
#[tauri::command]
fn shared_score(app: AppHandle, name: String) -> Result<OpenedFile, String> {
  let path = app.path().document_dir().map_err(|e| e.to_string())?.join(&name);
  if path.file_name() != Some(name.as_ref()) || !is_score(&path) {
    return Err(format!("not a score file: {name}"));
  }
  read_file(&path).map_err(|e| e.to_string())
}

#[cfg_attr(target_os = "android", allow(dead_code))]
fn queue(app: &AppHandle, path: PathBuf) {
  let path = std::path::absolute(&path).unwrap_or(path); // argv may be relative; presets need the full path
  match read_file(&path) {
    Ok(f) => {
      // iOS copies a file opened from another app into Documents/Inbox and leaves the copy to us.
      #[cfg(target_os = "ios")]
      if path.parent().is_some_and(|p| p.ends_with("Documents/Inbox")) { // not compared whole: /var and /private/var are the same
        let _ = std::fs::remove_file(&path);
      }
      app.state::<Pending>().0.lock().unwrap().push(f);
      let _ = app.emit("open-file", ());
    }
    Err(e) => log::error!("cannot read {}: {e}", path.display()),
  }
}

#[tauri::command]
fn take_files(state: tauri::State<Pending>) -> Vec<OpenedFile> {
  std::mem::take(&mut *state.0.lock().unwrap())
}

/// A preset's score, by its path. Score files only: the page must not read arbitrary files through this.
#[cfg(desktop)]
#[tauri::command]
fn read_score(path: String) -> Result<OpenedFile, String> {
  let path = PathBuf::from(path);
  if !is_score(&path) {
    return Err(format!("not a score file: {}", path.display()));
  }
  read_file(&path).map_err(|e| e.to_string())
}

/// Android: a preset's score by its content:// URI (read grant persisted when picked). Bytes come as base64.
#[cfg(target_os = "android")]
#[tauri::command]
async fn read_score(app: AppHandle, path: String) -> Result<serde_json::Value, String> {
  if !path.starts_with("content://") {
    return Err(format!("not a content URI: {path}"));
  }
  app.state::<tauri_plugin_picker::Picker<tauri::Wry>>().read(path).await
}

/// Android "파일 열기": the system document picker, so the score keeps a URI a preset can reopen. null: cancelled.
#[cfg(target_os = "android")]
#[tauri::command]
async fn pick_score(app: AppHandle) -> Result<serde_json::Value, String> {
  app.state::<tauri_plugin_picker::Picker<tauri::Wry>>().pick().await
}

/// The page's open buttons use the native dialog too, so the score's path is known.
#[cfg(desktop)]
#[tauri::command]
fn open_score(app: AppHandle) {
  open_dialog(&app);
}

/// 인쇄: the OS print dialog for the calling page (its @media print shows only the print copy, app.js printScore).
/// macOS: WKWebView printOperation (window.print() does nothing there), "print-done" to the page when the sheet closes;
/// Windows: wry runs window.print(); Linux: WebKitGTK dialog.
#[cfg(all(desktop, not(target_os = "macos")))]
#[tauri::command]
fn print_page(webview: tauri::Webview) -> Result<(), String> {
  webview.print().map_err(|e| e.to_string())
}

#[cfg(target_os = "macos")]
#[tauri::command]
fn print_page(webview: tauri::Webview) -> Result<(), String> {
  use objc2::{MainThreadMarker, msg_send, rc::Retained, sel};
  use objc2_app_kit::{NSPrintInfo, NSPrintingPaginationMode};
  use objc2_foundation::NSCopying;
  let page = webview.clone();
  webview
    .with_webview(move |w| unsafe {
      let Some(mtm) = MainThreadMarker::new() else { return };
      let wk = &*w.inner().cast::<objc2_web_kit::WKWebView>();
      let Some(window) = wk.window() else { return };
      // wry's print() uses margins 0 (edge to edge); 12 mm like style.css @page, which WKWebView also honours (no stacking: measured).
      let info = NSPrintInfo::sharedPrintInfo().copy();
      let mm12 = 12.0 / 25.4 * 72.0;
      info.setTopMargin(mm12);
      info.setBottomMargin(mm12);
      info.setLeftMargin(mm12);
      info.setRightMargin(mm12);
      info.setHorizontalPagination(NSPrintingPaginationMode::Fit);
      info.setVerticalPagination(NSPrintingPaginationMode::Automatic);
      info.setHorizontallyCentered(true);
      info.setVerticallyCentered(false);
      let op = wk.printOperationWithPrintInfo(&info);
      if let Some(v) = op.view() {
        v.setFrame(wk.bounds()); // the print view comes with a zero frame, which prints blank on some macOS versions
      }
      op.setShowsPrintPanel(true);
      op.setShowsProgressPanel(true);
      // AppKit does not retain the delegate: it lives here until the next print replaces it.
      let done = mtm.alloc::<PrintDone>().set_ivars(page);
      let done: Retained<PrintDone> = msg_send![super(done), init];
      op.runOperationModalForWindow_delegate_didRunSelector_contextInfo(
        &window,
        Some(&done),
        Some(sel!(printOperationDidRun:success:contextInfo:)),
        std::ptr::null_mut(),
      );
      PRINT_DONE.with(|d| d.replace(Some(done)));
    })
    .map_err(|e| e.to_string())
}

#[cfg(target_os = "macos")]
thread_local!(static PRINT_DONE: std::cell::RefCell<Option<objc2::rc::Retained<PrintDone>>> = const { std::cell::RefCell::new(None) });

#[cfg(target_os = "macos")]
objc2::define_class!(
  /// Print sheet closed (printed or cancelled): the page drops its print copy (app.js printScore).
  #[unsafe(super(objc2_foundation::NSObject))]
  #[thread_kind = objc2::MainThreadOnly]
  #[ivars = tauri::Webview]
  struct PrintDone;

  impl PrintDone {
    #[unsafe(method(printOperationDidRun:success:contextInfo:))]
    fn did_run(&self, _op: &objc2_app_kit::NSPrintOperation, _ok: objc2::runtime::Bool, _ctx: *mut std::ffi::c_void) {
      let page = objc2::DefinedClass::ivars(self);
      let _ = page.emit_to(page.label(), "print-done", ());
    }
  }
);

/// Pop-out windows opened by the page (app.js): the video, the metronome, the tuner.
#[cfg(desktop)]
const POPS: [&str; 3] = ["video", "metro", "tuner"];

/// The page's languages (src/i18n.js LANGS), in this order in every tr() table.
#[cfg(desktop)]
const LANGS: [&str; 8] = ["ko", "en", "es", "ja", "zh-Hans", "zh-Hant", "de", "fr"];

/// Language of the menu, window titles and dialogs: 0 not told yet (the OS's), else its LANGS index + 1 (set_lang).
#[cfg(desktop)]
static LANG: std::sync::atomic::AtomicU8 = std::sync::atomic::AtomicU8::new(0);

/// The language in effect, as a LANGS index.
#[cfg(desktop)]
fn lang_now() -> usize {
  match LANG.load(std::sync::atomic::Ordering::Relaxed) {
    0 => os_lang(),
    n => n as usize - 1,
  }
}

/// Text by that language: one per LANGS entry.
#[cfg(desktop)]
pub(crate) fn tr(t: [&'static str; 8]) -> &'static str {
  t[lang_now()]
}

/// Same rule as the page's 'system' (src/i18n.js langOf): a language tag -> LANGS index, English when not one of them.
#[cfg(desktop)]
fn lang_index(tag: &str) -> usize {
  let s = tag.to_lowercase().replace('_', "-");
  let s = s.split('.').next().unwrap_or(""); // Linux: "zh_TW.UTF-8"
  if s == "zh" || s.starts_with("zh-") {
    let hant = ["zh-hant", "zh-tw", "zh-hk", "zh-mo"].iter().any(|p| s == *p || s.starts_with(&format!("{p}-"))) || s.contains("-hant");
    return if hant { 5 } else { 4 };
  }
  let base = s.split('-').next().unwrap_or("");
  LANGS.iter().position(|l| *l == base).unwrap_or(1)
}

#[cfg(desktop)]
fn os_lang() -> usize {
  #[cfg(target_os = "macos")]
  return objc2_foundation::NSLocale::preferredLanguages().firstObject().map_or(1, |l| lang_index(&l.to_string()));
  #[cfg(windows)]
  {
    #[link(name = "kernel32")]
    unsafe extern "system" {
      fn GetUserDefaultUILanguage() -> u16;
    }
    let id = unsafe { GetUserDefaultUILanguage() };
    // primary language ids (LANG_*): ko, en, es, ja, zh, de, fr; Chinese: Taiwan/Hong Kong/Macau/Hant ids -> Traditional
    return match id & 0x3ff {
      0x12 => 0,
      0x0a => 2,
      0x11 => 3,
      0x04 if [0x0404, 0x0c04, 0x1404, 0x7c04].contains(&id) => 5,
      0x04 => 4,
      0x07 => 6,
      0x0c => 7,
      _ => 1,
    };
  }
  #[allow(unreachable_code)]
  ["LC_ALL", "LC_MESSAGES", "LANG"].iter().find_map(|k| std::env::var(k).ok().filter(|v| !v.is_empty())).map_or(1, |v| lang_index(&v))
}

/// The page's language (a LANGS entry, at load and on change): menu and window titles follow without a restart.
#[cfg(desktop)]
#[tauri::command]
fn set_lang(app: AppHandle, lang: String) -> Result<(), String> {
  #[cfg(target_os = "macos")]
  let was = lang_now();
  let now = LANGS.iter().position(|l| *l == lang).unwrap_or(1);
  LANG.store(now as u8 + 1, std::sync::atomic::Ordering::Relaxed);
  #[cfg(target_os = "macos")]
  if was != now {
    app.set_menu(build_menu(&app).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
  }
  for (label, title) in [
    ("main", "ScoreDeck"),
    ("video", tr(["ScoreDeck — 영상", "ScoreDeck — Video", "ScoreDeck — Vídeo", "ScoreDeck — 動画", "ScoreDeck — 视频", "ScoreDeck — 影片", "ScoreDeck — Video", "ScoreDeck — Vidéo"])),
    ("metro", tr(["ScoreDeck — 메트로놈", "ScoreDeck — Metronome", "ScoreDeck — Metrónomo", "ScoreDeck — メトロノーム", "ScoreDeck — 节拍器", "ScoreDeck — 節拍器", "ScoreDeck — Metronom", "ScoreDeck — Métronome"])),
    ("tuner", tr(["ScoreDeck — 튜너", "ScoreDeck — Tuner", "ScoreDeck — Afinador", "ScoreDeck — チューナー", "ScoreDeck — 调音器", "ScoreDeck — 調音器", "ScoreDeck — Stimmgerät", "ScoreDeck — Accordeur"])),
  ] {
    if let Some(w) = app.get_window(label) {
      let _ = w.set_title(title);
    }
  }
  Ok(())
}

// Only macOS has a menu (system bar: Cmd+Q, Cmd+C/V/X/A); Windows/Linux handle shortcuts in the page.
#[cfg(target_os = "macos")]
fn build_menu(app: &AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
  use tauri::menu::{MenuBuilder, MenuItemBuilder, SubmenuBuilder};
  let open = MenuItemBuilder::with_id("open", tr(["열기…", "Open…", "Abrir…", "開く…", "打开…", "打開…", "Öffnen…", "Ouvrir…"])).accelerator("CmdOrCtrl+O").build(app)?;
  // The page opens its settings dialog on "open-settings".
  let settings = MenuItemBuilder::with_id("settings", tr(["설정…", "Settings…", "Ajustes…", "設定…", "设置…", "設定…", "Einstellungen…", "Réglages…"])).accelerator("CmdOrCtrl+,").build(app)?;
  // The page prints the open score on "print" (nothing open: it ignores it).
  let print = MenuItemBuilder::with_id("print", tr(["인쇄…", "Print…", "Imprimir…", "プリント…", "打印…", "列印…", "Drucken…", "Imprimer…"])).accelerator("CmdOrCtrl+P").build(app)?;
  let file = SubmenuBuilder::new(app, tr(["파일", "File", "Archivo", "ファイル", "文件", "檔案", "Ablage", "Fichier"])).item(&open).separator().item(&print).separator().close_window().build()?;
  let edit = SubmenuBuilder::new(app, tr(["편집", "Edit", "Edición", "編集", "编辑", "編輯", "Bearbeiten", "Édition"]))
    .undo().redo().separator().cut().copy().paste().select_all()
    .build()?;
  let view = SubmenuBuilder::new(app, tr(["보기", "View", "Visualización", "表示", "显示", "顯示方式", "Darstellung", "Présentation"])).fullscreen().build()?;
  let window = SubmenuBuilder::new(app, tr(["창", "Window", "Ventana", "ウインドウ", "窗口", "視窗", "Fenster", "Fenêtre"])).minimize().maximize().build()?;
  let app_menu = SubmenuBuilder::new(app, "ScoreDeck")
    .about(None).separator().item(&settings).separator().services().separator()
    .hide().hide_others().show_all().separator().quit()
    .build()?;
  MenuBuilder::new(app).items(&[&app_menu, &file, &edit, &view, &window]).build()
}

#[cfg(desktop)]
fn open_dialog(app: &AppHandle) {
  use tauri_plugin_dialog::DialogExt;
  let handle = app.clone();
  app.dialog().file().add_filter("Guitar Pro · MusicXML", EXTS).pick_file(move |p| {
    if let Some(path) = p.and_then(|p| p.into_path().ok()) {
      queue(&handle, path);
    }
  });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  #[allow(unused_mut)] // only reassigned on desktop and Android
  let mut builder = tauri::Builder::default()
    .manage(Pending::default())
    .plugin(tauri_plugin_opener::init())
    .invoke_handler(tauri::generate_handler![
      take_files,
      presets::presets_list,
      presets::preset_save,
      presets::preset_remove,
      #[cfg(desktop)]
      presets::presets_open_dir,
      #[cfg(desktop)]
      presets::presets_export_all,
      soundfonts::soundfont_list,
      soundfonts::soundfont_write,
      soundfonts::soundfont_remove,
      soundfonts::soundfont_download,
      soundfonts::soundfont_cancel,
      #[cfg(desktop)]
      presets::preset_export,
      #[cfg(desktop)]
      presets::preset_import,
      #[cfg(any(desktop, target_os = "android"))]
      read_score,
      #[cfg(desktop)]
      open_score,
      #[cfg(desktop)]
      set_lang,
      #[cfg(desktop)]
      print_page,
      #[cfg(target_os = "android")]
      pick_score,
      #[cfg(target_os = "ios")]
      shared_scores,
      #[cfg(target_os = "ios")]
      shared_score,
      #[cfg(desktop)]
      yt::yt_open,
      #[cfg(desktop)]
      yt::yt_place,
      #[cfg(desktop)]
      yt::yt_cmd,
      #[cfg(desktop)]
      yt::yt_close,
      #[cfg(desktop)]
      yt::yt_focus
    ]);

  // Must be the first plugin: a second launch (file double-clicked while running) exits and
  // forwards its argv here, so the file opens in the existing window.
  #[cfg(any(target_os = "windows", target_os = "linux"))]
  {
    builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
      for path in argv.into_iter().skip(1).map(|a| PathBuf::from(&cwd).join(a)).filter(is_score) {
        queue(app, path);
      }
      if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.set_focus();
      }
    }));
  }

  #[cfg(target_os = "android")]
  {
    builder = builder.plugin(tauri_plugin_picker::init());
  }

  #[cfg(desktop)]
  {
    builder = builder
      .plugin(tauri_plugin_dialog::init())
      .plugin(tauri_plugin_persisted_scope::init())
      // Remembers window position/size (and maximized/fullscreen) across launches.
      // The pop-out windows (video, metronome, tuner) restore themselves below, without full screen.
      .plugin({
        let mut b = tauri_plugin_window_state::Builder::default();
        for label in POPS {
          b = b.skip_initial_state(label);
        }
        b.build()
      })
      // The pop-out windows open hidden (app.js): put them where they were last, then show them.
      .on_page_load(|webview, payload| {
        use tauri_plugin_window_state::{StateFlags, WindowExt};
        if payload.event() == tauri::webview::PageLoadEvent::Started {
          yt::close_players(webview);
        }
        if POPS.contains(&webview.label()) && payload.event() == tauri::webview::PageLoadEvent::Started {
          let w = webview.window();
          let _ = w.restore_state(StateFlags::all() - StateFlags::FULLSCREEN);
          let _ = w.show();
        }
      })
      // The pop-out windows belong to the main window: they go when the main window goes.
      .on_window_event(|w, e| match e {
        tauri::WindowEvent::Destroyed if w.label() == "main" => {
          for label in POPS {
            if let Some(v) = w.app_handle().get_window(label) { // a window with a YouTube child webview is no "webview window"
              let _ = v.close();
            }
          }
        }
        // Tauri takes OS file drops (the page gets no files): open the first score, with its path.
        tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) if w.label() == "main" => {
          if let Some(p) = paths.iter().find(|p| is_score(p)) {
            queue(w.app_handle(), p.clone());
          }
        }
        // Closed in full screen: leave it first, so the size saved is the window's, not the screen's.
        tauri::WindowEvent::CloseRequested { api, .. } if w.label() == "video" && w.is_fullscreen().unwrap_or(false) => {
          api.prevent_close();
          let _ = w.set_fullscreen(false);
          let w = w.clone();
          std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(900)); // macOS full-screen exit animation
            let _ = w.close();
          });
        }
        _ => {}
      });
    #[cfg(target_os = "macos")]
    {
      builder = builder.menu(build_menu).on_menu_event(|app, e| match e.id().as_ref() {
        "open" => open_dialog(app),
        "settings" => {
          let _ = app.emit_to("main", "open-settings", ());
        }
        "print" => {
          let _ = app.emit_to("main", "print", ());
        }
        _ => {}
      });
    }
  }

  builder
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      // Behind the page until it paints: the launch screen's color (Assets.xcassets), not wry's white/black.
      #[cfg(target_os = "ios")]
      if let Some(w) = app.get_webview_window("main") {
        w.with_webview(|wv| {
          let view = unsafe { &*(wv.inner() as *const objc2_ui_kit::UIView) }; // a WKWebView
          let color = objc2_ui_kit::UIColor::colorNamed(objc2_foundation::ns_string!("LaunchBackground"));
          view.setBackgroundColor(color.as_deref());
          if let Some(parent) = view.superview() {
            parent.setBackgroundColor(color.as_deref());
          }
        })?;
      }
      // Windows/Linux pass the file on the command line (macOS uses RunEvent::Opened).
      #[cfg(desktop)]
      for path in std::env::args_os().skip(1).map(PathBuf::from).filter(is_score) {
        queue(app.handle(), path);
      }
      Ok(())
    })
    .build(tauri::generate_context!())
    .expect("error while building tauri application")
    .run(|_app, _event| {
      #[cfg(any(target_os = "macos", target_os = "ios"))]
      if let tauri::RunEvent::Opened { urls } = _event {
        for path in urls.into_iter().filter_map(|u| u.to_file_path().ok()).filter(is_score) {
          queue(_app, path);
        }
      }
    });
}

#[cfg(all(test, desktop))]
mod tests {
  use super::lang_index;

  #[test]
  fn os_language_tags() {
    for (tag, want) in [
      ("ko-KR", "ko"), ("en-US", "en"), ("es-419", "es"), ("ja_JP.UTF-8", "ja"), ("de-AT", "de"), ("fr-CA", "fr"), ("pt-BR", "en"), ("kok", "en"), ("", "en"),
      ("zh-TW", "zh-Hant"), ("zh-Hant-HK", "zh-Hant"), ("zh_HK.UTF-8", "zh-Hant"), ("zh-MO", "zh-Hant"),
      ("zh", "zh-Hans"), ("zh-Hans-CN", "zh-Hans"), ("zh_CN.UTF-8", "zh-Hans"), ("zh-SG", "zh-Hans"),
    ] {
      assert_eq!(super::LANGS[lang_index(tag)], want, "{tag}");
    }
  }
}
