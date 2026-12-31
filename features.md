# Linky — Feature Tracker

Active work only. Format and rules: [`.cycle/TRACKERS.md`](.cycle/TRACKERS.md). Write with `python .cycle/trackers.py`, never by hand. Shipped and closed entries are removed; their record is `CHANGELOG.md`, Jira, and `python .cycle/trackers.py show <id>`.

## Open

### [FEAT-1790270881] Latency guard for the ordinary link-rewrite hot path
- [ ] **Priority:** med
- **Area:** perf, tests
- **File(s):** benchmarks/, tests/social-links.test.ts, src/services/SocialLinkService.ts, VERIFICATION.md
- **Req:** CORE-NFR-004
- **Depends on:** none (source: CORE-NFR-004)
- **UI:** none (infra)
- **Why:** Every Discord message in an enabled channel runs link detection and rewriting on the event loop. The only measurement is a synthetic probe inside `benchmarks/erome-scheduling.mjs` (ordinary rewrite p95 below 1 ms during Erome encoding), which needs Docker, FFmpeg and a generated video and is not a repeatable check. No budget is stated anywhere, so a super-linear regex or per-link await added to the hot path would ship unnoticed.
- **Approach:** Add a small Node-only benchmark (`benchmarks/link-rewrite.mjs`) that feeds a fixed corpus of 1,000 messages (mixed platforms, hidden links, `!nolinky`, article candidates, plain text) through the rewrite function and prints p50/p95/max; add one `node:test` assertion that the p95 stays under a confirmed budget (proposed 2 ms per message on the CI runner, to be confirmed by the user) so the check runs in `npm test` without network.
- **Library / dependency notes:** Use `perf_hooks` from Node; no benchmark library needed.
- **Acceptance criteria:**
  - `node benchmarks/link-rewrite.mjs` prints p50/p95/max for the fixed corpus in under ten seconds.
  - A test in `npm test` fails when the p95 exceeds the confirmed budget.
  - `VERIFICATION.md` Stage 4 records the budget and the measured baseline.
- **Test plan:** The assertion itself plus a fixture check that the corpus covers every platform in `SocialProviders`.
- **Out of scope:** Measuring Discord publication latency; Erome scheduling (already benchmarked).
- **Bump:** patch
- **Status:** open
- **Log:**
  - Audit note (2026-09-30): `PERFORMANCE_AUDIT.md` and `benchmarks/link-handling.cjs` establish exploratory CPU measurements and a reusable synthetic corpus. This ticket remains open because the budget and CI guard have not shipped.

### [FEAT-1790270882] Container health check for the bot process
- [ ] **Priority:** low
- **Area:** ops, bot
- **File(s):** docker-compose.yml, Dockerfile, ops/deploy.sh, src/index.ts, tests/deploy.test.sh
- **Req:** OPS-FR-029
- **Depends on:** none (source: OPS-FR-029)
- **UI:** CLI — Docker health status
- **Why:** `ops/deploy.sh` decides readiness by scanning container logs for "Logged in as" and "Serving", and Compose declares no `healthcheck`, so Docker's `restart: unless-stopped` cannot distinguish a hung Gateway session from a healthy one. The media server exposes `/healthz` only when `EROME_MEDIA_ENABLED=true`, which the hosted bot does not set.
- **Approach:** Write a readiness file (for example `/tmp/linky-ready` updated on `ClientReady` and on each Gateway heartbeat ack) and add a Compose `healthcheck` that checks its age with `node -e`; keep `deploy.sh`'s log check but let it prefer the health status when present. No listening port on the hosted bot.
- **Library / dependency notes:** None.
- **Acceptance criteria:**
  - `docker inspect linky` reports `healthy` after startup and `unhealthy` when the Gateway session stops acking for longer than the chosen threshold.
  - `bash tests/deploy.test.sh` still passes, with a new case for the health-based readiness path.
- **Test plan:** Deploy-script mock case; unit test for the readiness writer with a fake clock.
- **Out of scope:** External uptime monitoring; exposing an HTTP endpoint on the hosted bot.
- **Bump:** minor
- **Status:** open

### [FEAT-1790785729] Include share resolution and provider cache decisions in delivery measurements
- [ ] **Priority:** med
- **Area:** perf, previews, archive
- **File(s):** src/commands/fix.ts, src/services/SocialLinkService.ts, src/services/DeliveryContext.ts, src/services/DeliveryDiagnostics.ts, tests/delivery-diagnostics.test.ts
- **Req:** CORE-FR-028
- **Depends on:** none (source: CORE-FR-028)
- **UI:** Discord — preview, progress and private controls
- **Why:** The 2026-09-30 audit found that both entry points normalize mobile shares before starting the delivery attempt. Redirect latency is therefore absent from reported duration, and unsuccessful resolution may have no recorded attempt. Ordinary-provider caches do not supply observed hit/miss coverage.
- **Approach:** Define the eligible-attempt boundary before network work, time share resolution, and expose bounded cache decisions from existing translation/metadata lookups. Keep ignored-message and unavailable-source coverage explicit in operator reports. Retain the archive schema's exclusion of URLs, captions and Discord identities.
- **Library / dependency notes:** Reuse the current trace/archive interfaces and injected clocks; no metrics service is needed.
- **Acceptance criteria:** A delayed share resolver appears in elapsed/stage timing; failed resolution has a documented outcome; supported cache decisions are observed rather than inferred; reports explain comparable denominators.
- **Test plan:** Inject delayed/failed resolvers, clocks and cached lookups into automatic/manual entry points; verify archive privacy and source preservation.
- **Out of scope:** Changing provider ordering, preview deadlines or cache sizes without measurements.
- **Bump:** patch
- **Status:** open

### [FEAT-1790785730] Define a consistent formatting check for contributors
- [ ] **Priority:** low
- **Area:** tooling, tests
- **File(s):** package.json, CONTRIBUTING.md, .github/workflows/ci.yml
- **Req:** OPS-FR-030
- **Depends on:** none (source: OPS-FR-030)
- **UI:** CLI/CI — formatting check
- **Why:** The 2026-09-30 cleanup found strict TypeScript unused-code checks but no formatter or lint/fix command. Formatting is maintained manually.
- **Approach:** Select a formatter after checking current docs and repository conventions, then separate its mechanical adoption from behavior changes. Keep a check command available locally and in CI.
- **Library / dependency notes:** No dependency selected or installed by this cleanup; evaluate and pin an actively maintained tool before implementation.
- **Acceptance criteria:** Contributors have documented format/check commands; CI catches formatting drift; an initial mechanical diff is separately reviewable.
- **Test plan:** Verify idempotent formatting, check failure on a deliberately malformed fixture, and the existing build/test suite.
- **Out of scope:** Adding architectural lint rules or reformatting code during this cleanup.
- **Bump:** patch
- **Status:** open

### [FEAT-1791986813] Finish splitting the /fix command's execute into named stages
- [ ] **Priority:** low
- **Area:** commands, previews
- **File(s):** src/commands/fix.ts, src/commands/fixMedia.ts, tests/manual-fix.test.ts, tests/manual-media.test.ts
- **Req:** CMD-FR-024
- **Depends on:** none (source: CMD-FR-024)
- **UI:** none (refactor)
- **Why:** FEAT-1791981014 extracted only the hosted Erome stage and the button builder; the 2026-10-14 audit measured `execute` at about 300 lines with community/article resolution, Erome attachment preparation and the verify/recovery loop still inline.
- **Approach:** Behaviour-preserving extraction of those three stages behind named functions, passing the `manualButtons` result instead of separate `buttons`/`buttonRows`, and moving `manualButtons` out of the media module.
- **Library / dependency notes:** None.
- **Acceptance criteria:**
  - `execute` reads as resolve, prepare, publish and verify stages.
  - Existing manual tests pass unchanged; each extracted stage has a wiring test that fails when mutated.
- **Test plan:** Existing `manual-fix` and `manual-media` suites plus mutation-checked wiring tests.
- **Out of scope:** Behaviour changes to /fix.
- **Bump:** patch
- **Status:** open

### [FEAT-1793013312] Truth Social post previews
- [ ] **Priority:** high
- **Area:** previews
- **File(s):** src/services/TruthSocial.ts, src/services/ArticlePreview.ts, src/commands/diagnose.ts, tests/truth-social.test.ts, docs/article-previews.md, README.md
- **Req:** SOC-FR-031, SOC-FR-032
- **Depends on:** none (source: SOC-FR-031)
- **UI:** Discord — Truth Social card
- **Why:** Truth Social serves the same placeholder head (`og:title` "Truth Social", `og:type=website`) for every post, so Discord shows no post content and Linky's article path answers `/fix` with "Public article metadata is required" (reported 2026-10-26 for `https://truthsocial.com/@realDonaldTrump/117497314507062631`). No maintained embed-fixer service exists for Truth Social.
- **Approach:** Truth Social post permalinks (`/@user/ID`, `/@user/posts/ID`) stay article candidates, so the existing authored-card pipeline (Replace/Reply, `/fix`, mixed-link guidance, exact-card confirmation, `articles` setting) applies unchanged. The article lookup recognises them and requests the public Mastodon-compatible `GET /api/v1/statuses/{id}` JSON from `truthsocial.com` with the same pinned public DNS, cookie-free request, five-second timeout, shared rate limit and cache. The status must match the requested ID, be public or unlisted, not sensitive, and have text or media. Linky renders one card: author display name and handle with avatar, post text (ReTruths credit the reposter, quotes add the quoted text), the first image or video poster from Truth Social's asset hosts, counts, and the post time. Truth Social's Cloudflare protection returns 403 for the status API from datacenter addresses (Hostinger and Vercel both checked 2026-10-26), so the lookup falls back to signed-out public sources reachable from the hosted bot: for `@realDonaldTrump`, the Trump's Truth archive RSS feed (`www.trumpstruth.org/feed`, latest 100 posts with archived images and MP4s, cached 30 s); otherwise Truth Social's own post-page metadata (rendered only after a first warming visit, so Linky revisits once after 1.2 s) with the oEmbed author name.
- **Library / dependency notes:** None; reuses `RegionalHttp.connectHttps`.
- **Acceptance criteria:**
  - The reported post produces a Truth Social card instead of the metadata-required notice.
  - Mismatched IDs, private/direct/sensitive posts, malformed JSON, oversized bodies, non-JSON responses, redirects and non-asset image hosts leave the original unchanged.
  - Text cannot inject mentions, markdown or links; images come only from Truth Social asset hosts.
  - Other article behaviour is unchanged.
- **Test plan:** `tests/truth-social.test.ts` URL parsing, status parsing and card formatting; lookup request shape and rejection cases through the article lookup fixture.
- **Out of scope:** Inline video playback in the card; multi-image galleries; a separate `truthsocial` platform setting; header spoofing, residential proxies or other evasion of Truth Social's bot protection; media for other accounts' posts when the status API is blocked; signed ActivityPub fetches.
- **Bump:** minor
- **Status:** in-progress
- **Implementation:** `src/services/TruthSocial.ts` parses permalinks, the status API JSON, the archive feed item for the requested ID and page metadata, and formats one card (author, text, image or poster, link title, quote, ReTruth credit, archive Play video link, counts or source footer, time). `createArticleLookup` tries API, archive, then page+oEmbed within the article time and rate limits; `formatArticlePreview` never renders Truth Social placeholder metadata. `/diagnose` names Truth Social posts. Tests: `tests/truth-social.test.ts`. On 2026-10-26 local lookups with the API forced to 403 rendered the reported image post and a video post (archive) and @TeamTrump text posts (page); from the Hostinger host the API returned 403 while the archive feed, post page (after warming) and oEmbed returned 200. Correction (same day): that 403 was measured with curl; Linky's own HTTPS client receives the API from the Hostinger host (21/21, FEAT-1793034185), so production cards come from the API. Pending: confirmation in live Discord after deployment.

### [FEAT-1793034185] Truth Social posts from any account through a Cloudflare relay
- [ ] **Priority:** high
- **Area:** previews
- **File(s):** workers/truth-social-relay/worker.mjs, workers/truth-social-relay/wrangler.toml, src/services/TruthSocial.ts, src/services/ArticlePreview.ts, src/config.ts, src/bot.ts, src/commands/diagnose.ts, tests/truth-social.test.ts, tests/truth-social-relay.test.mjs, docs/truth-social-relay.md, docs/article-previews.md, docs/self-hosting.md, .env.example, README.md
- **Req:** SOC-FR-033, SOC-FR-034, SOC-IR-006
- **Depends on:** FEAT-1793013312
- **UI:** Discord — uploaded media or poster/Play video
- **Why:** FEAT-1793013312 cards depend on Truth Social's status API; when its bot protection refuses the host, posts by accounts other than @realDonaldTrump lose their media and video-only posts stay unchanged. On 2026-10-26 the hosted bot's Node HTTPS client was accepted (21/21), but curl and `fetch()` from the same server, IPv6 and twelve Vercel regions got 403, so the acceptance is fragile. API videos also had no playable link. Signed ActivityPub fetches were refused ("Public key not found"; Truth Social never fetched the probe actor). A Cloudflare Worker received 200 for every account tried (WhiteHouse video and four-image posts, DonaldJTrumpJr, TeamTrump, realDonaldTrump).
- **Approach:** A Cloudflare Worker relay serves only `GET /status/<id>` to callers with a bearer secret, fetches the signed-out status API and returns its JSON. Linky asks the API first, then the relay when `TRUTH_SOCIAL_RELAY_URL` and `TRUTH_SOCIAL_RELAY_TOKEN` are set, then the archive and the page as before. Status API videos hosted on Truth Social's `static-assets` hosts get the same **Play video** link as archived ones. The page fallback also accepts image-only posts by using the page's first image, upgraded from `small` to `original`.
- **Library / dependency notes:** No new runtime dependency; the Worker is deployed with Wrangler (`npx wrangler`).
- **Acceptance criteria:**
  - A public post by any account (text, images or video) produces a card with author, text, first image or poster, a playable video link when the post has a video, counts and time, through the API or, when the API refuses the host, the relay.
  - The relay refuses missing or wrong tokens, other methods, paths and queries without an upstream request, and never forwards the token.
  - A reachable API skips the relay; a failing relay falls back to the existing sources; the token is sent only to the relay host.
  - Without the relay, image-only posts by any account show the post's image from page metadata.
  - Relay settings must be set together and validated at startup.
- **Test plan:** `tests/truth-social.test.ts` relay request shape and authorization, relay fallback, page image-only posts and settings validation; `tests/truth-social-relay.test.mjs` Worker authorization, routing and upstream handling. Live: relay checks from the bot host, then the reported link and other accounts' posts in Discord.
- **Out of scope:** Inline video playback in Discord; multi-image galleries; signed-in API access; residential proxies.
- **Bump:** minor
- **Status:** in-progress

### [FEAT-1794395496] LinkedIn post cards with playable video
- [ ] **Priority:** high
- **Area:** previews, media
- **File(s):** src/services/LinkedIn.ts (new), src/services/ArticlePreview.ts, src/services/ArticlePosts.ts, src/services/SocialLinkService.ts, src/commands/fix.ts, src/commands/diagnose.ts, tests/linkedin.test.ts (new), tests/social-links.test.ts, tests/manual-fix.test.ts, docs/article-previews.md, README.md
- **Req:** SOC-FR-035, SOC-FR-036, SOC-IR-007
- **Depends on:** none (source: SOC-FR-035)
- **UI:** Discord — LinkedIn post card
- **Why:** On 2026-11-11 a user shared `https://lnkd.in/p/eMizdACP` (an RTX video post). Linky's article reader followed the redirect and produced a card with only the excerpt: LinkedIn's signed-out pages label every post `og:type=article` with a generic logo as `og:image` (no file extension, so it was rejected), and the video was absent. Users asked for the video and media to load.
- **Approach:** For `www.linkedin.com/posts/...` and `/feed/update/urn:li:...` pages (directly or after an `lnkd.in` redirect, with tracking parameters stripped), read the page's Schema.org `VideoObject` or `SocialMediaPosting` JSON-LD whose `@id` equals `og:url`. Build an authored card (author with profile and logo, post text, video title or shared-link title, first image and image count, reactions, comments, time). Download the JSON-LD `contentUrl` MP4 (signed `dms.licdn.com` address, ≤15 MiB, `video/mp4` with an `ftyp` header, 15 s window after metadata) and upload it with the card so Discord plays it; images stay on `media.licdn.com`. Without the upload, the card shows the poster and a Play video link. Discord lists the uploaded video as a message attachment, so the replacement attachment check and the manual-fix failure path account for it.
- **Library / dependency notes:** No new dependencies.
- **Acceptance criteria:**
  - The reported link resolves to `https://www.linkedin.com/posts/rtx_turn-bold-engineering-ideas-into-real-world-activity-7500720890129756160-lOHY` and prepares a card plus `linkedin-7500720890129756160.mp4`.
  - Image posts show their first image and image count; text posts show their text.
  - Foreign media hosts, unsigned addresses, mismatched JSON-LD and non-MP4 or oversized videos are rejected or fall back to the link.
  - Without Attach Files the card shows the poster and links the MP4; an unconfirmed manual card removes its video.
- **Test plan:** `tests/linkedin.test.ts` parser, formatter and lookup units through the fixture connector; `tests/social-links.test.ts` and `tests/manual-fix.test.ts` delivery wiring (both mutation-checked). Live: the reported link from the production host and a Discord playback check.
- **Out of scope:** LinkedIn Pulse articles (ordinary article cards), document/carousel posts, multi-image galleries, private or login-only posts, higher video renditions.
- **Bump:** minor
- **Status:** in-progress
- **Implementation:** New `src/services/LinkedIn.ts` (URL recognition, JSON-LD parser, signed-CDN validation, card formatter); `createArticleLookup` strips tracking from LinkedIn post addresses, routes post pages through the parser, and downloads the MP4 in an extended window; `prepareArticlePosts` keeps the video upload and a no-upload fallback card; delivery counts the video as a listed attachment; `/diagnose` recognizes LinkedIn posts. Local live lookup of the reported link: card plus a 2.28 MB MP4 in under 1 s. Discord playback from production not yet checked.

### [FEAT-1794398737] LinkedIn video posts as one block with the video inside
- [ ] **Priority:** med
- **Area:** previews, media
- **File(s):** src/services/ArticlePosts.ts, src/services/SocialLinkService.ts, tests/linkedin.test.ts, tests/social-links.test.ts, docs/article-previews.md, README.md
- **Req:** SOC-FR-037
- **Depends on:** FEAT-1794395496
- **UI:** Discord — single video panel
- **Why:** After FEAT-1794395496 shipped, a user saw the LinkedIn repost arrive as two pieces: the uploaded video above, and the post card below it. They asked for one block with the post text on top and the video underneath, as TikTok and Facebook embeds look. Discord does not play a video inside a bot-authored embed, so the card and the upload cannot merge as an embed.
- **Approach:** When the automatic repost is exactly one card with its uploaded video, and nothing else needs embeds or attachments (no copied source files, translation files, other cards or suppressed embeds), publish it as a Components V2 message, as Erome originals already are: the shared-by text, then a container in LinkedIn blue holding the author (with logo thumbnail), the linked title and post text, the video in a media gallery, and the counts and post time. Verification checks that the published container shows the uploaded video; no embed is involved. Every other case keeps the card plus attachment, or the poster and Play video link.
- **Library / dependency notes:** No new dependencies; discord.js 14 Components V2 types.
- **Acceptance criteria:**
  - The reported LinkedIn video link publishes one V2 message whose container holds the text, then the video, then counts and time; Remove and Details controls follow it.
  - A published message whose block lost the video is removed and the original kept.
  - Copied source attachments, missing Attach Files, multiple cards or text too long for one message keep the earlier card presentation.
  - Author names render as inert text (no markdown or mentions).
- **Test plan:** `tests/linkedin.test.ts` block builder and verifier units; `tests/social-links.test.ts` delivery wiring and fallbacks (mutation-checked). Live: the reported link in Discord after deploy.
- **Out of scope:** Manual `/fix` responses (they keep the card plus attachment), multi-video posts, other platforms.
- **Bump:** minor
- **Status:** in-progress
- **Implementation:** `articleVideoComponents` builds the block from the prepared card; `messageHasArticleVideo` confirms the published block shows the video; `SocialLinkService` publishes and finishes the block as Components V2 when it applies.

### [FEAT-1795540134] Run the deterministic V&V guard checks in one CI guard step
- [ ] **Priority:** low
- **Area:** ci
- **File(s):** .github/workflows/ci.yml, VERIFICATION.md, ops/
- **Req:** none (V&V protocol §3.1 item 4, run on 2026-11-24)
- **Depends on:** none
- **UI:** none
- **Why:** Two Stage 1 checks in VERIFICATION.md are fixed-predicate commands that need no stack, data or judgment, yet only run by hand at release time. They are 1.4 (no tracked .env, token, secret or .pem file) and 1.5 (no hard-coded provider host outside the catalogue modules). A regression can sit on main until the next protocol run.
- **Approach:** Put both checks in one guard script under ops/ (Node, no dependencies) with the current exclusions and accepted hits. Add one step to an existing CI job, for example 'Verification guards' in the Dependency audit job, so CI gate covers it. Then mark 1.4 and 1.5 in VERIFICATION.md as `(CI: Verification guards)`.
- **Library / dependency notes:** none
- **Acceptance criteria:**
  1. The guard script exits 0 at HEAD and exits 1 with the offending path when a tracked `.env` or a new provider host outside the catalogue is introduced (tests cover both). 2. CI runs it on every PR and push to main, and a failure fails CI gate. 3. VERIFICATION.md 1.4 and 1.5 carry the `(CI: …)` marker, and `fidelity.py VERIFICATION.md` reports MATCH for both.
- **Test plan:** node --test tests for the guard script with temporary git fixtures; `npm run validate`; fidelity.py.
- **Out of scope:** Gitleaks history scan (already the Secret scan job); review-only checks 1.6 and 1.7.
- **Bump:** minor
- **Status:** open
- **Log:**
  - 2026-11-24 protocol: move to CI: 1.4, 1.5 (release run on aa2eb96).

### [FEAT-1795575314] Killing tests for reply-thread guards that survive mutation
- [ ] **Priority:** low
- **Area:** tests
- **File(s):** src/services/BlueskyReplies.ts, src/services/ReplyThreads.ts, src/services/YouTubeStats.ts, src/services/ArticlePreview.ts, tests/bluesky-replies.test.ts, tests/reply-threads.test.ts, tests/youtube-comments.test.ts, tests/bot.test.ts, tests/linkedin-comments.test.ts, src/bot.ts, src/services/SocialLinkService.ts
- **Req:** none (validation lead V1, driver-replies-build brief, 2026-11-24)
- **Depends on:** FEAT-1795541460, FEAT-1795541461, FEAT-1795541462, FEAT-1795544485
- **UI:** none (test coverage)
- **Why:** Independent reviews accepted surviving defensive guard mutants as non-blocking. Unit: mutants; scope: the listed reply/thread provider, lifecycle and cache files. This ticket measures whether each listed mutation is detected by a named test, not production correctness or a score. Baseline: these mutants survived their cited review runs; minimum sample: every listed mutant; noise floor: a deterministic assertion failure with the original passing, excluding setup errors; abstain if a mutation no longer applies and record replacement evidence instead of claiming a kill.
- **Approach:** Add behavior assertions for Bluesky B08, B09, B10, B12, B13, B16, B17, B18, B37, B38, B39 (R4/R6); YouTube Y17 created.has exact creation, Y23/Y24 publication().remove deferred cleanup, Y14 cleanupComments exact gate, Y25 spurious statistics warning (R8); shared defence-in-depth M9 and M27 (R6); LinkedIn N8b and N14 (R9). Definitions and probes: .git/agent-handoffs/driver-replies-build/evidence/R4, R6, R8, R9. R8-P10 targets Y23/Y24 and R8-P12 targets Y17. X core (R3, evidence/R3): MD bot.ts journal-callback parent-ownership check, MF cleanup thread guild and parent check, MM gateway delete handler skipping registered posts, MR first removing check, MT author check in handle.
- **Library / dependency notes:** none
- **Acceptance criteria:**
  - [ ] Each listed mutant is killed by a named test, with the baseline passing, mutation producing an assertion failure, and restored code passing; record the exact guard, test name and result for each. Inapplicable/equivalent mutations are explicitly abstained and justified, never counted as kills.
- **Test plan:** Run each affected layer and each exact independent-review mutation in isolated copied inputs; keep original source intact, distinguish assertion failures from harness/setup errors, and restore copied bytes before the final run.
- **Out of scope:** Production behavior changes, live Discord/provider calls, tokens and already killed or superseded review mutants.
- **Bump:** patch
- **Status:** open

### [FEAT-1796076300] Discord app verification before the 100-server cap
- [ ] **Priority:** high
- **Area:** ops, docs
- **File(s):** docs/discord-verification.md, src/bot.ts, linky-web content/privacy.md, linky-web docs/content/discord-profile.md
- **Req:** none (source: Discord verification email, 2026-11-30)
- **Depends on:** none (source: Discord verification email, 2026-11-30)
- **UI:** Discord Developer Portal — verification onboarding and Bot privileged-intent page (owner only)
- **Why:** Discord's email of 2026-11-30 reports Linky in 75 servers and states that verification is required for an app to join more than 100 servers. Unverified, the hosted bot stops growing at 100 servers. Message Content is Linky's only privileged intent (`src/bot.ts` client intents); since Discord's 2026-06-10 change it needs a separate application once more than 10,000 unique users can see the app, and an unapproved privileged intent disconnects the bot with close code 4014.
- **Approach:** (1) Victor checks the portal Bot page for a privileged-intent notice and its 90-day date. (2) Victor completes identity verification and two-factor authentication and submits verification from the onboarding link, using https://linkybot.dev/privacy and https://linkybot.dev/terms. (3) If the intent application is required, submit the Message Content justification drafted in `docs/discord-verification.md` with a demonstration video from a test server cleared for publication. (4) Fix the privacy-policy omissions in the docs BUG filed with this ticket (Cross-ref) before submitting. (5) Optional App Directory listing afterwards: Community support server, refreshed profile copy and media, Discovery enabled only after Victor reviews the preview.
- **Library / dependency notes:** No code or dependency change. Recommendation: keep Erome disabled on the hosted bot for review and listing.
- **Acceptance criteria:**
  - The Linky application shows as verified in the Developer Portal before it reaches 100 servers, recorded with the date in `docs/discord-verification.md`.
  - The portal shows Message Content either enabled without an application (below 10,000 unique users, with the observed count and date recorded) or approved; the hosted bot connects without close code 4014 after verification.
  - The privacy policy linked in the submission has no open omission from the 2026-11-30 audit.
- **Test plan:** Owner evidence: portal screenshots of the verification state and the intent state with dates; Deploy host health and a live supported-link fix in a test server after verification. No CI change.
- **Out of scope:** Premium Apps and paid features; App Directory publication without Victor's review; changing intents in code.
- **Bump:** patch
- **Status:** open
- **Cross-ref:** BUG-1796076300

### [FEAT-1798323120] One-tap problem reports with optional details
- [x] **Priority:** high
- **Area:** bot
- **File(s):** src/commands/report.ts, src/services/ReportStore.ts, src/services/DeliveryDiagnostics.ts, src/bot.ts, src/config.ts
- **Req:** CMD-FR-025
- **Depends on:** none
- **UI:** Discord: Apps → Report to Linky and /report, two choices, then an optional form
- **Why:** A form is too much work for most reports. The operator needs to know whether a preview failed or looks wrong, what was shown and what the backend did.
- **Approach:** One tap saves the kind, a copy of the message and its delivery attempts. A second, optional form adds a description, link, device and screenshots to the same report. The unused forum channel option is removed.
- **Library / dependency notes:** None.
- **Acceptance criteria:** (1) Reporting a message takes one choice, didn't work or looks wrong, and nothing else; (2) the report holds a bounded copy of the message, forwarded content included, and that message's own delivery attempts without identities; the copy leaves out the author, except the credit on Linky's own cards; (3) Add details joins a description, link, device and up to three screenshots to that report; (4) only PNG, JPEG or WebP files of up to 8 MiB from Discord's own hosts are kept, 200 MiB in all, for 30 days, and the reporter is told when one is not; (5) /report asks the same question, then needs a description; (6) daily, open-report and note limits still hold.
- **Test plan:** Store, flow, download and expiry tests with a fake clock; lookup tests for delivery attempts; bot dispatch tests.
- **Out of scope:** Telling the reporter when it is fixed; video uploads.
- **Class:** improvement
- **Bump:** minor
- **Assignee:** Victor Ivanov
- **Status:** shipped-pending-migration
- **Implementation:** One tap saves a report with a message copy and delivery attempts; an optional form joins details and screenshots; the forum option is removed. Tests: tests/report.test.ts, tests/delivery-diagnostics.test.ts, tests/reply-cleanup.test.ts, tests/bot.test.ts.
- **Docs:** docs/problem-reports.md, self-hosting, SRS, architecture, data contracts, VERIFICATION

### [FEAT-1798325733] Show the linked article inside a Reddit post's block
- [x] **Priority:** high
- **Area:** bot
- **File(s):** src/services/RedditPost.ts, src/services/ArticlePreview.ts, src/services/SocialLinkService.ts, src/commands/fix.ts, tests/reddit-post.test.ts, tests/article-preview.test.ts
- **Req:** SOC-FR-043
- **Depends on:** none
- **UI:** Discord — Reddit post block
- **Why:** A Reddit post that only points to a news story shows the site's address and nothing about the story. The user reported it with a Daily Mail post and approved a mockup with the story inside the block.
- **Approach:** Look the linked page up with the existing article lookup while the title is looked up, then show publisher, headline, summary and picture inside the block. Watch the picture through Discord and publish the block again without it when Discord refuses or cannot confirm it. Parse the first 512 KiB of a page head that is longer, instead of rejecting it, because the Daily Mail's head is 678 KB.
- **Library / dependency notes:** None.
- **Acceptance criteria:** ['A Reddit post that links to a readable article shows its publisher, headline, summary and picture inside the block, in automatic posts and in /fix.', "A headline that repeats the post's title shows once, and the poster's own words stay.", 'A page that cannot be read, or a server with Articles off, keeps the plain link.', 'A picture Discord refuses or cannot confirm is removed and the rest of the block stays.', 'A page whose head is longer than 512 KiB still gives a card when its metadata comes first, and reading stops at that limit.']
- **Test plan:** tests/reddit-post.test.ts, tests/article-preview.test.ts
- **Out of scope:** Pictures larger than Discord accepts, pages that refuse Linky, several links in one message.
- **Bump:** minor
- **Status:** shipped-pending-migration
- **Implementation:** src/services/RedditPost.ts looks up and lays out the linked article and checks its picture; src/services/ArticlePreview.ts parses the first 512 KiB of a longer head; src/services/SocialLinkService.ts and src/commands/fix.ts pass the lookup while Articles is on. Tests: tests/reddit-post.test.ts, tests/article-preview.test.ts.
- **Docs:** README.md, docs/media-blocks.md, docs/article-previews.md, docs/srs/social.md, docs/srs/articles.md, docs/DATA_CONTRACTS.md, docs/ARCHITECTURE.md

### [FEAT-1798353277] Credit the sharer in the same place on every preview
- [x] **Priority:** high
- **Area:** bot
- **File(s):** src/services/RepostPresentation.ts, src/services/ReplyContext.ts, src/services/SocialLinkService.ts, src/services/QbDimes.ts
- **Req:** CORE-FR-018
- **Depends on:** none
- **UI:** Discord — preview controls and the text above a preview
- **Why:** X, Instagram, Bluesky and Reddit blocks name the sharer on a quiet button right of Remove, while native previews, several links and every reply still show a Shared by line above the preview. The user asked for one credit everywhere.
- **Approach:** Always add the disabled Shared by button, in a second row when four links fill the first. Drop the credit line. In a reply, keep one line that says who is answered and the quoted excerpt.
- **Library / dependency notes:** None.
- **Acceptance criteria:** ['Every automatic preview names the sharer on the button right of Remove, also with several links and in replies.', "No preview has a Shared by line, and the sharer's message keeps its own layout.", "A reply shows who is answered and the excerpt above the sharer's words.", 'A reply to an old or new Linky message still names the right person and quotes only their words.', 'The credit notifies nobody; people the sharer tagged are still notified in Replace mode.']
- **Test plan:** tests/copy-link.test.ts, tests/social-links.test.ts, tests/delivery-recovery.test.ts, tests/tweet-panel.test.ts
- **Out of scope:** Manual /fix answers, where Discord already shows who ran the command.
- **Bump:** minor
- **Status:** shipped-pending-migration
- **Implementation:** src/services/RepostPresentation.ts always adds the Shared by button, in a second row when four links fill the first, and keeps only the line that says who is answered; src/services/SocialLinkService.ts passes the sharer everywhere and no longer notifies them; src/services/ReplyContext.ts skips that line when quoting. Tests: tests/copy-link.test.ts, tests/social-links.test.ts, tests/delivery-recovery.test.ts, tests/tweet-panel.test.ts.
- **Docs:** README.md, docs/article-previews.md, docs/delivery-reliability.md, docs/media-blocks.md, docs/srs/core.md, docs/srs/social.md

### [FEAT-1798353278] Show the remaining cards as the same block as X posts
- [x] **Priority:** high
- **Area:** bot
- **File(s):** src/services/ArticlePosts.ts, src/services/SocialLinkService.ts, src/commands/fix.ts, src/services/ReplyContext.ts
- **Req:** SOC-FR-010
- **Depends on:** none
- **UI:** Discord — LinkedIn, Truth Social, Mastodon, Pixiv, Leetify, YouTube community and article cards
- **Why:** X, Instagram, Bluesky and Reddit posts are one block with the author and a Post link on the first line. The other cards are still classic embeds with their own author, title and footer style, so the bot's answers do not look alike.
- **Approach:** Turn the prepared cards into Components V2 blocks: author and link on the first line, then title, text, pictures and a small last line. Keep the classic card as the fallback when a block does not fit or Discord refuses it, and drop a picture Discord cannot show.
- **Library / dependency notes:** None.
- **Acceptance criteria:** ['A message whose links are all such cards shows one block per link in the X layout, in automatic posts and in /fix.', 'A picture Discord refuses or cannot confirm is removed and the rest of the block stays.', 'A block that is too long or refused falls back to the classic card, and the original stays until something is delivered.', "Reply quotes of the new blocks show the post's words."]
- **Test plan:** tests/card-block.test.ts and the delivery tests of the platforms
- **Out of scope:** Native Discord previews (TikTok, Facebook, Twitch, YouTube videos, several X links), whose player and layout belong to Discord.
- **Bump:** minor
- **Status:** shipped-pending-migration
- **Implementation:** src/services/PostBlock.ts lays out Linky's cards like an X post and publishes the block without pictures Discord does not confirm; src/services/SocialLinkService.ts and src/commands/fix.ts redraw the confirmed embeds with it in the final edit; src/services/ReplyContext.ts quotes the new blocks. Tests: tests/card-block.test.ts, tests/manual-fix.test.ts, tests/article-video.test.ts.
- **Docs:** README.md, docs/article-previews.md, docs/media-blocks.md, docs/srs/social.md, docs/srs/articles.md, docs/ARCHITECTURE.md

### [FEAT-1798353279] Use the same author line on Bluesky, Instagram and Reddit posts
- [x] **Priority:** med
- **Area:** bot
- **File(s):** src/services/BlueskyPanel.ts, src/services/InstagramPresentation.ts, src/services/RedditPost.ts
- **Req:** SOC-FR-017
- **Depends on:** none
- **UI:** Discord — post blocks
- **Why:** X posts end the author line with a Post link. Bluesky and Instagram link the profile instead, and Reddit has no link.
- **Approach:** End every author line with a link to the post itself.
- **Library / dependency notes:** None.
- **Acceptance criteria:** ['Bluesky, Instagram and Reddit blocks end the author line with a Post link to the shared post.', 'The article inside a Reddit post uses the same line with an Article link.']
- **Test plan:** tests/bluesky-panel.test.ts, tests/instagram-panel.test.ts, tests/reddit-post.test.ts
- **Out of scope:** The X block, which is the reference.
- **Bump:** minor
- **Status:** shipped-pending-migration
- **Implementation:** src/services/BlueskyPanel.ts, src/services/InstagramPresentation.ts and src/services/RedditPost.ts end the author line with a Post link, and Reddit's linked article uses the same line with an Article link; src/services/PostBlock.ts shows an avatar beside the text as X posts do. Tests: tests/bluesky-panel.test.ts, tests/instagram-panel.test.ts, tests/reddit-post.test.ts, tests/literal-text.test.ts, tests/card-block.test.ts.
- **Docs:** README.md, docs/article-previews.md, docs/media-blocks.md, docs/srs/social.md

### [FEAT-1798526794] Show top replies in DMs and enrich manual YouTube previews
- [x] **Priority:** high
- **Area:** commands, previews, personal settings
- **File(s):** src/bot.ts, src/commands/fix.ts, src/commands/fixYouTube.ts, src/commands/personal.ts, src/services/DirectPreferences.ts
- **Req:** CMD-FR-019, RPL-FR-024
- **Depends on:** none (existing public post and video providers)
- **UI:** Discord /fix replies, Apps > Fix with Linky, /personal and private video details
- **Why:** DM fixes omitted available replies and manual videos lacked the details offered by automatic previews.
- **Approach:** Use caller-scoped DM preferences, share supported post rendering, journal visible video details in enabled servers, and return private snapshots in DMs.
- **Library / dependency notes:** Existing discord.js and provider adapters only.
- **Acceptance criteria:**
  - Single supported DM posts show available top replies by default, with a one-request override and no server bypass.
  - Personal choices are private, isolated, persistent, and resettable without changing automatic server opt-outs.
  - Manual videos preserve the player and add eligible controls and comments with expiry or private DM details. Failures preserve native playback.
  - DM and group DM actions handle supported result cards and retain original messages.
- **Test plan:** Offline interaction, provider, source race, expiry, restart and deployment checks, then production command and process checks.
- **Out of scope:** Monitoring DM traffic, overriding operator policy, new OAuth scopes, or changing server defaults.
- **Bump:** minor
- **Assignee:** Victor Ivanov
- **Status:** shipped-pending-migration
- **Implementation:** Default eligible DM previews on, support per-request and /personal overrides, and give confirmed manual videos tracked server details or a private DM snapshot. Score cards and account-install source checks are covered by offline regression fixtures.
- **Docs:** README.md, docs/DATA_CONTRACTS.md, docs/srs/commands.md, docs/srs/replies.md and the separate linky-web privacy and guides change.

### [FEAT-1798735581] Translate non-English X top replies
- [x] **Priority:** high
- **Area:** bot, replies, translation
- **File(s):** src/services/XReplies.ts, src/services/TopComment.ts, src/services/SocialLinkService.ts, src/commands/fix.ts, src/commands/fixMedia.ts
- **Req:** RPL-FR-006, RPL-FR-014, RPL-FR-024, SOC-FR-011, SOC-FR-012
- **Depends on:** none (existing FxTwitter v2 API)
- **UI:** Discord — Top reply header and text on X post blocks (automatic, /fix and Apps > Fix with Linky)
- **Why:** Non-English X posts are translated into English, but their top reply stayed in its original language because FxTwitter's conversation endpoint omits reply translations.
- **Approach:** When X translation is enabled and the selected top X reply has readable text in a non-English language, fetch its English translation from api.fxtwitter.com/2/status/<id>?lang=en (retrying once if FxTwitter returns 200 without translation yet), withhold the reply if that response marks it sensitive, fall back to the original text if translation is unavailable, and show a small source-language label on the top reply header.
- **Library / dependency notes:** None.
- **Acceptance criteria:** ['When X translation is enabled for an automatic repost, server /fix or DM /fix (and Apps > Fix with Linky), a non-English top X reply with readable text is shown in English with a small source-language label on its two-line header.', 'When X translation is disabled by the operator, server /settings translate_tweets:false, or DM /personal translate_tweets:false, no reply translation request is sent and the reply stays in its original language without a language label.', 'English, media-only, link-only, and indeterminate/non-linguistic replies send no translation request; a cached translated reply never leaks to an untranslated caller and vice versa.', 'If the translation response positively marks the reply sensitive, the reply is withheld; if translation fails, times out, returns mismatched metadata or identical text, the original reply text is kept without a translation label; a cold 200 response with absent translation retries at most once within the bounded deadline.', 'Hostile translation text or language labels remain sanitized within the two-line top-reply format and existing character limits.']
- **Test plan:** tests/x-replies.test.ts, tests/top-comment.test.ts, tests/tweet-panel.test.ts, full npm run validate and live read-only FxTwitter check.
- **Out of scope:** Translating Bluesky, LinkedIn or YouTube comments (no native provider translation API); adding new external translation hosts; changing Discord command schemas.
- **Bump:** minor
- **Status:** shipped-pending-migration
- **Implementation:** src/services/XReplies.ts translates eligible non-English top X replies via api.fxtwitter.com/2/status/<id>?lang=en (with one cold-cache retry within 3.5 s, 256 KiB cap, quote-chain statusSensitivity withholding, onOriginal early fallback, original-text fallback and isolated bounded caches); src/services/TopComment.ts formats a sanitized source-language label on the two-line header, defines TOP_COMMENT_TRANSLATED_WAIT_MS (4 s), falls back to onOriginal on outer-wait expiry and interrupts waits on abort; src/services/SocialLinkService.ts, src/commands/fix.ts and src/commands/fixMedia.ts forward the effective X translation flag and wait budget only when a block can display the comment. Tests: tests/x-replies.test.ts, tests/top-comment.test.ts, tests/tweet-panel.test.ts.
- **Docs:** README.md, docs/srs/replies.md, docs/DATA_CONTRACTS.md, docs/media-blocks.md, docs/ARCHITECTURE.md

### [FEAT-1798743894] Measure feature use for Linky Wrapped and align the cat avatar
- [x] **Priority:** high
- **Area:** ops, bot, docs
- **File(s):** src/bot.ts, src/services/, ops/, tests/, Dockerfile, package.json, docs/, README.md, assets/linky-avatar.png
- **Req:** OPS-FR-032
- **Depends on:** none
- **UI:** Operator CLI and GitHub README
- **Why:** The short delivery archive cannot show which commands and controls were used across 2027. The repository still shows the retired logo.
- **Approach:** Save daily UTC totals for recognized features and completed preview attempts on the bot host. Retain this UTC year and the previous year. Report usage separately from delivery confirmations, label gaps and allow private year exports. Use the cat already on the website and Discord.
- **Library / dependency notes:** Node built-ins and the existing atomic writer.
- **Acceptance criteria:**
  - Count recognized command, action and control calls with fixed labels. Count finalized deliveries once by platform, mode and outcome without storing event records or identifiers.
  - Survive restarts and UTC rollover. Keep only the two supported calendar years. Missing data and write failures must not break the bot or create false zeroes.
  - Show year totals, monthly trends, ties and coverage in the operator report. Export JSON and CSV from the production image.
  - Use the approved cat in the README. Document retention and privacy before enabling hosted collection.
- **Test plan:** Synthetic interactions, outcome finalization, storage faults, year and restart tests, private export fixtures, deployment checks and artwork comparison.
- **Out of scope:** Personal rankings, raw usage records, publishing event data, a remote collector and backfilling old diagnostic history.
- **Bump:** minor
- **Assignee:** Victor Ivanov
- **Status:** shipped-pending-migration
- **Implementation:** The README uses the selected cat. UsageActions classifies 36 interactions. UsageLedger counts them and live diagnostic finalizations in private UTC snapshots with readiness samples, atomic writes and calendar cleanup. The built Wrapped CLI reports annual and monthly totals, coverage and ties, with JSON and daily CSV exports. The hosted privacy notice is live. Offline tests cover dispatch, faults, retention, exports and the production image.
- **Docs:** README.md, .env.example, docs/wrapped.md, docs/operator-reliability.md, docs/self-hosting.md, docs/SRS.md, docs/srs/ops.md, docs/ARCHITECTURE.md, docs/DATA_CONTRACTS.md

### [FEAT-1798749167] Offer a private opt-in personal Linky Wrapped
- [x] **Priority:** high
- **Area:** bot, commands, privacy, ops
- **File(s):** src/bot.ts, src/config.ts, src/commands/, src/services/, tests/, docs/, .env.example, README.md
- **Req:** OPS-FR-033
- **Depends on:** FEAT-1798743894
- **UI:** Ephemeral /wrapped for the requester in Discord
- **Why:** The anonymous dashboard cannot show a person their own use of Linky. People need explicit choice before an account can have a private recap.
- **Approach:** Offer opt-in, yearly viewing and confirmed deletion inside Discord. Store encrypted annual totals under a keyed account reference. Count only live first-party actions and finalized previews for enrolled accounts. Keep operator reports anonymous.
- **Library / dependency notes:** Node crypto, existing atomic writes and discord.js. No external data store.
- **Acceptance criteria:**
  - Show only the caller their current or previous UTC year. Explain the start date, action counts and delivery outcomes. Keep replies private and reject stale or cross-account controls.
  - Require explicit opt-in and confirmed stop and deletion. Count only the account's own eligible activity, with no ID, link, message text, source categories or event history in the encrypted recap record. Keep the dashboard separate.
  - Retain the current and previous year, expire inactive records and protect totals through concurrent writes, restarts, configuration errors and storage failures without disabling delivery.
  - Document privacy and operation, publish the hosted disclosure before collection and verify the deployed command and existing totals.
- **Test plan:** Synthetic commands, multiple accounts, consent lifecycle, caller controls, exact-once finalization, encrypted storage, time rollover, faults, integration, website and production registration checks.
- **Out of scope:** Individual platform tracking, public profiles, other-user lookup, backfills, unsolicited messages, rankings and changes to server permissions.
- **Bump:** minor
- **Status:** shipped-pending-migration
- **Implementation:** Added private /wrapped views, caller-only opt-in and confirmed deletion. Store encrypted annual counters with bounded retention and a dedicated host key. Recognized calls and live previews stay separate from anonymous reports.
- **Docs:** README.md, .env.example, docs/wrapped.md, docs/self-hosting.md, docs/operator-reliability.md, architecture, data contracts, SRS, command and operations requirements. Hosted privacy notice and setup guide published before enablement.

### [FEAT-1798752946] Start Wrapped on disclosed commands and share year-end recaps
- [x] **Priority:** high
- **Area:** bot, commands, privacy, ops
- **File(s):** src/bot.ts, src/commands/, src/services/, tests/, docs/, .env.example, README.md
- **Req:** OPS-FR-034
- **Depends on:** FEAT-1798749167
- **UI:** Disclosed /wrapped channel post with private preview, private settings and caller-only removal
- **Why:** People want a personal recap without a separate sign-up step and a way to share it on their own terms at year end.
- **Approach:** Start a recap on a labeled command unless skipped or off. Honor a durable encrypted off preference. The caller can post a year-end summary directly to a permitted server channel, ask for a private view, or remove their own shared post.
- **Library / dependency notes:** Reuse discord.js, encrypted Wrapped storage and atomic persistence.
- **Acceptance criteria:**
  - Count the first disclosed /fix and future eligible actions without double counting or passive enrollment. Preserve existing records. Keep a durable off preference, confirmed deletion, private restart and operator erasure.
  - Default to this UTC year in December and the previous year in every other month. Honor an explicit supported year. Post an eligible year-end card directly to the same permitted server channel when the caller requests /wrapped. Keep private views, DMs, settings, empty years and errors private. Check caller ownership for removal and preview controls.
  - Keep anonymous reports separate. Document the changes, publish notice before deployment, verify the registered commands, production storage and reporting.
- **Test plan:** Test synthetic enrollment, migration, storage failures, concurrent changes, expiry, year boundaries, private and public Discord responses, scope checks and removing a shared post. Validate both repos and verify the release without posting real messages.
- **Out of scope:** Enrollment from passive messages, public profiles, backfill, platform history, cross-server sharing by Linky and automatic broadcasts.
- **Bump:** minor
- **Assignee:** Victor Ivanov
- **Status:** shipped-pending-migration
- **Implementation:** Start counting on eligible /fix or /wrapped. Support skipping a fix, staying off, confirmed deletion and explicit restart. Post the caller’s year-end card in the permitted server channel, with a private option and caller-only removal. Default to the current UTC year in December and the prior year otherwise. Honor the selected year.
- **Docs:** README.md, .env.example, docs/wrapped.md, docs/self-hosting.md, docs/operator-reliability.md, docs/ARCHITECTURE.md, docs/DATA_CONTRACTS.md, docs/SRS.md, docs/srs/commands.md, docs/srs/ops.md. Verify the hosted notice and setup guide before activation.
