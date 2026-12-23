# Approved bot feed replies evaluation

Decision on December 7, 2026: **DEFER** (`FEAT-1796648655`). A bounded local
model can restrict replies to exact senders in one channel. Demand for this
feature in Linky remains **unproven**: the competitive review cites bot/webhook
support elsewhere and a plausible announcement-feed use case, but provides no
Linky admin request, consenting pilot feed or measured adoption. This is an
assessment of that evidence gap, not a claim that such demand does not exist.
The spike closes without a production feature or changes to `src/`.

## Candidate use case and decision

An admin might want readable previews beneath an external bot's social-link
announcements in a private server. Before a go decision, obtain a real admin's
specific feed, exact app or webhook ID, one channel, expected volume, permission
to trial and a moderator responsible for disabling it. The current production
guard in `RepostEligibility.ts:canCopy` rejects bot and webhook authors; the
fixture does not change this guard or claim current support.

Moderation costs include preview amplification of spam, compromised publishers,
misleading display names, sensitive content, repeated edits, feed fan-out and
loops between preview bots. Every extra reply incurs Discord operations and
provider load. An ID allowlist proves sender identity only; it does not endorse
the sender's text or links. Keeping the feature deferred avoids that continuing
operational burden until a real use case and owner justify it.

## Safe ownership and proposed boundary

Server-admin approval would name one exact external bot application ID or one
exact webhook ID, scoped to its single configured channel. A trusted Discord
event supplies those IDs; message text, display name and a claimed publisher
cannot grant approval. Deny Linky's own user/application, partial events,
unknown/mismatched webhooks and bot author/app mismatches. Reply references,
including mirrored replies by an approved feed, are rejected. No parent-channel
inheritance, cross-channel copies or passive DMs. Existing operator/platform,
channel, sensitivity and permission policy would still narrow this boundary.

Replies must identify the **actual feed sender by ID**, clearly as a Linky
reply, with Original post and quiet mentions. Never assign a human Remove owner
to a bot feed. Moderator removal uses Discord's existing controls; no Manage
Webhooks permission or webhook impersonation is needed. This design is
**Reply-only**: it must never suppress, edit, replace or delete the source,
even if a server selects Replace or a matching preview is confirmed. The local
model gives replies no such authority and contains only reply publication and
reply cleanup operations.

Source edits invalidate the previous bot reply, revalidate current policy and
content, and publish only the latest revision. Source deletion invalidates
pending work and removes only its associated Linky reply. Replayed revisions
must not republish; a mirrored reply cannot become a new source. Disabling the
feed stops pending publication and cleans its existing replies. Recheck enabled
state and send permission after awaits; if own-message cleanup permission is
lost, retain explicit cleanup intent and retry when restored. Do not report
cleanup as successful while inaccessible.

## Offline evidence and remaining unknowns

The December 7, 2026 evaluation used a self-contained deterministic in-memory
model (`tests/approved-bot-feeds-evaluation.test.ts`, removed from the suite on
December 22 because it covers no shipped code; the last copy is at `c5232f5`) using the existing strict HTTPS parser, social URL recognition
and built-in rewriter. It generates no Discord calls or network traffic. Two
positive fixtures cover the exact external bot and exact webhook; negatives
cover sender/channel spoofing, own-app webhooks, anonymous feeds, duplicates,
replays, mirrors and text impersonation. Lifecycle fixtures cover source edits,
deletion during pending publication, late disable, lost send/cleanup permission,
malformed edits and a 100-source capacity limit. Inputs are frozen and checked
unchanged; outputs have no human owner, no mentions and false source mutation
authority. Only supported single bare post URLs are admitted in this model;
it intentionally makes no claim to reproduce all production delivery rules.

The monotonic revision number, in-memory tombstones, cleanup queue and capacity
are fixture assumptions. Production Discord events do not supply that revision
counter. Durable deduplication, revision ordering across reconnects/restarts,
offline deletions, timeout/cancellation and cleanup retention need an actual
adapter and storage design. Missing permission can leave old replies visible;
the fixture proves eventual cleanup only after simulated permission restoration.
There is no real Discord permission, rendering or playback trial here.

A future pilot also needs a measured volume/rate budget, deduplication retention
and overflow policy, moderation abuse trial, admin diagnostics and revocation
UX, provider and sensitive-content handling, and review of source edit races.
Targeted mutations of the local model are recorded in PR evidence. The passing
fixtures establish a narrow logical boundary, not readiness to launch. Reopen
only with demonstrated Linky demand and an owned, authorized single-feed pilot.

Ten targeted single edits were killed by assertions on December 7: remove the
channel check; accept any bot app; accept any webhook; ignore Linky's own app;
admit reply references; forget the last revision; omit the final enabled check;
omit the final send-permission check; leave the reply on source deletion; and
grant source edit/suppression/deletion authority. The corresponding identity,
loop, lifecycle and authority tests above each fail under the relevant edit.
Reproduce by applying one edit in this test-local model, running the command
above and requiring an assertion failure, then restoring the file; all six
baseline tests must pass again.
