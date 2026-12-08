import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseCorpus } from './provider-metadata-check.mjs';
import * as providers from '../dist/services/SocialProviders.js';
import * as recovery from '../dist/services/PreviewRecovery.js';
import { PreviewWatcher } from '../dist/services/PreviewWatcher.js';
import { bypassLinky } from '../dist/services/RepostEligibility.js';
import { createArticleLookup, formatArticlePreview, parseArticleUrl } from '../dist/services/ArticlePreview.js';
import { createMobileShareLinkNormalizer } from '../dist/services/MobileShareLinks.js';

/** Credentials and destination are explicit operator inputs; importing this module never logs in. */
function authorize(token, channelId) {
  if (typeof token !== 'string' || !token.trim() || !/^[1-9]\d{16,19}$/.test(channelId ?? '')) {
    throw Error('explicit_token_and_authorized_channel_required');
  }
}

async function discordSession(token, channelId, signal) {
  const { Client, GatewayIntentBits, Events } = await import('discord.js');
  const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
    rest: { timeout: 15_000, retries: 0 } });
  try {
    const ready = new Promise((resolve, reject) => {
      client.once(Events.ClientReady, resolve);
      signal.addEventListener('abort', () => reject(Error('aborted')), { once: true });
    });
    // A deadline also bounds an unsuccessful gateway login.
    await Promise.all([client.login(token), ready]);
    signal.throwIfAborted();
    const channel = await client.channels.fetch(channelId);
    if (!channel?.isTextBased() || !channel.isSendable()) throw Error('channel_not_sendable');
    return { channel, watcher: new PreviewWatcher(client), close: () => client.destroy() };
  } catch { await client.destroy(); throw Error('discord_setup_failed'); }
}

/** Only bounded corpus labels and digests leave this runner; Discord IDs, URLs and errors stay private. */
export async function checkEmbeds(entries, { token, channelId, signal, now = () => new Date(),
  session = discordSession, normalize = createMobileShareLinkNormalizer(), articleLookup = createArticleLookup() } = {}) {
  authorize(token, channelId);
  entries = parseCorpus(JSON.stringify(entries));
  const controller = new AbortController();
  const deadline = setTimeout(() => controller.abort(), 30_000);
  const setupSignal = AbortSignal.any([controller.signal, ...(signal ? [signal] : [])]);
  let connection;
  const rows = [];
  try {
    setupSignal.throwIfAborted();
    connection = await session(token, channelId, setupSignal);
    clearTimeout(deadline);
    for (const [index, entry] of entries.entries()) {
      const base = { entry: `corpus-${index + 1}`, date: now().toISOString(), expected: entry.expect };
      if (bypassLinky(entry.source)) { rows.push({ ...base, provider: 'none', status: 'suppressed', observedIdentity: null }); continue; }
      if (signal?.aborted) break;
      let message, watch, sendAttempted = false;
      const row = { ...base, provider: 'none', status: 'unconfirmed', observedIdentity: null, cleanup: 'not-needed' };
      rows.push(row);
      try {
        const source = (await normalize(entry.source, ['instagram', 'tiktok', 'reddit', 'facebook'])).content;
        signal?.throwIfAborted();
        const candidate = providers.getProviderCandidates(source)[0];
        const articleUrl = !candidate && parseArticleUrl(source);
        const article = articleUrl && await articleLookup(articleUrl, signal);
        const embeds = article ? formatArticlePreview(article) : undefined;
        const url = candidate?.url ?? articleUrl;
        const expected = url && recovery.expectedPreviews(source, url, [], embeds ? [{ source: articleUrl, embeds }] : []);
        if (!expected?.length) { row.status = 'skipped'; continue; }
        if (entry.expect === 'video') expected.forEach(item => { item.requireVideo = true; });
        row.provider = candidate?.providerId ?? 'article-metadata';
        watch = connection.watcher.arm(channelId, expected, { signal, observeAnyPreview: entry.expect === 'unavailable' });
        signal?.throwIfAborted();
        sendAttempted = true;
        message = await connection.channel.send({ content: url, ...(embeds ? { embeds } : {}), allowedMentions: { parse: [] } });
        row.cleanup = 'pending';
        signal?.throwIfAborted();
        const result = await watch.verify(message);
        if (!signal?.aborted) {
          if (entry.expect === 'unavailable') {
            if (result.ok || result.nonErrorPreviewObserved) {
              row.status = 'unexpected-preview';
              if (result.ok) row.observedIdentity = 'sha256:' + createHash('sha256').update(recovery.previewIdentity(expected[0].url) ?? expected[0].url).digest('hex');
            } else if (result.providerError) {
              row.status = 'unavailable-met';
            } else {
              row.status = 'unconfirmed';
            }
          } else if (result.ok) {
            row.status = 'confirmed';
            row.observedIdentity = 'sha256:' + createHash('sha256').update(recovery.previewIdentity(expected[0].url) ?? expected[0].url).digest('hex');
          }
        }
      } catch { row.status = signal?.aborted ? 'aborted' : 'unconfirmed'; }
      finally {
        watch?.close();
        if (message) {
          // Retry once even after abort; never delete any source or other bot's message.
          for (let attempt = 0; attempt < 2; attempt++) {
            try { await message.delete(); row.cleanup = 'deleted'; break; }
            catch (error) { if (error?.code === 10008) { row.cleanup = 'deleted'; break; } row.cleanup = 'failed'; }
          }
        } else if (sendAttempted) {
          // Ambiguous send failures/timeouts may still have created a Discord message; surface cleanup risk.
          row.cleanup = 'failed';
        }
      }
    }
    return { scope: 'discord-embed-only', checkedAt: now().toISOString(), rows,
      incomplete: Boolean(signal?.aborted), cleanupFailed: rows.some(row => row.cleanup === 'failed') };
  } finally { clearTimeout(deadline); connection?.watcher.close(); await connection?.close(); }
}

export async function runEmbedCheck(args, { env = process.env, write = value => process.stdout.write(value), ...options } = {}) {
  const abort = new AbortController();
  const stop = () => abort.abort();
  try {
    let channelId, corpus = 'ops/preview-corpus.json';
    const seen = new Set();
    for (let index = 0; index < args.length; index++) {
      const key = args[index], value = args[++index];
      if (!['--channel', '--corpus'].includes(key) || seen.has(key) || !value || value.startsWith('--')) throw Error('invalid_arguments');
      seen.add(key);
      if (key === '--channel') channelId = value; else corpus = value;
    }
    authorize(env.LINKY_PREVIEW_BOT_TOKEN, channelId);
    const entries = parseCorpus(await readFile(corpus, 'utf8'));
    process.once('SIGINT', stop); process.once('SIGTERM', stop);
    const report = await checkEmbeds(entries, { ...options, token: env.LINKY_PREVIEW_BOT_TOKEN, channelId, signal: options.signal ?? abort.signal });
    write(JSON.stringify(report) + '\n');
    return report.cleanupFailed || report.incomplete || report.rows.some(row => ['unconfirmed', 'unexpected-preview', 'aborted', 'skipped'].includes(row.status)) ? 1 : 0;
  } catch {
    write(JSON.stringify({ error: 'embed_check_failed', usage: 'Set LINKY_PREVIEW_BOT_TOKEN explicitly; npm run check:embeds -- --channel AUTHORIZED_TEST_CHANNEL [--corpus PATH]' }) + '\n');
    return 2;
  } finally { process.off('SIGINT', stop); process.off('SIGTERM', stop); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = await runEmbedCheck(process.argv.slice(2));
}
