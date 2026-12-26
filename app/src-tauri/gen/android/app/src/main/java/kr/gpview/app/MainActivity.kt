package kr.gpview.app

import android.os.Bundle
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge

class MainActivity : TauriActivity() {
  private var webView: WebView? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
  }

  override fun onWebViewCreate(webView: WebView) {
    this.webView = webView
  }

  // Tauri's AppPlugin calls this on back when the webview has no history. The page closes its top dialog or panel first
  // (gpBack in app.js); with nothing open the app goes to the background. Not super: AppPlugin would call back here, forever.
  @Deprecated("Deprecated in Java")
  override fun onBackPressed() {
    val page = webView
    if (page == null) {
      moveTaskToBack(true)
      return
    }
    page.evaluateJavascript("!!window.gpBack?.()") { closed -> if (closed != "true") moveTaskToBack(true) }
  }
}
