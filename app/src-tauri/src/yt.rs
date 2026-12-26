//! YouTube in the desktop app. Pages on tauri://localhost send YouTube no Referer and it refuses (error 153),
//! so each YouTube player is a child webview laid over a placeholder in its owner page, its page (yt.html)
//! loaded with WKWebView loadHTMLString:baseURL: under an https origin. That page gets no IPC permission:
//! the owner page drives it with these commands and reads its state from the eval result.
//! Desktop only (child webviews need tauri "unstable"); phones load pages over http and embed YouTube directly.
use tauri::{Manager, Runtime, Webview};

/// Players are named "<owner webview label>-yt-<n>"; a page can only reach its own.
fn own<R: Runtime>(owner: &Webview<R>, label: &str) -> Result<(), String> {
  let n = label.strip_prefix(owner.label()).and_then(|s| s.strip_prefix("-yt-"));
  match n {
    Some(n) if !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()) => Ok(()),
    _ => Err(format!("bad player label {label}")),
  }
}

fn player<R: Runtime>(owner: &Webview<R>, label: &str) -> Result<Webview<R>, String> {
  own(owner, label)?;
  owner.app_handle().get_webview(label).ok_or_else(|| "player closed".into())
}

fn is_video_id(id: &str) -> bool {
  id.len() == 11 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// A (re)loading page starts with no players: close the ones it left.
pub fn close_players<R: Runtime>(owner: &Webview<R>) {
  let prefix = format!("{}-yt-", owner.label());
  for w in owner.window().webviews().into_iter().filter(|w| w.label().starts_with(&prefix)) {
    let _ = w.close();
  }
}

// async: add_child and eval_with_callback wait on the main thread, where sync commands run.
#[tauri::command]
pub async fn yt_open<R: Runtime>(webview: Webview<R>, label: String, id: String) -> Result<(), String> {
  own(&webview, &label)?;
  if !is_video_id(&id) {
    return Err("yt.badUrl".into()); // a key of the page's dictionary (src/i18n.js)
  }
  #[cfg(target_os = "macos")]
  {
    use std::sync::{
      Arc,
      atomic::{AtomicBool, Ordering},
    };
    use tauri::{LogicalPosition, LogicalSize, WebviewBuilder, WebviewUrl};
    const BASE: &str = "https://kr.gpview.app/";
    if let Some(old) = webview.app_handle().get_webview(&label) {
      let _ = old.close();
    }
    // Only our loadHTMLString may land on the https origin; the real site never loads in a player.
    let first = Arc::new(AtomicBool::new(true));
    let builder = WebviewBuilder::new(&label, WebviewUrl::External("about:blank".parse().unwrap()))
      .on_navigation(move |url| url.host_str() != Some("kr.gpview.app") || first.swap(false, Ordering::SeqCst));
    let child = webview
      .window()
      .add_child(builder, LogicalPosition::new(0., 0.), LogicalSize::new(1., 1.))
      .map_err(|e| e.to_string())?;
    let _ = child.hide(); // shown by yt_place once the owner knows where
    let html = include_str!("yt.html").replace("__ID__", &id); // id checked above: [A-Za-z0-9_-]
    child
      .with_webview(move |w| unsafe {
        use objc2_foundation::{NSString, NSURL};
        let wk = &*w.inner().cast::<objc2_web_kit::WKWebView>();
        let base = NSURL::URLWithString(&NSString::from_str(BASE));
        wk.loadHTMLString_baseURL(&NSString::from_str(&html), base.as_deref());
      })
      .map_err(|e| e.to_string())
  }
  #[cfg(not(target_os = "macos"))]
  Err("yt.app153".into())
}

/// rect: [x, y, width, height] in the owner page's CSS pixels; None hides the player.
#[tauri::command]
pub async fn yt_place<R: Runtime>(webview: Webview<R>, label: String, rect: Option<[f64; 4]>) -> Result<(), String> {
  let p = player(&webview, &label)?;
  // rect is in page coordinates; the child goes in window coordinates. The owner's view may span the title bar
  // with its page laid out below it (safe area): offset by both.
  let scale = webview.window().scale_factor().map_err(|e| e.to_string())?;
  let mut at = webview.position().map_err(|e| e.to_string())?.to_logical::<f64>(scale);
  #[cfg(target_os = "macos")]
  {
    let (tx, mut rx) = tauri::async_runtime::channel(1);
    webview
      .with_webview(move |w| {
        let i = unsafe { &*w.inner().cast::<objc2_web_kit::WKWebView>() }.safeAreaInsets();
        let _ = tx.try_send((i.left, i.top));
      })
      .map_err(|e| e.to_string())?;
    let (left, top) = rx.recv().await.unwrap_or_default();
    at.x += left;
    at.y += top;
  }
  let r = match rect {
    Some([x, y, w, h]) => p
      .set_position(tauri::LogicalPosition::new(at.x + x, at.y + y))
      .and_then(|_| p.set_size(tauri::LogicalSize::new(w, h)))
      .and_then(|_| p.show()),
    None => p.hide(),
  };
  r.map_err(|e| e.to_string())
}

/// Runs one command ({op: play|pause|seek|rate|poll, ...}) in the player page; returns its state.
#[tauri::command]
pub async fn yt_cmd<R: Runtime>(webview: Webview<R>, label: String, cmd: serde_json::Value) -> Result<serde_json::Value, String> {
  let p = player(&webview, &label)?;
  let (tx, mut rx) = tauri::async_runtime::channel(1);
  // The page answers a JSON string (a plain object with NaN would not convert); null before it has loaded.
  p.eval_with_callback(format!("window.ytCmd ? ytCmd({cmd}) : null"), move |r| {
    let _ = tx.try_send(r);
  })
  .map_err(|e| e.to_string())?;
  let r = rx.recv().await.ok_or("player closed")?;
  let state = serde_json::from_str::<String>(&r).ok().and_then(|s| serde_json::from_str(&s).ok());
  Ok(state.unwrap_or(serde_json::Value::Null))
}

#[tauri::command]
pub async fn yt_close<R: Runtime>(webview: Webview<R>, label: String) -> Result<(), String> {
  player(&webview, &label)?.close().map_err(|e| e.to_string())
}

/// A click on the player gives it keyboard focus: hand it back to the owner page (its shortcuts).
#[tauri::command]
pub async fn yt_focus<R: Runtime>(webview: Webview<R>) -> Result<(), String> {
  webview.set_focus().map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
  #[test]
  fn video_ids() {
    assert!(super::is_video_id("dQw4w9WgXcQ"));
    assert!(super::is_video_id("a-b_c012345"));
    assert!(!super::is_video_id("dQw4w9WgXc"));
    assert!(!super::is_video_id("dQw4w9WgX'Q"));
    assert!(!super::is_video_id("dQw4w9WgXc</"));
  }
}
