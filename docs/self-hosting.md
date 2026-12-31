# Self-hosting and operations

The public hosted bot runs on Hostinger; the website uses Vercel. It provides X/Twitter, Instagram, TikTok, YouTube, Bluesky, Reddit, Twitch clip and Facebook Reel and video previews, with available tweet translation and YouTube extras. Members need no keys or hosting. Erome is self-host-only for public users: use your own bot application, server, storage and any media workers. The optional coding integration is disabled on the public bot. Operator settings do not bypass a server administrator's channel choices.

## Hosted and self-hosted features

Self-hosting provides the implemented platforms and configuration controls; it does not make every website embeddable. Erome retains its existing media, channel and preparation limits. Your instance uses your token and resources. The website invite always adds the public hosted bot, so create an invite using your own application ID.

`REWRITE_PLATFORMS` controls the operator platform ceiling. `EROME_GUILD_IDS` can restrict Erome further: omit it for the self-hosted default, set it to `none` to disable Erome everywhere, or supply a comma-separated allowlist of server IDs. Server administrators cannot override that restriction. Published media cleanup and owner removal remain active when new Erome processing is disabled; do not disable the media server just to stop new requests.

The December 7, 2026 [bounded rewrite registry evaluation](rewrite-registry-evaluation.md)
records a **DEFER** decision and reproducible offline fixtures. It adds no
runtime registry or operator setting; custom mappings have no source deletion
authority in the proposed Reply-only design.

The [approved bot feed replies evaluation](approved-bot-feeds-evaluation.md)
also records **DEFER**: Linky demand is unproven and moderation, identity and
durable cleanup costs remain. Its offline Reply-only model adds no production
bot/webhook handling and grants no authority over the source message.

## Optional coding requests

In a server approved by the bot operator, an **Administrator** can type
`/prompt`, choose Linky's command, and describe one change in **request**. For
example: `/prompt request: Add a setting to hide the original-post button`.
Use **Check status** on the private response to follow the job and open its PR.
If that response disappears, run `/prompt` without a request to recover this server's latest job.

The feature request and coding run are public on GitHub. Send a feature description,
without private messages, credentials, or personal information. A successful request
changes the shared hosted bot for every server. Installing Linky or running `/setup`
does not grant coding access.

The optional worker uses GPT-6 Astra with Codex's Ultra mode in an isolated checkout.
A separate reviewer must approve the patch, the existing required checks must pass,
and a protected merge must succeed before the normal Hostinger deployment runs.
Failed or unsupported changes stop with an explanation or an open PR. Operator
setup and limitations are in [Discord coding requests](discord-prompt.md).

## Run your own bot

Requires Node.js 22+ and npm, or Docker Compose on Linux. Erome and `/fix media_only:true` also require `ffmpeg` and `ffprobe` on PATH; the Docker image includes Debian's maintained FFmpeg package. Create an application in the [Discord developer portal](https://discord.com/developers/applications), enable **Message Content Intent**, and put its bot token in `.env`. Enable both **Guild Install** and **User Install** in Installation settings. User installation needs only `applications.commands`; guild installation also needs `bot` and the permissions listed in the [README](../README.md#add-to-discord). The README invite links add the hosted Linky; create invite links using your own application ID for a self-hosted instance.

```bash
git clone https://github.com/LLRHook/linky.git
cd linky
npm ci
cp .env.example .env
# Set DISCORD_TOKEN in .env.
npm run dev
```

Linky checks its global commands at startup. Open `/setup` to enable your test server. Server Members Intent is unnecessary.

Startup and `npm run register-commands` read the complete global list with localizations. When it matches, the log reports `unchanged` and no command is written. A real change replaces the full list in one operation and checks the response before reporting `updated`. Use a dedicated Discord application for Linky. An unavailable or unconfirmed registration fails startup. The CLI exits with a failure.

Treat changes to command text, options and scope as client-facing changes. [Discord checks the version of a cached command](https://docs.discord.com/developers/interactions/application-commands#making-a-global-command). After a real change Discord may reject an older version before Linky receives an interaction. That attempt cannot appear in the bot's counters. Ask the caller to reselect the command, or use **Apps → Fix with Linky** on an existing message. Restarting the bot cannot refresh a client. The checks in `tests/command-sync.test.ts` pin the current fix, message action and Wrapped definitions for review.

| Setting | Meaning |
| --- | --- |
| `DISCORD_TOKEN` | Required bot token; keep it private |
| `LINK_CHANNEL_IDS` | Optional comma-separated exact channel IDs to enable initially |
| `LINK_SERVER_IDS` | Optional comma-separated server IDs to enable initially, including accessible threads |
| `LINK_SETTINGS_PATH` | Saved enablement and preferences; default `data/servers.json` |
| `REWRITE_PLATFORMS` | Subset of `x,instagram,tiktok,youtube,bluesky,reddit,twitch,facebook,articles,erome,pixiv,qbdimes`; empty enables available platforms, with automatic YouTube statistics requiring its API key and Erome following the server's channel policy; public article metadata and PDF previews need no key |
| `TRANSLATE_TWEETS` | `true` enables English translation; default `false` |
| `YOUTUBE_API_KEY` | Optional operator key for YouTube Data API v3; absent leaves native videos untouched; public community text/image posts need no key |
| `LEETIFY_API_KEY` | Optional operator key for Leetify's public API, from [leetify.com/app/developer](https://leetify.com/app/developer); absent leaves Leetify match links unchanged |
| `LEETIFY_GUILD_IDS` | Optional comma-separated server IDs that may use `LEETIFY_API_KEY`; unset means everywhere. Other servers get cards only from a key they [saved earlier](leetify-setup.md); Linky accepts no keys through Discord |
| `TRUTH_SOCIAL_RELAY_URL`, `TRUTH_SOCIAL_RELAY_TOKEN` | Optional [Truth Social relay](truth-social-relay.md) HTTPS origin and its 32–512 character bearer secret; set both or neither. Used only when Truth Social's status API refuses the host; without either, other accounts' posts fall back to page text and first images |
| `EROME_MEDIA_ENABLED` | Enables optional regional original-video delivery after hosting is configured; default `false` |
| `EROME_WORKER_KEY`, `EROME_WORKER_BASE_URL` | Shared worker HMAC secret and the dedicated Vercel worker project's HTTPS origin |
| `EROME_MEDIA_BASE_URL` | Public HTTPS media origin, without a path, query or credentials |
| `EROME_MEDIA_PATH`, `EROME_MEDIA_PORT` | Persistent media directory and listener port; `.env.example` uses `data/media` and `8092` |
| `CATCH_UP_ENABLED` | `true` fixes links posted while the bot was offline after a restart; default `false` |
| `LOG_LEVEL` | Logging level; default `info` |
| `PROMPT_ENABLED` | Explicitly enables the optional coding integration after worker setup; default `false` |
| `PROMPT_GUILD_IDS` | Separate operator list of servers whose Administrators may request code changes |
| `PROMPT_GITHUB_TOKEN` | Repository-scoped Actions dispatch/read credential; never the publishing credential |

The optional ID lists preserve operator channel restrictions. Saved server enablement takes priority, then selected channel preferences narrow that scope. With no saved choice or configured IDs, a server stays inactive. Legacy exact-channel scope still requires each thread's own ID. DMs have no automatic processing. Malformed settings stop startup rather than silently changing scope.

For YouTube, the operator enables [YouTube Data API v3](https://developers.google.com/youtube/v3/getting-started), sets `YOUTUBE_API_KEY`, and [restricts it](https://docs.cloud.google.com/api-keys/docs/add-restrictions-api-keys) to that API and the host's outbound IP. Hosted-bot users do not need a key. API results have a five-minute memory cache shared by posting and button requests. Keep `data/youtube-stats.json` available for expiry cleanup; it stores message/channel/video IDs and expiry metadata, with character lengths for legacy messages, not counts or comments.

The X post lookup sends only the public status ID to FxTwitter (`api.fxtwitter.com`), whenever the X platform is enabled and a message's only link is one X post, even with `TRANSLATE_TWEETS` off; it adds `?lang=en` only when translating. Translation and one-post blocks share a bounded memory cache: five minutes per status (30 seconds after a failure), at most 100 entries and eight requests in flight. Disable the X platform to stop these requests.

The Bluesky post lookup sends only the post's actor (the handle or DID in the link) and record key to Bluesky's public AppView (`public.api.bsky.app`, `app.bsky.feed.getPostThread`), for each eligible Bluesky post when the platform is enabled, including in mixed messages. A restricted or unverifiable result stops the preview. It sends no credentials and refuses redirects. Results stay in a bounded memory cache: five minutes per post (30 seconds after a failure), at most 100 entries and eight requests in flight. For regular preview blocks, Discord fetches the images from `cdn.bsky.app`. Disable the Bluesky platform to stop these requests. The explicit `/fix media_only:true` action makes an uncached structured lookup and downloads bounded static images from that existing Bluesky CDN instead, then sends only private Discord file attachments and the original link. Instagram is excluded from `media_only:true` in this pilot. This path adds no persistent media storage or shared cache; its decoder uses temporary scratch files with cleanup. See [private-file scope and resource limits](delivery-reliability.md#private-static-image-files).

To confirm a one-post block whose media Discord has not yet marked loaded, Linky sends one HEAD request per such item to the proxy address Discord assigned it, only on `images-ext-N.discordapp.net` or `media.discordapp.net`, without redirects and with a five-second limit. The address is Discord's own copy of the source media URL; the request carries no credentials, and Linky reads only the status and content type.

The Instagram post lookup sends only the public post shortcode to OGInstagram and keeps the author and media addresses in a bounded five-minute memory cache; it never reads or stores captions. Instagram caption translation was removed on November 23, 2026: `TRANSLATE_INSTAGRAM` and `GOOGLE_TRANSLATE_API_KEY` are ignored, and an existing `data/translation-usage.json` is no longer read and can be deleted. Revoke a key created only for this feature.

`data/personal-preferences.json` stores only opted-out server/account ID pairs, with a 1 MiB and 10,000-record limit. Re-enabling your automatic fixes removes your pair. Removing the bot clears that server on departure or the next successful startup; operator backups need separate deletion. Writes are atomic and owner-only on POSIX. Invalid storage stops startup rather than silently forgetting choices. Retain this file across upgrades; versions predating `/autofix` do not honor it.

`data/leetify-keys.json` holds Leetify keys that servers saved before Linky stopped accepting them through Discord; they are sent only to Leetify's API and never logged. No new keys are added. Removing the key with `/leetify`, or removing Linky, deletes it. `data/reports` holds [problem reports](problem-reports.md) for 30 days. Both are owner-only on POSIX; protect backups of them.

Public YouTube community lookups fetch only an allowed first-party `/post/` page with pinned public DNS, no redirects or cookies, a five-second default deadline and a 2 MiB response limit. Their bounded memory cache may reuse successful post metadata for up to one minute and failed lookups for 15 seconds. Expired entries are removed on later lookups, eviction, or restart; these reuse limits do not guarantee physical removal while the process is idle. Mobile share resolution similarly uses strict platform destinations and bounded requests. Neither lookup sends Discord IDs or surrounding message text.

`data/reposts.json` stores source/repost/author/channel/server IDs, posting mode and pending cleanup IDs. The sibling `data/reposts-permission.json` stores optional timestamps for consecutive permission-failing sweeps. It contains no chat text. Ownership lasts up to 30 days, with a 10,000-record cap; pending cleanup is retained for retry unless permission failures persist for at least 24 hours. Failed YouTube cleanup records retire more than seven days after expiry. See [cleanup and rollback details](delivery-reliability.md#local-retention-and-operations), including fail-open loading of missing or malformed observations. The ownership journal keeps its original three-key schema; older images ignore the sibling file and can still load ownership during rollback. Recent provider observations are process-local and contain no message content or server IDs.

Erome processing requests the selected public album and its chosen media, without sending Discord message text or account/server IDs. Temporary files are removed after preparation; Docker keeps them in a bounded memory-backed mount. The attachment cache holds at most 32 variants for five minutes and 128 MiB total. Optional hosting retains registered originals and their message references, up to 10 GiB and 4,096 files. Public random-ID media URLs work while their asset is retained. Removing the final bound preview releases its asset; unbound publishes expire after 15 minutes.

New local state includes `data/delivery-diagnostics.json` (seven days, 4,096 attempts, 4 MiB) and the private `erome-reuse` sibling of the media directory (seven days since use, 1,024 entries, 2 MiB). Diagnostics contain finite codes/timings and requester, channel and server IDs, not URLs or chat text; the reuse index contains hashed source validators and asset descriptors. Album controls keep bounded session state in memory for up to 24 hours and expire on restart. See [delivery reliability and retention](delivery-reliability.md) for exact lifecycle and failure behavior, including shared work and fair scheduling. These records do not activate the website analytics collector.

The media store supports legacy MP4 records plus new MIME-aware MP4/JPEG/PNG records. Keep compatible data backups before upgrading; old MP4-only images cannot safely read the new image records. See [Erome limits](erome-previews.md) and the [regional hosting guide](erome-regional-hosting.md).

For production:

```bash
docker compose up -d --build
docker compose logs -f
```

The container runs Node.js 26 as a non-root user on Debian 13, with a read-only root filesystem, no Linux capabilities and no privilege escalation. Writable state belongs in `/app/data`; preparation uses the bounded `/tmp` mount. npm and other package managers are only available during the image build. Back up the `linky-data` volume and server's `.env`. Keep one running instance per bot token. Restart after changing environment settings; `/setup` and `/settings` take effect immediately.

When the container stops, Linky stops taking new messages and lets running deliveries finish for up to 20 seconds, then cancels the rest. Commands and buttons used meanwhile get a private "restarting" reply. Keep Compose's `stop_grace_period` (30 seconds) above that limit. `data/service-checkpoint.json` records when the bot stopped, so the next startup logs `Back online after N s offline`; nothing is logged after a crash. With `CATCH_UP_ENABLED=true` it also keeps the IDs of the 20 enabled channels where a link was posted most recently, plus a time refreshed every 30 seconds. After a restart or crash, Linky reads up to 50 messages per channel posted since then and at most two minutes ago, four channels at a time, and handles them like new messages. It skips messages it already reposted. Messages in other channels, older ones, and channels without **Read Message History** stay unchanged. After a crash, a link whose repost was sent but not yet recorded can be reposted again. The file never contains message text.

This version reads both legacy `{ "serverId": true }` settings and records with optional enablement and preferences. Once preferences are saved, older images cannot read those records. Keep a compatible settings backup before upgrading; a rollback to an older image also needs its compatible settings file. Restoring an image alone does not migrate the data volume.

## Checks and deployment

```bash
npm test             # strict typecheck and isolated tests; no token needed
npm run build        # production TypeScript
npm run check:workers # regional worker entrypoints
bash tests/deploy.test.sh
```

CI tests Node.js 22, 24 and 26, deployment safeguards, and the production container, with the dependency audit and secret scan as separate jobs; the `CI gate` check passes only when every job passes. See [contribution guide](../CONTRIBUTING.md) for live preview checks.

The hosted bot deploys after CI passes for a push to `main`. Deployment accepts only the current tested commit, builds before replacing the bot, checks its Discord connection, and prints how long the bot was offline. It supplies the verified full commit as the `LINKY_SOURCE_REVISION` build argument and compares the running container's image label with that commit. Failed startup, a missing/unreadable label or a revision mismatch restores the previous image and deployed Compose configuration without advancing the successful-deployment marker. The server's `.env` and data volume are preserved. Successful output still ends with `LINKY_DEPLOYED_SHA=<sha>`.

Read the latest image's source revision with:

```bash
docker image inspect linky:latest --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}'
```

To identify the running container rather than the mutable `latest` tag, first run `docker inspect linky --format '{{.Image}}'`, then use that image ID in the same `docker image inspect` command. The OCI label `org.opencontainers.image.revision` records the supplied build revision; it is not a signature. Manual builds can set `LINKY_SOURCE_REVISION=$(git rev-parse HEAD) docker compose build linky`. Without the argument the label is empty and the image still builds and starts. During the first rollout of this change the already-parsed older deploy script builds the new files without a revision; the following deployment uses the new script and enforces the label. Rollback starts the previous image and Compose configuration without applying the new revision check to the restored image.

Operators use `/root/linky`, configure `LINKY_DEPLOY_HOST`, `LINKY_SSH_KEY` and `LINKY_SSH_KNOWN_HOSTS`, and install `ops/ssh-deploy.sh` as `/usr/local/sbin/linky-deploy` with a restricted SSH key and pinned host key. After the first successful manual deployment, run `git rev-parse HEAD > .git/linky-deployed-revision` to initialize the rollback marker. Connection establishment allows six attempts with a 30-second connect timeout (about three minutes); with the host's 18-minute deployment limit, this stays inside the Deploy job's 25-minute timeout. A started SSH session is never retried automatically, so a longer host outage still fails the run; for a failed deployment, inspect its logs and rerun the failed Deploy job. Disable Deploy in GitHub Actions to pause updates.

[MIT license](../LICENSE).

## Delivery archive and weekly reports

The bot also writes a separate, bounded operator archive alongside its persistent settings. It defaults to 30 days; `DELIVERY_LOG_RETENTION_DAYS` accepts 1–90 days. The 64 MiB storage cap can expire older data sooner. The archive contains only sanitized delivery measurements and random attempt IDs, not Discord identities or message content. The short local delivery history keeps its own seven-day retention. See [operator reliability](operator-reliability.md) for reporting, coverage checks and backups.

## Private usage totals

Linky stores daily counts in `usage-daily/` beside the settings file on the existing data volume. The bot needs one writer and a private, writable directory. Each snapshot covers a UTC date and expires after the following calendar year. `DELIVERY_LOG_RETENTION_DAYS` only controls the short delivery archive. Run `docker exec linky node dist/ops/wrapped.js` to see the current year. See the [Wrapped guide](wrapped.md) for exports, coverage and deletion of private copies. Describe the counts and retention to your users before enabling your instance.

### Optional personal recaps

With `PERSONAL_WRAPPED_KEY` configured, a labeled `/fix` or `/wrapped` starts personal counting by default. In server channels `/wrapped` directly shares an eligible year-end card. Users can request a private preview with `private:true`, skip one fix or keep counting off. Publish your notice first and follow the [key and storage instructions](wrapped.md#hosting-personal-recaps). Personal recaps use a separate encrypted `wrapped-accounts/accounts.enc` on the data volume. Keep the key private and stable, exclude the directory from shared exports and honor requests to erase recaps or the remaining off preference. Preserve off preferences across deployments. Removing counters does not delete Discord posts. Leaving the key unset keeps personal counting off while aggregate reports continue to work.

## Operational logs

The current error serializer keeps a bounded set of error names, numeric API/status codes, known system codes and HTTP methods. It excludes arbitrary error messages, stacks, request bodies, URLs and uploaded bytes. The current structured logger removes top-level Discord delivery identifiers and the configured server and channel lists. Startup reports their counts. Check older logs for identifiers. Earlier releases could include request content in error logs; historical copies and backups need separate retention handling. The Compose configuration rotates each container's JSON logs at 10 MiB with three files; this is a size limit, not a time-based deletion guarantee. See the [public privacy notice](https://linkybot.dev/privacy) for current data flows.

### Top comment setting and rollback

`/settings replies:true|false` shows or hides the [top comment](../README.md#top-comment) per server; the default is false. The saved key is still `replies`, so servers that had reply threads on now show the top comment. It needs no thread permission. Images older than PR #123 (merge e44058f) cannot load saved `replies` preferences; restoring one requires a compatible settings backup. Rolling back to an image that still opens reply threads needs Create Public Threads again.

### Cleanup of old reply threads

Earlier versions copied replies and comments into public threads. Nothing opens one now, and turning the setting off never stops their cleanup.

- **What is removed.** Only Linky's copied pages, identified by a dedicated container marker and an ordinary message type, in a thread Linky owns under that parent. Members' messages, other Linky previews and Discord system messages stay. The thread is then renamed **Replies removed** and archived where Discord permits. A locked or inaccessible thread can keep its pages; it never blocks removal of the parent.
- **When.** Remove, Retry, a source edit or deletion, deletion of a Linky post in Discord, and YouTube expiry. A thread is looked up when the parent has a thread flag, is missing, or is named in `reply-creation-history.json`. A thread owned by a member is never touched.
- **`reply-creation-history.json`**, beside `servers.json`, lists the parent message IDs of those threads because Discord clears the flag when a thread is deleted. Linky only reads it, at startup. A missing file is normal; one over 2,400,002 bytes, over 100,000 IDs or not valid is reported with a warning and left in place, and old threads are then found by their flag only.
- **`reply-cleanup.json`** holds at most 10,000 guild, channel and thread IDs whose cleanup is pending or failed for a passing reason. Startup and a minute timer retry up to 50 in rotation; unknown threads and lost access end the job. Manual Remove saves its intent before deleting the parent, and a failed save keeps the parent and tells the requester privately. A failed cleanup after an automatic removal moves to this file; when it is full or cannot be written, the repost record keeps the job. At capacity other new jobs are dropped with a warning. An unreadable file is renamed `reply-cleanup.json.corrupt-{timestamp}` with a warning and is not replayed.
- **YouTube.** Controls and the shown comment are removed first, then copied pages, without holding up other posts. Failures retry from `youtube-stats.json` and are dropped after more than seven days.
- **Limits.** Discord does not replay deletions that happen while Linky is offline, so pages under a parent deleted then can remain. Operators can delete them by hand.
