import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { ChannelType, Collection, ComponentType, MessageFlags, PermissionFlagsBits, PermissionsBitField,
  type APIMessageTopLevelComponent,
  type RoleSelectMenuInteraction, type ButtonInteraction, type ChannelSelectMenuInteraction, type StringSelectMenuInteraction } from 'discord.js';
import type { Config } from '../src/config';
import { ServerSettings } from '../src/services/ServerSettings';
import { buildSetupPanel, handleSetupComponent, isSetupComponent, SETUP_ACTIONS, setupReadiness } from '../src/commands/setupPanel';

const directory = mkdtempSync(join(tmpdir(), 'linky-setup-panel-'));
after(() => rmSync(directory, { recursive: true, force: true }));
const SERVER = '111111111111111111', CHANNEL = '222222222222222222';
let nextFile = 0;
const file = () => join(directory, `${nextFile++}.json`);
const config: Config = { discordToken: '', channelIds: [CHANNEL], serverIds: [], rewritePlatforms: ['instagram', 'x'],
  translateTweets: true, settingsPath: '' };

function panelView(panel: { components: readonly { toJSON(): APIMessageTopLevelComponent }[] }) {
  const components = panel.components.map(component => component.toJSON());
  assert.equal(components.length, 1, 'one container holds the setup panel');
  const container = components[0];
  assert(container.type === ComponentType.Container);
  assert(container.components.every(component => component.type === ComponentType.TextDisplay ||
    component.type === ComponentType.ActionRow || component.type === ComponentType.Separator));
  return { container,
    text: container.components.filter(component => component.type === ComponentType.TextDisplay).map(component => component.content).join('\n'),
    rows: container.components.filter(component => component.type === ComponentType.ActionRow),
  };
}

function component(customId: string, values: string[] = [], permission = PermissionFlagsBits.ManageGuild) {
  const events: { name: string; payload?: any }[] = [];
  const menu = customId === SETUP_ACTIONS.mode || customId === SETUP_ACTIONS.platforms;
  const channels = customId === SETUP_ACTIONS.channels;
  const input = {
    customId, values, guildId: SERVER as string | null, channelId: CHANNEL,
    memberPermissions: new PermissionsBitField(permission),
    channels: new Collection(values.map(id => [id, { id, type: ChannelType.GuildText, guildId: SERVER }])),
    isButton: () => !menu && !channels, isStringSelectMenu: () => menu, isChannelSelectMenu: () => channels, isRoleSelectMenu: () => false,
    reply: async (payload: unknown) => { events.push({ name: 'reply', payload }); },
    deferUpdate: async () => { events.push({ name: 'defer' }); },
    editReply: async (payload: unknown) => { events.push({ name: 'edit', payload }); },
  };
  return { input, events, interaction: input as unknown as ButtonInteraction | ChannelSelectMenuInteraction | StringSelectMenuInteraction };
}

test('private panel renders mode, effective platforms, channel selection and explicit enable controls without writes', () => {
  const servers = new ServerSettings(file(), async () => assert.fail('Panel wrote settings'));
  const panel = buildSetupPanel({ guildId: SERVER, channelId: CHANNEL }, config, servers);
  const { rows, text } = panelView(panel);
  assert.equal(rows.length, 5);
  assert.match(text, /Active in this channel/);
  assert.match(text, /Access is limited to the bot’s configured channels/);
  assert.match(text, /Selections save automatically\. They never enable the server\./);
  assert.deepEqual(panel.allowedMentions, { parse: [] });
  assert.equal(servers.get(SERVER), undefined);
  assert.deepEqual(servers.getPreferences(SERVER), {});
});

test('V2 migration explicitly clears legacy content and embeds while preserving setup controls', () => {
  const panel = buildSetupPanel({ guildId: SERVER, channelId: CHANNEL }, config, new ServerSettings(file()));
  assert.equal(panel.content, null);
  assert.deepEqual(panel.embeds, []);
  assert.equal(panel.flags, MessageFlags.IsComponentsV2);
  const { rows, container, text } = panelView(panel);
  assert.equal(rows.length, 5);
  const controls = rows.flatMap(row => row.components);
  assert.deepEqual(controls.map(control => 'custom_id' in control ? control.custom_id : '').sort(), Object.values(SETUP_ACTIONS).sort());
  assert.deepEqual(rows.map(row => row.components.length), [1, 1, 1, 1, 4]);
  assert(1 + container.components.length + controls.length <= 40, 'nested controls remain within the V2 component limit');
  assert(text.length <= 4000);
  for (const control of controls) {
    assert('custom_id' in control && control.custom_id.length > 0 && control.custom_id.length <= 100);
    if (control.type === ComponentType.Button) assert('label' in control && control.label && control.label.length <= 80);
    if (control.type === ComponentType.StringSelect) assert(control.options.length <= 25);
  }
  const mode = controls.find(control => 'custom_id' in control && control.custom_id === SETUP_ACTIONS.mode);
  assert(mode?.type === ComponentType.StringSelect);
  assert.deepEqual(mode.options.map(option => [option.value, option.default]), [['replace', true], ['reply', false]]);
});

test('panel status distinguishes current-channel activity from enablement and exclusions', async () => {
  const cases = [
    { name: 'enabled', enabled: true, channels: undefined, channelId: CHANNEL, operator: false, expected: 'Active in this channel' },
    { name: 'disabled', enabled: false, channels: undefined, channelId: CHANNEL, operator: true, expected: 'Server disabled' },
    { name: 'excluded', enabled: true, channels: [] as string[], channelId: CHANNEL, operator: true, expected: 'Not active in this channel' },
    { name: 'operator', enabled: undefined, channels: undefined, channelId: CHANNEL, operator: true, expected: 'Active in this channel' },
    { name: 'inactive', enabled: undefined, channels: undefined, channelId: '333333333333333333', operator: true, expected: 'Not enabled in this channel' },
  ];
  for (const entry of cases) {
    const servers = new ServerSettings(file());
    if (entry.enabled !== undefined) await servers.set(SERVER, entry.enabled);
    if (entry.channels !== undefined) await servers.update(SERVER, { channelIds: entry.channels });
    const panel = buildSetupPanel({ guildId: SERVER, channelId: entry.channelId },
      { ...config, channelIds: entry.operator ? [CHANNEL] : [] }, servers);
    const view = panelView(panel);
    assert(view.text.split('\n').includes(`**${entry.expected}**`), entry.name);
    const buttons = view.rows[4].components.filter(component => component.type === ComponentType.Button);
    assert.equal(buttons.find(button => 'custom_id' in button && button.custom_id === SETUP_ACTIONS.enable)?.disabled, entry.enabled === true);
    assert.equal(buttons.find(button => 'custom_id' in button && button.custom_id === SETUP_ACTIONS.disable)?.disabled, entry.enabled === false);
    assert.equal(servers.get(SERVER), entry.enabled, `${entry.name}: rendering cannot change enablement`);
  }
});

test('channel menu retains all 25 saved selections and scope controls stay within Discord limits', async () => {
  const channels = Array.from({ length: 25 }, (_, index) => String(222222222222222222n + BigInt(index)));
  const servers = new ServerSettings(file());
  await servers.update(SERVER, { channelIds: channels });
  const { rows, text } = panelView(buildSetupPanel({ guildId: SERVER, channelId: CHANNEL }, config, servers));
  const menu = rows[2].components[0];
  assert(menu.type === ComponentType.ChannelSelect);
  assert.equal(menu.min_values, 0); assert.equal(menu.max_values, 25);
  assert.deepEqual(menu.default_values?.map(value => value.id), channels);
  assert(menu.placeholder && menu.placeholder.length <= 150);
  assert(text.length <= 4000);
  assert.equal(servers.get(SERVER), undefined);
});

for (const action of Object.values(SETUP_ACTIONS)) {
  test(`${action} checks current Manage Server permission before handling a component`, async () => {
    const servers = new ServerSettings(file(), async () => assert.fail('Unauthorized write'));
    const f = component(action, [], PermissionFlagsBits.SendMessages);
    await handleSetupComponent(f.interaction, config, servers);
    assert.equal(f.events.length, 1);
    assert.equal(f.events[0].payload.flags, MessageFlags.Ephemeral);
    assert.match(f.events[0].payload.content, /Manage Server/);
    assert.equal(servers.get(SERVER), undefined);
  });
}

test('setup components reject DMs and ignore unrelated controls', async () => {
  const servers = new ServerSettings(file(), async () => assert.fail('Unexpected write'));
  const f = component(SETUP_ACTIONS.enable);
  f.input.guildId = null;
  await handleSetupComponent(f.interaction, config, servers);
  assert.equal(f.events[0].payload.flags, MessageFlags.Ephemeral);
  const other = component('other:enable');
  assert.equal(isSetupComponent(other.interaction), false);
  assert.equal(await handleSetupComponent(other.interaction, config, servers), false);
  assert.equal(other.events.length, 0);
});

test('mode and platform menus preserve operator enablement and capabilities', async () => {
  const path = file();
  const servers = new ServerSettings(path);
  const mode = component(SETUP_ACTIONS.mode, ['reply']);
  await handleSetupComponent(mode.interaction, config, servers);
  const platform = component(SETUP_ACTIONS.platforms, ['instagram', 'youtube']);
  await handleSetupComponent(platform.interaction, config, servers);
  assert.equal(servers.get(SERVER), undefined);
  assert.equal(new ServerSettings(path).getPreferences(SERVER).mode, 'reply');
  assert.deepEqual(servers.getPreferences(SERVER).platforms, { x: false, instagram: true, tiktok: false, youtube: true,
    bluesky: false, reddit: false, twitch: false, facebook: false, articles: false, pixiv: false, qbdimes: false });
  const view = panelView(platform.events[1].payload);
  assert.match(view.text, /Active in this channel/);
  const platforms = view.rows[1].components[0];
  assert(platforms.type === ComponentType.StringSelect);
  assert.deepEqual(platforms.options.filter(option => option.default).map(option => option.value), ['instagram']);
});

test('setup hides operator-blocked Erome and rejects stale attempts to enable it', async () => {
  const restricted: Config = { ...config, rewritePlatforms: ['instagram', 'erome'], eromeGuildIds: [] };
  const servers = new ServerSettings(file());
  const view = panelView(buildSetupPanel({ guildId: SERVER, channelId: CHANNEL }, restricted, servers));
  const menu = view.rows[1].components[0]; assert(menu.type === ComponentType.StringSelect);
  assert.equal(menu.options.some(option => option.value === 'erome'), false);
  assert.match(view.text, /Server settings cannot enable it/);
  const click = component(SETUP_ACTIONS.platforms, ['erome']);
  await handleSetupComponent(click.interaction, restricted, servers);
  assert.equal(click.events[0].payload.flags, MessageFlags.Ephemeral);
  assert.match(click.events[0].payload.content, /self-host/);
  assert.deepEqual(servers.getPreferences(SERVER), {});
  const allowed = panelView(buildSetupPanel({ guildId: SERVER, channelId: CHANNEL }, { ...restricted, eromeGuildIds: [SERVER] }, servers));
  const choices = allowed.rows[1].components[0]; assert(choices.type === ComponentType.StringSelect);
  assert.equal(choices.options.some(option => option.value === 'erome'), true);
});

test('channel selection, clearing and all-channels keep enablement unchanged', async () => {
  const path = file();
  const servers = new ServerSettings(path);
  await servers.set(SERVER, false);
  await servers.update(SERVER, { mode: 'reply', youtubeDisplay: 'counts' });
  await handleSetupComponent(component(SETUP_ACTIONS.channels, [CHANNEL]).interaction, config, servers);
  assert.deepEqual(servers.getPreferences(SERVER).channelIds, [CHANNEL]);
  await handleSetupComponent(component(SETUP_ACTIONS.channels, []).interaction, config, servers);
  assert.deepEqual(servers.getPreferences(SERVER).channelIds, []);
  await handleSetupComponent(component(SETUP_ACTIONS.allChannels).interaction, config, servers);
  assert.deepEqual(new ServerSettings(path).getPreferences(SERVER), { mode: 'reply', youtubeDisplay: 'counts' });
  assert.equal(new ServerSettings(path).get(SERVER), false);
});

test('enable and disable buttons retain a selected channel restriction', async () => {
  const path = file();
  const servers = new ServerSettings(path);
  await servers.update(SERVER, { channelIds: [CHANNEL] });
  const enable = component(SETUP_ACTIONS.enable);
  await handleSetupComponent(enable.interaction, config, servers);
  assert.equal(new ServerSettings(path).get(SERVER), true);
  assert.match(panelView(enable.events[1].payload).text, /Server enabled\. Channel selection kept\./);
  const disable = component(SETUP_ACTIONS.disable);
  await handleSetupComponent(disable.interaction, config, servers);
  assert.equal(new ServerSettings(path).get(SERVER), false);
  assert.match(panelView(disable.events[1].payload).text, /Server disabled\. Your choices are saved\./);
  assert.deepEqual(servers.getPreferences(SERVER).channelIds, [CHANNEL]);
});

test('invalid values and cross-server channels cannot change settings', async () => {
  const servers = new ServerSettings(file(), async () => assert.fail('Invalid selection wrote'));
  for (const f of [component(SETUP_ACTIONS.mode, ['other']), component(SETUP_ACTIONS.mode, ['replace', 'reply']),
    component(SETUP_ACTIONS.platforms, ['unknown']), component(SETUP_ACTIONS.platforms, ['x', 'x'])]) {
    await handleSetupComponent(f.interaction, config, servers);
    assert.equal(f.events[0].payload.flags, MessageFlags.Ephemeral);
  }
  const channel = component(SETUP_ACTIONS.channels, [CHANNEL]);
  channel.input.channels.get(CHANNEL)!.guildId = '333333333333333333';
  await handleSetupComponent(channel.interaction, config, servers);
  assert.match(channel.events[0].payload.content, /invalid/);
  assert.deepEqual(servers.getPreferences(SERVER), {});
});

test('panel acknowledges a successful update only after persistence', async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const servers = new ServerSettings(file(), async () => { await gate; });
  const f = component(SETUP_ACTIONS.mode, ['reply']);
  const pending = handleSetupComponent(f.interaction, config, servers);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual(f.events, [{ name: 'defer' }]);
  assert.deepEqual(servers.getPreferences(SERVER), {});
  release(); await pending;
  assert.match(panelView(f.events[1].payload).text, /Saved\./);
  assert.equal(servers.getPreferences(SERVER).mode, 'reply');
});

test('failed panel save shows the unchanged state and later writes remain usable', async () => {
  const path = file();
  let fail = false;
  const servers = new ServerSettings(path, async (target, content) => {
    if (fail) { fail = false; throw new Error('Disk full'); }
    await writeFile(target, content);
  });
  await servers.set(SERVER, false);
  fail = true;
  const f = component(SETUP_ACTIONS.enable);
  await assert.rejects(handleSetupComponent(f.interaction, config, servers), /Disk full/);
  assert.match(panelView(f.events[1].payload).text, /previous configuration is unchanged/);
  assert.match(panelView(f.events[1].payload).text, /Server disabled/);
  assert.equal(new ServerSettings(path).get(SERVER), false);
  await handleSetupComponent(component(SETUP_ACTIONS.mode, ['reply']).interaction, config, servers);
  assert.equal(new ServerSettings(path).getPreferences(SERVER).mode, 'reply');
});

function readyComponent(customId: string = SETUP_ACTIONS.test, permissions = new PermissionsBitField(PermissionFlagsBits.Administrator)) {
  const f = component(customId);
  Object.assign(f.input, {
    guild: { members: { me: { id: 'bot' } } },
    channel: { isThread: () => false, isSendable: () => true, permissionsFor: () => permissions },
  });
  return f;
}

test('setup shows both mode examples, saved channels, effective scope and actual permission readiness', async () => {
  const servers = new ServerSettings(file());
  await servers.set(SERVER, true);
  await servers.update(SERVER, { channelIds: [CHANNEL], mode: 'reply' });
  const view = panelView(buildSetupPanel({ guildId: SERVER, channelId: CHANNEL, canSend: true,
    permissions: new PermissionsBitField([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages,
      PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.EmbedLinks]) }, config, servers));
  assert.match(view.text, /Reply example:.*original link stays/);
  assert.match(view.text, /Replace example:.*checks the preview/);
  assert.match(view.text, /read messages in scope.*preview providers.*copy text and attachments.*delete the original.*\/autofix.*!nolinky.*linkybot\.dev\/privacy/);
  assert.match(view.text, new RegExp(`Saved selection: <#${CHANNEL}>`));
  assert.match(view.text, /Effective scope: selected channels and their accessible threads/);
  assert.match(view.text, /Ready for a plain link/);
  assert.match(view.text, /Opening setup and saving choices never posts a sample/);
});

test('only explicit Test here invokes the sample callback and never changes settings', async () => {
  const servers = new ServerSettings(file());
  let samples = 0;
  const callback = async () => { samples++; return 'Sample preview confirmed; no original was removed.'; };
  const save = readyComponent(SETUP_ACTIONS.enable);
  await handleSetupComponent(save.interaction, config, servers, callback);
  assert.equal(samples, 0);
  const click = readyComponent();
  await handleSetupComponent(click.interaction, config, servers, callback);
  assert.equal(samples, 1);
  assert.equal(click.events[0].name, 'defer');
  assert.match(panelView(click.events[1].payload).text, /Sample preview confirmed/);
  assert.equal(servers.get(SERVER), true);
  assert.deepEqual(servers.getPreferences(SERVER), {});
});

test('Test here refuses disabled scope, missing permissions, unavailable permission data and missing callback privately', async () => {
  for (const scenario of ['disabled', 'excluded', 'permission', 'unknown', 'unavailable', 'platforms'] as const) {
    const servers = new ServerSettings(file());
    const f = scenario === 'unknown' ? component(SETUP_ACTIONS.test) : readyComponent(SETUP_ACTIONS.test,
      new PermissionsBitField(scenario === 'permission' ? PermissionFlagsBits.ViewChannel : PermissionFlagsBits.Administrator));
    if (scenario === 'disabled') await servers.set(SERVER, false);
    if (scenario === 'excluded') await servers.update(SERVER, { channelIds: [] });
    if (scenario === 'platforms') await servers.update(SERVER, { platforms: { x: false, instagram: false } });
    await handleSetupComponent(f.interaction, config, servers, scenario === 'unavailable' ? undefined : async () => assert.fail(scenario));
    assert.equal(f.events.length, 1, scenario);
    assert.equal(f.events[0].payload.flags, MessageFlags.Ephemeral, scenario);
    assert.match(f.events[0].payload.content, /No sample was posted/, scenario);
  }
});

test('Test here rechecks scope after deferring and reports callback failures without public fallback', async () => {
  const servers = new ServerSettings(file());
  const f = readyComponent();
  f.input.deferUpdate = async () => { await servers.set(SERVER, false); };
  await handleSetupComponent(f.interaction, config, servers, async () => assert.fail('Stale scope posted'));
  assert.match(panelView(f.events[0].payload).text, /readiness changed/);
  await servers.set(SERVER, true);
  const failure = readyComponent();
  await assert.rejects(handleSetupComponent(failure.interaction, config, servers, async () => { throw new Error('send failed'); }), /send failed/);
  assert.match(panelView(failure.events[1].payload).text, /sample test could not finish/);
});

test('readiness uses thread send permission and current saved posting mode', async () => {
  const servers = new ServerSettings(file());
  const context = { guildId: SERVER, channelId: CHANNEL, isThread: true, canSend: true,
    permissions: new PermissionsBitField([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory,
      PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.SendMessagesInThreads]) };
  assert.match(setupReadiness(context, config, servers).summary, /Manage Messages/);
  await servers.update(SERVER, { mode: 'reply' });
  assert.equal(setupReadiness(context, config, servers).ready, true);
  context.permissions.remove(PermissionFlagsBits.SendMessagesInThreads);
  context.permissions.add(PermissionFlagsBits.SendMessages);
  assert.match(setupReadiness(context, config, servers).summary, /Send Messages in Threads/);
});

function roleComponent(values: string[], resolveRole: (id: string) => Promise<unknown> = async id => ({ id, guild: { id: SERVER } })) {
  const f = component(SETUP_ACTIONS.roles, values);
  const input = Object.assign(f.input, { isRoleSelectMenu: () => true, isButton: () => false,
    guild: { members: { me: null }, roles: { fetch: resolveRole, cache: new Collection(values.map(id => [id, { id }])) } } });
  return { ...f, input, interaction: input as unknown as RoleSelectMenuInteraction };
}

test('role selector adds, removes and clears exclusions privately without enabling an inactive server', async () => {
  const path = file(), servers = new ServerSettings(path);
  await servers.set(SERVER, false);
  const secondRole = '333333333333333333';
  for (const values of [[CHANNEL, secondRole], [secondRole], []]) {
    const f = roleComponent(values);
    await handleSetupComponent(f.interaction, config, servers);
    assert.deepEqual(f.events.map(event => event.name), ['defer', 'edit']);
    assert.deepEqual(servers.getPreferences(SERVER).excludedRoleIds ?? [], values);
    assert.equal(new ServerSettings(path).get(SERVER), false);
    assert.deepEqual(f.events.at(-1)!.payload.allowedMentions, { parse: [] });
    const view = panelView(f.events.at(-1)!.payload);
    const menu = view.rows[3].components[0];
    assert.equal(menu.type, ComponentType.RoleSelect);
    assert.equal('max_values' in menu && menu.max_values, 25);
    assert.equal('min_values' in menu && menu.min_values, 0);
    assert.deepEqual('default_values' in menu ? menu.default_values?.map(role => role.id) ?? [] : [], values);
  }
  assert.deepEqual(new ServerSettings(path).getPreferences(SERVER), {});
});

test('role selector rejects the guild ID even when the everyone role resolves in the same guild', async () => {
  const servers = new ServerSettings(file());
  await servers.set(SERVER, true);
  await servers.update(SERVER, { excludedRoleIds: [CHANNEL] });
  const f = roleComponent([SERVER]);
  await handleSetupComponent(f.interaction, config, servers);
  assert.deepEqual(servers.getPreferences(SERVER).excludedRoleIds, [CHANNEL]);
  assert.equal(servers.get(SERVER), true);
  assert.match(panelView(f.events.at(-1)!.payload).text, /Nothing was saved/);
});

test('role selector rejects malformed, cross-guild, deleted and unavailable roles and rechecks Manage Server', async () => {
  for (const reason of ['invalid', 'newline', 'cross-guild', 'deleted', 'fetch-error', 'permission-lost', 'too-many']) {
    const servers = new ServerSettings(file());
    await servers.update(SERVER, { excludedRoleIds: [CHANNEL] });
    const f = roleComponent(reason === 'invalid' ? ['bad'] : reason === 'newline' ? [CHANNEL + '\n'] : reason === 'too-many'
      ? Array.from({ length: 26 }, (_, i) => String(100000000000000000n + BigInt(i))) : ['333333333333333333'], async id => {
      if (reason === 'fetch-error') throw new Error('unavailable');
      if (reason === 'permission-lost') f.input.memberPermissions = new PermissionsBitField(0n);
      return reason === 'deleted' ? null : { id, guild: { id: reason === 'cross-guild' ? CHANNEL : SERVER } };
    });
    await handleSetupComponent(f.interaction, config, servers);
    assert.deepEqual(servers.getPreferences(SERVER), { excludedRoleIds: [CHANNEL] }, reason);
    assert.match(panelView(f.events.at(-1)!.payload).text, /Nothing was saved/, reason);
  }
  const servers = new ServerSettings(file());
  const f = roleComponent([CHANNEL]);
  f.input.memberPermissions = new PermissionsBitField(0n);
  await handleSetupComponent(f.interaction, config, servers);
  assert.equal(f.events[0].payload.flags, MessageFlags.Ephemeral);
  assert.deepEqual(servers.getPreferences(SERVER), {});
});

test('deleted configured roles are omitted from setup defaults without losing the saved exclusion list', async () => {
  const servers = new ServerSettings(file());
  await servers.update(SERVER, { excludedRoleIds: [CHANNEL] });
  const view = panelView(buildSetupPanel({ guildId: SERVER, channelId: CHANNEL, roleIds: [] }, config, servers));
  const menu = view.rows[3].components[0];
  assert.equal(menu.type, ComponentType.RoleSelect);
  assert.deepEqual('default_values' in menu ? menu.default_values ?? [] : [], []);
  assert.deepEqual(servers.getPreferences(SERVER).excludedRoleIds, [CHANNEL]);
});

test('setup explains the effective Reply suppression option, persistence after Remove and restoration limits', async () => {
  const servers = new ServerSettings(file());
  let view = panelView(buildSetupPanel({ guildId: SERVER, channelId: CHANNEL }, config, servers));
  assert.match(view.text, /Hide native previews in Reply:\*\* Off \(default\)/);
  await servers.update(SERVER, { mode: 'reply', replySuppressEmbeds: true });
  view = panelView(buildSetupPanel({ guildId: SERVER, channelId: CHANNEL }, config, servers));
  assert.match(view.text, /Hide native previews in Reply:\*\* On/);
  assert.match(view.text, /\/settings reply_suppress_embeds/);
  assert.match(view.text, /native preview stays hidden after Remove/);
  assert.match(view.text, /Linky has no undo; repost with this off/);
  await servers.update(SERVER, { mode: 'replace' });
  view = panelView(buildSetupPanel({ guildId: SERVER, channelId: CHANNEL }, config, servers));
  assert.match(view.text, /Hide native previews in Reply:\*\* Off \(saved on; requires Reply mode\)/);
});


test('setup includes the independent Pixiv switch and selecting or clearing it never activates a server', async () => {
  const all = { ...config, rewritePlatforms: ['articles', 'pixiv'] as const }, servers = new ServerSettings(file());
  const panel = panelView(buildSetupPanel({ guildId: SERVER, channelId: CHANNEL }, all, servers));
  assert(JSON.stringify(panel.rows).includes('Pixiv'));
  const selected = component(SETUP_ACTIONS.platforms, ['pixiv']);
  await handleSetupComponent(selected.interaction, all, servers);
  assert.equal(servers.get(SERVER), undefined);
  assert.deepEqual(servers.getPreferences(SERVER).platforms?.pixiv, true);
  assert.equal(servers.getPreferences(SERVER).platforms?.articles, false);
  const cleared = component(SETUP_ACTIONS.platforms, []);
  await handleSetupComponent(cleared.interaction, all, servers);
  assert.equal(servers.get(SERVER), undefined);
  assert.equal(servers.getPreferences(SERVER).platforms?.pixiv, false);
});
