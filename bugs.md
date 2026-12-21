# Linky — Bug Tracker

Active work only. Format and rules: [`.cycle/TRACKERS.md`](.cycle/TRACKERS.md). Write with `python .cycle/trackers.py`, never by hand. Shipped and closed entries are removed; their record is `CHANGELOG.md`, Jira, and `python .cycle/trackers.py show <id>`.

## Open

### [BUG-1796285529] Discord verification page still reports the fixed privacy-policy gaps as open
- [x] **Severity:** low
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
- **Assignee:** Victor Ivanov
- **Status:** fixed-pending-migration
- **Fix:** Updated the privacy-policy position row and retained the 30 November audit as history with a dated resolution citing linky-web PR 70 (0b30af1), live verification on 2026-12-01 and v1.1.1 migration (04bad45).
- **Docs:** docs/discord-verification.md

### [BUG-1796678003] Unresolved mobile shares can create permission diagnostics before resolution
- [x] **Severity:** low
- **Area:** diagnostics, mobile-shares
- **File(s):** src/services/SocialLinkService.ts
- **Observation:** R3b N1 also observed that an unresolved Reddit, Instagram or Facebook mobile share in a restricted Replace channel records a permission failure and warning before resolution; in a normal channel it begins and then discards a diagnostic attempt. The archive platform label is repaired separately.
- **Expected:** Share links that cannot resolve should avoid misleading permission warnings and unnecessary diagnostic records without moving sensitive X policy checks behind resolver requests or weakening concurrency guards.
- **Req:** FEAT-1796648647
- **Depends on:** none (separate diagnostic ordering residual)
- **Repro / Notes:** Use an allowed mobile share form that the injected resolver cannot resolve with Manage Messages unavailable. R3b N1 documents the before/after behavior. Moving normalization earlier crosses sensitivity, permission and cancellation ordering and is outside the small archive-label repair.
- **Found by:** build
- **Class:** observability
- **Bump:** patch
- **Assignee:** Victor Ivanov
- **Status:** fixed-pending-migration
- **Fix:** Deferred automatic delivery diagnostic start in SocialLinkService.ts for share-only candidates (excluding concrete Reddit redd.it and m.reddit.com/comments aliases via hasDirectMobileLinks) until mobile share normalization produces concrete work, skipping unresolved share-only messages quietly in normal and restricted channels without moving sensitive X checks behind resolution or weakening permission/concurrency/sourceVersion/abort guards.
- **Docs:** none

### [BUG-1797348689] TikTok previews time out at 8 seconds while slow video platforms allow 10 seconds
- [x] **Severity:** med
- **Area:** previews, tiktok
- **File(s):** src/services/PreviewWatcher.ts, tests/preview-watcher.test.ts
- **Observation:** Over 14 days on production, 38 of 218 non-cancelled TikTok attempts (17.4%) timed out at ~8.1 s (metadata-unconfirmed) while confirmed TikTok previews already had p95 6.8 s and max 8.15 s. PreviewWatcher gives X, Reddit, Facebook and Twitch a 10 s Gateway wait window but leaves TikTok at 8 s.
- **Expected:** TikTok shares the 10-second Gateway wait window with X, Reddit, Facebook and Twitch while still waking immediately on useful Gateway updates.
- **Req:** CORE-FR-008
- **Depends on:** none
- **Repro / Notes:** Observed on live TikTok share https://www.tiktok.com/t/ZPFjj7bGp/ (resolved to video 7717775054003588383) timing out at 8,142 ms before tnktok unfurl arrived.
- **Found by:** production
- **Class:** reliability
- **Bump:** patch
- **Status:** fixed-pending-migration
- **Fix:** Raised TikTok Gateway wait window from 8 s to 10 s in PreviewWatcher (matching X, Reddit, Facebook and Twitch) while preserving immediate wake on Gateway updates; updated tests/preview-watcher.test.ts.
- **Docs:** none

### [BUG-1797348690] Plain-message hot path, full-file JSON rewrites and sequential post-confirm I/O add avoidable runtime overhead
- [x] **Severity:** med
- **Area:** perf, storage, previews
- **File(s):** src/bot.ts, src/services/SocialLinkService.ts, src/services/DeliveryDiagnostics.ts, src/services/RepostRegistry.ts
- **Observation:** Plain messages without URLs run preference cloning, two JSON.stringify calls and ten mapLinks passes. DeliveryDiagnostics re-sorts and re-serializes all retained records on every intermediate stage tick (~6 full-file double-fsync writes per message). RepostRegistry deep-clones all records, calls JSON.stringify three times per write, scans linearly on lookups and uses O(N^2) pruning. Post-confirm delivery awaits diagnostic binding after deletion instead of overlapping them.
- **Expected:** Messages without :// exit in O(1) before preference/link scanning; DeliveryDiagnostics caches per-record JSON, skips intermediate-stage disk flushes while keeping begin/discard/bind/finish/close durability intact; RepostRegistry uses O(1) Map/Set indexes, O(N) pruning and single-pass serialization; independent reply context and post-delete diagnostic binding overlap safely without weakening source-race or ownership invariants.
- **Req:** CORE-NFR-004
- **Depends on:** none
- **Repro / Notes:** Measured locally on Node 26.13.0 and observed in production /app/data (432 KB delivery-diagnostics.json, 452 KB reposts.json, ~1 s unmeasured post-confirm latency).
- **Found by:** audit
- **Class:** performance
- **Bump:** patch
- **Status:** fixed-pending-migration
- **Fix:** Added O(1) plain-message :// fast path in bot.ts (after guild gate) and SocialLinkService.ts; cached per-record JSON and coalesced intermediate stage updates in DeliveryDiagnostics.ts; added O(1) Map/Set indexes, O(N) pruning and single-pass serialization in RepostRegistry.ts; overlapped Replace-mode diagnostic binding with source deletion while keeping controls strictly post-delete.
- **Docs:** none

### [BUG-1797365999] Long X videos fail preview delivery when default 1080p MP4 exceeds Discord media-proxy limits
- [x] **Severity:** med
- **Area:** previews, x
- **File(s):** src/services/TweetTranslation.ts, src/services/TweetPanel.ts, src/services/MediaWatch.ts, src/services/SocialLinkService.ts, src/commands/fix.ts
- **Observation:** TweetTranslation.ts ignores FxTwitter item.duration and item.formats and always selects the highest-bitrate 1080p MP4 (item.url), which on long X videos (such as 44-minute posts) exceeds Discord's media-proxy file size limit. MediaWatch.ts also waits the full 10 seconds even after Discord reports loading_state 3, and both fixupx.com and vxtwitter.com fallbacks fail video confirmation on oversized or HLS-only X videos.
- **Expected:** Select a lower-bitrate H.264 MP4 variant from FxTwitter item.formats when a long X video would exceed Discord's media-proxy budget, fail fast when Discord marks a gallery item loading_state 3, and fall back to an honest pbs.twimg.com poster-thumbnail post block noting the video duration and Original post button when a long or HLS-only X video cannot play inline.
- **Req:** CORE-FR-008
- **Depends on:** none
- **Repro / Notes:** Reported on a 44-minute X video /fix failure; reproduced against live FxTwitter /2/status/1755734526678925682 (7638.8 s: default 1080p MP4 is 636.7 MB vs 480x270 288 kbps MP4 at 75.4 MB; proportional 44-minute 480x270 MP4 is ~26 MB) and production Hostinger logs showing 10.1 s V2 block stalls before fallback.
- **Found by:** production
- **Class:** reliability
- **Bump:** patch
- **Assignee:** Victor Ivanov
- **Status:** fixed-pending-migration
- **Fix:** Parsed FxTwitter video duration and pbs.twimg.com thumbnail_url in TweetTranslation.ts and selected proxy-sized H.264 MP4 renditions from item.formats for long (>90 s) or HLS-primary X videos (keeping 1080p for short clips); added panelMediaFailed and WatchMessageMedia fast-fail on Discord loading_state 3; added honest pbs.twimg.com poster-thumbnail Components V2 fallback blocks with formatted duration and Original post link in TweetPanel.ts, SocialLinkService.ts, fix.ts, and fixMedia.ts when long (>=3 min) or HLS-only X videos cannot play inline.
- **Docs:** none

### [BUG-1797824210] X post blocks and translated embeds omit tweet engagement stats
- [x] **Severity:** med
- **Area:** previews, x
- **File(s):** src/services/TweetTranslation.ts, src/services/TweetPanel.ts, src/services/TweetPresentation.ts
- **Observation:** Single X media posts rendered as Components V2 post blocks and translated text-only X embeds do not display tweet engagement counts (likes, reposts, replies, views) or post date, even though api.fxtwitter.com already returns them on every status lookup. Previously native fixupx.com embed footers displayed those stats.
- **Expected:** Parse likes, reposts, replies, views and created_timestamp from FxTwitter status payloads and show a compact stats footer line on X Components V2 post blocks (including poster fallbacks) and translated text-only X embeds without breaking character limits or hand-built statless posts.
- **Req:** CORE-FR-008
- **Depends on:** none
- **Repro / Notes:** Reported by user after X media posts switched to Components V2 post blocks; verified live api.fxtwitter.com/2/status/2124451245704261749 returns likes, reposts, replies, views and created_timestamp.
- **Found by:** user
- **Class:** usability
- **Bump:** patch
- **Assignee:** Victor Ivanov
- **Status:** fixed-pending-migration
- **Fix:** Parsed non-negative likes, reposts/retweets, replies, views and created_timestamp from FxTwitter in TweetTranslation.ts; added compact formatTweetStatCounts/formatTweetStats subtext footers (e.g. likes, reposts, replies, views and Discord date) to X Components V2 post blocks and poster fallbacks in TweetPanel.ts and to translated text-only X embeds in TweetPresentation.ts, dropping optional stats cleanly when near Discord's character limits.
- **Docs:** none
