//! Android only (the app depends on it for target_os = "android"): ACTION_OPEN_DOCUMENT + takePersistableUriPermission,
//! because the dialog plugin's ACTION_GET_CONTENT grant ends with the app. Kotlin side: android/src/main/java/PickerPlugin.kt.
use serde_json::{Value, json};
use tauri::{
  Manager, Runtime,
  plugin::{Builder, PluginHandle, TauriPlugin},
};

pub struct Picker<R: Runtime>(PluginHandle<R>);

impl<R: Runtime> Picker<R> {
  /// { name, path: "content://…", bytes: base64 }, or {} when the user cancels.
  pub async fn pick(&self) -> Result<Value, String> {
    self.0.run_mobile_plugin_async("pick", json!({})).await.map_err(|e| e.to_string())
  }

  /// Same shape as pick, for a URI picked earlier.
  pub async fn read(&self, uri: String) -> Result<Value, String> {
    self.0.run_mobile_plugin_async("read", json!({ "uri": uri })).await.map_err(|e| e.to_string())
  }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
  Builder::new("picker")
    .setup(|app, api| {
      app.manage(Picker(api.register_android_plugin("kr.gpview.picker", "PickerPlugin")?));
      Ok(())
    })
    .build()
}
