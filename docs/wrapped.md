# Linky Wrapped

Use this private operator report to see which features people call, which platforms generate preview attempts and how deliveries turn out. The two headline measures are **feature calls** and **finalized preview attempts**. A single `/fix` can contribute to both.

## Get a report

On the bot host, run the command inside the production container. With no year it reports the current UTC year to date.

```sh
docker exec linky node dist/ops/wrapped.js
docker exec linky node dist/ops/wrapped.js --year 2027
```

For the 2027 review, wait until 1 January 2028 UTC and allow the last batch to flush. Run these in a private directory on the host. Shell redirection writes files **outside** the container.

```sh
umask 077
docker exec linky node dist/ops/wrapped.js --year 2027 --json > linky-2027.json
docker exec linky node dist/ops/wrapped.js --year 2027 --csv > linky-2027.csv
```

For a source checkout, run `npm run build` once, then `npm run --silent report:wrapped -- --year 2027 --json`. The CLI reads `usage-daily` beside `LINK_SETTINGS_PATH`, defaulting to `data/usage-daily`. It reads the process environment directly. Use `--directory PATH` to select a copy of that directory. No token, network access or Discord command is needed.

| Exit | Meaning |
| --- | --- |
| 0 | At least one usable day. Check coverage before comparing totals. |
| 1 | There are no usable days, or some snapshots are unreadable. The report still identifies the gaps. |
| 2 | Invalid arguments, unavailable year or inaccessible directory. |

Only the current and previous UTC calendar years can be read. The full 2027 report is available throughout 2028. At the start of 2029 the bot expires the 2027 files. **Delete private 2027 exports and copies by 1 January 2029 UTC.** Bot cleanup cannot reach exports or backups. Keep them off GitHub, Discord and public web storage. Published summaries can remain available.

## Read the numbers

| Question | Measure | Limits |
| --- | --- | --- |
| Which commands or controls get used? | `totals.actions` and `totals.callsByKind` | Each dispatched request counts once, even if its handler later declines it or fails. Requests that only receive a restarting notice are excluded. |
| Do people use the message menu? | Compare `message.fix` with `slash.fix` | Both are calls. Automatic previews have no such call. |
| Which platforms get previews? | `totals.platforms` by attempts and `totals.confirmedByPlatform` by confirmations | Each finalized attempt contributes one platform, even with multiple links. A retry can add another attempt. |
| Where do people rely on manual previews? | Read the Automatic and Manual columns for each platform, or `totals.byPlatform.youtube.modes` for YouTube | Compare the two counts for that platform. In `byPlatform`, missing mode or outcome keys mean no recorded attempts in that category. |
| Why did a platform get fewer confirmations? | Check its `outcomes` under `byPlatform`, including monthly breakdowns | These are outcome counts across both modes. Use daily attempt keys to split an outcome by mode. |
| How often did Linky confirm delivery? | `totals.confirmed` out of `totals.attempts`, with `totals.outcomes` for the other results | Partial, declined and failed attempts remain in the denominator. Confirmation cannot establish playback or satisfaction. |
| When was Linky busiest? | `totals.peakCalls` and `totals.peakAttempts` | All tied UTC dates appear. No positive count gives no peak. Consult coverage for those dates. |
| What changed during the year? | `months` has the same rollups and coverage as the full report | Check measured periods before comparing raw volumes. Missing months have null totals. |

The observer sees slash commands, message actions, buttons, select menus and submitted report forms through [fixed labels](../src/services/UsageActions.ts). Link-style buttons open URLs directly and generate no Discord interaction for Linky. Unknown controls and autocomplete are ignored. No command arguments, selected values or form contents are counted.

Attempts enter the totals on **live finalization** of a delivery trace. A discarded no-op or a request rejected before a trace begins adds no attempt. **Test here** in setup, private media-only responses and manual QB Dimes cards count as calls only. An album button can also start a delivery trace, which inherits the automatic or manual mode of the original preview.

Recovery of old records does not create new counts. The short [delivery archive](operator-reliability.md) uses start dates and can include recovered attempts, so its figures can differ.

The report splits recognized LinkedIn, Truth Social, Mastodon, Leetify and MyAnimeList links out of the Articles setting. `pdf-link` means a link path ending in `.pdf`, regardless of what a server returns. Other pages stay under `articles`. `mixed` includes attempts with several source types or no single recognized platform. The bot never stores a hostname in these counters.

## Work with the exports

The JSON includes coverage, annual and monthly rankings, and a `days` array. CSV has one row per nonzero metric and UTC day. It repeats that day's coverage on each row. When there are no metrics, a blank metric with count 0 marks a measured quiet day and a blank count marks unknown usage. Filter by one metric family before summing.

| Metric | Example | Unit |
| --- | --- | --- |
| `call.<kind>.<action>` | `call.button.youtube-stats` | Requests |
| `attempt.<mode>.<platform>.<outcome>` | `attempt.automatic.instagram.confirmed` | Finalized attempts |
| `path.<method>` | `path.attachment` | Same attempts, grouped by delivery method |
| `cache.<result>` | `cache.hit` | Same attempts, grouped by last recorded cache observation |
| `latency.<range>` | `latency.1-to-3s` | Same attempts, grouped by elapsed trace time |

An attempt adds one count in each of the last four families. Adding them together would quadruple the total. An unobserved method or cache result is `unknown`. Response time bands are under 1 second, 1 to under 3, 3 to under 10 and at least 10 seconds.

## Coverage and recovery

- A quarter-hour is sampled when the Discord client is observed ready at least once in it. The current quarter is included. A complete set of samples cannot prove uninterrupted operation. A partial day can undercount usage.
- A missing or unreadable day contributes no figures. Reports never fill gaps from seven-day diagnostics, the delivery archive or Discord messages. There is no collection before rollout.
- One bot process owns the directory. It updates counters in memory, saves changed days atomically every 30 seconds and flushes after the shutdown drain. An abrupt exit can lose the current batch. Storage faults can lose more. The writer holds up to eight days in memory during an outage and warns before dropping an old buffer.
- The bot retries failed reads and writes. It preserves unreadable files. On a warning, check free space, the data volume and ownership. Stop the writer before repairing a damaged snapshot from a known-good private copy. A damaged file cannot be reconstructed from user activity. On Linux the directory is mode `0700` and the files are `0600`.
- For a public year in review, share broad totals and the period measured. Avoid small breakdowns that could identify someone's activity. These totals cannot establish unique users, servers, retention, likes or individual rankings. See the [hosted privacy notice](https://linkybot.dev/privacy#analytics).
