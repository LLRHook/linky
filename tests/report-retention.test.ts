import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { after, test } from 'node:test';
import { atomicWrite } from '../src/services/AtomicWrite';
import {
  REPORT_RETENTION_DAYS, ReportStore,
  type Report, type ReportDetails, type ReportImage, type ReportResult, type ReportStoreOptions,
} from '../src/services/ReportStore';

const root = mkdtempSync(join(tmpdir(), 'linky-report-retention-'));
after(() => rmSync(root, { recursive: true, force: true }));

let next = 0;
const START = Date.parse('2026-12-26T12:00:00Z');
const DAY = 86_400_000;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const image = (extension: ReportImage['extension'] = 'png'): ReportImage => ({ bytes: PNG, extension });
const details = (messageId?: string): ReportDetails => ({
  guildId: '111111111111111111',
  channelId: '222222222222222222',
  links: ['https://example.com/post'],
  version: '1.5.0',
  ...(messageId ? { messageId } : {}),
});

function setup(options: ReportStoreOptions = {}) {
  const clock = { now: START };
  const directory = join(root, String(next++));
  return { clock, directory, store: new ReportStore(directory, () => clock.now, options) };
}

/** A store whose next screenshot write runs `hook.run` once, right after the file is written. */
function setupImageHook(options: ReportStoreOptions = {}) {
  const hook: { run?: () => void } = {};
  const write = async (path: string, content: string | Uint8Array) => {
    await atomicWrite(path, content);
    if (!path.includes('images')) return;
    const { run } = hook;
    hook.run = undefined;
    run?.();
  };
  return { ...setup({ ...options, write }), hook };
}

const SECOND_IMAGE = /-1\.\w+$/, REPORT_FILE = /\.json$/;
/** A store that has no space for paths matching `fail.path`. */
function setupFailingWrites() {
  const fail: { path?: RegExp } = {};
  const write = async (path: string, content: string | Uint8Array) => {
    if (fail.path?.test(path)) throw errno('ENOSPC');
    await atomicWrite(path, content);
  };
  return { ...setup({ write }), fail };
}

function expectSaved(result: ReportResult) {
  if (result.outcome !== 'saved') assert.fail(`Expected saved report, got ${result.outcome}`);
  return result;
}

function listNames(directory: string, folder: 'open' | 'done' | 'images'): string[] {
  const path = join(directory, folder);
  return existsSync(path) ? readdirSync(path).sort() : [];
}

function readReports(directory: string, state: 'open' | 'done' = 'open'): Report[] {
  return listNames(directory, state).map(name => JSON.parse(readFileSync(join(directory, state, name), 'utf8')) as Report);
}

function moveToDone(directory: string, reportId?: string): string {
  const name = reportId ? `${reportId}.json` : listNames(directory, 'open')[0];
  mkdirSync(join(directory, 'done'), { recursive: true });
  renameSync(join(directory, 'open', name), join(directory, 'done', name));
  return name;
}

function errno(code: string, message = `synthetic ${code}`): NodeJS.ErrnoException {
  const error: NodeJS.ErrnoException = new Error(message);
  error.code = code;
  return error;
}

test('exact 30-day expiry boundary keeps files 1 ms before retention and deletes open, done and images at 30 days', async () => {
  const { clock, directory, store } = setup();
  const first = expectSaved(await store.add(details('100'), 'user-a', 'broken', { images: [image('png')] }));
  const second = expectSaved(await store.add(details('200'), 'user-b', 'looks-wrong', { images: [image('jpg')] }));
  moveToDone(directory, second.reference.reportId);

  clock.now = START + DAY;
  const newer = expectSaved(await store.add(details('300'), 'user-c', 'broken', { images: [image('webp')] }));

  clock.now = START + REPORT_RETENTION_DAYS * DAY - 1;
  await store.prune();
  assert.equal(listNames(directory, 'open').length, 2);
  assert.equal(listNames(directory, 'done').length, 1);
  assert.equal(listNames(directory, 'images').length, 3);
  assert.ok(listNames(directory, 'open').includes(`${first.reference.reportId}.json`));

  clock.now = START + REPORT_RETENTION_DAYS * DAY;
  await store.prune();
  assert.deepEqual(listNames(directory, 'open'), [`${newer.reference.reportId}.json`]);
  assert.deepEqual(listNames(directory, 'done'), []);
  assert.deepEqual(listNames(directory, 'images'), [`${newer.reference.reportId}-0-0.webp`]);
});

test('prune surfaces non-ENOENT expired deletion failures without leaking paths or halting remaining cleanup', async () => {
  let blockTarget: string | undefined;
  const { clock, directory, store } = setup({
    remove: async path => {
      if (blockTarget && basename(path) === blockTarget) throw errno('EACCES', `secret ${path}`);
      rmSync(path);
    },
  });

  const openA = expectSaved(await store.add(details('1'), 'reporter-secret-id', 'broken', { images: [image('png')] }));
  expectSaved(await store.add(details('2'), 'reporter-secret-id', 'broken', { images: [image('jpg')] }));
  const doneC = expectSaved(await store.add(details('3'), 'reporter-secret-id', 'looks-wrong', { images: [image('webp')] }));
  moveToDone(directory, doneC.reference.reportId);

  blockTarget = `${openA.reference.reportId}.json`;
  clock.now = START + REPORT_RETENTION_DAYS * DAY;

  await assert.rejects(store.prune(), (thrown: unknown) => {
    const error = thrown as NodeJS.ErrnoException;
    assert.equal(error.code, 'EACCES');
    assert.match(error.message, /1 expired report file/);
    assert(!error.message.includes(directory));
    assert(!error.message.includes(openA.reference.reportId));
    assert(!error.message.includes('reporter-secret-id'));
    return true;
  });

  // Other expired reports in open, done and images were still deleted despite the blocked file.
  assert.deepEqual(listNames(directory, 'open'), [blockTarget]);
  assert.deepEqual(listNames(directory, 'done'), []);
  assert.deepEqual(listNames(directory, 'images'), []);

  // Queue stays healthy once the deletion failure clears.
  blockTarget = undefined;
  await store.prune();
  assert.deepEqual(listNames(directory, 'open'), []);
});

test('prune detects real filesystem unlink failure on an unremovable expired entry and still cleans siblings', async () => {
  const { clock, directory, store } = setup();
  expectSaved(await store.add(details('10'), 'user-a', 'broken', { images: [image('png')] }));

  // A directory matching the expired report pattern makes real fs.unlink fail on both Windows and Linux.
  const stuck = `${START.toString(36)}-ffffff.json`;
  mkdirSync(join(directory, 'open', stuck));
  clock.now = START + REPORT_RETENTION_DAYS * DAY;

  await assert.rejects(store.prune(), (thrown: unknown) => {
    const error = thrown as NodeJS.ErrnoException;
    assert.match(error.message, /1 expired report file/);
    assert.equal(typeof error.code, 'string');
    return true;
  });
  assert.deepEqual(listNames(directory, 'open'), [stuck]);
  assert.deepEqual(listNames(directory, 'images'), []);
  rmSync(join(directory, 'open', stuck), { recursive: true, force: true });
});

test('concurrent ENOENT on expired file removal is tolerated across prune, add and describe', async () => {
  const { clock, directory, store } = setup({
    remove: async path => {
      rmSync(path, { force: true });
      throw errno('ENOENT');
    },
  });

  expectSaved(await store.add(details('1'), 'user-a', 'broken', { images: [image('png')] }));
  clock.now = START + DAY;
  const fresh = expectSaved(await store.add(details('2'), 'user-b', 'broken'));

  clock.now = START + REPORT_RETENTION_DAYS * DAY;
  await store.prune();
  assert.deepEqual(listNames(directory, 'open'), [`${fresh.reference.reportId}.json`]);
  assert.deepEqual(listNames(directory, 'images'), []);

  const described = await store.describe(fresh.reference, { text: 'still works' });
  assert.deepEqual(described, { images: 0 });
  expectSaved(await store.add(details('3'), 'user-c', 'looks-wrong'));
});

test('add and describe surface expired deletion failures and write no orphan screenshots', async () => {
  let failDelete = false;
  const { clock, directory, store } = setup({
    remove: async path => {
      if (failDelete) throw errno('EPERM');
      rmSync(path);
    },
  });

  expectSaved(await store.add(details('1'), 'user-a', 'broken'));
  clock.now = START + DAY;
  const active = expectSaved(await store.add(details('2'), 'user-b', 'broken'));

  clock.now = START + REPORT_RETENTION_DAYS * DAY;
  failDelete = true;
  await assert.rejects(store.add(details('3'), 'user-c', 'broken', { images: [image('png')] }), { code: 'EPERM' });
  await assert.rejects(store.describe(active.reference, { text: 'details', images: [image('png')] }), { code: 'EPERM' });
  assert.equal(existsSync(join(directory, 'images')), false);
});

test('describe writes no orphan screenshots for missing, invalid, moved or already-expired reports', async () => {
  const { clock, directory, store } = setup();
  const moved = expectSaved(await store.add(details('1'), 'user-a', 'broken'));
  const expiring = expectSaved(await store.add(details('2'), 'user-b', 'broken'));
  moveToDone(directory, moved.reference.reportId);

  assert.equal(await store.describe({ reportId: `${START.toString(36)}-abcdef`, note: 0 }, { images: [image('png')] }), undefined);
  assert.equal(await store.describe({ reportId: '../escape', note: 0 }, { images: [image('png')] }), undefined);
  assert.equal(await store.describe({ reportId: expiring.reference.reportId, note: 1 }, { images: [image('png')] }), undefined);
  assert.equal(await store.describe({ reportId: expiring.reference.reportId, note: -1 }, { images: [image('png')] }), undefined);
  assert.equal(await store.describe({ reportId: expiring.reference.reportId, note: 0.5 }, { images: [image('png')] }), undefined);
  assert.equal(await store.describe(moved.reference, { text: 'late', images: [image('png')] }), undefined);
  assert.equal(existsSync(join(directory, 'images')), false);

  clock.now = START + REPORT_RETENTION_DAYS * DAY;
  assert.equal(await store.describe(expiring.reference, { text: 'expired', images: [image('png')] }), undefined);
  assert.deepEqual(listNames(directory, 'open'), []);
  assert.equal(existsSync(join(directory, 'images')), false);
});

test('describe removes newly written screenshots when the report is moved to done during screenshot write', async () => {
  const { directory, store, hook } = setupImageHook();

  const saved = expectSaved(await store.add(details('10'), 'user-a', 'broken'));
  hook.run = () => moveToDone(directory);

  const result = await store.describe(saved.reference, { text: 'arrived mid-move', images: [image('png'), image('jpg')] });
  assert.equal(result, undefined);
  assert.deepEqual(listNames(directory, 'open'), []);
  assert.deepEqual(listNames(directory, 'done'), [`${saved.reference.reportId}.json`]);
  assert.deepEqual(listNames(directory, 'images'), []);
  assert.equal(readReports(directory, 'done')[0].notes[0].text, undefined);
});

test('describe surfaces failure if orphan screenshot cleanup fails after a mid-write move', async () => {
  const { directory, store, hook } = setupImageHook({ remove: async () => { throw errno('EACCES'); } });

  const saved = expectSaved(await store.add(details('11'), 'user-a', 'broken'));
  hook.run = () => moveToDone(directory);

  await assert.rejects(
    store.describe(saved.reference, { text: 'moved', images: [image('png')] }),
    { code: 'EACCES', message: /1 orphan screenshot file/ },
  );
});

test('describe removes newly written screenshots and expired report if retention boundary passes during screenshot write', async () => {
  const { clock, directory, store, hook } = setupImageHook();

  const saved = expectSaved(await store.add(details('20'), 'user-a', 'broken'));
  clock.now = START + REPORT_RETENTION_DAYS * DAY - 1;
  hook.run = () => { clock.now = START + REPORT_RETENTION_DAYS * DAY; };

  const result = await store.describe(saved.reference, { text: 'too late', images: [image('png')] });
  assert.equal(result, undefined);
  assert.deepEqual(listNames(directory, 'open'), []);
  assert.deepEqual(listNames(directory, 'images'), []);
});

test('describe cleans up partial and written screenshots on failed image write or failed report save', async () => {
  const { directory, store, fail } = setupFailingWrites();

  const saved = expectSaved(await store.add(details('30'), 'user-a', 'broken', { images: [image('png')] }));
  const existingImage = `${saved.reference.reportId}-0-0.png`;

  fail.path = SECOND_IMAGE;
  await assert.rejects(store.describe(saved.reference, { text: 'fail-img', images: [image('jpg'), image('webp')] }), { code: 'ENOSPC' });
  assert.deepEqual(listNames(directory, 'images'), [existingImage], 'existing committed screenshot stays; failed new screenshot is removed');
  assert.equal(readReports(directory)[0].notes[0].text, undefined);

  fail.path = REPORT_FILE;
  await assert.rejects(store.describe(saved.reference, { text: 'fail-save', images: [image('jpg')] }), { code: 'ENOSPC' });
  assert.deepEqual(listNames(directory, 'images'), [existingImage]);
  await assert.rejects(store.describe(saved.reference, { text: 'fail-save', images: [image('png')] }), { code: 'ENOSPC' });
  assert.deepEqual(listNames(directory, 'images'), [existingImage], 'a screenshot the saved note already names stays');
  assert.equal(readReports(directory)[0].notes[0].text, undefined);
});

test('add cleans up screenshots on failed image write or failed report save', async () => {
  const { directory, store, fail } = setupFailingWrites();

  fail.path = SECOND_IMAGE;
  await assert.rejects(store.add(details('40'), 'user-a', 'broken', { images: [image('png'), image('jpg')] }), { code: 'ENOSPC' });
  assert.deepEqual(listNames(directory, 'open'), []);
  assert.deepEqual(listNames(directory, 'images'), []);

  fail.path = REPORT_FILE;
  await assert.rejects(store.add(details('41'), 'user-a', 'broken', { images: [image('png'), image('jpg')] }), { code: 'ENOSPC' });
  assert.deepEqual(listNames(directory, 'open'), []);
  assert.deepEqual(listNames(directory, 'images'), []);
});

test('add cleans up orphan screenshots and opens a fresh report when an existing report is moved during screenshot write', async () => {
  const { clock, directory, store, hook } = setupImageHook();

  const first = expectSaved(await store.add(details('50'), 'user-a', 'broken'));
  clock.now = START + 1_000;
  hook.run = () => moveToDone(directory, first.reference.reportId);

  const second = expectSaved(await store.add(details('50'), 'user-b', 'looks-wrong', { images: [image('png')] }));
  assert.notEqual(second.reference.reportId, first.reference.reportId);
  assert.equal(second.reference.note, 0);
  assert.equal(second.images, 1);

  assert.deepEqual(listNames(directory, 'done'), [`${first.reference.reportId}.json`]);
  assert.deepEqual(listNames(directory, 'open'), [`${second.reference.reportId}.json`]);
  assert.deepEqual(listNames(directory, 'images'), [`${second.reference.reportId}-0-0.png`]);
});

test('add cleans up orphan screenshots and returns full when an existing report moves while open queue is full', async () => {
  const { directory, store, hook } = setupImageHook();

  const first = expectSaved(await store.add(details('60'), 'user-a', 'broken'));
  const [saved] = readReports(directory);
  const prefix = saved.id.slice(0, -6);
  for (let i = 1; i < 200; i++) {
    const id = prefix + i.toString(16).padStart(6, '0');
    writeFileSync(join(directory, 'open', `${id}.json`), JSON.stringify({ ...saved, id, messageId: `other-${i}` }));
  }

  hook.run = () => {
    moveToDone(directory, first.reference.reportId);
    // Fill the vacated slot so MAX_OPEN is still reached.
    const id = `${prefix}ffffff`;
    writeFileSync(join(directory, 'open', `${id}.json`), JSON.stringify({ ...saved, id, messageId: 'filler' }));
  };
  const result = await store.add(details('60'), 'user-b', 'looks-wrong', { images: [image('png')] });
  assert.deepEqual(result, { outcome: 'full' });
  assert.deepEqual(listNames(directory, 'done'), [`${first.reference.reportId}.json`]);
  assert.equal(existsSync(join(directory, 'open', `${first.reference.reportId}.json`)), false);
  assert.deepEqual(listNames(directory, 'images'), []);
});

test('add cleans up orphan screenshots when an existing report expires during screenshot write and rejects if a new report expires mid-write', async () => {
  const { clock, directory, store, hook } = setupImageHook();

  const first = expectSaved(await store.add(details('70'), 'user-a', 'broken'));
  clock.now = START + REPORT_RETENTION_DAYS * DAY - 1;
  hook.run = () => { clock.now = START + REPORT_RETENTION_DAYS * DAY; };

  const replacement = expectSaved(await store.add(details('70'), 'user-b', 'looks-wrong', { images: [image('png')] }));
  assert.notEqual(replacement.reference.reportId, first.reference.reportId);
  assert.deepEqual(listNames(directory, 'open'), [`${replacement.reference.reportId}.json`]);
  assert.deepEqual(listNames(directory, 'images'), [`${replacement.reference.reportId}-0-0.png`]);

  // If even a brand-new report crosses retention during screenshot write, reject and remove its screenshot.
  hook.run = () => { clock.now += REPORT_RETENTION_DAYS * DAY; };
  await assert.rejects(store.add(details('71'), 'user-c', 'broken', { images: [image('jpg')] }), /expired/i);
  assert.deepEqual(listNames(directory, 'open'), [`${replacement.reference.reportId}.json`]);
  assert.deepEqual(listNames(directory, 'images'), [`${replacement.reference.reportId}-0-0.png`]);
});

// Model a single operator's atomic, no-overwrite rename on the same filesystem, on either side of the final write.
function setupArchiveRace(timing: 'before' | 'after', options: ReportStoreOptions = {}) {
  const hook = { armed: false };
  const fixture = setup({ ...options, write: async (path, content) => {
    const move = hook.armed && path.endsWith('.json');
    if (move) hook.armed = false;
    if (move && timing === 'before') moveToDone(fixture.directory);
    await atomicWrite(path, content);
    if (move && timing === 'after') moveToDone(fixture.directory);
  } });
  return { ...fixture, hook };
}

for (const images of [[], [image()]] as ReportImage[][]) {
  const variant = images.length ? 'with a screenshot' : 'text only';
  test(`archive just before the final describe write refuses late details and preserves the original (${variant})`, async () => {
    const { store, directory, hook } = setupArchiveRace('before');
    const first = expectSaved(await store.add(details('80'), 'a', 'broken', { images: [{ bytes: Buffer.from('first'), extension: 'png' }] }));
    const [original] = readReports(directory);
    hook.armed = true;
    const result = await store.describe(first.reference, { text: 'late details', images });
    assert.equal(result, undefined);
    assert.deepEqual(listNames(directory, 'open'), []);
    assert.deepEqual(readReports(directory, 'done'), [original]);
    const names = original.notes[0].images!;
    assert.deepEqual(listNames(directory, 'images'), names);
    assert.equal(readFileSync(join(directory, 'images', names[0]), 'utf8'), 'first');
  });

  test(`archive just before the final append write gives the new report a fresh ID and its own files (${variant})`, async () => {
    const { store, directory, hook } = setupArchiveRace('before');
    const first = expectSaved(await store.add(details('81'), 'a', 'broken', { images: [image('jpg')] }));
    const [original] = readReports(directory);
    hook.armed = true;
    const late = expectSaved(await store.add(details('81'), 'b', 'looks-wrong', { text: 'late note', images }));
    assert.notEqual(late.reference.reportId, first.reference.reportId);
    assert.equal(late.reference.note, 0);
    assert.deepEqual(readReports(directory, 'done'), [original]);
    assert.deepEqual(listNames(directory, 'open'), [late.reference.reportId + '.json']);
    const [fresh] = readReports(directory);
    assert.deepEqual(fresh.notes.map(note => [note.reporterId, note.text]), [['b', 'late note']]);
    const expected = images.map(() => `${late.reference.reportId}-0-0.png`);
    assert.deepEqual(fresh.notes[0].images ?? [], expected);
    assert.deepEqual(listNames(directory, 'images'), [...original.notes[0].images!, ...expected].sort());
  });
}

test('an archive just after the final write keeps the acknowledged note and all its screenshots in done', async () => {
  for (const action of ['describe', 'append']) {
    const { store, directory, hook } = setupArchiveRace('after');
    const first = expectSaved(await store.add(details('82'), 'a', 'broken', { images: [{ bytes: Buffer.from('first'), extension: 'png' }] }));
    hook.armed = true;
    const extra = { text: 'included', images: [image()] };
    if (action === 'describe') assert.deepEqual(await store.describe(first.reference, extra), { images: 1 });
    else assert.deepEqual(expectSaved(await store.add(details('82'), 'b', 'looks-wrong', extra)).reference, { ...first.reference, note: 1 });
    assert.deepEqual(listNames(directory, 'open'), []);
    const [archived] = readReports(directory, 'done');
    assert.equal(archived.notes.at(-1)?.text, 'included');
    const names = archived.notes.flatMap(note => note.images ?? []);
    assert.equal(names.length, 2);
    assert.deepEqual(listNames(directory, 'images'), [...names].sort());
    assert.equal(readFileSync(join(directory, 'images', names[0]), 'utf8'), 'first');
    assert.deepEqual(readFileSync(join(directory, 'images', names[1])), PNG);
  }
});

test('a failed archive reconciliation never acknowledges a duplicate or destroys evidence', async () => {
  const { store, directory, hook } = setupArchiveRace('before', { remove: async () => { throw errno('EACCES'); } });
  const first = expectSaved(await store.add(details('83'), 'a', 'broken', { images: [image()] }));
  const [original] = readReports(directory);
  hook.armed = true;
  await assert.rejects(store.describe(first.reference, { text: 'late', images: [image()] }), /Could not reconcile an archived report/);
  assert.deepEqual(readReports(directory, 'done'), [original]);
  assert.deepEqual(listNames(directory, 'images'), readReports(directory)[0].notes[0].images);
  assert.equal(await store.describe(first.reference, { text: 'second try' }), undefined);
  assert.equal(readReports(directory)[0].notes[0].text, 'late');
});

test('a sync failure after the final JSON rename preserves the screenshots named by the committed file', async () => {
  for (const archived of [true, false]) {
    const { directory, store } = setup({ write: async (path, content) => {
      await atomicWrite(path, content);
      if (path.endsWith('.json')) {
        if (archived) moveToDone(directory);
        throw errno('EIO');
      }
    } });
    await assert.rejects(store.add(details('84'), 'a', 'broken', { images: [image()] }), { code: 'EIO' });
    const [report] = readReports(directory, archived ? 'done' : 'open');
    assert.deepEqual(listNames(directory, 'images'), report.notes[0].images);
  }
});
