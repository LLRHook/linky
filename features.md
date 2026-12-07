# Linky — Feature Tracker

Active work only. Format and rules: [`.cycle/TRACKERS.md`](.cycle/TRACKERS.md). Write with `python .cycle/trackers.py`, never by hand. Shipped and closed entries are removed; their record is `CHANGELOG.md`, Jira, and `python .cycle/trackers.py show <id>`.

## Open

### [FEAT-1790270880] Discord embed and client playback stages for the preview corpus
- [x] **Priority:** high
- **Area:** previews, providers, tests, ops
- **File(s):** ops/preview-corpus.json, ops/provider-metadata-check.mjs, ops/preview-embed-check.mjs, package.json, tests/provider-metadata-check.test.mjs, tests/preview-embed-check.test.mjs, docs/provider-checks.md, docs/product-roadmap.md
- **Req:** OPS-FR-028
- **Depends on:** none (source: OPS-FR-028)
- **UI:** CLI — opt-in corpus embed runner
- **Why:** `docs/product-roadmap.md` item 1 ("Ordinary-platform reliability coverage") is marked in progress: only the provider-metadata stage shipped on 2026-09-19 (`npm run check:providers`). The Discord embed stage and the client playback stage are still manual, so the September 18 TikTok 1/5 confirmation rate and the unverified Instagram Reel playback cannot be re-checked repeatably. The corpus also lacks the GIF, unavailable-post, intentional-suppression and article cases the roadmap names.
- **Approach:** (1) Extend `ops/preview-corpus.json` with a GIF post, a synthetic unavailable post (`expect: "unavailable"`), an `!nolinky` suppression case and one public article entry; teach the metadata check to assess article candidates through `ArticlePreview` the way it already assesses social providers. (2) Add a Discord embed stage: an operator command that posts each corpus entry to an authorised test channel with a bot token, waits with the existing `PreviewWatcher` windows and records `confirmed` / `unconfirmed` per entry with the observed embed identity, then deletes its own messages. (3) Document the playback stage as a dated manual checklist per client (desktop, iOS, Android) in `docs/provider-checks.md`, keeping metadata, embed and playback as three separate columns.
- **Library / dependency notes:** No new dependencies; reuse discord.js, `PreviewRecovery` and the archive report. Recommendation: keep the embed stage opt-in behind an explicit token and channel argument so `npm test` and CI stay network-free.
- **Acceptance criteria:**
  - The corpus contains at least one GIF, one unavailable post, one suppression case and one article, and `npm run check:providers` still exits 0 on the public corpus.
  - The embed stage produces a dated per-entry table with confirmed/unconfirmed and observed identity, and removes its own test messages.
  - `docs/provider-checks.md` shows the three stages as separate columns with dates, so a metadata pass is never presented as playback evidence.
- **Test plan:** Unit tests for the new corpus expectations and article assessment with injected fetch (extend `tests/provider-metadata-check.test.mjs`); a unit test that the embed stage refuses to run without an explicit channel and cleans up on failure; no live Discord calls in CI.
- **Out of scope:** Automated client playback detection (Discord exposes no playback signal); changing provider order; the hosted archive's retention.
- **Bump:** minor
- **Assignee:** Victor Ivanov
- **Status:** shipped-pending-migration
- **Implementation:** Extend controlled corpus, assess articles with existing lookup, honor suppression and explicit unavailable evidence, add opt-in Discord runner with dated identity digests and finally cleanup; add offline tests and mutation proof.
- **Docs:** docs/provider-checks.md, docs/product-roadmap.md
- **Log:**
  - 2026-12-07 Verification: Local public metadata control on 2026-12-07 returned exit 1: 12/15 expectations met; OGInstagram challenged Reel and synthetic unavailable controls with HTTP 403, and the X GIF fixture lacked GIF/video HTML tags through both candidates. Existing entries/expectations preserved. No Discord or client playback checks executed by L7; live acceptance requires driver/operator review.
  - 2026-12-07: 2026-12-07: Added gifconvert.vxtwitter.com animated GIF asset matcher; local run met 13/15 (OGInstagram 403 from local IP) and read-only Hostinger bot-host probe confirmed both OGInstagram controls HTTP 200 (og:video 720x956 Reel + Post unavailable card), clearing all 15 metadata corpus expectations on the bot network; resolved R7 B1/B2/M1-M5.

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
  - 2026-11-24 protocol: move to CI: 1.4, 1.5 (release run on b5f281f).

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

### [FEAT-1796648644] Qualify an independent Instagram preview fallback
- [ ] **Priority:** high
- **Area:** instagram, providers, reliability
- **File(s):** src/services/InstagramPresentation.ts, src/services/PreviewRecovery.ts, src/commands/fix.ts, docs/provider-checks.md, ops/preview-corpus.json
- **Req:** none (competitive gap in recovery coverage)
- **Depends on:** none (competitive review)
- **UI:** Existing Retry preview and /diagnose with new Instagram recovery evidence when qualified.
- **Why:** Embed Fixer lists several Instagram providers. Linky currently has one verified Instagram provider. The November 18 incident recorded 0 of 29 finalized Instagram attempts confirmed over two UTC days during the earlier provider failure and alternate-format incompatibility. That historical window demonstrates the failure mode. Evidence: docs/competitive-research-2026-12-07.md and docs/provider-checks.md.
- **Approach:** Qualify one independently maintained candidate against OGInstagram on the same public single-photo, Reel and mixed-carousel samples. Use the existing approved transport and delivery budget. Enable fallback only for media shapes where tests prove equivalent caption-free display, full required media and exact post identity. Qualification metric — Unit: public Instagram posts; Scope: controlled corpus per supported media shape (single photo, Reel, mixed carousel) plus an unavailable control; Baseline: OGInstagram (oginstagram.com / g.oginstagram.com) on the same posts; Minimum sample: at least 2 distinct public posts per supported media shape plus 1 unavailable control; Noise floor: 100% deterministic confirmation with exact post identity, matching media kind, caption-free display and zero partial-gallery or wrong-post regressions across repeated checks (excluding transient network setup errors); Abstain: record a defer result and keep existing Retry behavior if no independent candidate clears every shape or minimum sample.
- **Library / dependency notes:** Prefer existing preview confirmation and recovery code. A different hostname on the same implementation is an alias. Verify operator reachability, content attribution, provider data and terms before selecting it. Do not introduce credentialed scraping or archive retention.
- **Acceptance criteria:**
  - Record dated, per-shape primary and candidate results from the bot network and an authorized Discord desktop and mobile trial. Distinguish recognition, confirmed loading and actual playback. Report tried/confirmed counts for this corpus and mark untested shapes separately.
  - A qualified fallback provides attributable, caption-free media for the exact post, honours existing limits, and never authorizes source removal for a partial gallery, wrong post, late stale provider response or missing playback metadata on a known video.
  - If no eligible provider works, record the tested candidates and reason to defer and keep existing Retry behavior. A small controlled corpus makes no comparative uptime claim.
- **Test plan:** Use stale/wrong-post, mixed carousel order, provider refusal, time budget, no-alternate and permission/setting change fixtures. Use the existing corpus or a narrow authorized harness for device playback and whole-gallery evidence.
- **Out of scope:** Adding multiple candidates at once, changing caption policy, automatic preference changes from a single unavailable post, additional platform fallbacks.
- **Bump:** minor
- **Status:** open

### [FEAT-1796648645] Hide duplicate native previews in opt-in Reply mode
- [x] **Priority:** high
- **Area:** discord, delivery, settings
- **File(s):** src/services/SocialLinkService.ts, src/services/RepostRegistry.ts, src/commands/settings.ts, src/commands/diagnose.ts
- **Req:** none (new Reply-mode behavior)
- **Depends on:** none (competitive review)
- **UI:** Private Manage Server setting and effective /diagnose guidance.
- **Why:** Reply mode preserves the source but can leave the broken or redundant Discord preview visible. FixTweetBot, FixEmbed and unfurl offer source-preview suppression. This fixes clutter on Linky's existing providers and gives communities a stronger reason to choose Reply over deleting the source. Evidence: docs/competitive-research-2026-12-07.md.
- **Approach:** Add an off-by-default Reply option for a single supported link in an otherwise eligible human message. After the matching reply is confirmed and current source and settings are rechecked, ask Discord to suppress the native embed in place. Never delete the source. Explain whether the native preview remains hidden when the Linky reply is removed and document any client-supported restoration after verifying it.
- **Library / dependency notes:** Reuse delivery confirmation and Discord's existing suppression flag. Set only the supported flag with the required channel permission, preserving other source flags. Keep the ordinary Reply result if Discord refuses. Suppression retry or restoration needs explicit evidence of safe ownership before future support.
- **Acceptance criteria:**
  - A successful enabled reply suppresses one native preview while leaving the source content, attachments and ID intact. Existing Reply remains the default behavior.
  - No suppression occurs for unconfirmed replies, multi-link posts, existing user suppression, edit or permission races, manual fixes, retries, excluded members or disabled policy.
  - A missing permission or failed edit leaves the source and posted reply intact. Diagnose shows the effective setting and permission. Source updates caused by Linky do not generate loops or remove the confirmed reply.
- **Test plan:** Automatic-path fixtures for confirmation, rejection, source edits, flags, permission loss, duplicate message events and remove behavior. Test native suppression, reply persistence and what restoration Discord actually offers in an authorized test channel.
- **Out of scope:** Global rollout, source deletion, undoing user moderation or suppressing unrelated previews.
- **Bump:** minor
- **Assignee:** Victor Ivanov
- **Status:** shipped-pending-migration
- **Implementation:** Add off-by-default Reply native-preview suppression after confirmed single-link delivery and fresh source/policy/permission checks; persist Linky suppression ownership across edits/restarts, regenerate owned replies without re-suppression, preserve user suppression, explain saved Replace-mode settings and keep optional suppression outside the confirmed delivery outcome.
- **Docs:** README.md; CONTRIBUTING.md; docs/delivery-reliability.md; docs/DATA_CONTRACTS.md; src/commands/settings.ts; src/commands/setupPanel.ts; src/commands/diagnose.ts

### [FEAT-1796648646] Pilot public Threads post previews
- [ ] **Priority:** high
- **Area:** social, providers, setup
- **File(s):** src/services/LinkConfiguration.ts, src/services/LinkTokens.ts, src/services/SocialLinkService.ts, src/services/ArticlePreview.ts, src/commands/settings.ts, ops/preview-corpus.json
- **Req:** none (proposed capability from the December 2026 competitive review)
- **Depends on:** none (competitive review)
- **UI:** Independent Threads toggle with /fix, context action, automatic Reply/Replace and /diagnose support.
- **Why:** FixTweetBot, Embed Fixer, FixEmbed and unfurl all document Threads support. Linky has no Threads-specific post recognizer or delivery route. Generic article metadata may appear on some URLs without giving Threads post parity. Evidence: docs/competitive-research-2026-12-07.md.
- **Approach:** Start with signed-out public text and single-image post permalinks from threads.com and threads.net. Canonicalize the exact account/post route. Compare Meta's documented oEmbed response shape and use permissions against a vetted Threads provider before selecting the path. Use Linky's confirmation, original link, source retention and timeout policy. Keep the pilot disabled until the provider and client evidence are recorded.
- **Library / dependency notes:** Meta documents oEmbed HTML for web embedding. Treat it as input for evaluation and never render or execute its scripts in Discord. Any third-party route needs reviewed terms, data flow and maintained availability. Use bounded, cookie-free requests.
- **Acceptance criteria:**
  - A public text post and a public single-image post from both host forms generate one attributed preview with the original link in enabled contexts. Supported examples render on desktop and mobile Discord.
  - Profile, private, deleted, unsupported media-only and unknown share URLs remain available as the source. Malformed, unrelated or failed responses cannot authorize source removal.
  - Article-path precedence: once Threads recognition ships, `threads.com` and `threads.net` are excluded from `ArticlePreview` (`EXCLUDED`) regardless of whether the Threads toggle is on or off, so disabled, profile, private, deleted and unsupported Threads URLs never fall through to generic article cards or source removal; before Threads recognition ships (pilot not yet landed), existing article behavior is unchanged.
  - The separate setting and diagnose distinguish disabled, unsupported and unconfirmed. Existing platform controls, opt-outs and Reply/Replace invariants hold.
- **Test plan:** Recognition, URL canonicalization, provider identity, rejection, dedupe, permissions, setting and rollback fixtures. Record dated desktop and mobile evidence by sample and case, including a failure control.
- **Out of scope:** Threads replies, claims of video/carousel parity, profiles, private posts, automatic expansion of unknown shortened URLs.
- **Bump:** minor
- **Status:** open

### [FEAT-1796648647] Respect provider-marked sensitive media in X previews
- [x] **Priority:** high
- **Area:** social, media, safety
- **File(s):** src/services/TweetTranslation.ts, src/services/TweetPanel.ts, src/services/SocialLinkService.ts, src/commands/fix.ts, src/services/PreviewRecovery.ts
- **Req:** none (proposed capability from the December 2026 competitive review)
- **Depends on:** none (competitive review)
- **UI:** Quiet source-only result where Linky confirms a sensitive X post.
- **Why:** FixEmbed documents separate source-sensitive and spoiler settings. Embed Fixer checks X and Pixiv content flags. Linky already skips Discord-spoiler URLs and applies provider-specific rules to X replies, Truth Social and Bluesky. The X top-level lookup, panel and fallback need one consistent decision when sensitivity is positively known. Evidence: docs/competitive-research-2026-12-07.md.
- **Approach:** Carry an explicit X sensitivity result from metadata through automatic previews, manual fixes and recovery. A positive source label blocks Linky from showing the affected post's text, thumbnails or media even if another adapter could render it. Retain the source and use a non-unfurling original link if the requested manual action needs a result. Document providers and paths that do not expose labels.
- **Library / dependency notes:** Use a provider label only where supported by its actual contract. Distinguish known sensitive, known clear and unknown. Preserve existing behavior for unknown data while making the coverage boundary explicit. No content classifier.
- **Acceptance criteria:**
  - A positive source label blocks copied X captions and media on automatic, manual and Retry paths and prevents Replace from deleting the source.
  - A conflicting alternate or a later fallback cannot override a positive label for the same delivery. Clear and unknown fixtures follow their documented policies and unknown is never presented as verified safe.
  - Existing Discord spoiler handling and independent reply/Truth Social/Bluesky rules still pass.
- **Test plan:** Fixture positive/clear/missing/conflicting labels across all normal X entry points and verify no untrusted URL gets a new fetch or preview when blocked. Use synthetic labeled media in client checks.
- **Out of scope:** Universal moderation, sensitive-content detection without source labels, age-gate bypass or a permission to reveal sensitive media.
- **Bump:** minor
- **Assignee:** Victor Ivanov
- **Status:** shipped-pending-migration
- **Implementation:** Carry explicit FxTwitter sensitive/clear/unknown labels through automatic, manual, panel and recovery delivery snapshots; positive outer or quoted labels withhold output and preserve sources with quiet manual links. Complete the final manual link window after share deduplication, cap each delivery at four concurrent status lookups, preserve the plain-message diagnostic fast path, and discard intentionally withheld attempts.
- **Docs:** README.md, docs/provider-checks.md (including shared eight-flight saturation and unknown behavior), docs/delivery-reliability.md

### [FEAT-1796648648] Add per-server role exclusions for automatic previews
- [x] **Priority:** med
- **Area:** settings, server scope
- **File(s):** src/commands/settings.ts, src/commands/setupPanel.ts, src/commands/diagnose.ts, src/services/SocialLinkService.ts, src/services/RepostEligibility.ts, src/services/ServerSettings.ts, src/bot.ts
- **Req:** none (proposed capability from the December 2026 competitive review)
- **Depends on:** none (competitive review)
- **UI:** Private Manage Server role selector and effective diagnostic explanation.
- **Why:** FixTweetBot advertises member and role filters, and Embed Fixer exposes role exclusions. Linky admins can select channels and platforms, while individual members can opt out themselves. Admins cannot spare a role without turning automatic previews off for its channels. While docs/product-roadmap.md originally noted considering role exclusions if admins requested them, the December 7 competitive review elevates per-server role exclusions to Medium priority as a standard peer admin control alongside existing channel, platform and personal exclusions. Evidence: docs/competitive-research-2026-12-07.md.
- **Approach:** Add a bounded guild-owned deny list of role IDs for automatic processing. Evaluate it alongside server, channel, platform and personal preferences, including before cleanup in an in-flight attempt. Explicit /fix and other intentional manual actions retain their current behavior.
- **Library / dependency notes:** Reuse guild preferences and Discord role selectors. Store only the selected server role IDs. Read the author member only in configured scopes and prefer existing Gateway data. With exclusions enabled, leave the source when role membership cannot be verified.
- **Acceptance criteria:**
  - Manage Server users can add and remove valid guild roles. Invalid or cross-guild roles cannot be saved and deleted roles do not exclude others.
  - An excluded member's post stays untouched in governed channels and inherited threads, including a role change before delete. Unexcluded members and existing stored configurations retain their behavior.
  - An expired or unavailable membership check cannot lead to destructive replacement. /diagnose shows effective exclusion for the invoking user without listing another user's roles.
- **Test plan:** Unit fixtures for role/config precedence, restart, thread inheritance, stale or missing member state, permission loss and edit/delete races. Check manual behavior and default compatibility.
- **Out of scope:** Role allowlists, per-member admin lists, arbitrary keyword rules or bypassing moderator exclusions on automatic retries.
- **Bump:** minor
- **Assignee:** Victor Ivanov
- **Status:** shipped-pending-migration
- **Implementation:** Add bounded per-guild role exclusions through private setup, effective diagnostics, fresh Gateway membership checks and fail-safe REST rechecks before automatic publication, source deletion and Reply embed suppression; reject the guild everyone role; preserve owned suppressed Refresh/Retry role checks, manual fixes and legacy empty settings.
- **Docs:** README.md, CONTRIBUTING.md, docs/DATA_CONTRACTS.md, docs/delivery-reliability.md, docs/product-roadmap.md

### [FEAT-1796648649] Publish dated preview support observations
- [x] **Priority:** med
- **Area:** providers, support, ops
- **File(s):** ops/preview-support-report.mjs, ops/preview-observations.json, ops/preview-corpus.json, tests/preview-support-report.test.mjs, package.json, docs/provider-checks.md, README.md
- **Req:** none (proposed capability from the December 2026 competitive review)
- **Depends on:** FEAT-1790270880
- **UI:** Public, read-only support table linked from the README.
- **Why:** FixEmbed provides /status. Linky already has /diagnose, Detail traces, controlled provider checks and a private operator report. The missing surface is public, dated evidence of which advertised post shapes were recently seen working. Evidence: docs/competitive-research-2026-12-07.md.
- **Approach:** Publish a static operator-reviewed dated snapshot of controlled corpus shapes with separate recognition, metadata, Discord and desktop/iOS/Android playback observations. Reuse SocialProviders, rewriteSocialLinks, parseArticleUrl, bypassLinky and hasMobileShareLinks for deterministic offline recognition; do not resolve shares or fetch metadata in that stage. Minimum sample: one controlled complete sample per provider/shape/stage/client. Review window: 14 days from the observation date, inclusive; missing, incomplete, zero-sample, uncontrolled and older observations display Unknown with the last date. Closed-vocabulary input and rendering validators exclude raw identifiers, URLs, delivery records, tokens and quotas. No cross-stage, provider-wide availability or uptime inference.
- **Library / dependency notes:** Reuse corpus work in FEAT-1790270880. No new public telemetry or automated publishing. Use only public or synthetic sample labels and define a review window in the runbook.
- **Acceptance criteria:**
  - Each row includes date, stage, provider, supported shape, observations attempted/observed and client when relevant. Exclude server identifiers, customer URLs, raw delivery records and quotas from public output.
  - Missing or expired observations say Unknown with the last date when available. Partial runs identify missing clients or stages without an overall green badge.
  - A metadata success, single failure or unauthenticated probe cannot claim playback, percentage uptime or a provider-wide outage.
- **Test plan:** Fixture fresh, stale, zero, partial and failed input; check public output for private identifiers and misleading stage labels. Review one dated snapshot against the raw controlled results.
- **Out of scope:** Public real-time status dashboard, synthetic production SLA, per-customer analytics or exposing the operator log.
- **Bump:** minor
- **Assignee:** Victor Ivanov
- **Status:** shipped-pending-migration
- **Implementation:** Add deterministic four-stage public support snapshot with real offline recognition, closed-vocabulary privacy validation, per-client coverage, dated controlled aggregates and 14-day abstention; publish reviewed initial snapshot with exact historical dates and current scoped metadata observations. Add offline fixtures and mutation proof.
- **Docs:** README.md, docs/provider-checks.md

### [FEAT-1796648650] Pilot order-preserving public Pixiv artwork previews
- [ ] **Priority:** med
- **Area:** social, providers, media
- **File(s):** src/services/LinkConfiguration.ts, src/services/LinkTokens.ts, src/services/SocialLinkService.ts, src/services/ArticlePreview.ts, src/commands/diagnose.ts
- **Req:** none (proposed capability from the December 2026 competitive review)
- **Depends on:** none (competitive review)
- **UI:** Independent Pixiv setting, /fix and supported /diagnose results.
- **Why:** Pixiv is documented by FixTweetBot, Embed Fixer, FixEmbed and unfurl. Phixiv offers indexed artwork pages, showing why a single thumbnail is not equivalent for art communities. Linky has no dedicated Pixiv route. Evidence: docs/competitive-research-2026-12-07.md.
- **Approach:** Pilot public, positively eligible static artworks with the artist name, original link and ordered images up to Discord's gallery limit. Use an approved signed-out provider if it supplies reliable artwork identity and rating. Show an explicit partial gallery count if excess images remain, and retain the source for partial or failed delivery.
- **Library / dependency notes:** Use a reviewed metadata contract and media allowlist. Require public eligibility and a verified non-restricted rating. Unknown, restricted, deleted and consent-limited results remain source-only. No cookies or account scraping.
- **Acceptance criteria:**
  - Public single and multi-image fixtures render with artist credit in source order. Canonical and language-prefixed artwork paths match the exact post.
  - Deleted, unverified-rating, restricted and over-limit results never remove the source. A count, if shown, is images shown/available for this artwork and is omitted when unavailable.
  - Article-path precedence: once Pixiv recognition ships, `pixiv.net` is excluded from `ArticlePreview` (`EXCLUDED`) regardless of whether the Pixiv toggle is on or off, so disabled, profile, deleted, restricted, unverified-rating and unsupported Pixiv URLs never fall through to generic article cards or source removal.
  - Private, unsupported, partial and failed cases have a clear diagnostic and produce no unapproved media requests.
- **Test plan:** Fixtures for artwork ID, language prefixes, ordered galleries, media origin, rating, unavailable posts and limits. Record authorized desktop/mobile image rendering for a public single and multi-image artwork.
- **Out of scope:** Ugoira and animation, profiles, collections, novels, sensitive media, exhaustive provider coverage.
- **Bump:** minor
- **Status:** open

### [FEAT-1796648651] Pilot a private media-only action for existing providers
- [x] **Priority:** med
- **Area:** manual, media, privacy
- **File(s):** src/commands/fix.ts, src/commands/fixMedia.ts, src/services/PrivateMedia.ts, src/services/BlueskyPost.ts, src/services/VideoAttachment.ts, src/services/AttachmentLimits.ts
- **Req:** none (proposed capability from the December 2026 competitive review)
- **Depends on:** none (competitive review)
- **UI:** Add an explicit private media action to the existing manual flow.
- **Why:** Embed Fixer offers right-click extraction, QuickVids offers a private result and grabby supports on-demand media uploads. Linky's author-and-media cards and /fix (which replies privately when a guild requester lacks send permission and publicly otherwise) already cover previewing. A single deliberate action to get just the media as private files regardless of channel send permission is the gap. Evidence: docs/competitive-research-2026-12-07.md.
- **Approach:** Pilot a private manual action for one recognized static-image Instagram or Bluesky post using the current structured providers and approved media origins. Return eligible images in source order with a separately labelled original link. Keep the request private in every install context and handle case-specific failures without a public follow-up.
- **Library / dependency notes:** Reuse attachment limits, allowlists and bounded preparation. Evaluate the provider's redistribution permissions before enabling. Use no new downloader, credentials, public cache or new hosted media retention.
- **Acceptance criteria:**
  - Private authorized action returns only bounded image files plus an original-post link, preserves order and leaves the source intact.
  - Missing confirmation, sensitive content, unknown domains, oversized files and download timeouts give private outcomes. No automatic post or public upload occurs.
  - Users can predict which platforms and media types are supported before using the action. Existing /fix retains its presentation and ownership.
- **Test plan:** Automatic path exclusion, private guild/DM/user-install response fixtures, allowed media origins, oversize/cancel, not available and no public fallback. Verify file access and Discord-client behavior with a permitted test image.
- **Out of scope:** Arbitrary URLs, cookies, animated/video extraction, changing existing cards, bulk downloading, persistent backups.
- **Bump:** minor
- **Assignee:** Victor Ivanov
- **Status:** shipped-pending-migration
- **Implementation:** Add explicit ephemeral-only /fix media_only static-image files for public Bluesky image posts, with pinned allowlisted transport, strict static-image decoding, ordered all-or-nothing attachment budgets, cancellation, provider redistribution evaluation, and no public fallback or source changes. Instagram excluded after 2026-12-07 Hostinger probe confirmed OGInstagram /offload/ 302-redirects to scontent.cdninstagram.com.
- **Docs:** README.md, docs/delivery-reliability.md, docs/instagram-media.md, docs/self-hosting.md

### [FEAT-1796648652] Pilot one non-English X translation target
- [ ] **Priority:** med
- **Area:** social, localization, settings
- **File(s):** src/services/TweetTranslation.ts, src/commands/settings.ts, src/commands/diagnose.ts, docs/product-roadmap.md
- **Req:** none (proposed capability from the December 2026 competitive review)
- **Depends on:** none (competitive review)
- **UI:** Private opt-in target setting for one locale in pilot guilds.
- **Why:** FxEmbed documents language-code translations, and Embed Fixer exposes a target-language choice. Linky currently translates non-English X posts into English when enabled. This turns the already planned roadmap item into a testable ticket. Evidence: docs/competitive-research-2026-12-07.md.
- **Approach:** Use voluntary pilot feedback to choose a single target supported by the existing translation provider. Preserve the boolean English/off behavior on existing installs and keep all pilot changes opt-in. Ensure the target is part of cache identity. Explain unavailable translation without hiding the original preview.
- **Library / dependency notes:** Use existing translation transport and limits. Document supported source/target combinations and verified provider behavior before the pilot. No new translation vendor.
- **Acceptance criteria:**
  - Requests for different targets never reuse the wrong cached result and English remains the default for existing English-enabled guilds.
  - Same-locale, quota exhaustion, provider refusal, unsupported script and missing content cases retain the original card. The UI describes the supported target, not a global localization option.
  - The pilot records requesting communities, language chosen, dated translation samples, and unsupported or unclear results without saving customer content.
- **Test plan:** Deterministic fixtures for locale alias normalization, caching, timeouts, provider failures and attribution. Review public test text and scripts with a fluent pilot participant.
- **Out of scope:** Full UI localization, automatic locale inference, OCR, audio or comment translation.
- **Bump:** minor
- **Status:** open

### [FEAT-1796648653] Pilot public Mastodon status previews on known instances
- [x] **Priority:** med
- **Area:** social, federation, providers
- **File(s):** src/services/Mastodon.ts, src/services/ArticlePreview.ts, src/commands/diagnose.ts
- **Req:** none (proposed capability from the December 2026 competitive review)
- **Depends on:** none (competitive review)
- **UI:** Treat supported instance URLs as Mastodon posts and expose eligibility in /diagnose.
- **Why:** FixTweetBot and unfurl advertise Mastodon. A public Discord-bot user report specifically asks for Mastodon instance re-uploads. Linky has a Truth Social-specific status adapter and generic metadata previews, but no general Mastodon status route. Evidence: docs/competitive-research-2026-12-07.md.
- **Approach:** Start on one or two named public Mastodon instances. Fetch the instance's documented status endpoint without user tokens, validate status ID and canonical URL and use Linky's authored-block pipeline for public text and eligible image posts. Refuse to transclude content warnings or sensitive media. Keep the list operator-managed and explicit in help.
- **Library / dependency notes:** Reuse bounded public HTTPS and sanitation from authored previews; verify origin independently of user input. Mastodon Status fields describe visibility, sensitivity and content warnings. CDN decisions stay instance-scoped.
- **Acceptance criteria:**
  - Two public examples of the chosen shapes show author handle, attribution, approved media and original permalink on supported instances. Public-only visibility policy is tested.
  - Unlisted, private, direct, sensitive, deleted and content-warning statuses stay source-only, with no text or media copied into Discord. Instance-block, redirect and ID-mismatch cases keep the source.
  - Article-path precedence: named supported Mastodon instance hosts are routed exclusively through the Mastodon status adapter inside the authored-card pipeline (governed by `articles`) and never fall back to generic Open Graph article cards when a status is unlisted, private, direct, sensitive, content-warning, deleted, unverified or non-status. Unknown instance hosts do not become Mastodon API targets and keep generic article behavior; Truth Social routing remains independently covered.
- **Test plan:** Injected status and media fixtures for each visibility state, exact origin identity, redirects and labels. Record signed-out first-party sample reachability and client confirmation.
- **Out of scope:** Federation discovery, arbitrary instances on the hosted bot, private posts, forwarding boosts, threading, audio and video.
- **Bump:** minor
- **Assignee:** Victor Ivanov
- **Status:** shipped-pending-migration
- **Implementation:** Add fixed-instance public Mastodon status cards for mastodon.social and hachyderm.io through Articles, with strict local identity, public/non-sensitive/no-CW eligibility, owned static media, exclusive routing, diagnostics, offline delivery and mutation coverage.
- **Docs:** README.md, docs/article-previews.md, docs/provider-checks.md

### [FEAT-1796648654] Evaluate a bounded self-hosted rewrite registry
- [ ] **Priority:** low
- **Area:** self-hosting, providers, configuration
- **File(s):** docs/self-hosting.md, src/services/LinkConfiguration.ts, src/services/LinkTokens.ts
- **Req:** none (proposed capability from the December 2026 competitive review)
- **Depends on:** none (competitive review)
- **UI:** Feasibility design for operator-only config and local validation.
- **Why:** The public unfurl core and grabby expose rewrite configuration for self-hosters, and FixTweetBot lists custom sites. Linky operators can choose compiled-in platforms. The product roadmap already defers arbitrary fixer endpoints, so this ticket tests a narrow alternative without committing to a rollout. Evidence: docs/competitive-research-2026-12-07.md.
- **Approach:** Design a fixed source-host to approved destination-host mapping for exact HTTPS post patterns. Assess whether two documented rewrite pairs can reuse Linky's URL safety, output identity and source retention. Produce a go/defer outcome with tradeoffs from fixtures or a local test harness.
- **Library / dependency notes:** Potential file-based operator config only. Treat configured values as untrusted, keep provider endpoints explicit and avoid new proxy fetching or arbitrary network destinations. Default to the existing built-in rules.
- **Acceptance criteria:**
  - Deliver a short design and reproducible fixtures covering valid mappings, conflicting built-ins, malformed hosts, unsupported paths, private/credentialled destinations, and query/data exposure.
  - Demonstrate that a new mapping has no authority to delete a source. The hosted service, its config and defaults stay outside the proposed scope.
  - Document a go or defer decision, its evidence and remaining unknowns. A defer outcome closes this spike without a production feature.
- **Test plan:** Run mapping and rejection cases offline with synthetic URLs. Review redirect, interface and provenance assumptions before any opt-in client experiment.
- **Out of scope:** Hosted custom domains, regex/script execution, generic fetching, changing trust policy, unlimited configuration or opening a public proxy.
- **Bump:** minor
- **Status:** open

### [FEAT-1796648655] Evaluate Reply-only previews for explicitly approved bot feeds
- [ ] **Priority:** low
- **Area:** discord, delivery, integrations
- **File(s):** src/services/RepostEligibility.ts, src/services/SocialLinkService.ts, src/commands/diagnose.ts, docs/self-hosting.md
- **Req:** none (proposed capability from the December 2026 competitive review)
- **Depends on:** none (competitive review)
- **UI:** Feasibility design for a server-admin-approved, channel-scoped feed.
- **Why:** FixTweetBot documents bot/webhook support as premium and Embed Fixer documents bot visibility. Linky intentionally rejects these authors. Private-server announcement feeds can benefit, but adoption and abuse impact are unproven for Linky. Evidence: docs/competitive-research-2026-12-07.md.
- **Approach:** Evaluate reply-only handling for a specific approved external bot app or webhook identity in one configured channel. Preserve per-platform and operator rules and provenance. Use a local harness for duplicated events, loops, text that impersonates a known publisher and source deletion.
- **Library / dependency notes:** Use exact Discord sender IDs and existing event guards. Deny Linky-owned, unconfigured and unverified message identities. Do not grant Manage Webhooks or send as another user.
- **Acceptance criteria:**
  - Deliver a go/defer assessment including evidence of a real use case, moderation costs and a safe ownership model. A local fixture confirms that only the exact approved feed in its channel can generate a reply.
  - Linky's own posts, unapproved feeds, anonymous or mismatched webhooks, repetitions and mirrored replies cannot create loops or gain deletion authority.
  - A reply identifies the actual feed and follows edit/delete cleanup. No source message is ever suppressed, edited or replaced.
- **Test plan:** Fixture approved/unapproved identities, duplicate and mirrored events, late disable, lost permission, source edits/deletion, malformed content and maintenance load.
- **Out of scope:** Production launch, responding to all bots or webhooks, assigning human ownership to feed posts, cross-channel copying or webhook impersonation.
- **Bump:** minor
- **Status:** open
