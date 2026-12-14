import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';
import { entry, Recent } from '../backend/recent.mjs';
import { start } from '../backend/index.mjs';
import { changed, preferences, sourceFor } from '../shared/options.mjs';

const event = (revision, kind, threadId) => ({ revision, kind, threadId, key: `fake-${revision}` });
const session = (threadId, title) => ({
  threadId,
  title,
  harness: { name: 'Codex' },
  project: 'private project',
});
const owner = { client: 'page-1', request: 1, kind: 'question' };
const settle = async (predicate) => {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return;
    await wait(10);
  }
  assert.fail('Backend did not settle');
};
async function fixture(t, merge = false) {
  const handlers = {},
    plays = [],
    routes = [];
  let state = { epoch: 'h', revision: 0, sessions: [], notifications: [] };
  let prefs = { merge },
    stop = 0;
  const close = await start(
    {
      dataDir: fileURLToPath(new URL('.', import.meta.url)),
      handle: (name, fn) => (handlers[name] = fn),
      readSettings: async () => prefs,
      writeSettings: async (v) => (prefs = v),
      activity: { read: async () => state },
      windows: { available: true, showHost: async (route) => routes.push(route) },
    },
    {
      supported: true,
      play: () => new Promise((resolve) => plays.push(resolve)),
      stop: () => {
        stop++;
        plays.at(-1)?.(false);
      },
    },
    10,
  );
  t.after(close);
  await settle(() => handlers.status().connection === 'listening');
  return {
    ...handlers,
    plays,
    routes,
    get stops() {
      return stop;
    },
    get prefs() {
      return prefs;
    },
    recent: () => handlers.status({ includeTitles: true }).recent,
    send: (notifications, sessions = [], epoch = 'h') =>
      (state = { epoch, revision: notifications.at(-1)?.revision ?? 0, notifications, sessions }),
  };
}

test('only successful automatic alerts populate the recent card, including every eligible batch member', async (t) => {
  const h = await fixture(t, true);
  h.view({ id: 'web', focus: '', tree: true, children: ['sub'] });
  h.send(
    [
      event(1, 'completed', 'sub'),
      event(2, 'completed', 'P'),
      event(3, 'failed', 'C & D'),
      event(4, 'approval', 'sub'),
    ],
    [session('C & D', 'Test\nalert'), session('sub', 'Child'), session('wrong', 'Never guess')],
  );
  await settle(() => h.plays.length === 1);
  assert.deepEqual(h.recent(), []);
  h.plays[0](true);
  await settle(() => h.recent().length === 1);
  const list = h.recent()[0].items;
  assert.deepEqual(
    list.map((i) => [i.kind, i.title]),
    [
      ['failed', 'Test alert'],
      ['completed', undefined],
      ['approval', 'Child'],
    ],
  );
  assert.ok(!JSON.stringify(h.status()).includes('Test alert'));
  assert.ok(!JSON.stringify(list).includes('C & D'));
  assert.ok(!JSON.stringify(h.prefs).includes('Child'));
  assert.equal(await h.openRecent({ key: 'C & D' }), false);
  assert.equal(await h.openRecent({ key: list[0].key }), true);
  assert.deepEqual(h.routes, ['/?session=C%20%26%20D']);
  await h.change({ hideTitles: true });
  assert.equal(h.recent()[0].items[0].title, undefined);
  const p = h.preview(owner);
  await settle(() => h.plays.length === 2);
  h.plays[1](true);
  assert.equal(await p, 'played');
  assert.equal(h.recent()[0].items[0].key, list[0].key);
  h.send([], [], 'new');
  await settle(() => !h.recent().length);
  assert.equal(await h.openRecent({ key: list[0].key }), false);
});
test('5 batches maximum, bounded labels, no unsupported or expired navigation', async () => {
  const history = new Recent();
  const add = (id) =>
    history.remember([entry(event(1, 'approval', id), session(id, '文'.repeat(300)), 1)], 1);
  add('old');
  const first = history.list(true)[0].items[0];
  assert.equal(first.canOpen, false);
  assert.equal(first.title.length, 100);
  history.windows = { available: true, showHost: () => assert.fail('unexpected route') };
  for (const id of ['A', 'B', 'C', 'D', 'web-remote:example', '\ud800']) add(id);
  assert.equal(history.list(false).length, 5);
  assert.equal(await history.open(first.key), false);
  for (const b of history.list(false).slice(0, 2))
    assert.equal(await history.open(b.items[0].key), false);
});
test('same-page preview switch and stop are isolated from other windows and automatic alerts', async (t) => {
  const h = await fixture(t);
  const p = h.preview(owner);
  await settle(() => h.plays.length === 1);
  assert.equal(await h.preview({ ...owner, client: 'other' }), 'busy');
  assert.equal(h.stopPreview({ ...owner, client: 'other' }), false);
  const next = { ...owner, kind: 'approval', request: 2 };
  const q = h.preview(next);
  assert.equal(await p, 'paused');
  await settle(() => h.plays.length === 2);
  assert.equal(h.stopPreview(owner), false);
  assert.equal(h.stopPreview(next), true);
  assert.equal(await q, 'paused');
  assert.equal(h.status().last, null);
  const r = h.preview(owner);
  await settle(() => h.plays.length === 3);
  h.send([event(1, 'failed', 'main')]);
  assert.equal(await r, 'paused');
  await settle(() => h.plays.length === 4);
  assert.equal(h.stopPreview(owner), false);
  assert.equal(await h.preview(owner), 'busy');
  assert.equal(h.stops, 3);
  h.plays[3](false);
  await settle(() => h.status().audioError);
  assert.deepEqual(h.recent(), []);
  h.send([event(2, 'completed', 'main')]);
  await settle(() => h.plays.length === 5);
  h.plays[4](true);
  await settle(() => h.recent().length === 1);
  assert.equal(h.status().audioError, false);
});
test('muted custom source survives a settings round trip, other toggles and reset are independent', () => {
  const p = preferences({ completed: 'custom', failed: 'off' });
  const off = changed(p, { completed: 'off' });
  const next = preferences(JSON.parse(JSON.stringify(changed(off, { style: 'soft' }))));
  assert.equal(next.completed, 'off');
  assert.equal(sourceFor(next, 'completed'), 'custom');
  assert.equal(sourceFor(next, 'failed'), 'builtin');
  assert.deepEqual(changed(next, { completed: 'builtin' }).customWhenOff, []);
  assert.deepEqual(preferences({ customWhenOff: ['invalid', 'completed'] }).customWhenOff, []);
});
