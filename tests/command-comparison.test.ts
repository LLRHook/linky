import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commandsMatch } from '../src/commands/CommandComparison';

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
  }
  return value;
}

const scopes = { contexts: [0, 1, 2], integration_types: [0, 1] };
const scopeResponse = { contexts: [2, 1, 0], integration_types: [1, 0], dm_permission: false };
const choices = [{ name: 'Replace', value: 'replace' }, { name: 'Reply', value: 'reply' }];
const link = { type: 3, name: 'link', description: 'URL to preview.', required: true, min_length: 1, max_length: 1500 };
const mode = { type: 3, name: 'mode', description: 'Display mode.' };
const slashDesired = { name: 'fix', description: 'Preview a link.', ...scopes,
  options: [link, { ...mode, required: false, autocomplete: false, choices }] };
const slashLive = {
  ...slashDesired, ...scopeResponse, nsfw: false, type: 1, default_permission: true, default_member_permissions: null,
  id: '123456789012345678', version: '222222222222222222', name_localizations: null, description_localizations: null,
  name_localized: 'fix', description_localized: 'Preview a link.', remote_only_metadata: { revision: 9 },
  options: [{ ...link, choices: [], options: [], unknown_option_meta: true },
    { ...mode, choices: choices.map(c => ({ ...c, name_localizations: {}, unknown_choice_meta: 'x' })) }],
};
const contextDesired = { name: 'Fix with Linky', type: 3, ...scopes };
const contextLive = { ...contextDesired, ...scopeResponse, description: '', nsfw: false, name_localizations: null };

test('matches normalized live API commands against builder JSON without mutating inputs', () => {
  const live = deepFreeze([contextLive, slashLive]);
  const desired = deepFreeze([slashDesired, contextDesired]);
  assert.equal(commandsMatch(live, desired), true);
  assert.equal(commandsMatch([], []), true);
  assert.equal(commandsMatch([{ type: 2, name: 'Inspect', options: [], description: '', ...scopeResponse }],
    [{ type: 2, name: 'Inspect', ...scopes, name_localizations: {}, description_localizations: { fr: null } }]), true);
});

test('matches nested options, localized choices, channel ordering, zero values and the same name across types', () => {
  const localized = (locale: Record<string, string>, channels: number[], explicit: boolean) => ({
    name: 'scope', description: 'Configure scope.', ...scopes, default_member_permissions: '0', name_localizations: locale,
    options: [{ type: 2, name: 'channel', description: 'Channel group.', options: [
      { type: 1, name: 'set', description: 'Set channel rule.', options: [
        { type: 7, name: 'target', description: 'Channel.', channel_types: channels },
        { type: 4, name: 'limit', description: 'Max items.', min_value: 0, max_value: 0,
          ...(explicit ? { autocomplete: false, required: false } : {}),
          choices: [{ name: 'Zero', value: 0, name_localizations: locale }] },
        { type: 3, name: 'note', description: 'Note.', min_length: 0, max_length: 0 },
      ] },
    ] }],
  });
  const context = { ...contextDesired, name: 'scope' };
  const a = localized({ fr: 'portée', de: 'bereich' }, [5, 0, 2], false);
  const b = localized({ de: 'bereich', fr: 'portée' }, [0, 2, 5], true);
  assert.equal(commandsMatch([a, context], [context, b]), true);
});

test('detects option order, choice order, nested order, and choice value type changes', () => {
  assert.equal(
    commandsMatch([slashLive], [{ ...slashDesired, options: [...slashDesired.options].reverse() }]),
    false,
  );
  assert.equal(
    commandsMatch([slashLive], [{
      ...slashDesired,
      options: [
        slashDesired.options[0],
        { ...slashDesired.options[1], choices: [...choices].reverse() },
      ],
    }]),
    false,
  );
  const sub = (names: [string, string]) => ({
    name: 'cfg',
    description: 'Configure.',
    contexts: [0],
    integration_types: [0],
    options: [{
      type: 1,
      name: 'edit',
      description: 'Edit.',
      options: names.map(name => ({ type: 3, name, description: name })),
    }],
  });
  assert.equal(commandsMatch([sub(['first', 'second'])], [sub(['second', 'first'])]), false);
  const choiceCmd = (value: string | number) => ({
    name: 'pick',
    description: 'Pick.',
    contexts: [0],
    integration_types: [0],
    options: [{ type: 3, name: 'v', description: 'Value.', choices: [{ name: 'Zero', value }] }],
  });
  assert.equal(commandsMatch([choiceCmd('0')], [choiceCmd(0)]), false);
  assert.equal(commandsMatch([choiceCmd(0)], [choiceCmd(0)]), true);
});

test('detects meaningful changes in Unicode, permissions, zero bounds, scope, defaults, localizations, and handler', () => {
  const base = {
    name: 'settings',
    description: 'Change this server’s settings.',
    contexts: [0],
    integration_types: [0],
    default_member_permissions: '32',
    options: [{ type: 3, name: 'q', description: 'Query.', min_length: 0, max_length: 100 }],
  };
  assert.equal(commandsMatch([base], [{ ...base, description: "Change this server's settings." }]), false);
  // Permissions: '0' vs omitted/null and bitfield changes.
  assert.equal(commandsMatch([{ ...base, default_member_permissions: '0' }], [{ ...base, default_member_permissions: null }]), false);
  assert.equal(commandsMatch([base], [{ ...base, default_member_permissions: '8' }]), false);
  // Zero bounds vs omitted.
  assert.equal(commandsMatch([base], [{ ...base, options: [{ type: 3, name: 'q', description: 'Query.', max_length: 100 }] }]), false);
  const numeric = {
    name: 'num',
    description: 'Numeric.',
    contexts: [0],
    integration_types: [0],
    options: [{ type: 10, name: 'n', description: 'Number.', min_value: 0, max_value: 0 }],
  };
  assert.equal(commandsMatch([numeric], [{ ...numeric, options: [{ type: 10, name: 'n', description: 'Number.', max_value: 0 }] }]), false);
  assert.equal(commandsMatch([numeric], [{ ...numeric, options: [{ type: 10, name: 'n', description: 'Number.', min_value: 0 }] }]), false);
  // Scope and contexts.
  assert.equal(commandsMatch([base], [{ ...base, contexts: [0, 1] }]), false);
  assert.equal(commandsMatch([base], [{ ...base, integration_types: [0, 1] }]), false);
  // Without contexts, dm_permission changes are meaningful.
  const legacy = { name: 'legacy', description: 'Legacy command.' };
  assert.equal(commandsMatch([{ ...legacy, dm_permission: true }], [{ ...legacy, dm_permission: false }]), false);
  assert.equal(commandsMatch([{ ...legacy, dm_permission: false }], [legacy]), false);
  assert.equal(commandsMatch([{ ...legacy, dm_permission: true }], [legacy]), true); // Discord's legacy default.
  assert.equal(commandsMatch([{ ...legacy, dm_permission: null }], [legacy]), true);
  // True vs false/omitted defaults.
  assert.equal(commandsMatch([base], [{ ...base, nsfw: true }]), false);
  assert.equal(commandsMatch([base], [{ ...base, options: [{ ...base.options[0], required: true }] }]), false);
  assert.equal(commandsMatch([base], [{ ...base, options: [{ ...base.options[0], autocomplete: true }] }]), false);
  // Localizations on command, option, and choice.
  assert.equal(commandsMatch([base], [{ ...base, name_localizations: { fr: 'parametres' } }]), false);
  assert.equal(commandsMatch([base], [{ ...base, options: [{ ...base.options[0], description_localizations: { fr: 'Requête.' } }] }]), false);
  const localizedChoice = (fr: string) => ({
    name: 'c',
    description: 'Choice.',
    contexts: [0],
    integration_types: [0],
    options: [{ type: 3, name: 'o', description: 'Opt.', choices: [{ name: 'A', value: 'a', name_localizations: { fr } }] }],
  });
  assert.equal(commandsMatch([localizedChoice('Un')], [localizedChoice('Deux')]), false);
  // Context command non-empty description vs empty.
  assert.equal(commandsMatch([contextLive], [{ ...contextDesired, description: 'Unexpected' }]), false);
  // Handler change on entry point command.
  const entry = { type: 4, name: 'launch', description: 'Launch activity.', contexts: [0], integration_types: [0], handler: 1 };
  assert.equal(commandsMatch([entry], [{ ...entry, handler: 2 }]), false);
  assert.equal(commandsMatch([entry], [{ ...entry, handler: 1 }]), true);
  // Channel types change.
  const ch = (channel_types?: number[]) => ({
    name: 'ch',
    description: 'Channel.',
    contexts: [0],
    integration_types: [0],
    options: [{ type: 7, name: 'c', description: 'Ch.', ...(channel_types ? { channel_types } : {}) }],
  });
  assert.equal(commandsMatch([ch([0, 2])], [ch([0])]), false);
  assert.equal(commandsMatch([ch([0])], [ch()]), false);
});

test('refuses malformed or duplicate input before deciding to replace commands', () => {
  assert.throws(() => commandsMatch([slashLive, slashDesired], []), /Invalid Discord/);
  assert.throws(() => commandsMatch([], [contextDesired, contextDesired]), /Invalid Discord/);
  assert.throws(() => commandsMatch(null as unknown as readonly unknown[], []), /Invalid Discord/);
  const cyclic: Record<string, unknown> = { type: 2, name: 'loop', description: 'Loop.' };
  cyclic.options = [cyclic];
  const malformed = [
    { name: '' }, { description: '' }, { type: 0 }, { type: '1' }, { default_member_permissions: 32 },
    { default_member_permissions: '-1' }, { nsfw: 'false' }, { contexts: ['0'] }, { contexts: [0, 0] },
    { integration_types: [-1] }, { contexts: undefined, dm_permission: 'yes' }, { name_localizations: { fr: 123 } },
    { options: 'none' }, { options: [link, link] }, { options: [cyclic] }, { options: [{ ...link, description: '' }] },
    { options: [{ ...link, min_value: NaN }] }, { options: [{ ...link, min_length: -1 }] },
    { options: [{ ...link, choices: [{ name: 'A', value: null }] }] },
    { options: [{ ...link, choices: [{ name: 'A', value: Infinity }] }] },
  ];
  for (const bad of [null, 'fix', { name: 'fix' }, ...malformed.map(patch => ({ ...slashDesired, ...patch }))]) {
    assert.throws(() => commandsMatch([bad], [bad]), /Invalid Discord/);
  }
});
