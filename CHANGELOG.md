# Changelog

Bug fixes are migrated here from `bugs.md` once verified. Features are
migrated from `features.md`. Each entry keeps the original `BUG-<id>` /
`FEAT-<id>` so history can be traced both ways.

The format is loosely [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
with `Verified`, `Added`, `Changed`, `Fixed`, `Removed`, and `Security`
sections under each release/date heading. Each migrated line ends with its
version-bump marker (`[major]`, `[minor]` or `[patch]`), which `/release` reads.

Work that shipped before the trackers existed (2026-09-24) is recorded in the
Git history and pull requests, not here.

---

## Unreleased

### Verified

### Added

### Changed

### Fixed

### Removed

### Security

## [v1.5.0] - 2026-12-26

### Verified

- 2026-12-26 V&V pass on local Node v24.15.0 and a fresh production-profile image (`sha256:465cb9e289bb`) plus exact-SHA CI and Hostinger production checks, SHA d6bb7c5: TypeScript 1912 passed; ESM 104 passed, 9 container-only skips; deploy 27 checks; container 1 module/storage, 1 archive, 8 video passed; evidence ran 6 rows, ci 1 (#52012820460: Trivy, plus dependency audit and secret scan), carried 0; batch BUG-1798142772, BUG-1798145277, BUG-1798157754, BUG-1798273633, BUG-1798319941, FEAT-1798159062, FEAT-1798160396, FEAT-1798161475, FEAT-1798241015, FEAT-1798267048, FEAT-1798320753, FEAT-1798320754; stack fresh, data D3 restored (D1/D2 not restored: no staging token); gui NOT RUN — waived on approval (no staging bot; reports, `/leetify` and the Reddit block were not tried in Discord); 3.13 passed 15/15 from the bot host; 4.8 benchmark not run (X median 2161 ms, under 4 s). TypeScript count rose from 1861 with the tests of this batch.

### Added

- [FEAT-1798159062] Cleaner X, Bluesky and Instagram post card (Req: SOC-FR-010, SOC-FR-017, RPL-FR-024) [minor]
- [FEAT-1798160396] Restore the labelled post card and keep the credit button (Req: SOC-FR-010, SOC-FR-015, SOC-FR-017, RPL-FR-024) [patch]
- [FEAT-1798161475] Remove the Details button (Req: CORE-FR-015, CORE-FR-016, CORE-NFR-005) [minor]
- [FEAT-1798241015] Copy link button beside Original post (Req: CORE-FR-014) [minor]
- [FEAT-1798267048] Show Leetify match links as a scoreboard card (Req: SOC-FR-042) [minor]
- [FEAT-1798320753] Report a problem from any server (Req: CMD-FR-025) [minor]
- [FEAT-1798320754] Let each server add its own Leetify key (Req: SOC-FR-042, CMD-FR-026) [minor]

### Fixed

- [BUG-1798142772] Provider check fixture reddit 1wkbubh points at a deleted post [patch]
- [BUG-1798145277] Top comment appears above text-only posts (Req: RPL-FR-024, SOC-FR-010) [minor]
- [BUG-1798157754] A quote post's block does not say whose media it shows (Req: SOC-FR-010, SOC-FR-017) [patch]
- [BUG-1798273633] Article and Leetify cards still credit the sharer above the card (Req: CORE-FR-018) [patch]
- [BUG-1798319941] Reddit text posts show a cut-off title and raw Markdown links (Req: SOC-FR-043) [patch]

## [v1.3.0] - 2026-12-24

### Verified

- 2026-12-24 V&V pass on local Node v24.15.0 and a fresh production-profile image (`sha256:70230a73f25f`) plus exact-SHA CI and Hostinger production checks, SHA a4b6e06: TypeScript 1861 passed; ESM 104 passed, 9 container-only skips; deploy 27 checks; container 1 module/storage, 1 archive, 8 video passed; evidence ran 6 rows, ci 1 (#51657660059: Trivy, plus dependency audit and secret scan), carried 0; batch BUG-1797984420, BUG-1797984421, FEAT-1797985544, FEAT-1797986749, FEAT-1798140947; stack fresh, data D3 restored (D1/D2 not restored: no staging token); gui NOT RUN — waived on approval (no staging bot; only the QB Dimes card was confirmed live in Discord); also waived by the owner: 4.6 `down -v`, 4.8 benchmark, and the deleted Reddit post in the 3.13 fixtures (14/15, BUG-1798142772). TypeScript count fell from 1981 because FEAT-1797985544 and FEAT-1797986749 retired reply-thread and never-shipped evaluation tests; QB Dimes and gateway tests added 11.

### Added

- [FEAT-1797985544] Show the single top comment inside Linky's post instead of reply threads (Req: RPL-FR-001, RPL-FR-006, RPL-FR-007, RPL-FR-009, RPL-FR-011, RPL-FR-014) [minor]
- [FEAT-1797986749] Make the test suite cheaper to run and drop tests of code that never shipped [patch]
- [FEAT-1798140947] Show QB Dimes results as one clean card [minor]

### Fixed

- [BUG-1797984420] Facebook previews are abandoned at ten seconds while successful ones arrive just before the limit [patch]
- [BUG-1797984421] Withdrawn reposts do not record what changed on the source message [patch]

## [v1.2.1] - 2026-12-21

### Verified

- 2026-12-21 V&V pass on local Node v26.13.0 and isolated local production-profile image (`sha256:618cc5cb8258`, fresh build) plus exact-SHA CI and Hostinger production checks, SHA a222f63: TypeScript 1981 passed; ESM 104 passed, 9 container-only skips; deploy 27 checks; local container runtime 1 module/storage (`uid=1000`), 1 archive, 8 video/image passed; evidence ran 6 rows locally, ci 1 (#50754656067 Trivy 0.74.0, Secret scan Gitleaks 8.30.1, Node 22/24/26, 7/7 jobs success), carried 0; batch BUG-1797348689, BUG-1797348690, BUG-1797365999, BUG-1797824210, BUG-1796285529, BUG-1796678003; data D3 restored locally (9/9 prior production JSON stores loaded without error); Deploy #50754938843 success; Hostinger live container verified on a222f63 (running, restarts=0, user=node, readonly=true, capDrop=[ALL], no-new-privileges:true, EROME_MEDIA_ENABLED=true, Logged in as Linky#0805, Serving 100 guild(s)); Stage 3.13 bot-network provider check (08:08Z) met 14/15 expectations (1 external Reddit single-image fixture `1wkbubh` returned `vxreddit` HTTP 200 `satisfied=true` `media=none`); Stage 3.14 prescribed `delivery-archive-report.mjs` reported 904 finalized attempts over 7 days (744 confirmed 82.3%, 97 unavailable, 11 permission, 15 metadata-unconfirmed, 37 cancelled, 0 timeout/discord/internal, 0 warnings/drops; 904 retained in `delivery-diagnostics.json`), 119 attempts over 24h (100 confirmed, X 38/38, TikTok 11/13) across prior images plus a222f63, and 1 post-deploy a222f63 attempt (`tiktok:confirmed=1` since 07:53:02Z); waived by owner: Stage 3 interactive Discord client walkthrough/playback, Stage 3.13 external `1wkbubh` corpus drift, Stage 4.6 live production container restart, Stage 4.8 exploratory Erome scheduling benchmark, and shipped unit test for docs-only BUG-1796285529 (verified by direct inspection, L1 7/7 check and R1 replay); gui n/a. Counts grew by 21 TypeScript tests since fd2c75b (preview-watcher +3, social-links +7, delivery-diagnostics +1, repost-registry +1, tweet-translation +2, tweet-panel +7); ESM (113) and deploy (27) counts unchanged; no tests retired.

### Fixed

- [BUG-1797348689] TikTok previews time out at 8 seconds while slow video platforms allow 10 seconds (Req: CORE-FR-008) [patch]
- [BUG-1797348690] Plain-message hot path, full-file JSON rewrites and sequential post-confirm I/O add avoidable runtime overhead (Req: CORE-NFR-004) [patch]
- [BUG-1797365999] Long X videos fail preview delivery when default 1080p MP4 exceeds Discord media-proxy limits (Req: CORE-FR-008) [patch]
- [BUG-1797824210] X post blocks and translated embeds omit tweet engagement stats (Req: CORE-FR-008) [patch]
- [BUG-1796285529] Discord verification page still reports the fixed privacy-policy gaps as open [patch]
- [BUG-1796678003] Unresolved mobile shares can create permission diagnostics before resolution (Req: FEAT-1796648647) [patch]

## [v1.2.0] - 2026-12-10

### Verified

- 2026-12-10 V&V pass on Hostinger production (approved live-stage exception) plus isolated local production-profile image, SHA fd2c75b: TypeScript 1960 passed; ESM 104 passed, 9 container-only skips; deploy 27 checks; container runtime 1 module/storage, 1 archive, 8 video/image passed; evidence ran 6 rows, ci 1 (#47951437766 Trivy), carried 0; batch FEAT-1790270880, FEAT-1796648645, FEAT-1796648647, FEAT-1796648648, FEAT-1796648649, FEAT-1796648650, FEAT-1796648651, FEAT-1796648653, BUG-1796677649; stack fresh (local production image sha256:fe5e6da5089d), data D3 restored (9/9 stores, 0 warnings), Hostinger host checks (3.1, 3.13 15/15 bot-network metadata, 3.14 post-walkthrough archive) and targeted D1/D2 GAMBA desktop probes (3.3 read-only, 3.4 first fixture Replace+Remove, 3.11 !nolinky, 3.12 /diagnose without link:, 3.16 /fix media_only:true Bluesky guild & /fix Pixiv 124748386; remaining Stage 3 walkthrough items, mobile playback, DM/user-install & negative media_only cases, and Stage 4.6 live container restart not run on production); gui n/a (Discord desktop browser walkthrough). Counts grew by 174 TypeScript tests, 16 ESM tests (+15 Windows pass, +1 Linux container skip/test) and 1 container video/image test since 7be293e across the 9 batch tickets plus 10 merged feasibility evaluation tests (FEAT-1796648654, FEAT-1796648655); no tests retired. Stage 3.13 passed 15/15 (exit 0) in one Hostinger bot-network run (17:56Z); Stage 3.14 reported 118 completed attempts (104 confirmed, 11 unavailable articles, 3 metadata-unconfirmed TikTok, 0 internal/discord/timeout failures; X 36/36 24h archive median 1,605 ms, Pixiv 2/2 median 2,269.5 ms).

### Added

- [FEAT-1790270880] Discord embed and client playback stages for the preview corpus (Req: OPS-FR-028) [minor]
- [FEAT-1796648645] Hide duplicate native previews in opt-in Reply mode [minor]
- [FEAT-1796648647] Respect provider-marked sensitive media in X previews [minor]
- [FEAT-1796648648] Add per-server role exclusions for automatic previews [minor]
- [FEAT-1796648649] Publish dated preview support observations [minor]
- [FEAT-1796648650] Pilot order-preserving public Pixiv artwork previews [minor]
- [FEAT-1796648651] Pilot a private media-only action for existing providers [minor]
- [FEAT-1796648653] Pilot public Mastodon status previews on known instances [minor]

### Fixed

- [BUG-1796677649] Resolve shipped preview policy, verification and help residuals (Req: FEAT-1796648645, FEAT-1790270880, FEAT-1796648653, FEAT-1796648648, FEAT-1796648651, FEAT-1796648647) [patch]

## [v1.1.1] - 2026-12-07

### Verified

- 2026-12-03 V&V pass on Hostinger production (approved live-stage exception) plus isolated local production-profile image, SHA 7be293e: TypeScript 1786 passed; ESM 89 passed, 8 baseline skips; deploy 27 checks; container counts n/a (baselines retained); evidence ran 3 rows, ci 4 (#47054146419), carried 0; batch BUG-1790270871, BUG-1791991450, BUG-1791838422, BUG-1794873497, BUG-1795460094, BUG-1795540134, BUG-1795648504, BUG-1795648784, BUG-1795648785, BUG-1795648786, BUG-1795648787, BUG-1795648788, BUG-1795648789, BUG-1795685854, BUG-1795689487, BUG-1795723268, BUG-1795723286, BUG-1796076300, BUG-1796094962, BUG-1796094963, BUG-1796096548, BUG-1796096549, BUG-1796096550, BUG-1796095440, BUG-1796097978, BUG-1796097979, BUG-1796097980, BUG-1796157255, BUG-1796162995, BUG-1796280388, BUG-1796281629, BUG-1796282220; stack fresh, data D3 restored, D1/D2 driver live probes; gui n/a (Discord-client walkthrough supplied by driver). Counts grew by 30 TypeScript tests and 11 ESM tests since 799a77f through the literal-rendering, truncation, YouTube comment-field, deployment, BOM and provider-metadata fixes; no tests retired. Stage 3.13 passed from the bot host on rerun 3 (07:55Z, 11/11) after a transient facebed slowdown seen only from the host (BUG-1796282337, closed cannot-reproduce).

### Fixed

- [BUG-1790270871] Deploy workflow intermittently fails with an SSH connect timeout to the bot host (Req: OPS-FR-014) [patch]
- [BUG-1791991450] README counts seven social platforms after Facebook was added [patch]
- [BUG-1791838422] vxTwitter error card is accepted as a useful post preview (Req: CORE-FR-008, CORE-FR-010) [patch]
- [BUG-1794873497] Ignore a leading UTF-8 byte-order mark in PR evidence bodies (Req: OPS-FR-013) [patch]
- [BUG-1795460094] VERIFICATION 1.5 host grep reports accepted provider hosts as findings (Req: CORE-CON-001) [patch]
- [BUG-1795540134] VERIFICATION.md 1.5 host grep does not exclude the LinkedIn and Truth Social post modules [patch]
- [BUG-1795648504] Persistent-state inventory omits existing runtime JSON files [patch]
- [BUG-1795648784] Bluesky post handle masked label keeps markdown escapes [patch]
- [BUG-1795648785] Bluesky facet link labels interpret provider markdown [patch]
- [BUG-1795648786] Instagram username masked label keeps markdown escapes [patch]
- [BUG-1795648787] Post prose URL masked labels interpret member or provider path markdown [patch]
- [BUG-1795648788] Article video author masked labels keep markdown escapes [patch]
- [BUG-1795648789] Article video title masked labels interpret provider markdown [patch]
- [BUG-1795685854] YouTube comment lookup requests commenters' channel URLs that Linky never uses [patch]
- [BUG-1795689487] Product roadmap still advertises retired Instagram presentation choices [patch]
- [BUG-1795723268] Historical security baseline describes obsolete Retry authorization [patch]
- [BUG-1795723286] Roadmap implementation summary retains retired Instagram choices [patch]
- [BUG-1796076300] Privacy policy omits the permission-failure file, /prompt jobs and the Erome channel setting [patch]
- [BUG-1796094962] X block heading masked labels keep Markdown escapes [patch]
- [BUG-1796094963] Unsafe Bluesky facet URL text may become an additional automatic link [patch]
- [BUG-1796096548] Author names can still render custom-emoji italics and mention or timestamp pills [patch]
- [BUG-1796096549] Multi-line LinkedIn video title breaks the panel heading [patch]
- [BUG-1796096550] Bluesky facet text truncation can split an emoji [patch]
- [BUG-1796095440] Hosted roadmap omits supported Facebook and post-card platforms [patch]
- [BUG-1796097978] Author name truncation can leave a lone surrogate [patch]
- [BUG-1796097979] Escaped publisher and channel names show backslashes in embed author fields [patch]
- [BUG-1796097980] Truncated literal text can leave a lone backslash before the ellipsis [patch]
- [BUG-1796157255] Locked ws 8.21.3 fails the dependency audit (GHSA-37g9-w4hg-h9qr) [patch]
- [BUG-1796162995] Scheme-bearing Bluesky facet labels render as raw Markdown [patch]
- [BUG-1796280388] check:providers metadata reader truncates content at the other quote character [patch]
- [BUG-1796281629] Architecture stack table splits executable worker and Docker command tokens [patch]
- [BUG-1796282220] VERIFICATION 2.1 duplicates obsolete test counts outside the refreshed baseline table [patch]

## [v1.1.0] - 2026-11-26

### Verified

- 2026-11-26 V&V pass on Hostinger production (approved staging-token exception) plus isolated local production-profile image, SHA 799a77f: TypeScript 1756 passed; ESM 78 passed, 8 baseline skips; deploy 27 checks; container counts n/a (baselines retained); evidence ran 3 rows, ci 4 (#45796807937), carried 0; batch BUG-1790722056, BUG-1791399021, BUG-1791399500, BUG-1791399501, BUG-1790322965, BUG-1790322966, BUG-1790785731, BUG-1794401869, BUG-1794403249, BUG-1791830086, BUG-1791830959, BUG-1791831056, BUG-1791981980, BUG-1791986809, BUG-1791986810, BUG-1791986811, BUG-1791986812, BUG-1792164365, BUG-1792164560, BUG-1792536754, BUG-1792537162, BUG-1793013677, BUG-1793035756, BUG-1791833859, BUG-1793043364, BUG-1793043611, BUG-1793048766, BUG-1793226105, BUG-1793283258, BUG-1793284731, BUG-1790270870, BUG-1794864397, BUG-1794864398, BUG-1794864603, BUG-1794864628, BUG-1794864802, BUG-1794864951, BUG-1794864952, BUG-1794864954, BUG-1794864955, BUG-1794864956, BUG-1794961723, BUG-1794961724, BUG-1795443760, BUG-1795453217, BUG-1795454591, BUG-1795462081, BUG-1795645211, BUG-1795645210, BUG-1795648664, BUG-1795645212, FEAT-1791951567, FEAT-1791981013, FEAT-1791981014, FEAT-1791990467, FEAT-1791990468, FEAT-1791990469, FEAT-1791990470, FEAT-1791990471, FEAT-1792002672, FEAT-1792002673, FEAT-1793283259, FEAT-1794400497, FEAT-1794400619, FEAT-1794400814, FEAT-1794401068, FEAT-1794401433, FEAT-1795456232, FEAT-1795457628, FEAT-1795457637, FEAT-1795541460, FEAT-1795541461, FEAT-1795541462, FEAT-1795544485, FEAT-1795645566; stack fresh locally, data D3 restored, D1/D2 production probes accepted from driver; gui n/a (Discord-client walkthrough accepted from driver). Counts increased from the recorded 1190/62/24 baselines to 1756/86/27 through the merged batch; since V1 e2570b1 the reply/history/provider regressions added 62 TypeScript and 1 ESM test. Live ticket evidence at e930c69, 9395f92, 58f470a and 842f08c is carried under driver decision E293; it was not observed again at 799a77f.

### Added

- [FEAT-1791951567] Facebook Reel and video previews [minor]
- [FEAT-1791981013] Extract repost eligibility, permission, link and expectation helpers from SocialLinkService [patch]
- [FEAT-1791981014] Split the /fix command's execute into named stages [patch]
- [FEAT-1791990467] Independent CI jobs behind one required CI gate [minor]
- [FEAT-1791990468] Acceptance evidence required in every pull request [minor]
- [FEAT-1791990469] Documentation consistency test against the provider catalog [minor]
- [FEAT-1791990470] One local validate command, primary Node version and pre-push hook [minor]
- [FEAT-1791990471] Shared Discord test fixtures and fake-timer timeout boundaries [minor]
- [FEAT-1792002672] Finish in-flight deliveries when the bot shuts down [minor]
- [FEAT-1792002673] Process messages posted while the bot was offline [minor]
- [FEAT-1793283259] PDF document cards [minor]
- [FEAT-1794400497] General article video blocks [minor]
- [FEAT-1794400619] Truth Social video upload and inline playback [minor]
- [FEAT-1794400814] Single video panels for manual fixes [minor]
- [FEAT-1794401068] Group standalone prepared Erome media and document compatibility fallbacks [minor]
- [FEAT-1794401433] Confirm images are already inside authored cards [minor]
- [FEAT-1795456232] Show Instagram posts as one caption-free block [minor]
- [FEAT-1795457628] Show every lone X post with media as one block [minor]
- [FEAT-1795457637] Show a lone Bluesky image post as one block [minor]
- [FEAT-1795541460] Replies thread for X posts: a Replies button opens a public thread with the post's top replies [minor]
- [FEAT-1795541461] Replies thread for Bluesky posts [minor]
- [FEAT-1795541462] Replies thread for YouTube videos (top comments) [minor]
- [FEAT-1795544485] Comments thread for LinkedIn posts from the page's own JSON-LD comments [minor]
- [FEAT-1795645566] Reply threads show who wrote each comment and display its media [minor]

### Fixed

- [BUG-1790270870] Docs named the CI Node matrix as 22 and 24; now 22, 24 and 26, and `SECURITY_AUDIT.md` points at `bugs.md`. [patch]
- [BUG-1790785731] Discord two-factor or permission refusals while deleting an original now keep the verified preview as a reply with Remove/Details controls and report a permission outcome; /diagnose flags servers that require moderator 2FA. [patch]
- [BUG-1792536754] Manual `/fix` and Apps → Fix with Linky now translate tweets and quotes in servers and DMs, honor translation settings, and preserve native previews when translation or required attachments are unavailable. [patch]
- [BUG-1792537162] Empty outer X posts now preserve their media while showing usable English translations of quoted text without an invented source-language label. [patch]
- [BUG-1790722056] Reddit app shares silently remain unchanged when Reddit blocks redirect resolution [patch]
- [BUG-1791399021] Instagram previews and caption lookups use an unavailable provider domain [patch]
- [BUG-1791399500] Dependency audit fails for development-only fast-copy [patch]
- [BUG-1791399501] Archive timeout test intermittently fails during temporary-directory cleanup [patch]
- [BUG-1790322965] Both Instagram providers fail: instagram7.com no longer resolves and OGInstagram returns 403 [patch]
- [BUG-1790322966] VERIFICATION.md step 1.4 secret-file check matches the source file LinkTokens.ts [patch]
- [BUG-1794401869] Manual media panel can confirm a revoked final verification [patch]
- [BUG-1794403249] Private article image uploads fail CDN confirmation [patch]
- [BUG-1791830086] TikTok share previews lack an exact post identity and a cold-media wait [patch]
- [BUG-1791830959] npm test requires a pre-existing build and can exercise stale provider code [patch]
- [BUG-1791831056] Operations documentation still names old runtime and state paths [patch]
- [BUG-1791981980] Permission tests can pass because the repost handler swallows assertions raised in its callbacks [patch]
- [BUG-1791986809] Operator docs and V&V checklist omit the Facebook platform [patch]
- [BUG-1791986810] Facebook, Erome and hosted-album wiring paths have no regression tests [patch]
- [BUG-1791986811] Strict-URL test case is a no-op and shared ID and platform constants are incomplete [patch]
- [BUG-1791986812] Facebook page-name pattern accepts dot-only names and the host allowlist is exported mutable [patch]
- [BUG-1792164365] Reddit component previews cannot be confirmed by Linky's embed verifier [patch]
- [BUG-1792164560] PR template assertion fails on Windows CRLF checkouts [patch]
- [BUG-1793013677] Locked undici 6.28.1 fails the dependency audit gate [patch]
- [BUG-1793035756] Truth Social card images and avatars do not render in Discord [patch]
- [BUG-1791833859] Verification checklist relies on CI evidence and retains completed run reports [patch]
- [BUG-1793043364] MyAnimeList catalogue previews are rejected as unverifiable articles [patch]
- [BUG-1793043611] Dependency audit fails for the existing undici version [patch]
- [BUG-1793048766] Verification backups are not ignored in other clones [patch]
- [BUG-1793226105] Telegraph articles remain bare links when the publisher blocks bot metadata requests [patch]
- [BUG-1793283258] Blocked Telegraph cards show only a URL-derived title instead of the real headline [patch]
- [BUG-1793284731] Secret scan fails after main history was rewritten [patch]
- [BUG-1794864397] X and Reddit preview wait ends before large-video unfurls arrive [patch]
- [BUG-1794864398] Delivery reliability window documentation omits Facebook [patch]
- [BUG-1794864603] Rejected preview reconcile fetch fails the delivery [patch]
- [BUG-1794864628] Repost cleanup retries permission failures without error detail or grace limit [patch]
- [BUG-1794864802] YouTube statistics cleanup retains expired failures indefinitely [patch]
- [BUG-1794864951] Link replacement failure log omits error class [patch]
- [BUG-1794864952] YouTube preview-display no-op is recorded as cancelled [patch]
- [BUG-1794864954] Preview failure logs omit provider history and matched-provider attribution [patch]
- [BUG-1794864955] Production image lacks a source commit label [patch]
- [BUG-1794864956] Recognized provider error cards should end preview waits early [patch]
- [BUG-1794961723] Instagram previews are never confirmed because OGInstagram answers Discord with a component link preview [patch]
- [BUG-1794961724] Instagram catalog still starts with fkinstagram.com, which no longer resolves [patch]
- [BUG-1795443760] Translated quote tweets show the post twice: captions beside a separate native card [patch]
- [BUG-1795453217] Translated Instagram post shows its caption outside the native card and repeats the author [patch]
- [BUG-1795454591] /fix cycles through every X provider although the first card already shows the post [patch]
- [BUG-1795462081] One-post blocks rarely confirm: Discord marks gallery media loaded long after the 10 s check [patch]
- [BUG-1795645211] LinkedIn video posts show a Comments button but the thread finds no comments [patch]
- [BUG-1795645210] Replies button recreates a moderator-deleted thread (Req: FEAT-1795541460) [patch]
- [BUG-1795648664] Reply-thread handles show stray backslashes inside the profile link [patch]
- [BUG-1795645212] TikTok share, Reddit video, Twitch clip and Facebook Reel previews end unconfirmed from the bot host [patch]
