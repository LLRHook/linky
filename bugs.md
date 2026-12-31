# Linky — Bug Tracker

Active work only. Format and rules: [`.cycle/TRACKERS.md`](.cycle/TRACKERS.md). Write with `python .cycle/trackers.py`, never by hand. Shipped and closed entries are removed; their record is `CHANGELOG.md`, Jira, and `python .cycle/trackers.py show <id>`.

## Open

### [BUG-1798324377] Message commands do not answer on a poll outside Linky's servers
- [x] **Severity:** high
- **Area:** commands, dependencies
- **File(s):** package.json, package-lock.json, tests/bot.test.ts
- **Observation:** With discord.js 14.28.1, Fix with Linky and Report to Linky fail before reaching Linky when the chosen message is a poll in a channel Linky cannot see. discord.js reads the poll's channel ID from a channel it does not have.
- **Expected:** Both commands answer on any message, including a poll, in any server or direct message.
- **Req:** none (reliability of existing commands)
- **Depends on:** none
- **Repro / Notes:** tests/bot.test.ts sends both commands through the real discord.js interaction handler with a poll and no cached channel. discord.js 14.29.0 fixes the poll constructor (discordjs/discord.js #11708).
- **Found by:** build
- **Class:** reliability
- **Bump:** patch
- **Assignee:** Victor Ivanov
- **Status:** fixed-pending-migration
- **Fix:** Upgraded discord.js to 14.29.0, which no longer needs the poll's channel. A test sends both message commands through the real discord.js handler.
- **Docs:** none

### [BUG-1798331478] Reply quotes show leftover brackets from masked links
- [x] **Severity:** low
- **Area:** replies, presentation
- **File(s):** src/services/ReplyContext.ts, tests/social-links.test.ts
- **Observation:** When a reply is reposted, the quoted line hides link addresses but keeps the Markdown around them. A masked link reads [words]([link]), and a preview that is only a cut-off masked link reads [[link]]([link]...
- **Expected:** The quote shows a masked link's words. A preview that holds only links is skipped for the next readable preview text, then for Shared a link.
- **Req:** none (reply excerpt readability)
- **Depends on:** none
- **Repro / Notes:** tests/social-links.test.ts, 'a reply quote shows a masked link as its words, never as leftover brackets'.
- **Found by:** user
- **Class:** presentation
- **Bump:** patch
- **Status:** fixed-pending-migration
- **Fix:** Reply quotes replace a masked link, whole or cut off, with its words, treat blank or punctuation-only words as a plain link, and skip preview text that holds only links.
- **Docs:** none

### [BUG-1798353278] Links in post text are replaced by [link]
- [x] **Severity:** med
- **Area:** bot
- **File(s):** src/services/LinkedIn.ts, src/services/TruthSocial.ts, src/services/Mastodon.ts, src/services/Pixiv.ts, src/services/YouTubeCommunity.ts, src/services/ArticlePreview.ts
- **Observation:** LinkedIn, Truth Social, Mastodon, Pixiv, YouTube community and article cards replace every address in the text with the word [link], so the reader cannot see or open it.
- **Expected:** Addresses in post text show as short working links, as in X posts.
- **Req:** SOC-FR-032
- **Depends on:** none
- **Repro / Notes:** tests/post-text.test.ts and the text tests of each platform.
- **Found by:** user
- **Class:** functional
- **Bump:** patch
- **Assignee:** Victor Ivanov
- **Status:** fixed-pending-migration
- **Fix:** src/services/PostText.ts renders the words of a linked post with each address as a short working link and never cuts one in half; LinkedIn, Truth Social, Mastodon, Pixiv, YouTube community and article cards use it instead of replacing addresses with [link]. Names and titles show the address as its site. Tests: tests/post-text.test.ts and the tests of each platform.
- **Docs:** docs/article-previews.md, docs/srs/social.md, docs/ARCHITECTURE.md

### [BUG-1798616117] Leetify feed post links get no match card
- [x] **Severity:** med
- **Area:** articles, leetify
- **File(s):** src/services/Leetify.ts, tests/leetify.test.ts
- **Observation:** A feed post shared from Leetify's home page, https://leetify.com/home/feed/cs/MATCH/USER, gets no scoreboard card. Linky recognized only /public/match-details/ID and /app/match-details/ID links.
- **Expected:** A Counter-Strike feed post shows the scoreboard card of its match.
- **Req:** SOC-FR-042
- **Depends on:** none
- **Repro / Notes:** tests/leetify.test.ts, 'a feed post becomes the card of its match, and the user ID is not sent'.
- **Found by:** user
- **Class:** presentation
- **Bump:** patch
- **Status:** fixed-pending-migration
- **Fix:** Linky reads the match ID from Counter-Strike feed post links and shows that match's card. The user ID in the link is ignored and not sent.
- **Docs:** README.md, docs/article-previews.md, docs/provider-checks.md

### [BUG-1798486556] A top X reply of only a photo or GIF shows just the poster's handle
- [x] **Severity:** med
- **Area:** replies, presentation
- **File(s):** src/services/XReplies.ts, src/services/TopComment.ts, src/services/TweetPanel.ts, src/services/SocialLinkService.ts, src/commands/fix.ts, src/commands/fixMedia.ts
- **Observation:** When the most liked X reply holds only a photo or a GIF, the top reply line shows the handle of the post's author as its text, and the media is missing. FxTwitter returns the addressed handle with nothing after it, which the handle removal did not match, and reply media was never read.
- **Expected:** The top reply shows its writer and its photos or GIF. The addressed handle is never shown as its text.
- **Req:** RPL-FR-006, RPL-FR-014, RPL-FR-024
- **Depends on:** none
- **Repro / Notes:** https://x.com/hieywieyneue/status/2137307508695879867 with /settings replies:true. tests/x-replies.test.ts, 'a reply of only photos or a GIF keeps them and never shows the handle it answers'.
- **Found by:** user
- **Class:** presentation
- **Bump:** patch
- **Status:** fixed-pending-migration
- **Fix:** The handles before a reply's words are removed even when nothing follows them. A reply's photos and GIFs from X's media hosts, up to four, are shown under its writer, with or without text; a GIF uses its gif.fxtwitter.com address.
- **Docs:** README.md, docs/srs/replies.md, docs/media-blocks.md

### [BUG-1798486910] GIFs in X posts are shown as videos
- [x] **Severity:** med
- **Area:** presentation, media
- **File(s):** src/services/TweetPanel.ts, src/services/SocialLinkService.ts, src/commands/fix.ts
- **Observation:** X keeps a GIF only as a silent MP4 under video.twimg.com/tweet_video. The post block puts that file in its gallery, so Discord draws a video with player controls instead of a looping GIF.
- **Expected:** A GIF in an X post is shown as a GIF.
- **Req:** SOC-FR-010
- **Depends on:** none
- **Repro / Notes:** https://x.com/glogni/status/2137400919788822925. tests/tweet-panel.test.ts, 'an X GIF is shown as a real GIF and is ready only when Discord loaded an image'.
- **Found by:** user
- **Class:** presentation
- **Bump:** patch
- **Status:** fixed-pending-migration
- **Fix:** The block shows an X GIF at its gif.fxtwitter.com address, a real GIF. If Discord cannot load it, the block is edited to X's MP4 before the native card is tried.
- **Docs:** README.md, docs/media-blocks.md, docs/srs/social.md

### [BUG-1798513260] Reports and setup lack accessible privacy controls and minimize too little data
- [x] **Severity:** high
- **Area:** commands, privacy
- **File(s):** src/commands/help.ts, src/commands/setupPanel.ts, src/commands/report.ts, src/services/ReportStore.ts, docs/discord-verification.md
- **Observation:** No in-app privacy or modification link. Reports copy other authors and forwards, cache pending messages until another report and ignore failed expiry deletes.
- **Expected:** Make choices and contacts explicit, minimize reports, enforce user and time boundaries and surface cleanup failures.
- **Req:** none (Discord Developer Policy and Developer Terms review, FEAT-1796076300)
- **Depends on:** none
- **Repro / Notes:** Open a report on a forwarded post or inspect the help and expiry flows.
- **Found by:** audit
- **Class:** privacy and safety
- **Bump:** patch
- **Status:** fixed-pending-migration
- **Fix:** Bind expiring sessions to reporters, limit copying to their own original guild text and attachment metadata, expose privacy and support, and surface cleanup failures.
- **Docs:** docs/problem-reports.md, docs/discord-verification.md, docs/srs/commands.md, docs/DATA_CONTRACTS.md, VERIFICATION.md

### [BUG-1798513261] Manual fixes can use the wrong send permission without a cached channel
- [x] **Severity:** high
- **Area:** commands, privacy
- **File(s):** src/commands/fix.ts, tests/manual-fix.test.ts
- **Observation:** With an account install and uncached thread, Send Messages alone allows a public response.
- **Expected:** Use a private response unless send access is established.
- **Req:** none (Discord Developer Policy and Developer Terms review, FEAT-1796076300)
- **Depends on:** none
- **Repro / Notes:** Run both manual commands without cached channel data and only the regular send bit.
- **Found by:** audit
- **Class:** privacy and safety
- **Bump:** patch
- **Status:** fixed-pending-migration
- **Fix:** Require both possible send permissions for a public guild response when the channel type is unavailable. Preserve existing DM and media-only behavior.
- **Docs:** docs/srs/commands.md, docs/discord-verification.md

### [BUG-1798513262] Preview fallbacks can override explicit content restrictions
- [x] **Severity:** high
- **Area:** safety, previews
- **File(s):** src/services/EromeDelivery.ts, src/services/BlueskyPost.ts, src/services/ArticlePreview.ts, src/services/TruthSocial.ts
- **Observation:** Legacy Erome all bypasses channel restrictions. Labelled Bluesky and Truth content can reach preview fallbacks. Adult page ratings are ignored.
- **Expected:** Respect explicit safety signals across lookups and restrict Erome to age-restricted channels.
- **Req:** none (Discord Developer Policy and Developer Terms review, FEAT-1796076300)
- **Depends on:** none
- **Repro / Notes:** Test labelled provider data and the legacy all setting in a regular channel.
- **Found by:** audit
- **Class:** privacy and safety
- **Bump:** patch
- **Status:** fixed-pending-migration
- **Fix:** Require an age-restricted server channel for Erome, respect Truth Social restrictions and adult page ratings, withhold uncertain Bluesky previews and preserve edited refreshes with a tracked Retry notice when checks fail.
- **Docs:** README.md, docs/delivery-reliability.md, docs/provider-checks.md, docs/erome-previews.md, docs/article-previews.md, docs/srs/social.md

### [BUG-1798513263] Leetify setup solicits API credentials in Discord
- [x] **Severity:** high
- **Area:** commands, privacy
- **File(s):** src/commands/leetify.ts, src/services/LeetifyKeys.ts, src/commands/diagnose.ts
- **Observation:** The private panel invites members to submit account credentials in a modal.
- **Expected:** Offer status and legacy removal only. Refuse stale entry points without reading credentials.
- **Req:** none (Discord Developer Policy and Developer Terms review, FEAT-1796076300)
- **Depends on:** none
- **Repro / Notes:** Inspect the manager panel and submit a stale form with synthetic input.
- **Found by:** audit
- **Class:** privacy and safety
- **Bump:** patch
- **Status:** fixed-pending-migration
- **Fix:** Remove Discord key entry and validation, refuse stale forms without reading fields, preserve configured and legacy access and removal, and correct command advice.
- **Docs:** docs/leetify-setup.md, docs/self-hosting.md, docs/DATA_CONTRACTS.md, VERIFICATION.md

### [BUG-1798514972] Archiving a report during a final update can duplicate its ID and strand late notes
- [x] **Severity:** high
- **Area:** reports, privacy
- **File(s):** src/services/ReportStore.ts, tests/report-retention.test.ts, docs/problem-reports.md
- **Observation:** Moving open to done immediately before the atomic JSON write can recreate the same ID in open and acknowledge a note absent from the archive. Reusing an image name can overwrite archived bytes.
- **Expected:** Respect atomic no-overwrite moves, protect archived images, refuse late edits and give new reports a fresh ID when needed.
- **Req:** none (report data integrity, BUG-1798513260)
- **Depends on:** none
- **Repro / Notes:** Move a synthetic report immediately before or after its final JSON write, including with an existing screenshot.
- **Found by:** panel-review
- **Class:** privacy and safety
- **Bump:** patch
- **Status:** fixed-pending-migration
- **Fix:** Reconcile the open file with the no-overwrite archive after publication. Use fresh image slots, keep committed files, refuse stale details and retry duplicates as new reports.
- **Docs:** docs/problem-reports.md

### [BUG-1798517271] Exclude Discord identifiers from structured operational logs
- [x] **Severity:** med
- **Area:** privacy, operations
- **File(s):** src/logger.ts, tests/logger.test.ts
- **Observation:** Delivery logs and child bindings retain Discord snowflakes through size-based rotation even when only an error code or outcome is needed.
- **Expected:** Omit structured Discord identifiers from direct log entries and child bindings while preserving finite errors and provider observations.
- **Req:** OPS-FR-031
- **Depends on:** none
- **Repro / Notes:** Emit a synthetic Discord error with source, replacement, channel and guild IDs through production Pino and inspect stdout.
- **Found by:** audit
- **Class:** privacy and safety
- **Bump:** patch
- **Status:** fixed-pending-migration
- **Fix:** Omit structured top-level delivery and allowlist identifiers at the logger and emit configuration counts at startup. Preserve finite codes and provider labels. Covered by logger and bot startup fixtures.
- **Docs:** docs/self-hosting.md, docs/operator-reliability.md, docs/srs/ops.md

### [BUG-1798517272] Attach only exact, current delivery summaries to problem reports
- [x] **Severity:** high
- **Area:** privacy, reports
- **File(s):** src/services/DeliveryDiagnostics.ts, src/commands/report.ts, src/commands/fix.ts, src/bot.ts
- **Observation:** A report on an unrelated post can pick up a nearby manual request, carry its UUID and start time and reuse expired diagnostics before the next sweep.
- **Expected:** Require matching source and channel or a Linky command interaction with the right actor and channel. Omit attempt UUIDs and start times, honor retention at lookup and skip expired restart backfill.
- **Req:** CMD-FR-025
- **Depends on:** none
- **Repro / Notes:** Run a manual fix and report a different message in the same channel and minute. Test isolated synthetic records only.
- **Found by:** audit
- **Class:** privacy and safety
- **Bump:** patch
- **Status:** fixed-pending-migration
- **Fix:** Associate manual deliveries through live command metadata, never a timestamp guess. Scope automatic deliveries to the source and channel. Prune before reporting and restart backfill. Omit UUID and absolute start time from new summaries. Covered by delivery diagnostics, manual fix, report and dispatch tests.
- **Docs:** docs/problem-reports.md, docs/operator-reliability.md, docs/discord-verification.md, docs/DATA_CONTRACTS.md

### [BUG-1798756637] Updating the global /fix command can leave a cached Discord command unusable
- [x] **Severity:** high
- **Area:** commands, reliability
- **File(s):** src/commands/register.ts, src/commands/CommandComparison.ts, src/bot.ts, ops/prompt-candidate.mjs, tests/command-sync.test.ts, tests/command-comparison.test.ts, tests/prompt-candidate.test.mjs
- **Observation:** After the Wrapped release, Discord rejected an older /fix before dispatching it to Linky. Both startup and the CLI also submit the entire global list on every run without checking for changes.
- **Expected:** Preserve the currently published /fix and message shortcut, detect future contract changes in review, leave matching commands untouched, and explain the cached-command fallback.
- **Req:** CMD-IR-001, OPS-FR-034
- **Depends on:** none
- **Repro / Notes:** A global schema change triggers Discord version checks on older clients. Unchanged command versions stayed stable across the release. A redundant PUT is unnecessary, but eliminating it alone cannot refresh a stale client. Exercise the registration and recovery paths offline.
- **Found by:** user
- **Class:** reliability
- **Bump:** patch
- **Assignee:** Victor Ivanov
- **Status:** fixed-pending-migration
- **Fix:** Startup and the CLI compare global commands before writing, confirm real updates and refuse malformed reads. Tests pin the published /fix, message shortcut and /wrapped contracts. Help explains Discord's pre-dispatch rejection and recovery.
- **Docs:** README.md, docs/self-hosting.md, docs/ARCHITECTURE.md, docs/DATA_CONTRACTS.md, docs/srs/commands.md

### [BUG-1798757317] Long server help can exceed Discord’s reply limit with Wrapped enabled
- [x] **Severity:** med
- **Area:** commands, reliability
- **File(s):** src/commands/help.ts, tests/settings-command.test.ts
- **Observation:** With Wrapped and translation enabled, whole-server replacement, all platforms and an operator restriction on Erome, the private /help response reaches 2,015 or 2,032 UTF-16 code units depending on top comments. Discord accepts at most 2,000.
- **Expected:** Deliver the full private help, including the fallback for outdated commands, for both top-comment settings within Discord's limit.
- **Req:** CMD-IR-001 (command recovery)
- **Depends on:** none
- **Repro / Notes:** The production baseline exceeded the limit for two of 32 tested combinations of mode, top comments, operator restriction, translation and Wrapped in a whole-server configuration. The existing longest-case test covered only permitted Erome.
- **Found by:** panel-review
- **Class:** reliability
- **Bump:** patch
- **Assignee:** Victor Ivanov
- **Status:** fixed-pending-migration
- **Fix:** Shortened the server reply while keeping recovery, privacy, operator restrictions, permissions and preview settings. All 32 tested combinations now fit. The longest was 1,892 UTF-16 code units.
- **Docs:** README.md, docs/srs/commands.md
