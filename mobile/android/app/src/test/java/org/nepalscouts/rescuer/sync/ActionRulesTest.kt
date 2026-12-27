package org.nepalscouts.rescuer.sync

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.nepalscouts.rescuer.sync.ActionRules.Next

class ActionRulesTest {
    @Test fun `an SOS is tried again whatever the server answers`() {
        for (status in listOf(0, 400, 403, 404, 409, 429, 500, 503)) assertEquals(Next.RETRY, ActionRules.next("sos", status, null))
    }

    @Test fun `a refused step is kept as rejected and an outage is retried`() {
        assertEquals(Next.REJECT, ActionRules.next("checkin", 400, "invalid_field"))
        assertEquals(Next.RETRY, ActionRules.next("checkin", 503, null))
        assertEquals(Next.RETRY, ActionRules.next("start", 403, "not_approved"))
        assertEquals(Next.SIGN_IN, ActionRules.next("start", 401, "device_token_required"))
        assertEquals(Next.DONE, ActionRules.next("start", 200, null))
    }

    @Test fun `waiting steps change the status in order`() {
        assertEquals("on_mission", ActionRules.operational("available", listOf("start", "safe")))
        assertEquals("off_duty", ActionRules.operational("available", listOf("start", "returning", "end")))
        assertEquals("available", ActionRules.operational("available", emptyList()))
        assertTrue(ActionRules.tracks("returning"))
        assertFalse(ActionRules.tracks("off_duty"))
    }

    @Test fun `an SOS on the phone is never shown as received`() {
        assertEquals("SOS NOT SENT YET, TRYING", ActionRules.sosLabel(true, "none"))
        assertEquals("SOS RECEIVED BY COMMAND SYSTEM", ActionRules.sosLabel(false, "raised"))
        assertEquals("SOS SEEN BY COMMAND", ActionRules.sosLabel(false, "acknowledged"))
        assertNull(ActionRules.sosLabel(false, "resolved"))
    }
}
