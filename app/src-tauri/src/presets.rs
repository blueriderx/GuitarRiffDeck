//! Presets as files: one pretty-printed `<id>.json` per preset (the page writes the JSON, src/recent.js).
use std::{path::PathBuf, sync::OnceLock};
use tauri::{AppHandle, Manager};

const EXT: &str = "json";
#[cfg(desktop)]
fn filter() -> &'static str {
  crate::tr(["GuitarRiffDeck 프리셋 (JSON)", "GuitarRiffDeck presets (JSON)", "Presets de GuitarRiffDeck (JSON)", "GuitarRiffDeck プリセット (JSON)", "GuitarRiffDeck 预设 (JSON)", "GuitarRiffDeck 預設集 (JSON)", "GuitarRiffDeck-Presets (JSON)", "Préréglages GuitarRiffDeck (JSON)"])
}
// src/media.js VIDEO_EXTS + AUDIO_EXTS: the only local files an imported preset may open to the page.
#[cfg(desktop)]
const MEDIA_EXTS: &[&str] = &["mp4", "m4v", "webm", "mov", "ogv", "mp3", "m4a", "aac", "ogg", "oga", "opus", "wav", "flac", "aiff", "aif"];

// Ids become file names: letters, digits, - and _ only (no separators, no "..").
fn valid_id(id: &str) -> bool {
  !id.is_empty() && id.len() <= 64 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn dir(app: &AppHandle) -> Result<PathBuf, String> {
  static DIR: OnceLock<PathBuf> = OnceLock::new();
  if let Some(d) = DIR.get() {
    return Ok(d.clone());
  }
  // Windows: next to the exe (carried along with a portable copy); a read-only install folder falls back to app data.
  #[cfg(windows)]
  if let Some(d) = std::env::current_exe().ok().and_then(|e| Some(e.parent()?.join("presets"))).filter(|d| writable(d)) {
    return Ok(DIR.get_or_init(|| d).clone());
  }
  let d = app.path().app_data_dir().map_err(|e| e.to_string())?.join("presets");
  std::fs::create_dir_all(&d).map_err(|e| e.to_string())?;
  Ok(DIR.get_or_init(|| d).clone())
}

#[cfg(windows)]
fn writable(d: &std::path::Path) -> bool {
  let probe = d.join(".write-test");
  std::fs::create_dir_all(d).is_ok() && std::fs::write(&probe, b"").is_ok() && std::fs::remove_file(&probe).is_ok()
}

fn file(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
  if !valid_id(id) {
    return Err(format!("bad preset id: {id}"));
  }
  Ok(dir(app)?.join(format!("{id}.{EXT}")))
}

/// [id, json] per preset file (the id is the file name); unreadable files are skipped.
#[tauri::command]
pub fn presets_list(app: AppHandle) -> Result<Vec<(String, String)>, String> {
  let mut out = vec![];
  for entry in std::fs::read_dir(dir(&app)?).map_err(|e| e.to_string())?.flatten() {
    let p = entry.path();
    let Some(id) = p.file_stem().and_then(|s| s.to_str()) else { continue };
    if p.extension().is_some_and(|x| x == EXT) && valid_id(id) {
      if let Ok(json) = std::fs::read_to_string(&p) {
        out.push((id.to_owned(), json));
      }
    }
  }
  Ok(out)
}

#[tauri::command]
pub fn preset_save(app: AppHandle, id: String, json: String) -> Result<(), String> {
  let path = file(&app, &id)?;
  // Write then rename: a crash mid-write leaves the old file, not half a preset.
  let tmp = path.with_extension("tmp");
  std::fs::write(&tmp, json).and_then(|_| std::fs::rename(&tmp, &path)).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn preset_remove(app: AppHandle, id: String) -> Result<(), String> {
  match std::fs::remove_file(file(&app, &id)?) {
    Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
    _ => Ok(()),
  }
}

/// "다른 곳에 저장…": false when the user cancels the save dialog.
#[cfg(desktop)]
#[tauri::command]
pub async fn preset_export(app: AppHandle, name: String, json: String) -> Result<bool, String> {
  use tauri_plugin_dialog::DialogExt;
  let Some(path) = app.dialog().file().add_filter(filter(), &[EXT]).set_file_name(name).blocking_save_file() else {
    return Ok(false);
  };
  std::fs::write(path.into_path().map_err(|e| e.to_string())?, json).map_err(|e| e.to_string())?;
  Ok(true)
}

/// "불러오기…": [file name, text] per picked file; the page checks each and saves it under a new id.
#[cfg(desktop)]
#[tauri::command]
pub async fn preset_import(app: AppHandle) -> Result<Vec<(String, String)>, String> {
  use tauri_plugin_dialog::DialogExt;
  let picked = app.dialog().file().add_filter(filter(), &[EXT]).blocking_pick_files().unwrap_or_default();
  let mut out = vec![];
  for path in picked.into_iter().filter_map(|p| p.into_path().ok()) {
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let json = std::fs::read_to_string(&path).unwrap_or_default(); // unreadable: the page lists it with the invalid ones
    allow_media(&app, &json);
    out.push((name, json));
  }
  Ok(out)
}

// Local media of an imported preset joins the asset scope as if picked in the dialog (persisted-scope keeps it).
#[cfg(desktop)]
fn allow_media(app: &AppHandle, json: &str) {
  let Ok(v) = serde_json::from_str::<serde_json::Value>(json) else { return };
  for s in v["sources"].as_array().into_iter().flatten() {
    let Some(path) = s["path"].as_str().map(std::path::Path::new) else { continue };
    // Existing media files only: an imported file must not open the rest of the disk to the page.
    let media = path.extension().and_then(|e| e.to_str()).is_some_and(|e| MEDIA_EXTS.contains(&e.to_ascii_lowercase().as_str()));
    if s["kind"] == "file" && media && path.is_file() {
      let _ = app.asset_protocol_scope().allow_file(path);
    }
  }
}

/// "프리셋 폴더 열기": the folder in the file manager.
#[cfg(desktop)]
#[tauri::command]
pub fn presets_open_dir(app: AppHandle) -> Result<(), String> {
  use tauri_plugin_opener::OpenerExt;
  app.opener().open_path(dir(&app)?.to_string_lossy(), None::<&str>).map_err(|e| e.to_string())
}

/// "프리셋 전체 내보내기…": every preset into a picked folder as "<title>.json"; None when the user cancels.
/// Existing files there are never overwritten: a taken name gets " (2)", " (3)", ….
#[cfg(desktop)]
#[tauri::command]
pub async fn presets_export_all(app: AppHandle) -> Result<Option<usize>, String> {
  use tauri_plugin_dialog::DialogExt;
  let Some(to) = app.dialog().file().blocking_pick_folder() else { return Ok(None) };
  let to = to.into_path().map_err(|e| e.to_string())?;
  let list = presets_list(app)?;
  for (id, json) in &list {
    let v: serde_json::Value = serde_json::from_str(json).unwrap_or_default();
    let score = v["score"]["name"].as_str().and_then(|n| std::path::Path::new(n).file_stem()?.to_str());
    let title = v["title"].as_str().filter(|t| !t.trim().is_empty()).or(score).unwrap_or(id);
    let base = file_name(title);
    let mut path = to.join(format!("{base}.{EXT}"));
    let mut i = 2;
    while path.exists() {
      path = to.join(format!("{base} ({i}).{EXT}"));
      i += 1;
    }
    std::fs::write(&path, json).map_err(|e| e.to_string())?;
  }
  Ok(Some(list.len()))
}

// A title as a file name on every OS: separators and reserved characters become "_".
// shortcut: Windows device names (CON, NUL, …) are not renamed, handle them if a user ever titles a preset so.
#[cfg_attr(not(desktop), allow(dead_code))]
fn file_name(title: &str) -> String {
  let s: String = title.chars().map(|c| if c.is_control() || r#"/\:*?"<>|"#.contains(c) { '_' } else { c }).take(80).collect();
  let s = s.trim().trim_end_matches(['.', ' ']);
  if s.is_empty() { "preset".into() } else { s.into() }
}

#[cfg(test)]
mod tests {
  #[test]
  fn file_names() {
    use super::file_name;
    assert_eq!(file_name("Song: A/B"), "Song_ A_B");
    assert_eq!(file_name("  끝.  "), "끝");
    assert_eq!(file_name("..."), "preset");
    assert_eq!(file_name(&"가".repeat(100)).chars().count(), 80);
  }
}
