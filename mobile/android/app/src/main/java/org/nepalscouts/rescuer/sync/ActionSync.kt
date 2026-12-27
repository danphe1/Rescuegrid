package org.nepalscouts.rescuer.sync

import android.content.Context
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONObject
import org.nepalscouts.rescuer.data.OfflineAction
import org.nepalscouts.rescuer.data.RescueDatabase
import org.nepalscouts.rescuer.network.ApiException
import org.nepalscouts.rescuer.network.RescueApi
import org.nepalscouts.rescuer.security.SecureSessionStore
import org.nepalscouts.rescuer.sync.ActionRules.Next

/**
 * Sends queued actions. An action leaves the queue only after the server confirmed it.
 * Every action carries its client_event_id, so sending it twice stores it once.
 */
object ActionSync {
    private val sosLock = Mutex()
    private val stepLock = Mutex()
    private val api = RescueApi()

    /** Returns true when nothing waits any more. SOS has its own lock, so a slow step cannot hold it back. */
    suspend fun flush(context: Context): Boolean {
        val sos = sosLock.withLock { send(context, sos = true) }
        val steps = stepLock.withLock { send(context, sos = false) }
        return sos && steps
    }

    private suspend fun send(context: Context, sos: Boolean): Boolean {
        val dao = RescueDatabase.get(context).offlineActionDao()
        while (true) {
            val actions = dao.waiting(sos, 25)
            if (actions.isEmpty()) return true
            // Read for each round: after a sign-out the queue must not go out under another account.
            val token = SecureSessionStore(context).deviceToken() ?: return false
            for (action in actions) {
                when (sendOne(token, action)) {
                    Next.DONE -> dao.markSynced(action.id, System.currentTimeMillis())
                    Next.REJECT -> dao.markNotSent(action.id, ActionRules.REJECTED)
                    Next.RETRY -> {
                        dao.markNotSent(action.id, ActionRules.FAILED)
                        // Mission steps depend on their order, so the ones behind this one wait too.
                        return false
                    }
                    Next.SIGN_IN -> return false
                }
            }
            dao.pruneSynced(System.currentTimeMillis() - 7L * 24 * 60 * 60 * 1000)
        }
    }

    private suspend fun sendOne(token: String, action: OfflineAction): Next {
        val body = runCatching { JSONObject(action.payload) }.getOrNull() ?: return Next.REJECT
        return try {
            api.postRaw(token, body)
            Next.DONE
        } catch (e: ApiException) {
            ActionRules.next(action.type, e.status, e.code)
        }
    }
}
