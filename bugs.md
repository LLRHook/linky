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
