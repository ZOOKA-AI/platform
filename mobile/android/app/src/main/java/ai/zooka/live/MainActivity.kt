package ai.zooka.live

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.media.projection.MediaProjectionManager
import android.net.Uri
import android.os.BatteryManager
import android.os.Build
import android.provider.Settings
import android.text.format.Formatter
import android.os.Bundle
import android.view.WindowManager
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.lifecycle.lifecycleScope
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import kotlinx.coroutines.launch
import org.json.JSONObject

/**
 * ZOOKA-AI for Android: the real site in a WebView, plus the one thing Android browsers cannot do —
 * share the phone's screen into the live session.
 *
 * Security rules that matter:
 * - Only https://zooka-ai.com (and its subdomains) loads inside the app; every other link opens in
 *   the system browser, so no third-party page ever runs next to the bridge.
 * - The bridge is a WebMessageListener scoped to that origin by the WebView itself, not a
 *   JavaScript interface visible to any frame.
 * - The app holds no credential. The page mints a single-room LiveKit token with the member's own
 *   session and passes it in; the app only adds the screen track.
 */
class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var screenSession: ScreenShareSession

    private var deviceDialog: AlertDialog? = null
    private var replyProxy: JavaScriptReplyProxy? = null
    private var pendingScreen: Pair<String, String>? = null
    // Keep the slot until the outstanding Android result or connection drains,
    // even when stop has already discarded its credentials.
    private var screenRequestPending = false
    private val screenBusy: Boolean
        get() = screenRequestPending || screenSession.isActive
    private var pendingWebPermission: PermissionRequest? = null
    private var pendingFileCallback: ValueCallback<Array<Uri>>? = null

    private val origin: Uri = Uri.parse(BuildConfig.ZOOKA_ORIGIN)

    private val projectionLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val target = pendingScreen
            val data = result.data
            if (target == null) {
                // Stop already acknowledged this request. Discard the late permission result.
                screenRequestPending = false
                return@registerForActivityResult
            }
            if (result.resultCode != Activity.RESULT_OK || data == null ||
                deviceDialog?.isShowing == true) {
                pendingScreen = null
                screenRequestPending = false
                send("screen", "state" to "stopped", "reason" to "denied")
                return@registerForActivityResult
            }
            lifecycleScope.launch {
                try {
                    if (pendingScreen == null || deviceDialog?.isShowing == true) return@launch
                    screenSession.start(target.first, target.second, data)
                    if (pendingScreen != null && screenSession.isActive) {
                        send("screen", "state" to "started")
                    }
                } catch (error: Throwable) {
                    if (pendingScreen != null) {
                        send("screen", "state" to "error", "message" to (error.message ?: "screen_share_failed"))
                    }
                } finally {
                    pendingScreen = null
                    screenRequestPending = false
                }
            }
        }

    private val notificationLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { launchProjection() }

    private val mediaPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { granted ->
            val request = pendingWebPermission ?: return@registerForActivityResult
            pendingWebPermission = null
            val allowed = request.resources.filter { resource ->
                when (resource) {
                    PermissionRequest.RESOURCE_VIDEO_CAPTURE -> granted[Manifest.permission.CAMERA] == true || hasPermission(Manifest.permission.CAMERA)
                    PermissionRequest.RESOURCE_AUDIO_CAPTURE -> granted[Manifest.permission.RECORD_AUDIO] == true || hasPermission(Manifest.permission.RECORD_AUDIO)
                    else -> false
                }
            }
            if (allowed.isEmpty()) request.deny() else request.grant(allowed.toTypedArray())
        }

    private val fileLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val callback = pendingFileCallback ?: return@registerForActivityResult
            pendingFileCallback = null
            callback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data))
        }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        screenSession = ScreenShareSession(applicationContext) {
            runOnUiThread { send("screen", "state" to "stopped", "reason" to "ended") }
        }

        webView = WebView(this)
        setContentView(webView)

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = false
        }

        installBridge()

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (isZookaUrl(request.url)) return false
                openExternally(request.url)
                return true
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) {
                runOnUiThread { handleWebPermission(request) }
            }

            override fun onShowFileChooser(
                view: WebView,
                callback: ValueCallback<Array<Uri>>,
                params: FileChooserParams,
            ): Boolean {
                pendingFileCallback?.onReceiveValue(null)
                pendingFileCallback = callback
                return try {
                    fileLauncher.launch(params.createIntent())
                    true
                } catch (_: ActivityNotFoundException) {
                    pendingFileCallback = null
                    false
                }
            }
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) {
                    webView.goBack()
                } else {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                }
            }
        })

        val start = intent?.data?.takeIf { isZookaUrl(it) } ?: origin
        if (savedInstanceState == null) webView.loadUrl(start.toString()) else webView.restoreState(savedInstanceState)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        intent.data?.takeIf { isZookaUrl(it) }?.let { webView.loadUrl(it.toString()) }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView.saveState(outState)
    }

    override fun onDestroy() {
        pendingScreen = null
        deviceDialog?.dismiss()
        screenSession.stop()
        webView.destroy()
        super.onDestroy()
    }

    private fun installBridge() {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return
        val allowed = setOf(BuildConfig.ZOOKA_ORIGIN, "https://*.zooka-ai.com")
        WebViewCompat.addWebMessageListener(webView, "ZookaNative", allowed) { _, message, sourceOrigin, isMainFrame, proxy ->
            if (!isMainFrame || !isZookaUrl(sourceOrigin)) return@addWebMessageListener
            replyProxy = proxy
            val payload = try {
                JSONObject(message.data ?: return@addWebMessageListener)
            } catch (_: Exception) {
                return@addWebMessageListener
            }
            when (payload.optString("type")) {
                "hello" -> send("hello", "screen" to true, "version" to BuildConfig.VERSION_NAME,
                    "deviceCheck" to (sourceOrigin.toString().trimEnd('/') == BuildConfig.ZOOKA_ORIGIN))
                "task:device" -> {
                    if (sourceOrigin.toString().trimEnd('/') == BuildConfig.ZOOKA_ORIGIN &&
                        webView.hasWindowFocus() && !isFinishing && !isDestroyed) {
                        showDeviceCheck(payload.optString("lang") == "ar")
                    }
                }
                "screen:start" -> startScreen(payload.optString("url"), payload.optString("token"))
                "screen:stop" -> {
                    pendingScreen = null
                    screenSession.stop()
                    send("screen", "state" to "stopped", "reason" to "requested")
                }
            }
        }
    }

    private fun AlertDialog.Builder.showSecurely(): AlertDialog {
        val dialog = create()
        val window = checkNotNull(dialog.window)
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        dialog.show()
        return dialog
    }

    // No device information is returned to JavaScript or sent to the model.
    // The only Intent is fixed to this app. The user controls changes in Android.
    private fun showDeviceCheck(ar: Boolean) {
        fun label(arabic: String, english: String) = if (ar) arabic else english
        if (screenBusy) {
            android.widget.Toast.makeText(this,
                label("أوقف مشاركة الشاشة أو ألغِ طلبها أولاً لفحص الهاتف.",
                    "Stop screen sharing or cancel the request before checking this phone."),
                android.widget.Toast.LENGTH_SHORT).show()
            return
        }
        if (deviceDialog?.isShowing == true) return
        fun permission(key: String) = if (hasPermission(key)) label("مسموح", "Allowed")
            else label("غير مسموح", "Not allowed")
        deviceDialog = AlertDialog.Builder(this)
            .setTitle(label("فحص هذا الهاتف", "Check this phone"))
            .setMessage(label("عرض حالة البطارية والتخزين وأذونات زوكا على الجهاز فقط؟",
                "Show battery, available storage and ZOOKA permissions on this device only?"))
            .setNegativeButton(android.R.string.cancel, null)
            .setPositiveButton(label("فحص", "Check")) { _, _ ->
                if (screenBusy || isFinishing || isDestroyed) return@setPositiveButton
                val level = getSystemService(BatteryManager::class.java)
                    ?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)
                val battery = if (level != null && level in 0..100) "$level%" else "—"
                val storage = Formatter.formatShortFileSize(this, filesDir.usableSpace)
                val report = listOf(
                    "Android ${Build.VERSION.RELEASE}",
                    label("البطارية", "Battery") + "  " + battery,
                    label("المساحة المتاحة", "Available storage") + "  " + storage,
                    label("الكاميرا", "Camera") + "  " + permission(Manifest.permission.CAMERA),
                    label("الميكروفون", "Microphone") + "  " + permission(Manifest.permission.RECORD_AUDIO),
                ).joinToString("\n")
                deviceDialog = AlertDialog.Builder(this)
                    .setTitle(label("حالة الجهاز", "Device status"))
                    .setMessage(report)
                    .setNegativeButton(label("إغلاق", "Close"), null)
                    .setPositiveButton(label("إعدادات زوكا", "ZOOKA settings")) { _, _ ->
                        val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                            Uri.fromParts("package", packageName, null))
                        try {
                            startActivity(intent)
                        } catch (_: ActivityNotFoundException) {
                            android.widget.Toast.makeText(this,
                                label("تعذّر فتح الإعدادات", "Settings unavailable"),
                                android.widget.Toast.LENGTH_SHORT).show()
                        }
                    }.showSecurely()
            }.showSecurely()
    }

    private fun startScreen(url: String, token: String) {
        // A room exists while connecting, before capture is enabled. Let the original
        // request report its result, and never replace it with a duplicate's target.
        if (screenRequestPending && pendingScreen != null) return
        if (screenSession.isActive) {
            send("screen", "state" to "started")
            return
        }
        if (screenRequestPending || deviceDialog?.isShowing == true) {
            send("screen", "state" to "error", "message" to "screen_unavailable")
            return
        }
        if (!url.startsWith("wss://") || token.isBlank() || token.length > 4096) {
            send("screen", "state" to "error", "message" to "invalid_token")
            return
        }
        screenRequestPending = true
        pendingScreen = url to token
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !hasPermission(Manifest.permission.POST_NOTIFICATIONS)) {
            // The capture notification is how the user stops sharing; ask, but proceed either way.
            notificationLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        } else {
            launchProjection()
        }
    }

    private fun launchProjection() {
        if (pendingScreen == null || deviceDialog?.isShowing == true) {
            pendingScreen = null
            screenRequestPending = false
            return
        }
        val manager = getSystemService(MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        projectionLauncher.launch(manager.createScreenCaptureIntent())
    }

    private fun handleWebPermission(request: PermissionRequest) {
        if (!isZookaUrl(request.origin)) {
            request.deny()
            return
        }
        val needed = buildList {
            if (PermissionRequest.RESOURCE_VIDEO_CAPTURE in request.resources) add(Manifest.permission.CAMERA)
            if (PermissionRequest.RESOURCE_AUDIO_CAPTURE in request.resources) add(Manifest.permission.RECORD_AUDIO)
        }
        if (needed.isEmpty()) {
            request.deny()
            return
        }
        pendingWebPermission?.deny()
        pendingWebPermission = request
        mediaPermissionLauncher.launch(needed.toTypedArray())
    }

    private fun send(type: String, vararg fields: Pair<String, Any>) {
        val proxy = replyProxy ?: return
        val json = JSONObject().put("type", type)
        for ((key, value) in fields) json.put(key, value)
        runOnUiThread { proxy.postMessage(json.toString()) }
    }

    private fun isZookaUrl(uri: Uri?): Boolean {
        if (uri == null || uri.scheme != "https") return false
        val host = uri.host ?: return false
        return host == "zooka-ai.com" || host.endsWith(".zooka-ai.com")
    }

    private fun openExternally(uri: Uri) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, uri))
        } catch (_: ActivityNotFoundException) {
            // Nothing can open it; stay on the current page.
        }
    }

    private fun hasPermission(permission: String): Boolean =
        ContextCompat.checkSelfPermission(this, permission) == PackageManager.PERMISSION_GRANTED
}
