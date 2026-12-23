package com.hutech.schoolbus

import android.Manifest
import android.annotation.SuppressLint
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.view.Gravity
import android.view.View
import android.webkit.GeolocationPermissions
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Spinner
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import java.util.Locale

/**
 * Ứng dụng Android gốc School Bus GPS:
 * - Tab 1: Phát GPS chạy nền Foreground Service (TẮT/KHÓA MÀN HÌNH vẫn ghi 100% lên Firebase & tự lưu /history).
 * - Tab 2: WebView tích hợp đầy đủ https://bus.hutechvn.workers.dev/driver (Điểm danh, Bản đồ, Gọi thoại, Lịch sử).
 */
class MainActivity : AppCompatActivity() {

    private val webDriverUrl = "https://bus.hutechvn.workers.dev/driver"
    private val busCodes = arrayOf("BUS-01", "BUS-02", "BUS-03", "BUS-04", "BUS-05")

    private lateinit var nativePanel: ScrollView
    private lateinit var webView: WebView
    private lateinit var tabNativeBtn: Button
    private lateinit var tabWebBtn: Button
    private lateinit var busSpinner: Spinner
    private lateinit var statusBadge: TextView
    private lateinit var speedValue: TextView
    private lateinit var statsText: TextView
    private lateinit var coordText: TextView
    private lateinit var toggleGpsBtn: Button

    private val statusReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            refreshUi()
        }
    }

    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { results ->
        val fineOk = results[Manifest.permission.ACCESS_FINE_LOCATION] == true ||
            ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.ACCESS_FINE_LOCATION
            ) == PackageManager.PERMISSION_GRANTED
        if (fineOk) {
            requestBackgroundLocationIfNeeded()
            startGpsServiceNow()
        } else {
            Toast.makeText(
                this,
                "Cần cấp quyền Vị trí chính xác (GPS) để chạy ngầm.",
                Toast.LENGTH_LONG
            ).show()
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#0F172A"))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.MATCH_PARENT
            )
        }

        // Top tab bar
        val tabBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(24, 28, 24, 18)
            setBackgroundColor(Color.parseColor("#020617"))
        }

        tabNativeBtn = createTabButton("GPS Chạy Nền (APK)", true) { showTab(true) }
        tabWebBtn = createTabButton("Mở Web Tài Xế", false) { showTab(false) }

        tabBar.addView(tabNativeBtn, LinearLayout.LayoutParams(0, dp(44), 1f).apply {
            marginEnd = dp(8)
        })
        tabBar.addView(tabWebBtn, LinearLayout.LayoutParams(0, dp(44), 1f))
        root.addView(tabBar)

        // Tab 1: Native Background GPS Control Panel
        nativePanel = ScrollView(this).apply {
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                0,
                1f
            )
        }
        val content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(16), dp(20), dp(28))
        }

        val title = TextView(this).apply {
            text = "School Bus GPS — Chạy nền tắt màn hình"
            textSize = 20f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.WHITE)
        }
        val subtitle = TextView(this).apply {
            text = "Foreground Service + Partial WakeLock • Gửi trực tiếp lên Firebase RTDB & lưu Lịch sử (/history) kể cả khi khóa tắt màn hình."
            textSize = 13f
            setTextColor(Color.parseColor("#94A3B8"))
            setPadding(0, dp(6), 0, dp(16))
        }
        content.addView(title)
        content.addView(subtitle)

        // Bus selector card
        val selectCard = createDarkCard()
        val selectLabel = TextView(this).apply {
            text = "CHỌN MÃ XE PHÁT GPS"
            textSize = 11f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor("#F59E0B"))
        }
        busSpinner = Spinner(this).apply {
            adapter = ArrayAdapter(
                this@MainActivity,
                android.R.layout.simple_spinner_dropdown_item,
                busCodes
            )
            setBackgroundColor(Color.parseColor("#F8FAFC"))
        }
        selectCard.addView(selectLabel)
        selectCard.addView(busSpinner, LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            dp(46)
        ).apply { topMargin = dp(8) })
        content.addView(selectCard)

        // Live Telemetry Card
        val metricsCard = createDarkCard().apply {
            (layoutParams as LinearLayout.LayoutParams).topMargin = dp(14)
        }
        statusBadge = TextView(this).apply {
            text = "TRẠNG THÁI: SẴN SÀNG"
            textSize = 12f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor("#38BDF8"))
        }
        speedValue = TextView(this).apply {
            text = "0.0 km/h"
            textSize = 42f
            setTypeface(Typeface.MONOSPACE, Typeface.BOLD)
            setTextColor(Color.parseColor("#FBBF24"))
            gravity = Gravity.CENTER
            setPadding(0, dp(12), 0, dp(8))
        }
        statsText = TextView(this).apply {
            text = "Quãng đường: 0.00 km • TB: 0.0 km/h • Max: 0.0 km/h • 0 điểm"
            textSize = 13f
            setTextColor(Color.parseColor("#E2E8F0"))
            gravity = Gravity.CENTER
        }
        coordText = TextView(this).apply {
            text = "Tọa độ: Chưa có tín hiệu vệ tinh"
            textSize = 12f
            setTypeface(Typeface.MONOSPACE, Typeface.NORMAL)
            setTextColor(Color.parseColor("#94A3B8"))
            gravity = Gravity.CENTER
            setPadding(0, dp(8), 0, 0)
        }
        metricsCard.addView(statusBadge)
        metricsCard.addView(speedValue)
        metricsCard.addView(statsText)
        metricsCard.addView(coordText)
        content.addView(metricsCard)

        // Primary Start/Stop Button
        toggleGpsBtn = Button(this).apply {
            text = "BẮT ĐẦU PHÁT GPS CHẠY NỀN"
            textSize = 15f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor("#0F172A"))
            background = roundedDrawable("#10B981", 16)
            setOnClickListener {
                if (BackgroundGpsService.isRunning) {
                    val stopIntent = Intent(this@MainActivity, BackgroundGpsService::class.java).apply {
                        action = BackgroundGpsService.ACTION_STOP_AND_SAVE
                    }
                    startService(stopIntent)
                    Toast.makeText(
                        this@MainActivity,
                        "Đang dừng GPS & lưu hành trình vào /history...",
                        Toast.LENGTH_SHORT
                    ).show()
                } else {
                    ensurePermissionsAndStart()
                }
            }
        }
        content.addView(toggleGpsBtn, LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            dp(56)
        ).apply { topMargin = dp(16) })

        // Helper buttons: Always-allow GPS & Disable Battery Optimization
        val permBgBtn = Button(this).apply {
            text = "1. Cấp quyền Vị trí 'Luôn cho phép' (Bắt buộc khi tắt màn hình)"
            textSize = 12.5f
            setTextColor(Color.WHITE)
            background = roundedDrawable("#1E293B", 14)
            setOnClickListener { requestBackgroundLocationIfNeeded(openSettingsFallback = true) }
        }
        content.addView(permBgBtn, LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            dp(48)
        ).apply { topMargin = dp(12) })

        val batteryBtn = Button(this).apply {
            text = "2. Bỏ qua Tối ưu hóa pin (Không để Android tắt app ngầm)"
            textSize = 12.5f
            setTextColor(Color.WHITE)
            background = roundedDrawable("#1E293B", 14)
            setOnClickListener { requestIgnoreBatteryOptimizations() }
        }
        content.addView(batteryBtn, LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            dp(48)
        ).apply { topMargin = dp(10) })

        val guideNote = TextView(this).apply {
            text = "Hướng dẫn nhanh:\n• Bước 1: Chọn mã xe (mặc định BUS-01), bấm 2 nút cài đặt quyền ở trên 1 lần duy nhất.\n• Bước 2: Bấm nút xanh 'BẮT ĐẦU PHÁT GPS CHẠY NỀN' → giờ bạn có thể BẤM TẮT MÀN HÌNH bỏ túi chạy ngoài đường.\n• Bước 3: Khi đến Trường ĐH HUTECH Khu E, mở lại app bấm 'DỪNG & LƯU LỊCH SỬ' → xem lại toàn bộ lộ trình bám đường phố thật tại mục Lịch sử (/history)!"
            textSize = 12.5f
            setTextColor(Color.parseColor("#CBD5E1"))
            setPadding(dp(4), dp(14), dp(4), 0)
        }
        content.addView(guideNote)

        nativePanel.addView(content)
        root.addView(nativePanel)

        // Tab 2: Embedded WebView for full School Bus Web App
        webView = WebView(this).apply {
            visibility = View.GONE
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                0,
                1f
            )
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.setGeolocationEnabled(true)
            settings.mediaPlaybackRequiresUserGesture = false
            webViewClient = WebViewClient()
            webChromeClient = object : WebChromeClient() {
                override fun onGeolocationPermissionsShowPrompt(
                    origin: String?,
                    callback: GeolocationPermissions.Callback?
                ) {
                    callback?.invoke(origin, true, false)
                }

                override fun onPermissionRequest(request: PermissionRequest?) {
                    request?.grant(request.resources)
                }
            }
            loadUrl(webDriverUrl)
        }
        root.addView(webView)

        setContentView(root)
        refreshUi()
    }

    override fun onResume() {
        super.onResume()
        val filter = IntentFilter(BackgroundGpsService.BROADCAST_STATUS)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(statusReceiver, filter, RECEIVER_NOT_EXPORTED)
        } else {
            @Suppress("DEPRECATION")
            registerReceiver(statusReceiver, filter)
        }
        refreshUi()
    }

    override fun onPause() {
        super.onPause()
        try {
            unregisterReceiver(statusReceiver)
        } catch (_: Exception) {
        }
    }

    private fun showTab(showNative: Boolean) {
        nativePanel.visibility = if (showNative) View.VISIBLE else View.GONE
        webView.visibility = if (showNative) View.GONE else View.VISIBLE
        tabNativeBtn.background = roundedDrawable(if (showNative) "#F59E0B" else "#1E293B", 12)
        tabNativeBtn.setTextColor(if (showNative) Color.parseColor("#0F172A") else Color.WHITE)
        tabWebBtn.background = roundedDrawable(if (!showNative) "#F59E0B" else "#1E293B", 12)
        tabWebBtn.setTextColor(if (!showNative) Color.parseColor("#0F172A") else Color.WHITE)
    }

    private fun ensurePermissionsAndStart() {
        val needed = mutableListOf(
            Manifest.permission.ACCESS_FINE_LOCATION,
            Manifest.permission.ACCESS_COARSE_LOCATION,
            Manifest.permission.RECORD_AUDIO
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            needed.add(Manifest.permission.POST_NOTIFICATIONS)
        }
        val missing = needed.filter {
            ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED
        }
        if (missing.isNotEmpty()) {
            permissionLauncher.launch(missing.toTypedArray())
        } else {
            startGpsServiceNow()
        }
    }

    private fun startGpsServiceNow() {
        val selectedBus = busSpinner.selectedItem?.toString() ?: "BUS-01"
        val intent = Intent(this, BackgroundGpsService::class.java).apply {
            action = BackgroundGpsService.ACTION_START
            putExtra(BackgroundGpsService.EXTRA_BUS_CODE, selectedBus)
        }
        ContextCompat.startForegroundService(this, intent)
        refreshUi()
    }

    private fun requestBackgroundLocationIfNeeded(openSettingsFallback: Boolean = false) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val granted = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.ACCESS_BACKGROUND_LOCATION
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && openSettingsFallback) {
                    Toast.makeText(
                        this,
                        "Trong Cài đặt → Quyền → Vị trí, hãy chọn 'Luôn cho phép'",
                        Toast.LENGTH_LONG
                    ).show()
                    startActivity(
                        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                            data = Uri.fromParts("package", packageName, null)
                        }
                    )
                } else {
                    permissionLauncher.launch(arrayOf(Manifest.permission.ACCESS_BACKGROUND_LOCATION))
                }
            } else if (openSettingsFallback) {
                Toast.makeText(this, "Đã cấp quyền Vị trí Luôn cho phép!", Toast.LENGTH_SHORT).show()
            }
        }
    }

    @SuppressLint("BatteryLife")
    private fun requestIgnoreBatteryOptimizations() {
        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        if (!pm.isIgnoringBatteryOptimizations(packageName)) {
            try {
                startActivity(
                    Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                        data = Uri.parse("package:$packageName")
                    }
                )
            } catch (_: Exception) {
                startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
            }
        } else {
            Toast.makeText(this, "Ứng dụng đã được miễn tối ưu pin!", Toast.LENGTH_SHORT).show()
        }
    }

    private fun refreshUi() {
        val running = BackgroundGpsService.isRunning
        statusBadge.text = if (running) {
            "ĐANG PHÁT NỀN (${BackgroundGpsService.currentBusCode}) • ${BackgroundGpsService.statusNote}"
        } else {
            "TRẠNG THÁI: ${BackgroundGpsService.statusNote}"
        }
        statusBadge.setTextColor(
            Color.parseColor(if (running) "#34D399" else "#38BDF8")
        )
        speedValue.text = String.format(Locale.US, "%.1f km/h", BackgroundGpsService.lastSpeedKmh)
        statsText.text = String.format(
            Locale.US,
            "Đã đi: %.2f km • TB: %.1f km/h • Max: %.1f km/h • %d điểm (Đệm: %d)",
            BackgroundGpsService.totalDistanceKm,
            BackgroundGpsService.avgSpeedKmh,
            BackgroundGpsService.maxSpeedKmh,
            BackgroundGpsService.savedPointsCount,
            BackgroundGpsService.offlineQueueCount
        )
        coordText.text = if (BackgroundGpsService.lastLat != 0.0) {
            String.format(
                Locale.US,
                "GPS: %.5f, %.5f • %s",
                BackgroundGpsService.lastLat,
                BackgroundGpsService.lastLng,
                BackgroundGpsService.currentTripId
            )
        } else {
            "Tọa độ: Sẵn sàng nhận GPS vệ tinh"
        }
        toggleGpsBtn.text = if (running) {
            "DỪNG & LƯU LỊCH SỬ CHUYẾN"
        } else {
            "BẮT ĐẦU PHÁT GPS CHẠY NỀN"
        }
        toggleGpsBtn.background = roundedDrawable(if (running) "#DC2626" else "#10B981", 16)
        toggleGpsBtn.setTextColor(if (running) Color.WHITE else Color.parseColor("#0F172A"))
    }

    private fun createTabButton(label: String, active: Boolean, onClick: () -> Unit): Button {
        return Button(this).apply {
            text = label
            textSize = 13f
            isAllCaps = false
            setTypeface(null, Typeface.BOLD)
            background = roundedDrawable(if (active) "#F59E0B" else "#1E293B", 12)
            setTextColor(if (active) Color.parseColor("#0F172A") else Color.WHITE)
            setOnClickListener { onClick() }
        }
    }

    private fun createDarkCard(): LinearLayout {
        return LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(14), dp(16), dp(14))
            background = roundedDrawable("#1E293B", 16)
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }
    }

    private fun roundedDrawable(hexColor: String, radiusDp: Int): GradientDrawable {
        return GradientDrawable().apply {
            setColor(Color.parseColor(hexColor))
            cornerRadius = dp(radiusDp).toFloat()
        }
    }

    private fun dp(value: Int): Int {
        return (value * resources.displayMetrics.density).toInt()
    }
}
