# Delivery, progress and private details

Linky keeps an original message until its replacement is useful and ownership is saved. Automatic Erome previews follow the server's Replace or Reply mode; the repost preserves the album URL and **Original post** access. Manual fixes and retries keep the source. Discord preview metadata confirms the type and dimensions of media; it does not prove playback on a particular device.

## What members see

Quick requests publish directly. Slower media requests show the current stage, such as checking the album, waiting for a preparation slot, downloading or preparing compatible media. Updates are coalesced and rate-limited; they do not invent a completion percentage or arrival time. An automatic request edits its single progress reply into the result. An explicit `/fix` request updates its existing response.

**Details** on a public server preview opens a private report for anyone who can see and click it. It shows the delivery outcome and stage timings. Timings can overlap when downloading and conversion run together, and a request that joins shared work measures from the time it joins. The button is exposed only after its requester, message, channel and server binding is saved. The exact bot message, channel and server must still match. Details on private replies and DMs stay restricted to their requester. `/diagnose` remains a separate Manage Server tool for settings and permissions.

An unavailable preview keeps its original. Where ownership can be saved, automatic failures offer **Retry preview**; any channel member with current view/send permission who is not timed out can retry. A shared retry keeps the original attribution and Remove ownership, and the existing per-source cooldown still applies. **Remove** remains restricted to the original sharer for automatic previews and the requester for manual previews. Discord's native moderation is unchanged. YouTube community posts can share a message with other community posts, up to five sources and ten cards. A message that also requests a supported native fixer, YouTube video or Erome preview keeps its original and receives guidance to share those posts separately. No provider/media lookup or fallback runs for this unsupported combination, and the guidance has no Retry button. Unrelated, hidden or disabled-platform links do not count as requested preview coverage. Manual mixed requests receive private guidance.

## Automatic role exclusions

Manage Server users can select up to 25 excluded roles in the private `/setup` panel. Automatic previews, source-edit refreshes, catch-up and **Retry preview** respect the source author's role exclusions in governed channels and inherited threads. An explicit Retry can still override personal opt-out, but cannot override a moderator role exclusion. Deliberate `/fix` and **Apps → Fix with Linky** keep their existing behavior.

With a nonempty deny list, a missing, partial, stale or unavailable member record is not evidence of eligibility. Linky prefers the current MessageCreate Gateway member for the initial decision; edits, retries and catch-up fetch fresh membership. A forced, uncached member check (limited to five seconds) runs again before publication and after ownership persistence, immediately before replacement cleanup. An excluded or unverifiable author keeps the source and any in-flight replacement is removed. Server, channel, platform and personal preferences still apply. Source-message deletion and member checks are separate Discord requests: a role change after the final check can still race deletion. Empty or absent lists keep the existing path without extra member requests. Deleted roles do not match unrelated members.

## Mention notifications

Fresh automatic posts allow the original source author to be notified through **Shared by**, in both Replace and Reply mode. Replace also allows user tags that appear in the source text and are present in Discord's source `mentions.users` metadata. Reply allows only the source author; body mentions stay quiet. Reply excerpts, translated/provider text, roles and `@everyone`/`@here` never add recipients. Body tags in code, escaped tags and spoiler tags remain quiet. Provider fallback edits retain the original allowed-user list.

Manual fixes, retries, refreshes, failure notices and progress messages do not add mention notifications. Linky preserves the source message's `@silent` setting. Recipient notification settings still apply, and the original message can notify before the replacement, so exactly one alert is not guaranteed.

## Preview detection and provider recovery

Before preparing or publishing an X delivery, Linky checks FxTwitter's source sensitivity label for each requested visible status and its quotes. A positive label withholds the entire delivery and keeps the source in Replace and Reply modes, including refresh and explicit Retry. Manual `/fix` and **Fix with Linky** return a non-unfurling original X link with a quiet explanation and mention notifications disabled. No copied caption, thumbnail, attachment or alternate preview is sent. Decisions stay with the delivery snapshot through manual share-link deduplication, panel failure and provider recovery; a fallback cannot clear a positive label. Automatic withholding discards the unfinished diagnostic attempt and creates no cancelled delivery or archive outcome. Plain messages and unsupported links skip delivery diagnostics and permission warnings entirely.

Missing, malformed and unavailable labels remain **unknown** and retain existing delivery behavior. Neither a useful Discord embed nor VxTwitter's fallback HTML verifies safety. See [provider label coverage](provider-checks.md#x-source-sensitivity-labels) for the precise distinction between sensitive, clear and unknown and the paths without labels. Existing Discord spoilers and the separate X reply, Truth Social and Bluesky policies still apply.

Failure logs list all attempted provider names in delivery order. Confirmation logs derive names from useful matched embed URLs: a catalogue provider name, `canonical` for the platform itself, or `unattributed` when no native provider can be identified. A late primary embed is never labelled as fallback success. ProviderHealth retains its stricter attempted-provider credit safeguards; canonical or late prior-provider metadata does not credit the new provider. These labels are log-only; neither persisted diagnostics nor the delivery archive adds fields.

A recognised provider error card ends the wait immediately as unconfirmed when its post identity matches, its host belongs to the provider currently being attempted, and every still-missing post has such a card. Cards from another provider or the canonical platform host, plus empty, unrelated, wrong-post and unrecognised cards, abstain and keep the bounded wait. The classifier is shared with useful-preview rejection; it does not expand the recognised error patterns. This applies to automatic and manual fixing, including Gateway events received before send resolves. The original is retained without confirmation.

The ordinary-preview watcher subscribes to the existing Discord Gateway before publishing or editing. A useful early update can finish verification immediately. If the update is missed, Linky waits up to ten seconds for X, Reddit, Facebook and Twitch, up to eight seconds for Instagram and TikTok, and up to four seconds for other providers, then performs one bounded REST reconciliation. A manual response reconciles by reading its own reply through the interaction webhook: a user-installed `/fix` in a DM or a server without Linky receives no Gateway update and cannot read that channel. Watchers have capacity limits, expire 36 seconds after arming and close on cancellation. The lifetime includes the extra six seconds added to the former four-second wait, preserving the former slow-send boundary for reaching reconciliation. This replaces repeated polling; it cannot make a third-party provider render faster.

Health-based ordering requires three distinct posts for which a provider failed and a catalogued alternative demonstrably succeeded. Repeated retries of one unavailable post do not qualify. Canonical source URLs and delayed embeds from a prior provider can establish useful delivery but do not credit the new provider. Capability modes remain separate, including caption-free translated previews and known video requirements. Deprioritization is temporary, with limited recovery probes; fallback candidates are never removed. Platforms with only one verified provider still have no automatic alternate.

## Scheduling and reuse

One server cannot fill every media preparation slot. Queued work rotates between servers and stays in arrival order within each server. At most one job per server runs, with eight waiting jobs globally and two per server. Compatible profiles let one original-media job overlap one attachment job from a different server. The original profile reserves 24 MiB of temporary capacity; the attachment profile reserves 128 MiB, against a shared 192 MiB budget below Docker's 256 MiB temporary mount. These are preparation limits, not a total process-memory bound.

The Discord delivery attempt has a two-minute deadline including queue time. Cancellation does not release encoder capacity until the process exits and its temporary files are cleaned. Failed cleanup blocks further admission instead of reusing uncertain capacity. Media work also retains its lower-level network, byte, duration and decoding limits. No extra regional requests are speculatively raced: the deployed version-three protocol still requires all ten disjoint parts.

Attachment reuse holds up to 32 successful variants for five minutes, with a 128 MiB byte limit. Variants distinguish album, selected item and destination upload budget. Independent attachment objects share prepared bytes; Discord still constructs its own upload bodies. Failed preparation is not cached. This short-lived cache can serve a recently prepared attachment without another source lookup.

Hosted originals use a small memory index and a persistent index of at most 1,024 entries, 2 MiB and seven days since use. A fresh request reopens the public album and verifies that the selected item, strong ETag, exact length and media type still match. It also checks the stored asset. A persistent index entry alone never permits reuse, fetches a private album or keeps an asset alive. Index keys are salted hashes; raw source URLs are not stored there. Assets still have their independent message-reference lifecycle.

See the [controlled scheduling benchmark](../benchmarks/erome-scheduling.md) for measured gains and costs. Its transport latency is simulated; it is not a live regional speed guarantee. More RAM permits useful bounded caches, but bandwidth and encoding still determine many first-request delays.

## Additional album items

An eligible hosted album starts with its first video, or its first supported image when no video exists. **Load next item** prepares one remaining item on demand and appends it to the same gallery. It never downloads the entire album in advance. The person clicking must still be able to view and send in the channel and must not be timed out; Linky rechecks source availability, channel policy and item identity. Another eligible member can load an item without taking ownership of the preview. Only one item can be prepared for a gallery at a time, regardless of who clicks.

A gallery holds at most ten items and 192 MiB in total. JPEG and PNG images have their own 8 MiB and dimension limits; animated or unsupported image formats are skipped. Expired, changed or unavailable items leave existing items intact. A failed or ambiguous Discord edit retains a file reference when the item might still be visible; removing the message releases its references.

Album controls use at most 512 in-memory sessions, expiring after 24 hours or a bot restart. An expired control asks the requester to run **Fix with Linky** again. The existing preview and its Remove ownership are independent of the session. The session contains the current album URL, item fingerprints, public media URLs and requester/location IDs; it is not a chat-history store.

## Local retention and operations

An intended no-op after preparation, when no YouTube lookup was attempted (including `youtubeDisplay=preview` with an unchanged native message), is discarded from Details diagnostics and the archive without adding an outcome value. An attempted YouTube lookup that fails or returns no statistics keeps its previous `cancelled` outcome. A real source-edit cancellation remains `cancelled`. Persisted file schemas are unchanged.

The seven-day history below powers Discord Details. A separate private operator archive retains sanitized finalized measurements for 30 days by default within a 64 MiB cap, without Discord identities, URLs or message content. Run `npm run report:deliveries -- --days 7` after building, or the container command in [operator reliability](operator-reliability.md), for trend analysis; use `--days 1` for the daily review. It reports coverage and data-loss limitations. Public hosted Linky excludes Erome; the Erome paths in this document apply to self-hosted instances and the dated historical validation below.

`data/delivery-diagnostics.json` holds at most 4,096 attempts, 4 MiB and seven days. It contains finite outcomes, elapsed/stage timings, platform/path labels and the IDs needed to bind Details to its message and restrict private replies. It contains no message text, captions, URLs, media or credentials. Diagnostics expiry cleanup runs periodically and on access. The reuse index removes expired descriptors during startup, activity and minute-by-minute maintenance. Unfinished attempts restored after restart are marked interrupted, not submitted again. A slow or failed diagnostics write omits Details while the preview continues.

The reuse index is the private `erome-reuse` sibling of the configured media directory. Never put it inside the strict media directory. Its failures disable reuse without turning an index record into permission to retain or serve media. The optional website analytics collector remains separate and inactive for these local attempt records; this feature does not send them to a new analytics service.

Repost cleanup logs only numeric Discord error codes and HTTP status alongside a fixed notice. If every checked sweep for a record fails with Missing Access (50001), Missing Permissions (50013) or HTTP 403 for at least 24 hours, Linky retires that ownership record and its pending intents with one terminal notice. This does not delete a Discord message; Remove, Retry and reply synchronization for that record then stop. A successful check or another error resets the permission clock; other failures keep the existing retry behavior. The clock survives restarts in the sibling `reposts-permission.json` file. Missing, unreadable or malformed observations mean no prior failures; orphan observations are discarded on load. A failed observation write keeps ownership and retries. Both files use atomic writes, and a terminal notice follows a successful ownership-journal write. `reposts.json` retains exactly its original `records`, `refresh` and `remove` keys, so previous images still load it and ignore the sibling during rollback.

YouTube statistics cleanup uses the same numeric-only error logging. Successful cleanup removes the record immediately; failed cleanup remains retryable through seven days past expiry. On a failed sweep more than seven days past expiry, Linky retires the record with one terminal notice. The Discord message is left as-is, so stale buttons or legacy additions may remain visible; expired or retired controls cannot authorize statistics access. This policy reuses the existing expiry timestamp and loads legacy suffix, card and controls records without a schema change.

Keep the persistent data volume and media URLs intact during an upgrade. Media metadata reads legacy MP4 records and writes a version that also identifies JPEG and PNG assets. Rollback to an older MP4-only image requires compatible backed-up state; do not point an old image at new image records and assume compatibility. Review the [runtime security audit](runtime-security-2026-09-15.md) and [self-hosting guide](self-hosting.md) before changing process or storage bounds.

## Read-only operator report and release checks

Run `node ops/delivery-report.mjs --file data/delivery-diagnostics.json` for aggregate platform, path, outcome and cache counts, completed-attempt latency, and stage median/p95. The tool makes no network requests or changes. It rejects nonregular, oversized or malformed files and unknown schema fields. Its output contains no requester, server, channel, message or attempt IDs, URLs, captions or raw errors. Missing cache observations are counted as unknown.

For a controlled release trial, select its start time and require the outcomes actually exercised:

```sh
node ops/delivery-report.mjs --file data/delivery-diagnostics.json \
  --since 2026-09-15T12:00:00Z --platform erome --path hosted-original \
  --min-completed 2 --require erome:confirmed:2 \
  --reject-outcome pending --reject-outcome interrupted \
  --reject-outcome metadata-unconfirmed
```

Use the trial's actual timestamp. `--platform`, `--path` and `--cache hit|miss|unknown` filter all counts and checks; omit a filter to include every value. Repeat `--require platform:outcome[:minimum]` for expected combinations, and `--reject-outcome outcome` for outcomes that must be absent. Uncertainty or other failures are rejected only when explicitly selected. A minimum of completed samples or an expected combination prevents an empty history from passing a release check. Pending and interrupted attempts are excluded from completed latency samples; confirmed samples have a separate summary. Exit status is 0 for a report or passing check, 1 for unmet requirements, and 2 for invalid arguments or input.

The script can read the container's existing file without installing code or exposing its environment: `docker exec -i linky node --input-type=module - --file /app/data/delivery-diagnostics.json < ops/delivery-report.mjs`. Add the same filters and checks after the file argument. This reads only; it neither starts a trial nor posts messages.

Statistics describe the selected local sample. A small sample's nearest-rank p95 can be its maximum; it is not a representative production percentile. Stage summaries total same-named spans per completed attempt, while stage outcome counts count individual spans. Different stages can overlap. A `confirmed` result records the delivery check for that path, such as matching media metadata or delivered translated text. It does not prove playback; check the intended Discord client separately.

## Release validation on September 15, 2026

Bot revision `bd174c537f50b6a4ef76326e1c943b3464e6ed46` passed 944 TypeScript tests, 41 workflow/report tests and 24 deployment checks. Its production container passed seven tests with real FFmpeg, including generated still JPEG/PNG images, animation rejection and unchanged original media. Both Node 22 and 24 passed CI; dependency and image checks found no fixable vulnerabilities. Unfixed distribution advisories remain documented in the runtime security audit.

A controlled Discord trial between 20:20 and 20:27 UTC produced three confirmed Erome deliveries and one confirmed X preview. The first original-video request completed in 8.7 seconds, including 4.7 seconds downloading and 2.5 seconds awaiting Discord metadata. A repeated request and another after a bot restart each completed in about 1.4 seconds, reused the same validated asset and performed no new media download or encoding. The operator report required those four outcomes and found no pending, interrupted or unconfirmed attempts in that sample.

The original video played in Discord's Chrome client at 1280×720 with a 160.097-second duration. Playback advanced beyond seven seconds without a media error. Details displayed a requester-only response. Owner removal deleted one controlled preview while the other previews sharing its asset remained available. This proves those individual paths, not a general latency percentile or playback guarantee across devices.

The supplied public albums contained one item. Multi-item loading, image-only albums, permission changes, cancellation and rollback were tested with synthetic album/Discord fixtures and generated media; a public multi-item image album was not part of this live trial.

Mixed community guidance uses the finite `unsupported` delivery outcome and remains separate from `metadata-unconfirmed` and provider recovery evidence. It is included in the archive's all-finalized-attempt denominator; it is not a successful preview or a provider failure.
