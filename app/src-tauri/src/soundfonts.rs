//! Sound fonts (.sf2/.sf3) in app_data_dir()/soundfonts/: imported from the page or downloaded here.
//! The page reads them through the asset protocol (tauri.conf.json scope $APPDATA/soundfonts/**).
use base64::Engine;
use std::{
  io::{Read, Write},
  path::{Path, PathBuf},
  sync::atomic::{AtomicBool, Ordering},
};
use tauri::{AppHandle, Emitter, Manager};

const MAX: u64 = 1 << 30; // far above any General MIDI bank a webview can hold
static CANCEL: AtomicBool = AtomicBool::new(false);

// Names become file names: no separators or leading dot, .sf2/.sf3 only (src/settings.js checks the same).
fn valid_name(n: &str) -> bool {
  let lower = n.to_ascii_lowercase();
  n.len() <= 255
    && !n.starts_with('.')
    && (lower.ends_with(".sf2") || lower.ends_with(".sf3"))
    && !n.chars().any(|c| c.is_control() || r#"/\:*?"<>|"#.contains(c))
}

// A SoundFont 2 file (SF3 too) is a RIFF file of form "sfbk".
fn is_soundfont(head: &[u8]) -> bool {
  head.len() >= 12 && &head[..4] == b"RIFF" && &head[8..12] == b"sfbk"
}

fn dir(app: &AppHandle) -> Result<PathBuf, String> {
  let d = app.path().app_data_dir().map_err(|e| e.to_string())?.join("soundfonts");
  std::fs::create_dir_all(&d).map_err(|e| e.to_string())?;
  Ok(d)
}

fn file(app: &AppHandle, name: &str) -> Result<PathBuf, String> {
  if !valid_name(name) {
    return Err(format!("bad sound font name: {name}"));
  }
  Ok(dir(app)?.join(name))
}

// Written as <name>.part, renamed once complete and checked: a half file never looks installed.
fn part(path: &Path) -> PathBuf {
  let mut p = path.as_os_str().to_owned();
  p.push(".part");
  PathBuf::from(p)
}

fn finish(tmp: &Path, path: &Path) -> Result<(), String> {
  let mut head = [0u8; 12];
  let ok = std::fs::File::open(tmp).and_then(|mut f| f.read_exact(&mut head)).is_ok() && is_soundfont(&head);
  if !ok {
    let _ = std::fs::remove_file(tmp);
    return Err("not a sound font (.sf2/.sf3)".into());
  }
  std::fs::rename(tmp, path).map_err(|e| e.to_string())
}

/// [name, size, path] per sound font; the page loads one by its path (asset protocol).
#[tauri::command]
pub fn soundfont_list(app: AppHandle) -> Result<Vec<(String, u64, String)>, String> {
  let mut out = vec![];
  for entry in std::fs::read_dir(dir(&app)?).map_err(|e| e.to_string())?.flatten() {
    let name = entry.file_name().to_string_lossy().into_owned();
    if valid_name(&name) {
      let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
      out.push((name, size, entry.path().to_string_lossy().into_owned()));
    }
  }
  out.sort();
  Ok(out)
}

/// Import from the page, one base64 chunk per call (Android IPC carries JSON only); the last call checks and installs it.
#[tauri::command]
pub async fn soundfont_write(app: AppHandle, name: String, b64: String, first: bool, last: bool) -> Result<(), String> {
  let path = file(&app, &name)?;
  let tmp = part(&path);
  let bytes = base64::engine::general_purpose::STANDARD.decode(b64).map_err(|e| e.to_string())?;
  let mut f = std::fs::OpenOptions::new().create(true).write(true).append(!first).truncate(first).open(&tmp).map_err(|e| e.to_string())?;
  f.write_all(&bytes).map_err(|e| e.to_string())?;
  drop(f);
  if last { finish(&tmp, &path) } else { Ok(()) }
}

#[tauri::command]
pub fn soundfont_remove(app: AppHandle, name: String) -> Result<(), String> {
  match std::fs::remove_file(file(&app, &name)?) {
    Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
    _ => Ok(()),
  }
}

/// Downloads into the folder, emitting "soundfont-progress" [bytes, total (0: unknown)]; errors "cancelled" after soundfont_cancel.
#[tauri::command]
pub async fn soundfont_download(app: AppHandle, url: String, name: String) -> Result<(), String> {
  if !url.starts_with("https://") {
    return Err(format!("not an https URL: {url}"));
  }
  let path = file(&app, &name)?;
  CANCEL.store(false, Ordering::Relaxed);
  tauri::async_runtime::spawn_blocking(move || {
    let tmp = part(&path);
    let got = fetch(&app, &url, &tmp);
    if got.is_err() {
      let _ = std::fs::remove_file(&tmp);
    }
    got.and_then(|_| finish(&tmp, &path))
  })
  .await
  .map_err(|e| e.to_string())?
}

fn fetch(app: &AppHandle, url: &str, tmp: &Path) -> Result<(), String> {
  let res = ureq::get(url).call().map_err(|e| e.to_string())?;
  let total = res.body().content_length().unwrap_or(0);
  let mut body = res.into_body().into_with_config().limit(MAX).reader();
  let mut out = std::fs::File::create(tmp).map_err(|e| e.to_string())?;
  let mut buf = vec![0u8; 1 << 16];
  let (mut got, mut shown) = (0u64, 0u64);
  loop {
    if CANCEL.load(Ordering::Relaxed) {
      return Err("cancelled".into());
    }
    let n = body.read(&mut buf).map_err(|e| e.to_string())?;
    if n == 0 {
      return Ok(());
    }
    // An error page or a moved file: stop at the first bytes instead of downloading it all.
    if got == 0 && n >= 12 && !is_soundfont(&buf[..12]) {
      return Err("not a sound font (.sf2/.sf3)".into());
    }
    out.write_all(&buf[..n]).map_err(|e| e.to_string())?;
    got += n as u64;
    if got - shown >= 1 << 19 {
      shown = got;
      let _ = app.emit("soundfont-progress", (got, total));
    }
  }
}

#[tauri::command]
pub fn soundfont_cancel() {
  CANCEL.store(true, Ordering::Relaxed);
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn names() {
    assert!(valid_name("GeneralUser-GS.sf2"));
    assert!(valid_name("피아노 음색.SF3"));
    assert!(!valid_name("a.sf2.part"));
    assert!(!valid_name("../x.sf2"));
    assert!(!valid_name("a/b.sf2"));
    assert!(!valid_name(".sf2"));
    assert!(!valid_name("x.wav"));
  }

  #[test]
  fn magic() {
    assert!(is_soundfont(b"RIFF\x00\x00\x00\x00sfbkLIST"));
    assert!(!is_soundfont(b"RIFF\x00\x00\x00\x00WAVE"));
    assert!(!is_soundfont(b"<!doctype html>"));
  }
}
