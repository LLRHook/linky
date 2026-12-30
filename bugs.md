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
