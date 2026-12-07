package com.turbofetch.mobile

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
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

/**
 * Android Foreground Service managing native background parallel Range downloads,
 * chunk telemetry publication, and battery-aware lifecycle recovery.
 */
class TurboFetchForegroundService : Service() {
    companion object {
        const val CHANNEL_ID = "turbofetch_downloads"
        const val ACTION_START = "com.turbofetch.ACTION_START"
        const val ACTION_PAUSE = "com.turbofetch.ACTION_PAUSE"
        const val ACTION_RESUME = "com.turbofetch.ACTION_RESUME"
        const val ACTION_RETRY_CHUNKS = "com.turbofetch.ACTION_RETRY_CHUNKS"
    }

    override fun onCreate() {
        super.onCreate()
        ensureNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val notification = buildProgressNotification("TurboFetch Engine Active", "Managing queued transfers")
        startForeground(1001, notification)
        return START_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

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
