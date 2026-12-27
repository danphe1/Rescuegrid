package org.nepalscouts.rescuer.tracking

import android.annotation.SuppressLint
import android.app.Notification
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.BatteryManager
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import com.google.android.gms.location.LocationCallback
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationResult
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import org.nepalscouts.rescuer.MainActivity
import org.nepalscouts.rescuer.data.LocationPoint
import org.nepalscouts.rescuer.data.RescueDatabase
import org.nepalscouts.rescuer.security.SecureSessionStore
import org.nepalscouts.rescuer.sync.LocationSyncWorker
import java.util.UUID

class RescueLocationService : Service() {
    companion object {
        const val CHANNEL_ID = "rescue_tracking"
        const val NOTIFICATION_ID = 2009
        const val STOPPED_NOTIFICATION_ID = 2010

        /** While tracking, one upload at a time is enough. After the last position, one more is added so that nothing is left. */
        fun scheduleSync(context: Context, last: Boolean = false) {
            val constraints = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()
            val work = OneTimeWorkRequestBuilder<LocationSyncWorker>().setConstraints(constraints).build()
            val policy = if (last) ExistingWorkPolicy.APPEND_OR_REPLACE else ExistingWorkPolicy.KEEP
            WorkManager.getInstance(context).enqueueUniqueWork("rescue-gps-sync", policy, work)
        }
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val fused by lazy { LocationServices.getFusedLocationProviderClient(this) }
    private val session by lazy { SecureSessionStore(this) }
    private val dao by lazy { RescueDatabase.get(this).locationDao() }

    private val callback = object : LocationCallback() {
        override fun onLocationResult(result: LocationResult) {
            result.locations.forEach { location ->
                val battery = getSystemService(BatteryManager::class.java)
                    ?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)
                    ?.takeIf { it in 0..100 }
                val point = LocationPoint(
                    id = UUID.randomUUID().toString(),
                    missionId = session.missionId(),
                    latitude = location.latitude,
                    longitude = location.longitude,
                    accuracy = if (location.hasAccuracy()) location.accuracy else null,
                    battery = battery,
                    capturedAt = location.time.takeIf { it > 0 } ?: System.currentTimeMillis()
                )
                scope.launch {
                    dao.insert(point)
                    scheduleSync(this@RescueLocationService)
                    if (session.trackingActive()) updateNotification(dao.pendingCount(), point.accuracy)
                }
            }
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // Android starts this service again without an intent after it had to stop the app.
        val wanted = intent != null || session.trackingActive()
        if (!wanted || !TrackingController.allowed(this) || !enterForeground()) {
            if (wanted) tellTrackingStopped()
            stopSelf()
            return START_NOT_STICKY
        }
        startTracking()
        return START_STICKY
    }

    private fun enterForeground(): Boolean {
        val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION else 0
        return runCatching { ServiceCompat.startForeground(this, NOTIFICATION_ID, notification("Starting GPS…"), type) }.isSuccess
    }

    /** Never fail silently: the rescuer believes that Command can see them. */
    private fun tellTrackingStopped() {
        session.setTrackingActive(false)
        val message = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_dialog_alert)
            .setContentTitle("GPS tracking stopped")
            .setContentText("Open RescueGrid to start it again.")
            .setAutoCancel(true)
            .setContentIntent(openApp())
            .build()
        ContextCompat.getSystemService(this, android.app.NotificationManager::class.java)?.notify(STOPPED_NOTIFICATION_ID, message)
    }

    private fun openApp() = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

    @SuppressLint("MissingPermission") // onStartCommand checked it.
    private fun startTracking() {
        session.setTrackingActive(true)
        val lowData = session.lowData()
        val request = LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, if (lowData) 30_000L else 15_000L)
            .setMinUpdateIntervalMillis(if (lowData) 15_000L else 8_000L)
            .setMaxUpdateDelayMillis(if (lowData) 120_000L else 30_000L)
            .build()
        fused.removeLocationUpdates(callback)
        fused.requestLocationUpdates(request, callback, mainLooper)
        updateNotification(0, null)
    }

    private fun notification(message: String): Notification {
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .setContentTitle("Nepal Scouts Rescue — GPS active")
            .setContentText(message)
            .setSubText("Stops when the mission ends")
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(openApp())
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()
    }

    private fun updateNotification(queued: Int, accuracy: Float?) {
        val mode = if (session.lowData()) "Low data" else "Standard"
        val accuracyText = accuracy?.let { " · ±${it.toInt()}m" } ?: ""
        ContextCompat.getSystemService(this, android.app.NotificationManager::class.java)
            ?.notify(NOTIFICATION_ID, notification("$mode · $queued queued$accuracyText"))
    }

    override fun onDestroy() {
        fused.removeLocationUpdates(callback)
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null
}
