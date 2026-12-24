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
- **Repro / Notes:** Run VERIFICATION.md step 3.13. Failed the same way in the v1.2.1 run on 2026-12-21 and again on 2026-12-24 at 47eb9bb. Replace the URL with a stable Reddit image post and re-run the check from the bot network.
- **Found by:** protocol
- **Bump:** patch
- **Status:** fixed-pending-migration
- **Fix:** Reddit single-image fixture now points at r/pics haucpf, an all-time top post from 2020 that is unlikely to be deleted. The check passes 15 of 15 from the bot network.
- **Docs:** none
