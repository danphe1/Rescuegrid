# Plan

The order follows the master handover. The owner's decision of 24 December 2026: the installable web app is the main product. Store apps come second.

## P0: before any production release
| Step | State |
| --- | --- |
| One clean source for all parts | Done in this branch |
| Secure the GitHub account, then restore the overwritten branches | Owner first |
| Real database structure, upgrade, backup and rollback test | Done on a copy with made-up data |
| Sign-in, roles, organizations, table rights | Done, tested |
| GPS, SOS, offline queue | Done in the web app, tested in a browser |
| Install button, own icons for Responder and Command, screen stays on during a mission | Done, tested in a browser |
| Push alerts | Built. A real phone has not received one yet. |
| Staging | Online with made-up data |
| Backup of the live database | Needs the owner's go-ahead at release time |

## P1: next
1. Test on real phones: Android web app, native app, lost signal, locked screen, low battery.
2. Decide from those tests if the native Android app is needed. An installed web app records positions only while it is on the screen. The native app is meant to record with the screen off.
3. Move photos out of the database into private storage with short-lived links.
4. Retention periods for positions, photos and case reports, agreed with the owner.
5. Alerts to administrators on unusual exports and repeated failed sign-ins.
6. PDF incident report.

## P2: later
- **iOS.** The web app can be put on the home screen, and Web Push works there from iOS 16.4. It cannot track with the screen locked. Reliable tracking needs a native app with the Always location permission, a paid Apple developer account and an App Store review. The queue rules and the API can be reused, the screens cannot.
- Push-to-talk needs a Zello account for the organization.
- Map groups for many markers in one place, and offline map tiles within the licence of the tile provider.
- Hosting on an own server. See the last section of `ARCHITECTURE.md`.

New screens beyond the approved design get a mock-up first.
