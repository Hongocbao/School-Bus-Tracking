package com.hutech.schoolbus

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Android Foreground Location Service — ghi & gửi GPS liên tục 30-60+ phút ngay cả khi TẮT/KHÓA MÀN HÌNH.
 * - Dùng đồng thời GPS + Network + Fused (Android 12+) + Watchdog 12s chống OS treo bộ thu GPS.
 * - Lọc nhiễu chống khóa chết (ngưỡng sai số 120m, tự phục hồi sau 2 điểm xác nhận nếu đi qua hầm/cầu vượt).
 * - Lưu bền vệt GPS vào SharedPreferences (không mất chuyến khi Android khởi động lại tiến trình)
 *   và nén đều giữ trọn điểm đầu-cuối (không cắt mất 10 phút đầu).
 * - Tự động lưu checkpoint vào tripRecords/{tripId} (/history) mỗi 25 giây hoặc mỗi 6 điểm mới!
 */
class BackgroundGpsService : Service(), LocationListener {

    companion object {
        const val ACTION_START = "com.hutech.schoolbus.ACTION_START"
        const val ACTION_STOP_AND_SAVE = "com.hutech.schoolbus.ACTION_STOP_AND_SAVE"
        const val EXTRA_BUS_CODE = "extra_bus_code"

        const val BROADCAST_STATUS = "com.hutech.schoolbus.GPS_STATUS"
        const val CHANNEL_ID = "school_bus_gps_channel"
        const val NOTIFICATION_ID = 1001

        private const val FIREBASE_RTDB_URL =
            "https://school-bus-tracking-ac347-default-rtdb.asia-southeast1.firebasedatabase.app"
        private const val TELEMETRY_API_URL =
            "https://bus.hutechvn.workers.dev/api/gps/telemetry"
        private const val PREFS_NAME = "school_bus_bg_gps_prefs"
        private const val KEY_OFFLINE_QUEUE = "offline_queue_json"
        private const val KEY_ACTIVE_TRAIL = "active_trip_trail_json"
        private const val KEY_ACTIVE_META = "active_trip_meta_json"
        private const val MAX_TRAIL_POINTS = 1200

        @Volatile
        var isRunning: Boolean = false
            private set

        @Volatile
        var currentBusCode: String = "BUS-01"
            private set

        @Volatile
        var currentTripId: String = ""
            private set

        @Volatile
        var lastLat: Double = 0.0
            private set

        @Volatile
        var lastLng: Double = 0.0
            private set

        @Volatile
        var lastSpeedKmh: Double = 0.0
            private set

        @Volatile
        var avgSpeedKmh: Double = 0.0
            private set

        @Volatile
        var maxSpeedKmh: Double = 0.0
            private set

        @Volatile
        var totalDistanceKm: Double = 0.0
            private set

        @Volatile
        var savedPointsCount: Int = 0
            private set

        @Volatile
        var offlineQueueCount: Int = 0
            private set

        @Volatile
        var statusNote: String = "Chưa chạy"
            private set
    }

    private var locationManager: LocationManager? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private val ioExecutor = Executors.newSingleThreadExecutor()
    private val watchdogHandler = Handler(Looper.getMainLooper())

    private var tripStartedAtMs: Long = 0L
    private var lastAcceptedLocation: Location? = null
    private var lastEmitMs: Long = 0L
    private var lastFixCallbackMs: Long = 0L
    private var lastCheckpointMs: Long = 0L
    private var lastCheckpointPoints: Int = 0
    private var pendingSpikeLat: Double? = null
    private var pendingSpikeLng: Double? = null
    private var pendingSpikeMs: Long = 0L
    private var speedSum: Double = 0.0
    private var speedSamples: Int = 0
    private val tripTrailBuffer = mutableListOf<JSONObject>()

    private val watchdogRunnable = object : Runnable {
        override fun run() {
            if (!isRunning) return
            val silentMs = System.currentTimeMillis() - lastFixCallbackMs
            if (silentMs >= 20_000L) {
                statusNote = "Đang tự khởi động lại bộ thu GPS..."
                emitUiBroadcast()
                registerLocationListeners()
                lastFixCallbackMs = System.currentTimeMillis()
            }
            // Định kỳ đẩy checkpoint lên /history để không bao giờ mất dữ liệu 30 phút
            maybeCheckpointTripRecord(force = false)
            watchdogHandler.postDelayed(this, 12_000L)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
        locationManager = getSystemService(Context.LOCATION_SERVICE) as LocationManager
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP_AND_SAVE -> {
                stopAndSaveTrip()
                return START_NOT_STICKY
            }
            ACTION_START -> {
                val busCode = intent.getStringExtra(EXTRA_BUS_CODE)
                    ?.trim()
                    ?.uppercase(Locale.US)
                    ?.ifEmpty { "BUS-01" } ?: currentBusCode
                startTracking(busCode, restoreIfPossible = false)
                return START_STICKY
            }
            null -> {
                // START_STICKY OS restart: khôi phục nguyên chuyến đang ghi dở từ SharedPreferences!
                restoreOrStartFromPrefs()
                return START_STICKY
            }
        }
        return START_STICKY
    }

    private fun restoreOrStartFromPrefs() {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val metaRaw = prefs.getString(KEY_ACTIVE_META, null)
        if (metaRaw != null) {
            try {
                val meta = JSONObject(metaRaw)
                val busCode = meta.optString("busCode", "BUS-01")
                startTracking(busCode, restoreIfPossible = true)
                return
            } catch (_: Exception) {
            }
        }
        startTracking(currentBusCode, restoreIfPossible = false)
    }

    private fun startTracking(busCode: String, restoreIfPossible: Boolean) {
        if (isRunning && currentBusCode == busCode && !restoreIfPossible) {
            emitUiBroadcast()
            return
        }

        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        var restored = false

        if (restoreIfPossible) {
            try {
                val metaRaw = prefs.getString(KEY_ACTIVE_META, null)
                val trailRaw = prefs.getString(KEY_ACTIVE_TRAIL, null)
                if (metaRaw != null) {
                    val meta = JSONObject(metaRaw)
                    currentBusCode = meta.optString("busCode", busCode)
                    currentTripId = meta.optString("tripId", "")
                    tripStartedAtMs = meta.optLong("startedAt", System.currentTimeMillis())
                    totalDistanceKm = meta.optDouble("totalDistanceKm", 0.0)
                    avgSpeedKmh = meta.optDouble("avgSpeedKmh", 0.0)
                    maxSpeedKmh = meta.optDouble("maxSpeedKmh", 0.0)
                    synchronized(tripTrailBuffer) {
                        tripTrailBuffer.clear()
                        if (trailRaw != null) {
                            val arr = JSONArray(trailRaw)
                            for (i in 0 until arr.length()) {
                                val obj = arr.optJSONObject(i)
                                if (obj != null) tripTrailBuffer.add(obj)
                            }
                        }
                        savedPointsCount = tripTrailBuffer.size
                    }
                    restored = currentTripId.isNotEmpty()
                }
            } catch (_: Exception) {
                restored = false
            }
        }

        if (!restored) {
            currentBusCode = busCode
            tripStartedAtMs = System.currentTimeMillis()
            val sdf = SimpleDateFormat("yyyyMMdd-HHmm", Locale.US)
            val suffix = busCode.replace("BUS-", "")
            currentTripId = "trip-${sdf.format(Date(tripStartedAtMs))}-$suffix-apk"
            lastSpeedKmh = 0.0
            avgSpeedKmh = 0.0
            maxSpeedKmh = 0.0
            totalDistanceKm = 0.0
            savedPointsCount = 0
            speedSum = 0.0
            speedSamples = 0
            synchronized(tripTrailBuffer) {
                tripTrailBuffer.clear()
            }
            persistActiveTripToPrefs()
        }

        lastAcceptedLocation = null
        pendingSpikeLat = null
        pendingSpikeLng = null
        lastEmitMs = 0L
        lastFixCallbackMs = System.currentTimeMillis()
        lastCheckpointMs = 0L
        lastCheckpointPoints = 0
        statusNote = if (restored) "Đã tự khôi phục phiên ghi GPS..." else "Đang dò vệ tinh GPS..."
        isRunning = true

        val notification = buildNotification("Đang ghi GPS nền cho $currentBusCode ($savedPointsCount điểm)...")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }

        acquireWakeLock()
        registerLocationListeners()
        watchdogHandler.removeCallbacks(watchdogRunnable)
        watchdogHandler.postDelayed(watchdogRunnable, 12_000L)
        emitUiBroadcast()
    }

    private fun acquireWakeLock() {
        try {
            if (wakeLock?.isHeld == true) return
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            wakeLock = pm.newWakeLock(
                PowerManager.PARTIAL_WAKE_LOCK,
                "SchoolBus::BackgroundGpsWakeLock"
            ).apply {
                setReferenceCounted(false)
                acquire(6 * 60 * 60 * 1000L) // Tối đa 6 giờ liên tục
            }
        } catch (_: Exception) {
        }
    }

    private fun registerLocationListeners() {
        val fineGranted = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.ACCESS_FINE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
        if (!fineGranted) {
            statusNote = "Thiếu quyền GPS — hãy cấp quyền Vị trí trong App"
            emitUiBroadcast()
            return
        }

        val lm = locationManager ?: return
        try {
            lm.removeUpdates(this)
        } catch (_: Exception) {
        }

        try {
            if (lm.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                lm.requestLocationUpdates(
                    LocationManager.GPS_PROVIDER,
                    2000L,
                    3f,
                    this,
                    Looper.getMainLooper()
                )
            }
            if (lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                lm.requestLocationUpdates(
                    LocationManager.NETWORK_PROVIDER,
                    5000L,
                    12f,
                    this,
                    Looper.getMainLooper()
                )
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                try {
                    if (lm.allProviders.contains(LocationManager.FUSED_PROVIDER)) {
                        lm.requestLocationUpdates(
                            LocationManager.FUSED_PROVIDER,
                            2500L,
                            4f,
                            this,
                            Looper.getMainLooper()
                        )
                    }
                } catch (_: Exception) {
                }
            }

            // Chỉ dùng lastKnownLocation nếu còn MỚI (< 30 giây) — tuyệt đối không nạp vị trí cũ ở nhà gây khóa spike!
            val nowMs = System.currentTimeMillis()
            val lastKnown = lm.getLastKnownLocation(LocationManager.GPS_PROVIDER)
                ?: lm.getLastKnownLocation(LocationManager.NETWORK_PROVIDER)
            if (lastKnown != null && (nowMs - lastKnown.time) in 0L..30_000L) {
                onLocationChanged(lastKnown)
            }
        } catch (e: SecurityException) {
            statusNote = "Lỗi quyền vị trí: ${e.message}"
            emitUiBroadcast()
        }
    }

    override fun onLocationChanged(location: Location) {
        if (!isRunning) return

        val nowMs = System.currentTimeMillis()
        lastFixCallbackMs = nowMs
        val acc = location.accuracy
        val staleSec = if (lastEmitMs > 0L) (nowMs - lastEmitMs) / 1000.0 else 0.0
        val effectiveMaxAcc = if (staleSec >= 15.0) 250f else 120f

        // Lọc điểm nhiễu độ chính xác quá kém (> 120m; hoặc > 250m nếu đã quá 15s chưa có điểm)
        if (acc > effectiveMaxAcc && lastAcceptedLocation != null) {
            return
        }

        val prev = lastAcceptedLocation
        var isHeartbeat = false
        var computedSpeedKmh = if (location.hasSpeed() && location.speed >= 0f) {
            (location.speed * 3.6)
        } else {
            0.0
        }

        var computedHeading = if (location.hasBearing() && location.bearing >= 0f) {
            location.bearing.roundToInt() % 360
        } else {
            0
        }

        if (prev != null) {
            val distM = haversineMeters(
                prev.latitude, prev.longitude,
                location.latitude, location.longitude
            )
            val dtSec = ((nowMs - lastEmitMs).coerceAtLeast(1000L)) / 1000.0
            val impliedSpeedKmh = (distM / 1000.0) / (dtSec / 3600.0)

            // Lọc bước nhảy bất thường CÓ TỰ PHỤC HỒI SAU 2 ĐIỂM XÁC NHẬN (không bao giờ treo GPS cả chuyến!)
            if (impliedSpeedKmh > 140.0 && distM > 80.0) {
                val pLat = pendingSpikeLat
                val pLng = pendingSpikeLng
                if (pLat != null && pLng != null && (nowMs - pendingSpikeMs) <= 25_000L) {
                    val confirmM = haversineMeters(pLat, pLng, location.latitude, location.longitude)
                    if (confirmM <= 260.0) {
                        // 2 điểm liên tiếp xác nhận xe đã thực sự di chuyển đến vị trí mới
                        pendingSpikeLat = null
                        pendingSpikeLng = null
                    } else {
                        pendingSpikeLat = location.latitude
                        pendingSpikeLng = location.longitude
                        pendingSpikeMs = nowMs
                        return
                    }
                } else {
                    pendingSpikeLat = location.latitude
                    pendingSpikeLng = location.longitude
                    pendingSpikeMs = nowMs
                    return
                }
            } else {
                pendingSpikeLat = null
                pendingSpikeLng = null
            }

            if (!location.hasSpeed() || location.speed <= 0.1f) {
                computedSpeedKmh = impliedSpeedKmh.coerceAtMost(120.0)
            }

            if (distM < 4.0 && computedSpeedKmh < 2.2) {
                if (nowMs - lastEmitMs < 8000L) {
                    return
                }
                isHeartbeat = true
                computedSpeedKmh = 0.0
            } else {
                totalDistanceKm += distM / 1000.0
                if (!location.hasBearing() || location.bearing == 0f) {
                    computedHeading = calculateBearingDeg(
                        prev.latitude, prev.longitude,
                        location.latitude, location.longitude
                    )
                }
            }
        }

        val roundedLat = (location.latitude * 1_000_000.0).roundToInt() / 1_000_000.0
        val roundedLng = (location.longitude * 1_000_000.0).roundToInt() / 1_000_000.0
        val roundedSpeed = (computedSpeedKmh * 10.0).roundToInt() / 10.0
        val roundedAcc = acc.roundToInt().coerceAtLeast(3)

        lastAcceptedLocation = location
        lastEmitMs = nowMs
        lastLat = roundedLat
        lastLng = roundedLng
        lastSpeedKmh = roundedSpeed

        if (roundedSpeed >= 2.0) {
            speedSum += roundedSpeed
            speedSamples += 1
            avgSpeedKmh = ((speedSum / speedSamples) * 10.0).roundToInt() / 10.0
        }
        if (roundedSpeed > maxSpeedKmh) {
            maxSpeedKmh = roundedSpeed
        }

        val livePayload = JSONObject().apply {
            put("busId", currentBusCode)
            put("tripId", currentTripId)
            put("lat", roundedLat)
            put("lng", roundedLng)
            put("speedKmh", roundedSpeed)
            put("heading", ((computedHeading % 360) + 360) % 360)
            put("accuracy", roundedAcc)
            put("status", if (roundedSpeed < 1.2) "stopped" else "running")
            put("updatedAt", nowMs)
        }

        val trailPoint = JSONObject().apply {
            put("lat", roundedLat)
            put("lng", roundedLng)
            put("speedKmh", roundedSpeed)
            put("heading", ((computedHeading % 360) + 360) % 360)
            put("accuracy", roundedAcc)
            put("updatedAt", nowMs)
        }

        if (!isHeartbeat) {
            synchronized(tripTrailBuffer) {
                tripTrailBuffer.add(trailPoint)
                // Nén đều giữ nguyên điểm đầu & điểm cuối thay vì removeAt(0) cắt mất đầu chuyến
                if (tripTrailBuffer.size > MAX_TRAIL_POINTS) {
                    compactBufferKeepingEnds(tripTrailBuffer, MAX_TRAIL_POINTS - 100)
                }
                savedPointsCount = tripTrailBuffer.size
            }
            persistActiveTripToPrefs()
        }

        val distFormatted = String.format(Locale.US, "%.2f", totalDistanceKm)
        statusNote = "Đang ghi chạy nền • ±${roundedAcc}m"
        updateNotification(
            "$currentBusCode • $roundedSpeed km/h • $distFormatted km • $savedPointsCount điểm"
        )
        emitUiBroadcast()

        ioExecutor.execute {
            uploadFixWithOfflineFallback(livePayload, trailPoint, !isHeartbeat)
        }

        if (!isHeartbeat) {
            maybeCheckpointTripRecord(force = false)
        }
    }

    private fun compactBufferKeepingEnds(list: MutableList<JSONObject>, targetSize: Int) {
        if (list.size <= targetSize || targetSize < 3) return
        val compacted = ArrayList<JSONObject>(targetSize)
        compacted.add(list.first())
        val step = (list.size - 2).toDouble() / (targetSize - 2).toDouble()
        for (i in 1 until targetSize - 1) {
            val idx = (i * step).roundToInt().coerceIn(1, list.size - 2)
            compacted.add(list[idx])
        }
        compacted.add(list.last())
        list.clear()
        list.addAll(compacted)
    }

    private fun persistActiveTripToPrefs() {
        try {
            val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val meta = JSONObject().apply {
                put("busCode", currentBusCode)
                put("tripId", currentTripId)
                put("startedAt", tripStartedAtMs)
                put("totalDistanceKm", totalDistanceKm)
                put("avgSpeedKmh", avgSpeedKmh)
                put("maxSpeedKmh", maxSpeedKmh)
            }
            val arr = JSONArray()
            synchronized(tripTrailBuffer) {
                tripTrailBuffer.forEach { arr.put(it) }
            }
            prefs.edit()
                .putString(KEY_ACTIVE_META, meta.toString())
                .putString(KEY_ACTIVE_TRAIL, arr.toString())
                .apply()
        } catch (_: Exception) {
        }
    }

    private fun clearActiveTripPrefs() {
        try {
            getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .remove(KEY_ACTIVE_META)
                .remove(KEY_ACTIVE_TRAIL)
                .apply()
        } catch (_: Exception) {
        }
    }

    /** Tự động đẩy checkpoint vào tripRecords/{tripId} mỗi 25s hoặc mỗi 6 điểm mới để /history luôn có đủ chuyến */
    private fun maybeCheckpointTripRecord(force: Boolean) {
        val now = System.currentTimeMillis()
        val snapshotTrail = synchronized(tripTrailBuffer) {
            if (tripTrailBuffer.size < 2) return
            if (!force && (now - lastCheckpointMs) < 25_000L && (tripTrailBuffer.size - lastCheckpointPoints) < 6) {
                return
            }
            lastCheckpointMs = now
            lastCheckpointPoints = tripTrailBuffer.size
            tripTrailBuffer.map { JSONObject(it.toString()) }
        }

        val busCode = currentBusCode
        val tripId = currentTripId
        val started = tripStartedAtMs
        val distKm = (totalDistanceKm * 100.0).roundToInt() / 100.0
        val avgSpd = avgSpeedKmh
        val maxSpd = maxSpeedKmh

        ioExecutor.execute {
            val record = buildTripRecordJson(
                busCode = busCode,
                tripId = tripId,
                started = started,
                ended = now,
                distKm = distKm,
                avgSpd = avgSpd,
                maxSpd = maxSpd,
                trail = snapshotTrail
            )
            httpJson("PUT", "$FIREBASE_RTDB_URL/tripRecords/$tripId.json", record.toString())
        }
    }

    private fun buildTripRecordJson(
        busCode: String,
        tripId: String,
        started: Long,
        ended: Long,
        distKm: Double,
        avgSpd: Double,
        maxSpd: Double,
        trail: List<JSONObject>
    ): JSONObject {
        val compacted = if (trail.size > 220) {
            val out = ArrayList<JSONObject>(220)
            out.add(trail.first())
            val step = (trail.size - 2).toDouble() / 218.0
            for (i in 1 until 219) {
                out.add(trail[(i * step).roundToInt().coerceIn(1, trail.size - 2)])
            }
            out.add(trail.last())
            out
        } else {
            trail
        }
        val pathArr = JSONArray()
        compacted.forEach { pathArr.put(it) }
        val durationSec = ((ended - started) / 1000L).coerceAtLeast(1L)
        val busPlate = when (busCode) {
            "BUS-01" -> "51B-248.19"
            "BUS-02" -> "51B-392.45"
            "BUS-03" -> "51B-605.88"
            "BUS-04" -> "51B-091.82"
            "BUS-05" -> "51B-234.56"
            else -> busCode
        }
        val routeName = if (busCode == "BUS-01") {
            "Tuyến 05: Tu viện Khánh An → Trường ĐH HUTECH Khu E"
        } else {
            "Hành trình GPS thực tế ($busCode)"
        }
        return JSONObject().apply {
            put("id", tripId)
            put("busId", busCode.lowercase(Locale.US))
            put("busCode", busCode)
            put("busPlate", busPlate)
            put("driverName", if (busCode == "BUS-01") "Nguyễn Văn Minh" else "Tài xế (App Android nền)")
            put("routeId", if (busCode == "BUS-01") "route-khanhan-huteche" else JSONObject.NULL)
            put("routeName", routeName)
            put("routeColor", "#7C3AED")
            put("shift", "morning")
            put("startedAt", started)
            put("endedAt", ended)
            put("durationSec", durationSec)
            put("totalDistanceKm", distKm)
            put("avgSpeedKmh", avgSpd)
            put("maxSpeedKmh", maxSpd)
            put("pointsCount", compacted.size)
            put("source", "real_gps")
            put("attendanceSummary", JSONObject().apply {
                put("total", 0)
                put("boarded", 0)
                put("droppedOff", 0)
                put("absent", 0)
            })
            put("stopArrivals", JSONArray())
            put("path", pathArr)
        }
    }

    private fun uploadFixWithOfflineFallback(
        livePayload: JSONObject,
        trailPoint: JSONObject,
        appendTrail: Boolean
    ) {
        flushOfflineQueueSync()

        val busCode = livePayload.optString("busId", currentBusCode)
        val tripId = livePayload.optString("tripId", currentTripId)
        val okLive = httpJson(
            "PUT",
            "$FIREBASE_RTDB_URL/buses/$busCode/live.json",
            livePayload.toString()
        )
        var okTrail = true
        if (appendTrail) {
            okTrail = httpJson(
                "POST",
                "$FIREBASE_RTDB_URL/buses/$busCode/history/$tripId.json",
                trailPoint.toString()
            )
        }

        if (!okLive || !okTrail) {
            enqueueOfflineFix(livePayload, trailPoint, appendTrail)
            statusNote = "Mất mạng tạm thời — đã lưu bộ đệm ($offlineQueueCount gói)"
            emitUiBroadcast()
        } else {
            val telemetry = JSONObject().apply {
                put("busId", busCode.lowercase(Locale.US))
                put("busCode", busCode)
                put("tripId", tripId)
                put("lat", livePayload.optDouble("lat"))
                put("lng", livePayload.optDouble("lng"))
                put("speedKmh", livePayload.optDouble("speedKmh"))
                put("heading", livePayload.optInt("heading"))
                put("accuracy", livePayload.optInt("accuracy"))
                put("status", livePayload.optString("status"))
                put("timestamp", livePayload.optLong("updatedAt"))
            }
            httpJson("POST", TELEMETRY_API_URL, telemetry.toString())
        }
    }

    private fun stopAndSaveTrip() {
        isRunning = false
        watchdogHandler.removeCallbacks(watchdogRunnable)
        try {
            locationManager?.removeUpdates(this)
        } catch (_: Exception) {
        }
        try {
            if (wakeLock?.isHeld == true) {
                wakeLock?.release()
            }
        } catch (_: Exception) {
        }

        val busCode = currentBusCode
        val tripId = currentTripId
        val started = tripStartedAtMs
        val ended = System.currentTimeMillis()
        val distKm = (totalDistanceKm * 100.0).roundToInt() / 100.0
        val avgSpd = avgSpeedKmh
        val maxSpd = maxSpeedKmh
        val snapshotTrail = synchronized(tripTrailBuffer) {
            tripTrailBuffer.map { JSONObject(it.toString()) }
        }

        statusNote = "Đang lưu hành trình vào Lịch sử..."
        emitUiBroadcast()

        ioExecutor.execute {
            flushOfflineQueueSync()
            if (lastLat != 0.0 && lastLng != 0.0) {
                val finalLive = JSONObject().apply {
                    put("busId", busCode)
                    put("tripId", tripId)
                    put("lat", lastLat)
                    put("lng", lastLng)
                    put("speedKmh", 0)
                    put("heading", 0)
                    put("accuracy", 10)
                    put("status", "completed")
                    put("updatedAt", ended)
                }
                httpJson("PUT", "$FIREBASE_RTDB_URL/buses/$busCode/live.json", finalLive.toString())
            }

            if (snapshotTrail.size >= 2) {
                val record = buildTripRecordJson(
                    busCode = busCode,
                    tripId = tripId,
                    started = started,
                    ended = ended,
                    distKm = distKm,
                    avgSpd = avgSpd,
                    maxSpd = maxSpd,
                    trail = snapshotTrail
                )
                httpJson("PUT", "$FIREBASE_RTDB_URL/tripRecords/$tripId.json", record.toString())
            }

            clearActiveTripPrefs()
            statusNote = "Đã lưu xong chuyến ($distKm km • ${snapshotTrail.size} điểm)"
            emitUiBroadcast()
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
        }
    }

    private fun enqueueOfflineFix(
        livePayload: JSONObject,
        trailPoint: JSONObject,
        appendTrail: Boolean
    ) {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val arr = try {
            JSONArray(prefs.getString(KEY_OFFLINE_QUEUE, "[]"))
        } catch (_: Exception) {
            JSONArray()
        }
        val item = JSONObject().apply {
            put("live", livePayload)
            put("trail", trailPoint)
            put("append", appendTrail)
        }
        arr.put(item)
        while (arr.length() > 600) {
            arr.remove(0)
        }
        offlineQueueCount = arr.length()
        prefs.edit().putString(KEY_OFFLINE_QUEUE, arr.toString()).apply()
    }

    private fun flushOfflineQueueSync() {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val arr = try {
            JSONArray(prefs.getString(KEY_OFFLINE_QUEUE, "[]"))
        } catch (_: Exception) {
            return
        }
        if (arr.length() == 0) {
            offlineQueueCount = 0
            return
        }
        val remaining = JSONArray()
        var broken = false
        for (i in 0 until arr.length()) {
            val obj = arr.optJSONObject(i) ?: continue
            if (broken) {
                remaining.put(obj)
                continue
            }
            val live = obj.optJSONObject("live") ?: continue
            val trail = obj.optJSONObject("trail")
            val append = obj.optBoolean("append", true)
            val busCode = live.optString("busId", currentBusCode)
            val tripId = live.optString("tripId", currentTripId)
            val ok1 = httpJson("PUT", "$FIREBASE_RTDB_URL/buses/$busCode/live.json", live.toString())
            val ok2 = if (append && trail != null) {
                httpJson("POST", "$FIREBASE_RTDB_URL/buses/$busCode/history/$tripId.json", trail.toString())
            } else true
            if (!ok1 || !ok2) {
                broken = true
                remaining.put(obj)
            }
        }
        offlineQueueCount = remaining.length()
        prefs.edit().putString(KEY_OFFLINE_QUEUE, remaining.toString()).apply()
    }

    private fun httpJson(method: String, urlStr: String, body: String): Boolean {
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                requestMethod = method
                connectTimeout = 6000
                readTimeout = 6000
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=UTF-8")
            }
            OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { writer ->
                writer.write(body)
                writer.flush()
            }
            conn.responseCode in 200..299
        } catch (_: Exception) {
            false
        } finally {
            conn?.disconnect()
        }
    }

    private fun emitUiBroadcast() {
        sendBroadcast(Intent(BROADCAST_STATUS).setPackage(packageName))
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val ch = NotificationChannel(
                CHANNEL_ID,
                "Phát GPS Xe Buýt Chạy Nền",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Giữ GPS chạy liên tục kể cả khi tắt/khóa màn hình điện thoại"
            }
            val nm = getSystemService(NotificationManager::class.java)
            nm?.createNotificationChannel(ch)
        }
    }

    private fun buildNotification(contentText: String): Notification {
        val openIntent = Intent(this, MainActivity::class.java)
        val pi = PendingIntent.getActivity(
            this,
            0,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_launcher_bus)
            .setContentTitle("School Bus GPS — Đang ghi nền ($currentBusCode)")
            .setContentText(contentText)
            .setContentIntent(pi)
            .setOngoing(true)
            .setSilent(true)
            .build()
    }

    private fun updateNotification(contentText: String) {
        val nm = getSystemService(NotificationManager::class.java)
        nm?.notify(NOTIFICATION_ID, buildNotification(contentText))
    }

    private fun haversineMeters(lat1: Double, lon1: Double, lat2: Double, lon2: Double): Double {
        val r = 6_371_000.0
        val dLat = Math.toRadians(lat2 - lat1)
        val dLon = Math.toRadians(lon2 - lon1)
        val a = sin(dLat / 2) * sin(dLat / 2) +
            cos(Math.toRadians(lat1)) * cos(Math.toRadians(lat2)) *
            sin(dLon / 2) * sin(dLon / 2)
        return r * 2.0 * atan2(sqrt(a), sqrt(1.0 - a))
    }

    private fun calculateBearingDeg(lat1: Double, lon1: Double, lat2: Double, lon2: Double): Int {
        val rLat1 = Math.toRadians(lat1)
        val rLat2 = Math.toRadians(lat2)
        val dLon = Math.toRadians(lon2 - lon1)
        val y = sin(dLon) * cos(rLat2)
        val x = cos(rLat1) * sin(rLat2) - sin(rLat1) * cos(rLat2) * cos(dLon)
        return (((Math.toDegrees(atan2(y, x)) + 360.0) % 360.0).roundToInt())
    }

    @Deprecated("Deprecated in Android API 29")
    override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
    override fun onProviderEnabled(provider: String) {}
    override fun onProviderDisabled(provider: String) {}
}
