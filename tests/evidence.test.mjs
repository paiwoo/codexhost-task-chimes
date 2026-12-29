import { EVENTS, loadSettings, DEFAULTS } from '../shared/options.mjs';
import { readEvidence } from '../backend/evidence.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createHash } from 'node:crypto';
import { start } from '../backend/index.mjs';

const key = 'native-visibility-v1.json';
const ids = Array.from({ length: 7 }, (_, i) => '00000000-0000-4000-8000-00000000000' + (i + 1));
const [fresh, known, excluded, child, native, unknown, remote] = ids;
const hash = (s) => createHash('sha256').update(s).digest('hex');
const config = JSON.stringify({
  requireEvidence: true,
  ordinary: [hash(known)],
  children: [hash(excluded)],
});
const local = (id, extra = {}) => ({
  threadId: id,
  harness: { id: 'codex' },
  state: 'completed',
  ...extra,
});
const alert = (id, kind = 'completed', revision = 2) => ({
  threadId: id,
  kind,
  revision,
  key: 'key-' + revision,
});
const until = async (fn, ms = 900) => {
  const t = Date.now();
  while (!fn()) {
    if (Date.now() - t > ms) assert.fail('timed out waiting for expected condition');
    await delay(6);
  }
};
async function sandbox(
  t,
  { preferences = {}, tree = true, withFilter = true, support = true, interval = 12 } = {},
) {
  const dir = await mkdtemp(join(tmpdir(), 'chime-evidence-'));
  if (withFilter) await writeFile(join(dir, key), config);
  const methods = {},
    f = {
      dir,
      reads: 0,
      requests: [],
      unwatched: 0,
      played: [],
      events: [],
      sessions: [],
      epoch: 'one',
      revision: 1,
      settings: { mode: 'smart', merge: false, ...preferences },
    };
  const activity = {
    read: async () => {
      f.reads++;
      if (f.readError) throw Error('simulated');
      return {
        epoch: f.epoch,
        revision: f.revision,
        sessions: f.sessions,
        notifications: f.events,
      };
    },
  };
  if (support)
    activity.watchUnread = (list, cb) => {
      f.requests.push(list);
      f.reply = cb;
      cb(Object.fromEntries(list.map((id) => [id, null])));
      f.onSubscribe?.(list, cb);
      return () => {
        f.unwatched++;
      };
    };
  f.stop = await start(
    {
      dataDir: dir,
      handle: (k, v) => (methods[k] = v),
      activity,
      readSettings: async () => f.settings,
      writeSettings: async (v) => {
        f.settings = v;
      },
    },
    {
      supported: true,
      play: async (pcm) => {
        f.played.push(pcm.length);
        return true;
      },
      stop() {},
    },
    interval,
  );
  t.after(async () => {
    await f.stop();
    assert.equal(dirname(dir), tmpdir());
    await rm(dir, { recursive: true, force: true });
  });
  f.status = () => methods.status();
  f.change = (x) => methods.change(x);
  f.tree = (overrides = {}) =>
    methods.view({
      id: 'web-fixture',
      focus: '',
      tree: true,
      complete: true,
      children: [child],
      ...overrides,
    });
  if (tree) f.tree();
  f.publish = (sessions, items) => {
    f.sessions = sessions;
    f.events = items;
    f.revision = Math.max(f.revision + 1, ...items.map((x) => x.revision));
  };
  await until(() => f.status().connection === 'listening');
  return f;
}

test('a 1.6s read receipt confirms the first turn once without delaying a known main chat', async (t) => {
  const f = await sandbox(t);
  f.publish([local(fresh)], [alert(fresh)]);
  await until(() => !!f.reply);
  const reply = f.reply;
  assert.equal(f.status().diagnostics[0].stage, 'received');
  assert.equal(f.status().diagnostics[0].reason, 'waitingReceipt');
  const receipt = delay(1600).then(() => reply({ [fresh]: false }));
  f.publish([local(fresh), local(known)], [alert(fresh), alert(known, 'approval', 3)]);
  await delay(300);
  const early = f.status().recent.map((b) => b.items[0].kind);
  await receipt;
  await delay(140);
  assert.deepEqual(f.status().recent.map((b) => b.items[0].kind), ['completed', 'approval']);
  assert.deepEqual(early, ['approval']);
  assert.equal(f.played.length, 2);
  assert.equal(f.unwatched, 1);
});

test('tree 1s late releases only the main turn, never late delegation or native identity', async (t) => {
  const f = await sandbox(t, { tree: false });
  f.onSubscribe = (list, cb) => cb(Object.fromEntries(list.map((id) => [id, true])));
  const sessions = [local(fresh), local(child), local(native)];
  f.publish(sessions, [alert(fresh), ...all(child), ...all(native)]);
  await delay(1000);
  assert.deepEqual(f.requests, []);
  assert.equal(f.played.length, 0);
  assert.equal(f.status().diagnostics[0].reason, 'waitingTree');
  f.sessions = [local(fresh), local(child), local(native, { agentNickname: 'Worker' })];
  f.tree(); // Same activity revision. Only the tree identifies the delegated child.
  await delay(140);
  assert.deepEqual(f.requests, [[fresh]]);
  assert.equal(f.played.length, 1);
  const traces = f.status().diagnostics;
  for (const reason of ['delegated', 'agent'])
    assert.equal(traces.filter((n) => n.stage === 'filtered' && n.reason === reason).length, 4);
  f.publish(sessions, [{ ...alert(fresh), revision: 6 }, alert(fresh, 'failed', 7)]);
  await delay(130);
  assert.equal(f.played.length, 2);
  assert.equal(f.status().last.kind, 'failed');
});

test('a late tree also rechecks explicitly listed chats, with no override for listed children', async (t) => {
  const f = await sandbox(t, {
    tree: false,
    preferences: {
      mode: 'strict',
      rootLinks: [fresh, child].map((id) => 'thread://' + id + '?hostId=local').join(' '),
    },
  });
  f.publish([local(fresh), local(child), local(unknown)], [alert(fresh), alert(child), alert(unknown)]);
  await until(() => f.status().diagnostics.length === 3);
  assert.equal(f.played.length, 0);
  f.tree();
  await delay(100);
  assert.deepEqual(f.requests, []);
  assert.equal(f.played.length, 1);
  assert.deepEqual(f.status().diagnostics.map((n) => n.stage), ['filtered', 'filtered', 'playerOk']);
});

test('one burst merges an immediately known main chat and a Codex receipt before the next poll', async (t) => {
  const f = await sandbox(t, { preferences: { merge: true }, interval: 650 });
  f.onSubscribe = ([id], reply) => reply({ [id]: true });
  f.publish(
    [local(known, { harness: { id: 'claude' } }), local(fresh)],
    [alert(known), alert(fresh, 'failed', 3)],
  );
  await until(() => f.unwatched === 1, 1500);
  await delay(400);
  assert.equal(f.played.length, 1);
  assert.equal(f.status().recent[0].items.length, 2);
  assert.equal(f.status().last.kind, 'failed');
  assert.deepEqual(f.status().diagnostics.map((n) => n.batchSize), [2, 2]);
  await delay(750);
  assert.equal(f.played.length, 1);
});

test('a withdrawn turn or late native marker in the merge window cancels playback before the next poll', async (t) => {
  const f = await sandbox(t, { preferences: { merge: true }, interval: 650 });
  f.onSubscribe = ([id, second], cb) => cb({ [id]: true, [second]: false });
  f.publish([local(fresh), local(native)], [alert(fresh), alert(native)]);
  await until(() => f.unwatched === 1);
  const reads = f.reads;
  await until(() => f.reads > reads);
  f.publish([local(native, { agentRole: 'worker' })], [alert(native)]);
  await delay(360);
  assert.equal(f.played.length, 0);
  assert.deepEqual(f.status().diagnostics.map((n) => n.reason), ['agent', 'withdrawn']);
});

test('late evidence cannot revive an expired task or an identical key in a new epoch', async (t) => {
  const f = await sandbox(t);
  f.publish([local(fresh)], [alert(fresh)]);
  await until(() => !!f.reply);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  t.mock.timers.tick(5100);
  f.reply({ [fresh]: true });
  await delay(65);
  assert.equal(f.status().diagnostics[0].reason, 'expired');
  assert.equal(f.played.length, 0);
  f.epoch = 'two';
  await delay(50);
  assert.equal(f.played.length, 0);
  assert.equal(f.unwatched, 1);
});

test('unknown-only opt-in still applies to a null-only receipt after the original grace period', async (t) => {
  const f = await sandbox(t, { preferences: { main: false, unknown: true } });
  f.publish([local(fresh)], [alert(fresh)]);
  await until(() => !!f.reply);
  await delay(1500);
  assert.equal(f.played.length, 1);
  assert.equal(f.unwatched, 1);
});

test('protected Smart accepts a new local Codex thread with an authoritative receipt, never writes an ID', async (t) => {
  const f = await sandbox(t);
  f.onSubscribe = ([id], receive) => receive({ [id]: false });
  f.publish([local(fresh)], [alert(fresh)]);
  await until(() => f.played.length === 1);
  assert.deepEqual(f.requests, [[fresh]]);
  assert.equal(f.unwatched, 1);
  assert.deepEqual(await readdir(f.dir), [key]);
  assert.equal(await readFile(join(f.dir, key), 'utf8'), config);
  assert.equal(f.status().recent[0].items[0].kind, 'completed');
  assert.ok(!JSON.stringify(f.status()).includes(fresh));
});

test('unread true and read false are both evidence, null and titles alone are not', async (t) => {
  const f = await sandbox(t);
  f.publish(
    [local(fresh, { title: 'primary task' }), local(unknown, { title: 'primary task' })],
    [alert(fresh), alert(unknown)],
  );
  await until(() => !!f.reply);
  await delay(30);
  assert.equal(f.played.length, 0);
  f.reply({ [fresh]: true, [unknown]: null });
  await until(() => f.played.length === 1);
  await delay(35);
  assert.equal(f.requests.length, 1);
  assert.equal(f.unwatched, 1);
  assert.equal(f.status().recent[0].items.length, 1);
});

test('do not ask for excluded, delegated, native, remote, unmapped, or already confirmed tasks', async (t) => {
  const f = await sandbox(t);
  f.publish(
    [
      local(known),
      local(excluded),
      local(child),
      local(native, { source: { subAgent: {} } }),
      local(remote, { isRemote: true }),
    ],
    [known, excluded, child, native, remote, unknown].flatMap((id) =>
      ['completed', 'failed', 'approval', 'question'].map((k, i) => alert(id, k, 2 + i)),
    ),
  );
  await until(() => f.played.length === 4);
  await delay(40);
  assert.deepEqual(f.requests, []);
  assert.equal(f.played.length, 4);
});

test('explicit parent arriving during the read suppresses every kind, even with a valid read receipt', async (t) => {
  const f = await sandbox(t);
  f.publish(
    [local(fresh)],
    ['completed', 'failed', 'approval', 'question'].map((k, i) => alert(fresh, k, 2 + i)),
  );
  await until(() => !!f.reply);
  f.sessions = [local(fresh, { parentThreadId: known })];
  f.reply({ [fresh]: true });
  await delay(100);
  assert.equal(f.played.length, 0);
  assert.equal(f.unwatched, 1);
});
const all = (id, base = 2) => EVENTS.map((k, i) => alert(id, k, base + i));
test('Host native activity and tree delegation obey separate switches for all four events', async (t) => {
  const f = await sandbox(t, { preferences: { main: false, delegated: true, agent: false } });
  const sessions = [
    local(child, { title: 'Gauss' }), // Delegation reported only by the client tree.
    local(native, { parentThreadId: known }),
    local(unknown, { agentNickname: 'Gauss' }),
    local(fresh, { agentRole: 'reviewer' }),
  ];
  const batch = (base) => sessions.flatMap((s) => all(s.threadId, base));
  const drain = async () => {
    const start = f.reads;
    await until(() => f.reads >= start + 3);
    assert.equal(f.status().connection, 'listening');
  };
  f.publish(sessions, batch(2));
  await drain();
  assert.equal(f.played.length, 4);
  await f.change({ delegated: false, agent: true });
  f.publish(sessions, batch(6));
  await drain();
  assert.equal(f.played.length, 16);
  await f.change({ main: true, agent: false });
  f.publish(sessions.map((s) => local(s.threadId)), batch(10));
  await drain();
  assert.equal(f.played.length, 16);
  assert.deepEqual(f.requests, []);
});
test('fresh and protected upgrades only select main, old custom and muted sources survive', () => {
  assert.deepEqual(loadSettings({}), DEFAULTS);
  assert.deepEqual(loadSettings({ mode: 'smart' }, true), DEFAULTS);
  const p = loadSettings({
    mode: 'complete',
    approval: 'custom',
    volume: 33,
    style: 'soft',
    quiet: true,
  });
  assert.equal(p.approval, 'off');
  assert.deepEqual(p.customWhenOff, ['approval']);
  assert.equal(p.volume, 33);
  assert.equal(p.style, 'soft');
  assert.equal(p.quiet, true);
  assert.deepEqual(loadSettings(JSON.parse(JSON.stringify(p))), p);
  assert.equal(loadSettings({ mode: 'strict' }).listedOnly, true);
});
test('subtasks only on failure, agents only on questions, no main or unidentified sounds', async (t) => {
  const f = await sandbox(t, {
    preferences: {
      main: false,
      delegated: true,
      delegatedEvents: ['failed'],
      agent: true,
      agentEvents: ['question'],
    },
  });
  f.publish(
    [
      local(child),
      local(native, { isSubAgent: true }),
      local(known),
      local(unknown, { harness: null }),
    ],
    [child, native, known, unknown].flatMap((id) => all(id)),
  );
  await until(() => f.played.length >= 2);
  await delay(45);
  assert.deepEqual(
    f
      .status()
      .recent.map((x) => x.items[0].kind)
      .sort(),
    ['failed', 'question'],
  );
  assert.equal(f.requests.length, 0);
  await f.change({ failed: 'off', agent: false });
  f.publish([local(child), local(native)], all(child, 7).concat(all(native, 7)));
  await delay(65);
  assert.equal(f.played.length, 2);
  await assert.rejects(f.change({ delegatedEvents: ['failed', 'failed'] }));
  await assert.rejects(f.change({ agentEvents: [] }));
  await assert.rejects(f.change({ unknownEvents: ['bogus'] }));
});
test('no metadata, no complete tree, no Host API or conflicting snapshots stay silent', async (t) => {
  for (const options of [{ tree: false }, { support: false }, {}]) {
    const f = await sandbox(t, options);
    if (options.tree !== false && options.support !== false) f.tree({ complete: false });
    f.publish([local(fresh)], all(fresh));
    await delay(50);
    assert.equal(f.requests.length, 0);
    assert.equal(f.played.length, 0);
    f.tree();
    f.publish([local(fresh), local(fresh, { isSubagent: true })], all(fresh, 8));
    await delay(50);
    assert.equal(f.requests.length, 0);
    assert.equal(f.played.length, 0);
    await f.stop();
  }
});
test('unknown opt-in is independent of known children and native labels', async (t) => {
  const f = await sandbox(t, {
    tree: false,
    preferences: { main: false, unknown: true, unknownEvents: ['approval'] },
  });
  f.publish(
    [
      local(child, { parentThreadId: known }),
      local(native, { isSubagent: true }),
      local(excluded),
      local(unknown),
    ],
    [child, native, excluded, unknown].flatMap((id) => all(id)),
  );
  await until(() => f.played.length);
  await delay(40);
  assert.equal(f.played.length, 1);
  assert.equal(f.status().last.kind, 'approval');
});
test('two views disagree or tree becomes incomplete while queued', async (t) => {
  const f = await sandbox(t, { preferences: { merge: true } });
  f.onSubscribe = ([id], cb) => cb({ [id]: true });
  f.publish([local(fresh)], [alert(fresh)]);
  await until(() => f.unwatched === 1);
  f.tree({ id: 'second', children: [fresh] });
  await delay(295);
  assert.equal(f.played.length, 0);
  f.tree({ id: 'second', children: [], complete: false });
  f.publish([local(fresh)], [alert(fresh, 'failed', 3)]);
  await delay(55);
  assert.equal(f.requests.length, 1);
  assert.equal(f.played.length, 0);
});
test('same key cannot ring twice and later turn can ring without writing an ID', async (t) => {
  const f = await sandbox(t);
  f.onSubscribe = ([id], cb) => cb({ [id]: false });
  const n = alert(fresh);
  f.publish([local(fresh)], [n, { ...n, kind: 'failed' }]);
  await until(() => f.played.length);
  f.publish([local(fresh)], [{ ...n, revision: 3 }, alert(fresh, 'completed', 4)]);
  await until(() => f.played.length >= 2);
  await delay(70);
  assert.equal(f.played.length, 2);
  assert.equal(f.requests.length, 2);
  assert.equal(f.unwatched, 2);
});
test('abort, timeout, provider failure, null only and oversized input release safely', async () => {
  const ac = new AbortController();
  let count = 0,
    late;
  const activity = {
    watchUnread(ids, cb) {
      late = cb;
      cb({ [fresh]: null });
      cb(Object.create({ [fresh]: true }));
      return () => count++;
    },
  };
  assert.equal((await readEvidence(activity, [fresh], ac.signal, 20)).size, 0);
  late({ [fresh]: true });
  assert.equal(count, 1);
  assert.equal(
    (
      await readEvidence(
        activity,
        Array.from({ length: 33 }, (_, i) => '' + i),
        ac.signal,
      )
    ).size,
    0,
  );
  assert.equal(
    (
      await readEvidence(
        {
          watchUnread() {
            throw Error('offline');
          },
        },
        [fresh],
        ac.signal,
      )
    ).size,
    0,
  );
  const r = readEvidence(activity, [fresh], ac.signal);
  ac.abort();
  assert.equal((await r).size, 0);
  assert.equal(count, 2);
});
test('disable, change scope, mute event, stop, reset epoch or lose the notification during verification', async (t) => {
  for (const op of ['disable', 'scope', 'mute', 'stop', 'epoch', 'evicted', 'offline', 'missing']) {
    const f = await sandbox(t);
    f.publish([local(fresh)], [alert(fresh)]);
    await until(() => !!f.reply);
    if (op === 'disable') await f.change({ enabled: false });
    if (op === 'scope') await f.change({ main: false });
    if (op === 'mute') await f.change({ completed: 'off' });
    if (op === 'stop') await f.stop();
    if (op === 'epoch') f.epoch = 'two';
    if (op === 'evicted') f.events = [];
    if (op === 'offline') f.readError = true;
    if (op === 'missing') f.sessions = [];
    f.reply({ [fresh]: false });
    await delay(52);
    assert.equal(f.played.length, 0, op);
    assert.equal(f.unwatched, 1, op);
    await f.stop();
  }
});
test('stale native flags cannot be bypassed by missing metadata or a selected main link', async (t) => {
  const f = await sandbox(t, {
    preferences: { mode: 'strict', rootLinks: 'thread://' + fresh + '?hostId=local' },
  });
  f.publish([local(fresh, { source: { subagent: {} } })], all(fresh));
  await delay(45);
  f.publish([], all(fresh, 8));
  await delay(45);
  assert.equal(f.played.length, 0);
  assert.equal(f.requests.length, 0);
});
test('a queued completion withdrawn after verification is not replayed', async (t) => {
  const f = await sandbox(t, { preferences: { merge: true } });
  f.onSubscribe = ([id], cb) => cb({ [id]: false });
  f.publish([local(fresh)], [alert(fresh)]);
  await until(() => f.unwatched === 1);
  f.publish([local(fresh, { state: 'running' })], []);
  await delay(330);
  assert.equal(f.played.length, 0);
});
test('full 32-session window verifies once, mixes read and unread, and merges one sound', async (t) => {
  const f = await sandbox(t, { preferences: { main: true, merge: true }, withFilter: false });
  const allIds = Array.from({ length: 32 }, (_, i) => 'sample-' + i);
  f.onSubscribe = (list, cb) =>
    cb(Object.fromEntries(list.map((id, i) => [id, i % 3 === 0 ? null : i % 2 === 0])));
  f.publish(
    allIds.map((id) => local(id)),
    allIds.flatMap((id) => all(id)),
  );
  await until(() => f.played.length);
  await delay(100);
  assert.equal(f.requests.length, 1);
  assert.equal(f.requests[0].length, 32);
  assert.equal(f.unwatched, 1);
  assert.equal(f.status().recent.length, 1);
  assert.equal(f.status().recent[0].items.length, 84);
  assert.equal(f.status().last.kind, 'failed');
  assert.equal(f.played.length, 1);
});
