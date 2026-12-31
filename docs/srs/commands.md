# Commands requirements — Linky

Related: [SRS index](../SRS.md) · [Data Contracts](../DATA_CONTRACTS.md) · [Architecture](../ARCHITECTURE.md).

ADOPT baseline `7a2c0ff`, 2026-11-26. Implemented means inspected code, not a new test execution or playback guarantee. Acceptance scenarios below are derived from cited behavior and await owner confirmation through the grouped area TBD returned to the index owner. Existing sources remain unchanged.

## 3.1 Functions

### CMD-FR-001 — Setup authorization
The system shall provide a private guild-installed /setup panel only to members with effective Manage Server permission.

- Priority: Must
- Rationale: Preserve the documented setup authorization behavior and failure boundary.
- Source: README.md §Add to Discord: “private setup card”; src/commands/setup.ts; src/commands/setupPanel.ts
- Verification: Inspection
- Status: Approved
- Delivery: Implemented (source: `src/commands/setup.ts`, `src/commands/setupPanel.ts`)
- UI: Discord — Setup authorization response and controls
- Acceptance:
  - Given a DM or member without Manage Server, when setup or its component is invoked, then a private denial appears and no choice changes. Given permitted access, when opened, then current-channel scope and Reply/Replace examples appear. (derived, confirm)
- Traces: ENT-001, API-002, API-009, API-010, CMP-093, CMP-094

### CMD-FR-002 — Explicit enablement
The system shall change automatic server enablement only through explicit setup enable/disable actions while retaining preferences and channel choices.

- Priority: Must
- Rationale: Preserve the documented explicit enablement behavior and failure boundary.
- Source: README.md §Add to Discord: “Changing preferences alone never enables a server”; src/commands/setup.ts; src/services/ServerSettings.ts; src/bot.ts
- Verification: Inspection
- Status: Approved
- Delivery: Implemented (source: `src/commands/setup.ts`, `src/services/ServerSettings.ts`, `src/bot.ts`)
- UI: Discord — Explicit enablement response and controls
- Acceptance:
  - Given a new unconfigured server, when Linky joins or choices change, then it remains inactive and sends no join message. Given enabled:true/false or Enable/Disable server, when saved, then enablement changes without clearing choices. (derived, confirm)
- Traces: ENT-001, API-002, API-010, CMP-093, CMP-065, CMP-002

### CMD-FR-003 — Autosaved setup choices
The system shall save valid setup mode, platform and channel selections automatically.

- Priority: Must
- Rationale: Preserve the documented autosaved setup choices behavior and failure boundary.
- Source: README.md §Add to Discord: “Menu selections save automatically”; src/commands/setupPanel.ts
- Verification: Inspection
- Status: Approved
- Delivery: Implemented (source: `src/commands/setupPanel.ts`)
- UI: Discord — Autosaved setup choices response and controls
- Acceptance:
  - Given a valid authorized choice, when selected, then it persists and refreshes the panel without a Save step or implicit server activation. Given failed persistence, when saving, then previous choices remain and actionable error guidance appears. (derived, confirm)
- Traces: ENT-001, API-009, CMP-094, CMP-065

### CMD-FR-004 — Channel selection
The system shall support up to 25 selected channels, an explicit empty scope and All channels with accessible parent-thread inheritance.

- Priority: Must
- Rationale: Preserve the documented channel selection behavior and failure boundary.
- Source: README.md §Add to Discord: “selected parent channels include their accessible threads”; src/commands/setupPanel.ts; src/services/ServerScope.ts
- Verification: Inspection
- Status: Approved
- Delivery: Implemented (source: `src/commands/setupPanel.ts`, `src/services/ServerScope.ts`)
- UI: Discord — Channel selection response and controls
- Acceptance:
  - Given no selected channels, when saved, then automatic scope is empty. Given All channels, when selected, then saved restrictions are removed within operator/server admission. Given a selected parent channel, when evaluating an accessible thread, then it inherits that scope; categories do not implicitly match descendants. (derived, confirm)
- Traces: ENT-001, API-009, API-010, CMP-094, CMP-064

### CMD-FR-005 — Readiness output
The system shall derive setup readiness from current effective channel scope, enabled platforms, sendability and required bot permissions.

- Priority: Must
- Rationale: Preserve the documented readiness output behavior and failure boundary.
- Source: README.md §Add to Discord: “effective scope, missing permissions”; src/commands/setupPanel.ts setupReadiness
- Verification: Inspection
- Status: Approved
- Delivery: Implemented (source: `src/commands/setupPanel.ts`)
- UI: Discord — Readiness output response and controls
- Acceptance:
  - Given current evidence, when rendering, then channel status, selection counts and missing permissions describe only this channel/saved configuration. Given unavailable permission evidence, when rendering, then cannot-check appears. Ready for a plain link requires enabled scope, at least one effective platform, sendability and no missing required permission; it asserts neither provider delivery nor playback. Statistical baseline, noise floor and sustained-status dwell do not apply to this point-in-time Boolean rule. (derived, confirm)
- Traces: ENT-001, API-002, CMP-094, CMP-064

### CMD-FR-006 — Explicit sample test
The system shall post a setup sample only on an authorized ready Test here action with effective X or YouTube support.

- Priority: Must
- Rationale: Preserve the documented explicit sample test behavior and failure boundary.
- Source: README.md §Add to Discord: “checks preview delivery, not replacement or playback”; src/services/SetupPreviewTest.ts; src/commands/setupPanel.ts
- Verification: Inspection
- Status: Approved
- Delivery: Implemented (source: `src/services/SetupPreviewTest.ts`, `src/commands/setupPanel.ts`)
- UI: Discord — Explicit sample test response and controls
- Acceptance:
  - Given opening/saving setup, when performed, then no sample is posted. Given a click and readiness still valid after acknowledgment, when testing, then one sample posts with requester-only Remove and bounded confirmation. Given no eligible sample or changed readiness, when clicked, then no sample posts and a reason appears. The result covers this one sample with no statistical baseline or playback claim. (derived, confirm)
- Traces: API-010, CMP-067, CMP-094, CMP-047

### CMD-FR-007 — Settings access and persistence
The system shall provide private /settings to guild members with Manage Server without changing enablement or channel scope.

- Priority: Must
- Rationale: Preserve the documented settings access and persistence behavior and failure boundary.
- Source: README.md §Server preferences: “run /settings without options to see the effective configuration”; src/commands/settings.ts
- Verification: Inspection
- Status: Approved
- Delivery: Implemented (source: `src/commands/settings.ts`)
- UI: Discord — Settings access and persistence response and controls
- Acceptance:
  - Given no options, when invoked, then effective choices and operator-disabled reasons appear. Given options, when saved, then only supplied preferences change. Given failed persistence, when saving, then previous choices remain with retry/operator guidance. (derived, confirm)
- Traces: ENT-001, API-003, CMP-092, CMP-065

### CMD-FR-008 — Posting mode option
The system shall offer mode:replace and mode:reply with Replace as the effective unset default.

- Priority: Must
- Rationale: Preserve the documented posting mode option behavior and failure boundary.
- Source: README.md §Server preferences; src/commands/settings.ts effectivePreferences
- Verification: Inspection
- Status: Approved
- Delivery: Implemented (source: `src/commands/settings.ts`)
- UI: Discord — Posting mode option response and controls
- Acceptance:
  - Given absent stored mode, when resolving, then Replace applies. Given reply/replace, when saved, then future behavior follows the selected mode; see docs/srs/core.md. (derived, confirm)
- Traces: ENT-001, API-003, CMP-092

### CMD-FR-009 — Platform switches
The system shall offer independent Boolean settings for instagram, tiktok, x, youtube, bluesky, reddit, twitch, facebook, articles, erome, pixiv and qbdimes subject to operator admission.

- Priority: Must
- Rationale: Preserve the documented platform switches behavior and failure boundary.
- Source: README.md §Server preferences: “A server cannot enable an operator-disabled feature”; src/commands/settings.ts
- Verification: Inspection
- Status: Approved
- Delivery: Implemented (source: `src/commands/settings.ts`)
- UI: Discord — Platform switches response and controls
- Acceptance:
  - Given platform:false, when saved, then automatic support is disabled. Given an operator-disabled feature, when requested true, then effective support remains unavailable. Article/PDF/MyAnimeList behavior is in docs/srs/articles.md, social and QB Dimes behavior in docs/srs/social.md and Erome in docs/srs/erome.md. (derived, confirm)
- Traces: ENT-001, API-003, CMP-092, CMP-024

### CMD-FR-010 — Tweet translation setting
The system shall offer translate_tweets with effective translation requiring operator translation and enabled X support.

- Priority: Must
- Rationale: Preserve the documented tweet translation setting behavior and failure boundary.
- Source: README.md §Server preferences; src/commands/settings.ts effectivePreferences
- Verification: Inspection
- Status: Approved
- Delivery: Implemented (source: `src/commands/settings.ts`)
- UI: Discord — Tweet translation setting response and controls
- Acceptance:
  - Given a missing prerequisite, when displaying settings, then translation is off with the applicable reason. Given all enabled, when displayed, then translation is available; its rendering is in docs/srs/social.md. (derived, confirm)
- Traces: ENT-001, API-003, CMP-092

### CMD-FR-011 — YouTube display setting
The system shall offer youtube_display:preview, counts or counts-and-comment with counts-and-comment as the unset legacy default.

- Priority: Must
- Rationale: Preserve the documented youtube display setting behavior and failure boundary.
- Source: README.md §Server preferences; src/commands/settings.ts
- Verification: Inspection
- Status: Approved
- Delivery: Implemented (source: `src/commands/settings.ts`)
- UI: Discord — YouTube display setting response and controls
- Acceptance:
  - Given preview, when saved, then the setting indicates native preview only without API calls; counts excludes comment requests. Given no API key, when settings display, then counts/comments unavailability and community no-key support are explained; runtime behavior is in docs/srs/social.md. (derived, confirm)
- Traces: ENT-001, API-003, CMP-092

### CMD-FR-012 — Replies setting
The system shall offer an off-by-default replies Boolean that shows the top comment under single X, Bluesky, LinkedIn and YouTube posts.

- Priority: Should
- Rationale: Preserve the documented replies setting behavior and failure boundary.
- Source: README.md §Server preferences; src/commands/settings.ts
- Verification: Inspection
- Status: Approved
- Delivery: Implemented (source: `src/commands/settings.ts`)
- UI: Discord — Top comment setting response
- Acceptance:
  - Given no saved replies:true, when resolving, then replies are off. Given true, when saved, then the top comment is shown under docs/srs/replies.md. (derived, confirm)
- Traces: ENT-001, API-003, CMP-092

### CMD-FR-013 — Erome channel setting
The system shall require an age-restricted channel for Erome even when an older preference selected all channels.

- Priority: Should
- Rationale: Preserve the documented erome channel setting behavior and failure boundary.
- Source: README.md §Supported links Erome paragraphs; src/commands/settings.ts
- Verification: Inspection
- Status: Approved
- Delivery: Implemented (source: `src/commands/settings.ts`)
- UI: Discord — Erome channel setting response and controls
- Acceptance:
  - Given any saved policy, only an age-restricted server channel or thread in one is eligible. No ordinary-channel override is offered.
- Traces: ENT-001, API-003, CMP-092, CMP-024

### CMD-FR-014 — Personal autofix preference
The system shall privately view or change the invoking member server-specific automatic-fix choice with /autofix enabled.

- Priority: Must
- Rationale: Preserve the documented personal autofix preference behavior and failure boundary.
- Source: README.md §Server preferences: “preference survives restarts”; src/commands/autofix.ts; src/services/PersonalPreferences.ts
- Verification: Inspection
- Status: Approved
- Delivery: Implemented (source: `src/commands/autofix.ts`, `src/services/PersonalPreferences.ts`)
- UI: Discord — Personal autofix preference response and controls
- Acceptance:
  - Given false, when saved, then future automatic processing skips this member across the server and its threads. Given true, when saved, then the opt-out binding is deleted and allowed future processing resumes without scanning old messages. Given no option, when invoked, then the current choice is shown; manual fixes, existing previews and explicit Retry remain available. (derived, confirm)
- Traces: ENT-002, API-004, CMP-085, CMP-045

### CMD-FR-015 — Personal preference lifecycle
The system shall remove server opt-outs on bot departure and prune records for unjoined servers at startup.

- Priority: Must
- Rationale: Preserve the documented personal preference lifecycle behavior and failure boundary.
- Source: src/commands/autofix.ts privacy disclosure; src/bot.ts; src/services/PersonalPreferences.ts
- Verification: Inspection
- Status: Approved
- Delivery: Implemented (source: `src/commands/autofix.ts`, `src/bot.ts`, `src/services/PersonalPreferences.ts`)
- UI: Discord — Personal preference lifecycle response and controls
- Acceptance:
  - Given departure during command acknowledgment, when saving, then the command refuses to recreate that server preference. Given departed-server records, when startup prunes, then they disappear. (derived, confirm)
- Traces: ENT-002, EVT-006, EVT-007, CMP-002, CMP-045

### CMD-FR-016 — Manual preview entry points
The system shall provide /fix link and Apps → Fix with Linky for explicit previews without enabling automatic processing or deleting the source. The slash command discloses default personal counting and offers `skip_wrapped:true` under OPS-FR-034.

- Priority: Must
- Rationale: Preserve the documented manual preview entry points behavior and failure boundary.
- Source: README.md §Add to Discord: “Personal installation does not watch your DMs”; src/commands/fix.ts
- Verification: Inspection
- Status: Approved
- Delivery: Implemented (source: `src/commands/fix.ts`)
- UI: Discord — Manual preview entry points response and controls
- Acceptance:
  - Given /fix, when invoked, then only supplied URL tokens are considered with input at most 1,500 characters. Given the message action, when invoked, then only the selected message supplies source tokens. Given personal installation in a server or DM, when used, then it does not watch DMs or enable automatic server processing. (derived, confirm)
- Traces: API-006, API-007, CMP-087

### CMD-FR-017 — Manual request limits
The system shall handle at most three distinct ordinary supported links or a separate set of up to five community posts within ten cards per manual request.

- Priority: Must
- Rationale: Preserve the documented manual request limits behavior and failure boundary.
- Source: README.md §Add to Discord: “up to three supported links, or five YouTube community posts”; src/commands/fix.ts
- Verification: Inspection
- Status: Approved
- Delivery: Implemented (source: `src/commands/fix.ts`)
- UI: Discord — Manual request limits response and controls
- Acceptance:
  - Given ordinary supported tokens, when selected, then at most the first three distinct eligible links are handled. Given more than three article candidates or five community posts, when requested, then private limit guidance leaves the source. Given mixed community/native requests, when requested, then private separate-message guidance appears without futile lookup/Retry; see docs/srs/social.md and docs/srs/articles.md. (derived, confirm)
- Traces: API-006, API-007, CMP-087, CMP-080, CMP-006

### CMD-FR-018 — Manual privacy
The system shall use an ephemeral manual response when a guild requester lacks the current channel/thread send permission.

- Priority: Must
- Rationale: Preserve the documented manual privacy behavior and failure boundary.
- Source: src/commands/fix.ts privateResponse; docs/media-blocks.md private manual responses
- Verification: Inspection
- Status: Approved
- Delivery: Implemented (source: `src/commands/fix.ts`)
- UI: Discord — Manual privacy response and controls
- Acceptance:
  - Given permission, when accepted, then a manual request can publish publicly. Given missing send permission, when accepted, then it publishes privately; rejection guidance is private. Given Remove, when clicked, then only the requester is authorized; see docs/srs/core.md. (derived, confirm)
- Traces: API-006, API-007, API-012, CMP-087

### CMD-FR-019 — Manual video statistics boundary
The system shall keep the native YouTube player on manual requests and optionally enrich one confirmed video.

- Priority: Must
- Rationale: Give manual users the video details available to automatic previews while limiting public API data to messages Linky can clean up.
- Source: README.md §Personal previews, src/commands/fix.ts and src/commands/fixYouTube.ts
- Verification: Inspection
- Status: Approved
- Delivery: Implemented (source: `src/commands/fix.ts`)
- UI: Discord — Manual video statistics boundary response and controls
- Acceptance:
  - A confirmed single video in an enabled server channel can receive journaled controls and an inline comment under the server preferences. Missing access, missing configuration, a failed provider or unavailable cleanup keeps the player.
  - A DM or group DM receives a private snapshot and a shared details button that expires after 24 hours. The shared message includes no API counts or comment text. Preview only skips the lookup. Counts only skips comments.
  - Both manual entry points use the caller’s DM choices. The default enables all supported previews. The optional replies flag on /fix overrides the DM choice once and cannot enable a disabled server feature. /personal privately views, changes or resets DM preferences independently of /autofix.
- Traces: API-006, API-007, CMP-087, CMP-078

### CMD-FR-020 — Private diagnosis
The system shall provide Manage Server members a private /diagnose check of current scope, permissions, local URL recognition and recent observations without posting or fetching the supplied link.

- Priority: Must
- Rationale: Preserve the documented private diagnosis behavior and failure boundary.
- Source: README.md §Add to Discord; src/commands/diagnose.ts
- Verification: Inspection
- Status: Approved
- Delivery: Implemented (source: `src/commands/diagnose.ts`)
- UI: Discord — Private diagnosis response and controls
- Acceptance:
  - Given an optional URL, when checking, then it is labelled as recognized format or metadata candidate rather than a confirmed preview. Given missing permissions/disabled scope, when diagnosing, then reasons and next actions appear. Given unavailable or failed observations, when diagnosing, then no-live-test/unavailable is stated; historical-observation parameters remain TBD-CMD-002. (derived, confirm)
- Traces: ENT-001, API-005, CMP-086, CMP-064

### CMD-FR-021 — Contextual private help
The system shall provide private /help guidance reflecting current scope, effective platforms and available setup/manual/control workflows.

- Priority: Must
- Rationale: Preserve the documented contextual private help behavior and failure boundary.
- Source: src/commands/help.ts; README.md §Server preferences
- Verification: Inspection
- Status: Approved
- Delivery: Implemented (source: `src/commands/help.ts`)
- UI: Discord — Contextual private help response and controls
- Acceptance:
  - Given guild, bot-DM or private-channel context, when /help runs, then guidance reflects effective availability without modifying choices or posting samples and explains preview limitations. (derived, confirm)
- Traces: API-001, CMP-089, CMP-092, CMP-064

### CMD-FR-022 — Optional coding admission
The system shall accept /prompt request only from Administrators in operator-approved guilds when the optional service is available.

- Priority: Should
- Rationale: Preserve the documented optional coding admission behavior and failure boundary.
- Source: docs/discord-prompt.md introduction and §Limits and failure handling; src/commands/prompt.ts; src/services/PromptService.ts
- Verification: Inspection
- Status: Approved
- Delivery: Implemented (source: `src/commands/prompt.ts`, `src/services/PromptService.ts`)
- UI: Discord — Optional coding admission response and controls
- Acceptance:
  - Given missing authority, unapproved guild or unavailable service, when invoked, then a private denial appears. Given trimmed input outside 10–3,000 characters or forbidden controls, when submitted, then it is rejected. Given admission, when accepted, then limits are one active global job, three per UTC day and a 30-minute requester cooldown and the private reply warns of public GitHub work affecting the shared bot. (derived, confirm)
- Traces: ENT-014, API-008, CMP-090, CMP-048

### CMD-FR-023 — Coding status
The system shall return latest guild coding status for /prompt without input and reauthorize Check status in the same guild.

- Priority: Should
- Rationale: Preserve the documented coding status behavior and failure boundary.
- Source: docs/discord-prompt.md §Limits and failure handling; src/commands/prompt.ts
- Verification: Inspection
- Status: Approved
- Delivery: Implemented (source: `src/commands/prompt.ts`)
- UI: Discord — Coding status response and controls
- Acceptance:
  - Given a valid job, when rendered, then request identity and queued/running/succeeded/failed/uncertain state describe that one job with only this repository run/PR links. Given invalid/unknown/uncertain status, when queried, then private guidance directs checking before resubmitting. This is stored job state, with no statistical baseline, minimum sample, noise floor or sustained-health verdict. (derived, confirm)
- Traces: ENT-014, API-008, API-020, CMP-090, CMP-048

### CMD-FR-024 — Manual stage extraction
The system shall organize manual execution into named resolve, prepare, publish and verify stages without changing observable behavior.

- Priority: Could
- Rationale: Preserve the documented manual stage extraction behavior and failure boundary.
- Source: features.md FEAT-1791986813: “Finish splitting the /fix command’s execute into named stages”
- Verification: Inspection
- Status: Proposed
- Delivery: Not started
- UI: none (refactor)
- Acceptance:
  - Given extracted stages, when unchanged manual suites execute, then results remain equivalent and mutation-checked wiring demonstrates composition. (derived, confirm)
- Traces: CMP-087, CMP-088
- Tickets: FEAT-1791986813

### CMD-FR-025 — Problem reports
The system shall let any user report a message or a general problem and keep a bounded private record for the operator.

- Priority: Must
- Rationale: A member who sees a broken preview needs a way to tell the operator.
- Source: features.md FEAT-1798320753, FEAT-1798323120; src/commands/report.ts; src/services/ReportStore.ts
- Verification: Test
- Status: Approved
- Delivery: Implemented (source: `src/commands/report.ts`, `src/services/ReportStore.ts`)
- UI: Discord — Apps → Report to Linky, /report, private message with two choices, optional details form
- Acceptance:
  - Given any server or DM, when a message or problem is reported, then only the reporter sees two choices, didn't work or looks wrong, and what is sent. Given a choice on a message, then a report is saved at once with message identifiers and delivery attempts. Only non-forwarded server messages by the reporter include a copy, limited to text, extracted links and attachment metadata. Linky reposts never include a copy. Given a saved report or /report, then a form takes a description, link, device and up to three PNG, JPEG or WebP screenshots of 8 MiB. Given a post with an open report, then the new note joins it. Given five reports in a day by one person or 200 open reports, then no new report is saved. Given a report or screenshot at least 30 days old, then the next successful cleanup deletes it.
- Traces: ENT-016, API-068, API-069, CMP-114, CMP-116

### CMD-FR-026 — Server Leetify key
The system shall let members with Manage Server see whose Leetify key their server uses and remove a saved one without ever showing it, and shall accept no key through Discord.

- Priority: Must
- Rationale: Discord's Developer Policy forbids asking users for credentials; keys saved earlier must stay usable and removable.
- Source: features.md FEAT-1798320754; src/commands/leetify.ts; src/services/LeetifyKeys.ts
- Verification: Test
- Status: Approved
- Delivery: Implemented (source: `src/commands/leetify.ts`, `src/services/LeetifyKeys.ts`)
- UI: Discord — private /leetify panel
- Acceptance:
  - Given Manage Server, when /leetify runs, then a private panel links the guide, says whose key is used and offers Remove key only for a saved key. Given an Add key button or key form from an older panel, when anyone uses it, then a private refusal appears and the key is not read, sent or saved. Given a key saved earlier, then it keeps working in that server. Given Remove key or Linky leaving the server, then the key is deleted. Given no Manage Server, then nothing changes.
- Traces: ENT-015, API-067, CMP-115, CMP-117

## 3.2 Performance requirements

All product-wide performance requirements are homed in docs/srs/core.md.

## 3.3 Usability requirements

Discord supplies native controls and accessibility. Functional requirements specify labels, private/error states and actions; no product-specific WCAG certification is evidenced.

## 3.4 Interface requirements

### CMD-IR-001 — Global command registration
The system shall reconcile the global Discord command list with help, setup, settings, diagnose, fix, prompt, autofix, personal, wrapped, leetify, report, Fix with Linky and Report to Linky. [OPS-FR-033](ops.md#ops-fr-033--personal-linky-wrapped) defines personal counts. [OPS-FR-034](ops.md#ops-fr-034--default-counts-and-year-end-sharing) covers the off option and sharing.

- Priority: Should
- Rationale: Preserve the documented global command registration behavior and failure boundary.
- Source: src/commands/register.ts; src/bot.ts
- Verification: Inspection
- Status: Approved
- Delivery: Implemented (source: `src/commands/register.ts`, `src/bot.ts`)
- Acceptance:
  - Startup and the command CLI read the authenticated application's global list, including localizations. An equivalent list requires no write. On a difference, replace the full list in one request and confirm the response, including options, install types, contexts and permissions.
  - A failed read or unconfirmed update cannot report successful registration or enable default personal counting. Record a successful check as unchanged or updated with the number of global commands. Keep command versions and request data out of these logs.
  - Changes to the public definitions for /fix, Fix with Linky and /wrapped require deliberate updates to their contract tests. Help explains how to reselect an outdated command and use the existing message action.
- Traces: API-030, API-035, CMP-091, CMP-002

### CMD-IR-002 — Invite permission guidance
The system shall provide guild invitation guidance requesting View Channel, Read Message History, Send Messages, Send Messages in Threads, Embed Links, Attach Files and Manage Messages.

- Priority: Must
- Rationale: Preserve the documented invite permission guidance behavior and failure boundary.
- Source: README.md §Add to Discord permission list; src/services/RepostDelivery.ts requiredRepostPermissions
- Verification: Inspection
- Status: Approved
- Delivery: Implemented (source: `src/services/RepostDelivery.ts`)
- Acceptance:
  - Given installation, when following guidance, then Replace permissions and private-thread access requirements are explicit; Reply does not require source deletion or attachment copying permissions. (derived, confirm)
- Traces: API-035, CMP-060, CMP-093

## 3.5 Logical database requirements

Data Contracts owns ENT-001 server preferences, ENT-002 personal opt-outs and ENT-014 prompt jobs. Core owns shared privacy/retention constraints; operator prompt retention is in docs/srs/ops.md.

## 3.6 Design constraints

All commands obey CORE-CON-001 through CORE-CON-005; product-wide constraints have one home in docs/srs/core.md.

## 3.7 Software system attributes

Reliability, privacy and security attributes are homed in docs/srs/core.md; commands introduce no separate product-wide NFR.

## 3.8 Supporting information

Preview execution and control behavior are in docs/srs/core.md, docs/srs/social.md, docs/srs/articles.md, docs/srs/replies.md and docs/srs/erome.md. The coding workflow operator side is in docs/srs/ops.md. All command output follows CORE-CON-005 and shared CORE-NFR privacy/security requirements.

## 5.1 Traceability matrix

| Req | Priority | Delivery | Entities | APIs / Events | Components | Verification |
|---|---|---|---|---|---|---|
| `CMD-FR-001` | Must | Implemented | ENT-001 | API-002, API-009, API-010 | CMP-093, CMP-094 | Inspection |
| `CMD-FR-002` | Must | Implemented | ENT-001 | API-002, API-010 | CMP-093, CMP-065, CMP-002 | Inspection |
| `CMD-FR-003` | Must | Implemented | ENT-001 | API-009 | CMP-094, CMP-065 | Inspection |
| `CMD-FR-004` | Must | Implemented | ENT-001 | API-009, API-010 | CMP-094, CMP-064 | Inspection |
| `CMD-FR-005` | Must | Implemented | ENT-001 | API-002 | CMP-094, CMP-064 | Inspection |
| `CMD-FR-006` | Must | Implemented | — | API-010 | CMP-067, CMP-094, CMP-047 | Inspection |
| `CMD-FR-007` | Must | Implemented | ENT-001 | API-003 | CMP-092, CMP-065 | Inspection |
| `CMD-FR-008` | Must | Implemented | ENT-001 | API-003 | CMP-092 | Inspection |
| `CMD-FR-009` | Must | Implemented | ENT-001 | API-003 | CMP-092, CMP-024 | Inspection |
| `CMD-FR-010` | Must | Implemented | ENT-001 | API-003 | CMP-092 | Inspection |
| `CMD-FR-011` | Must | Implemented | ENT-001 | API-003 | CMP-092 | Inspection |
| `CMD-FR-012` | Should | Implemented | ENT-001 | API-003 | CMP-092 | Inspection |
| `CMD-FR-013` | Should | Implemented | ENT-001 | API-003 | CMP-092, CMP-024 | Inspection |
| `CMD-FR-014` | Must | Implemented | ENT-002 | API-004 | CMP-085, CMP-045 | Inspection |
| `CMD-FR-015` | Must | Implemented | ENT-002 | EVT-006, EVT-007 | CMP-002, CMP-045 | Inspection |
| `CMD-FR-016` | Must | Implemented | — | API-006, API-007 | CMP-087 | Inspection |
| `CMD-FR-017` | Must | Implemented | — | API-006, API-007 | CMP-087, CMP-080, CMP-006 | Inspection |
| `CMD-FR-018` | Must | Implemented | — | API-006, API-007, API-012 | CMP-087 | Inspection |
| `CMD-FR-019` | Must | Implemented | — | API-006, API-007 | CMP-087, CMP-078 | Inspection |
| `CMD-FR-020` | Must | Implemented | ENT-001 | API-005 | CMP-086, CMP-064 | Inspection |
| `CMD-FR-021` | Must | Implemented | — | API-001 | CMP-089, CMP-092, CMP-064 | Inspection |
| `CMD-FR-022` | Should | Implemented | ENT-014 | API-008 | CMP-090, CMP-048 | Inspection |
| `CMD-FR-023` | Should | Implemented | ENT-014 | API-008, API-020 | CMP-090, CMP-048 | Inspection |
| `CMD-FR-024` | Could | Not started | — | — | CMP-087, CMP-088 | Inspection |
| `CMD-FR-025` | Must | Implemented | ENT-016 | API-068, API-069 | CMP-114, CMP-116 | Test |
| `CMD-FR-026` | Must | Implemented | ENT-015 | API-067 | CMP-115, CMP-117 | Test |
| `CMD-IR-001` | Should | Implemented | — | API-030, API-035 | CMP-091, CMP-002 | Inspection |
| `CMD-IR-002` | Must | Implemented | — | API-035 | CMP-060, CMP-093 | Inspection |

## Revision history

| Rev | Date | Commit | Mode | Summary |
|---|---|---|---|---|
| 1 | 2026-11-26T15:33:20-05:00 | 366030e9b0cd | ADOPT | Initial CMD-FR-001–024, CMD-IR-001–002 |
| 2 | 2026-12-24 | FEAT-1798140947 | REVISION | CMD-FR-009 names the pixiv and qbdimes switches |
| 3 | 2026-12-26 | FEAT-1798320753 | REVISION | CMD-FR-025 added; CMD-IR-001 lists the new commands |
| 4 | 2026-12-26 | FEAT-1798320754 | REVISION | CMD-FR-026 added |
| 5 | 2026-12-26 | FEAT-1798323120 | REVISION | CMD-FR-025: one-tap reports, message copy, delivery attempts, details form |
| 6 | 2026-12-28 | BUG-1798513263 | REVISION | CMD-FR-026: no key is accepted through Discord; saved keys stay usable and removable |
| 7 | 2026-12-31 | FEAT-1798749167 | REVISION | CMD-IR-001 lists the personal settings and Wrapped commands |
| 8 | 2026-12-31 | FEAT-1798752946 | REVISION | CMD-FR-016 and CMD-IR-001 point to the Wrapped options and channel card |
