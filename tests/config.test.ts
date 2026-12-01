import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const emptyDirectory = mkdtempSync(path.join(tmpdir(), 'linky-config-tests-'));
after(() => rmdirSync(emptyDirectory));
const FIRST = '111111111111111111';
const SECOND = '222222222222222222';

function readChannels(overrides: NodeJS.ProcessEnv, field = 'channelIds') {
  const env = { ...process.env };
  delete env['LINK_CHANNEL_IDS'];
  delete env['LINK_SERVER_IDS'];
  delete env['LINK_SETTINGS_PATH'];
  delete env['YOUTUBE_API_KEY'];
  delete env['TRANSLATE_TWEETS'];
  delete env['TRANSLATE_INSTAGRAM'];
  delete env['GOOGLE_TRANSLATE_API_KEY'];
  delete env['PROMPT_ENABLED'];
  delete env['PROMPT_GITHUB_TOKEN'];
  delete env['PROMPT_GUILD_IDS'];
  delete env['EROME_GUILD_IDS'];
  delete env['DELIVERY_LOG_RETENTION_DAYS'];
  delete env['CATCH_UP_ENABLED'];
  delete env['RARE_DELETE_PANEL_PORT'];
  delete env['RARE_DELETE_PANEL_BIND'];
  const result = spawnSync(process.execPath, [
    '--require', require.resolve('tsx/cjs'), '-e',
    'process.stdout.write(JSON.stringify(require(process.argv[1]).config[process.argv[2]] ?? null))',
    path.resolve(__dirname, '../src/config.ts'), field,
  ], {
    cwd: emptyDirectory,
    env: { ...env, DISCORD_TOKEN: 'test-token', REWRITE_PLATFORMS: 'x,instagram,tiktok', DOTENV_CONFIG_PATH: path.join(emptyDirectory, '.env'), ...overrides },
    encoding: 'utf8', timeout: 10000,
  });
  return result;
}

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

test('the prank panel is off by default and accepts only an unprivileged port', () => {
  assert.equal(JSON.parse(readChannels({}, 'rareDeletePanelPort').stdout), null);
  assert.equal(JSON.parse(readChannels({ RARE_DELETE_PANEL_PORT: '' }, 'rareDeletePanelPort').stdout), null);
  const set = readChannels({ RARE_DELETE_PANEL_PORT: ' 8093 ' }, 'rareDeletePanelPort');
  assert.equal(set.status, 0, set.stderr);
  assert.equal(JSON.parse(set.stdout), 8093);
  for (const value of ['80', '1023', '65536', '08093', 'abc', '8093.5']) {
    const result = readChannels({ RARE_DELETE_PANEL_PORT: value }, 'rareDeletePanelPort');
    assert.notEqual(result.status, 0, value); assert.equal(result.stdout, ''); assert.match(result.stderr, /RARE_DELETE_PANEL_PORT/);
  }
});

test('the prank panel listens on loopback unless the container asks for its own interface', () => {
  assert.equal(JSON.parse(readChannels({}, 'rareDeletePanelBind').stdout), '127.0.0.1');
  assert.equal(JSON.parse(readChannels({ RARE_DELETE_PANEL_BIND: '0.0.0.0' }, 'rareDeletePanelBind').stdout), '0.0.0.0');
  for (const value of ['::', '192.168.1.5', 'localhost']) {
    const result = readChannels({ RARE_DELETE_PANEL_BIND: value }, 'rareDeletePanelBind');
    assert.notEqual(result.status, 0, value); assert.match(result.stderr, /RARE_DELETE_PANEL_BIND/);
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
  assert.deepEqual(JSON.parse(readChannels({ REWRITE_PLATFORMS: '' }, 'rewritePlatforms').stdout), ['x', 'instagram', 'tiktok', 'youtube', 'bluesky', 'reddit', 'twitch', 'facebook', 'articles', 'erome']);
  assert.deepEqual(JSON.parse(readChannels({ REWRITE_PLATFORMS: '', YOUTUBE_API_KEY: ' test-key ' }, 'rewritePlatforms').stdout),
    ['x', 'instagram', 'tiktok', 'youtube', 'bluesky', 'reddit', 'twitch', 'facebook', 'articles', 'erome']);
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
