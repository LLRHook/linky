# Linky — End-to-End Verification & Validation Protocol

Last verified: 2026-12-26 — SHA d6bb7c5 — see `CHANGELOG.md / Verified`

This document is the canonical checklist for taking Linky from "compiles" to
"ship-ready". Run it before any release, after any large refactor, and any
time you suspect a regression. It is **executable from a cold start** — every
command is written verbatim, every expected output is named, and every
"manual" step has unambiguous accept / reject criteria.

Linky is a single Node.js/TypeScript Discord bot (`src/`, discord.js 14) built
into one production container and deployed to a Hostinger host by
`.github/workflows/deploy.yml` after CI passes on `main`. Optional tiers: an
Erome media server inside the same process (`EROME_MEDIA_ENABLED`), Vercel
regional media workers (`api/*.ts`, type-checked only here) and two operator
report scripts under `ops/`. There is no database; state lives in JSON files
under the `linky-data` volume.

See also: [`bugs.md`](./bugs.md), [`features.md`](./features.md),
[`CHANGELOG.md`](./CHANGELOG.md), [`README.md`](./README.md).

## How to use this file

1. Run in this order: 0.1–0.7, the 0.8 inventory, backup and teardown, 0.10 memory,
   Stage 1, Stage 2 rows without the stack, the 0.8 fresh build and 0.9 restore, Stage 2
   rows with the stack, Stages 3–5. Stages 0, 1, 3, 4 and 5 run locally. A Stage 2 row may
   instead be carried from the prior release run (nothing it tests changed) or green in CI
   at this exact SHA (`local-gate`); no step triggers or waits on CI.
2. A stage that cannot run here is BLOCKED with the exact reason. Two paths end GREEN ON
   APPROVAL instead: the Discord walkthrough (Stage 3) and Stage 2 rows deferred for host
   memory. A short dev machine never fails a run.
3. Every failed step files a `BUG-NNN` entry in `bugs.md`.
4. Every gap that is a missing feature, not a defect, files a `FEAT-NNN` in `features.md`.
5. Record results in `.vv/last-run.md` (§ 6.3); only an entirely green run permits migration and a Verified entry.
6. `(CI: <step>)` names the CI step or job a gate copies verbatim; `(local-only)` marks a gate
   CI does not run.

Time estimate: 15–25 minutes automated (Stages 0–2 and the container checks),
plus 20–40 minutes for the manual Discord walkthrough in Stage 3 when a test
server is available.

## Roles & abbreviations

- **Host** — the developer machine running this protocol (Windows 11 with Git Bash, or Linux).
- **Bot host** — the Hostinger server running the `linky` container; only the operator can reach it over SSH.
- **Test server** — an authorised Discord server where a self-hosted or staging bot token is enabled with `/setup`.
- **CI** — `.github/workflows/ci.yml` (independent jobs `Secret scan`, `Dependency audit`, `Build (Node 22|24|26)` and `Production container`, aggregated by `CI gate`, the required check on `main`).
- **Deploy** — `.github/workflows/deploy.yml`, triggered by a green CI run on a `main` push.

---

## Stage 0 — Pre-flight

- [ ] 0.1 Record the commit under test: `git rev-parse --short HEAD`. Every result and the final Verified entry bind to it.
- [ ] 0.2 Clean tree on `main`: `git status --short` prints nothing except untracked scratch files.
- [ ] 0.3 Toolchain: `node --version` is 22, 24 or 26 (CI matrix; `.nvmrc` pins 26); the other matrix versions are CI's `Build (Node 22|24|26)` jobs; `npm --version` prints a version; `docker version --format '{{.Server.Version}}'` prints a version (needed for Stage 2.5).
- [ ] 0.4 Dependencies: `npm ci` exits 0.
- [ ] 0.5 No `.env` is required for Stages 1–2; `git check-ignore -q .env && echo ignored` prints `ignored`.
- [ ] 0.6 Production profile: Stage 2.5 runs the built image (`NODE_ENV=production`, non-root `node` user, read-only root, all capabilities dropped), not `npm run dev`.
- [ ] 0.7 Determinism posture: unit tests use fake timers and injected fetch/clock; no test opens the network or logs in to Discord (`CONTRIBUTING.md`).

- [ ] 0.8 Fresh stack: inventory Linky containers and data only; back up any existing state to `.vv/backups/`; obtain confirmation before deleting existing volumes. Build this SHA using the production Dockerfile, start a new isolated stack with a distinct test-bot token, and record image ID plus compiled-file hashes. Never run two instances with the same token.
- [ ] 0.9 Restore the Verification data rows through the documented Discord/API flows, then run each probe. Missing access or a failed restore blocks the run.
- [ ] 0.10 Memory (after the 0.8 teardown, before Stage 1): `local-gate`'s `scripts/mem_check.py --project linky` → record the `memory:` line; `raise-limit` → tell the user the setting.

### Verification data

| ID | Data | Needed by | Restore | Dependencies | Probe |
|----|------|-----------|---------|--------------|-------|
| D1 | Authorised test server/channel and test-bot permissions | Stage 3 administration and posting | Invite the staging bot using the README permissions; `/setup` enables the server and selects the test channel | Distinct staging token; authorised Discord administrator | Private `/settings` reports enabled scope; restart preserves it |
| D2 | Public social/article corpus and owned temporary messages | Stage 3 preview, playback, failure and suppression flows | Post `ops/preview-corpus.json` source URLs and the reported public share through the Discord client; tag fixtures in the run log and remove only owned temporary fixtures | D1; reachable providers | Exact preview identities, retained/deleted sources and playback recorded separately |
| D3 | Prior production JSON state snapshot | Stage 4.7 compatibility | Copy the operator's backed-up prior data directory into an isolated volume; do not alter historical JSON fields | Operator access to prior data; private backup under `.vv/` | Current image loads the copied state without errors or lost settings |

> **Protocol vs CI.** CI is the continuous gate on every push. This protocol is
> the deeper release-readiness gate at a chosen SHA: it accepts CI's result at that
> exact SHA for the layers CI runs (or runs CI's exact commands locally), proves that newly shipped tickets have a test that demonstrates them,
> walks the user-facing flows, and re-ticks the hard constraints before `/release`.

**Command fidelity.** Stages 1–2 run the **exact** invocations from
`.github/workflows/ci.yml`, flags included. Do not substitute a paraphrase.

## Stage 1 — Static / spec compliance review

- [ ] 1.0 Tracker integrity: `python .cycle/trackers.py lint` reports 0 errors. A `UNION`, `NODRIVER` or `ADOPT` warning means the clone or trackers need `/cycle-init upgrade` (local-only).
- [ ] 1.1 Strict production build: `npm run build` exits 0 (CI: build). `tsconfig.json` has `strict`, `noUnusedLocals`, `noUnusedParameters`, `noImplicitReturns`, `noFallthroughCasesInSwitch`.
- [ ] 1.2 Regional worker type-check: `npm run check:workers` exits 0 (CI: Check regional video workers).
- [ ] 1.3 Dependency audit: `npm audit --audit-level=low` prints `found 0 vulnerabilities` (CI: Dependency audit).
- [ ] 1.4 Secrets: CI job "Secret scan" runs Gitleaks 8.30.1 over all history with a pinned checksum. Locally, confirm no new `.env`, token or key file is tracked: `git ls-files | grep -iE '\.env$|token|secret|\.pem$' | grep -vE '^(src|tests)/.*\.(ts|mjs)$'` prints nothing (BUG-1790322966) (local-only).
- [ ] 1.5 Provider abstraction intact: run the following in Git Bash or a Linux shell. It prints only candidate new hard-coded provider hosts; no output (grep exit 1) is expected. Review catalogue-module changes separately: excluding a module is not a host allowlist. Catalogue modules include the LinkedIn, Truth Social, Mastodon and Pixiv post adapters, Leetify matches and key checks (fixed public API host), QB Dimes results (fixed qbdimes.io host), Reddit post titles (fixed reddit.com oEmbed) and X replies (fixed FxTwitter conversation API). The `Instagram`, `Erome`, `YouTube`, `Regional`, `Bluesky`, `LinkedIn` and `TruthSocial` patterns exclude every file whose name starts with those words, so a new file with one of those prefixes is a catalogue module and needs the same separate review. Accepted non-catalogue lines are the setup corpus, Discord documentation comment, FxTwitter gallery rewrites in `TweetPresentation.ts`, and the product User-Agent header in `PrivateMedia.ts`. Literal exceptions match complete source lines after removing line numbers and normalizing CRLF; changes to an accepted line are reported for review (local-only).
  ```bash
  git grep -nE 'https://' -- src/services | tr -d '\r' | grep -vE '^src/services/(SocialProviders|ArticlePreview|TweetTranslation|YouTube[^/]*|PromptService|Erome[^/]*|Regional[^/]*|MobileShareLinks|Instagram[^/]*|Bluesky[^/]*|LinkedIn[^/]*|TruthSocial[^/]*|Mastodon|Pixiv|QbDimes|Leetify[^/]*|RedditPost|XReplies)\.ts:' | sed -E 's/^([^:]+):[0-9]+:/\1:/' | grep -vFx -e 'src/services/PreviewRecovery.ts: * only once Discord has fetched it. https://docs.discord.com/developers/link-previews/component-embeds' -e 'src/services/TweetPresentation.ts:        galleries.add(quote.url.replace(/^https:\/\/(?:x|twitter)\.com\//, '"'"'https://g.fixupx.com/'"'"'));' -e 'src/services/TweetPresentation.ts:    return translation.hasMedia || carried ? rewritten.replace('"'"'https://fixupx.com/'"'"', '"'"'https://g.fixupx.com/'"'"') : `<${rewritten}>`;' -e 'src/services/SetupPreviewTest.ts:// https://sealevel.nasa.gov/resources/71/video-nasas-earth-minute-scale-in-the-sky/' -e 'src/services/SetupPreviewTest.ts:  { platform: '"'"'x'"'"', name: '"'"'X text post'"'"', source: '"'"'https://x.com/jack/status/20'"'"' },' -e 'src/services/SetupPreviewTest.ts:  { platform: '"'"'youtube'"'"', name: '"'"'NASA/JPL Earth Minute video'"'"', source: '"'"'https://www.youtube.com/watch?v=ecBgUrGlKps'"'"' },' -e 'src/services/PrivateMedia.ts:            '"'"'Accept-Encoding'"'"': '"'"'identity'"'"', '"'"'User-Agent'"'"': '"'"'LinkyBot/1.0 (+https://linkybot.dev)'"'"' },'
  ```
- [ ] 1.6 Bounded network I/O: every outbound fetch has a timeout, redirect policy and byte cap (`BoundedJson.ts`, `ArticlePreview.ts`, `MobileShareLinks.ts`, `RegionalHttp.ts`). New fetch sites must reuse those helpers (local-only).
- [ ] 1.7 Performance anti-pattern scan of the message hot path (`src/bot.ts` message handler → `SocialLinkService`): no per-message disk read in the loop, no unbounded regex on message bodies, no await per link before detection completes. Record any finding as a `BUG` (area `perf`) (local-only).
- [ ] 1.8 No lint or formatter is wired in this repo (no ESLint/Prettier config); do not invent one here.

A failure in 1.0–1.3 is a hard block.

## Stage 2 — Automated builds & tests

Run `local-gate` as the run kind says (`/protocol-v-and-v` §3.0a). Each suite runs once;
counts come from that run. Baseline (2026-12-26, SHA d6bb7c5, Node 24.15.0 on the host;
rows overwritten by each run with fresh counts):

| Layer | Tier | Runner | Count | Command | CI job | Needs stack | Mem (low-mem) |
|-------|------|--------|-------|---------|--------|-------------|---------------|
| TypeScript unit/integration | bot | tsx test runner | 1,912 | `npm test` | Test link fixing and bot startup | no | — |
| Node ESM ops/runtime | ops | node --test | 113 (104 passed; 9 skipped off Linux) | `npm test` | Test link fixing and bot startup | no | — |
| Deployment safeguards | deploy | bash | 27 checks | `bash tests/deploy.test.sh` | Test deployment safeguards | no | — |
| Container: modules and settings storage | container | docker run | 1 | `docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges --volume /app/data linky:ci node -e` | Production container | no | — |
| Container: delivery archive runtime | container | node --test in the image | 1 | `linky:ci node --test /tmp/delivery-archive-runtime.test.mjs` | Production container | no | — |
| Container: FFmpeg video runtime | container | node --test in the image | 8 | `linky:ci node --test /tmp/video-runtime.test.mjs` | Production container | no | — |
| Container: fixable vulnerabilities | container | Trivy 0.74.0 | — | `$RUNNER_TEMP/trivy image --scanners vuln --timeout 5m --no-progress --ignore-unfixed --exit-code 1 linky:ci` | Production container | no | — |

The exploratory benchmark (`benchmarks/erome-scheduling.mjs`) is Stage 4.8, not a Stage 2 row.

Node's test runner has no list-only mode; the count is the `ℹ tests` line each
runner prints. A changed count means tests appeared or vanished — investigate before ticking.

- [ ] 2.1 Test suite (CI step "Test link fixing and bot startup"): `npm test` exits 0. Both runners print `ℹ fail 0`; compare their `ℹ tests` counts with the Stage 2 baseline table above. The node run has 9 container-only skips on a non-Linux host.
- [ ] 2.2 Deployment safeguards (CI step "Test deployment safeguards"): `bash tests/deploy.test.sh` exits 0 and every line starts with `PASS:`.
- [ ] Recognised provider-error regression: run `npx tsx --test tests/preview-watcher.test.ts tests/preview-recovery.test.ts tests/delivery-recovery.test.ts tests/manual-fix.test.ts`. Captured sanitised cards from the attempted provider end waits early without confirmation, stale prior-provider/canonical cards and partial or unknown evidence abstain, and automatic/manual failures retain the source. Fake timers measure the early-exit path; they do not establish live Discord latency.
- [ ] 2.3 **2a — Per-ticket acceptance.** For every ticket at `shipped-pending-migration` / `fixed-pending-migration` (and every PR merged since the last Verified SHA), name the test that proves it and confirm it passed in this run's Stage 2 (executed, `ci-green` or carried); start from the PR's Acceptance evidence section, and do not tick from its claims alone. A ticket with no proving test is a hard block: file a `FEAT`/`BUG` (area `tests`). Record the mapping in `.vv/last-run.md` (§ 6.4).
- [ ] 2.5 Production container rows (CI job "Production container"): `ci-green` when that job passed at this exact SHA. Otherwise run from the repo root with Docker available:
  ```bash
  LINKY_SOURCE_REVISION=$(git rev-parse HEAD)
  docker build --build-arg LINKY_SOURCE_REVISION="$LINKY_SOURCE_REVISION" --tag linky:ci .
  actual=$(docker image inspect linky:ci --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}')
  test "$actual" = "$LINKY_SOURCE_REVISION"
  docker build --tag linky:ci-unlabelled .
  actual=$(docker image inspect linky:ci-unlabelled --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}')
  test -z "$actual"
  docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges linky:ci-unlabelled node -e 'require("./dist/services/SocialLinkService")'
  ```
  ```bash
  docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges --volume /app/data linky:ci node -e 'const assert = require("node:assert/strict"); const fs = require("node:fs"); assert.notEqual(process.getuid(), 0); require("./dist/services/SocialLinkService"); const file = "/app/data/ci-check"; fs.writeFileSync(file, "writable"); assert.equal(fs.readFileSync(file, "utf8"), "writable"); fs.unlinkSync(file);'
  ```
  ```bash
  docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges --volume /app/data --env LINKY_ARCHIVE_RUNTIME_TEST=true --mount type=bind,src="$PWD/tests/delivery-archive-runtime.test.mjs",dst=/tmp/delivery-archive-runtime.test.mjs,readonly linky:ci node --test /tmp/delivery-archive-runtime.test.mjs
  ```
  ```bash
  docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges --tmpfs /tmp:rw,noexec,nosuid,nodev,size=256m,mode=1777 --env LINKY_VIDEO_RUNTIME_TEST=true --mount type=bind,src="$PWD/tests/video-runtime.test.mjs",dst=/tmp/video-runtime.test.mjs,readonly linky:ci node --test /tmp/video-runtime.test.mjs
  ```
  Expected: both builds and label assertions exit 0; the image without a revision loads its production module; the module check exits 0; the archive run prints `ℹ tests 1` / `ℹ fail 0`; the video run prints `ℹ tests 8` / `ℹ fail 0`. On Git Bash set `MSYS_NO_PATHCONV=1` and use `$(pwd -W)` for `src=`. When run locally, also run the pinned Trivy recipe in Appendix F; both scans must exit 0.

A failure in any Stage 2 step is a hard block.

## Stage 3 — Functional E2E walkthrough

- [ ] Pixiv pilot (FEAT-1796648650): in an authorized test channel, enable Pixiv independently of Articles through `/setup` and `/settings`. Check a public single-image artwork and language-prefixed `https://www.pixiv.net/en/artworks/124748386` (three ordered images), author/title/caption/original controls and image display on desktop, iOS and Android. Check an eligible >4-page artwork shows `Showing 4/N images`; complete galleries omit the count. Replace and Reply both retain source content, attachments and native embeds; manual `/fix` and Apps retain it too. Disabled, profile, novel, legacy, deleted `142030918`, ugoira, restricted/unverified and failed/over-budget galleries never fall through to Articles or remove a source, including messages mixed with another supported platform. `/diagnose` distinguishes settings, unsupported and recent eligibility/partial/failure observations without new provider or media requests. These client checks are pending; offline fixtures and supplied VPS probes do not establish rendering.

Runs against the freshly created Stage 0 production stack built from the SHA
with a distinct staging token. One instance per token is required. A hosted-bot
walkthrough is supplementary unless that stack has been reset and restored.
Offline tests cannot prove live rendering (`CONTRIBUTING.md`); tick only from
observation in a Discord client.

- [ ] 3.1 Startup: container logs show `Logged in as ` and `Serving ` within 60 s; `docker inspect --format '{{.RestartCount}}' linky` is `0`.
- [ ] 3.2 `/setup` in a test channel: private panel; **Enable server** persists across `docker compose restart linky`.
- [ ] 3.3 `/settings` without options shows the effective configuration; `/settings mode:reply` then `/settings mode:replace` round-trips.
- [ ] 3.4 X text post (`https://x.com/jack/status/20`): preview appears in under 4 s; Replace mode removes the source and credits the sharer; **Original post**, 🔗 (a private message with only the link) and owner-only **Remove** work. X post `https://x.com/ArcoCunnivoro/status/2124451245704261749` (an English post quoting a video) appears as one block with the author, text, quoted text and gallery, and no `fixupx.com` card beside it; if the block media is not confirmed within 10 s, the usual card replaces it.
- [ ] 3.5 TikTok share link (`https://www.tiktok.com/t/ZTU7oFukc/`): share resolves to the exact video ID `7686471409861659936`. This fixture is unavailable from every fixer as of November 26, 2026; keep the original with the Retry preview notice. Prove a confirmed preview separately with `https://www.tiktok.com/@nba/video/7111722063571782958` (no "Discord preview metadata was not confirmed" notice), including a delayed matching Gateway update within the eight-second window. Verify actual playback separately in the client; keep the source when an unrelated preview is returned. Any video every fixer reports unavailable must keep the original with a **Retry preview** notice.
- [ ] 3.6 Instagram Reel `DdFKS1ABmK4`: preview within 8 s; note separately whether the video plays in the client (metadata is not playback).
- [ ] 3.7 Bluesky, Reddit `/comments/` video, Twitch clip and Facebook `/share/r/` Reel from `ops/preview-corpus.json`: each previews once. The Bluesky image post (`https://bsky.app/profile/bsky.app/post/3mv3shqdfuc2e`) appears as one block with the author, text and image, and no `bskx.app` card beside it; if its image is not confirmed within 10 s, the `bskx.app` card replaces it.
- [ ] 3.8 Public article (Open Graph `article` page): card shows publisher label, headline, excerpt; a Tenor GIF link keeps Discord's native player (PR #58); `/settings articles:false` disables it.
- [ ] 3.9 Manual path: `/fix link:` and **Apps → Fix with Linky** keep the source message.
- [ ] 3.10 Failure path: an unavailable post keeps the original and shows **Retry preview** owned by the sharer.
- [ ] 3.11 Suppression: `!nolinky`, `<angle-bracket>` links and links inside code stay untouched; `/autofix enabled:false` stops automatic fixing for that member.
- [ ] 3.12 `/diagnose link:` reports permissions, settings and recent provider observations.
- [ ] 3.13 Provider metadata control: `npm run check:providers` after `npm run build` exits 0 and every corpus entry prints `ok`. Network-dependent; a provider outage is logged, not a block, unless it reproduces from the bot host. A failure that public DNS or a second network also shows (for example NXDOMAIN) counts as reproduced and is filed as a `BUG` (area `providers`).
- [ ] 3.14 Operator report (bot host only): `docker exec linky node ops/delivery-archive-report.mjs --days 1 --json` returns a report whose `platforms` counts are consistent with 3.4–3.8.
- [ ] 3.15 Per-server role exclusions (`FEAT-1796648648`): with Manage Server, select a test role in the private `/setup` panel under **Excluded roles** and confirm the count in `/settings`. A member with that role posts a supported link in a selected channel and its inherited thread: no automatic reply or replacement. An unexcluded member still receives the configured preview. Grant the role before Retry or a source edit and confirm automatic regeneration is refused. Manual `/fix` remains available. Remove or clear the role in the same **Excluded roles** selector; repeat after restart and confirm the saved policy round-trips without enabling the server or changing scope.
- [ ] 3.17 Problem reports and legacy server keys: use only synthetic messages and a local test report store. **Apps → Report to Linky** privately offers **It didn't work** and **It looks wrong**. One tap saves IDs and available delivery details. Only the reporter's own non-forwarded server message includes text, links and attachment details. Confirm Linky posts, other authors, forwards and DMs have no copy or prefilled links. **Add details** accepts optional notes, a link, device and screenshots. `/report` opens the form after the same choice. `/leetify` requires Manage Server, reports access and offers removal only for a previously saved key. Old entry controls are refused. Never submit a key in Discord.
- [ ] 3.16 Private image files (`FEAT-1796648651`): `/fix link:PUBLIC_BLUESKY_IMAGE_POST media_only:true` in the test server and a DM returns an ephemeral reply with the static image files in source order, visible only to the requester, while preserving the source. A disabled Bluesky setting, unsupported Instagram/video/link-card input, failed download or attachment limit returns a private explanation with no partial files or public fallback. Default `/fix link:` and Apps → Fix with Linky retain their usual preview behavior; `/help` names the private Bluesky option.

## Stage 4 — Adversarial, stress & performance checks

- [ ] 4.1 Hostile article destinations: `tests/article-preview.test.ts` covers private DNS answers, HTTP redirects, explicit ports, credentials, DNS rebinding, oversized heads, malformed UTF-8 and rate limits. Confirm the file still contains those cases after any change to `ArticlePreview.ts`.
- [ ] 4.2 Provider responses: `tests/provider-response-security.test.ts` and `tests/bounded-json.test.ts` cover oversized and redirecting JSON bodies (1 MiB / 128 000 B / 4 MiB caps).
- [ ] 4.3 Mobile share resolution: `tests/mobile-share-links.test.ts` covers loops, non-public answers, excess hops and expiry.
- [ ] 4.4 Regional worker: `tests/regional-worker.test.ts` and `tests/regional-http.test.ts` cover HMAC claim validation, wrong method/path, and bounded transfers.
- [ ] 4.5 Attachments and media: `tests/attachment-limits.test.ts`, `tests/erome.test.ts`, `tests/video-attachment.test.ts`, `tests/erome-media.test.ts` cover oversize, wrong MIME and truncated streams; the container video run (2.5) proves FFmpeg rejects a truncated stream.
- [ ] 4.6 Restart preserves data: after 3.2, `docker compose restart linky` keeps the server enabled; `docker compose down -v` (confirm with the user first) drops `data/servers.json` and the bot starts inactive.
- [ ] 4.7 Migration realism: no schema migrations exist; persisted JSON readers reject unknown fields and malformed files (`tests/server-settings.test.ts`, `tests/delivery-archive.test.ts`). Confirm a `data/` directory written by the previously deployed SHA still loads on the new SHA (run the new image against a copy of the old volume).
- [ ] 4.8 Performance: no stated budget. Evidence today is the exploratory `benchmarks/erome-scheduling.md` (ordinary rewrite p95 below 1 ms while encoding). Until FEAT-1790270881 lands, record the median from Stage 3.4 (X preview latency) and flag anything over 4 s. A crit/high regression on the message hot path blocks.
- [ ] 4.9 Storage caps: archive 30 days / 64 MiB, diagnostics 4,096 attempts / 4 MiB / 7 days, reuse index 1,024 entries / 2 MiB (`docs/delivery-reliability.md`); covered by `tests/delivery-archive.test.ts`, `tests/delivery-diagnostics.test.ts`, `tests/media-reuse-index.test.ts`.

## Stage 5 — Hard product-constraint verification

Re-tick the non-negotiable contracts stated in the README and `docs/`:

- [ ] 5.1 The operator archive contains no Discord user, server, channel or message IDs, message text, captions, source URLs or credentials (README "Reliability and operations"): `tests/delivery-archive.test.ts` and `tests/delivery-archive-report.test.mjs` assert the record shape.
- [ ] 5.2 Linky fetches only fixed HTTPS provider hosts and post-shaped paths; it never fetches arbitrary member-supplied URLs except public article candidates under the bounded rules in `docs/article-previews.md` (`tests/social-providers.test.ts`, `tests/article-preview.test.ts`).
- [ ] 5.3 Replace mode removes a source only after a matching preview is confirmed and source/ownership checks pass (`tests/preview-recovery.test.ts`, `tests/social-links.test.ts`).
- [ ] 5.4 Only the original sharer can **Remove** an automatic preview; Retry does not transfer ownership (`tests/repost-registry.test.ts`, `tests/bot.test.ts`).
- [ ] 5.5 No cookies, credentials or login bypass on any outbound request; DNS answers must be public (`tests/mobile-share-links.test.ts`, `tests/article-preview.test.ts`).
- [ ] 5.6 Instagram posts never show their caption: a lone post is one block with its author and media, otherwise the caption-free gallery card (`tests/instagram-presentation.test.ts`, `tests/instagram-panel.test.ts`). The caption-translation budget this item covered was removed on 2026-11-23 with that feature.
- [ ] 5.7 Erome is disabled on the hosted bot (the container's `EROME_GUILD_IDS` is exactly `none`; `EROME_MEDIA_ENABLED` may stay `true` and does not admit servers; `tests/erome-availability.test.ts`) and requires an age-restricted channel by default on self-hosted instances (`tests/erome-album-policy.test.ts`).
- [ ] 5.8 Runtime hardening: image runs as `node`, read-only root, `cap_drop: [ALL]`, `no-new-privileges`, no npm/yarn in the runtime (Stage 2.5 module check asserts non-root; `Dockerfile` and `docker-compose.yml` retain the flags).
- [ ] 5.9 Deploy only ships the exact tested `main` SHA, refuses dirty trees and superseded commits, and rolls back on failed startup or a missing, unreadable or mismatched running-image revision (`bash tests/deploy.test.sh`). Read the latest image label with `docker image inspect linky:latest --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}'`; inspect the container's image ID for running-code evidence (see `docs/self-hosting.md`, including the first rollout's empty-label limitation).

## Stage 6 — Reporting

- [ ] 6.1 every failed step has a `BUG-NNN`
- [ ] 6.2 every gap has a `FEAT-NNN`
- [ ] 6.3 write the summary table to `.vv/last-run.md` (overwrite; do not append run history here)
- [ ] 6.4 record run metadata, ticket/test mapping, evidence source per Stage 2 row and data restore probes in `.vv/last-run.md`
- [ ] 6.5 if all green, append `Verified` entry to `CHANGELOG.md / Unreleased`

Summary table template:

```
| Stage                    | Pass / Fail | Notes |
|--------------------------|-------------|-------|
| 0 Pre-flight             |             |       |
| 1 Static review          |             |       |
| 2 Automated tests        |             |       |
| 3 Functional E2E         |             |       |
| 4 Adversarial / perf     |             |       |
| 5 Hard constraints       |             |       |
| 6 Reporting hygiene      |             |       |
```

A build is **release-ready** only if all six stages tick. A failed step in
Stages 1, 2, or 5 is a hard block, including 2a (no proving test). In Stage 4, a crit/high
performance failure and a failed load of the prior volume (4.7) also block.

## Appendix A — Inspecting persistent state

All state is JSON under the data directory (`LINK_SETTINGS_PATH` directory, default `data/`; `/app/data` in the container):

```bash
docker exec linky ls -la /app/data
```

Runtime state inventory (default paths relative to the settings directory; `LINK_SETTINGS_PATH` can relocate `servers.json`, and `EROME_MEDIA_PATH` can relocate media). Compare `src/bot.ts` wiring with [Data Contracts ENT-001 through ENT-016](docs/DATA_CONTRACTS.md):

| File | Purpose |
| --- | --- |
| `servers.json` | Server enablement, channel scope and preferences (ENT-001) |
| `personal-preferences.json` | Per-server personal automatic-fixing opt-outs (ENT-002) |
| `service-checkpoint.json` | Latest liveness/clean-stop timestamps and recent channels for restart recovery (ENT-003) |
| `reposts.json` | Repost ownership and durable removal/refresh intents (ENT-004) |
| `reposts-permission.json` | Expendable consecutive permission-failure clocks for ownership sweeps (ENT-005) |
| `reply-creation-history.json` | Parent IDs of reply threads earlier versions opened; read only (ENT-006) |
| `reply-cleanup.json` | Durable cleanup intents for old reply threads (ENT-007) |
| `youtube-stats.json` | YouTube controls/card expiry and pending cleanup (ENT-008) |
| `delivery-diagnostics.json` | Private bounded attempt details and access bindings (ENT-009) |
| `delivery-logs/YYYY-MM-DD.jsonl` | Sanitized daily operator attempt archive (ENT-010) |
| `delivery-logs/health.json` | Archive coverage, capacity and loss counters (ENT-011) |
| `media/<asset>.json` and media bytes | Erome hosted-asset metadata, bindings and deletion intent; self-hosted only (ENT-012) |
| `erome-reuse/index.json` | Validated media reuse descriptors and private HMAC salt; sibling of media directory, self-hosted only (ENT-013) |
| `prompt-jobs.json` | Optional coding-job status history, without request text; only when enabled (ENT-014) |
| `leetify-keys.json` | Each server's own Leetify key; secret (ENT-015) |
| `reports/open`, `reports/done`, `reports/images` | Problem reports and their screenshots, 30 days (ENT-016) |

Never copy these off the host with user data intact; the daily archive is the sanitized view.

## Appendix B — Reusable command recipes

```bash
docker logs --since 10m linky
```

```bash
docker exec linky node ops/delivery-archive-report.mjs --days 7
```

```bash
node ops/delivery-report.mjs --file data/delivery-diagnostics.json
```

```bash
npm run build && npm run check:providers -- --json
```

## Appendix C — Common platform commands

```bash
gh run list --branch main --limit 5
```

```bash
gh pr list --json number,title,mergeStateStatus
```

```bash
docker compose up -d --build
```

```bash
docker compose restart linky
```

## Appendix D — Toggling provider variants

Provider order is fixed in `src/services/SocialProviders.ts`; health-based
reordering is automatic and temporary (`docs/delivery-reliability.md`). Optional
integrations are env toggles in `.env.example`: `TRANSLATE_TWEETS`,
`YOUTUBE_API_KEY`, `LEETIFY_API_KEY` + `LEETIFY_GUILD_IDS`, `PROMPT_ENABLED`, `EROME_MEDIA_ENABLED` + worker/media variables. Tests inject
fetch and never need a key.

## Appendix E — Smoke checklist (sub-15-minute version)

1. `npm ci && npm run build && npm run check:workers`
2. `npm test` prints `ℹ fail 0`
3. `bash tests/deploy.test.sh` all `PASS:`
4. `npm audit --audit-level=low` prints 0 vulnerabilities
5. `docker build --tag linky:ci .` and the Stage 2.5 module check exit 0
6. CI's `Production container` job is green at HEAD, or the pinned Trivy scan passes locally
7. One X post and one TikTok share link preview in a test channel
8. `docker inspect --format '{{.RestartCount}}' linky` is `0` after deploy

## Appendix F — Local production-image vulnerability scans

Run on Linux or inside a local Linux utility container with the Docker socket.
`RUNNER_TEMP` is a private local scratch directory; `linky:ci` is the image built
in Stage 2.5. These are the exact scan invocations and pinned binary from CI.

```bash
set -euo pipefail
archive="$RUNNER_TEMP/trivy.tar.gz"
curl --fail --location --silent --show-error --retry 2 \
  https://github.com/aquasecurity/trivy/releases/download/v0.74.0/trivy_0.74.0_Linux-64bit.tar.gz \
  --output "$archive"
echo "2ae6fe3ee734b7fdf11335663e18c75ea12dccc76062f09f164a3b0f8be4371a  $archive" | sha256sum --check
tar -xzf "$archive" -C "$RUNNER_TEMP" trivy
"$RUNNER_TEMP/trivy" image --scanners vuln --timeout 5m --no-progress \
  --format json --output "$RUNNER_TEMP/linky-container-audit.json" linky:ci
"$RUNNER_TEMP/trivy" image --scanners vuln --timeout 5m --no-progress \
  --ignore-unfixed --exit-code 1 linky:ci
```
