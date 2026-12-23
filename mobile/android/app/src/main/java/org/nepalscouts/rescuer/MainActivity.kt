package org.nepalscouts.rescuer

import android.Manifest
import android.annotation.SuppressLint
import android.app.AlertDialog
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.MotionEvent
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Switch
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import org.nepalscouts.rescuer.data.LocationPoint
import org.nepalscouts.rescuer.data.RescueDatabase
import org.nepalscouts.rescuer.network.ApiException
import org.nepalscouts.rescuer.network.RescueApi
import org.nepalscouts.rescuer.network.RescueStatus
import org.nepalscouts.rescuer.ptt.PttAudioService
import org.nepalscouts.rescuer.security.SecureSessionStore
import org.nepalscouts.rescuer.sync.ActionRules
import org.nepalscouts.rescuer.sync.ActionSync
import org.nepalscouts.rescuer.sync.OfflineActionQueue
import org.nepalscouts.rescuer.tracking.RescueLocationService
import org.nepalscouts.rescuer.tracking.TrackingController
import java.util.UUID

class MainActivity : AppCompatActivity() {
    private companion object { const val SOS_HOLD = "SOS — HOLD 3 SECONDS" }

    private val session by lazy { SecureSessionStore(this) }
    private val api = RescueApi()
    private lateinit var root: LinearLayout
    private var current: RescueStatus? = null
    private var pendingStartAfterPermission = false
    private val sosHandler = Handler(Looper.getMainLooper())
    private var sosArmed = false
    private var sosWaiting = false
    private var stepsWaiting = 0
    private var offline = false
    private var polling: Job? = null

    private val permissionLauncher = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { grants ->
        val locationGranted = grants[Manifest.permission.ACCESS_FINE_LOCATION] == true || grants[Manifest.permission.ACCESS_COARSE_LOCATION] == true
        if (locationGranted && pendingStartAfterPermission) {
            pendingStartAfterPermission = false
            startTrackingForCurrentMission()
        } else if (!locationGranted) toast("Location permission is required for rescue tracking.")
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(18), dp(18), dp(28))
            setBackgroundColor(Color.rgb(247, 249, 247))
        }
        setContentView(ScrollView(this).apply { addView(root) })
        session.deviceToken()?.let { restoreSession(it) } ?: showLogin()
    }

    private fun showLogin(message: String? = null) {
        current = null; root.removeAllViews(); title("RescueGrid Responder")
        text("Native field app · Android 7+ · Low Data ready", 14f)
        if (!message.isNullOrBlank()) text(message, 14f, Color.rgb(180, 35, 35))
        val phone = EditText(this).apply { hint = "Phone number"; inputType = android.text.InputType.TYPE_CLASS_PHONE }
        val pin = EditText(this).apply { hint = "Rescuer code"; inputType = android.text.InputType.TYPE_CLASS_NUMBER or android.text.InputType.TYPE_NUMBER_VARIATION_PASSWORD }
        root.addView(phone, matchWrap()); root.addView(pin, matchWrap())
        button("LOGIN", Color.rgb(5, 93, 55)) {
            val p = phone.text.toString().trim(); val code = pin.text.toString().trim()
            if (p.isBlank() || code.isBlank()) return@button toast("Enter phone number and rescuer code.")
            it.isEnabled = false
            lifecycleScope.launch {
                runCatching { api.login(p, code) }.onSuccess { result -> takeOver(p); session.saveDeviceToken(result.token); if (refresh(result.token, tell = true)) startStatusPolling() }
                    .onFailure { e -> toast(e.message ?: "Login failed"); it.isEnabled = true }
            }
        }
        text("Your device must be approved by Rescue Command before mission actions are enabled. GPS is not started by login.", 13f)
    }

    /** Records of the previous person on this phone must not go out under a new sign-in. */
    private suspend fun takeOver(phone: String) {
        val owner = phone.filter(Char::isDigit).takeLast(10)
        if (session.owner() != owner) withContext(Dispatchers.IO) { RescueDatabase.get(this@MainActivity).clearAllTables() }
        session.setOwner(owner)
    }

    private fun restoreSession(token: String) {
        root.removeAllViews(); title("RescueGrid Responder"); text("Opening your saved session…", 15f)
        lifecycleScope.launch {
            // Show the saved status first, so that SOS and mission steps work without a connection.
            api.savedStatus(session.savedStatus())?.let { applyStatus(it, dao().waitingTypes(), fromServer = false) }
            if (refresh(token)) startStatusPolling()
        }
    }

    private fun dao() = RescueDatabase.get(this).offlineActionDao()

    /** Returns false only when the server says that this phone is signed out. Being offline never signs anyone out. */
    private suspend fun refresh(token: String, tell: Boolean = false): Boolean {
        // Read before the request: a step that is sent in the meantime may be missing from the answer.
        val waiting = dao().waitingTypes()
        try {
            val status = api.status(token) { session.saveStatus(it) }
            offline = false
            applyStatus(status, waiting, fromServer = true)
        } catch (e: ApiException) {
            if (e.status == 401) {
                TrackingController.stop(this); session.clear(); showLogin("You were signed out. Please log in again."); return false
            }
            offline = true
            if (tell) toast(e.message ?: "Could not refresh")
            if (current != null) renderHome() else showOffline(token)
        }
        return true
    }

    private fun showOffline(token: String) {
        root.removeAllViews(); title("RescueGrid Responder")
        text("No connection, and no saved status on this phone yet.", 15f)
        button("TRY AGAIN", Color.rgb(5, 93, 55)) { restoreSession(token) }
        sosHoldButton(root)
    }

    private fun applyStatus(status: RescueStatus, waiting: List<String>, fromServer: Boolean) {
        val shown = status.copy(operationalStatus = ActionRules.operational(status.operationalStatus, waiting))
        current = shown; sosWaiting = "sos" in waiting; stepsWaiting = waiting.size; session.setMission(status.activeMissionId)
        val tracks = ActionRules.tracks(shown.operationalStatus)
        if (!tracks && session.trackingActive() && fromServer) TrackingController.stop(this)
        // Android may have closed the app during a mission.
        if (tracks && !session.trackingActive() && TrackingController.allowed(this) && lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) {
            TrackingController.start(this, status.activeMissionId, session.lowData())
        }
        renderHome()
    }

    /** Saves a step on the phone, shows it at once, then tries to send it. WorkManager keeps trying after that. */
    private fun record(event: String, onSaved: () -> Unit = {}) {
        lifecycleScope.launch {
            val payload = JSONObject().put("action", event).put("event", event)
            RescueDatabase.get(this@MainActivity).locationDao().recent(1).firstOrNull()
                ?.takeIf { System.currentTimeMillis() - it.capturedAt < 120_000 }
                ?.let { payload.put("latitude", it.latitude).put("longitude", it.longitude).put("accuracy", it.accuracy?.toDouble()) }
            OfflineActionQueue.enqueue(this@MainActivity, event, payload)
            current?.let { applyStatus(it, dao().waitingTypes(), fromServer = event == "end") } ?: run { sosWaiting = event == "sos" }
            onSaved()
            val sent = ActionSync.flush(this@MainActivity)
            session.deviceToken()?.let { if (current != null) refresh(it) }
            toast(if (sent) "Received by the server" else "Saved on this phone. It is sent when a connection returns.")
        }
    }

    private fun renderHome() {
        val s = current ?: return
        root.removeAllViews(); title("RescueGrid Responder"); text(s.rescuerName, 20f)
        text(listOfNotNull(s.teamName, s.incidentName).joinToString(" · ").ifBlank { "No active assignment" }, 14f)
        statusCard("OPERATIONAL", s.operationalStatus.replace('_', ' ').uppercase(), Color.rgb(18, 89, 160))
        if (offline) text("No connection. This is the last known status. New steps are saved on this phone.", 14f, Color.rgb(180, 85, 0))
        if (stepsWaiting > 0) text("$stepsWaiting not sent yet", 14f, Color.rgb(180, 85, 0))
        val sos = sosLabel()
        val safetyColor = if (sos != null || s.safetyStatus == "sos") Color.rgb(190, 32, 38) else Color.rgb(5, 110, 68)
        statusCard("SAFETY", sos ?: s.safetyStatus.replace('_', ' ').uppercase(), safetyColor)
        statusCard("GPS", if (session.trackingActive()) "TRACKING ACTIVE" else "TRACKING STOPPED", if (session.trackingActive()) Color.rgb(5, 110, 68) else Color.DKGRAY)
        if (s.messages.isNotEmpty()) statusCard("COMMAND", "${s.messages.size} UNREAD", Color.rgb(190, 32, 38))

        if (s.approvalStatus != "approved") {
            text("Device status: ${s.approvalStatus.uppercase()}. Rescue Command approval is required before field actions.", 15f, Color.rgb(180, 85, 0))
            button("REFRESH APPROVAL", Color.rgb(5, 93, 55)) { refreshStatus() }; button("LOG OUT", Color.DKGRAY) { logout() }; sosHoldButton(root); return
        }

        s.task?.let { text("Task: $it", 15f) }; s.safeDueAt?.let { text("Next SAFE check: $it", 13f) }
        val lowData = Switch(this).apply { text = "Low Data Mode"; isChecked = session.lowData(); setOnCheckedChangeListener { _, checked -> session.setLowData(checked) } }
        root.addView(lowData, matchWrap()); text("Low Data keeps GPS recording locally and batches uploads. Maps and media stay on-demand.", 12f)

        val actions = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(0, dp(10), 0, 0) }; root.addView(actions, matchWrap())
        primaryButton(actions, if (s.operationalStatus == "on_mission") "MISSION ACTIVE" else "START MISSION", Color.rgb(5, 110, 68), !ActionRules.tracks(s.operationalStatus)) { startMission() }
        primaryButton(actions, "MAP", Color.rgb(18, 89, 160), true) { startActivity(Intent(this, MapActivity::class.java)) }
        primaryButton(actions, "CHECK IN", Color.rgb(18, 89, 160), true) { showCheckIn() }
        primaryButton(actions, "MESSAGE", Color.rgb(18, 89, 160), true) { showMessage() }
        primaryButton(actions, "PUSH-TO-TALK · TEAM / COMMAND", Color.rgb(6, 59, 120), true) {
            startActivity(
                Intent(this, PttActivity::class.java)
                    .putExtra(PttAudioService.EXTRA_TEAM, s.teamName.orEmpty())
            )
        }
        sosHoldButton(actions)

        button("COMMAND INBOX", if (s.messages.isNotEmpty()) Color.rgb(190, 32, 38) else Color.rgb(18, 89, 160)) { startActivity(Intent(this, CommandInboxActivity::class.java)) }
        button("MISSION DETAILS", Color.rgb(18, 89, 160)) { startActivity(Intent(this, MissionActivity::class.java)) }
        button("ACTIVITY TIMELINE", Color.rgb(18, 89, 160)) { startActivity(Intent(this, ActivityTimelineActivity::class.java)) }
        button("EVIDENCE PHOTOS", Color.rgb(18, 89, 160)) { startActivity(Intent(this, EvidenceActivity::class.java)) }
        button("OFFLINE SYNC / QUEUE", Color.rgb(75, 88, 100)) { startActivity(Intent(this, OfflineSyncActivity::class.java)) }
        if (s.operationalStatus == "on_mission") {
            button("I AM SAFE", Color.rgb(5, 110, 68)) { record("safe") }
            button("RETURNING", Color.rgb(194, 120, 0)) { record("returning") }
        } else if (s.operationalStatus == "returning") button("END MISSION & STOP TRACKING", Color.rgb(120, 35, 35)) { record("end") }
        button("REFRESH", Color.DKGRAY) { refreshStatus() }; button("LOG OUT", Color.DKGRAY) { logout() }
    }

    private fun startMission() = record("start") { requestPermissionsAndStart() }

    /** The SOS is saved and sent first. A fresh position follows when the phone finds one. */
    @SuppressLint("MissingPermission")
    private fun raiseSos() = record("sos") {
        if (TrackingController.allowed(this)) {
            LocationServices.getFusedLocationProviderClient(this).getCurrentLocation(Priority.PRIORITY_HIGH_ACCURACY, null).addOnSuccessListener { fix ->
                if (fix != null) lifecycleScope.launch {
                    RescueDatabase.get(this@MainActivity).locationDao().insert(
                        LocationPoint(UUID.randomUUID().toString(), session.missionId(), fix.latitude, fix.longitude, if (fix.hasAccuracy()) fix.accuracy else null, null, System.currentTimeMillis())
                    )
                    RescueLocationService.scheduleSync(this@MainActivity, last = true)
                }
            }
        }
    }

    private fun requestPermissionsAndStart() {
        val permissions = mutableListOf<String>()
        val hasLocation = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED || ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
        if (!hasLocation) { permissions += Manifest.permission.ACCESS_FINE_LOCATION; permissions += Manifest.permission.ACCESS_COARSE_LOCATION }
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) permissions += Manifest.permission.POST_NOTIFICATIONS
        if (permissions.isNotEmpty()) { pendingStartAfterPermission = true; permissionLauncher.launch(permissions.toTypedArray()) } else startTrackingForCurrentMission()
    }

    private fun startTrackingForCurrentMission() {
        if (!ActionRules.tracks(current?.operationalStatus.orEmpty())) return
        if (TrackingController.start(this, current?.activeMissionId, session.lowData())) toast("GPS tracking started")
        renderHome()
    }

    private fun showCheckIn() {
        val choices = arrayOf("Reached location", "Need medical", "Need transport", "Need food/water", "Area searched", "Victim found")
        AlertDialog.Builder(this).setTitle("Quick Check-In").setItems(choices) { _, which ->
            if (session.deviceToken() == null) return@setItems
            val type = choices[which].lowercase().replace(' ', '_').replace('/', '_')
            lifecycleScope.launch {
                val payload = JSONObject().put("action", "checkin").put("type", type).put("captured_at", System.currentTimeMillis())
                OfflineActionQueue.enqueue(this@MainActivity, "checkin", payload)
                ActionSync.flush(this@MainActivity); refreshStatus()
                toast("Check-in saved. See Offline Sync for what still waits.")
            }
        }.setNegativeButton("Cancel", null).show()
    }

    private fun showMessage() {
        val input = EditText(this).apply { hint = "Message to Command"; minLines = 3 }
        AlertDialog.Builder(this).setTitle("Message Command").setView(input).setPositiveButton("Send") { _, _ ->
            val message = input.text.toString().trim()
            if (message.isBlank() || session.deviceToken() == null) return@setPositiveButton
            lifecycleScope.launch {
                val payload = JSONObject().put("action", "send_message").put("message", message).put("priority", "normal").put("captured_at", System.currentTimeMillis())
                OfflineActionQueue.enqueue(this@MainActivity, "message", payload)
                ActionSync.flush(this@MainActivity); refreshStatus()
                toast("Message saved. See Offline Sync for what still waits.")
            }
        }.setNegativeButton("Cancel", null).show()
    }

    private fun sosLabel() = ActionRules.sosLabel(sosWaiting, current?.sosStatus.orEmpty())

    @SuppressLint("ClickableViewAccessibility")
    private fun sosHoldButton(parent: LinearLayout) {
        val button = Button(this).apply {
            text = sosLabel() ?: SOS_HOLD; setTextColor(Color.WHITE); setBackgroundColor(Color.rgb(190, 32, 38)); minHeight = dp(72)
            setOnTouchListener { v, event ->
                when (event.action) {
                    MotionEvent.ACTION_DOWN -> { sosArmed = true; text = "KEEP HOLDING…"; sosHandler.postDelayed({ if (sosArmed) { sosArmed = false; text = "SOS SAVED, SENDING…"; raiseSos() } }, 3000); true }
                    MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL, MotionEvent.ACTION_OUTSIDE -> { if (sosArmed) { sosArmed = false; sosHandler.removeCallbacksAndMessages(null); text = sosLabel() ?: SOS_HOLD }; v.performClick(); true }
                    else -> true
                }
            }
        }
        parent.addView(button, matchHeight(dp(82)))
    }

    private fun refreshStatus() {
        val token = session.deviceToken() ?: return showLogin()
        lifecycleScope.launch { ActionSync.flush(this@MainActivity); refresh(token, tell = true) }
    }

    private fun startStatusPolling() {
        polling?.cancel()
        polling = lifecycleScope.launch {
            while (isActive) {
                delay(if (sosWaiting) 10_000L else if (session.lowData()) 120_000L else 30_000L)
                val token = session.deviceToken() ?: break
                if (sosWaiting) ActionSync.flush(this@MainActivity)
                if (!refresh(token)) break
            }
        }
    }

    private fun logout() {
        lifecycleScope.launch {
            val db = RescueDatabase.get(this@MainActivity)
            val left = db.offlineActionDao().pendingCount() + db.locationDao().pendingCount() + db.evidenceDao().pendingCount()
            AlertDialog.Builder(this@MainActivity).setTitle("Log out?")
                .setMessage(if (left > 0) "$left records on this phone have not reached Command. Logging out deletes them." else "You need your phone number and rescuer code to log in again.")
                .setPositiveButton("Log out") { _, _ -> endSession() }
                .setNegativeButton("Stay logged in", null).show()
        }
    }

    private fun endSession() {
        polling?.cancel()
        TrackingController.stop(this)
        lifecycleScope.launch {
            val token = session.deviceToken()
            session.clear()
            // The next person on this phone must not send or see the records of this one.
            withContext(Dispatchers.IO) { RescueDatabase.get(this@MainActivity).clearAllTables() }
            runCatching { api.postRaw(token.orEmpty(), JSONObject().put("action", "logout")) }
            sosWaiting = false; stepsWaiting = 0
            showLogin()
        }
    }

    private fun title(value: String) = root.addView(TextView(this).apply { text = value; textSize = 26f; setTextColor(Color.rgb(5, 93, 55)); setPadding(0, 0, 0, dp(8)) }, matchWrap())
    private fun text(value: String, size: Float, color: Int = Color.DKGRAY) = root.addView(TextView(this).apply { text = value; textSize = size; setTextColor(color); setPadding(0, dp(4), 0, dp(5)) }, matchWrap())
    private fun statusCard(label: String, value: String, color: Int) = root.addView(TextView(this).apply { text = "$label  ·  $value"; textSize = 15f; setTextColor(Color.WHITE); setBackgroundColor(color); setPadding(dp(12), dp(10), dp(12), dp(10)) }, matchHeight(dp(50)))
    private fun button(label: String, color: Int, click: (Button) -> Unit): Button = Button(this).apply { text = label; setTextColor(Color.WHITE); setBackgroundColor(color); minHeight = dp(52); setOnClickListener { click(this) }; root.addView(this, matchHeight(dp(60))) }
    private fun primaryButton(parent: LinearLayout, label: String, color: Int, enabled: Boolean, click: () -> Unit) = parent.addView(Button(this).apply { text = label; isEnabled = enabled; setTextColor(Color.WHITE); setBackgroundColor(color); minHeight = dp(66); setOnClickListener { click() } }, matchHeight(dp(74)))
    private fun toast(value: String) = Toast.makeText(this, value, Toast.LENGTH_LONG).show()
    private fun dp(value: Int) = (value * resources.displayMetrics.density).toInt()
    private fun matchWrap() = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { setMargins(0, dp(4), 0, dp(4)) }
    private fun matchHeight(height: Int) = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, height).apply { setMargins(0, dp(4), 0, dp(4)) }
}
