import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Cursor, Views, eligible, prioritize } from '../backend/events.mjs';
import {
  preferences,
  loadSettings,
  quietNow,
  DEFAULTS,
  EVENTS,
  STYLES,
  MAX_SAMPLES,
} from '../shared/options.mjs';
import { renderWav, decodeClip } from '../backend/audio.mjs';
import { confirmed } from '../shared/roots.mjs';
import { start } from '../backend/index.mjs';
import { convertWav } from '../page/wav.mjs';

const item = (revision, kind = 'completed', threadId = 'main', key = `turn-${revision}`) => ({
  revision,
  kind,
  threadId,
  key,
});
const snapshot = (revision, notifications = [], epoch = 'live') => ({
  revision,
  notifications,
  epoch,
});
const data = (b) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);

test('first snapshot and host restart ignore history, even after an empty startup', () => {
  const cursor = new Cursor();
  assert.throws(() => cursor.read(snapshot(0, [], '')));
  assert.deepEqual(cursor.read(snapshot(5, [item(5)])), []);
  assert.deepEqual(cursor.read(snapshot(7, [item(6)])), [item(6)]);
  assert.deepEqual(cursor.read(snapshot(1, [item(1)], 'new')), []);
  assert.deepEqual(cursor.read(snapshot(2, [item(2)], 'new')), [item(2)]);
});
test('unordered events, stale snapshots, same key reappearing and metadata-only updates', () => {
  const cursor = new Cursor();
  cursor.read(snapshot(0));
  assert.deepEqual(cursor.read(snapshot(5, [item(5), item(3), item(4), item(5), null, item(6)])), [
    item(3),
    item(4),
    item(5),
  ]);
  assert.deepEqual(cursor.read(snapshot(4, [item(4)])), []);
  assert.deepEqual(cursor.read(snapshot(7, [item(5), item(6, 'completed', 'main', 'turn-3')])), []);
  assert.deepEqual(cursor.read(snapshot(10, [item(9, 'interrupted'), item(10)])), [item(10)]);
});
test('notifications remain usable when their session is outside the 32 visible entries', () => {
  const cursor = new Cursor();
  cursor.read(snapshot(0));
  const list = Array.from({ length: 256 }, (_, n) => item(n + 1, 'completed', `t${n}`));
  assert.equal(cursor.read({ ...snapshot(257, list), sessions: [] }).length, 256);
  assert.equal(cursor.read(snapshot(257, list)).length, 0);
});
test('legacy smart settings keep child requests and failures, not successes', () => {
  const views = new Views();
  views.update({ id: 'left', children: ['child'], focus: 'main' }, 100);
  const check = (kind, p, now = 101, id = 'child') => {
    const v = views.state(now);
    return eligible(
      { ...item(1, kind, id), scope: v.children.has(id) ? 'delegated' : 'unknown' },
      p,
      v,
      new Date(),
    );
  };
  const p = loadSettings({ mode: 'smart' });
  for (const k of EVENTS) assert.equal(check(k, p), k !== 'completed');
  assert.ok(check('completed', loadSettings({ mode: 'all' })));
  assert.ok(check('completed', p, 101, 'main'));
  assert.ok(!check('completed', { ...p, muteFocused: true }, 101, 'main'));
  assert.ok(!check('approval', loadSettings({ mode: 'complete' })));
  assert.ok(!check('completed', { ...p, completed: 'off' }, 101, 'main'));
  assert.ok(check('completed', p, 95000));
});
test('independent clients release and refresh filters without persisting thread data', () => {
  const views = new Views();
  assert.equal(views.update({ id: 'never', focus: 'main' }), false);
  assert.equal(views.update({ id: 'x', children: [false], focus: '' }), false);
  views.update({ id: 'a', children: ['a1'], focus: 'a' }, 500);
  views.update({ id: 'b', children: ['b1'], focus: 'b' }, 500);
  views.update({ id: 'a', focus: '' }, 600);
  assert.deepEqual([...views.state(1000).focused], ['b']);
  views.update({ id: 'b', leave: true });
  assert.deepEqual([...views.state(1000).children], ['a1']);
});
test('half-open quiet intervals across midnight and during the day', () => {
  const check = (from, until, h, m) =>
    quietNow({ ...DEFAULTS, quiet: true, from, until }, new Date(2026, 5, 30, h, m));
  assert.equal(check('23:00', '08:00', 22, 59), false);
  assert.equal(check('23:00', '08:00', 23, 0), true);
  assert.equal(check('23:00', '08:00', 0, 0), true);
  assert.equal(check('23:00', '08:00', 8, 0), false);
  assert.equal(check('12:00', '13:00', 12, 30), true);
  assert.equal(check('12:00', '13:00', 13, 0), false);
  assert.deepEqual(
    preferences({ volume: 999, mode: 'bad', quiet: 'yes', from: '28:00', completed: 'else' }),
    DEFAULTS,
  );
});
test('batch priority includes requests and failures', () => {
  assert.equal(prioritize(EVENTS.map((key, i) => item(i, key))).kind, 'failed');
  assert.equal(prioritize([item(1), item(2, 'question')]).kind, 'question');
});
test('the two palettes reproduce all eight original previews at the default volume', async () => {
  const locked = JSON.parse(await readFile(new URL('sounds.json', import.meta.url), 'utf8'));
  const bank = JSON.parse(
    await readFile(new URL('../backend/sounds.json', import.meta.url), 'utf8'),
  );
  const hash = (b) => createHash('sha256').update(b).digest('hex');
  const seen = new Set();
  for (const style of STYLES)
    for (const kind of EVENTS) {
      const key = `${style}/${kind}`;
      const pcm = decodeClip(bank[style][kind]);
      const preview = renderWav(kind, DEFAULTS.volume, null, style);
      const raw = Buffer.concat([preview.subarray(0, 44), pcm]);
      raw.writeUInt32LE(raw.length - 8, 4);
      raw.writeUInt32LE(pcm.length, 40);
      assert.equal(hash(pcm), locked[key].pcm);
      assert.equal(hash(raw), locked[key].source);
      assert.equal(hash(preview), locked[key].playback70);
      assert.deepEqual(renderWav('custom', 70, decodeClip(convertWav(data(raw)))), preview);
      seen.add(hash(preview));
      const wav = renderWav(kind, 100, null, style),
        quiet = renderWav(kind, 25, null, style);
      assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
      assert.equal(wav.readUInt32LE(4), wav.length - 8);
      assert.equal(wav.readUInt32LE(40), wav.length - 44);
      assert.equal(wav.readUInt32LE(24), 22050);
      assert.ok(!wav.subarray(44, 7000).some(Boolean));
      assert.ok(!wav.subarray(-100).some(Boolean));
      let peak = 0;
      for (let i = 44; i < wav.length; i += 2) {
        const sample = wav.readInt16LE(i);
        peak = Math.max(peak, Math.abs(sample));
        assert.ok(Math.abs(quiet.readInt16LE(i) - sample / 4) < 1);
      }
      assert.ok(peak > 8000 && peak < 32000);
    }
  assert.equal(seen.size, 8);
  assert.ok(!renderWav('failed', 0).subarray(44).some(Boolean));
  assert.throws(() => renderWav('completed', 70, null, 'unknown'));
  assert.throws(() => renderWav('bloom', 70));
});
test('legacy settings retain volume, schedule, custom assignments and muted events', () => {
  const old = {
    completed: 'bloom',
    failed: 'off',
    question: 'custom',
    approval: 'glass',
    quiet: true,
    from: '00:30',
    volume: 35,
  };
  assert.deepEqual(preferences(old), {
    ...DEFAULTS,
    style: 'clear',
    failed: 'off',
    question: 'custom',
    quiet: true,
    from: '00:30',
    volume: 35,
  });
  assert.equal(preferences({ style: 'unknown' }).style, 'clear');
});
test('custom PCM round trip, stereo conversion and malformed files', () => {
  const wav = renderWav('approval', 80),
    pcm = decodeClip(convertWav(data(wav)));
  assert.deepEqual(pcm, wav.subarray(44));
  const stereo = Buffer.alloc(44 + pcm.length * 2);
  wav.copy(stereo, 0, 0, 44);
  stereo.writeUInt32LE(stereo.length - 8, 4);
  stereo.writeUInt32LE(stereo.length - 44, 40);
  stereo.writeUInt16LE(2, 22);
  stereo.writeUInt32LE(22050 * 4, 28);
  stereo.writeUInt16LE(4, 32);
  for (let i = 0; i < pcm.length; i += 2) {
    stereo.writeInt16LE(pcm.readInt16LE(i), 44 + i * 2);
    stereo.writeInt16LE(pcm.readInt16LE(i), 46 + i * 2);
  }
  assert.deepEqual(decodeClip(convertWav(data(stereo))), pcm);
  assert.throws(() => convertWav(new ArrayBuffer(6)));
  assert.throws(() => convertWav(data(renderWav('question', 0))));
  const broken = Buffer.from(wav);
  broken.writeUInt32LE(0x7fffffff, 40);
  assert.throws(() => convertWav(data(broken)));
  assert.equal(decodeClip('not wav'), null);
  assert.equal(decodeClip(Buffer.alloc(MAX_SAMPLES * 2 + 2).toString('base64')), null);
});

async function setup(t, opts = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'task-chimes-test-'));
  const methods = new Map(),
    plays = [];
  let current = snapshot(1, [item(1)]),
    stored = opts,
    reads = 0,
    released = 0;
  const ctx = {
    dataDir,
    handle: (name, fn) => methods.set(name, fn),
    readSettings: async () => stored,
    writeSettings: async (v) => {
      stored = v;
    },
    activity: {
      async read() {
        reads++;
        if (current instanceof Error) throw current;
        return current;
      },
    },
  };
  const player = {
    supported: true,
    play: async (bytes) => {
      plays.push(bytes);
      return true;
    },
    stop: () => {
      released++;
    },
  };
  let cleanup = await start(ctx, player, 12);
  t.after(async () => {
    await cleanup();
    await rm(dataDir, { recursive: true, force: true });
  });
  return {
    dataDir,
    plays,
    set(v) {
      current = v;
    },
    call: (k, v) => methods.get(k)(v),
    get reads() {
      return reads;
    },
    get released() {
      return released;
    },
    stop: () => cleanup(),
    restart: async () => {
      await cleanup();
      cleanup = await start(ctx, player, 12);
    },
  };
}
test('background processing without an open settings view, muted history and teardown', async (t) => {
  const h = await setup(t, { merge: false });
  await delay(35);
  assert.equal(h.plays.length, 0);
  h.set(snapshot(2, [item(2)]));
  await delay(65);
  assert.equal(h.plays.length, 1);
  await h.call('change', { enabled: false });
  h.set(snapshot(3, [item(3)]));
  await delay(45);
  await h.call('change', { enabled: true });
  await delay(45);
  assert.equal(h.plays.length, 1);
  h.set(new Error('offline'));
  await delay(45);
  assert.equal(h.call('status').connection, 'retrying');
  h.set(snapshot(5, [item(5, 'approval')]));
  await delay(130);
  assert.equal(h.plays.length, 2);
  await h.stop();
  const count = h.reads;
  await delay(40);
  assert.equal(h.reads, count);
  assert.ok(h.released);
});
test('merged bursts, cancellation before audio, no duplicate clients', async (t) => {
  const h = await setup(t, { mode: 'smart' });
  await delay(25);
  h.call('view', { id: 'one', children: [], focus: '' });
  h.call('view', { id: 'two', children: [], focus: '' });
  h.set(snapshot(4, [item(2), item(3, 'failed'), item(4, 'question')]));
  await delay(330);
  assert.equal(h.plays.length, 1);
  assert.equal(h.call('status').last.kind, 'failed');
  h.set(snapshot(6, [item(6)]));
  await delay(45);
  await h.call('change', { volume: 0 });
  await delay(290);
  assert.equal(h.plays.length, 1);
  assert.equal(await h.call('preview', { kind: 'completed' }), 'silent');
});
test('all event previews and background notifications follow the selected style', async (t) => {
  const h = await setup(t, { merge: false });
  assert.equal(h.call('status').prefs.style, 'clear');
  await assert.rejects(h.call('change', { style: 'other' }));
  await assert.rejects(h.call('change', { completed: 'bloom' }));
  let revision = 1;
  for (const style of STYLES) {
    await h.call('change', { style });
    for (const kind of EVENTS) {
      assert.equal(await h.call('preview', { kind }), 'played');
      const preview = h.plays.at(-1);
      assert.deepEqual(preview, renderWav(kind, 70, null, style));
      const before = h.plays.length;
      revision++;
      h.set(snapshot(revision, [item(revision, kind)]));
      for (let i = 0; i < 50 && h.plays.length === before; i++) await delay(10);
      assert.equal(h.plays.length, before + 1);
      assert.deepEqual(h.plays.at(-1), preview);
      assert.equal(h.call('status').last.manual, false);
    }
  }
});
test('style changes preserve custom and off, removal returns to the active palette', async (t) => {
  const h = await setup(t);
  const pcm = convertWav(data(renderWav('approval', 30)));
  await h.call('importClip', { pcm });
  await h.call('change', { completed: 'custom', approval: 'off' });
  await h.call('change', { style: 'soft' });
  await h.restart();
  assert.equal(h.call('status').prefs.style, 'soft');
  assert.equal(await h.call('preview', { kind: 'approval' }), 'silent');
  assert.equal(await h.call('preview', { kind: 'completed' }), 'played');
  assert.deepEqual(h.plays[0], renderWav('custom', 70, decodeClip(pcm)));
  const next = await h.call('removeClip');
  assert.equal(next.prefs.completed, 'builtin');
  assert.equal(next.prefs.approval, 'off');
  assert.equal(await h.call('preview', { kind: 'completed' }), 'played');
  assert.deepEqual(h.plays[1], renderWav('completed', 70, null, 'soft'));
  assert.deepEqual((await h.call('reset')).prefs, DEFAULTS);
});
test('missing custom clip uses the active style without silently discarding the assignment', async (t) => {
  const h = await setup(t, { style: 'soft', question: 'custom' });
  assert.equal(h.call('status').custom, false);
  assert.equal(await h.call('preview', { kind: 'question' }), 'played');
  assert.deepEqual(h.plays[0], renderWav('question', 70, null, 'soft'));
  assert.equal(h.call('status').prefs.question, 'custom');
});
test('private clip persistence, preview, reset, removal and rejected preference keys', async (t) => {
  const h = await setup(t);
  const pcm = convertWav(data(renderWav('failed', 85)));
  await assert.rejects(h.call('change', { completed: 'custom' }));
  await assert.rejects(h.call('change', { from: '08:00' }));
  await assert.rejects(h.call('change', { command: 'ignored' }));
  await assert.rejects(h.call('importClip', { pcm: 'A' }));
  await h.call('importClip', { pcm });
  await h.call('change', { completed: 'custom', volume: 48 });
  await h.restart();
  assert.equal(h.call('status').prefs.volume, 48);
  assert.equal(await h.call('preview', { kind: 'completed' }), 'played');
  assert.deepEqual(h.plays[0], renderWav('custom', 48, decodeClip(pcm)));
  assert.deepEqual(await readFile(join(h.dataDir, 'custom.pcm')), decodeClip(pcm));
  assert.equal((await h.call('reset')).custom, true);
  await h.call('change', { question: 'custom' });
  await h.call('removeClip');
  assert.deepEqual(h.call('status').prefs, DEFAULTS);
  assert.deepEqual(await readdir(h.dataDir), []);
});

test('muted custom event returns to its own clip after restart, removal clears its remembered choice', async (t) => {
  const h = await setup(t);
  const pcm = convertWav(data(renderWav('question', 30)));
  const { clipSeconds } = await h.call('importClip', { pcm });
  assert.equal(clipSeconds, decodeClip(pcm).length / 44100);
  assert.equal(await h.call('preview', { kind: 'custom' }), 'played');
  await h.call('change', { completed: 'custom' });
  await h.call('change', { completed: 'off' });
  await h.restart();
  assert.deepEqual(h.call('status').prefs.customWhenOff, ['completed']);
  assert.equal(await h.call('preview', { kind: 'completed' }), 'silent');
  const { prefs } = await h.call('removeClip');
  assert.deepEqual(prefs.customWhenOff, []);
  assert.equal(prefs.completed, 'off');
  assert.equal(await h.call('preview', { kind: 'custom' }), 'missing');
  await assert.rejects(h.call('change', { customWhenOff: ['completed'] }));
});

const rootId = '00000000-0000-4000-8000-000000000001';
const childId = rootId.slice(0, -1) + '2',
  grandId = rootId.slice(0, -1) + '3';
const strict = {
  mode: 'strict',
  rootLinks: [rootId, childId, grandId].map((id) => 'thread://' + id + '?hostId=local').join(' '),
};
for (const kind of EVENTS)
  test('strict scope ' + kind, () => {
    const v = new Views();
    const notify = (id, at = 10, session) =>
      confirmed(id, strict.rootLinks, v.state(at).ready, v.state(at).children, session) &&
      eligible(
        { ...item(2, kind, id), scope: 'main' },
        loadSettings(strict),
        v.state(at),
        new Date(),
      );
    assert.equal(notify(rootId), false);
    v.update({ id: 'a', tree: true, complete: false, children: [], focus: '' }, 10);
    assert.equal(notify(rootId), false);
    v.update({ id: 'a', tree: true, complete: true, children: [childId, grandId], focus: '' }, 10);
    assert.ok(notify(rootId));
    assert.ok(!notify('unknown'));
    assert.ok(!notify(childId));
    assert.ok(!notify(grandId));
    assert.ok(!notify(rootId, 10, { source: { subAgent: { thread_spawn: {} } } }));
    assert.ok(!notify(rootId, 10, { parentThreadId: childId }));
    assert.ok(!notify(rootId, 91000));
  });
test('strict replay: one terminal signal, distinct later turn, no child or delayed backlog', async (t) => {
  const h = await setup(t, { ...strict, merge: false });
  await delay(45);
  h.call('view', {
    id: 'main',
    focus: '',
    tree: true,
    complete: true,
    children: [childId, grandId],
  });
  h.set(
    snapshot(6, [
      item(2, 'completed', rootId, 'one'),
      item(3, 'failed', rootId, 'one'),
      item(4, 'failed', childId),
      item(5, 'approval', grandId),
      item(6, 'question', 'unknown'),
    ]),
  );
  await delay(70);
  assert.equal(h.plays.length, 1);
  h.set(snapshot(8, [item(7, 'completed', rootId, 'one'), item(8, 'failed', rootId, 'two')]));
  await delay(65);
  assert.equal(h.plays.length, 2);
  await assert.rejects(h.call('change', { rootLinks: 'thread://' + rootId + '?hostId=remote' }));
});

test('native identity blocks every event even outside strict mode', () => {
  for (const mode of ['smart', 'all', 'complete', 'strict'])
    for (const kind of EVENTS) {
      const ev = { ...item(2, kind), scope: 'agent' };
      assert.equal(eligible(ev, loadSettings({ mode }), new Views().state(), new Date()), false);
    }
});
test('local evidence drops orphan native children and unverified Codex events but allows an ordinary completion', async (t) => {
  const h = await setup(t, { merge: false });
  await h.stop();
  const { writeFile } = await import('node:fs/promises');
  const hash = (id) => createHash('sha256').update(id).digest('hex');
  await writeFile(
    join(h.dataDir, 'native-visibility-v1.json'),
    JSON.stringify({ requireEvidence: true, ordinary: [hash('main')], children: [hash('bad')] }),
  );
  await h.restart();
  await delay(40);
  const sessions = ['main', 'bad', 'new'].map((threadId) => ({
    threadId,
    harness: { id: 'codex' },
  }));
  h.set({
    ...snapshot(6, [
      item(2, 'completed', 'bad'),
      item(3, 'completed', 'new'),
      item(4, 'failed', 'missing'),
      item(5, 'approval', 'bad'),
      item(6, 'question', 'bad'),
    ]),
    sessions,
  });
  await delay(60);
  assert.equal(h.plays.length, 0);
  h.set({ ...snapshot(7, [item(7)]), sessions });
  await delay(60);
  assert.equal(h.plays.length, 1);
});
test('late native identity cancels a queued completion before playback', async (t) => {
  const h = await setup(t, { merge: true });
  await delay(40);
  h.set({ ...snapshot(2, [item(2)]), sessions: [{ threadId: 'main' }] });
  await delay(45);
  h.set({ ...snapshot(2, [item(2)]), sessions: [{ threadId: 'main', isSubagent: true }] });
  await delay(300);
  assert.equal(h.plays.length, 0);
});
