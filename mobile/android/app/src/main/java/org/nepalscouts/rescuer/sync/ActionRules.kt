package org.nepalscouts.rescuer.sync

/** Decisions about queued actions, kept free of Android classes so that they can be unit tested. */
object ActionRules {
    const val PENDING = "pending"
    const val FAILED = "failed"
    const val REJECTED = "rejected"
    const val SYNCED = "synced"

    val MISSION_EVENTS = setOf("en_route", "start", "safe", "returning", "end")

    enum class Next { DONE, RETRY, REJECT, SIGN_IN }

    /** What to do with an action after the server answered. An SOS is never given up. */
    fun next(type: String, httpStatus: Int, code: String?): Next = when {
        httpStatus in 200..299 -> Next.DONE
        httpStatus == 401 -> Next.SIGN_IN
        type == "sos" -> Next.RETRY
        httpStatus <= 0 || httpStatus == 408 || httpStatus == 429 || httpStatus >= 500 -> Next.RETRY
        code == "not_approved" -> Next.RETRY
        else -> Next.REJECT
    }

    /** The status that the rescuer sees: the last answer of the server, changed by the steps that still wait on the phone. */
    fun operational(server: String, waiting: List<String>): String = waiting.fold(server) { now, type ->
        when (type) {
            "en_route" -> "en_route"
            "start" -> "on_mission"
            "returning" -> "returning"
            "end" -> "off_duty"
            else -> now
        }
    }

    fun tracks(operational: String) = operational == "on_mission" || operational == "returning"

    /** Text for the SOS button and card. "Received" appears only after the server confirmed the SOS. */
    fun sosLabel(waitingOnPhone: Boolean, serverStatus: String): String? = when {
        serverStatus == "acknowledged" -> "SOS SEEN BY COMMAND"
        serverStatus == "raised" -> "SOS RECEIVED BY COMMAND SYSTEM"
        waitingOnPhone -> "SOS NOT SENT YET, TRYING"
        else -> null
    }
}
