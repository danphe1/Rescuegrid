package org.nepalscouts.rescuer.sync

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import org.json.JSONArray
import org.json.JSONObject
import org.nepalscouts.rescuer.data.LocationPoint
import org.nepalscouts.rescuer.data.RescueDatabase
import org.nepalscouts.rescuer.network.ApiException
import org.nepalscouts.rescuer.network.RescueApi
import org.nepalscouts.rescuer.security.SecureSessionStore
import org.nepalscouts.rescuer.tracking.TrackingController
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

class LocationSyncWorker(appContext: Context, params: WorkerParameters) : CoroutineWorker(appContext, params) {
    private val iso = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }

    override suspend fun doWork(): Result {
        // A mission start that waits on the phone must arrive first, or its positions belong to no mission.
        if (!ActionSync.flush(applicationContext)) return Result.retry()

        val session = SecureSessionStore(applicationContext)
        val db = RescueDatabase.get(applicationContext)
        val dao = db.locationDao()
        val batchSize = if (session.lowData()) 80 else 40
        while (true) {
            val token = session.deviceToken() ?: return Result.failure()
            val points = dao.pending(batchSize)
            if (points.isEmpty()) return Result.success()
            val body = JSONObject().put("action", "location").put("points", JSONArray(points.map(::json)))
            try {
                val answer = RescueApi().postRaw(token, body)
                dao.markSynced(points.map { it.id }, System.currentTimeMillis())
                dao.pruneSynced(System.currentTimeMillis() - 7L * 24 * 60 * 60 * 1000)
                // Command can end a mission while this app is closed.
                if (answer.optString("mission_status") == "ended" && db.offlineActionDao().waitingTypes().none { it == "start" }) {
                    TrackingController.stop(applicationContext)
                }
            } catch (e: ApiException) {
                dao.markFailed(points.map { it.id })
                return if (ActionRules.next("location", e.status, e.code) == ActionRules.Next.RETRY) Result.retry() else Result.failure()
            }
        }
    }

    private fun json(p: LocationPoint) = JSONObject()
        .put("latitude", p.latitude)
        .put("longitude", p.longitude)
        .put("accuracy", p.accuracy?.toDouble())
        .put("battery", p.battery)
        .put("recorded_at", iso.format(Date(p.capturedAt)))
        .put("client_event_id", p.id)
}
