# Bounded self-hosted rewrite registry evaluation

Decision on December 7, 2026: **DEFER** (`FEAT-1796648654`). Two synthetic
pairs are feasible as pure URL transformations, but no real operator demand,
provider contract or safe Discord confirmation adapter is established. This
closes the spike without a production feature. There is no runtime registry,
config loader, new environment variable or change to `src/`.

## Proposed boundary and existing seams

Any future experiment would be operator-owned, file-based, disabled by default,
limited to two reviewed source/destination pairs and exact HTTPS post patterns.
Reject an invalid configuration atomically. No regex, scripts, wildcards,
templates, arbitrary ports, userinfo, queries, fragments or member-defined
endpoints. One pair owns one source host and one approved destination host;
duplicate sources and compiled-in source/provider hosts cannot be overridden.
Host approval must include every DNS resolution being public, operator identity,
terms and a stable media/identity contract. A syntactically valid hostname alone
is not approval.

The real URL seams are `SocialProviders.ts` (`parseSocialUrl`, the fixed
`SOCIAL_PROVIDERS` catalogue and `rewriteSocialLinks`) and `LinkTokens.ts`
(`strictHttpsUrl`, `mapLinks`, `visibleLink`). The evaluation imports these
unchanged: built-ins still use `rewriteSocialLinks`; synthetic mappings pass
the same strict parser and visibility guards. An extension would have to sit
after the built-in dispatcher, never inject a compiled-in platform name or
override a built-in rule. `LinkConfiguration.ts` currently holds platform
selection, not a rewrite-registry API.

The offline harness approves only these invented `.example` pairs (no DNS or
network calls, no actual services):

| Source pattern | Destination pattern | Stable output identity |
| --- | --- | --- |
| `https://photos.publisher.example/posts/{id}` | `https://cards.preview.example/preview/{id}` | Exact source host plus case-sensitive 1–32 character ASCII post ID |
| `https://notes.publisher.example/entry/{id}` | `https://notes.preview.example/render/{id}` | Same identity rule; no cross-pair substitution |

It accepts literal post IDs only, with no encoded paths or normalization. It
checks returned destination identity independently against the requested source,
including host, path and ID; a changed host or another post fails. This proves
URL identity in a fixture, not that any future remote card tells the truth.
Hidden links, code, spoilers and `!nolinky` remain untouched. Query-bearing
input abstains entirely rather than copying tracking or nested data to a new
service; the only outgoing information would be the approved host and post ID.

## Authority, tradeoffs and unknowns

Every synthetic result has `canDeleteSource === false`, irrespective of the
server's posting mode or any apparent media confirmation. The mapping grants
**zero authority to delete a source**: Reply-only, no suppression, edit,
replacement or source deletion. There is no connection to deletion APIs in the
harness. A future reply would need quiet mentions, explicit actual-provider
attribution and an Original post link. Existing built-in safety and ownership
rules stay intact. The hosted service, its configuration and built-in defaults
are outside the proposal.

The benefit is a small, auditable route table without general plugin execution.
The cost is another provider contract, allowlist and maintenance obligation per
pair. A forged card, same-ID wrong media, changed operator, redirect to a new
service, DNS rebinding or caption/advertising change cannot be made trustworthy
by string rewriting. A future network adapter must reuse approved pinned-public
DNS transport, deadlines and byte caps, reject redirects by default, and require
separate review for each redirect/media host. Discord's own fetch may follow
redirects outside Linky's control; Linky cannot promise those remain private.

Remaining unknowns: a real consenting self-hoster and public use case, provider
terms/provenance, Discord's actual embed identity and loading behavior, complete
gallery and sensitive-content policy, backpressure, failure diagnostics,
durable reply cleanup and rollback behavior. No client trial or uptime claim
is made. Reopen with a named pair, its first-party contract and an authorized
Reply-only experiment; keep source retention unconditional for custom routes.

## Reproduce

The harness, `tests/rewrite-registry-evaluation.test.ts`, was removed from the suite on
December 22, 2026 because it covers no shipped code. To rerun it, check out `3ed48a4`.

The test-local harness covers both exact pairs, built-in conflict attempts,
malformed/unsafe authorities, path injection, query/data leakage, output identity
and non-destructive authority. These are feasibility fixtures, not tests of a
shipped registry. Targeted mutation results are recorded in the PR evidence.

Seven targeted single edits were killed by these assertions on December 7:
replace `strictHttpsUrl` with `new URL` (authority rejection); remove the
query guard (data exposure); omit destination approval (configuration rejection);
remove the exact-field schema check (script rejection); unanchor the source
path (unsupported-path rejection); accept every observed output (identity
rejection); and return `canDeleteSource: true` (authority assertion). Run the
command above after each edit and require an assertion failure, then restore
the file and require all four tests to pass. These mutations affect only the
test-local model.
