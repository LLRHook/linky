# Linky — Bug Tracker

Active work only. Format and rules: [`.cycle/TRACKERS.md`](.cycle/TRACKERS.md). Write with `python .cycle/trackers.py`, never by hand. Shipped and closed entries are removed; their record is `CHANGELOG.md`, Jira, and `python .cycle/trackers.py show <id>`.

## Open

### [BUG-1796285529] Discord verification page still reports the fixed privacy-policy gaps as open
- [ ] **Severity:** low
- **Area:** docs
- **File(s):** docs/discord-verification.md
- **Observation:** The 'Privacy policy gaps (30 November 2026)' section (lines 47-53) and the Linky's position table row 'Privacy policy' (line 18) still say the public policy omits reposts-permission.json, the /prompt integration and the Erome channel preference, filed as BUG-1796076300. That bug was fixed in linky-web PR 70 (0b30af1), verified live on 2026-12-01 and migrated by the 2026-12-03 V&V at 04bad45, so the page now contradicts the live policy.
- **Expected:** The page keeps the dated 30 November audit but adds a dated resolution note (fixed in linky-web PR 70, live since 2026-12-01) and the position table shows no open omission, so the owner is not sent to fix gaps that are already closed before the Discord verification submission.
- **Req:** none
- **Depends on:** none
- **Repro / Notes:** Found by the independent review R10 of the V&V records (L6's docs scan flagged line 49 as a BUG-1796076300 hit). Not fixed inside the V&V because docs/discord-verification.md is not a /release record path; fix in a docs PR after /release. Live policy evidence: .git/agent-handoffs/driver-bugs-verify/evidence/driver/privacy-live-0b30af1.txt.
- **Found by:** protocol
- **Class:** docs drift
- **Bump:** patch
- **Status:** open
