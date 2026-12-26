package kr.gpview.picker

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import androidx.activity.result.ActivityResult
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

@InvokeArg
class ReadArgs {
  lateinit var uri: String
}

// Scores picked with ACTION_OPEN_DOCUMENT keep a persistable read grant, so a preset can reopen them after a restart.
@TauriPlugin
class PickerPlugin(private val activity: Activity) : Plugin(activity) {
  @Command
  fun pick(invoke: Invoke) {
    // Guitar Pro files have no registered MIME type: any file, the viewer reports what it cannot open.
    val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
    startActivityForResult(invoke, intent, "picked")
  }

  @ActivityCallback
  fun picked(invoke: Invoke, result: ActivityResult) {
    val uri = result.data?.data
    if (result.resultCode != Activity.RESULT_OK || uri == null) return invoke.resolve(JSObject()) // cancelled
    try {
      activity.contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
    } catch (e: SecurityException) {
      // provider without persistable grants: the file opens now, a preset cannot reopen it later
    }
    readUri(invoke, uri)
  }

  @Command
  fun read(invoke: Invoke) {
    readUri(invoke, Uri.parse(invoke.parseArgs(ReadArgs::class.java).uri))
  }

  // shortcut: reads the whole file on the calling thread; fine for score files (a few MB), move off-thread if that grows.
  private fun readUri(invoke: Invoke, uri: Uri) {
    try {
      val bytes = activity.contentResolver.openInputStream(uri)!!.use { it.readBytes() }
      val out = JSObject()
      out.put("name", displayName(uri))
      out.put("path", uri.toString())
      out.put("bytes", Base64.encodeToString(bytes, Base64.NO_WRAP))
      invoke.resolve(out)
    } catch (e: Exception) {
      invoke.reject(e.message ?: "cannot read $uri")
    }
  }

  private fun displayName(uri: Uri): String {
    activity.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
      if (it.moveToFirst()) it.getString(0)?.let { name -> return name }
    }
    return uri.lastPathSegment ?: "score"
  }
}
