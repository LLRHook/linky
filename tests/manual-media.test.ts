import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { test, type TestContext } from 'node:test';
import { ButtonStyle, ComponentType, Events, MessageFlags, PermissionFlagsBits, PermissionsBitField,
  type APIMessageTopLevelComponent, type ButtonInteraction, type ChatInputCommandInteraction,
  type Message, type MessageContextMenuCommandInteraction } from 'discord.js';
import { execute, removeManual } from '../src/commands/fix';
import type { Config } from '../src/config';
import type { EromeMedia } from '../src/services/EromeMedia';
import type { AlbumRegistration, EromeAlbumSessions } from '../src/services/EromeAlbumSessions';
import type { DeliveryOutcome } from '../src/services/DeliveryContext';
import { commandInteraction, deferred, diagnosticsStub, mockClock, reached, type InteractionEvent } from './support/discord';

const BOT = '1491240385031311470', OWNER = '111111111111111111', MESSAGE = '333333333333333333';
const album = 'https://www.erome.com/a/Album123';
const config: Config = { discordToken: '', channelIds: [], serverIds: [], rewritePlatforms: ['erome', 'x'],
  translateTweets: false, settingsPath: 'unused' };
const media: EromeMedia = {
  id: '0123456789abcdef0123456789abcdef', size: 25_026_293, sha256: '0'.repeat(64),
  url: 'https://media.example.com/media/0123456789abcdef0123456789abcdef.mp4', videoCount: 2,
  metadata: { width: 1280, height: 720, duration: 160, fps: 30 },
};
type Payload = { flags?: number; content?: string | null; components?: APIMessageTopLevelComponent[];
  allowedMentions?: unknown; files?: unknown };
// /fix creates its progress reporter with a 500 ms delay (src/commands/fix.ts).
const FIX_PROGRESS_DELAY_MS = 500;

function fixture(content = album, context = false) {
  const events: InteractionEvent<Payload>[] = [];
  const client = Object.assign(new EventEmitter(), { user: { id: BOT } });
  const state = {
    metadata: true, gateway: false, failFirstEdit: false, wrongReconciliation: false,
    bound: true, afterPrepare: () => {}, afterBind: () => {}, afterVerify: () => {}, afterControls: () => {},
  };
  const response = {
    id: MESSAGE, channelId: 'channel', author: { id: BOT }, components: [] as { toJSON(): APIMessageTopLevelComponent }[],
    fetch: async () => { events.push({ name: 'fetch-message' }); state.afterVerify(); return response as unknown as Message; },
  };
  let edits = 0;
  const input = commandInteraction(events, {
    isChatInputCommand: () => !context,
    guildId: 'guild', channelId: 'channel', user: { id: OWNER }, client,
    channel: { isThread: () => false, nsfw: true },
    appPermissions: new PermissionsBitField(PermissionFlagsBits.AttachFiles),
    memberPermissions: new PermissionsBitField(PermissionFlagsBits.SendMessages), attachmentSizeLimit: 10 * 1024 * 1024,
    options: { getString: () => content },
    targetMessage: { content, delete: () => assert.fail('The original must remain'), edit: () => assert.fail('The original must remain') },
    editReply: async (payload: Payload) => {
      events.push({ name: 'edit', payload });
      edits++;
      if (payload.components) response.components = payload.components.map(component => ({ toJSON: () => {
        if (component.type !== ComponentType.MediaGallery || !state.metadata) return component;
        return { ...component, items: component.items.map(item => ({ ...item, media: {
          ...item.media, content_type: 'video/mp4', proxy_url: 'https://discord.example/proxy', width: 1280, height: 720,
        } })) };
      } }));
      if (state.gateway && payload.components?.some(component => component.type === ComponentType.MediaGallery)) {
        assert.equal(client.listenerCount(Events.Raw), 1, 'watcher is registered before publication');
        client.emit(Events.Raw, { t: 'MESSAGE_UPDATE', d: { id: MESSAGE, channel_id: input.channelId,
          components: [{ type: ComponentType.MediaGallery, items: [{ media: { url: media.url,
            content_type: 'video/mp4', proxy_url: 'https://discord.example/proxy', width: 1280, height: 720 } }] }] } });
      }
      if (state.failFirstEdit && edits === 1) throw new Error('uncertain REST edit');
      if (edits === 2) state.afterControls();
      return response as unknown as Message;
    },
    fetchReply: async () => {
      events.push({ name: 'fetch-reply' });
      if (state.wrongReconciliation) return { ...response, components: [{ toJSON: () => ({ type: ComponentType.MediaGallery,
        items: [{ media: { url: 'https://media.example.com/media/unrelated.mp4' } }] }) }] } as unknown as Message;
      return response as unknown as Message;
    },
  });
  const dependencies: NonNullable<Parameters<typeof execute>[2]> = {
    prepareEromeMedia: async source => { assert.equal(source, album); events.push({ name: 'prepare' }); state.afterPrepare(); return media; },
    bindEromeMedia: async (id, messageId) => { assert.equal(id, media.id); assert.equal(messageId, MESSAGE);
      events.push({ name: 'bind' }); state.afterBind(); return state.bound; },
    releaseEromeMedia: async id => { assert.equal(id, MESSAGE); events.push({ name: 'release' }); },
    prepareErome: async () => { events.push({ name: 'legacy' }); return null; },
    verifyErome: async () => assert.fail('URL media must not run attachment verification'),
  };
  return { input, events, state, response, client, dependencies,
    interaction: input as unknown as ChatInputCommandInteraction | MessageContextMenuCommandInteraction };
}

function controls(payload: Payload): { custom_id?: string; url?: string }[] {
  return payload.components?.flatMap(component => component.type === ComponentType.ActionRow ? component.components : [])
    .map(component => ({ ...'custom_id' in component ? { custom_id: component.custom_id } : {},
      ...'url' in component ? { url: component.url } : {} })) ?? [];
}

test('slow original-media preparation reports progress at its delay then clears legacy content on the V2 transition', async t => {
  const clock = mockClock(t), started = deferred(), ready = deferred<EromeMedia>();
  const f = fixture();
  f.dependencies.prepareEromeMedia = async (_source, options) => {
    assert.equal(options?.context?.fairnessKey, 'guild');
    assert(options?.context?.signal);
    started.resolve();
    return ready.promise;
  };
  const pending = execute(f.interaction, config, f.dependencies);
  const progress = () => f.events.filter(event => event.name === 'edit');
  try {
    await reached(started.promise, pending, 'hosted preparation with its fairness context'); // no virtual time has passed
    await clock.advance(FIX_PROGRESS_DELAY_MS - 1);
    assert.equal(progress().length, 0, 'no progress edit before the delay elapses');
    await clock.advance(1);
    assert.equal(progress().length, 1, 'one progress edit at the delay');
    ready.resolve(media);
    await clock.settle(pending);
  } finally { ready.resolve(media); await clock.settle(pending).catch(() => {}); }
  const edits = f.events.filter(event => event.name === 'edit').map(event => event.payload!);
  assert.match(String(edits[0].content), /Checking the album/);
  assert.equal(edits[0].flags, undefined);
  assert.equal(edits[1].flags, MessageFlags.IsComponentsV2);
  assert.equal(edits[1].content, null);
  assert(edits.at(-1)?.components?.some(component => component.type === ComponentType.MediaGallery));
  assert.equal(f.events.filter(event => event.name === 'bind').length, 1);
});

test('failed rollback never releases a gallery that Discord may still display', async () => {
  const f = fixture(), edit = f.input.editReply;
  let calls = 0;
  f.input.editReply = async payload => {
    if (++calls > 1) throw Error('Discord could not confirm the edit');
    return edit(payload);
  };
  await assert.rejects(execute(f.interaction, config, f.dependencies));
  assert(f.events.some(event => event.name === 'bind'));
  assert(!f.events.some(event => event.name === 'release'));
});

test('manual hosted-media expiration during final controls rolls back and records timeout', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture(), outcomes: DeliveryOutcome[] = [];
  f.state.afterControls = () => t.mock.timers.tick(120_000);
  f.dependencies.diagnostics = diagnosticsStub({ outcomes });
  await execute(f.interaction, config, f.dependencies);
  assert.deepEqual(outcomes, ['timeout']);
  const edits = f.events.filter(event => event.name === 'edit');
  assert.ok(!edits.at(-1)?.payload?.components?.some(component => component.type === ComponentType.MediaGallery));
  assert.equal(f.events.at(-1)?.name, 'release', 'Release only after Discord confirms gallery rollback');
});
function gallery(payload: Payload): boolean { return payload.components?.some(component => component.type === ComponentType.MediaGallery) ?? false; }
async function advance(t: TestContext, ms: number): Promise<void> { await nextTurn(); t.mock.timers.tick(ms); await nextTurn(); }

for (const context of [false, true]) {
  test(`${context ? 'context menu' : 'slash fix'} publishes complete media, binds before verification and adds owner-only removal last`, async () => {
    const f = fixture(album, context);
    f.state.metadata = false; f.state.gateway = true;
    await execute(f.interaction, config, f.dependencies);
    assert.deepEqual(f.events.map(event => event.name), ['defer', 'prepare', 'edit', 'bind', 'edit']);
    const edits = f.events.filter(event => event.name === 'edit').map(event => event.payload!);
    assert.equal(edits[0].flags, MessageFlags.IsComponentsV2);
    assert.equal(gallery(edits[0]), true);
    assert.equal(controls(edits[0]).some(button => button.custom_id === 'linky:remove-manual'), false);
    assert.equal(controls(edits[1]).at(-1)?.custom_id, 'linky:remove-manual');
    assert.equal(controls(edits[0])[0].url, album);
    assert(edits.every(edit => edit.content == null && edit.files === undefined));
    assert(edits.every(edit => JSON.stringify(edit.allowedMentions) === '{"parse":[]}'));
    assert.equal(f.client.listenerCount(Events.Raw), 0);
    assert.equal(f.input.targetMessage.content, album);
  });
}

test('requesters without send permission keep their prepared-media reply private', async () => {
  const f = fixture(); f.input.memberPermissions = new PermissionsBitField(0n);
  await execute(f.interaction, config, f.dependencies);
  assert.equal(f.events[0].payload?.flags, MessageFlags.Ephemeral);
  assert.equal(f.events.filter(event => event.name === 'edit').length, 2);
});

test('public hosted media registers its album controls while private replies never do', async () => {
  for (const visibility of ['public', 'private'] as const) {
    const f = fixture(), registrations: AlbumRegistration[] = [];
    if (visibility === 'private') f.input.memberPermissions = new PermissionsBitField(0n);
    f.dependencies.albums = { register: (record: AlbumRegistration) => {
      registrations.push(record);
      return { type: ComponentType.ActionRow, components: [{ type: ComponentType.Button, style: ButtonStyle.Secondary,
        custom_id: 'linky:album:test', label: 'Load next item' }] };
    } } as unknown as EromeAlbumSessions;
    await execute(f.interaction, config, f.dependencies);
    const final = f.events.filter(event => event.name === 'edit').at(-1)!.payload!;
    if (visibility === 'private') {
      assert.deepEqual(registrations, []);
      continue;
    }
    assert.equal(registrations.length, 1);
    assert.equal(registrations[0].media, media);
    assert.deepEqual({ ...registrations[0], media: undefined }, { media: undefined, source: album, requesterId: OWNER,
      channelId: 'channel', guildId: 'guild', messageId: MESSAGE, mode: 'manual' });
    assert.equal(controls(final).at(-1)?.custom_id, 'linky:album:test');
  }
});

test('permission and Erome scope checks happen before preparation', async () => {
  for (const missing of ['scope', 'permission', 'guild']) {
    const f = fixture();
    if (missing === 'scope') f.input.channel.nsfw = false;
    if (missing === 'permission') f.input.appPermissions = new PermissionsBitField(0n);
    if (missing === 'guild') f.input.inGuild = () => false;
    await execute(f.interaction, config, f.dependencies);
    assert.deepEqual(f.events.map(event => event.name), ['reply']);
    assert.equal(f.events[0].payload?.flags, MessageFlags.Ephemeral);
  }
});

test('multiple albums, other visible URLs and missing lifecycle dependencies use the existing path', async () => {
  for (const content of [`${album} https://www.erome.com/a/OtherAlbum`, `${album} https://x.com/jack/status/20`,
    `${album} https://example.com/unrelated`]) {
    const f = fixture(content);
    await execute(f.interaction, config, f.dependencies);
    assert.equal(f.events.some(event => event.name === 'prepare'), false);
    assert.equal(f.events.some(event => event.name === 'legacy'), true);
  }
  const f = fixture(); delete f.dependencies.releaseEromeMedia;
  await execute(f.interaction, config, f.dependencies);
  assert.equal(f.events.some(event => event.name === 'prepare'), false);
});

test('unavailable regional preparation falls back before any V2 edit', async () => {
  const f = fixture(); f.dependencies.prepareEromeMedia = async () => null;
  await execute(f.interaction, config, f.dependencies);
  assert.equal(f.events.some(event => event.name === 'legacy'), true);
  assert.equal(f.events.some(event => event.payload?.flags === MessageFlags.IsComponentsV2), false);
});

test('scope revocation during preparation keeps the reply informative without publishing a gallery', async () => {
  const f = fixture(); f.state.afterPrepare = () => { f.input.channel.nsfw = false; };
  await execute(f.interaction, config, f.dependencies);
  assert.deepEqual(f.events.map(event => event.name), ['defer', 'prepare', 'edit']);
  assert.equal(gallery(f.events.at(-1)!.payload!), false);
  assert.match(f.events.at(-1)!.payload!.content!, /no longer allowed/);
  assert.equal(f.client.listenerCount(Events.Raw), 0);
});

test('failed binding or revoked scope removes the V2 gallery and then releases its message binding', async () => {
  for (const reason of ['binding', 'scope']) {
    const f = fixture();
    if (reason === 'binding') f.state.bound = false;
    else f.state.afterBind = () => { f.input.channel.nsfw = false; };
    await execute(f.interaction, config, f.dependencies);
    assert.deepEqual(f.events.map(event => event.name), ['defer', 'prepare', 'edit', 'bind', 'edit', 'release']);
    const rollback = f.events.at(-2)!.payload!;
    assert.equal(rollback.flags, MessageFlags.IsComponentsV2);
    assert.equal(rollback.content, null);
    assert.equal(gallery(rollback), false);
    assert.deepEqual(controls(rollback).flatMap(button => button.custom_id ?? []), ['linky:copy-link'], 'no Remove');
    assert.equal(f.client.listenerCount(Events.Raw), 0);
  }
});

test('unconfirmed Discord metadata rolls back without exposing Remove or invoking attachment fallback', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture(); f.state.metadata = false;
  const pending = execute(f.interaction, config, f.dependencies);
  await advance(t, 6000);
  await pending;
  assert.deepEqual(f.events.map(event => event.name), ['defer', 'prepare', 'edit', 'bind', 'fetch-message', 'edit', 'release']);
  assert.equal(gallery(f.events.at(-2)!.payload!), false);
  assert.equal(f.client.listenerCount(Events.Raw), 0);
});

test('scope revoked while metadata is arriving cannot retain a verified gallery', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture(); f.state.metadata = false;
  f.state.afterVerify = () => { f.state.metadata = true; f.input.channel.nsfw = false; };
  const pending = execute(f.interaction, config, f.dependencies);
  await advance(t, 6000);
  await pending;
  assert.deepEqual(f.events.map(event => event.name), ['defer', 'prepare', 'edit', 'bind', 'fetch-message', 'edit', 'release']);
  assert.equal(gallery(f.events.at(-2)!.payload!), false);
  assert.equal(f.client.listenerCount(Events.Raw), 0);
});

test('scope revocation or a failed final controls edit rolls back with V2 components and releases the binding', async () => {
  for (const reason of ['scope', 'edit']) {
    const f = fixture();
    f.state.afterControls = () => {
      if (reason === 'scope') f.input.channel.nsfw = false;
      else throw new Error('final edit uncertain');
    };
    await execute(f.interaction, config, f.dependencies);
    assert.deepEqual(f.events.map(event => event.name), ['defer', 'prepare', 'edit', 'bind', 'edit', 'edit', 'release']);
    const rollback = f.events.at(-2)!.payload!;
    assert.equal(gallery(rollback), false);
    assert.equal(rollback.content, null);
    assert.equal(rollback.flags, MessageFlags.IsComponentsV2);
    assert.equal(f.client.listenerCount(Events.Raw), 0);
  }
});

test('an uncertain edit reconciles once by the exact gallery URL before binding', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture(); f.state.failFirstEdit = true;
  const pending = execute(f.interaction, config, f.dependencies);
  await advance(t, 10_000);
  await pending;
  assert.deepEqual(f.events.map(event => event.name), ['defer', 'prepare', 'edit', 'fetch-reply', 'bind', 'edit']);
  assert.equal(f.events.filter(event => gallery(event.payload ?? {})).length, 2, 'initial gallery and final controls only');
  assert.equal(f.client.listenerCount(Events.Raw), 0);
});

test('an uncertain edit with an unrelated gallery never binds or retries media publication', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture(); f.state.failFirstEdit = true; f.state.wrongReconciliation = true;
  const pending = execute(f.interaction, config, f.dependencies);
  await advance(t, 10_000);
  await pending;
  assert.deepEqual(f.events.map(event => event.name), ['defer', 'prepare', 'edit', 'fetch-reply', 'edit']);
  assert.equal(gallery(f.events.at(-1)!.payload!), false);
  assert.equal(f.client.listenerCount(Events.Raw), 0);
});

test('manual removal releases only after an authorized successful deletion', async () => {
  for (const scenario of ['success', 'unauthorized', 'delete-failure', 'unrelated']) {
    const events: string[] = [];
    const input = {
      customId: scenario === 'unrelated' ? 'another-button' : 'linky:remove-manual',
      user: { id: scenario === 'unauthorized' ? '222222222222222222' : OWNER }, client: { user: { id: BOT } }, applicationId: BOT,
      message: { id: MESSAGE, author: { id: BOT }, webhookId: BOT, interactionMetadata: { user: { id: OWNER } } },
      followUp: async (payload: { content: string; flags: number }) => { assert.match(payload.content, /Could not remove/); assert.equal(payload.flags, 64); events.push('notice'); },
      reply: async () => { events.push('deny'); }, deferUpdate: async () => { events.push('defer'); },
      deleteReply: async () => { events.push('delete'); if (scenario === 'delete-failure') throw new Error('not deleted'); },
    };
    const result = removeManual(input as unknown as ButtonInteraction, async id => { assert.equal(id, MESSAGE); events.push('release'); });
    if (scenario === 'delete-failure') { assert.equal(await result, true); assert.deepEqual(events, ['defer', 'delete', 'notice']); }
    else if (scenario === 'unauthorized') { assert.equal(await result, true); assert.deepEqual(events, ['deny']); }
    else if (scenario === 'unrelated') { assert.equal(await result, false); assert.deepEqual(events, []); }
    else { assert.equal(await result, true); assert.deepEqual(events, ['defer', 'delete', 'release']); }
  }
});
