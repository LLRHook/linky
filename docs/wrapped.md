# Linky Wrapped

## Your recap in Discord

**In a server, `/wrapped` posts your year-end card to that channel.** Anyone who can see the channel can see who shared it and your request and preview counts from across Linky. Only you can request your own card. Linky never broadcasts recaps automatically.

| What you want | What to do |
| --- | --- |
| Share a year-end recap here | Run `/wrapped`. In December it picks the current UTC year. From January through November it picks last year. |
| Choose a year | Use `/wrapped year:2027` during 2027 or 2028. Only the current and previous UTC years are available. |
| Review your counts privately | Use `/wrapped private:true`. Add **year** to select another year. You can choose **Share here** to post the exact card shown in your preview. |
| Skip one fix | Set `skip_wrapped:true` on `/fix`. Your fix still works without starting a recap or counting that request and its previews. Later button presses count separately if Wrapped is on. |
| Keep counting off | Use `/wrapped off:true`. If counting is already on, confirm deletion first. |

### What counts

The first time you run a labeled `/fix` or `/wrapped`, Linky starts personal counting by default. Your first `/fix` counts. Running `/wrapped` starts future counts and never adds to your own totals. A server install, a link in chat or **Apps → Fix with Linky** alone does not start a recap. There is no backfill.

Your recap counts slash commands, message actions, buttons, menu selections and form submissions wherever you use Linky. One request can start multiple preview attempts. Each attempt counts in the UTC year it finishes, including retries. A confirmed delivery tells you Linky delivered a preview. It cannot establish that someone watched. Automatic attempts go to the post author. Explicit fixes, shared Retry and album button attempts go to the person who requested them. An attempt must start and finish under the same active record. Downtime and unsaved batches can leave gaps.

### Share or remove a card

From 1 December UTC you can share the year so far. A completed year stays shareable throughout the next year. For example, you can share 2027 from 1 December 2027 through 31 December 2028 UTC.

- You and Linky need permission to post. A user-only install also needs the server to allow public replies from external apps. Sharing omits your start date, links, settings, interests and server details.
- DMs, group DMs, restricted channels, current-year views before December, empty years and errors stay private. A missing year remains unknown. Linky never substitutes activity from another year.
- Use **Remove card** on a public post to take it down. Linky checks that you shared it using Discord's message information. This still works if you turn counting off. If the button is unavailable, ask a moderator. People may have copied the post.

Private controls work once, in the same place, for up to five minutes. Opening another view, crossing the UTC year boundary or restarting the bot expires them.

### Stop counting

Run `/wrapped off:true` or open `/wrapped private:true` and choose **Stop & delete**. If you have a recap, select **Confirm stop & delete**. Wait for a private confirmation. Linky removes the start date and both years of counts. It keeps only an encrypted, keyed off preference. Using `/fix` or `/wrapped` again respects that choice. **Restart my Wrapped** starts fresh. Anonymous totals, operational records, other settings and shared cards stay separate.

For complete removal including the off preference, [contact the operator](https://linkybot.dev/privacy#your-choices-and-requests). A future labeled command can then start a new recap. If an earlier version erased your entire account record, Linky has no earlier off preference. Use `/wrapped off:true` to record it. If saving fails, skip personal counting on fixes until you can confirm the off choice. Retry the off command or contact the operator. Read the [privacy notice](https://linkybot.dev/privacy#personal-wrapped).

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

If you copied the empty placeholder from `.env.example`, remove just that empty line before using the example. Recreate the bot container through your normal deployment process. Keep the same key across deployments. A wrong key or corrupt file makes personal recaps unavailable. Restore the correct key and check volume access before restarting. Do not replace the file with empty data or restore erased accounts from old backups. There is no recovery from the aggregate report.

One bot writer owns `wrapped-accounts/accounts.enc` beside the settings file. On Linux use directory mode `0700` and file mode `0600`. Keep this directory outside public storage and exclude it from routine log exports and backups. Linky encrypts each keyed account reference with either a start date and yearly counters or only an off preference. It stores no Discord IDs, links, event history, platforms, messages, servers or channels in this file. The limit is 10,000 entries including off preferences and 8 MiB. A full store refuses new entries without evicting existing users. Existing users can still stop or restart. The first labeled command and subsequent counts flush every 30 seconds and on shutdown. Explicit stop, restart and erasure wait for a successful save. A failed write may leave changes unconfirmed. Keep the writer running so it can retry.

Linky keeps the current and previous UTC years. Starting a recap creates an initial year even with no activity. When the initial year and the last year of activity have both expired, Linky removes that active record. Off preferences have no dates or counters and persist until an explicit restart or verified full removal.

### Help a user erase their recap

Verify account ownership privately. Confirm whether the person wants to **stay off** after deleting both years or to **erase everything** including the off preference. Explain that full removal allows a new recap on a later labeled command. Prefer the in-app confirmation for staying off. Never request a Discord token or password. The following maintenance procedure accepts one verified Discord ID through hidden input. It does not print a recap or reveal enrollment. Keep the ID out of command arguments, tickets, recordings and logs.

Schedule a short interruption. Check that the running service, Compose project, current image, volume and key match and no deployment or other writer can run during maintenance. From the deployed project directory, use Bash with the current Compose project name (here `linky`). This example stops the only writer and performs **full erasure**. For a request to **stay off**, replace `store.remove(id)` with `store.stop(id)` in the snippet. The exit trap starts the service again.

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

The current reader accepts existing active records without any migration or new key. Earlier versions that lack off preferences reject a snapshot with a stopped record and suspend personal counting. Keep that file intact during rollback. Never convert an off preference to absence to make a rollback work. Return to a supported version promptly to keep deletions and cleanup available.

Unsetting the key after enrollment pauses collection, expiry and deletion. It leaves the encrypted file in place. Restore the original key promptly to resume cleanup and honor pending requests. If the key is permanently lost, treat the file as inaccessible personal data. Follow your incident process for disposing of the unusable file and any copies with the writer stopped. Do not introduce a new key over the existing file or recreate prior records from logs.

An older build without `slash.wrapped` rejects a daily snapshot containing `call.slash.wrapped`. It preserves the file but shows that date as unknown and cannot save more activity for that date. Keep the volume intact and return to a compatible version promptly. Mark the interruption as a gap. Earlier compatible dates remain readable.

## Overall usage

The private operator report shows which features people call, which platforms generate preview attempts and how deliveries turn out. The two headline measures are **feature calls** and **finalized preview attempts**. A single `/fix` can contribute to both.

The operator report reads only aggregate daily snapshots. It counts `slash.wrapped` and `slash.fix` but contains no personal settings, Wrapped buttons, year selections or account references. A skipped fix still adds to anonymous totals like any other fix. Managing, sharing or removing Wrapped contributes nothing to a personal recap. Platform breakdowns exist only in the combined report.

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
