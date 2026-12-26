fn main() {
  // No IPC commands of its own: the app's read_score/pick_score call it from Rust.
  tauri_plugin::Builder::new(&[]).android_path("android").build();
}
