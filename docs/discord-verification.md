# Discord app verification

Prepared 30 November 2026. On that day Discord emailed the owner that Linky had been added to 75 servers and was eligible for verification. This page records the rules that apply, Linky's current position, and a draft Message Content justification. It is preparation, not evidence that anything has been submitted; FEAT-1796076300 tracks the work. Recheck the live Developer Portal before acting: Discord's help-center pages refused automated access on 30 November, so the requirements below come from the email, the Developer Docs and the [dated growth research](growth-research-2026-09-17.md).

## Rules that apply

- **100-server cap.** The email states that verification is required for an app to join more than 100 servers. Verification also unlocks the App Directory and Premium Apps.
- **Privileged intents are now reviewed separately.** Discord's Developer Docs change log of 10 June 2026 ("Changes to Privileged Intent Access for Discord Apps") separated App Verification from privileged-intent review. An app must apply when the number of unique users who can see it across all its servers exceeds 10,000. Below that, intents are toggled in the portal without applying. Discord then gives 90 days to apply, the app keeps joining servers during review, and approved apps reapply every year. [Privileged intent review guide](https://docs.discord.com/developers/gateway/getting-started-with-privileged-intent-review).
- **Missing approval closes the connection.** An app that requests a privileged intent it is not configured or approved for is disconnected with close code 4014 ([Gateway](https://docs.discord.com/developers/events/gateway)). For Linky that would stop all processing, not only automatic fixing, until the intent is removed from `src/bot.ts` or approved.
- The older Gateway page still links verification at 100 servers to intent approval. The June change log is newer. Follow whatever the portal shows for the Linky application.

## Linky's position

| Item | Current state | Evidence |
|---|---|---|
| Privileged intents | Message Content only. Guilds and Guild Messages are not privileged. No Server Members or Presence intent. | `src/bot.ts` client intents |
| Unique-user count | Unknown in the repository. Check the Bot page in the portal for a privileged-intent notice and its 90-day date. | Developer Portal |
| Privacy policy | Published at https://linkybot.dev/privacy. All three omissions from the 30 November audit are resolved; verified live on 2026-12-01 (see the dated resolution below). | linky-web `content/privacy.md`, [PR 70](https://github.com/LLRHook/linky-web/pull/70) (`0b30af1`) |
| Terms | Published at https://linkybot.dev/terms, reviewed 11 November 2026. | linky-web `content/terms.md` |
| Support | Email and GitHub issues. The App Directory also needs a Community-enabled support server, which does not exist yet. | Terms, Privacy |
| Erome | Disabled for the hosted bot; self-hosted only. Keep it disabled for review and listing. | `docs/product-roadmap.md` |
| Owner steps | Identity verification, two-factor authentication and the submission itself are done by the owner in the portal. | Onboarding link in the email |

## Message Content justification (draft)

Discord's guide asks what the bot does with the data, why interactions cannot replace it, and how stored data is retained and protected, with screenshots or video of the feature. "My bot needs message content" is not accepted as a reason. Paste and adapt the answers below.

**What Linky does.** Linky fixes social-media links that Discord does not preview well (X, Instagram, TikTok, Bluesky, Reddit, Twitch clips, Facebook Reels, YouTube, LinkedIn, Truth Social and public articles). When a member posts a supported link in a channel a server admin has enabled, Linky posts a working preview that credits the member, either as a reply or as a replacement of the original message.

**Why it needs message content.** Members paste links into ordinary conversation; they do not run a command first. To fix a link automatically, Linky has to read the text of new messages in the enabled channels and find the supported URL. Message content is also needed to:

- copy the member's surrounding text and attachments into the replacement in Replace mode, so nothing is lost when the original is removed;
- keep the preview in step when the member edits or deletes the source message;
- honour the per-message `!nolinky` opt-out;
- after a restart, fix links posted while the bot was offline, at most 50 messages per channel, no older than two minutes, in the 20 channels where it most recently saw a link.

**Why interactions cannot replace it.** Linky already offers the interaction route: `/fix link:`, the **Apps → Fix with Linky** message action and a user install that never reads conversations. These cover people who want to fix a link deliberately. The automatic feature exists so that a link posted in passing is readable for everyone else in the channel without the poster changing how they write; a command or context menu cannot do that, because nobody invokes it.

**Limits on what is read.** New servers stay inactive until an admin enables Linky in the private `/setup` panel; admins choose the channels. Members can stop automatic fixing of their own messages with `/autofix enabled:false`. Linky ignores bot and webhook messages and does not process DMs automatically.

**Storage and retention.** Message text is processed in memory and discarded, with one exception a person must start: when someone reports a message with **Apps → Report to Linky**, a copy of that message, its delivery timings, and any details and screenshots they add are kept for 30 days so the operator can fix the problem. Otherwise the stored files hold settings and identifiers only: server settings; member opt-outs (server and user ID pairs); a repost journal of message, channel, server and author IDs whose ownership records expire after 30 days; a seven-day delivery history with IDs, timings and fixed outcomes; and an operator reliability archive with no Discord IDs, kept up to 30 days. Since 15 September 2026, error logs record only error types and codes, not message bodies. Previews Linky posts remain ordinary Discord messages until removed. Nothing is sold, shared for advertising, used for model training or sent to an analytics stream. Retention details are in the [privacy policy](https://linkybot.dev/privacy).

**Security.** The bot runs as one container on a single Hostinger server. Its data stays on that server's volume; the reliability archive is not exposed over HTTP. Credentials are held in the deployment environment, not in the repository. The source is public at https://github.com/LLRHook/linky.

**Evidence to attach.** A short video in a test server: an admin runs `/setup` and enables a channel; a member posts an Instagram or X link; Linky replaces it with a credited preview; the member edits the source and the preview follows; `/autofix enabled:false` stops it. Use a test server cleared for publication, with no real members or messages.

## Privacy policy gaps (30 November 2026)

As of 30 November 2026, the public policy matched the stored-data contracts in `docs/DATA_CONTRACTS.md` except for three items, filed as BUG-1796076300:

- `reposts-permission.json` (ENT-005) records when a registered replacement first lost permission, keyed by message ID, for a 24-hour grace period. The policy did not mention it.
- The optional `/prompt` coding-request integration (ENT-014, [Discord coding requests](discord-prompt.md)) was not mentioned. It is off by default and limited to operator-approved servers. The missing disclosure was that, if any server is approved on the hosted bot, the request text becomes public GitHub input processed by OpenAI, and `prompt-jobs.json` keeps server and requester IDs for 14 days after completion.
- The saved-settings list omitted the Erome channel preference (`eromeChannels`).

**Resolution (2026-12-03):** All three omissions were fixed in [linky-web PR 70](https://github.com/LLRHook/linky-web/pull/70) (`0b30af1`) and verified live on 2026-12-01. BUG-1796076300 was migrated to `CHANGELOG.md` under `v1.1.1` during the 2026-12-03 V&V (`7be293e`). The audit above is historical; none of these three omissions remains open. This policy resolution does not indicate that Discord verification has been submitted; FEAT-1796076300 remains open.

## After verification

The App Directory listing is a separate, optional step. It needs Discovery Status, a Community support server, a current description and tags, and approved media. The private copy in linky-web `docs/content/discord-profile.md` dates from September and describes three platforms; refresh it from the current README before use. Enable Discovery only after the owner reviews the final preview.
