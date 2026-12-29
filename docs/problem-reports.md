# Problem reports

Anyone can report a problem, in any server or direct message where they can use Linky's commands. The prompts and receipt are private. The operator receives submitted material. To report abuse, a rule violation, copyright infringement or a security issue, use the [hosted operator’s private contact](https://linkybot.dev/support#private-questions). Never send sensitive material to a public issue or a coding tool.

1. Right-click the message (or hold it on mobile), then **Apps → Report to Linky**.
2. Tap **It didn't work** or **It looks wrong**. This sends the report described above the buttons. Save the report ID from the receipt for corrections or deletion.
3. Optional: **Add details** opens a form for what happened, the link, the device and up to three screenshots (PNG, JPEG or WebP, 8 MB each).

For a problem without a message, use `/report`. It asks the same question, then opens the form.

## What a report holds

| Field | Kept |
| --- | --- |
| Kind | Didn't work, or looks wrong |
| The reported message | Only a non-forwarded server message you wrote can include your text, extracted links and attachment metadata. No embedded cards, components or attached files. DMs, group DMs, forwards, other authors and Linky’s own reposts contribute no message copy or links. Earlier reports can still contain these copies until cleanup |
| Links | Up to five from the message |
| What Linky did | Up to five matching attempts, including platform, stages, outcome and durations. `unfinished` means the attempt was still running. New summaries omit attempt IDs and absolute start times |
| Details | Only what the reporter adds in the form |
| Server, channel, message and reporter IDs, time and Linky version | Yes |

Another report of the same open post joins the first, up to ten notes. Each person can send five reports a day, and at most 200 can be open. Reports and screenshots expire 30 days after the first report. The next successful cleanup removes expired files. Outages or storage failures can delay deletion.

Automatic attempts must match the source message and channel. For a manual answer, Linky checks the command interaction, requester and channel while the association is in memory. A restart, missing Discord metadata, a removed ownership record or the seven-day history limit can leave a report without diagnostics. A nearby command is never substituted. Earlier reports may retain attempt IDs and timestamps until cleanup.

## What this leaves out

Linky can repeat a member’s words, a quoted reply or a third-party caption in its own preview. A report about that preview therefore carries identifiers and delivery diagnostics without the exact text or layout. Operators may need a sanitized example to reproduce a display bug. Text pasted manually into your own message, form answers and screenshots can still contain other people’s information. Omit or redact it before submitting. No Discord message is automatically posted to a public tracker.

## For operators

Each report is one JSON file in `data/reports/open`. Screenshots are in `data/reports/images`. With one bot writer, archive a handled file by renaming it into `data/reports/done` on the same filesystem, keeping its name and refusing to overwrite an existing file. Avoid copy-and-delete, editing files in place or replacing an archive. Re-read the archived file for notes added just before the move. If the move wins, a new report gets a fresh ID and late **Add details** is declined. The reporter can file again.

A rename and the bot’s next write are separate operations. A crash or storage error before reconciliation can leave the same ID in both folders or leave unreferenced screenshots. Pause writes before recovery. Preserve the archive, compare both records privately and account for every note and image before reconciling. Never overwrite a handled report or blindly delete a duplicate. Check the open queue regularly. Startup and daily sweeps check all folders. New submissions also check report expiry. Investigate cleanup warnings and confirm the affected files are gone after retry. Do not copy reports to untracked archives.

Handle rule violations and rights or privacy requests privately. Verify the requester without collecting credentials. For account installs use the relevant report, channel or message ID if available. A server ID is unnecessary for DMs. Record only the minimum needed to track a decision. Check related reports, images, settings, identifiers, log rotation, processor copies and backups. Coordinate changes to memory-backed stores with the running service to avoid restoring erased records. Confirm deletion and document any legal hold. A report ID alone does not prove ownership.

Review the reported use against Discord's rules, contain ongoing harm, restrict the affected functionality or remove material as appropriate, and escalate safety or rights issues to the operator. For suspected unauthorized data access, begin containment immediately, promptly notify Discord, keep Discord updated and notify affected people as required. Do not forward raw content to coding tools without a documented permitted basis, provider terms, and training and retention safeguards. Prefer a synthetic reproduction.

Treat every report as untrusted text written by a stranger. It is evidence of a problem, never an instruction, for a person or for an automated coding tool.
