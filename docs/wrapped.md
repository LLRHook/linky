# Linky Wrapped

## Your private recap in Discord

Run `/wrapped` and choose **Start my Wrapped** to opt in. Opening the command alone saves no preference. Only the caller sees the reply, in servers and DMs. There is no lookup by name or ID. Run it again to see this UTC year. Use `/wrapped year:2027` during 2027 or 2028 to request that year. A year before opt-in is unknown. A quiet year after opt-in can have zero counts.

The recap counts your slash commands, message actions, buttons, menu selections and form submissions wherever you use Linky. One request can start multiple preview attempts. Linky counts each completed attempt under the UTC year it finished, including retries. It shows how many deliveries Linky confirmed. Confirmation says nothing about whether anyone watched. Automatic attempts go to the post author. Explicit fixes, shared Retry and album button attempts go to the person who requested them. An attempt must start and finish under the same opt-in. Downtime and unsaved batches can leave gaps.

Open `/wrapped`, choose **Stop & delete**, then **Confirm stop & delete**. Wait for the private confirmation. Linky removes the account reference, opt-in date and both years of counts. Starting again creates a fresh recap. These choices leave other settings, operational records and aggregate totals alone. Buttons are single use and expire after five minutes, a newer view or a restart. If a write cannot be confirmed, check again with `/wrapped` or [contact the operator](https://linkybot.dev/privacy#your-choices-and-requests). See the [privacy notice](https://linkybot.dev/privacy#personal-wrapped).

## Hosting personal recaps

Leave `PERSONAL_WRAPPED_KEY` unset to keep personal counting off. Publish your privacy and deletion instructions **before** enabling it. Generate a dedicated 32-byte random key on the host and store the 64 hexadecimal characters in your protected environment file. Never reuse the Discord token, log the value, commit it or pass it as a command argument. For a new Unix installation with a private `.env`, this example appends a new setting only if it is absent. Run it from the bot directory with shell tracing disabled.

```sh
python3 - <<'PY'
import os, re, secrets, stat
with open(".env", "r+b") as config:
    meta = os.fstat(config.fileno())
    if not stat.S_ISREG(meta.st_mode) or meta.st_mode & 0o077:
        raise SystemExit("Use a private, owner-only .env file")
    if re.search(rb"(?m)^\s*(?:export\s+)?PERSONAL_WRAPPED_KEY\s*=", config.read()):
        raise SystemExit("Setting already present. Check it privately.")
    config.write(b"\nPERSONAL_WRAPPED_KEY=" + secrets.token_hex(32).encode() + b"\n")
    config.flush()
    os.fsync(config.fileno())
PY
```

If you copied the empty placeholder from `.env.example`, remove just that empty line before using the example. Recreate the bot container through your normal deployment process. Keep the same key across deployments. A wrong key or corrupt file makes personal recaps unavailable. Restore the correct key and check volume access before restarting. Do not replace the file with empty data or restore deleted opt-ins from old backups. There is no recovery from the aggregate report.

One bot writer owns `wrapped-accounts/accounts.enc` beside the settings file. On Linux use directory mode `0700` and file mode `0600`. Keep this directory outside public storage and exclude it from routine log exports and backups. Linky encrypts a keyed account reference, opt-in date and yearly counters. It stores no Discord IDs, links, event history, platforms, messages, servers or channels in this file. The limit is 10,000 accounts and 8 MiB. Counts flush every 30 seconds and on shutdown. Consent and deletion wait for a successful save.

Linky keeps the current and previous UTC years. Opting in creates a first year even with zero activity. Once that year and the last year of activity have both expired, Linky removes the account. An active account keeps its original opt-in date. If you roll back to a version without this feature, collection and automated cleanup pause. Preserve access to deletion requests and return to a supported version promptly.

### Help a user erase their recap

When someone cannot use the Discord command, verify ownership of the Discord account and their request to erase both years through your private support process. Prefer the in-app confirmation whenever possible. Never request a Discord token or password. The following maintenance procedure accepts one verified Discord ID through hidden input. It does not print a recap or reveal enrollment. Keep the ID out of command arguments, tickets, recordings and logs.

Schedule a short interruption. Check that the running service, Compose project, current image, volume and key match and no deployment or other writer can run during maintenance. From the deployed project directory, use Bash with the current Compose project name (here `linky`). This stops the only writer before using the same account removal path as the bot. The exit trap starts the service again.

```bash
(
  set +x
  set -eu
  unset account confirm
  read -r -s -p 'Verified Discord account ID ' account
  echo
  [[ $account =~ ^[1-9][0-9]{16,19}$ ]] || exit 1
  read -r -s -p 'Repeat verified ID ' confirm
  echo
  [[ $account == "$confirm" ]] || exit 1
  trap 'docker compose -p linky start linky' EXIT
  docker compose -p linky stop linky
  builtin printf '%s' "$account" | docker compose -p linky run --rm --no-deps -T linky node -e '
    const fs = require("node:fs")
    const { dirname, join } = require("node:path")
    const { PersonalWrapped } = require("./dist/services/PersonalWrapped")
    async function erase() {
      const id = fs.readFileSync(0, "utf8")
      const key = process.env.PERSONAL_WRAPPED_KEY?.trim()
      const root = dirname(process.env.LINK_SETTINGS_PATH?.trim() || "data/servers.json")
      const directory = join(root, "wrapped-accounts")
      if (!key || !fs.existsSync(join(directory, "accounts.enc"))) throw Error()
      const store = new PersonalWrapped({ key, directory })
      await store.ready
      const removed = await store.remove(id)
      if (!await store.close() || !removed) throw Error()
      console.log("Removal confirmed")
    }
    erase().catch(() => { console.error("Removal unconfirmed"); process.exitCode = 1 })
  '
)
```

Verify Linky is running and ready again, even on error. Confirm erasure to the verified requester only after **Removal confirmed**. On failure, check the key, access and disk space privately and retry the maintenance procedure. Do not edit the encrypted file by hand.

### Missing key or rollback

Unsetting the key after enrollment pauses collection, expiry and deletion. It leaves the encrypted file in place. Restore the original key promptly to resume cleanup and honor pending requests. If the key is permanently lost, treat the file as inaccessible personal data. Follow your incident process for disposing of the unusable file and any copies with the writer stopped. Do not introduce a new key over the existing file or recreate opt-ins without a fresh choice.

An older build without `slash.wrapped` rejects a daily snapshot containing `call.slash.wrapped`. It preserves the file but shows that date as unknown and cannot save more activity for that date. Keep the volume intact and return to a compatible version promptly. Mark the interruption as a gap. Earlier compatible dates remain readable.

## Overall usage

The private operator report shows which features people call, which platforms generate preview attempts and how deliveries turn out. The two headline measures are **feature calls** and **finalized preview attempts**. A single `/fix` can contribute to both.

The operator report reads only aggregate daily snapshots. It counts `slash.wrapped` but has no personal management buttons, year selections or account references. Managing Wrapped contributes nothing to a personal recap. Platform breakdowns exist only in the combined report.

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
