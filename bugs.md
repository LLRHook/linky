# Linky — Bug Tracker

Active work only. Format and rules: [`.cycle/TRACKERS.md`](.cycle/TRACKERS.md). Write with `python .cycle/trackers.py`, never by hand. Shipped and closed entries are removed; their record is `CHANGELOG.md`, Jira, and `python .cycle/trackers.py show <id>`.

## Open

### [BUG-1798142772] Provider check fixture reddit 1wkbubh points at a deleted post
- [x] **Severity:** low
- **Area:** providers, tests
- **File(s):** `ops/preview-corpus.json`
- **Observation:** `provider-metadata-check.mjs` exits 1 from the bot network with 14 of 15 fixtures met. The only miss is `https://www.reddit.com/r/aww/comments/1wkbubh/`, which expects an image and gets `media=none`. The post was deleted on Reddit (author and body read `[deleted]`), so no preview service can return its image.
- **Expected:** Every fixture names a post that is still up, so a nonzero exit means a provider problem.
- **Req:** none (verification fixture)
- **Depends on:** none
- **Repro / Notes:** Run VERIFICATION.md step 3.13. Failed the same way in the v1.2.1 run on 2026-12-21 and again on 2026-12-24 at a4b6e06. Replace the URL with a stable Reddit image post and re-run the check from the bot network.
- **Found by:** protocol
- **Bump:** patch
- **Status:** fixed-pending-migration
- **Fix:** Reddit single-image fixture now points at r/pics haucpf, an all-time top post from 2020 that is unlikely to be deleted. The check passes 15 of 15 from the bot network.
- **Docs:** none

### [BUG-1798145277] Top comment appears above text-only posts
- [x] **Severity:** med
- **Area:** previews
- **File(s):** `src/services/SocialLinkService.ts`, `src/commands/fix.ts`, `src/services/TweetPanel.ts`, `src/services/BlueskyPanel.ts`
- **Observation:** With `/settings replies:true`, a text-only X or Bluesky post, or a LinkedIn card, shows its top comment above the post, next to a raw fixer link. The comment is appended to the message text, and Discord draws every preview below that text.
- **Expected:** The comment comes after the post it answers.
- **Req:** RPL-FR-024, SOC-FR-010
- **Depends on:** none
- **Repro / Notes:** Share `https://x.com/i/status/2136158601731301700` alone in a server with replies on. Automated: `tests/tweet-panel.test.ts` (an automatic block of An English text post. shows the top reply last, in its final edit only).
- **Found by:** user
- **Class:** output correctness
- **Bump:** minor
- **Assignee:** Victor Ivanov
- **Status:** fixed-pending-migration
- **Fix:** Text-only X and Bluesky posts use the same block as photo posts, so the comment comes last. A LinkedIn comment goes at the end of the card's text, and an X or Bluesky post kept as a native card gets none. YouTube is unchanged. Replies to a Linky block now quote its post.
- **Docs:** README.md, docs/media-blocks.md, docs/provider-checks.md, docs/article-previews.md, docs/DATA_CONTRACTS.md, docs/srs/social.md, docs/srs/replies.md

### [BUG-1798157754] A quote post's block does not say whose media it shows
- [x] **Severity:** low
- **Area:** previews
- **File(s):** `src/services/TweetPanel.ts`, `src/services/BlueskyPanel.ts`
- **Observation:** An X or Bluesky block with a quoted post collects every photo, GIF and video in one gallery under both texts, so a reader cannot tell which of the two people posted it.
- **Expected:** Each person's media follows their own text.
- **Req:** SOC-FR-010, SOC-FR-017
- **Depends on:** none
- **Repro / Notes:** Share a post that quotes another post where only one of them has a GIF. Automated: `tests/tweet-panel.test.ts` (with a quote, each person's media follows their own words).
- **Found by:** user
- **Class:** output correctness
- **Bump:** patch
- **Assignee:** Victor Ivanov
- **Status:** fixed-pending-migration
- **Fix:** Each person's media sits in its own gallery right after their text: the poster's before the quote, the quoted person's after it.
- **Docs:** README.md, docs/media-blocks.md, docs/srs/social.md

### [BUG-1798273633] Article and Leetify cards still credit the sharer above the card
- [x] **Severity:** low
- **Area:** previews
- **File(s):** `src/services/SocialLinkService.ts`, `src/services/ArticlePosts.ts`, `src/services/ReplyContext.ts`
- **Observation:** A lone Leetify, article or other authored card shows the Shared by line and the bare link above the card, while X, Bluesky and Instagram blocks name the sharer on a button right of Remove.
- **Expected:** Only the sharer's own words stay above a lone authored card, and the disabled button right of Remove names the sharer. A reply keeps its credit line.
- **Req:** CORE-FR-018
- **Depends on:** none
- **Repro / Notes:** Post a lone Leetify match link in Replace mode.
- **Found by:** user
- **Class:** output correctness
- **Bump:** patch
- **Assignee:** Victor Ivanov
- **Status:** fixed-pending-migration
- **Fix:** A lone authored card shows only the sharer's own words above it and names them on the disabled button right of Remove. A reply keeps its credit line.
- **Docs:** README.md, docs/article-previews.md, docs/media-blocks.md, docs/srs/core.md

### [BUG-1798319941] Reddit text posts show a cut-off title and raw Markdown links
- [x] **Severity:** med
- **Area:** previews
- **File(s):** `src/services/RedditPost.ts`, `src/services/SocialLinkService.ts`, `src/commands/fix.ts`, `src/services/ReplyContext.ts`, `src/bot.ts`
- **Observation:** The vxReddit card of a Reddit text post shows its title cut off at three dots and its body as raw Markdown, with links such as `[address](address)` ending mid-address.
- **Expected:** A lone Reddit text or link post shows the author and community, the whole title and the text with working links. Any failure keeps the vxReddit card.
- **Req:** SOC-FR-043
- **Depends on:** none
- **Repro / Notes:** Post https://www.reddit.com/r/CreditCards/comments/1yt3uix/amex_ceo_called_waffle_house_monkey_house_said/ in Replace mode.
- **Found by:** user
- **Class:** output correctness
- **Bump:** patch
- **Assignee:** Victor Ivanov
- **Status:** fixed-pending-migration
- **Fix:** After the vxReddit card is confirmed, the final edit redraws a lone text or link post as one Linky block with the whole title and working links. Any failure keeps the card.
- **Docs:** README.md, docs/ARCHITECTURE.md, docs/DATA_CONTRACTS.md, docs/media-blocks.md, docs/provider-checks.md, docs/srs/social.md
