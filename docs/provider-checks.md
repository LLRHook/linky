# Preview providers and verification

## X source sensitivity labels

On December 7, 2026, the public [FxTwitter v2 OpenAPI schema](https://api.fxtwitter.com/2/openapi.json) described `APITwitterStatus.possibly_sensitive` as a boolean and `quote` as another status or a tombstone. Linky reads this field on the outer status and its quote chain before deciding whether the post can form a panel or translation. `true` means **sensitive**, explicit `false` throughout the chain means **clear**, and missing, malformed or unavailable labels mean **unknown**. Clear records a provider label, not a content inspection or guarantee of safety.

Every requested visible X status uses this bounded, cookie-free status lookup, including text-only posts, multiple links, translation-disabled requests, `/fix`, **Fix with Linky**, refresh and **Retry preview**. A positive label stops the whole delivery before copied captions, thumbnails, media, native fixer publication or source deletion. Labels in the initial link window are checked before other URL resolution; newly admitted manual links are checked after share normalization, as described below. A later adapter or recovery provider cannot override that decision. Manual requests receive only a quiet explanation and angle-bracketed original X links. Discord spoilers, suppressed links and code still skip lookup entirely.

Each delivery checks at most four X statuses concurrently so a single message with more than eight links does not exhaust the shared lookup pool. Manual delivery rechecks its final three-link window after mobile shares normalize and deduplicate, checking newly admitted X IDs while retaining earlier labels. A positive label remains sticky across both stages.

The status adapter permits at most **eight distinct status-and-language lookups in flight globally per bot process**, shared across servers and automatic/manual requests. Cached results and duplicate in-flight requests reuse their existing lookup. If another server or concurrent delivery fills all eight slots, a new uncached lookup immediately returns **unknown** without a network request; there is no capacity wait or retry queue. Provider failures, the five-second request deadline, the 20-second shared-lookup wait limit, and missing or malformed labels can also produce unknown. Per-delivery concurrency prevents self-overflow but does not guarantee a label under cross-server saturation. Unknown keeps the existing preview behavior and is not a safety guarantee.

The direct URL rewriter has no status JSON or sensitivity labels of its own. Neither Discord embed confirmation nor the configured `fixupx.com` / `vxtwitter.com` HTML recovery path supplies a label to Linky. When the status API is unavailable, omits the label, or is absent from a custom integration, the decision stays unknown and the existing panel/rewrite/fallback policy continues. Unknown is never described as verified safe. No classifier, authenticated lookup or reveal override is provided. X reply filtering, Truth Social sensitive/CW handling and Bluesky labels remain independent provider rules.

## Provider catalogue and verification

Reviewed September 29, 2026. Provider availability changes independently of Linky. A successful HTML response, a Discord embed and actual video playback are separate observations. Dated samples below retain their original test dates.

Linky's catalog accepts fixed HTTPS hosts and post-shaped paths. It does not fetch arbitrary URLs supplied by members. Discord generates previews; Linky checks the returned embed's post identity before removing the source. Known video paths and videos identified by translation metadata require a video reference. Caption-mode translated text is checked as delivered content rather than waiting for an intentionally suppressed native embed.

Discord returns one of two preview formats. A conventional embed carries `video`, `image` or `thumbnail` fields. A [component link preview](https://docs.discord.com/developers/link-previews/component-embeds) has embed type `components` and none of those fields: its single Container lists display components, and media sits in a Media Gallery. Linky counts a gallery item only after Discord has fetched it, which is when the item has a proxy URL, an `image/` or `video/` content type and, when Discord states one, loading state 2. An image post needs any such item; a Reel or a post identified as video needs a `video/` item. A caption-free expectation fails when the Container holds post text directly (the author line sits inside a Section and does not count). A card with no fetched gallery media, a card for another post and a malformed payload stay unconfirmed, and the original is kept.

| Platform | Candidates, in order | Selection evidence and limits |
| --- | --- | --- |
| X/Twitter | A Linky block from FxTwitter status data (`api.fxtwitter.com`) for a lone text-only post or one with X-hosted media, otherwise `fixupx.com`, `vxtwitter.com` | FxEmbed and BetterTwitFix are separate implementations. `fxtwitter.com` is an alias of the primary, and `fixvx.com` is an alias of the alternate; aliases are not independent recovery providers. |
| Instagram | OGInstagram: a Linky block from `oginstagram.com` post data for a lone post, otherwise its caption-free `g.oginstagram.com` gallery | OGInstagram produced matching image previews for two public posts and video metadata for a public Reel in Discord. These samples establish a useful provider, not an uptime or playback guarantee. No verified alternate is configured since Instagram7's hosts stopped resolving; `fkinstagram.com` and `instagram7.com` identify earlier previews only. Legacy `/tv/` links use the `/p/` route, which serves any shortcode; no real IGTV post has been checked. |
| TikTok | `tnktok.com` | fxTikTok supports long post URLs and mobile shares. Linky resolves first-party `/t/`, `vm.` and `vt.` shares to their exact public video or photo before rewriting. Unresolved shares cannot be confirmed by an arbitrary canonical TikTok embed. No verified alternate is configured. |
| Bluesky | A Linky block from the public AppView (`public.api.bsky.app`) for a lone text-only post or one with images, otherwise `bskx.app`, `fxbsky.app` | VixBluesky returned image and video metadata for current public examples. FxBluesky returned text but no media URL in sampled HTML; actual Discord checks decide whether a fallback is useful. |
| Reddit | `vxreddit.com`, redrawn as a Linky block for a lone text or link post; `rxddit.com` for blocked share redirects only | `redd.it` post IDs and mobile post aliases normalize directly. App `/s/` shares first try Reddit; HTTP 403, 429 or 5xx can use FixReddit's public redirect within the same four-hop/four-second budget. Only validated public Reddit post destinations proceed to vxReddit. No verified alternate media provider is configured; gallery shortcut URLs and feeds remain excluded. |
| Facebook | `facebed.com` | On October 14, 2026, the reported `/share/r/` link resolved through Facebook's 302 to `/reel/1060921586772217` from both a residential network and Hostinger. Facebed returned a 720×1280 `og:video` MP4 for the Reel and `/page/videos/` forms; its `og:url` names either form, so Linky matches by numeric video ID. A Facebook login wall returns no video and is rejected. |
| Twitch clips | `fxtwitch.seria.moe` | The maintainer's clip returned canonical clip identity and video metadata. Its media URL uses the provider's shortening service. Linky requires no Twitch or shortening-service credential. Streams and VODs are excluded. |
| YouTube | Native video preview; public-page community cards | Counts and optional comments use YouTube Data API v3. Public `/post/` text and images use a separate cookie-free page lookup. Statistics and authored community cards never substitute for video playback evidence. |
| Mastodon | Signed-out status APIs on exactly `mastodon.social` and `hachyderm.io`; images on `files.mastodon.social` and `media.hachyderm.io`, respectively | Local public statuses only, explicit non-sensitive label and no content warning. Governed by Articles, with zero redirects and no generic article fallback on these two instances. Audio, video and boosts are excluded. |
| Leetify matches | Leetify's public API, `api-public.cs-prod.leetify.com`, with the server's or operator's key | `/public/match-details/ID`, `/app/match-details/ID` and `/home/feed/cs/ID/USER` links only. Governed by Articles, with zero redirects and no page fallback, because every match page has the same generic metadata. |
| Pixiv | First-party signed-out `www.pixiv.net/ajax/illust/ID` and `/pages`; Discord fetches images directly from `i.pximg.net` | Independent `pixiv` switch (default on, matching existing platforms); public static artworks with verified `xRestrict === 0` only. Up to four ordered images; partial galleries show images shown/available. Always retains the source, including Replace mode. No generic article fallback. |

Sources: [FxEmbed documentation](https://docs.fxembed.com/guide/getting-started/), [BetterTwitFix](https://github.com/dylanpdx/BetterTwitFix), [OGInstagram](https://github.com/seirenkr/OGInstagram), [fxTikTok](https://github.com/okdargy/fxTikTok), [VixBluesky pinned README](https://github.com/Lexedia/VixBluesky/blob/37280716ff389847d8f410edcc7258e550dccf63/README.md), [vxReddit pinned README](https://github.com/dylanpdx/vxReddit/blob/d3f7876fb3fc9045aebcca6fa41d0352ec3697c6/README.md), [fxTwitch pinned README](https://github.com/seriaati/fxtwitch/blob/4519f7ad601077d5e8226895d04348657d97b656/README.md), and [Facebed at 0059c87](https://github.com/facebed/facebed/tree/0059c87a9856c31de947fdaeb4ce285521c6c118).

## Repeatable checks

On September 18, a public Instagram mobile share resolved from Hostinger through HTTP 302. A Reddit app share returned HTTP 403 and stayed unchanged; its canonical `/comments/` URL and deterministic `redd.it` form avoid that resolution step. Tests reject unsafe redirects, non-public DNS answers, loops, excess hops and expired requests. These observations do not guarantee all mobile shares resolve.

### Pixiv artwork pilot

Victor approved the first-party signed-out pilot on December 7, 2026. Fixed `www.pixiv.net/ajax/illust/{id}` and `/pages` JSON requests use pinned public DNS, a five-second shared deadline, 512 KiB per response, no redirects, cookies or Referer. Metadata must match the requested ID and explicitly supply `xRestrict === 0`, `restrict === 0`, `isUnlisted === false`, static illustration/manga type and a positive bounded page count. Pixiv's internal `sl` sanity level is not gated; this pilot follows the owner-approved `xRestrict === 0` rating gate. The complete pages response must match that count and contain only validated HTTPS `i.pximg.net` static images, preferring regular then small URLs. Linky never requests the CDN. It preserves API order and shows at most four images sharing the canonical URL ([Discord maintainer explanation of image aggregation](https://github.com/discord/discord-api-docs/issues/4129)); excess pages show an explicit shown/available count. Every automatic Pixiv delivery retains its source in Reply, even under Replace mode, without source embed suppression. Manual commands also retain sources. The independent `pixiv` toggle defaults on like existing platforms. Pixiv is unconditionally excluded from Articles; profiles, novels, legacy URLs, restricted/unverified/deleted and ugoira cannot fall through. `/diagnose` reads only short-lived recent metadata observations, distinguishing partial, restricted/unverified, unsupported, unavailable and failed cases; no diagnostic fetch occurs.

The supplied Hostinger probe on December 7 returned HTTP 200 (`error:false`) for artwork `124748386`, `illustType:0`, `xRestrict:0`, `aiType:1`, `pageCount:3`, and three ordered `/pages` images. `142030918` returned 404. An image HEAD without Referer returned 200 `image/jpeg` for Discordbot and 403 for Linky. These are reachability observations, not evidence that Discord renders a gallery or every client displays the images. Live desktop/iOS/Android single/multi/partial checks remain pending. Phixiv is excluded because it uses authenticated sessions; no third-party Pixiv provider or credentials are configured. The undocumented AJAX contract is a pilot dependency, not a stable public API guarantee.

### Threads evaluation - December 7, 2026 (DEFER)

`FEAT-1796648646` is deferred by owner decision. Linky excludes `threads.com`
and `threads.net`, including their subdomains, from `ArticlePreview`, closing
pre-existing generic article fetches and cards. Discord's native unfurl remains
available independently of Linky.

The December 7 signed-out Windows observation of [Threads robots.txt](https://www.threads.com/robots.txt)
records `User-agent: *` with `Disallow: /`; the named Discordbot rules permit post
paths, but Linky's user agent has no such permission. Meta's tokenless
[oEmbed contract](https://developers.facebook.com/docs/threads/tools-and-resources/embed-a-threads-post/)
returned only placeholder HTML requiring embed.js, and prohibits extracting
post text or media for other uses. FixThreads source review found logged-in
session cookies and proxy rotation, incompatible with Linky's cookie-free,
no-bypass rules. A same-day read-only Hostinger probe returned HTTP 200 with
article metadata in the `<head>` for the two public controls; reachability does
not resolve those restrictions. The private L1 report, `threads-robots.txt`
and `hostinger-probes-2026-12-07.txt` retain the bounded evidence. No Threads
provider or Linky card is enabled.

### Mastodon status pilot

The fixed instance list is `mastodon.social` and `hachyderm.io`, governed by Articles. Each uses its own anonymous `GET /api/v1/statuses/ID` endpoint with pinned public IPv4 DNS, no cookies or credentials, zero redirects, a five-second deadline and a 512 KiB cap. Only matching local public statuses with explicit `sensitive:false` and no content warning qualify. Unlisted, private, direct, sensitive, warned, boosted, remote/federated, unavailable, mismatched and non-status pages keep their source without generic article fallback. Unknown instances retain generic article behavior and never become Mastodon API hosts. The first approved static image uses only `files.mastodon.social` or `media.hachyderm.io` for its owning instance, respectively; Discord retrieves it directly. Linky never follows `remote_url`; audio and video are excluded.

Signed-out Hostinger probes on December 7, 2026 returned JSON with HTTP 200 and zero redirects for mastodon.social statuses `117746010667745733` (image) and `117717532634152564` (text), and hachyderm.io statuses `116081447576381423` (image) and `117230624169264153` (text). Both instances advertised a 300-request rate limit and 15-second cache-control. The hachyderm image ID returned 404 on mastodon.social; hachyderm status `117746041512966041` supplied sensitivity and content-warning labels and is rejected. These are provider-reachability observations. Offline fixtures prove card preparation, policy and confirmation matching; they do not establish a live Discord render or image display on a client. Contract: [Mastodon status endpoint](https://docs.joinmastodon.org/methods/statuses/#get) and [Status entity](https://docs.joinmastodon.org/entities/Status/).

### Leetify matches

Linky requests `GET /v2/matches/ID` from Leetify's [documented public API](https://api-public-docs.cs-prod.leetify.com/) with the server's own key, or else the operator's, a five-second deadline, a 512 KiB cap and zero redirects. Leetify allows 60 requests a minute and 10,000 a day per key; the shared article limit of 30 lookups a minute stays below that. The card's credit, link wording and unmodified metrics follow Leetify's [developer guidelines](https://leetify.com/blog/leetify-api-developer-guidelines/), which also limit caching to eight hours; Linky caches for five minutes in memory.

On December 26, 2026 the API returned HTTP 401 without a key, and a match page served only generic site metadata. The website's own undocumented API needs no key, but it answered `bot_check_required` after about 25 quick requests, so Linky does not use it. In that API, several FACEIT matches reported 0 rounds for one team while the players' own round counts were right, so the card takes the higher of the two. The fixtures use the documented response shape. No keyed response or live Discord render has been checked yet.

On December 30, 2026 the website's router defined feed posts as `feed/:game/:matchId/:userId`, and the first ID of a shared feed post was the match while the second was a player's Leetify user ID. Linky reads the match ID from Counter-Strike (`cs`) feed posts and does not send the user ID.

A key added with `/leetify` is first checked at `GET /api-key/validate`. On December 26, 2026 that address answered 200 for a working key and 401 for a missing or invented one.

### Reddit conventional embeds

Linky adds vxReddit's documented `?legacy` switch to every Reddit preview URL, before any fragment. vxReddit's default response now advertises a Discord component preview; when this switch was adopted, Linky's Gateway and REST confirmation path inspected conventional embeds only. The legacy switch requests that format from the same provider, and Reddit previews still use it. Original-post buttons still open Reddit, and a missing or unrelated preview still preserves the source.

On December 26, 2026 the embed Discord stored for a reported text post had its title cut off at `...` and its Markdown links shown raw, ending mid-address. Discord does not render that Markdown in the card, so Linky now redraws a lone text or link post as its own block from the same embed. vxReddit sends metadata only to social-preview bots and redirected Linky's own user agent to Reddit, so Linky does not read vxReddit directly. Reddit's `.json` address returned HTTP 403 from the hosted server, while its public oEmbed address returned the whole title to Linky's own user agent. The block has not been checked in a live Discord client yet.

On October 16, 2026, local and Hostinger probes of the reported ColumbiaMD image post (`1x3j1s3`, including its `#lightbox` fragment) returned HTTP 200 with a `discord:component-embed` payload by default. Adding `?legacy` omitted that payload while retaining the canonical post URL and image metadata. Linky's provider control accepted the legacy image metadata. Automatic Replace/Reply and manual command fixtures cover the same URL, source preservation and controls. These observations establish provider metadata and offline delivery behavior; they do not establish a live Discord render. The reported post is retained in `ops/preview-corpus.json`. See the [vxReddit legacy option at 990860a](https://github.com/dylanpdx/vxReddit/blob/990860a01ca865774b0e77b5de9af76b54947900/README.md#extras).

### Reddit app-share recovery

On September 29, the reported `/r/nflMenace_com/s/fJmIbjYad6` share reproduced the HTTP 403 on Hostinger. Changing GET to HEAD or using an explicit LinkyBot user agent did not resolve it. [FixReddit's documented share route](https://github.com/MinnDevelopment/fxreddit#example-embeds) returned a canonical post redirect, while [vxReddit's implementation](https://github.com/dylanpdx/vxReddit/blob/main/vxreddit.py) resolves shares before retrieving Reddit media and generating previews. The direct vxReddit control for this post played to completion in GAMBA's Chrome Discord client.

Linky uses the existing first-party lookup, then one fixed `rxddit.com` redirect fallback on a blocked or server-error response. The fallback receives only the original share path, with no tracking query, cookies or credentials. Every requested hop rechecks and pins public IPv4 DNS; no HTML or media body is downloaded. Malformed destinations, login pages, loops, deadlines and unsuccessful fallback responses preserve the original. The resolved post goes through the existing vxReddit preview and post-identity checks before automatic source deletion. This is a redirect fallback, not a claim that FixReddit's media service is consistently available; its maintainer describes best-effort hosting and no active maintenance commitment.

The scoped candidate also automatically replaced the reported app share in GAMBA in 2.411 seconds, with matching video metadata before source deletion. Its 4.907-second clip played to completion in Chrome Discord at 1106×720. An unavailable-share control produced no replacement and retained the source. These selected checks do not establish general latency or mobile-client playback.

Controlled Discord checks that day confirmed the previously reported X text post both directly and with attribution in under half a second. One Instagram Reel produced useful video metadata around 7.5 seconds, after the old check had ended; the Instagram Gateway window now allows eight seconds and still wakes immediately on success. Empty Instagram media cards remained unusable after 20 seconds. The historical captioned image post had a working OGInstagram gallery while Instagram7 lacked media. Keep those causes separate; a longer wait cannot repair an empty provider response.

On October 14, 2026, the hosted bot posted the Facebed link for the reported Facebook Reel to GAMBA. Discord generated a `video` embed (720×1280) through its media proxy, which returned `video/mp4` bytes; Linky's preview matcher accepted that embed, and the clip played in Chrome Discord. The check message was deleted. This observes one public Reel, not mobile-client playback or general availability.

### Provider metadata control

`npm run check:providers` (after `npm run build`) normalizes mobile shares through Linky's bounded resolver, fetches every catalog provider for each entry in `ops/preview-corpus.json` with Discord's crawler user agent and asks Linky's own preview matcher whether the returned Open Graph metadata would satisfy it. It is the first of three separate observations: provider metadata, Discord's generated embed, and playback on a client. A passing corpus says nothing about the other two. Pass `--json` for a machine-readable report, or one or more `https://` links instead of the corpus for an ad hoc check. Every corpus entry records an expected media kind; a provider that answers with the wrong kind is shown but does not pass the entry.

On September 19, the nine-entry corpus (public X text, Instagram Reel, TikTok share link and long URL, Bluesky image, Reddit video, gallery and image, Twitch clip) met every expectation from a residential network. fxTikTok answered ten additional cold NBA posts with video metadata in under one second each, and its generated video URL redirected to a signed TikTok CDN URL that returned bytes in under one second; provider latency does not explain the four unconfirmed TikTok previews in the September 18 window. fxTikTok publishes the canonical `/@user/video/ID` post URL for `/t/` and `vm.` share links, which Linky's matcher rejected as a different post until the September 18 fix; that defect is the only confirmed cause and the share-link case is now in the corpus. OGInstagram returned HTTP 403 to the crawler user agent from the same network, so the Instagram fallback had no evidence of working that day; instagram7 still served the Reel with video metadata. vxreddit publishes `og:url` without the subreddit segment, which Linky already accepts. Repeat the control from the bot host before treating any provider result as a hosted observation.

### Instagram recovery

OGInstagram at `oginstagram.com` is the only Instagram provider; caption-free previews use `g.oginstagram.com`. Automatic reposts and manual fixes both use it. If Discord does not return useful media for the requested post, the original stays intact; an error card or a Reel thumbnail without video metadata does not count as success. No additional API key or operator setting is required. Instagram7 (`instagram7.com`, then `fkinstagram.com`) is retired: its hosts still identify previews Linky posted earlier and are never generated.

On October 7, 2026, `instagram7.com` and its normal/gallery subdomains no longer resolved, matching the [upstream domain-down report](https://github.com/Bl0ck154/InstaFix-Revived/issues/3). Linky now uses the same service at `fkinstagram.com` for previews and caption lookup. Its provider ID stays `instagram7`, and old preview URLs remain recognizable without being generated as new candidates. Local crawler checks returned matching image metadata and JPEG bytes for public post `DeIfsDPo0zx`, a caption-free gallery for the same post, and matching video metadata and MP4 bytes for Reel `DdFKS1ABmK4`. The caption API retained its expected shape. OGInstagram returned a Cloudflare HTTP 403 challenge from this network. These checks did not observe Hostinger, Discord rendering or client playback.

On November 18, 2026, the production archive showed 0 of 29 finalized Instagram attempts confirmed across November 17 and 18 (UTC days), against 5 of 5 on November 16. Two causes combined. `fkinstagram.com` no longer resolved from public resolvers or the bot host. OGInstagram, the alternate, has served a component preview to every bot since [its October 18 change](https://github.com/seirenkr/OGInstagram/commit/84f2c4b), and documents no switch back to a conventional embed. Four probe messages in the bot's own test channel, deleted afterwards, returned embed type `components` for `oginstagram.com` and `g.oginstagram.com` links: a Media Gallery item with `video/mp4` for Reel `DdFKS1ABmK4` and `image/jpeg` for post `DeIfsDPo0zx`, each with a proxy URL and loading state 2. Linky's matcher read only conventional fields and rejected them all. It now reads the gallery as described above. These probes observed Discord's metadata for two public posts, not client rendering or playback.

The same day Linky stopped generating `fkinstagram.com` links. Until then every Instagram attempt posted the dead link, waited out the eight-second window and only then edited to OGInstagram; caption lookup and Media-first media still used the dead host. The upstream report names no replacement. OGInstagram is now the first and only provider, and caption lookup reads its ActivityStreams response (see [Instagram media](instagram-media.md)). Read-only requests from the bot host showed `/p/` serving Reel shortcode `DdFKS1ABmK4` and `/tv/` returning HTTP 404, so legacy `/tv/` links are sent to `/p/`. No Discord preview was observed for this change; the component-preview probes above used the same `oginstagram.com` and `g.oginstagram.com` URL forms.

The [OGInstagram maintainer's README](https://github.com/seirenkr/OGInstagram/blob/87110e42eb4b4b99ef4ec09c97c6971e95f97ce7/README.md) documents the normal `oginstagram.com` URL form and its `www` alias. Gallery and direct-media modes use the same service, so Linky does not count them as independent fallbacks. Private, restricted and unavailable posts can still fail.

On September 12, public posts `DdKVPMEhTXe` and `DdFwAIqgncQ` returned image previews through OGInstagram in Discord, and Reel `DdFKS1ABmK4` returned video metadata. The synthetic unavailable post `LinkyMissingPost20260912` returned an error card without media. Hostinger received HTTP 403 from OGInstagram during a separate probe while Discord successfully embedded the same post; a server-side HTTP probe must not veto a successful Discord preview.

### Instagram fallback qualification — December 7, 2026 (DEFER)

`FEAT-1796648644` closes as a deferred evaluation. Keep OGInstagram
(`oginstagram.com` / caption-free `g.oginstagram.com`) and existing **Retry
preview** behavior. No independent candidate cleared the bot-network
metadata/media qualification gate. No provider or recovery order changes.

This dated assessment combines L1's signed-out Windows probes and source review
with the driver's read-only probes from the Hostinger production host, all on
December 7, 2026. Both used the same photo `DeIfsDPo0zx` and Reel `DdFKS1ABmK4`
with a Discordbot user agent, without cookies or authentication. The driver
retains the sanitized L1 report and `hostinger-probes-2026-12-07.txt` in the
private run evidence. Signed offload addresses are deliberately omitted here.

Recognition means Linky accepts a source URL and preserves its post identity.
Metadata means an HTTP response describes media for that identity. Media
loading requires fetching the required media successfully; an offload redirect
or a player tag alone does not prove this. Discord confirmation requires its
loaded matching preview; playback requires observing the actual client player.

| Stage and sample denominator | Windows result | Hostinger result |
| --- | --- | --- |
| Source recognition, same photo and Reel | 2 tried / 2 recognized by the existing parser (offline recheck) | Not a network-dependent stage; no separate parser trial |
| OGInstagram gallery pages, two posts | 2 tried / 2 with matching identity, empty description and media metadata; Reel video metadata present | 2 tried / 2 HTTP 200 with matching identity, empty description and image references; the saved excerpt does not establish Reel video metadata |
| OGInstagram Reel offload | 1 tried / 1 redirect to a `scontent.cdninstagram.com` MP4; 0 full media loads confirmed | 0 tried / 0 full media loads confirmed (signed baseline offload was not probed) |
| vxinstagram pages at `fxig.seria.moe`, two posts | 2 distinct posts tried / 2 eventually HTTP 200; an initial request was 404. Photo identifies the post and offers a thumbnail; Reel advertises MP4 | 2 tried / 2 HTTP 200; photo identity and thumbnail reference, Reel player metadata present |
| vxinstagram offload routes, photo and Reel | 2 tried / 0 qualified full-media routes: photo redirects to a third-party thumbnail, Reel loops | 2 tried / 0 qualified full-media routes: same thumbnail redirect and Reel failure |
| Independent candidates clearing the complete metadata/media gate | 0 | 0 |
| New Discord desktop confirmation / playback trials | 0 tried / 0 confirmed | Intentionally skipped after candidate gate failure |
| New Discord mobile confirmation / playback trials | 0 tried / 0 confirmed | Intentionally skipped after candidate gate failure; no mobile device available |

These counts describe unique post or route cases, not request attempts or a
success-rate estimate. The broader Windows candidate screen below has no
uniform per-host corpus or request-count ledger, so it must not be pooled into
a numerical provider comparison. No mixed carousel or unavailable control was
tested in this run (0 tried). The minimum of two posts per supported shape plus one
unavailable control was **not met**; this is an abstention, not qualification.
The November incident and earlier Discord observations above remain separate
historical samples. This small selected corpus makes **no comparative uptime
claim**.

| Candidate screened on Windows | Observed contract and reason it cannot qualify |
| --- | --- |
| [vxinstagram](https://github.com/Lainmode/InstagramEmbed-vxinstagram), `fxig.seria.moe` | Independent implementation, but Reel `/offload/DdFKS1ABmK4/0.mp4` returns HTTP 302 with `location: &dl=1`, a self-loop (also reproduced on Hostinger). Photo offload returns 302 to SnapSave's `d.rapidcdn.app/thumb`, a thumbnail. Source review finds unconditional carousel captions and `.Take(4)` truncation; no live mixed carousel was found. Donation banners enter oEmbed about one request in seven by source logic, not a measured frequency. The hosted endpoint shares the `seria.moe` operator with Linky's Twitch provider, concentrating operator risk. `vxinstagram.com` and `www.` returned 404 twice; `d.` failed TLS. Placeholder privacy policy and SnapSave dependency leave provenance concerns. |
| [InstaFix](https://github.com/Wikidepia/InstaFix) / [InstaFix Revived](https://github.com/Bl0ck154/InstaFix-Revived) | `eeinstagram.com`, `uuinstagram.com` and `hhinstagram.com` include captions. The first Reel returned not found; others exposed a player or streamed until timeout. `g.eeinstagram.com` and `g.uuinstagram.com` did not resolve: no working caption-free `g.*` host was established. Revived's prior hosted demo was taken down after a trademark complaint; optional cookie/proxy helpers do not establish an eligible service. |
| [zzinstagram / InstaEmbedRouter](https://github.com/Knoppiix/InstaEmbedRouter) | Router over InstaFix and vxinstagram, not independent recovery. `n.` returned vxinstagram output; `d.` and `g.` returned embed failure / post not found. No license found in the reviewed repository. |
| `kkinstagram.com` | Ad-supported closed service; 302 to Instagram CDN, Reel yields only a cover JPEG and no exact `og:url` identity. `kkscript.com` returned 404. |
| EmbedEZ (`g.embedez.com`) | HTTP 307 to an ad-supported download page at `embedez.com/download`, rather than an attributable embed. |
| `instagramez.com` | HTTP 307 to ad network `www.effectivegatecpm.com`; rejected. |
| `ddinstagram.com`, `fkinstagram.com`, `instagram7.com` | NXDOMAIN in this screen. Retired aliases do not supply a new independent provider. |
| Meta tokenless Instagram oEmbed | Tested v25 and v27 endpoints return placeholder blockquote / script HTML only. No usable media supplied to Linky; Discord cannot execute the script to load a post. |

Only the baseline and `fxig.seria.moe` pair were repeated on Hostinger; the
remaining rows are Windows/source-review findings, not bot-network trials.
Revisit after an independent candidate supplies exact identity, caption-free
complete galleries and working Reel media, with acceptable provenance and
terms. Then run the complete minimum corpus, repeated metadata/media checks,
and authorized desktop/mobile confirmation and playback trials before enabling
any fallback. Until then unsuccessful Instagram previews preserve the source
and use the same existing Retry path.

### Regression and live checks

Offline tests cover strict hosts, post identities, known provider errors, delayed/missing previews, bounded fallback, attachments, source edits, permission changes and durable ownership. Canonical Reddit URLs match by post ID; Twitch aliases match by clip ID; Facebook Reel and page video forms match by video ID. Bluesky identity uses actor and record key; Linky does not resolve handles to DIDs.

For authorized live tests, use current public posts and a dedicated channel. Record source URL, provider, Discord embed identity, image/video presence, source preservation and cleanup. Use the [vxReddit maintainer test list](https://github.com/dylanpdx/vxReddit/blob/d3f7876fb3fc9045aebcca6fa41d0352ec3697c6/tests.sh) and provider READMEs for reproducible samples. Keep private message bodies, API keys and signed media URLs out of reports.

Test an unavailable post too: Linky must preserve the original and offer an owned Retry notice. Retry uses the same provider when no alternate is configured. Confirm playback separately in a Discord client; never mark it passed from embed metadata alone.

Recent provider observations in `/diagnose` describe a last check, not global service uptime. They expire from diagnostic relevance after 15 minutes and are lost on restart.

On September 18, public Google community gallery and Veritasium text posts passed exact Discord echo checks and a Discord client rendering check. A two-message control used identical content with the Google link suppressed and the public Jack X post visible. Without explicit cards, the X preview appeared immediately. With the two explicit Google image cards, the X preview was absent from send, Gateway and REST checks through 20 seconds while both community cards matched. Both temporary controls were removed. This supports the bounded separate-message rule for community/native mixtures; it does not establish behavior for every Discord client or provider.

The same release check visually confirmed a standalone X preview, a Compact Instagram caption with an OGInstagram image, a Media-first caption-free OGInstagram image, and a manual Instagram mobile share resolved to its canonical post with its Original post control. The mobile share's caption lookup was unavailable, so the provider's untranslated caption remained as documented. The public Reel `DdFKS1ABmK4` had matching Instagram7 metadata, a video URL and Discord proxy URL, but the checked Chrome client still showed a blurred placeholder. That Reel observation confirms metadata only; playback was not verified.

## Controlled corpus stages

Run each stage separately after `npm run build`. Provider metadata, Discord confirmation and client playback have independent dates. Offline URL recognition is a fourth observation in the support snapshot below.

| Controlled case | Metadata (date/result) | Discord embed (date/result) | Client playback (date/result per client) |
| --- | --- | --- | --- |
| Instagram Reel | 2026-10-07: Instagram7 video metadata; OGInstagram HTTP 403 | 2026-11-18: OGInstagram component video fetched; four controls across Reel/image and normal/gallery forms | Desktop: Unknown; iOS: Unknown; Android: Unknown. The 2026-09-18 Chrome check showed a blurred placeholder, without verified playback. |
| Reddit reported app share | 2026-09-29: bounded redirect resolved on the host | 2026-09-29: matching vxReddit video before replacement | Desktop Chrome: 2026-09-29 played to completion; iOS: Unknown; Android: Unknown |
| Facebook Reel | 2026-10-14: proxy returned MP4 bytes (separate from provider HTML) | 2026-10-14: matching Facebed video embed | Desktop Chrome: 2026-10-14 played; iOS: Unknown; Android: Unknown |
| Added GIF, synthetic unavailable, `!nolinky`, NASA article controls | 2026-12-07: GIF (`fixvx` animated `.avif`; `fixupx` lacked media tags), synthetic unavailable (`oginstagram` HTTP 200 `Post unavailable` from Hostinger; HTTP 403 from local IP), `!nolinky` suppressed, NASA article HTTP 200 metadata | Unknown: runner implemented; no live run recorded | Desktop: Unknown; iOS: Unknown; Android: Unknown |

Historical observations above keep their original dates and do not count as current evidence after the review window.

### Metadata stage

Use `npm run check:providers -- --json`. `gif` accepts video metadata, an explicit `.gif` image URL, or `gifconvert.vxtwitter.com` animated GIF-converted assets; it does not prove animation in a client. Unavailable controls require an explicit not-found response or a matching known error card from every candidate; network failures, HTTP 403/5xx challenges and unrecognized URLs cannot pass them. `!nolinky` suppresses normalization and requests. Article candidates use the existing bounded `ArticlePreview` lookup and authored-card matcher, rather than accepting arbitrary Open Graph titles as articles.

### Discord embed stage

Use a separate bot in a dedicated channel that you are authorized to test. Set `LINKY_PREVIEW_BOT_TOKEN` in the process environment using the existing credential mechanism, then run `npm run check:embeds -- --channel AUTHORIZED_TEST_CHANNEL`. The command requires both explicit inputs and never reads `.env`. Do not put a token on the command line or save it in a report. Build first. No login runs from `npm test` or CI.

The runner posts the first configured candidate for each eligible corpus entry (authored metadata cards for articles), with mentions disabled, and arms `PreviewWatcher` before sending. It uses the same 4/8/10/15-second Gateway windows and bounded REST reconciliation as delivery. It records dated `confirmed`, `unconfirmed`, `unavailable-met`, `unexpected-preview`, `skipped`, `suppressed`, or `aborted` rows. `observedIdentity` is a SHA-256 digest of the normalized identity accepted by the matcher; neither raw post URLs nor Discord identifiers are published. Confirmation describes matching metadata only. An unavailable control passes (`unavailable-met`) only when Discord renders a recognised provider error card and no non-error preview; silence remains `unconfirmed`, and any useful, wrong-identity or URL-less non-error preview fails (`unexpected-preview`). Suppression posts nothing. The runner deletes only its own messages in `finally`, retries a failed deletion once, closes the client on errors and SIGINT/SIGTERM, and reports unresolved cleanup (including ambiguous send failures/timeouts where Discord may have created a message) as `cleanup: failed` (`cleanupFailed: true`). Verify the channel is clean if the process is forcibly killed or Discord refuses deletion; no process can guarantee remote deletion while its credentials/network are unavailable.

### Client playback stage (manual)

Entry state: use the same controlled public corpus and authorized test channel, a signed-in Discord desktop client and willing operators with iOS and Android devices. Repost a single eligible candidate with mentions disabled for inspection; the embed runner removes its messages immediately and is not a persistent playback fixture.

1. Record the UTC date, corpus label, provider, expected shape, client and client version in a private operator worksheet. Keep message/channel IDs and media URLs private.
2. On desktop, open the matched preview. For video/GIF, press Play if needed and watch through completion or a full animation loop. For images/galleries, open and inspect the expected items in order. For text/articles, inspect the title, text and Original post destination. A thumbnail/player outline or proxy HTTP response alone cannot pass playback.
3. Repeat on iOS and Android independently. An unavailable control must not show useful media, and intentional `!nolinky` must not cause an automatic Linky post. Record each attempted/observed count, including failures and missing clients. Mark a client Unknown if it was not inspected.
4. Delete the temporary messages and verify cleanup. PASS means the expected content was visibly rendered/played on the named client; FAIL means an attempted controlled check did not meet that expectation. Do not infer mobile behavior from desktop.

No client playback has been added by implementing this tooling. Publish only reviewed, sanitized aggregates. The GIF corpus source is the maintainer's [testGifTweet fixture](https://github.com/dylanpdx/BetterTwitFix/blob/main/vx_testdata.py); this establishes fixture selection, not a new live observation.

On December 7, 2026, the extended 15-entry corpus was probed with a five-second provider deadline. From the local operator network, 13 of 15 entries met their expectation (including X GIF via `vxtwitter`'s animated `gifconvert.vxtwitter.com` `.avif`, `!nolinky` suppression, and the NASA article); OGInstagram returned HTTP 403 for both the Reel and synthetic unavailable control, so the local run returned exit 1 (a challenge cannot establish an unavailable post). A read-only probe from the Hostinger bot host on the same date confirmed both OGInstagram entries returned HTTP 200 (`og:video` 720×956 for the Reel; `og:title="Post unavailable"` for the synthetic unavailable control), completing a composite verification with the local 13/15 result. A single check:providers run from the bot network covering all 15 entries and exiting 0 has not yet been executed directly. These are scoped HTTP metadata observations, not Discord or playback results. Existing entries and expectations remain intact.

## Dated preview support snapshot

This static snapshot is reviewed by an operator before publication. It covers only controlled corpus shapes, with a minimum of one attempted sample per provider/shape/stage/client. It contains no customer traffic, server or channel identifiers, source URLs, delivery records, credentials or quotas. No live availability badge or cross-stage aggregate is produced.

The **14-day review window** runs from each recorded UTC observation date, not the generation date. Exactly 14 days remains current; older observations display **Unknown**, retaining their last date and sample counts. Missing, zero-sample, incomplete and uncontrolled observations also stay Unknown. Desktop, iOS and Android are independent cells. The date in the heading is the snapshot review date; it never refreshes the dates of saved observations. A static published page must be regenerated for a later review date before relying on its displayed freshness.

`unavailable` and `unavailable-share` are negative controls: an Observed metadata cell means an explicit unavailable response met the control, not that useful media was delivered. `suppression` tests intentional bypass. Share recognition identifies a supported URL form only; canonical resolution is a separate online operation.

The December 7 metadata cells combine the controlled local run (13/15 passed; `fixvx` returned an animated `gifconvert.vxtwitter.com` `.avif` for the X GIF while `fixupx` emitted no media tags, and `fxbluesky` lacked an image tag while `vixbluesky` passed) with the same-day read-only Hostinger bot-host probe confirming HTTP 200 `og:video` and `Post unavailable` responses for the two OGInstagram controls. These are bounded sample results. No new Discord or playback checks were performed. Historical Discord dates below come from the Instagram recovery, Reddit app-share recovery and Facebook Reel observations above; the two desktop records are explicitly Chrome Discord. The remaining clients/stages are untested.

### Regeneration and operator review

1. Build with `npm run build`. Run the metadata stage independently and review its controlled public corpus output. The Discord stage requires explicit test-channel authority and credentials; the playback checklist requires a separate observation on each named client.
2. Aggregate controlled observations into `ops/preview-observations.json`. Each record accepts only `date`, `stage`, `provider`, `shape`, integer `attempted`/`observed`, boolean `complete`/`controlled`, and `client` for playback. The provider and shape must be known vocabulary. Counts describe samples meeting that stage's corpus expectation. Challenges, auth failures, deadlines and setup errors make an observation incomplete, rather than a known provider failure. Mark untested clients absent and record actual failure counts. Do not copy the raw embed/delivery report into this file.
3. Run `npm run report:support -- --as-of YYYY-MM-DD --recognition` (or `--json`) with the actual review date. The explicit `--recognition` option performs only the real offline recognition checks on the current corpus; it never fetches or resolves shares. Without it, recognition has no new observation. The command writes to stdout only and never publishes. Dates must be valid, observations cannot be in the future, and duplicate aggregates for the same cell/date are rejected.
4. Review every row against its controlled evidence. A fresh metadata result cannot populate a Discord or playback cell. Copy only the rendered Markdown between the snapshot markers below, then run `npm test`; its snapshot test pins this initial review to the reviewed input. For a later review, update that test's explicit review date alongside the snapshot. Commit the aggregate data and documentation together.

The validator rejects unknown fields and any identifier/URL/token/free-text value outside its closed public vocabulary; dates, counts and booleans are also validated. Rendered Markdown and JSON contain only the allowed public fields. Raw server/customer data remains in the private operator workspace and is never an accepted input to this renderer.

<!-- support-snapshot:start -->
Snapshot reviewed 2026-12-07; review window 14 days.
Unit: controlled corpus samples per provider, shape and stage. Observed means the recorded stage expectation was met for every attempted sample.
Failed describes only the attempted samples. Unknown covers missing, incomplete, zero-sample, uncontrolled or expired observations; dates and counts remain historical.
Coverage gaps: discord: 16 Unknown cells; client-playback/desktop: 16 Unknown cells; client-playback/ios: 16 Unknown cells; client-playback/android: 16 Unknown cells; metadata: 1 Unknown cells. See rows for provider and shape.

| Last recorded date | Stage | Provider | Supported shape | Attempted / observed | Client | Observation |
| --- | --- | --- | --- | --- | --- | --- |
| 2026-12-07 | recognition | article-metadata | article | 1 / 1 | - | Observed |
| 2026-12-07 | metadata | article-metadata | article | 1 / 1 | - | Observed |
| none | discord | article-metadata | article | 0 / 0 | - | Unknown |
| none | client-playback | article-metadata | article | 0 / 0 | desktop | Unknown |
| none | client-playback | article-metadata | article | 0 / 0 | ios | Unknown |
| none | client-playback | article-metadata | article | 0 / 0 | android | Unknown |
| 2026-12-07 | recognition | facebed | share | 1 / 1 | - | Observed |
| 2026-12-07 | metadata | facebed | share | 1 / 1 | - | Observed |
| 2026-10-14 | discord | facebed | share | 1 / 1 | - | Unknown |
| 2026-10-14 | client-playback | facebed | share | 1 / 1 | desktop | Unknown |
| none | client-playback | facebed | share | 0 / 0 | ios | Unknown |
| none | client-playback | facebed | share | 0 / 0 | android | Unknown |
| 2026-12-07 | recognition | fixupx | gif | 1 / 1 | - | Observed |
| 2026-12-07 | metadata | fixupx | gif | 1 / 0 | - | Failed |
| none | discord | fixupx | gif | 0 / 0 | - | Unknown |
| none | client-playback | fixupx | gif | 0 / 0 | desktop | Unknown |
| none | client-playback | fixupx | gif | 0 / 0 | ios | Unknown |
| none | client-playback | fixupx | gif | 0 / 0 | android | Unknown |
| 2026-12-07 | recognition | fixupx | text | 1 / 1 | - | Observed |
| 2026-12-07 | metadata | fixupx | text | 1 / 1 | - | Observed |
| none | discord | fixupx | text | 0 / 0 | - | Unknown |
| none | client-playback | fixupx | text | 0 / 0 | desktop | Unknown |
| none | client-playback | fixupx | text | 0 / 0 | ios | Unknown |
| none | client-playback | fixupx | text | 0 / 0 | android | Unknown |
| 2026-12-07 | recognition | fixvx | gif | 1 / 1 | - | Observed |
| 2026-12-07 | metadata | fixvx | gif | 1 / 1 | - | Observed |
| none | discord | fixvx | gif | 0 / 0 | - | Unknown |
| none | client-playback | fixvx | gif | 0 / 0 | desktop | Unknown |
| none | client-playback | fixvx | gif | 0 / 0 | ios | Unknown |
| none | client-playback | fixvx | gif | 0 / 0 | android | Unknown |
| 2026-12-07 | recognition | fixvx | text | 1 / 1 | - | Observed |
| 2026-12-07 | metadata | fixvx | text | 1 / 1 | - | Observed |
| none | discord | fixvx | text | 0 / 0 | - | Unknown |
| none | client-playback | fixvx | text | 0 / 0 | desktop | Unknown |
| none | client-playback | fixvx | text | 0 / 0 | ios | Unknown |
| none | client-playback | fixvx | text | 0 / 0 | android | Unknown |
| 2026-12-07 | recognition | fxbluesky | image | 1 / 1 | - | Observed |
| 2026-12-07 | metadata | fxbluesky | image | 1 / 0 | - | Failed |
| none | discord | fxbluesky | image | 0 / 0 | - | Unknown |
| none | client-playback | fxbluesky | image | 0 / 0 | desktop | Unknown |
| none | client-playback | fxbluesky | image | 0 / 0 | ios | Unknown |
| none | client-playback | fxbluesky | image | 0 / 0 | android | Unknown |
| 2026-12-07 | recognition | fxtwitch | video | 1 / 1 | - | Observed |
| 2026-12-07 | metadata | fxtwitch | video | 1 / 1 | - | Observed |
| none | discord | fxtwitch | video | 0 / 0 | - | Unknown |
| none | client-playback | fxtwitch | video | 0 / 0 | desktop | Unknown |
| none | client-playback | fxtwitch | video | 0 / 0 | ios | Unknown |
| none | client-playback | fxtwitch | video | 0 / 0 | android | Unknown |
| 2026-12-07 | recognition | none | suppression | 1 / 1 | - | Observed |
| none | metadata | none | suppression | 0 / 0 | - | Unknown |
| none | discord | none | suppression | 0 / 0 | - | Unknown |
| none | client-playback | none | suppression | 0 / 0 | desktop | Unknown |
| none | client-playback | none | suppression | 0 / 0 | ios | Unknown |
| none | client-playback | none | suppression | 0 / 0 | android | Unknown |
| 2026-12-07 | recognition | oginstagram | unavailable | 1 / 1 | - | Observed |
| 2026-12-07 | metadata | oginstagram | unavailable | 1 / 1 | - | Observed |
| 2026-09-12 | discord | oginstagram | unavailable | 1 / 1 | - | Unknown |
| none | client-playback | oginstagram | unavailable | 0 / 0 | desktop | Unknown |
| none | client-playback | oginstagram | unavailable | 0 / 0 | ios | Unknown |
| none | client-playback | oginstagram | unavailable | 0 / 0 | android | Unknown |
| 2026-12-07 | recognition | oginstagram | video | 1 / 1 | - | Observed |
| 2026-12-07 | metadata | oginstagram | video | 1 / 1 | - | Observed |
| 2026-11-18 | discord | oginstagram | video | 2 / 2 | - | Unknown |
| none | client-playback | oginstagram | video | 0 / 0 | desktop | Unknown |
| none | client-playback | oginstagram | video | 0 / 0 | ios | Unknown |
| none | client-playback | oginstagram | video | 0 / 0 | android | Unknown |
| 2026-12-07 | recognition | tnktok | unavailable-share | 1 / 1 | - | Observed |
| 2026-12-07 | metadata | tnktok | unavailable-share | 1 / 1 | - | Observed |
| none | discord | tnktok | unavailable-share | 0 / 0 | - | Unknown |
| none | client-playback | tnktok | unavailable-share | 0 / 0 | desktop | Unknown |
| none | client-playback | tnktok | unavailable-share | 0 / 0 | ios | Unknown |
| none | client-playback | tnktok | unavailable-share | 0 / 0 | android | Unknown |
| 2026-12-07 | recognition | tnktok | video | 1 / 1 | - | Observed |
| 2026-12-07 | metadata | tnktok | video | 1 / 1 | - | Observed |
| none | discord | tnktok | video | 0 / 0 | - | Unknown |
| none | client-playback | tnktok | video | 0 / 0 | desktop | Unknown |
| none | client-playback | tnktok | video | 0 / 0 | ios | Unknown |
| none | client-playback | tnktok | video | 0 / 0 | android | Unknown |
| 2026-12-07 | recognition | vixbluesky | image | 1 / 1 | - | Observed |
| 2026-12-07 | metadata | vixbluesky | image | 1 / 1 | - | Observed |
| none | discord | vixbluesky | image | 0 / 0 | - | Unknown |
| none | client-playback | vixbluesky | image | 0 / 0 | desktop | Unknown |
| none | client-playback | vixbluesky | image | 0 / 0 | ios | Unknown |
| none | client-playback | vixbluesky | image | 0 / 0 | android | Unknown |
| 2026-12-07 | recognition | vxreddit | image | 3 / 3 | - | Observed |
| 2026-12-07 | metadata | vxreddit | image | 3 / 3 | - | Observed |
| none | discord | vxreddit | image | 0 / 0 | - | Unknown |
| none | client-playback | vxreddit | image | 0 / 0 | desktop | Unknown |
| none | client-playback | vxreddit | image | 0 / 0 | ios | Unknown |
| none | client-playback | vxreddit | image | 0 / 0 | android | Unknown |
| 2026-12-07 | recognition | vxreddit | video | 1 / 1 | - | Observed |
| 2026-12-07 | metadata | vxreddit | video | 1 / 1 | - | Observed |
| 2026-09-29 | discord | vxreddit | video | 1 / 1 | - | Unknown |
| 2026-09-29 | client-playback | vxreddit | video | 1 / 1 | desktop | Unknown |
| none | client-playback | vxreddit | video | 0 / 0 | ios | Unknown |
| none | client-playback | vxreddit | video | 0 / 0 | android | Unknown |
<!-- support-snapshot:end -->
