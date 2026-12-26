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
