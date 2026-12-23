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
import android.os.IBinder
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
 * Android Foreground Location Service — ghi & gửi GPS liên tục ngay cả khi TẮT/KHÓA MÀN HÌNH.
 * Đồng bộ trực tiếp với Firebase RTDB (buses/{busCode}/live & history/{tripId}) + Server /api/gps/telemetry
 * và tự lưu bản ghi hoàn chỉnh vào tripRecords/{tripId} khi tài xế dừng chuyến.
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

    private var tripStartedAtMs: Long = 0L
    private var lastAcceptedLocation: Location? = null
    private var lastEmitMs: Long = 0L
    private var speedSum: Double = 0.0
    private var speedSamples: Int = 0
    private val tripTrailBuffer = mutableListOf<JSONObject>()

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
            ACTION_START, null -> {
                val busCode = intent?.getStringExtra(EXTRA_BUS_CODE)
                    ?.trim()
                    ?.uppercase(Locale.US)
                    ?.ifEmpty { "BUS-01" } ?: currentBusCode
                startTracking(busCode)
                return START_STICKY
            }
        }
        return START_STICKY
    }

    private fun startTracking(busCode: String) {
        if (isRunning && currentBusCode == busCode) {
            emitUiBroadcast()
            return
        }

        currentBusCode = busCode
        tripStartedAtMs = System.currentTimeMillis()
        val sdf = SimpleDateFormat("yyyyMMdd-HHmm", Locale.US)
        val suffix = busCode.replace("BUS-", "")
        currentTripId = "trip-${sdf.format(Date(tripStartedAtMs))}-$suffix-apk"

        lastAcceptedLocation = null
        lastEmitMs = 0L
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
        statusNote = "Đang dò vệ tinh GPS..."
        isRunning = true

        val notification = buildNotification("Đang khởi động GPS chạy nền cho $busCode...")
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
                    this
                )
            }
            if (lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                lm.requestLocationUpdates(
                    LocationManager.NETWORK_PROVIDER,
                    5000L,
                    12f,
                    this
                )
            }
            val lastKnown = lm.getLastKnownLocation(LocationManager.GPS_PROVIDER)
                ?: lm.getLastKnownLocation(LocationManager.NETWORK_PROVIDER)
            if (lastKnown != null) {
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
        val acc = location.accuracy
        // Lọc điểm nhiễu độ chính xác kém (> 65m) nếu đã có điểm trước đó
        if (acc > 65f && lastAcceptedLocation != null) {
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
            val dtSec = ((nowMs - lastEmitMs).coerceAtLeast(500L)) / 1000.0
            val impliedSpeedKmh = (distM / 1000.0) / (dtSec / 3600.0)

            // Lọc bước nhảy spike bất thường (> 130 km/h và > 45m)
            if (impliedSpeedKmh > 130.0 && distM > 45.0) {
                return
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
                if (tripTrailBuffer.size > 600) {
                    tripTrailBuffer.removeAt(0)
                }
                savedPointsCount = tripTrailBuffer.size
            }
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
    }

    private fun uploadFixWithOfflineFallback(
        livePayload: JSONObject,
        trailPoint: JSONObject,
        appendTrail: Boolean
    ) {
        // 1. Đẩy bù hàng đợi offline (nếu có điểm từ lúc rớt 3G/4G)
        flushOfflineQueueSync()

        // 2. Đẩy điểm sống lên Firebase RTDB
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
            // 3. Đồng thời đẩy về Server API /api/gps/telemetry (không chặn nếu lỗi)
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
                val pathArr = JSONArray()
                snapshotTrail.forEach { pathArr.put(it) }
                val durationSec = ((ended - started) / 1000L).coerceAtLeast(1L)
                val record = JSONObject().apply {
                    put("id", tripId)
                    put("busId", busCode.lowercase(Locale.US))
                    put("busCode", busCode)
                    put("busPlate", if (busCode == "BUS-01") "51B-248.19" else busCode)
                    put("driverName", "Tài xế (App Android nền)")
                    put("routeId", if (busCode == "BUS-01") "route-khanhan-huteche" else JSONObject.NULL)
                    put("routeName", "Hành trình GPS thực tế ($busCode)")
                    put("routeColor", "#7C3AED")
                    put("shift", "morning")
                    put("startedAt", started)
                    put("endedAt", ended)
                    put("durationSec", durationSec)
                    put("totalDistanceKm", distKm)
                    put("avgSpeedKmh", avgSpd)
                    put("maxSpeedKmh", maxSpd)
                    put("pointsCount", snapshotTrail.size)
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
                httpJson("PUT", "$FIREBASE_RTDB_URL/tripRecords/$tripId.json", record.toString())
            }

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
        while (arr.length() > 300) {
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
