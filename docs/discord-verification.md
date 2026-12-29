# Discord app verification

Updated 28 December 2026. Verification remains an owner task (FEAT-1796076300). Do not submit the old November draft unchanged. Review the current [Developer Terms](https://support-dev.discord.com/hc/en-us/articles/8562894815383-Discord-Developer-Terms-of-Service), [Developer Policy](https://support-dev.discord.com/hc/en-us/articles/8563934450327-Discord-Developer-Policy) and portal notices. Both documents display 6 June 2024 as their last update and 8 July 2024 as their effective date. The owner received the 75-server eligibility email on 30 November 2026.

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
| Privacy policy | Published at https://linkybot.dev/privacy. The 26 December version needs review against current report, provider, account-install and settings behavior. | linky-web `content/privacy.md`, [PR 70](https://github.com/LLRHook/linky-web/pull/70) (`0b30af1`) |
| Terms | Published at https://linkybot.dev/terms, reviewed 11 November 2026 with a 23 November footer. Reconcile dates and coverage. | linky-web `content/terms.md` |
| Support | Private operator email for violations, copyright, security and data requests. In-app reports for bugs. Use public issues only for sanitized examples. Check support arrangements separately for Discovery. | Terms, Privacy |
| Erome | Disabled for the hosted bot; self-hosted only. Keep it disabled for review and listing. | `docs/product-roadmap.md` |
| Owner steps | Identity verification, two-factor authentication and the submission itself are done by the owner in the portal. | Onboarding link in the email |

## Message Content justification (draft)

Discord's guide asks what the bot does with the data, why interactions cannot replace it, and how stored data is retained and protected, with screenshots or video of the feature. "My bot needs message content" is not accepted as a reason. Paste and adapt the answers below.

**What Linky does.** Linky fixes social-media links that Discord does not preview well (X, Instagram, TikTok, Bluesky, Reddit, Twitch clips, Facebook Reels, YouTube, LinkedIn, Truth Social and public articles). When a member posts a supported link in an enabled channel, Linky posts a working preview that credits the member, either as a reply or as a replacement of the original message.

**Why it needs message content.** Members paste links into ordinary conversation; they do not run a command first. To fix a link automatically, Linky has to find supported URLs in ordinary messages. Discord can deliver messages outside the enabled scope, as described below. Message content is also needed to:

- copy eligible surrounding text and attachments into a replacement in Replace mode,
- update a tracked reply when the member edits or deletes the source message,
- honour the per-message `!nolinky` opt-out,
- after a restart, fix links posted while the bot was offline, at most 50 messages per channel, no older than two minutes, in the 20 channels where it most recently saw a link.

**Why interactions cannot replace it.** Linky already offers the interaction route: `/fix link:`, the **Apps → Fix with Linky** message action and a user install that reads explicitly selected inputs only, including in private channels. These cover people who want to fix a link deliberately. The automatic feature exists so that a link posted in passing is readable for everyone else in the channel without the poster changing how they write; a command or context menu cannot do that, because nobody invokes it.

**Limits on access.** Discord can deliver accessible server messages before Linky filters them. The bot checks for candidate links and game results. Server and channel settings gate automatic fixes. Check existing operator allowlists separately. Otherwise a new installation needs Manage Server approval via `/setup`. Members can use `!nolinky` or `/autofix enabled:false` to bypass automatic fixing. Neither disables deliberate manual requests. There is no passive DM handler. In both installation contexts, users can explicitly request a fix or send a report.

**Data flows and storage.** Previews can send public identifiers, shared URLs and media requests to providers. Review [provider checks](provider-checks.md), redirects, translation and conditional relays for each enabled platform. Discord messages and attachments remain with Discord until removed. Linky uses transient caches, server settings including excluded roles and native-preview suppression, personal preferences, a restart checkpoint, repost ownership and cleanup records, private delivery diagnostics, an operator archive, logs, YouTube expiry records, older reply cleanup files and, where applicable, legacy server keys and media bindings. See [data contracts](DATA_CONTRACTS.md). Ownership normally lasts up to 30 days and private delivery details up to seven days. The archive excludes direct Discord IDs but shares attempt IDs with diagnostics. Some retry records and settings have no automatic expiry.

**Reports.** A person chooses to send a report. It can include identifiers, delivery details, the reporter’s own server text and attachment metadata, optional notes and screenshots. New reports about other authors, Linky reposts, forwards and private messages exclude message copies and extracted links. Delivery summaries exclude the attempt UUID and absolute start time. Exact command matching is lost on restart. Older reports can include them. Reports expire after 30 days and are removed on successful cleanup. The public policy describes possible access by automated coding tools and AI providers. Check actual access, authorizations, written provider terms and training restrictions before making statements about use. See [problem reports](problem-reports.md).

**Security evidence needed.** The bot writes private files on a host volume. File modes and container isolation do not establish encryption at rest. Verify storage, logs, snapshots, backups, key separation and restore procedures. Review administrator access, incident notification, data correction and erasure including processor copies, international transfers and content rights. Record evidence before making any assurance.

**Before submission.** Verify both installation links, exact command audiences and the Member and Message Content intent switches. Confirm permissions in a controlled server, an account-only server, a DM and a group DM. Check notification, consent, restricted-media, private reporting and removal behavior. Verify that operator allowlists still have authorization. Compare all disclosures with the published pages after review. Keep sensitive data and private messages out of evidence.

**Evidence to attach.** A short video in a test server: an admin runs `/setup` and enables a channel; a member posts an Instagram or X link; Linky replies with a credited preview in Reply mode, then follows an edit. Demonstrate Replace separately on a disposable message. Show how `/autofix enabled:false` stops subsequent automatic fixes. Use a test server cleared for publication, with no real members or messages.

## Privacy policy gaps (30 November 2026)

As of 30 November 2026, the public policy matched the stored-data contracts in `docs/DATA_CONTRACTS.md` except for three items, filed as BUG-1796076300:

- `reposts-permission.json` (ENT-005) records when a registered replacement first lost permission, keyed by message ID, for a 24-hour grace period. The policy did not mention it.
- The optional `/prompt` coding-request integration (ENT-014, [Discord coding requests](discord-prompt.md)) was not mentioned. It is off by default and limited to operator-approved servers. The missing disclosure was that, if any server is approved on the hosted bot, the request text becomes public GitHub input processed by OpenAI, and `prompt-jobs.json` keeps server and requester IDs for 14 days after completion.
- The saved-settings list omitted the Erome channel preference (`eromeChannels`).

**Resolution (2026-12-03):** All three omissions were fixed in [linky-web PR 70](https://github.com/LLRHook/linky-web/pull/70) (`0b30af1`) and verified live on 2026-12-01. BUG-1796076300 was migrated to `CHANGELOG.md` under `v1.1.1` during the 2026-12-03 V&V (`7be293e`). That review compared the earlier site and bot versions. Recheck today’s disclosures against the behavior described above. This policy resolution does not indicate that Discord verification has been submitted; FEAT-1796076300 remains open.

## After verification

The App Directory listing is a separate, optional step. It needs Discovery Status, a Community support server, a current description and tags, and approved media. The private copy in linky-web `docs/content/discord-profile.md` dates from September and describes three platforms; refresh it from the current README before use. Enable Discovery only after the owner reviews the final preview.
