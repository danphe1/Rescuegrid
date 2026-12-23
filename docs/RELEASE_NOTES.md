# Release notes: 2.0.0, staging only

**Installable web app, the main app from now on**
- Responder and Command install from the browser, each with its own name and icon. No app store is needed.
- Responder shows an install button on Android and Windows, and the steps for the home screen on an iPhone.
- The screen stays on during a mission, so that tracking goes on. This can be switched off.
- **Limit:** a web app cannot record positions while the screen is off or another app is in front.

**Responder**
- Works without a connection: SOS, mission steps, positions, check-ins, messages, reports and photos wait on the phone, encrypted, and are sent later.
- An SOS shows four states: saved on this phone, received, seen by Command, resolved.
- Registration, profile, code change and account deletion inside the app. English and Nepali.
- Takes over the sign-in and unsent positions of the previous page.

**Command**
- The approved sidebar design, plus Incidents and Live Map.
- SOS alarm with acknowledge and resolve, and escalation after 90 seconds.
- Organizations, five roles, member invitations, MFA, incident sharing, audit log, CSV exports.
- Positions are marked live, stale or lost. "End forgotten missions" closes old ones together.

**Android**
- Native app: an SOS is no longer shown as sent before the server has it, nothing is given up after 8 tries, being offline no longer signs anyone out, and tracking stops when Command ends the mission. Needs Android 7.
- Play Store wrapper: opens the Responder page on the production address. The published 1.0.2 opened a development address.

**Changes to know about**
- New organizations approve each rescuer by hand. The existing one keeps approving everyone who has a valid team code. It can be changed in Settings.
- A sign-in on a second phone ends the session on the first.
