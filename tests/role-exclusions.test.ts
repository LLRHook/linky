import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client, Collection, GuildMember, type Guild } from 'discord.js';
import { roleExclusion } from '../src/services/RepostEligibility';

const SERVER = '111111111111111111', USER = '222222222222222222', ROLE = '333333333333333333';
function membership(ids: string[] = []) {
  let calls = 0;
  const guild = { id: SERVER, members: { fetch: async (options: unknown) => {
    calls++;
    assert.deepEqual(options, { user: USER, force: true, cache: false });
    return member;
  } } };
  const member = { id: USER, guild, partial: false, roles: { cache: new Collection(ids.map(id => [id, {}])) } };
  return { guild, member, calls: () => calls };
}

test('role checks skip all member reads for absent and empty exclusions', async () => {
  for (const ids of [undefined, []]) assert.equal(await roleExclusion(undefined, USER, ids), 'allowed');
});

test('only current Gateway member data avoids an initial fetch, and excluded roles are a deny list', async () => {
  for (const excluded of [false, true]) {
    const f = membership(excluded ? [ROLE] : []);
    assert.equal(await roleExclusion(f.guild as unknown as Guild, USER, [ROLE], f.member as unknown as GuildMember),
      excluded ? 'excluded' : 'allowed');
    assert.equal(f.calls(), 0);
    assert.equal(await roleExclusion(f.guild as unknown as Guild, USER, [ROLE]), excluded ? 'excluded' : 'allowed');
    assert.equal(f.calls(), 1);
  }
});

test('missing, partial, wrong-user and cross-guild members cannot verify an author', async () => {
  assert.equal(await roleExclusion(null, USER, [ROLE]), 'unknown');
  for (const invalid of [null, { id: USER }, { id: USER, guild: { id: SERVER }, partial: true },
    { id: ROLE, guild: { id: SERVER }, partial: false },
    { id: USER, guild: { id: ROLE }, partial: false },
    { id: USER, guild: { id: SERVER }, partial: false, roles: { cache: [] } }]) {
    const guild = { id: SERVER, members: { fetch: async () => invalid } };
    assert.equal(await roleExclusion(guild as unknown as Guild, USER, [ROLE]), 'unknown');
  }
  const f = membership();
  f.member.partial = true;
  assert.equal(await roleExclusion(f.guild as unknown as Guild, USER, [ROLE], f.member as unknown as GuildMember), 'unknown');
  assert.equal(f.calls(), 1);
});

test('failed and expired member requests fail safe, including a late response after timeout', async t => {
  const rejected = { id: SERVER, members: { fetch: async () => { throw new Error('missing access'); } } };
  assert.equal(await roleExclusion(rejected as unknown as Guild, USER, [ROLE]), 'unknown');
  const departed = { id: SERVER, members: { fetch: async () => { throw Object.assign(new Error('Unknown Member'), { code: 10007 }); } } };
  assert.equal(await roleExclusion(departed as unknown as Guild, USER, [ROLE]), 'absent');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = membership();
  let finish!: (member: typeof f.member) => void;
  const pendingGuild = { id: SERVER, members: { fetch: () => new Promise<typeof f.member>(resolve => { finish = resolve; }) } };
  const check = roleExclusion(pendingGuild as unknown as Guild, USER, [ROLE]);
  t.mock.timers.tick(5_000);
  assert.equal(await check, 'unknown');
  finish(f.member);
  assert.equal(await check, 'unknown');
});

test('deleted role IDs do not exclude members even with stale IDs in Discord member data', async () => {
  const client = new Client({ intents: [] });
  const roles = new Collection([[ROLE, { id: ROLE }]]);
  const guild = { id: SERVER, roles: { cache: roles, everyone: { id: SERVER } } };
  // Use the SDK role manager: its cache filters deleted guild roles out of stale member role IDs.
  const member = Reflect.construct(GuildMember, [client, { user: { id: USER, username: 'Synthetic' },
    joined_at: '2026-01-01T00:00:00Z', roles: [ROLE] }, guild]) as GuildMember;
  assert.equal(await roleExclusion(guild as unknown as Guild, USER, [ROLE], member), 'excluded');
  roles.delete(ROLE);
  assert.equal(await roleExclusion(guild as unknown as Guild, USER, [ROLE], member), 'allowed');
  await client.destroy();
});
