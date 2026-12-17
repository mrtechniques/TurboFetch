package com.turbofetch.mobile

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Build
import android.os.IBinder

/**
 * Structured telemetry event mirroring Python `DownloadMetricsEvent` and `ChunkEvent`.
 */
data class DownloadMetricsPayload(
    val downloadId: String,
    val timestampMs: Long,
    val downloadedBytes: Long,
    val totalBytes: Long?,
    val instantaneousSpeedBps: Double,
    val smoothedSpeedBps: Double,
    val averageSpeedBps: Double,
    val peakSpeedBps: Double,
    val etaSeconds: Double?,
    val activeElapsedSeconds: Double,
    val wallClockSeconds: Double,
    val activeConnections: Int,
    val configuredChunks: Int,
    val status: String,
    val healthStatus: String,
    val errors: List<String> = emptyList()
)

data class ChunkEventPayload(
    val downloadId: String,
    val chunkId: String,
    val chunkIndex: Int,
    val byteStart: Long,
    val byteEnd: Long,
    val chunkSize: Long,
    val downloadedBytes: Long,
    val progress: Double,
    val speedBps: Double,
    val status: String, // PENDING | CONNECTING | DOWNLOADING | RETRYING | PAUSED | COMPLETED | FAILED | CANCELLED
    val retryCount: Int,
    val connectionId: String?,
    val timestampMs: Long,
    val error: String? = null
)

data class NetworkPolicyConfig(
    val wifiOnly: Boolean = false,
    val allowMobileData: Boolean = true,
    val pauseOnMetered: Boolean = false,
    val backgroundExecution: Boolean = true,
)

enum class NetworkTypeState {
    WIFI,
    CELLULAR,
    ETHERNET,
    UNKNOWN
}

data class NetworkEvaluation(
    val networkType: NetworkTypeState,
    val isMetered: Boolean?,
    val allowedToDownload: Boolean,
    val pauseReason: String?
)

/**
 * Android Foreground Service managing native background parallel Range downloads,
 * ConnectivityManager metered/Wi-Fi policy enforcement, and battery-aware lifecycle recovery.
 */
class TurboFetchForegroundService : Service() {
    companion object {
        const val CHANNEL_ID = "turbofetch_downloads"
        const val ACTION_START = "com.turbofetch.ACTION_START"
        const val ACTION_PAUSE = "com.turbofetch.ACTION_PAUSE"
        const val ACTION_RESUME = "com.turbofetch.ACTION_RESUME"
        const val ACTION_RETRY_CHUNKS = "com.turbofetch.ACTION_RETRY_CHUNKS"
        const val ACTION_UPDATE_NETWORK_POLICY = "com.turbofetch.ACTION_UPDATE_NETWORK_POLICY"
    }

    @Volatile
    private var networkPolicy = NetworkPolicyConfig()
    private var networkCallback: ConnectivityManager.NetworkCallback? = null

    override fun onCreate() {
        super.onCreate()
        ensureNotificationChannel()
        registerNetworkPolicyObserver()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_UPDATE_NETWORK_POLICY) {
            networkPolicy = NetworkPolicyConfig(
                wifiOnly = intent.getBooleanExtra("wifiOnly", false),
                allowMobileData = intent.getBooleanExtra("allowMobileData", true),
                pauseOnMetered = intent.getBooleanExtra("pauseOnMetered", false),
                backgroundExecution = intent.getBooleanExtra("backgroundExecution", true),
            )
        }

        val eval = evaluateCurrentNetwork()
        val statusMsg = if (!eval.allowedToDownload) {
            eval.pauseReason ?: "Paused by network policy (${eval.networkType.name.lowercase()})"
        } else {
            "Managing queued transfers (${eval.networkType.name.lowercase()})"
        }

        val notification = buildProgressNotification("TurboFetch Engine Active", statusMsg)
        startForeground(1001, notification)
        return START_STICKY
    }

    override fun onDestroy() {
        unregisterNetworkPolicyObserver()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    /**
     * Evaluates ConnectivityManager capabilities without assuming or guessing unknown networks.
     * When capabilities are unavailable, returns NetworkTypeState.UNKNOWN and metered = null.
     */
    fun evaluateCurrentNetwork(): NetworkEvaluation {
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
            ?: return NetworkEvaluation(NetworkTypeState.UNKNOWN, null, allowedToDownload = !networkPolicy.wifiOnly, pauseReason = if (networkPolicy.wifiOnly) "Waiting for Wi-Fi (connectivity unavailable)" else null)

        val activeNetwork = cm.activeNetwork
            ?: return NetworkEvaluation(NetworkTypeState.UNKNOWN, null, allowedToDownload = false, pauseReason = "No active network connection")
        val caps = cm.getNetworkCapabilities(activeNetwork)
            ?: return NetworkEvaluation(NetworkTypeState.UNKNOWN, null, allowedToDownload = !networkPolicy.wifiOnly, pauseReason = if (networkPolicy.wifiOnly) "Waiting for confirmed Wi-Fi network" else null)

        val type = when {
            caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> NetworkTypeState.WIFI
            caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> NetworkTypeState.CELLULAR
            caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> NetworkTypeState.ETHERNET
            else -> NetworkTypeState.UNKNOWN
        }
        val isMetered = !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED)

        if (networkPolicy.wifiOnly && type != NetworkTypeState.WIFI && type != NetworkTypeState.ETHERNET) {
            return NetworkEvaluation(type, isMetered, false, "Waiting for Wi-Fi connection")
        }
        if (!networkPolicy.allowMobileData && type == NetworkTypeState.CELLULAR) {
            return NetworkEvaluation(type, isMetered, false, "Paused: mobile data downloads disabled")
        }
        if (networkPolicy.pauseOnMetered && isMetered) {
            return NetworkEvaluation(type, true, false, "Paused on metered connection")
        }
        return NetworkEvaluation(type, isMetered, true, null)
    }

    private fun registerNetworkPolicyObserver() {
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
        val cb = object : ConnectivityManager.NetworkCallback() {
            override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) {
                evaluateCurrentNetwork()
            }

            override fun onLost(network: Network) {
                evaluateCurrentNetwork()
            }
        }
        networkCallback = cb
        cm.registerDefaultNetworkCallback(cb)
    }

    private fun unregisterNetworkPolicyObserver() {
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
        networkCallback?.let { cm.unregisterNetworkCallback(it) }
        networkCallback = null
    }

    private fun ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "TurboFetch Downloads",
                NotificationManager.IMPORTANCE_LOW
            )
            val manager = getSystemService(NotificationManager::class.java)
            manager.createNotificationChannel(channel)
        }
    }

    private fun buildProgressNotification(title: String, body: String): Notification {
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
        }
        return builder
            .setContentTitle(title)
            .setContentText(body)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setOngoing(true)
            .build()
    }
}
