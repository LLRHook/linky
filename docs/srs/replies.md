# Replies requirements — Linky

Related: [SRS index](../SRS.md). ADOPT baseline `7a2c0ff`, 2026-11-26.

Reply threads were replaced by one top comment inside the post (FEAT-1797985544); requirements about creating threads are Deprecated and keep their text for history.

Delivery is conservatively Implemented from source inspection; tests cited here are verification targets, not fresh execution or a new V&V claim. Open-ticket requirements are Proposed.

## 3. Requirements

### 3.1 Functions

#### RPL-FR-001 — Thread control eligibility
The system shall offer reply-thread controls only for confirmed eligible single-post server outputs when replies are enabled.

- Priority: Should
- Rationale: Thread control eligibility supports bounded, reviewable replies behavior.
- Source: README.md / Replies and comments: "Replies are off by default"; src/services/ReplyThreads.ts; src/services/SocialLinkService.ts; src/commands/fix.ts
- Verification: Inspection
- Status: Deprecated (FEAT-1797985544, replaced by RPL-FR-024); reply threads are no longer created
- Delivery: Removed
- Delivery evidence: README.md / Replies and comments: "Replies are off by default"; src/services/ReplyThreads.ts; src/services/SocialLinkService.ts; src/commands/fix.ts
- UI: Discord — confirmed post controls
- Acceptance:
  - Given replies enabled, when a confirmed single X or unlabelled Bluesky post has a positive provider reply count in a server text or announcement channel, then Replies (N) is offered, including public server manual previews; multi-link outputs, DMs, personal contexts, threads, forum/media and voice/stage channels have no control.
- Traces: ENT-001, API-017, API-018, CMP-058, CMP-068

#### RPL-FR-002 — Authorize every click
The system shall validate current reply-thread authorization before opening replies.

- Priority: Should
- Rationale: Authorize every click supports bounded, reviewable replies behavior.
- Source: src/services/ReplyThreads.ts handle; README.md / Replies and comments: "Create Public Threads and Send Messages in Threads"
- Verification: Inspection
- Status: Deprecated (FEAT-1797985544, replaced by RPL-FR-027); reply threads are no longer created
- Delivery: Removed
- Delivery evidence: src/services/ReplyThreads.ts handle; README.md / Replies and comments: "Create Public Threads and Send Messages in Threads"
- UI: Discord — private control response
- Acceptance:
  - Given a clicked control, when authorization fails, then a private unavailable response is returned; when either required permission is missing, then the private response names it and no thread is created.
- Traces: API-016, API-017, API-018, API-019, EVT-005, CMP-058

#### RPL-FR-003 — Existing threads and moderator decisions
The system shall reuse existing thread links without refreshing or paging copied replies.

- Priority: Should
- Rationale: Existing threads and moderator decisions supports bounded, reviewable replies behavior.
- Source: src/services/ReplyThreads.ts open; README.md / Replies and comments: "Existing threads are linked again"
- Verification: Inspection
- Status: Deprecated (FEAT-1797985544, replaced by RPL-FR-027); reply threads are no longer created
- Delivery: Removed
- Delivery evidence: src/services/ReplyThreads.ts open; README.md / Replies and comments: "Existing threads are linked again"
- UI: Discord — private thread link
- Acceptance:
  - Given a thread is archived, locked, owned by another actor or nonempty, when clicked again, then its URL is returned without repopulation; given recorded creation with a missing thread, when clicked, then removed is reported rather than recreating it.
- Traces: ENT-006, API-017, CMP-058, CMP-056

#### RPL-FR-004 — Serialize creation
The system shall coalesce simultaneous opens for one parent into one creation flight.

- Priority: Should
- Rationale: Serialize creation supports bounded, reviewable replies behavior.
- Source: src/services/ReplyThreads.ts handle/open
- Verification: Inspection
- Status: Deprecated (FEAT-1797985544); reply threads are no longer created
- Delivery: Removed
- Delivery evidence: src/services/ReplyThreads.ts handle/open
- UI: Discord — private thread result
- Acceptance:
  - Given overlapping clicks for one parent, when creation is pending, then they share the same flight; given cleanup starts during a lookup, when publication resumes, then no new pages are started after the removal gate. (derived, confirm)
- Traces: API-017, CMP-058

#### RPL-FR-005 — Create and populate
The system shall create an eligible new public thread only after obtaining at least one usable reply and reserving its parent history.

- Priority: Should
- Rationale: Create and populate supports bounded, reviewable replies behavior.
- Source: src/services/ReplyThreads.ts open; README.md / Replies and comments
- Verification: Inspection
- Status: Deprecated (FEAT-1797985544, replaced by RPL-FR-024); reply threads are no longer created
- Delivery: Removed
- Delivery evidence: src/services/ReplyThreads.ts open; README.md / Replies and comments
- UI: Discord — public replies thread
- Acceptance:
  - Given usable replies and successful history reservation, when creation proceeds, then a thread with a control-character-free name of at most 100 characters and 1,440-minute autoarchive is populated; given no usable replies, when clicked, then a private no-replies notice appears and no thread is created.
- Traces: ENT-006, API-016, API-017, API-018, API-019, CMP-058, CMP-056

#### RPL-FR-006 — X selection
The system shall choose the most liked usable direct X reply, newest on a tie.

- Priority: Should
- Rationale: X selection supports one bounded, reviewable top comment.
- Source: src/services/XReplies.ts; README.md / Top comment
- Verification: Inspection
- Status: Approved
- Delivery: Implemented
- Delivery evidence: src/services/XReplies.ts; README.md / Top comment
- UI: Discord — X replies thread
- Acceptance:
  - Given one conversation page, when parsed, then the anchor ID must match, and replies that are malformed, not direct, sensitive, without likes, by the poster, or without both text after their leading handles and photos or GIFs on X's media hosts are skipped; given none left, then no comment is shown.
- Traces: API-037, CMP-077

- Tickets: FEAT-1795541460

#### RPL-FR-007 — Bluesky selection
The system shall choose the most liked usable direct Bluesky reply, newest on a tie.

- Priority: Should
- Rationale: Bluesky selection supports one bounded, reviewable top comment.
- Source: src/services/BlueskyReplies.ts; README.md / Top comment
- Verification: Inspection
- Status: Approved
- Delivery: Implemented
- Delivery evidence: src/services/BlueskyReplies.ts; README.md / Top comment
- UI: Discord — Bluesky replies thread
- Acceptance:
  - Given an AppView response, when parsed, then anchor identity, direct parent and DID identity must match, and hidden, blocked, unavailable, labelled, unliked and own replies are skipped; ties use the earlier of author creation and indexing time.
- Traces: API-040, CMP-011

- Tickets: FEAT-1795541461

#### RPL-FR-008 — YouTube comments eligibility
The system shall offer Comments (N) only when the single-video comments gate passes.

- Priority: Should
- Rationale: YouTube comments eligibility supports bounded, reviewable replies behavior.
- Source: src/services/YouTubeReplyTarget.ts; src/services/YouTubeStats.ts; README.md / Replies and comments
- Verification: Inspection
- Status: Deprecated (FEAT-1797985544, replaced by RPL-FR-028); reply threads are no longer created
- Delivery: Removed
- Delivery evidence: src/services/YouTubeReplyTarget.ts; src/services/YouTubeStats.ts; README.md / Replies and comments
- UI: Discord — YouTube Comments control
- Acceptance:
  - Given preview-only or counts-only mode, missing key or nonpositive count, when controls are prepared, then no thread control is offered; given a valid click, when resolved, then its exact count comes from the bot control and its count time from that message creation timestamp.
- Traces: ENT-008, API-016, CMP-083, CMP-084

#### RPL-FR-009 — YouTube relevance page
The system shall copy up to 25 top-level comments for the requested YouTube video in provider relevance order.

- Priority: Should
- Rationale: YouTube relevance page supports bounded, reviewable replies behavior.
- Source: src/services/YouTubeComments.ts; README.md / Replies and comments: "1 YouTube Data API quota unit"
- Verification: Inspection
- Status: Deprecated (FEAT-1797985544, replaced by RPL-FR-028); reply threads are no longer created
- Delivery: Removed
- Delivery evidence: src/services/YouTubeComments.ts; README.md / Replies and comments: "1 YouTube Data API quota unit"
- UI: Discord — YouTube comments thread
- Acceptance:
  - Given an uncached comments request, when sent, then it requests commentThreads snippet with relevance, maxResults 25 and plainText for that video at one quota unit; mismatched video identities and invalid entries are omitted, and Open video links the video rather than a comment permalink.
- Traces: API-041, API-016, CMP-079, CMP-083, CMP-058
- Tickets: FEAT-1795541462

#### RPL-FR-010 — LinkedIn control gate
The system shall offer LinkedIn Comments (N) only when the confirmed single card has a positive visible count and at least one usable comment from its own preparation.

- Priority: Should
- Rationale: LinkedIn control gate supports bounded, reviewable replies behavior.
- Source: docs/article-previews.md / LinkedIn comments threads: "N is the count displayed on the card"; src/services/LinkedInComments.ts
- Verification: Inspection
- Status: Deprecated (FEAT-1797985544, replaced by RPL-FR-024); reply threads are no longer created
- Delivery: Removed
- Delivery evidence: docs/article-previews.md / LinkedIn comments threads: "N is the count displayed on the card"; src/services/LinkedInComments.ts
- UI: Discord — LinkedIn Comments control
- Acceptance:
  - Given a confirmed eligible card, when preparing its control, then N retains the card count including compact notation; zero, unknown, mismatched-page or missing usable comments produce no button.
- Traces: API-019, API-048, CMP-038, CMP-058

#### RPL-FR-011 — LinkedIn selection
The system shall choose the most liked usable comment of the matching signed-out LinkedIn page, first in page order on a tie.

- Priority: Should
- Rationale: LinkedIn selection supports one bounded, reviewable top comment.
- Source: src/services/LinkedInComments.ts; docs/article-previews.md / LinkedIn top comment
- Verification: Inspection
- Status: Approved
- Delivery: Implemented
- Delivery evidence: src/services/LinkedInComments.ts; docs/article-previews.md / LinkedIn top comment
- UI: Discord — LinkedIn comments thread
- Acceptance:
  - Given matching VideoObject or SocialMediaPosting JSON-LD, when read for the card, then creator or author respectively supplies a Person name with valid text and likes; other entries are skipped, no second page is requested and the card is unchanged.
- Traces: API-048, CMP-038, CMP-006

- Tickets: FEAT-1795544485

#### RPL-FR-012 — LinkedIn click lookup isolation
The system shall resolve LinkedIn comments from the canonical post represented in the clicked owned output using an independent comments lookup.

- Priority: Should
- Rationale: LinkedIn click lookup isolation supports bounded, reviewable replies behavior.
- Source: docs/article-previews.md / LinkedIn comments threads: "Refreshes never write to, shorten, or evict the card cache"; src/services/ArticlePreview.ts comments; src/services/LinkedInComments.ts linkedInCommentsUrl
- Verification: Inspection
- Status: Deprecated (FEAT-1797985544, replaced by RPL-FR-011); reply threads are no longer created
- Delivery: Removed
- Delivery evidence: docs/article-previews.md / LinkedIn comments threads: "Refreshes never write to, shorten, or evict the card cache"; src/services/ArticlePreview.ts comments; src/services/LinkedInComments.ts linkedInCommentsUrl
- UI: Discord — private comments result
- Acceptance:
  - Given cached opted-in preparation, when comments are requested, then its bounded comment page or authoritative null can be reused without copying media bytes; given a miss, when admitted, then one head-only canonical posts GET is used without downloading media or consuming ordinary preview admission; failures, empty/mismatched pages and refused budget give a private no-comments notice.
- Traces: API-048, API-019, CMP-006, CMP-038, CMP-058

#### RPL-FR-013 — Counts and ranking disclosure
The system shall label copied-thread headers with the documented provider sample context.

- Priority: Should
- Rationale: Counts and ranking disclosure supports bounded, reviewable replies behavior.
- Source: src/services/ReplyThreads.ts replyThreadPayloads; README.md / Replies and comments; docs/article-previews.md / LinkedIn comments threads
- Verification: Inspection
- Status: Deprecated (FEAT-1797985544, replaced by RPL-FR-024); reply threads are no longer created
- Delivery: Removed
- Delivery evidence: src/services/ReplyThreads.ts replyThreadPayloads; README.md / Replies and comments; docs/article-previews.md / LinkedIn comments threads
- UI: Discord — thread header
- Acceptance:
  - Given X, Bluesky or LinkedIn data, when rendered, then N is provider total, r is returned entries, m is invalid/hidden entries and shown is retained entries; given YouTube data, then the header shows shown, published total, message count time and relevance order; these are one provider-page samples, not completeness or quality scores.
  - Given empty or invalid data, when clicked, then no thread is created; ranking uses raw likes with newest ties only for X/Bluesky, no minimum sample beyond one usable entry, no comparative baseline or statistical noise filter, and no sustained live-status claim.
- Traces: API-016, API-017, API-018, API-019, CMP-058

#### RPL-FR-014 — Comment text presentation
The system shall make provider names and comment text inert before showing them.

- Priority: Should
- Rationale: Comment text presentation supports one bounded, reviewable top comment.
- Source: src/services/ReplyText.ts; src/services/TopComment.ts
- Verification: Inspection
- Status: Approved
- Delivery: Implemented
- Delivery evidence: src/services/ReplyText.ts; src/services/TopComment.ts
- UI: Discord — copied comment pages
- Acceptance:
  - Given provider prose, when shown, then Markdown and mentions are escaped, addresses become [link], the text is at most 200 serialized characters and the name at most 60 on two lines; a translated X reply carries a sanitized source-language label (at most 40 serialized characters) on the first line; a comment that is empty or only addresses is not shown, unless it is an X reply with photos or a GIF, which shows its writer's line alone without a translation label.
- Traces: CMP-057, CMP-109

#### RPL-FR-015 — Reply media presentation
The system shall include only approved provider avatar and image or poster addresses in copied reply pages.

- Priority: Should
- Rationale: Reply media presentation supports bounded, reviewable replies behavior.
- Source: src/services/ReplyThreads.ts replyMediaUrl/replyThreadPayloads; README.md / Replies and comments
- Verification: Inspection
- Status: Deprecated (FEAT-1797985544); reply threads are no longer created
- Delivery: Removed
- Delivery evidence: src/services/ReplyThreads.ts replyMediaUrl/replyThreadPayloads; README.md / Replies and comments
- UI: Discord — reply galleries
- Acceptance:
  - Given media, when rendered, then at most four valid items per reply and an approved avatar are handed to Discord media proxy without Linky fetching or uploading bytes; absent or rejected media is labelled media not shown with available source navigation.
- Traces: API-035, CMP-058

#### RPL-FR-016 — Private failure states
The system shall return private actionable thread-open failures without publishing an empty thread.

- Priority: Should
- Rationale: Private failure states supports bounded, reviewable replies behavior.
- Source: src/services/ReplyThreads.ts handle/open; src/services/BlueskyReplies.ts
- Verification: Inspection
- Status: Deprecated (FEAT-1797985544, replaced by RPL-FR-026); reply threads are no longer created
- Delivery: Removed
- Delivery evidence: src/services/ReplyThreads.ts handle/open; src/services/BlueskyReplies.ts
- UI: Discord — private errors
- Acceptance:
  - Given oversize Bluesky replies, when requested, then too-many-replies is reported privately; given removed parent, active-thread limit, permission denial, creation refusal or transient failure, when handled, then the corresponding private explanation or try-again notice is returned.
- Traces: API-016, API-017, API-018, API-019, CMP-058, CMP-011

#### RPL-FR-017 — Copied-page cleanup
The system shall remove only marked Linky reply pages from the matching bot-owned thread on related preview removal, retry or source change.

- Priority: Should
- Rationale: Copied-page cleanup supports bounded, reviewable replies behavior.
- Source: src/services/ReplyThreads.ts cleanup; src/bot.ts; tests/reply-cleanup.test.ts; README.md / Replies and comments
- Verification: Inspection
- Status: Approved
- Delivery: Implemented
- Delivery evidence: src/services/ReplyThreads.ts cleanup; src/bot.ts; tests/reply-cleanup.test.ts; README.md / Replies and comments
- UI: Discord — cleaned thread
- Acceptance:
  - Given cleanup for a parent, when the thread guild, channel and owner match, then marked bot Default/Reply pages are removed, members and other previews remain, and the thread is named Replies removed and archived where Discord permits; terminal access/permission failures do not block parent removal and can leave pages or thread state unchanged; pagination advances from the greatest fetched snowflake and old pages use individual deletion.
- Traces: ENT-007, EVT-002, EVT-003, EVT-004, CMP-058, CMP-054, CMP-002

#### RPL-FR-018 — Durable manual cleanup
The system shall persist manual thread-cleanup intent before removing a parent that may have a reply thread.

- Priority: Should
- Rationale: Durable manual cleanup supports bounded, reviewable replies behavior.
- Source: docs/self-hosting.md / Cleanup of old reply threads; src/bot.ts; src/services/ReplyCleanupJournal.ts
- Verification: Inspection
- Status: Approved
- Delivery: Implemented
- Delivery evidence: docs/self-hosting.md / Cleanup of old reply threads; src/bot.ts; src/services/ReplyCleanupJournal.ts
- UI: Discord — Remove and private failure
- Acceptance:
  - Given a parent needing cleanup, when reservation fails, then the parent remains and the requester receives a private failure; given pending deletion, then its reservation is held against sweeps until settlement, and failed transient cleanup stays queued; outputs without a thread flag, history entry or pending cleanup bypass reservation.
  - Given automatic cleanup after parent deletion fails transiently, when transferred to the independent journal, then only cleanup IDs transfer and Retry can regenerate; a refused transfer retains the registry remove intent for its next sweep, while manual/gateway jobs can drop new intent at full capacity.
  - Given single/bulk deletion events, when cached thread evidence or a history entry for a cached manual output exists, then cleanup is queued after ownership checks; no retrospective scan of missing offline-deleted parents is promised.
- Traces: ENT-007, API-012, CMP-054, CMP-002

#### RPL-FR-019 — YouTube expiry integration
The system shall clean copied YouTube comments through the existing expiry cleanup hook.

- Priority: Should
- Rationale: YouTube expiry integration supports bounded, reviewable replies behavior.
- Source: README.md / Replies and comments; src/services/YouTubeStats.ts; src/bot.ts
- Verification: Inspection
- Status: Approved
- Delivery: Implemented
- Delivery evidence: README.md / Replies and comments; src/services/YouTubeStats.ts; src/bot.ts
- UI: none (background)
- Acceptance:
  - Given controls reach 24-hour expiry and thread evidence is available, when expiry cleanup runs, then the shown comment is removed with the controls and copied comments are cleaned while member messages remain; transient cleanup retries retire after more than seven days past expiry, and missing offline-deleted parents or lost access can leave pages.
- Traces: ENT-008, API-016, CMP-084, CMP-058, CMP-002

#### RPL-FR-020 — Creation history recovery
The system shall retain durable parent creation decisions across restarts before attempting Discord thread creation.

- Priority: Should
- Rationale: Creation history recovery supports bounded, reviewable replies behavior.
- Source: src/services/ReplyCreationHistory.ts; src/services/ReplyThreads.ts; docs/self-hosting.md / Cleanup of old reply threads
- Verification: Inspection
- Status: Deprecated (FEAT-1797985544); reply threads are no longer created
- Delivery: Removed
- Delivery evidence: src/services/ReplyCreationHistory.ts; src/services/ReplyThreads.ts; docs/self-hosting.md / Cleanup of old reply threads
- UI: none (background)
- Acceptance:
  - Given known creation but a missing thread, when retried after restart, then creation is refused; given a definitive Discord 4xx creation refusal other than existing-thread reconciliation cases, then intent is cleared, while ambiguous transport/5xx retains it; failed clear drops in-memory evidence but can remain on disk until the next successful write.
- Traces: ENT-006, CMP-056, CMP-058

#### RPL-FR-021 — Mutation guard evidence
The system shall prove the listed surviving reply-thread guard mutations with named baseline, mutation and restoration results.

- Priority: Could
- Rationale: Mutation guard evidence supports bounded, reviewable replies behavior.
- Source: features.md FEAT-1795575314 "Acceptance criteria
- Verification: Inspection
- Status: Proposed
- Delivery: Not started
- UI: none (refactor)
- Acceptance:
  - Given every listed X, Bluesky, YouTube, shared and LinkedIn mutant, when validation is recorded, then original passes, mutation causes a named assertion failure and restored code passes; inapplicable/equivalent mutations abstain with reasons rather than counting as kills.
- Traces: CMP-058, CMP-011, CMP-038, CMP-002
- Tickets: FEAT-1795575314

#### RPL-FR-024 — Top comment display
The system shall show one available top comment for a confirmed eligible preview when enabled. YouTube details in DMs are private.

- Priority: Should
- Rationale: Top comment display supports one bounded, reviewable top comment.
- Source: src/services/TopComment.ts; src/services/SocialLinkService.ts; src/commands/fix.ts; src/commands/fixMedia.ts; README.md / Top comment
- Verification: Test
- Status: Approved
- Delivery: Implemented
- Delivery evidence: src/services/TopComment.ts; src/services/SocialLinkService.ts; src/commands/fix.ts; src/commands/fixMedia.ts; README.md / Top comment
- UI: Discord — line under the post
- Acceptance:
  - With replies enabled for a single X, Bluesky or LinkedIn post, include an available eligible reply after the content, with up to four X reply photos or GIFs. When X translation is enabled for the request, translate a non-English X reply with readable text into English with a small source-language label; withhold the reply if the status lookup marks it sensitive, and fall back to the original reply text when translation is unavailable. Multiple posts, native X or Bluesky fallbacks and full cards or blocks omit it.
  - For one server YouTube video, show an available comment above the native player only with tracked cleanup and the configured display. In DMs show a private video snapshot under the caller’s display preferences.
- Traces: ENT-001, API-037, API-040, API-041, API-048, CMP-109, CMP-068

#### RPL-FR-025 — Off means no lookup
The system shall skip X and Bluesky reply lookups when replies are off. Absent preferences mean off in servers and on in DMs.

- Priority: Should
- Rationale: Off means no lookup supports one bounded, reviewable top comment.
- Source: src/services/SocialLinkService.ts; src/commands/fix.ts
- Verification: Test
- Status: Approved
- Delivery: Implemented
- Delivery evidence: src/services/SocialLinkService.ts; src/commands/fix.ts
- UI: none (background)
- Acceptance:
  - Given replies disabled for the request or unset in a server, when a post is delivered, then no X conversation or Bluesky reply request is sent and the published payloads equal those without the feature.
- Traces: ENT-001, API-037, API-040, CMP-109, CMP-068

#### RPL-FR-026 — Optional enrichment
The system shall publish and keep a post regardless of its comment lookup.

- Priority: Should
- Rationale: Optional enrichment supports one bounded, reviewable top comment.
- Source: src/services/TopComment.ts; src/commands/fixMedia.ts
- Verification: Test
- Status: Approved
- Delivery: Implemented
- Delivery evidence: src/services/TopComment.ts; src/commands/fixMedia.ts
- UI: none (background)
- Acceptance:
  - Given a lookup that fails, returns nothing or takes over 1.5 seconds after confirmation (4 seconds when X translation is enabled for a lone X post, keeping an already-fetched untranslated X reply if only its translation is still pending), when controls are added, then the post is complete without waiting further; given Discord refuses the edit adding a comment to a manual block, then the confirmed block remains.
- Traces: CMP-109

#### RPL-FR-027 — Retired reply buttons
The system shall answer reply and comment buttons of earlier posts privately without opening a thread.

- Priority: Should
- Rationale: Retired reply buttons supports one bounded, reviewable top comment.
- Source: src/services/ReplyThreads.ts handle
- Verification: Test
- Status: Approved
- Delivery: Implemented
- Delivery evidence: src/services/ReplyThreads.ts handle
- UI: Discord — private control response
- Acceptance:
  - Given a Replies or Comments button on an earlier post, when clicked, then a private notice explains the change and no provider or thread request is made.
- Traces: API-016, API-017, API-018, API-019, CMP-058

#### RPL-FR-028 — YouTube comment retention
The system shall show a YouTube comment only while its expiry record exists.

- Priority: Should
- Rationale: YouTube comment retention supports one bounded, reviewable top comment.
- Source: src/services/SocialLinkService.ts; src/services/YouTubeStats.ts
- Verification: Test
- Status: Approved
- Delivery: Implemented
- Delivery evidence: src/services/SocialLinkService.ts; src/services/YouTubeStats.ts
- UI: Discord — line under the post
- Acceptance:
  - Given one video, counts-and-comment display and a saved expiry record, when controls are added, then the relevance-first comment is shown; given 24 hours pass, then it is removed with the controls and a refused edit is retried as in RPL-FR-019.
- Traces: ENT-008, API-041, CMP-109, CMP-084

### 3.2 Performance requirements

#### RPL-NFR-001 — Creation admission limits
The system shall bound new reply-thread admission per user and channel.

- Priority: Should
- Rationale: Creation admission limits supports bounded, reviewable replies behavior.
- Source: src/services/ReplyThreads.ts open
- Verification: Inspection
- Status: Deprecated (FEAT-1797985544); reply threads are no longer created
- Delivery: Removed
- Delivery evidence: src/services/ReplyThreads.ts open
- Measure: 10-second user cooldown; three new admissions/channel/60 seconds; 10,000 active user keys and channel keys each.
- Acceptance:
  - Given new creation, when one user retries inside ten seconds or a channel reaches three creations in sixty seconds, then try again in a minute is returned; reuse of existing threads does not consume new-thread cooldown. (derived, confirm)
- Traces: CMP-058

#### RPL-NFR-002 — Reply lookup bounds
The system shall bound reply lookup time, bytes, memory and concurrency.

- Priority: Should
- Rationale: Reply lookup bounds supports one bounded, reviewable top comment.
- Source: src/services/XReplies.ts; src/services/BlueskyReplies.ts
- Verification: Inspection
- Status: Approved
- Delivery: Implemented
- Delivery evidence: src/services/XReplies.ts; src/services/BlueskyReplies.ts
- Measure: Each lookup cache: at most 100 entries and eight in-flight requests; endpoint byte/deadline bounds as stated.
- Acceptance:
  - Given uncached lookups, when limits apply, then X uses five seconds and 256 KiB for conversations and 3.5 seconds and 256 KiB (at most two requests on a cold cache) for non-English reply translation, and Bluesky uses five seconds and 1 MiB, each bounded to eight in flight and 100 remembered; answers reuse for five minutes, failures for thirty seconds, with same-post requests coalesced and translated/untranslated callers isolated.
- Traces: API-037, API-040, CMP-077, CMP-011

#### RPL-NFR-003 — LinkedIn comments budgets
The system shall bound LinkedIn comments misses without changing normal preview capacity or cache retention.

- Priority: Should
- Rationale: LinkedIn comments budgets supports bounded, reviewable replies behavior.
- Source: src/services/ArticlePreview.ts comments; docs/article-previews.md / LinkedIn comments threads
- Verification: Inspection
- Status: Deprecated (FEAT-1797985544); reply threads are no longer created
- Delivery: Removed
- Delivery evidence: src/services/ArticlePreview.ts comments; docs/article-previews.md / LinkedIn comments threads
- Measure: Two in flight; ten new requests/minute; twenty pages; 512 KiB head-only; five-second request deadline.
- Acceptance:
  - Given no reusable card page, when comments are fetched, then the separate cache and admission limits apply; successes reuse five minutes and failures fifteen seconds; ordinary card processing retains its independent four-in-flight and thirty-per-minute budget.
- Traces: API-048, CMP-006

### 3.3 Usability requirements

#### RPL-NFR-004 — Message packing
The system shall pack copied reply pages within Discord component and text budgets.

- Priority: Should
- Rationale: Message packing supports bounded, reviewable replies behavior.
- Source: src/services/ReplyThreads.ts replyThreadPayloads; README.md / Replies and comments
- Verification: Inspection
- Status: Deprecated (FEAT-1797985544, replaced by RPL-FR-024); reply threads are no longer created
- Delivery: Removed
- Delivery evidence: src/services/ReplyThreads.ts replyThreadPayloads; README.md / Replies and comments
- Measure: At most 40 components and 3,800 counted text characters/message; four media items/reply.
- Acceptance:
  - Given a page, when packed, then header text counts toward the first message budget and each message contains at most ten comments with V2, suppressed embeds and quiet flags.
- Traces: API-035, CMP-058

### 3.4 Interface requirements

#### RPL-IR-001 — Provider identity boundaries
The system shall use provider-bound post identities for reply retrieval.

- Priority: Should
- Rationale: Provider identity boundaries supports bounded, reviewable replies behavior.
- Source: src/services/XReplies.ts; src/services/BlueskyReplies.ts; src/services/ArticlePreview.ts
- Verification: Inspection
- Status: Approved
- Delivery: Implemented
- Delivery evidence: src/services/XReplies.ts; src/services/BlueskyReplies.ts; src/services/ArticlePreview.ts
- Acceptance:
  - Given a malformed or mismatched identity, when resolved, then no comment is returned; Bluesky requests depth=1 and parentHeight=0, and no provider paging or nested-comment traversal occurs.
- Traces: API-037, API-040, API-048, CMP-011, CMP-038, CMP-077

### 3.5 Logical database requirements

#### RPL-FR-022 — Thread history reading
The system shall read the bounded history of earlier reply threads without changing it.

- Priority: Should
- Rationale: Thread history reading supports one bounded, reviewable top comment.
- Source: src/services/ReplyCreationHistory.ts; docs/self-hosting.md / Cleanup of old reply threads
- Verification: Inspection
- Status: Approved
- Delivery: Implemented
- Delivery evidence: src/services/ReplyCreationHistory.ts; docs/self-hosting.md / Cleanup of old reply threads
- UI: none (background)
- Acceptance:
  - Given history over 100,000 IDs or 2,400,002 bytes, malformed or unreadable, when loaded at startup, then a warning is logged, the file stays in place and old threads are found by their flag only; a missing file is normal.
- Traces: ENT-006, CMP-056

#### RPL-FR-023 — Cleanup journal retention
The system shall retain failed transient cleanup intent in the bounded independent reply cleanup journal.

- Priority: Should
- Rationale: Cleanup journal retention supports bounded, reviewable replies behavior.
- Source: src/services/ReplyCleanupJournal.ts; docs/self-hosting.md / Cleanup of old reply threads
- Verification: Inspection
- Status: Approved
- Delivery: Implemented
- Delivery evidence: src/services/ReplyCleanupJournal.ts; docs/self-hosting.md / Cleanup of old reply threads
- UI: none (background)
- Acceptance:
  - Given queued intent, when startup or the sixty-second sweep runs, then up to fifty entries are attempted from a rotating cursor and successful or terminal cleanup removes the entry; capacity is 10,000 ID-only entries, full queues warn/drop new intent, and malformed storage is quarantined with warnings.
- Traces: ENT-007, CMP-054

### 3.6 Design constraints

Product-wide request admission, timeout/redirect/byte limits, operator authentication boundaries, public access and mention parsing are owned by docs/srs/core.md CORE-CON-001 through CORE-CON-005; guarded article retrieval also references index TBD-S0-001. No duplicate constraint is defined here.

### 3.7 Software system attributes

#### 3.7.1 Reliability
Cleanup and failure behavior is specified above; product-wide reliability is in docs/srs/core.md.

#### 3.7.2 Availability
No area availability SLO is evidenced; see index TBD-S0-002.

#### 3.7.3 Security
See docs/srs/core.md CORE-CON-001 through CORE-CON-005 and CORE-NFR-007 for public destination admission and generated output.

#### 3.7.4 Maintainability
Verification targets include the owning unit and wiring tests; no additional maintainability percentage is adopted.

#### 3.7.5 Portability
Node and production platform configuration is owned by docs/srs/ops.md.

#### 3.7.6 Privacy and compliance
Old thread parents are ENT-006; durable cleanup intent is ENT-007. No provider comment text is saved in these stores. Successful provider caches are process-local. A shown X, Bluesky or LinkedIn comment stays with its post until that post is removed or regenerated; a YouTube comment leaves after 24 hours.

#### 3.7.7 Observability
Verification targets: tests/top-comment.test.ts, tests/x-replies.test.ts, tests/bluesky-replies.test.ts, tests/linkedin-comments.test.ts, tests/tweet-panel.test.ts, tests/bluesky-panel.test.ts, tests/social-links.test.ts, tests/bot.test.ts, tests/reply-threads.test.ts and tests/reply-cleanup.test.ts. No external compliance certification is claimed.


### 3.8 Supporting information

Setup/settings, permission diagnostics and invite changes are owned by docs/srs/commands.md. YouTube counts, Top comment and control expiry are owned by docs/srs/social.md; this file owns the comment shown in the post and cleanup of old threads. Core Remove/Retry and source reconciliation are owned by docs/srs/core.md.

## 5. Appendices

### 5.1 Traceability matrix

| Req | Priority | Delivery | Entities | APIs / Events | Components | Verification |
|---|---|---|---|---|---|---|
| `RPL-FR-001` | Should | Deprecated | ENT-001 | API-017, API-018 | CMP-058, CMP-068 | Inspection |
| `RPL-FR-002` | Should | Deprecated | — | API-016, API-017, API-018, API-019, EVT-005 | CMP-058 | Inspection |
| `RPL-FR-003` | Should | Deprecated | ENT-006 | API-017 | CMP-058, CMP-056 | Inspection |
| `RPL-FR-004` | Should | Deprecated | — | API-017 | CMP-058 | Inspection |
| `RPL-FR-005` | Should | Deprecated | ENT-006 | API-016, API-017, API-018, API-019 | CMP-058, CMP-056 | Inspection |
| `RPL-FR-006` | Should | Implemented | — | API-037 | CMP-077 | Inspection |
| `RPL-FR-007` | Should | Implemented | — | API-040 | CMP-011 | Inspection |
| `RPL-FR-008` | Should | Deprecated | ENT-008 | API-016 | CMP-083, CMP-084 | Inspection |
| `RPL-FR-009` | Should | Deprecated | — | API-041, API-016 | CMP-079, CMP-083, CMP-058 | Inspection |
| `RPL-FR-010` | Should | Deprecated | — | API-019, API-048 | CMP-038, CMP-058 | Inspection |
| `RPL-FR-011` | Should | Implemented | — | API-048 | CMP-038, CMP-006 | Inspection |
| `RPL-FR-012` | Should | Deprecated | — | API-048, API-019 | CMP-006, CMP-038, CMP-058 | Inspection |
| `RPL-FR-013` | Should | Deprecated | — | API-016, API-017, API-018, API-019 | CMP-058 | Inspection |
| `RPL-FR-014` | Should | Implemented | — | — | CMP-057, CMP-109 | Inspection |
| `RPL-FR-015` | Should | Deprecated | — | API-035 | CMP-058 | Inspection |
| `RPL-FR-016` | Should | Deprecated | — | API-016, API-017, API-018, API-019 | CMP-058, CMP-011 | Inspection |
| `RPL-FR-017` | Should | Implemented | ENT-007 | EVT-002, EVT-003, EVT-004 | CMP-058, CMP-054, CMP-002 | Inspection |
| `RPL-FR-018` | Should | Implemented | ENT-007 | API-012 | CMP-054, CMP-002 | Inspection |
| `RPL-FR-019` | Should | Implemented | ENT-008 | API-016 | CMP-084, CMP-058, CMP-002 | Inspection |
| `RPL-FR-020` | Should | Deprecated | ENT-006 | — | CMP-056, CMP-058 | Inspection |
| `RPL-FR-021` | Could | Not started | — | — | CMP-058, CMP-011, CMP-038, CMP-002 | Inspection |
| `RPL-NFR-001` | Should | Deprecated | — | — | CMP-058 | Inspection |
| `RPL-NFR-002` | Should | Implemented | — | API-037, API-040 | CMP-077, CMP-011 | Inspection |
| `RPL-NFR-003` | Should | Deprecated | — | API-048 | CMP-006 | Inspection |
| `RPL-NFR-004` | Should | Deprecated | — | API-035 | CMP-058 | Inspection |
| `RPL-IR-001` | Should | Implemented | — | API-037, API-040, API-048 | CMP-011, CMP-038, CMP-077 | Inspection |
| `RPL-FR-022` | Should | Implemented | ENT-006 | — | CMP-056 | Inspection |
| `RPL-FR-023` | Should | Implemented | ENT-007 | — | CMP-054 | Inspection |
| `RPL-FR-024` | Should | Implemented | ENT-001 | API-037, API-040, API-041, API-048 | CMP-109, CMP-068 | Test |
| `RPL-FR-025` | Should | Implemented | ENT-001 | API-037, API-040 | CMP-109, CMP-068 | Test |
| `RPL-FR-026` | Should | Implemented | — | — | CMP-109 | Test |
| `RPL-FR-027` | Should | Implemented | — | API-016, API-017, API-018, API-019 | CMP-058 | Test |
| `RPL-FR-028` | Should | Implemented | ENT-008 | API-041 | CMP-109, CMP-084 | Test |

## Revision history

| Rev | Date | Commit | Mode | Summary |
|---|---|---|---|---|
| 1 | 2026-11-26T15:42:58-05:00 | c2f0686a2c66 | ADOPT | Initial RPL-FR-001 through RPL-FR-023; RPL-NFR-001 through RPL-NFR-004; RPL-IR-001 |
| 2 | 2026-12-22 | FEAT-1797985544 | REVISION | Top comment replaces reply threads: RPL-FR-024 through RPL-FR-028 added; thread-creation requirements Deprecated |
| 3 | 2026-12-24 | BUG-1798145277 | REVISION | RPL-FR-024 places the comment after the post |
| 4 | 2026-12-24 | FEAT-1798159062 | REVISION | RPL-FR-024 divides the comment from an X or Bluesky post |
| 5 | 2026-12-24 | FEAT-1798160396 | REVISION | RPL-FR-024 returns to the comment without a divider |
| 6 | 2026-12-31 | FEAT-1798735581 | REVISION | Translate non-English X top replies when X translation is enabled (RPL-FR-014, RPL-FR-024, RPL-FR-026, RPL-NFR-002) |
