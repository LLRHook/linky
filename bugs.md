# Linky — Bug Tracker

Active work only. Format and rules: [`.cycle/TRACKERS.md`](.cycle/TRACKERS.md). Write with `python .cycle/trackers.py`, never by hand. Shipped and closed entries are removed; their record is `CHANGELOG.md`, Jira, and `python .cycle/trackers.py show <id>`.

## Open

### [BUG-1797984420] Facebook previews are abandoned at ten seconds while successful ones arrive just before the limit
- [x] **Severity:** med
- **Area:** previews, facebook, delivery
- **File(s):** src/services/PreviewWatcher.ts, tests/preview-watcher.test.ts, docs/delivery-reliability.md, docs/ARCHITECTURE.md, docs/product-roadmap.md, docs/provider-checks.md, README.md
- **Observation:** The hosted delivery archive for 2026-11-23 to 2026-12-22 records 115 Facebook attempts: 86 confirmed and 27 metadata-unconfirmed. 24 of the 27 spent ten seconds or more in the preview stage. 9 of the 86 confirmed attempts also needed at least nine seconds (median 5.5 s, maximum 10.2 s), so the ten-second Gateway window cuts into the tail of successful previews. In the last three days 4 of 6 attempts were unconfirmed.
- **Expected:** Facebook previews get a fifteen-second Gateway window before the single REST reconciliation. Other platforms keep their current windows, and a slow send still reaches reconciliation before the watcher expires.
- **Req:** none (production delivery records)
- **Depends on:** none
- **Repro / Notes:** The archive cannot show how many of the abandoned previews would have arrived between ten and fifteen seconds. Compare the Facebook confirmation rate after deployment with the 75% baseline.
- **Found by:** production
- **Class:** reliability
- **Bump:** patch
- **Assignee:** Victor Ivanov
- **Status:** fixed-pending-migration
- **Fix:** Facebook Gateway window raised from ten to fifteen seconds; the wait cap follows it and the watcher lifetime moves from 36 to 41 seconds so a slow send still reaches reconciliation. Other platforms are unchanged.
- **Docs:** README.md, docs/ARCHITECTURE.md, docs/delivery-reliability.md, docs/product-roadmap.md, docs/provider-checks.md

### [BUG-1797984421] Withdrawn reposts do not record what changed on the source message
- [x] **Severity:** med
- **Area:** delivery, diagnostics, tiktok
- **File(s):** src/services/RepostEligibility.ts, src/services/SocialLinkService.ts, tests/delivery-recovery.test.ts, docs/delivery-reliability.md
- **Observation:** 263 of 747 TikTok attempts in the hosted archive for 2026-11-23 to 2026-12-22 were withdrawn after the preview was confirmed. 9 of the 10 most recent came from one member of one server, where no TikTok repost was kept. The only log line says the message changed or link fixing was disabled, without saying which, and the check after the ownership write withdraws the repost without logging anything.
- **Expected:** Every withdrawal caused by the source or settings check logs the names of the fields, flags or guards responsible, never message content or attachment names. Whether a repost is kept or withdrawn does not change.
- **Req:** none (production delivery records)
- **Depends on:** none
- **Repro / Notes:** Likely cause, not proven: another TikTok bot in that server suppresses the source embed while Linky waits, which changes the source flags. Decide on any behaviour change once the logged reason confirms it.
- **Found by:** production
- **Class:** observability
- **Bump:** patch
- **Assignee:** Victor Ivanov
- **Status:** fixed-pending-migration
- **Fix:** Withdrawal warnings carry reasons: changed field names, added or removed flag names, copy guards, disabled or role verdict. The check after the ownership write and the post-publication reply check now log too. Keep/withdraw decisions are unchanged.
- **Docs:** docs/delivery-reliability.md
