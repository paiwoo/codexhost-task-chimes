import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { renderWav } from '../backend/audio.mjs';
import { PeerNotifications } from '../backend/events.mjs';
import { start } from '../backend/index.mjs';
import { EVENTS } from '../shared/options.mjs';

const peer = (n, kind = 'completed', sourceHostId = 'remote-peer:one', room = false) => {
  const encode = (id) => Buffer.from(JSON.stringify([sourceHostId, id])).toString('base64url');
  return {
    sourceHostId,
    threadId: 'web-remote:' + encode('same chat'),
    ...(room ? { roomId: 'remote:' + encode('same room') } : {}),
    key: n.toString(16).padStart(32, '0'),
    epoch: 'c0085e29-108e-4461-a420-b714170a40f0',
    revision: 100 + n,
    timestamp: Date.now(),
    kind,
  };
};
const until = async (fn) => {
  for (let i = 0; i < 150; i++) {
    if (fn()) return;
    await wait(10);
  }
  assert.fail('Timed out waiting for simulated playback');
};
async function setup(t, prefs = {}, options = {}) {
  const h = {
    plays: [], routes: [], unread: [], closed: 0,
    snapshot: { epoch: 'local', revision: 0, notifications: [] },
  };
  const close = await start(
    {
      dataDir: fileURLToPath(new URL('.', import.meta.url)),
      handle: (name, fn) => (h[name] = fn),
      readSettings: async () => prefs,
      writeSettings: async () => {},
      activity: {
        read: async () => h.snapshot,
        watchUnread: (ids) => h.unread.push(ids),
      },
      windows: { available: true, showHost: async (target) => h.routes.push(target) },
      notifications: {
        subscribe(listener, request) {
          if (options.denied) throw Error('Unavailable');
          h.request = request;
          h.emit = listener;
          if (options.initial) listener(options.initial);
          return () => h.closed++;
        },
      },
    },
    {
      supported: true,
      play: async (bytes) => {
        h.plays.push(bytes);
        return true;
      },
      stop() {},
    },
    10,
  );
  h.close = close;
  t.after(() => (h.closed ? undefined : close()));
  await until(() => h.status().connection === 'listening');
  return h;
}

test('default filters accept all live Peer kinds, including during local startup, with bounded deduplication', async (t) => {
  const h = await setup(t, {}, { initial: peer(0) });
  assert.deepEqual(h.request, { includeRemote: true });
  assert.equal(h.status().prefs.unknown, false);
  for (const [i, kind] of EVENTS.entries()) {
    h.emit(peer(i, kind));
    h.emit({ ...peer(i, kind), revision: 2000, timestamp: 0 });
  }
  await until(() => h.status().recent.length);
  assert.deepEqual(h.plays, [renderWav('failed', 70)]);
  const items = h.status().recent[0].items;
  assert.deepEqual(items.map((item) => item.kind), ['failed', 'completed', 'approval', 'question']);
  assert.ok(items.every((item) => item.remote && item.canOpen && !item.title));
  assert.equal(h.status().diagnostics.length, 4);
  assert.deepEqual(h.unread, []);
  const stream = new PeerNotifications();
  for (let i = 0; i < 2050; i++) assert.ok(stream.take(peer(i)));
  assert.equal(stream.take(peer(2049)), undefined);
  assert.ok(stream.take(peer(0)));
});

test('separate peers and the local snapshot share playback while retaining their own identities and routes', async (t) => {
  const h = await setup(t);
  const one = peer(1, 'approval'), two = peer(1, 'approval', 'remote-peer:two', true);
  const local = { key: one.key, threadId: 'same chat', kind: 'approval', revision: 1 };
  h.view({ id: 'web', focus: '', children: [], tree: true, complete: true });
  h.emit(local);
  h.emit({ ...one, title: 'Ignored', turnId: 'secret' });
  h.emit(two);
  h.snapshot = {
    epoch: 'local', revision: 1, notifications: [local],
    sessions: [{ threadId: local.threadId, title: 'Local', harness: { id: 'test' } }],
  };
  await until(() => h.status().recent.length);
  const status = h.status({ includeTitles: true });
  const items = status.recent[0].items;
  assert.deepEqual(items.map((i) => i.title), [undefined, undefined, 'Local']);
  assert.deepEqual(h.unread, []);
  assert.equal(h.plays.length, 1);
  assert.doesNotMatch(JSON.stringify(status), /web-remote:|remote-peer:|remote:|Ignored|secret|same chat/);
  assert.ok(!JSON.stringify(status).includes(one.key));
  assert.equal(await h.openRecent({ key: one.key, route: 'https://example.invalid' }), false);
  for (const { key } of items) assert.ok(await h.openRecent({ key, route: '/?session=ignored' }));
  assert.deepEqual(h.routes, [
    '/?session=' + encodeURIComponent(one.threadId),
    '/?room=' + encodeURIComponent(two.roomId),
    '/?session=same%20chat',
  ]);
});

test('invalid sources and arbitrary destinations cannot produce alerts or navigation', () => {
  const stream = new PeerNotifications();
  for (const patch of [
    { sourceHostId: undefined }, { sourceHostId: 'local' }, { kind: 'bogus' }, { key: '' },
    { threadId: 'web-remote:bad&session=x' }, { threadId: 'local' },
    { roomId: 'https://example.invalid' }, { roomId: 'remote:room?x' },
  ]) assert.equal(stream.take({ ...peer(1), ...patch }), undefined);
  assert.ok(stream.take(peer(1)));
});

test('muted, focused, disabled and restricted events are consumed without replay', async (t) => {
  const h = await setup(t, { main: true, merge: false });
  const clock = (minutes) => new Date(Date.now() + minutes * 60000).toTimeString().slice(0, 5);
  h.view({ id: 'web', focus: peer(0).threadId, children: [] });
  let n = 0;
  for (const patch of [
    { enabled: false }, { volume: 0 }, { completed: 'off' }, { muteFocused: true },
    { quiet: true, from: clock(-5), until: clock(5) }, { listedOnly: true },
    { main: false }, { mainEvents: ['failed'] },
  ]) {
    await h.change(patch);
    h.emit(peer(++n));
    assert.equal(h.status().diagnostics[0].stage, 'filtered');
    await h.reset();
    await h.change({ merge: false });
    h.emit(peer(n));
  }
  assert.equal(h.plays.length, 0);
  await h.change({ volume: 30 });
  h.emit(peer(++n, 'approval'));
  assert.deepEqual(h.plays, [renderWav('approval', 30)]);
});

test('recheck during merging, unsubscribe on shutdown and ignore late callbacks', async (t) => {
  const h = await setup(t);
  h.emit(peer(1));
  await h.change({ completed: 'off' });
  await until(() => h.status().diagnostics[0].stage === 'filtered');
  h.emit(peer(2, 'approval'));
  await h.close();
  h.emit(peer(3, 'failed'));
  assert.equal(h.closed, 1);
  assert.equal(h.status().diagnostics.length, 2);
  assert.equal(h.status().diagnostics[0].reason, 'cancelled');
  assert.equal(h.plays.length, 0);
});

test('a Host denying the optional subscription still plays local events', async (t) => {
  const h = await setup(t, { merge: false }, { denied: true });
  const event = { key: 'local', threadId: 'test', kind: 'question', revision: 1 };
  h.snapshot = { epoch: 'local', revision: 1, notifications: [event] };
  await until(() => h.plays.length);
  assert.deepEqual(h.plays, [renderWav('question', 70)]);
});
