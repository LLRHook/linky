# Linky — Bug Tracker

Active work only. Format and rules: [`.cycle/TRACKERS.md`](.cycle/TRACKERS.md). Write with `python .cycle/trackers.py`, never by hand. Shipped and closed entries are removed; their record is `CHANGELOG.md`, Jira, and `python .cycle/trackers.py show <id>`.

## Open

### [BUG-1790270871] Deploy workflow intermittently fails with an SSH connect timeout to the bot host
- [x] **Severity:** med
- **Area:** ops, ci
- **File(s):** .github/workflows/deploy.yml, docs/self-hosting.md
- **Observation:** Deploy runs for 94e34b2 (2026-09-18) and 8859ab5 (2026-09-24 17:30Z) both ended with `ssh: connect to host *** port 22: Connection timed out` and exit code 255, despite `ConnectTimeout=20` and `ConnectionAttempts=3`. The next push (d4d6e32) deployed successfully, so the host was only stale until another commit landed.
- **Expected:** A green CI run on `main` reaches the host, or the workflow retries connection establishment for longer before failing; a single merged fix should not sit undeployed until the next unrelated merge.
- **Req:** OPS-FR-014
- **Depends on:** none (source: OPS-FR-014)
- **Repro / Notes:** `gh run list --branch main --workflow Deploy` and `gh run view <id> --log-failed`. Connection retry is safe because the remote `deploy` command is idempotent per SHA and refuses superseded revisions (`ops/deploy.sh`). Options: raise `ConnectionAttempts`, add a job-level retry of the SSH step only, or check whether the Hostinger firewall rate-limits GitHub runner ranges.
- **Bump:** patch
- **Assignee:** Victor Ivanov
- **Status:** fixed-pending-migration
- **Fix:** Lengthen connection establishment to six 30-second attempts (about three minutes), without retry after a session starts; a longer host outage still fails the run.
- **Docs:** docs/self-hosting.md

### [BUG-1791991450] README counts seven social platforms after Facebook was added
- [x] **Severity:** low
- **Area:** docs
- **File(s):** README.md
- **Observation:** README "Self-hosting and development" says the hosted bot is free "for the seven social platforms above"; the platform table lists eight (X/Twitter, Instagram, TikTok, YouTube, Bluesky, Reddit, Twitch clips, Facebook) since FEAT-1791951567.
- **Expected:** The count matches the table, or the sentence avoids a number.
- **Req:** none (gap: no requirement states the hosted-bot platform count; documentation accuracy)
- **Depends on:** none (documentation correction)
- **Repro / Notes:** Found during FEAT-1791990470 docs update (pre-existing, not caused by that change).
- **Bump:** patch
- **Assignee:** Victor Ivanov
- **Status:** fixed-pending-migration
- **Fix:** Avoid a stale hosted-platform count
- **Docs:** README.md

### [BUG-1791837720] Confirmed social previews lose Remove and Details controls in live Discord
- [ ] **Severity:** med
- **Area:** previews, ownership
- **File(s):** src/services/SocialLinkService.ts, src/services/RepostRegistry.ts, tests/social-links.test.ts, tests/repost-sync.test.ts, tests/delivery-recovery.test.ts
- **Observation:** Fresh-stack GAMBA TikTok, Bluesky and Reddit previews were confirmed and their sources safely deleted, but the resulting Discord messages retained only Original post. The canonical reported TikTok initially displayed Remove and Details, then lost both within seconds. A Bot REST GET confirms this server state; the durable ownership records still exist. X and Instagram controls remain present.
- **Expected:** A confirmed automatic preview retains the original sharer's Remove action and its delivery Details while its ownership record is valid.
- **Req:** CORE-FR-013, CORE-FR-015
- **Depends on:** none (source: CORE-FR-013)
- **Repro / Notes:** Owned examples: TikTok 1559302634077425725 (canonical), 1559302873437962383 (Retry reply), 1559304300969070615 and 1559304343214231662 (corpus); Bluesky 1559304532083736667; Reddit 1559304570570670212. .vv/discord-fixtures.json, .vv/gui-evidence.json and Hostinger registry/log evidence show the mismatch. No product root cause has been assumed.
- **Bump:** patch
- **Status:** in-progress
- **Log:**
  - Investigation: Batch A reproduced Original-only controls on Reddit 1559369650746429450 in both the GUI and channel-list REST response. A later Reddit delivery retained all controls in single-message and channel-list REST checks; bound private Details and owner Remove worked. TikTok and a three-minute Bluesky replay also retained controls. Controlled REST probes and the actual Discord.js publication handler without a Gateway connection retained controls. The failure is intermittent; its writer remains unproven. Component fixtures now preserve serialized server state and model cloned edit/fetch results, but this characterization is not a product fix.
  - Acceptance criteria: Confirmed automatic and Retry previews retain Original post, owner-only Remove and correctly bound Details after delayed updates; unrelated controls, source-deletion ordering and cleanup remain correct.
  - Test plan: Reproduce component-state loss with faithful send/edit/cache and delayed-event behavior; exercise Replace, Reply, Retry, ownership reload, non-owner actions and cancellation against the captured lifecycle.

### [BUG-1791838422] vxTwitter error card is accepted as a useful post preview
- [ ] **Severity:** high
- **Area:** previews, source-safety
- **File(s):** src/services/PreviewRecovery.ts, tests/preview-recovery.test.ts, tests/preview-watcher.test.ts, tests/delivery-recovery.test.ts, tests/manual-fix.test.ts
- **Observation:** Retrying the current unavailable X fixture produced a vxTwitter / fixvx card whose description begins "Failed to scan your link!" and returned a confirmed preview. A read-only invocation of the committed inspectPreviews matcher against the actual Discord embed returns ok:true with no missing expectation.
- **Expected:** A provider's unavailable/error card cannot satisfy useful post delivery or permit source deletion.
- **Req:** CORE-FR-008, CORE-FR-010
- **Depends on:** none (source: CORE-FR-010)
- **Repro / Notes:** Owned source 1559305894511116288, retry response 1559306040581816402. .vv/live-fixture-analysis.json captures the real embed and current matcher result. Retry kept the source because it forces Reply; the automatic Replace path shares this matcher and remains at risk. No source loss was observed in this fixture.
- **Bump:** patch
- **Status:** in-progress
- **Log:**
  - Root cause: The known-error expressions omit the branded vxTwitter service-error signature, allowing its matching URL, title and description to satisfy a text-post preview.
  - Implementation progress: Added a narrow branded scan-error rejection before media checks and regression coverage for aliases, logos/video, legitimate quoted text, Gateway/REST observations, automatic Replace/Retry and manual commands. The live REST-backed SDK probe rejected both unavailable providers, retained its source and exposed an owned recovery notice. Integrated sign-off and verification through the normal deployed bot remain pending.
  - Acceptance criteria: Recognizable provider service-error cards remain missing and receive no success attribution; automatic failure preserves the source and owned recovery controls; legitimate post/media and useful bounded fallback still pass.
  - Test plan: Regress the captured error signature and media/logo variants, legitimate-post positive controls, Gateway/REST rejection, automatic Replace/Retry source safety and explicit manual fixing.

### [BUG-1791837090] Fresh live TikTok attempt cannot confirm the reported share preview
- [ ] **Severity:** med
- **Area:** providers, previews
- **File(s):** src/services/MobileShareLinks.ts, src/services/PreviewWatcher.ts, src/services/PreviewRecovery.ts
- **Observation:** After the approved fresh Hostinger reset at SHA 1bdfa5a, posting the reported public share in GAMBA Replace mode produced an unconfirmed-preview notice. The source remained intact. Private Details reported native TikTok delivery, 8.8 seconds total and an 8.1-second unavailable preview stage. X controls succeeded in the same session.
- **Expected:** The reported share resolves to video 7695457160653851935 and receives a matching playable preview, with safe source retention when provider delivery is unavailable.
- **Req:** SOC-FR-006, SOC-FR-002
- **Depends on:** none (source: SOC-FR-006)
- **Repro / Notes:** Current owned fixture source 1559302030542118972, notice 1559302069590949890, attempt 5ee06734-e617-46af-adce-9c63f1ac0d23. Browser mutation evidence and screenshot are retained under .vv/. Provider timing and Retry are under investigation; do not infer an identity mismatch or source loss from the unconfirmed notice alone.
- **Bump:** patch
- **Status:** open

### [BUG-1791837609] Live Twitch corpus delivery has no confirmed Discord preview
- [ ] **Severity:** med
- **Area:** providers, previews
- **File(s):** src/services/SocialProviders.ts, ops/preview-corpus.json
- **Observation:** A fresh-stack GAMBA post of the existing public Twitch corpus clip kept its source and returned an unconfirmed-preview notice. The local provider metadata control had passed for that clip in this session.
- **Expected:** The corpus clip previews once through the configured provider; unavailable delivery retains the source and safe Retry controls.
- **Req:** SOC-FR-004
- **Depends on:** none (source: SOC-FR-004)
- **Repro / Notes:** Owned source 1559304608327929888 and notice 1559304628900991091. The native Twitch source card rendered, but that does not establish Linky provider delivery. Host-network control and Retry are being checked.
- **Bump:** patch
- **Status:** open
- **Log:**
  - 2026-11-16 Evidence: 2026-11-16 driver live fixture: fxtwitch returned a components embed with no video at 2.5 s (one Twitch clip; evidence/driver/unfurl-timing-others.out). This is a selected render observation, not a provider success-rate estimate.

### [BUG-1794873497] Ignore a leading UTF-8 byte-order mark in PR evidence bodies
- [x] **Severity:** low
- **Area:** tooling, ci
- **File(s):** ops/pr-evidence-check.mjs; tests/pr-evidence-check.test.mjs
- **Observation:** On PRs 108 and 109 on 2026-11-16, a PowerShell-written body with a leading UTF-8 mark failed the evidence gate with Section ## Tickets is missing or empty despite containing that section. The checker startsWith heading parser treats the mark as part of the heading.
- **Expected:** Ignore one leading UTF-8 byte-order mark before parsing required headings; a marked complete body should pass and genuinely absent or empty sections must still fail.
- **Req:** OPS-FR-013
- **Depends on:** none (driver-requested follow-up)
- **Repro / Notes:** File only per L6 round 1 driver decision; do not build here. In a regression call missingEvidence with a complete template body prefixed with U+FEFF and expect an empty missing list. Control: the same unmarked body passes; removing Tickets still fails. No token, message content or Discord identity is needed.
- **Bump:** patch
- **Assignee:** Victor Ivanov
- **Status:** fixed-pending-migration
- **Fix:** Strip exactly one leading BOM; preserve missing and empty evidence failures.
- **Docs:** none

### [BUG-1795460094] VERIFICATION 1.5 host grep reports accepted provider hosts as findings
- [x] **Severity:** low
- **Area:** docs
- **File(s):** VERIFICATION.md
- **Observation:** On main bd86577 the Stage 1.5 command `git grep -nE "https://" src/services | grep -vE "SocialProviders|ArticlePreview|TweetTranslation|YouTube|PromptService|Erome|Regional|MobileShareLinks|Instagram|logger"` prints hits the step does not list as accepted: LinkedIn.ts (canonical permalinks built from LINKEDIN_HOST), TruthSocial.ts (canonical URLs from TRUTH_SOCIAL_HOST and a relay-URL error message), PreviewRecovery.ts (a documentation link in a comment) and TweetPresentation.ts:158 (the g.fixupx.com rewrite, which the step names). The step says any other hit is a finding, so every run reports these as findings.
- **Expected:** Stage 1.5 lists every accepted host module or hit, so a run reports only a newly hard-coded provider host outside the catalogue.
- **Req:** CORE-CON-001
- **Depends on:** none (source: CORE-CON-001)
- **Repro / Notes:** Found while adding BlueskyPost/BlueskyPanel (FEAT-1795457637), which added `Bluesky` to the exclusion list for its own AppView and profile URLs. Decide per hit whether it is a catalogued host (exclude the module) or a real finding; do not change the code to satisfy the grep.
- **Bump:** patch
- **Assignee:** Victor Ivanov
- **Status:** fixed-pending-migration
- **Fix:** Include current provider catalogue modules in host review
- **Docs:** VERIFICATION.md

### [BUG-1795540134] VERIFICATION.md 1.5 host grep does not exclude the LinkedIn and Truth Social post modules
- [x] **Severity:** low
- **Area:** docs
- **File(s):** VERIFICATION.md
- **Observation:** Stage 1.5's `git grep -nE "https://" src/services | grep -vE ...` exclusion list predates the LinkedIn (FEAT-1794395496) and Truth Social (FEAT-1793013312) post modules. At b5f281f it reports src/services/LinkedIn.ts (www.linkedin.com permalinks) and src/services/TruthSocial.ts (truthsocial.com), which hold their own host constants the same way the excluded Instagram and Bluesky modules do. It also reports a Discord developer-docs link in a src/services/PreviewRecovery.ts comment. The accepted-hit list names neither.
- **Expected:** The 1.5 command reports only new hard-coded provider hosts: add LinkedIn and TruthSocial to the exclusion and name the PreviewRecovery.ts docs comment as an accepted hit, or move the check into a CI guard script.
- **Req:** none (found by the V&V protocol run, 2026-11-24)
- **Depends on:** none
- **Repro / Notes:** Run the 1.5 command at b5f281f. Truth Social's network reads go through ArticlePreview.ts's bounded helpers (statusJson and fetchText). LinkedIn.ts makes no fetch itself.
- **Bump:** patch
- **Assignee:** Victor Ivanov
- **Status:** fixed-pending-migration
- **Fix:** Document precise accepted host hits for the review command
- **Docs:** VERIFICATION.md
- **Log:**
  - 2026-11-24 protocol: Found by: protocol (Stage 1.5). Class: stale verification step, not a product defect.

### [BUG-1795648504] Persistent-state inventory omits existing runtime JSON files
- [x] **Severity:** low
- **Area:** docs
- **File(s):** VERIFICATION.md
- **Observation:** R11 review found Appendix A at line 228 omits reply-cleanup.json, personal-preferences.json, service-checkpoint.json and prompt-jobs.json, all already wired by src/bot.ts before BUG-1795645210.
- **Expected:** The persistent-state inspection inventory lists those existing state files and their purposes.
- **Req:** none; operator documentation accuracy
- **Depends on:** none
- **Repro / Notes:** Compare VERIFICATION.md Appendix A against src/bot.ts constructors for ReplyCleanupJournal, PersonalPreferences, ServiceCheckpoint and PromptService. Found by: review (R11-11). Pre-existing drift, not fixed in this PR.
- **Bump:** patch
- **Assignee:** Victor Ivanov
- **Status:** fixed-pending-migration
- **Fix:** Inventory all runtime JSON stores and their purposes
- **Docs:** VERIFICATION.md

### [BUG-1795648784] Bluesky post handle masked label keeps markdown escapes
- [x] **Severity:** low
- **Area:** previews
- **File(s):** src/services/BlueskyPanel.ts:53
- **Observation:** heading inserts escapeMarkdown(handle) into a masked-link label. Discord does not honor backslash escapes inside masked-link labels (driver live evidence, 2026-11-25).
- **Expected:** Provider or member text displays literally; links use fixed labels when needed.
- **Req:** none (sibling sweep for BUG-1795648664)
- **Depends on:** none (independent renderer)
- **Repro / Notes:** Use elric-mtl.bsky.social: the escaped hyphen remains visible inside the label. Found by F9 sibling sweep; outside reply pages, not fixed in this PR.
- **Bump:** patch
- **Assignee:** Victor Ivanov
- **Status:** fixed-pending-migration
- **Fix:** Render arbitrary text outside masked links; use literal fixed link labels where needed.
- **Docs:** README.md, docs/media-blocks.md

### [BUG-1795648785] Bluesky facet link labels interpret provider markdown
- [x] **Severity:** low
- **Area:** previews
- **File(s):** src/services/BlueskyPost.ts:88
- **Observation:** blueskyText puts arbitrary provider facet text into a masked-link label, escaping only brackets and backslashes. Discord does not honor backslash escapes inside masked-link labels (driver live evidence, 2026-11-25).
- **Expected:** Provider or member text displays literally; links use fixed labels when needed.
- **Req:** none (sibling sweep for BUG-1795648664)
- **Depends on:** none (independent renderer)
- **Repro / Notes:** Facet text _abc_ becomes italic; square brackets produce visible escape characters. Found by F9 sibling sweep; outside reply pages, not fixed in this PR.
- **Bump:** patch
- **Assignee:** Victor Ivanov
- **Status:** fixed-pending-migration
- **Fix:** Render arbitrary text outside masked links; use literal fixed link labels where needed.
- **Docs:** docs/media-blocks.md

### [BUG-1795648786] Instagram username masked label keeps markdown escapes
- [x] **Severity:** low
- **Area:** previews
- **File(s):** src/services/InstagramPresentation.ts:25
- **Observation:** instagramPanelComponents inserts escapeMarkdown(username) into a masked-link label. Discord does not honor backslash escapes inside masked-link labels (driver live evidence, 2026-11-25).
- **Expected:** Provider or member text displays literally; links use fixed labels when needed.
- **Req:** none (sibling sweep for BUG-1795648664)
- **Depends on:** none (independent renderer)
- **Repro / Notes:** Username a_b produces a literal backslash inside the profile label. Found by F9 sibling sweep; outside reply pages, not fixed in this PR.
- **Bump:** patch
- **Assignee:** Victor Ivanov
- **Status:** fixed-pending-migration
- **Fix:** Render arbitrary text outside masked links; use literal fixed link labels where needed.
- **Docs:** docs/media-blocks.md, docs/instagram-media.md

### [BUG-1795648787] Post prose URL masked labels interpret member or provider path markdown
- [x] **Severity:** low
- **Area:** previews
- **File(s):** src/services/TweetTranslation.ts:69
- **Observation:** formatProse derives a masked-link label from host and pathname and only escapes brackets and backslashes. Discord does not honor backslash escapes inside masked-link labels (driver live evidence, 2026-11-25).
- **Expected:** Provider or member text displays literally; links use fixed labels when needed.
- **Req:** none (sibling sweep for BUG-1795648664)
- **Depends on:** none (independent renderer)
- **Repro / Notes:** URL https://example.com/_abc_ has formatting interpreted in the displayed path; this helper is also reused by Bluesky prose. Found by F9 sibling sweep; outside reply pages, not fixed in this PR.
- **Bump:** patch
- **Assignee:** Victor Ivanov
- **Status:** fixed-pending-migration
- **Fix:** Render arbitrary text outside masked links; use literal fixed link labels where needed.
- **Docs:** docs/media-blocks.md

### [BUG-1795648788] Article video author masked labels keep markdown escapes
- [x] **Severity:** low
- **Area:** previews
- **File(s):** src/services/ArticlePosts.ts:125
- **Observation:** articleVideoComponents inserts inert(author), with markdown escapes, into a masked-link label. Discord does not honor backslash escapes inside masked-link labels (driver live evidence, 2026-11-25).
- **Expected:** Provider or member text displays literally; links use fixed labels when needed.
- **Req:** none (sibling sweep for BUG-1795648664)
- **Depends on:** none (independent renderer)
- **Repro / Notes:** Author a_b with an author URL produces a literal backslash in the byline. Found by F9 sibling sweep; outside reply pages, not fixed in this PR.
- **Bump:** patch
- **Assignee:** Victor Ivanov
- **Status:** fixed-pending-migration
- **Fix:** Render arbitrary text outside masked links; use literal fixed link labels where needed.
- **Docs:** docs/media-blocks.md, docs/article-previews.md

### [BUG-1795648789] Article video title masked labels interpret provider markdown
- [x] **Severity:** low
- **Area:** previews
- **File(s):** src/services/ArticlePosts.ts:126
- **Observation:** articleVideoComponents inserts card.title into a masked-link label; upstream title literals contain escaped markdown. Discord does not honor backslash escapes inside masked-link labels (driver live evidence, 2026-11-25).
- **Expected:** Provider or member text displays literally; links use fixed labels when needed.
- **Req:** none (sibling sweep for BUG-1795648664)
- **Depends on:** none (independent renderer)
- **Repro / Notes:** Provider title _abc_ or a_b retains escapes or formats text in a masked heading link. Found by F9 sibling sweep; outside reply pages, not fixed in this PR.
- **Bump:** patch
- **Assignee:** Victor Ivanov
- **Status:** fixed-pending-migration
- **Fix:** Render arbitrary text outside masked links; use literal fixed link labels where needed.
- **Docs:** docs/media-blocks.md, docs/article-previews.md

### [BUG-1795685854] YouTube comment lookup requests commenters' channel URLs that Linky never uses
- [x] **Severity:** low
- **Area:** privacy, youtube
- **File(s):** src/services/YouTubeComments.ts
- **Observation:** src/services/YouTubeComments.ts:36 asks the YouTube Data API commentThreads endpoint for snippet.authorChannelUrl in its fields mask. The parser never reads it (grep: only the fields string and two test fixtures, tests/bot.test.ts:1230 and tests/youtube-comments.test.ts), and the hosted privacy notice says Linky does not copy commenters' channel links.
- **Expected:** The fields mask requests only the fields the parser reads (textDisplay, authorDisplayName, authorProfileImageUrl, likeCount, publishedAt and the ids), so no unused commenter data is fetched.
- **Req:** none; data minimisation in the hosted privacy notice (linky-web content/privacy.md, Reply and comment threads)
- **Depends on:** none
- **Repro / Notes:** Read the fields string at src/services/YouTubeComments.ts:36 and grep src for authorChannelUrl. Found by: driver review of linky-web PR #67. The value stays in memory only and is discarded by the parser; no disk write or display.
- **Bump:** patch
- **Assignee:** Victor Ivanov
- **Status:** fixed-pending-migration
- **Fix:** Request only parsed comment fields; omit channel URLs and unused thread IDs with identical parser output.
- **Docs:** docs/DATA_CONTRACTS.md

### [BUG-1795689487] Product roadmap still advertises retired Instagram presentation choices
- [x] **Severity:** low
- **Area:** docs
- **File(s):** docs/product-roadmap.md:19
- **Observation:** The living roadmap says current release work adds three Instagram presentation choices. The current caption-free implementation removed those choices; README and docs/instagram-media.md describe the replacement. Found by: protocol (V2 Stage 3.1 freshness audit). Class: pre-existing doc drift.
- **Expected:** The roadmap describes the current caption-free Instagram behavior without advertising retired choices.
- **Req:** none; living documentation accuracy
- **Depends on:** none
- **Repro / Notes:** Compare docs/product-roadmap.md:19 with README Instagram section, src/services/ServerSettings.ts RETIRED_FIELDS, and docs/instagram-media.md. Detection only; historical research remains unchanged.
- **Bump:** patch
- **Assignee:** Victor Ivanov
- **Status:** fixed-pending-migration
- **Fix:** Describe current caption-free Instagram presentation
- **Docs:** docs/product-roadmap.md

### [BUG-1795723268] Historical security baseline describes obsolete Retry authorization
- [x] **Severity:** low
- **Area:** docs
- **File(s):** SECURITY_AUDIT.md
- **Observation:** Application boundaries reviewed says Retry requires author/current-moderator checks. RepostRegistry.handle now uses canRetry and bot.ts checks current channel view/send access and timeout for any member.
- **Expected:** Describe the current member permission check and distinguish owner-only Remove; keep the audit date and historical measurements qualified.
- **Req:** none (spec adoption source inspection)
- **Depends on:** none (documentation correction)
- **Repro / Notes:** Compare SECURITY_AUDIT.md Application boundaries reviewed with src/services/RepostRegistry.ts handle and src/bot.ts canRetry.
- **Found by:** build
- **Class:** docs
- **Bump:** patch
- **Assignee:** Victor Ivanov
- **Status:** fixed-pending-migration
- **Fix:** Qualify historical Retry authorization with current permission checks
- **Docs:** SECURITY_AUDIT.md

### [BUG-1795723286] Roadmap implementation summary retains retired Instagram choices
- [x] **Severity:** low
- **Area:** docs
- **File(s):** docs/product-roadmap.md
- **Observation:** September 18 implementation describes three Instagram presentation choices as current release work. ServerSettings explicitly retires instagramPresentation and translateInstagram; settings and setup expose only caption-free author/media rendering.
- **Expected:** Qualify the former presentation choices as historical and point to the current caption-free behavior, consistently with the roadmap preset row updated on November 23.
- **Req:** none (spec adoption source inspection)
- **Depends on:** none (documentation correction)
- **Repro / Notes:** Compare docs/product-roadmap.md September 18 implementation and preset row with src/services/ServerSettings.ts RETIRED_FIELDS and src/commands/settings.ts.
- **Found by:** build
- **Class:** docs
- **Bump:** patch
- **Assignee:** Victor Ivanov
- **Status:** fixed-pending-migration
- **Fix:** Qualify the September implementation summary as historical
- **Docs:** docs/product-roadmap.md

### [BUG-1796076300] Privacy policy omits the permission-failure file, /prompt jobs and the Erome channel setting
- [ ] **Severity:** med
- **Area:** docs, privacy, website
- **File(s):** linky-web content/privacy.md, docs/DATA_CONTRACTS.md, src/services/RepostRegistry.ts, src/services/PromptService.ts, src/services/ServerSettings.ts
- **Observation:** Audit of https://linkybot.dev/privacy (reviewed 2026-11-26) against `docs/DATA_CONTRACTS.md` found three stored items it does not describe: (a) `reposts-permission.json` (ENT-005) keeps the first permission-failure time per registered replacement message ID for a 24-hour grace; (b) `/prompt` coding requests (ENT-014, API-008) keep `prompt-jobs.json` with server and requester IDs, state and GitHub run/PR links for 14 days after completion, and the request text becomes public GitHub input processed by OpenAI; (c) the saved-settings list omits the Erome channel preference (`eromeChannels`, ENT-001).
- **Expected:** The privacy policy names every file the hosted bot stores and every third party that receives member-submitted text. `/prompt` is described if any server is approved for it on the hosted bot (`PROMPT_GUILD_IDS`), or the policy states it is not offered on the hosted bot.
- **Req:** none (source: privacy policy audit for Discord verification, 2026-11-30)
- **Depends on:** none (source: privacy policy audit for Discord verification, 2026-11-30)
- **Repro / Notes:** Compare the ENT-001, ENT-005 and ENT-014 entries in `docs/DATA_CONTRACTS.md` with the Saved server settings and Repost ownership sections of linky-web `content/privacy.md`; search the policy for `prompt`. Whether `/prompt` is enabled on the hosted bot is a production-environment fact the repository does not show; Victor confirms it. Needed before the Discord verification submission links the policy.
- **Found by:** audit
- **Class:** docs
- **Bump:** patch
- **Status:** open
- **Cross-ref:** FEAT-1796076300

### [BUG-1796094962] X block heading masked labels keep Markdown escapes
- [x] **Severity:** low
- **Area:** previews
- **File(s):** src/services/TweetPanel.ts:62
- **Observation:** X block headings insert escaped handles or bold author names into masked labels, where Discord ignores backslash escapes.
- **Expected:** Author text displays literally beside a fixed Post link to the unchanged post target.
- **Req:** none (sibling sweep for BUG-1795648784)
- **Depends on:** none (independent renderer)
- **Repro / Notes:** Offline payload: a_b yields [@a\_b](<post URL>); missing handle wraps the bold name in the masked label. Apply the driver-approved ordinary-text heading rule.
- **Found by:** panel-security
- **Class:** Markdown literal rendering
- **Bump:** patch
- **Assignee:** Victor Ivanov
- **Status:** fixed-pending-migration
- **Fix:** Render escaped author and handle text beside fixed Post links, retaining post destinations and absent-URL behavior.
- **Docs:** docs/media-blocks.md

### [BUG-1796094963] Unsafe Bluesky facet URL text may become an additional automatic link
- [x] **Severity:** low
- **Area:** previews
- **File(s):** src/services/MaskedLink.ts:2, src/services/BlueskyPost.ts:89, src/services/BlueskyPanel.ts:51, src/services/TweetPanel.ts:57
- **Observation:** Inferred and unprobed: moving unsafe facet label text such as http://other.example/a_b outside a masked label may let Discord autolink that literal URL beside the fixed Link destination.
- **Expected:** Confirm actual Discord behavior before deciding whether URL-looking facet labels need additional rendering policy.
- **Req:** none (panel-security observation during masked-link batch)
- **Depends on:** none (live repro needed)
- **Repro / Notes:** Live-check batch: compare a Bluesky facet whose displayed text is http://other.example/a_b and HTTPS target differs; also test URL-looking article video author names and X author names when the handle is absent. The escaped fallback keeps a backslash (for example https://other.example/a\_b [Link](<https://target.example/>)), and Discord's autolink pattern accepts backslashes, so the visible autolink may carry it and point at a different host than the Link target; if confirmed, render scheme-bearing text as a code span or strip the scheme before escaping (independent review of PR 143, 2026-12-01). Inferred and unprobed: no live check performed and no spoofing, request, mention or preview bypass established. Driver approved deferral without changing ordinary-text semantics.
- **Found by:** panel-security
- **Class:** Markdown literal rendering
- **Bump:** patch
- **Assignee:** Victor Ivanov
- **Status:** fixed-pending-migration
- **Fix:** Render URL-looking words outside masked labels in closed code spans; source backticks stay escaped outside spans
- **Docs:** docs/media-blocks.md
- **Log:**
  - 2026-12-01: Driver live Discord check 2026-12-01: URL text https://example.com/a\_b beside masked Link autolinked as https://example.com/a/_b; evidence driver/live-BUG-1796094963.txt. Driver authorized literal code spans for URL-looking labels and author names.
  - 2026-12-01: Independent review R7 (PR 150) found a scheme followed directly by a backtick skipped the code span; driver live probe 4 confirmed Discord autolinked https://\`@evil.example/path to host evil.example. Fixed: URL match after the scheme is now zero-or-more characters; test added. Span-closure assertion added for truncated author headings.

### [BUG-1796096548] Author names can still render custom-emoji italics and mention or timestamp pills
- [x] **Severity:** low
- **Area:** previews
- **File(s):** src/services/BlueskyPanel.ts:48, src/services/TweetPanel.ts:55
- **Observation:** Author names pass through escapeMarkdown from @discordjs/formatters 0.6.2. Its italic escape skips every underscore after `<:` or `<a:`, so a Bluesky display name `<:x _evil_ y_` rendered italics in a local probe. `<@id>` and `<t:...>` in a name also stay active and render as pills; they cannot ping because allowed_mentions stays disabled.
- **Expected:** Author names render as inert literal text, as ArticlePosts `inert` already does (escapePlainText plus a zero-width space after `@`).
- **Req:** none (masked-link review follow-up)
- **Depends on:** none
- **Repro / Notes:** Unit-level: format a Bluesky or X panel heading with author name `<:x _evil_ y_` and with `<@123>`; the output keeps active italics and the mention token. Mostly pre-existing; found by the independent review of PR 143 (2026-12-01). No ping, request or preview bypass established.
- **Found by:** panel-review
- **Class:** Markdown literal rendering
- **Bump:** patch
- **Assignee:** Victor Ivanov
- **Status:** fixed-pending-migration
- **Fix:** Use shared inert author escaping in Bluesky and X headings and quoted captions; reuse for Instagram and article authors.
- **Docs:** none

### [BUG-1796096549] Multi-line LinkedIn video title breaks the panel heading
- [x] **Severity:** low
- **Area:** previews
- **File(s):** src/services/ArticlePosts.ts:127
- **Observation:** LinkedIn video titles keep their line breaks (LinkedIn.ts `literal`). The single-video panel heading puts only the first title line in the `###` heading and appends the **Post** link after the last line.
- **Expected:** The heading collapses whitespace in the title so the whole title and its **Post** link stay on one heading line.
- **Req:** none (masked-link review follow-up)
- **Depends on:** none
- **Repro / Notes:** Unit-level: build the article video panel for a LinkedIn card whose title contains `\n`; the heading spans several lines and only the first is a heading. Pre-existing; found by the independent review of PR 143 (2026-12-01).
- **Found by:** panel-review
- **Class:** Markdown literal rendering
- **Bump:** patch
- **Assignee:** Victor Ivanov
- **Status:** fixed-pending-migration
- **Fix:** Collapse title whitespace in the video heading while preserving descriptions and Post targets.
- **Docs:** docs/media-blocks.md

### [BUG-1796096550] Bluesky facet text truncation can split an emoji
- [x] **Severity:** low
- **Area:** previews
- **File(s):** src/services/BlueskyPost.ts:88
- **Observation:** Long facet text is cut with `shown.slice(0, 59)`, which counts UTF-16 code units, so a surrogate pair at the cut leaves a broken character before the truncation mark.
- **Expected:** Truncation counts code points (for example `Array.from(shown).slice(0, 59).join('')`) and never leaves a lone surrogate.
- **Req:** none (masked-link review follow-up)
- **Depends on:** none
- **Repro / Notes:** Unit-level: blueskyText with an HTTPS facet whose visible text is 58 ASCII characters followed by an emoji and more text; the result contains a lone surrogate. Pre-existing; found by the independent review of PR 143 (2026-12-01).
- **Found by:** panel-review
- **Class:** Text truncation
- **Bump:** patch
- **Assignee:** Victor Ivanov
- **Status:** fixed-pending-migration
- **Fix:** Count facet labels by Unicode code points before truncating to 59 plus ellipsis; preserve 60 point labels and original targets.
- **Docs:** docs/media-blocks.md

### [BUG-1796095440] Hosted roadmap omits supported Facebook and post-card platforms
- [x] **Severity:** low
- **Area:** docs
- **File(s):** docs/product-roadmap.md
- **Observation:** The hosted platform list omits Facebook Reels and LinkedIn/Truth Social post cards documented in README.
- **Expected:** The hosted roadmap lists Facebook Reels and LinkedIn/Truth Social post cards with the other supported platforms.
- **Req:** none (README supported links)
- **Depends on:** none
- **Repro / Notes:** Compare docs/product-roadmap.md opening scope with README supported links.
- **Found by:** build
- **Class:** docs drift
- **Bump:** patch
- **Assignee:** Victor Ivanov
- **Status:** fixed-pending-migration
- **Fix:** Include Facebook Reels and LinkedIn/Truth Social post cards in hosted roadmap scope.
- **Docs:** docs/product-roadmap.md

### [BUG-1796097978] Author name truncation can leave a lone surrogate
- [x] **Severity:** low
- **Area:** previews
- **File(s):** src/services/TweetPanel.ts:57, src/services/BlueskyPost.ts:102
- **Observation:** X panel headings cut author names with `part.author.name.slice(0, 100)` and Bluesky parsing cuts display names with `.slice(0, 100)`. Both count UTF-16 code units, so an emoji at position 100 leaves a lone high surrogate in the heading.
- **Expected:** Author names are cut by code points and never contain a lone surrogate, as BUG-1796096550 does for facet labels.
- **Req:** none (review follow-up)
- **Depends on:** none
- **Repro / Notes:** Unit-level: an X author name of 99 `a` characters followed by an emoji produces a heading containing a lone `\ud83d` (independent review of PR 146, 2026-12-01, local probe). Pre-existing.
- **Found by:** panel-review
- **Class:** Text truncation
- **Bump:** patch
- **Assignee:** Victor Ivanov
- **Status:** fixed-pending-migration
- **Fix:** Cut X and Bluesky author names by code points before escaping
- **Docs:** none

### [BUG-1796097979] Escaped publisher and channel names show backslashes in embed author fields
- [x] **Severity:** low
- **Area:** previews
- **File(s):** src/services/ArticlePreview.ts:790, src/services/ArticlePreview.ts:813, src/services/YouTubeCommunity.ts:293
- **Observation:** Article cards put `literal(article.publisher, 180)` into the embed `author.name` (`Publisher: ...`), and YouTube community cards put `literalText(post.author.name, 200)` there. Discord shows embed author names as plain text without Markdown, so the escape backslashes are likely visible, for example `Publisher: Foo\-Bar`.
- **Expected:** Embed author names use the cleaned but unescaped text; Markdown escaping applies only to fields Discord renders as Markdown.
- **Req:** none (review follow-up)
- **Depends on:** none
- **Repro / Notes:** Unit-level: format an article whose publisher is `Foo-Bar`; the embed author name is `Publisher: Foo\-Bar`. Inferred from code and Discord's embed field rendering; not confirmed in a live client (independent review of PR 146, 2026-12-01). Pre-existing. Live-check batch candidate.
- **Found by:** panel-review
- **Class:** Markdown literal rendering
- **Bump:** patch
- **Assignee:** Victor Ivanov
- **Status:** fixed-pending-migration
- **Fix:** Use cleaned unescaped names in article and community embed author fields
- **Docs:** none

### [BUG-1796097980] Truncated literal text can leave a lone backslash before the ellipsis
- [x] **Severity:** low
- **Area:** previews
- **File(s):** src/services/ArticlePosts.ts:104, src/services/ArticlePreview.ts:780, src/services/LinkedIn.ts:136, src/services/TruthSocial.ts:224, src/services/YouTubeCommunity.ts:284
- **Observation:** `inert()` and the `literal()` helpers cut escaped text and then strip one trailing backslash with `.replace(/\\$/, '')`. When the cut lands just after an escaped backslash pair, one backslash remains before the `…`, so Discord can treat it as an escape and the visible backslash from the source text disappears.
- **Expected:** Truncation never splits or strips part of an escape sequence: cut the unescaped text, then escape, or drop whole escape pairs.
- **Req:** none (review follow-up)
- **Depends on:** none
- **Repro / Notes:** Unit-level: a title whose escaped form places `\\` exactly at the cut boundary yields `...\…`. Cosmetic; pre-existing (independent review of PR 146, 2026-12-01).
- **Found by:** panel-review
- **Class:** Text truncation
- **Bump:** patch
- **Assignee:** Victor Ivanov
- **Status:** fixed-pending-migration
- **Fix:** Bound escaped text using whole escape pairs and code points in all five helpers
- **Docs:** none

### [BUG-1796157255] Locked ws 8.21.3 fails the dependency audit (GHSA-37g9-w4hg-h9qr)
- [x] **Severity:** high
- **Area:** dependencies, security
- **File(s):** package-lock.json
- **Observation:** `npm audit --audit-level=low` on main (e18d65c) reports one high-severity advisory: ws 8.0.0-8.22.2, memory exhaustion through unbounded automatic pong responses (GHSA-37g9-w4hg-h9qr). The lockfile pins ws 8.21.3 through discord.js 14.28.1 and @discordjs/ws 1.2.3, so the CI Dependency audit job fails on new commits.
- **Expected:** The lockfile resolves ws to a patched release and `npm audit --audit-level=low` reports 0 vulnerabilities.
- **Req:** none (dependency hygiene)
- **Depends on:** none
- **Repro / Notes:** Local `npm run validate` on 2026-12-01 failed only the audit step. The advisory was published after the e18d65c CI run, which passed. `npm audit fix` moves ws to 8.23.1 within @discordjs/ws's range and changes only package-lock.json.
- **Found by:** build
- **Class:** Dependency vulnerability
- **Bump:** patch
- **Status:** fixed-pending-migration
- **Fix:** npm audit fix moved the locked ws from 8.21.3 to 8.23.1 (package-lock.json only); npm audit --audit-level=low reports 0 vulnerabilities.
- **Docs:** none

### [BUG-1796162995] Scheme-bearing Bluesky facet labels render as raw Markdown
- [x] **Severity:** low
- **Area:** previews
- **File(s):** src/services/MaskedLink.ts:25, src/services/BlueskyPost.ts:89
- **Observation:** inlineLink's conservative-label pattern allows ':' and '/', so a facet label such as https://other.example/ab is emitted as [https://other.example/ab](<https://target.example/>). Discord refuses a masked link whose label carries a URL scheme and shows the raw Markdown (driver live probe 2, 2026-12-01, user-message rendering; bot-message rendering of the same shape not probed). The card shows broken Markdown and the raw label may autolink on its own (unverified).
- **Expected:** Labels that start with a URL scheme go to the code-span plus fixed [Link] branch; scheme-less labels such as www.example.com/ab and example.com/ab stay masked (driver probe 3 shows they render).
- **Req:** none (independent review R7 of PR 150)
- **Depends on:** none
- **Repro / Notes:** Pre-existing, not made worse by PR 150. Official Bluesky app strips the scheme from link labels; third-party clients and crafted facets can keep it. X labels from formatProse are scheme-less. Live-check the raw fallback from a bot message before and after the fix. Evidence: driver run bugs-verify evidence/R7/R7.md F3 and evidence/driver/live-BUG-1796094963.txt probe 2.
- **Found by:** panel-review
- **Class:** Markdown literal rendering
- **Bump:** patch
- **Assignee:** Victor Ivanov
- **Status:** fixed-pending-migration
- **Fix:** inlineLink sends labels containing http://, https:// or ftp:// to the literal code-span branch beside the fixed Link; scheme-less labels stay masked
- **Docs:** docs/media-blocks.md
