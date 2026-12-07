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

### [BUG-1796677649] Resolve shipped preview policy, verification and help residuals
- [x] **Severity:** low
- **Area:** previews, providers, diagnostics, docs
- **File(s):** src/services/SocialLinkService.ts, src/services/TruthSocial.ts, src/services/PreviewWatcher.ts, ops/preview-embed-check.mjs, src/commands/help.ts, VERIFICATION.md, docs/provider-checks.md
- **Observation:** PR reviews R2c Finding 1, R7b N1/N3/N4, R5 TruthSocial CW and R4/R6 manual/help gaps identify a dead hosted-album control after an owned suppressed refresh, unavailable false positives, trim-based CW admission, overstated metadata verification and missing manual/help coverage. R3b N1 identifies mobile share archive labels reported as mixed.
- **Expected:** Suppressed Erome refreshes never register a refused album control; unavailable controls pass only on a recognised provider error card with no non-error preview while silence stays unconfirmed and non-error previews fail nonzero; Unicode-whitespace CWs remain warned; metadata claims state composite evidence; dedicated role/media-only manual steps and concise help are present; share labels preserve platform identity; threads.com and threads.net are excluded from ArticlePreview.
- **Req:** FEAT-1796648645, FEAT-1790270880, FEAT-1796648653, FEAT-1796648648, FEAT-1796648651, FEAT-1796648647
- **Depends on:** none (shipped residual cleanup authorized by owner E20)
- **Repro / Notes:** Read driver-competitive-backlog-20261207/leads/{R2c,R7b,R5,R3b}.md; deterministic regression and mutation checks accompany the fix.
- **Found by:** build
- **Class:** correctness
- **Bump:** patch
- **Status:** fixed-pending-migration
- **Fix:** Skip refused album registration on suppressed-source refresh; track nonErrorPreviewObserved across PreviewRecovery/PreviewWatcher so unavailable controls pass only on recognised provider error cards (silence stays unconfirmed, any non-error/wrong-identity/URL-less preview fails as unexpected-preview with nonzero exit); require an exactly empty Truth Social CW; classify eligible mobile shares synchronously; add private Bluesky help and dedicated manual verification steps; exclude threads.com/threads.net from ArticlePreview; correct composite metadata wording.
- **Docs:** README.md; docs/article-previews.md; docs/product-roadmap.md; docs/provider-checks.md; VERIFICATION.md; src/commands/help.ts; features.md correction log

### [BUG-1796678003] Unresolved mobile shares can create permission diagnostics before resolution
- [ ] **Severity:** low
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
- **Status:** open
