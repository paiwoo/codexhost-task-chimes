import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { setTimeout as delay } from 'node:timers/promises';
import { activate } from '../web/index.mjs';
import { start } from '../backend/index.mjs';
import { fileURLToPath } from 'node:url';

test('web view passes only IDs, tracks focus and releases its subscriptions', async (t) => {
  const document = new EventTarget(),
    window = new EventTarget();
  document.hidden = false;
  document.hasFocus = () => true;
  globalThis.document = document;
  globalThis.window = window;
  let hadTree,
    hadSession,
    released = 0;
  const reports = [];
  const ctrl = new AbortController();
  t.after(() => {
    ctrl.abort();
    delete globalThis.window;
    delete globalThis.document;
  });
  const off = activate({
    signal: ctrl.signal,
    session: {
      getActive: () => ({ id: 'main', title: 'private' }),
      onChange(fn) {
        hadSession = fn;
        return () => released++;
      },
    },
    threads: {
      watchTree(fn) {
        hadTree = fn;
        return () => released++;
      },
    },
    backend: {
      invoke(method, payload) {
        assert.equal(method, 'view');
        reports.push(payload);
        return true;
      },
    },
  });
  hadTree({ parents: { sub: 'main', self: 'self' }, nodes: { sub: { title: 'private' } } });
  await delay(110);
  assert.deepEqual(reports[0].children, ['sub']);
  assert.equal(reports[0].focus, 'main');
  assert.ok(!JSON.stringify(reports).includes('private'));
  document.hidden = true;
  document.dispatchEvent(new Event('visibilitychange'));
  await delay(110);
  assert.equal(reports.at(-1).focus, '');
  document.hidden = false;
  hadSession({ id: 'remote', isRemote: true });
  await delay(110);
  assert.equal(reports.at(-1).focus, '');
  ctrl.abort();
  off();
  assert.equal(released, 2);
  assert.equal(reports.at(-1).leave, true);
});

test('desktop registration, no DOM writes, only child IDs, backend reset and disposal', async (t) => {
  const script = await readFile(new URL('../desktop/index.js', import.meta.url), 'utf8');
  let activate,
    tree,
    dispose,
    off = false,
    beat;
  const reports = [];
  runInNewContext(script, {
    define: (v) => (activate = v.activate),
    setTimeout,
    clearTimeout,
    setInterval: (fn) => (beat = fn),
    clearInterval: () => {
      beat = null;
    },
  });
  activate({
    threads: {
      watchTree(fn) {
        tree = fn;
        return () => {
          off = true;
        };
      },
    },
    track(fn) {
      dispose = fn;
    },
    backend: {
      invoke(_method, data) {
        reports.push(data);
        return !!data.children;
      },
    },
  });
  t.after(() => {
    if (!off) dispose();
  });
  tree({ parents: { a: 'b', root: null }, nodes: { a: { title: 'private' } } });
  await delay(100);
  assert.deepEqual([...reports[0].children], ['a']);
  assert.equal(reports[0].focus, '');
  assert.ok(!JSON.stringify(reports).includes('private'));
  beat();
  await delay(5);
  assert.ok(!reports.at(-1).children);
  beat();
  await delay(5);
  assert.deepEqual([...reports.at(-1).children], ['a']);
  dispose();
  assert.equal(beat, null);
  assert.ok(off);
  assert.equal(reports.at(-1).leave, true);
});

test('silencing a running preview is not a playback error, actual failures remain visible', async (t) => {
  const handlers = {},
    ctx = {
      dataDir: fileURLToPath(new URL('.', import.meta.url)),
      readSettings: async () => ({}),
      writeSettings: async (v) => v,
      handle: (k, v) => (handlers[k] = v),
    };
  let resolve;
  const player = {
    supported: true,
    play: () =>
      new Promise((r) => {
        resolve = r;
      }),
    stop: () => resolve?.(false),
  };
  const dispose = await start(ctx, player);
  t.after(dispose);
  assert.equal(handlers.status().connection, 'unavailable');
  const playing = handlers.preview({ kind: 'completed' });
  await delay(5);
  assert.equal(await handlers.preview({ kind: 'question' }), 'busy');
  await handlers.change({ enabled: false });
  assert.equal(await playing, 'paused');
  assert.equal(handlers.status().last, null);
  player.play = async () => false;
  assert.equal(await handlers.preview({ kind: 'completed' }), 'failed');
  assert.equal(handlers.status().last.ok, false);
});
