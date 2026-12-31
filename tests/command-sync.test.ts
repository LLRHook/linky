import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Routes } from 'discord.js';
import { commandDefinitions, registerCommands, syncCommands } from '../src/commands/register';
import { publishedCommands, registered } from './support/command-registration';

const app = registered.application.id;
const route = Routes.applicationCommands(app);
const noWrite = async (): Promise<never> => assert.fail('Unexpected global command write');

// These are the public contracts a client may already have cached. Even copy changes can
// make Discord reject a stale invocation. Any intentional change needs a reviewed rollout.
test('the published /fix, /wrapped and message fallback definitions stay stable', () => {
  const scopes = { contexts: [0, 1, 2], integration_types: [0, 1] };
  const command = (name: string) => {
    const definition = commandDefinitions.find(d => d.name === name);
    assert.ok(definition, `Missing published command ${name}`);
    return JSON.parse(JSON.stringify(definition));
  };
  assert.deepEqual(command('fix'), {
    ...scopes, type: 1, name: 'fix',
    description: 'Preview a link. Starts Wrapped counts for commands and previews where enabled. Use skip_wrapped.',
    options: [
      { type: 3, name: 'link', required: true, max_length: 1500, description: 'A public article, supported social post, video or clip URL.' },
      { type: 5, name: 'media_only', required: false, description: 'Return only static images as private files (public Bluesky image posts)' },
      { type: 5, name: 'replies', required: false, description: 'Show a top comment for this preview. Defaults on in DMs. Server settings still apply.' },
      { type: 5, name: 'skip_wrapped', required: false, description: 'Leave this fix out of your personal counts. Use /wrapped off:true to stay off.' },
    ],
  });
  assert.deepEqual(command('Fix with Linky'), { ...scopes, type: 3, name: 'Fix with Linky' });
  assert.deepEqual(command('wrapped'), {
    ...scopes, type: 1, name: 'wrapped',
    description: 'Post your recap to this channel. Starts command and preview counts. Use private:true to preview.',
    options: [
      { type: 4, name: 'year', required: false, description: 'This or last UTC year. Defaults to this year in December and last year otherwise.' },
      { type: 5, name: 'private', required: false, description: 'Show the recap only to me. I can choose to share after reviewing it.' },
      { type: 5, name: 'off', required: false, description: 'Keep Wrapped off. If you already have a recap, confirm before deleting it.' },
    ],
  });
});

test('startup and CLI leave the live Discord defaults untouched, including explicit contexts and optional fields', async () => {
  const actual = publishedCommands().reverse().map(raw => {
    const row: Record<string, any> = { nsfw: false, default_member_permissions: null, name_localizations: null,
      description_localizations: null, description: '', ...raw };
    row.dm_permission = row.contexts.includes(1);
    row.contexts.reverse();
    row.integration_types.reverse();
    for (const opt of row.options ?? []) {
      opt.description_localizations = opt.name_localizations = null;
      if (!opt.required) delete opt.required;
      for (const choice of opt.choices ?? []) choice.name_localizations = null;
    }
    if (!row.options?.length) delete row.options;
    return row;
  });
  const rest: Parameters<typeof registerCommands>[0] = {
    get: async (path, options) => {
      if (path === Routes.oauth2CurrentApplication()) return { id: app };
      assert.equal(path, route);
      assert.equal(options?.query?.get('with_localizations'), 'true');
      return actual;
    },
    put: noWrite,
  };
  const stable = { status: 'unchanged', commands: commandDefinitions.length };
  assert.deepEqual(await syncCommands(rest, app), stable);
  assert.deepEqual(await registerCommands(rest), stable);
});

test('a real change is corrected once, checked against the returned list and left alone at restart', async () => {
  for (const change of ['missing', 'extra', 'disclosure', 'skip', 'permissions', 'options', 'localization']) {
    let live: Record<string, any>[] = publishedCommands();
    const fix = live.find(d => d.name === 'fix')!;
    if (change === 'missing') live = live.filter(x => x.name !== 'wrapped');
    if (change === 'extra') live.push({ ...fix, id: '555555555555555555', name: 'retired' });
    if (change === 'disclosure') fix.description = 'Old disclosure';
    if (change === 'skip') fix.options.pop();
    if (change === 'permissions') fix.default_member_permissions = '0';
    if (change === 'options') fix.options[0].max_length++;
    if (change === 'localization') fix.description_localizations = { fr: 'Ancien texte' };
    let writes = 0;
    const rest: Parameters<typeof registerCommands>[0] = {
      get: async () => live,
      put: async (path, options) => {
        writes++;
        assert.equal(path, route);
        assert.deepEqual(options?.body, commandDefinitions);
        live = publishedCommands();
        return live;
      },
    };
    assert.equal((await syncCommands(rest, app)).status, 'updated', change);
    assert.equal((await syncCommands(rest, app)).status, 'unchanged', change);
    assert.equal(writes, 1, change);
  }
});

test('an uncertain read never overwrites the remote list, and a failed or incomplete write never reports readiness', async () => {
  const command = publishedCommands()[0];
  for (const invalid of [null, {}, false, [null], [{}], [command, command], [{ ...command, guild_id: '12345' }],
    [{ ...command, application_id: '23456' }], [{ ...command, version: null }],
    [{ ...command, options: 'broken' }], [{ ...command, contexts: ['0'] }]]) {
    await assert.rejects(syncCommands({ get: async () => invalid, put: noWrite }, app), /Discord/);
  }
  await assert.rejects(syncCommands({ get: async () => { throw new Error('read failed'); }, put: noWrite }, app), /read failed/);
  await assert.rejects(syncCommands({ get: noWrite, put: noWrite }, ''), /identity/);
  for (const response of [null, [], [command], new Error('write failed')]) {
    let writes = 0;
    await assert.rejects(syncCommands({ get: async () => [], put: async () => {
      writes++;
      if (response instanceof Error) throw response;
      return response;
    } }, app), /Discord|write failed/);
    assert.equal(writes, 1);
  }
});
