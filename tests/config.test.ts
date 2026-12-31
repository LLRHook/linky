import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const emptyDirectory = mkdtempSync(path.join(tmpdir(), 'linky-config-tests-'));
after(() => rmdirSync(emptyDirectory));
const FIRST = '111111111111111111';
const SECOND = '222222222222222222';

const MODULE = require.resolve('../src/config');
const SETTINGS = /^(?:LINK_|YOUTUBE_|TRANSLATE_|GOOGLE_|PROMPT_|EROME_|DELIVERY_|CATCH_UP_|TRUTH_SOCIAL_|MEDIA_|LEETIFY_|PERSONAL_)/;

/** Evaluate the config module afresh under exactly these settings; a thrown error is what stops the bot at startup. */
function readChannels(overrides: NodeJS.ProcessEnv, field = 'channelIds') {
  const saved = { ...process.env };
  try {
    for (const key of Object.keys(process.env)) if (SETTINGS.test(key)) delete process.env[key];
    Object.assign(process.env, { DISCORD_TOKEN: 'test-token', REWRITE_PLATFORMS: 'x,instagram,tiktok',
      DOTENV_CONFIG_PATH: path.join(emptyDirectory, '.env'), ...overrides });
    delete require.cache[MODULE];
    const { config } = require(MODULE) as { config: Record<string, unknown> };
    return { status: 0, stdout: JSON.stringify(config[field] ?? null), stderr: '' };
  } catch (error) {
    return { status: 1, stdout: '', stderr: String(error) };
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
}

test('personal Wrapped uses only its own optional configuration and ignores empty values', () => {
  const key = randomBytes(32).toString('hex');
  const read = (env: NodeJS.ProcessEnv) => JSON.parse(readChannels(env, 'personalWrappedKey').stdout);
  assert.equal(read({}), null);
  assert.equal(read({ PERSONAL_WRAPPED_KEY: ' ' }), null);
  assert.equal(read({ PERSONAL_WRAPPED_KEY: ' ' + key + ' ' }), key);
});

test('LINK_CHANNEL_IDS configures one channel', () => {
  const result = readChannels({ LINK_CHANNEL_IDS: SECOND });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), [SECOND]);
});

test('Erome server policy remains optional and fails closed on malformed explicit restrictions', () => {
  assert.equal(JSON.parse(readChannels({}, 'eromeGuildIds').stdout), null);
  assert.deepEqual(JSON.parse(readChannels({ EROME_GUILD_IDS: 'none' }, 'eromeGuildIds').stdout), []);
  assert.deepEqual(JSON.parse(readChannels({ EROME_GUILD_IDS: `${FIRST}, ${SECOND},${FIRST}` }, 'eromeGuildIds').stdout), [FIRST, SECOND]);
  for (const value of ['', 'all', `${FIRST},invalid`]) {
    const result = readChannels({ EROME_GUILD_IDS: value }, 'eromeGuildIds');
    assert.notEqual(result.status, 0); assert.equal(result.stdout, ''); assert.match(result.stderr, /EROME_GUILD_IDS/);
  }
});

test('missed-message catch-up is off unless CATCH_UP_ENABLED is true', () => {
  assert.equal(JSON.parse(readChannels({}, 'catchUp').stdout), false);
  for (const [value, expected] of [['true', true], ['TRUE', true], ['false', false], ['1', false], ['', false]] as const) {
    const result = readChannels({ CATCH_UP_ENABLED: value }, 'catchUp');
    assert.equal(result.status, 0, result.stderr); assert.equal(JSON.parse(result.stdout), expected, value);
  }
});

test('delivery archive retention defaults to 30 days and accepts only bounded integer days', () => {
  assert.equal(JSON.parse(readChannels({}, 'deliveryLogRetentionDays').stdout), 30);
  for (const days of ['1', '30', '90']) {
    const result = readChannels({ DELIVERY_LOG_RETENTION_DAYS: days }, 'deliveryLogRetentionDays');
    assert.equal(result.status, 0, result.stderr); assert.equal(JSON.parse(result.stdout), Number(days));
  }
  for (const days of ['', '0', '91', '-1', '1.5', '1e1', 'Infinity']) {
    const result = readChannels({ DELIVERY_LOG_RETENTION_DAYS: days }, 'deliveryLogRetentionDays');
    assert.notEqual(result.status, 0); assert.equal(result.stdout, ''); assert.match(result.stderr, /DELIVERY_LOG_RETENTION_DAYS/);
  }
});

test('the Leetify key is optional, and a blank value counts as unset', () => {
  for (const [value, expected] of [[' synthetic-key ', 'synthetic-key'], [' ', null], ['', null]] as const) {
    assert.equal(JSON.parse(readChannels({ LEETIFY_API_KEY: value }, 'leetifyApiKey').stdout), expected);
  }
  assert.equal(JSON.parse(readChannels({}, 'leetifyApiKey').stdout), null);
});

test('the Leetify key can be limited to named servers', () => {
  const id = '123456789012345678';
  assert.equal(JSON.parse(readChannels({}, 'leetifyGuildIds').stdout), null);
  assert.deepEqual(JSON.parse(readChannels({ LEETIFY_GUILD_IDS: ` ${id} ` }, 'leetifyGuildIds').stdout), [id]);
  const result = readChannels({ LEETIFY_GUILD_IDS: 'not-an-id' }, 'leetifyGuildIds');
  assert.notEqual(result.status, 0); assert.match(result.stderr, /Leetify server IDs/);
});

test('coding requires explicit enablement, its own credential and a separate server allowlist', () => {
  for (const overrides of [{}, { PROMPT_ENABLED: 'true' }, { PROMPT_GITHUB_TOKEN: 'private-test' },
    { PROMPT_ENABLED: 'false', PROMPT_GITHUB_TOKEN: 'private-test' }]) {
    assert.equal(JSON.parse(readChannels(overrides, 'prompt').stdout), null);
  }
  const enabled = { PROMPT_ENABLED: 'true', PROMPT_GITHUB_TOKEN: ' private-test ', PROMPT_GUILD_IDS: `${FIRST},${FIRST}`,
    LINK_SERVER_IDS: SECOND };
  assert.deepEqual(JSON.parse(readChannels(enabled, 'prompt').stdout), { token: 'private-test', guildIds: [FIRST] });
  assert.deepEqual(JSON.parse(readChannels({ ...enabled, PROMPT_GUILD_IDS: '' }, 'prompt').stdout).guildIds, []);
  assert.notEqual(readChannels({ ...enabled, PROMPT_GUILD_IDS: '*' }, 'prompt').status, 0);
});

test('an explicitly empty LINK_CHANNEL_IDS leaves the channel allowlist empty', () => {
  const result = readChannels({ LINK_CHANNEL_IDS: '' });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), []);
});

test('LINK_CHANNEL_IDS trims and deduplicates a channel list', () => {
  const result = readChannels({ LINK_CHANNEL_IDS: ` ${FIRST}, ${SECOND}, ${FIRST} ` });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), [FIRST, SECOND]);
});

test('missing channel settings leave the channel allowlist empty', () => {
  const result = readChannels({});
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), []);
});

test('public YouTube community previews need no operator key and respect the platform allowlist', () => {
  assert.deepEqual(JSON.parse(readChannels({ REWRITE_PLATFORMS: '' }, 'rewritePlatforms').stdout), ['x', 'instagram', 'tiktok', 'youtube', 'bluesky', 'reddit', 'twitch', 'facebook', 'articles', 'erome', 'pixiv', 'qbdimes']);
  assert.deepEqual(JSON.parse(readChannels({ REWRITE_PLATFORMS: '', YOUTUBE_API_KEY: ' test-key ' }, 'rewritePlatforms').stdout),
    ['x', 'instagram', 'tiktok', 'youtube', 'bluesky', 'reddit', 'twitch', 'facebook', 'articles', 'erome', 'pixiv', 'qbdimes']);
  assert.deepEqual(JSON.parse(readChannels({ REWRITE_PLATFORMS: 'instagram', YOUTUBE_API_KEY: 'test-key' }, 'rewritePlatforms').stdout),
    ['instagram']);
  assert.deepEqual(JSON.parse(readChannels({ REWRITE_PLATFORMS: 'youtube', YOUTUBE_API_KEY: ' ' }, 'rewritePlatforms').stdout), ['youtube']);
});

test('retired Instagram translation settings are ignored and never remove ordinary Instagram support', () => {
  const retired = { TRANSLATE_INSTAGRAM: 'true', GOOGLE_TRANSLATE_API_KEY: 'test-caption-key' };
  for (const field of ['translateInstagram', 'captionApiKey']) {
    const result = readChannels(retired, field);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout), null);
  }
  assert.deepEqual(JSON.parse(readChannels(retired, 'rewritePlatforms').stdout), ['x', 'instagram', 'tiktok']);
});

test('server settings use a local data file unless explicitly configured', () => {
  assert.equal(JSON.parse(readChannels({}, 'settingsPath').stdout), 'data/servers.json');
  assert.equal(JSON.parse(readChannels({ LINK_SETTINGS_PATH: ' /app/data/custom.json ' }, 'settingsPath').stdout), '/app/data/custom.json');
  assert.equal(JSON.parse(readChannels({ LINK_SETTINGS_PATH: '' }, 'settingsPath').stdout), 'data/servers.json');
});

test('malformed LINK_CHANNEL_IDS fails closed', () => {
  const result = readChannels({ LINK_CHANNEL_IDS: `${FIRST},invalid` });
  assert.notEqual(result.status, 0);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /Channel IDs must be comma-separated Discord IDs/);
});


test('LINK_SERVER_IDS configures and deduplicates servers independently of channels', () => {
  const env = { LINK_SERVER_IDS: ` ${FIRST},${SECOND}, ${FIRST} `, LINK_CHANNEL_IDS: SECOND };
  const servers = readChannels(env, 'serverIds');
  assert.equal(servers.status, 0, servers.stderr);
  assert.deepEqual(JSON.parse(servers.stdout), [FIRST, SECOND]);
  assert.deepEqual(JSON.parse(readChannels(env).stdout), [SECOND]);
});

test('server scope defaults off and rejects malformed IDs', () => {
  assert.deepEqual(JSON.parse(readChannels({}, 'serverIds').stdout), []);
  assert.deepEqual(JSON.parse(readChannels({ LINK_SERVER_IDS: '' }, 'serverIds').stdout), []);
  for (const value of ['all', '*', `${FIRST},`, `${FIRST},invalid`]) {
    const result = readChannels({ LINK_SERVER_IDS: value });
    assert.notEqual(result.status, 0);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /Server IDs must be comma-separated Discord IDs/);
  }
});
