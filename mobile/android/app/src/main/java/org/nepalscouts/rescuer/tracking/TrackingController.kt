package org.nepalscouts.rescuer.tracking

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import androidx.core.content.ContextCompat
import org.nepalscouts.rescuer.security.SecureSessionStore

object TrackingController {
    fun allowed(context: Context) =
        listOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
            .any { ContextCompat.checkSelfPermission(context, it) == PackageManager.PERMISSION_GRANTED }

    /** Call from a visible screen: Android does not let a location service start from the background. */
    fun start(context: Context, missionId: String?, lowData: Boolean): Boolean {
        if (!allowed(context)) return false
        SecureSessionStore(context).apply {
            setMission(missionId)
            setLowData(lowData)
            setTrackingActive(true)
        }
        ContextCompat.startForegroundService(context, Intent(context, RescueLocationService::class.java))
        return true
    }

    fun stop(context: Context) {
        SecureSessionStore(context).setTrackingActive(false)
        context.stopService(Intent(context, RescueLocationService::class.java))
        RescueLocationService.scheduleSync(context, last = true)
    }
}
