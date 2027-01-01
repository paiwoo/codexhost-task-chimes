// Optional DOM checks. Run with jsdom available to Node, no browser or audio device needed.
import { createRequire } from 'node:module';
import { mkdtemp, rmdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mount } from '../page/index.mjs';
import { start } from '../backend/index.mjs';
import { renderWav } from '../backend/audio.mjs';
const { JSDOM } = createRequire(import.meta.url)('jsdom');

const until = async (fn) => {
  for (let i = 0; i < 100; i++) {
    if (fn()) return;
    await delay(10);
  }
  assert.fail('UI did not settle');
};
async function setup(t, remote = false, initial = { merge: false }) {
  const dom = new JSDOM('<main></main>', {
    url: remote ? 'https://demo.invalid/' : 'http://127.0.0.1/',
    pretendToBeVisual: true,
  });
  const root = dom.window.document.querySelector('main');
  const dataDir = await mkdtemp(join(tmpdir(), 'chimes-page-'));
  let prefs = initial,
    view,
    theme,
    language,
    refresh,
    emit,
    fail = false,
    snapshot = { epoch: 'test', revision: 0, notifications: [] };
  const handlers = {},
    routes = [],
    calls = [],
    plays = [];
  const stop = await start(
    {
      dataDir,
      readSettings: async () => prefs,
      writeSettings: async (next) => {
        if (fail) throw Error('test error');
        prefs = next;
      },
      handle: (method, fn) => (handlers[method] = fn),
      windows: { available: true, showHost: async (route) => routes.push(route) },
      notifications: {
        subscribe(fn) {
          emit = fn;
          return () => { emit = undefined; };
        },
      },
      activity: { read: async () => snapshot },
    },
    {
      supported: true,
      play: () => new Promise((resolve) => plays.push(resolve)),
      stop: () => plays.at(-1)?.(false),
    },
    10,
  );
  const api = {
    locale: 'zh-CN',
    hostTarget: 'web',
    colorScheme: 'light',
    assets: { url: async (path) => 'data:image/png;base64,fixture' },
    backend: {
      invoke: async (method, input) => {
        calls.push([method, input]);
        return handlers[method](input);
      },
    },
    storage: {
      onChange: (cb) => {
        refresh = cb;
      },
    },
    onColorSchemeChange: (fn) => {
      theme = fn;
    },
    onLocaleChange: (fn) => {
      language = fn;
    },
  };
  view = mount(root, api);
  const $ = (selector) => root.querySelector(selector);
  const click = (selector) => {
    assert.ok($(selector), selector);
    $(selector).click();
  };
  const change = (selector, value, kind = 'change') => {
    const el = $(selector);
    if (value !== undefined) el.value = value;
    el.dispatchEvent(new dom.window.Event(kind, { bubbles: true }));
  };
  t.after(async () => {
    view();
    assert.equal(root.childNodes.length, 0);
    await stop();
    dom.window.close();
    await unlink(join(dataDir, 'custom.pcm')).catch((e) => {
      if (e.code !== 'ENOENT') throw e;
    });
    await rmdir(dataDir);
  });
  await until(() => $('.tc-panel'));
  return {
    root,
    $,
    click,
    change,
    plays,
    routes,
    calls,
    handlers,
    theme,
    language,
    refresh,
    emit,
    dom,
    get prefs() {
      return prefs;
    },
    set fail(v) {
      fail = v;
    },
    async notify() {
      await handlers.change({ merge: true });
      snapshot = {
        epoch: 'test',
        revision: 3,
        sessions: [
          { threadId: 'A', title: '<b>例子</b>', harness: { name: 'Codex' } },
          { threadId: 'B', title: '第二条' },
        ],
        notifications: ['A', 'B', 'C'].map((threadId, i) => ({
          kind: 'completed',
          threadId,
          revision: i + 1,
          key: 'q' + i,
        })),
      };
      await until(() => plays.length === 1);
      plays[0](true);
      await until(() => handlers.status().recent.length);
      refresh();
      await until(() => !$('.tc-recent').hidden);
    },
  };
}
test('desktop shell displays safe titles, resolves only the right alert and keeps preview controls responsive', async (t) => {
  const h = await setup(t);
  const { $, click } = h;
  assert.ok($('.tc-recent').hidden);
  assert.match($('.tc-logo').src, /^data:image/);
  await h.notify();
  assert.equal($('.tc-recent strong').textContent, '<b>例子</b>');
  assert.equal($('.tc-recent strong b'), null);
  assert.equal($('.tc-recent summary').textContent, '同批还有 2 条提醒');
  click('.tc-batches summary');
  await until(() => $('.tc-history strong'));
  assert.equal($('.tc-history strong').textContent, '第二条');
  assert.equal(h.root.querySelectorAll('.tc-history strong')[1].textContent, '任务完成');
  click('.tc-history [data-open]');
  await until(() => h.routes.length);
  assert.deepEqual(h.routes, ['/?session=B']);
  click('.tc-batches summary');
  assert.equal($('.tc-batches').open, false);
  click('[data-play="completed"]');
  await until(() => h.plays.length === 2);
  assert.match($('[data-play="completed"]').getAttribute('aria-label'), /停止/);
  click('[data-play="failed"]');
  await until(() => h.plays.length === 3);
  click('[data-play="failed"]');
  await until(() => !$('.tc-playing'));
  assert.equal($('.tc-recent strong').textContent, '<b>例子</b>');
  click('.tc-other summary');
  click('[data-pref="hideTitles"]');
  await until(() => h.prefs.hideTitles);
  assert.ok(!$('.tc-recent').innerHTML.includes('例子'));
  assert.ok(!$('.tc-recent').innerHTML.includes('第二条'));
  h.theme('dark');
  h.language('en-US');
  assert.equal($('.tc').dataset.scheme, 'dark');
  assert.equal($('h1').textContent, 'Task Chimes');
  assert.equal($('.tc-other').open, true);
  assert.equal($('.tc-recent strong').textContent, 'Completed');
});
test('Peer alerts show only the localized source and event, even with titles hidden', async (t) => {
  const h = await setup(t, false, { main: true, merge: false, hideTitles: true });
  const sourceHostId = 'remote-peer:example';
  const target = Buffer.from(JSON.stringify([sourceHostId, 'sample'])).toString('base64url');
  const threadId = 'web-remote:' + target;
  h.emit({ sourceHostId, threadId, key: 'a'.repeat(32), kind: 'question' });
  await until(() => h.plays.length === 1);
  h.plays[0](true);
  await until(() => h.handlers.status().recent.length);
  h.refresh();
  await until(() => !h.$('.tc-recent').hidden);
  assert.equal(h.$('.tc-recent strong').textContent, '等待回答');
  assert.equal(h.$('.tc-source').textContent, '远程任务');
  assert.ok(!h.root.innerHTML.includes(target));
  assert.ok(!h.root.innerHTML.includes(sourceHostId));
  h.language('en-US');
  assert.equal(h.$('.tc-recent strong').textContent, 'Question asked');
  assert.equal(h.$('.tc-source').textContent, 'Remote task');
  h.click('.tc-recent [data-open]');
  await until(() => h.routes.length);
  assert.deepEqual(h.routes, ['/?session=' + encodeURIComponent(threadId)]);
});
test('remote page never asks for titles or offers host navigation', async (t) => {
  const h = await setup(t, true);
  await h.notify();
  assert.ok(
    h.calls.filter(([k]) => k === 'status').every(([, input]) => input.includeTitles === false),
  );
  assert.equal(h.$('.tc-recent strong').textContent, '任务完成');
  assert.equal(h.$('[data-open]'), null);
  assert.equal(h.$('[data-pref="hideTitles"]'), null);
});
test('WAV import, source switch, toggle via event name, cancel and confirm restore focus', async (t) => {
  const h = await setup(t);
  const { $, click, change } = h;
  click('.tc-local summary');
  const file = $('input[type="file"]');
  assert.ok(file.getAttribute('aria-label'));
  const wav = renderWav('approval', 30);
  Object.defineProperty(file, 'files', {
    value: [
      {
        size: wav.length,
        arrayBuffer: async () => wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.length),
      },
    ],
  });
  change('input[type="file"]');
  await until(() => !$('[data-source="question"]').hidden);
  assert.match($('.tc-local summary small').textContent, /秒/);
  assert.equal(h.root.querySelectorAll('.tc-event [data-alert]:not([hidden])').length, 4);
  change('[data-source="question"]', 'custom');
  await until(() => h.prefs.question === 'custom');
  click('[data-event="question"] .tc-event-name');
  await until(() => h.prefs.question === 'off');
  click('[data-alert="question"]');
  await until(() => h.prefs.question === 'custom');
  click('[data-style="soft"]');
  await until(() => h.prefs.style === 'soft');
  assert.equal(h.plays.length, 0);
  click('[data-action="remove"]');
  assert.equal(h.dom.window.document.activeElement.dataset.action, 'cancel');
  h.$('[data-action="cancel"]').dispatchEvent(
    new h.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
  );
  assert.equal(h.dom.window.document.activeElement.dataset.action, 'remove');
  click('[data-action="remove"]');
  click('[data-action="confirm"]');
  await until(() => $('[data-source="question"]').hidden);
  assert.equal(h.dom.window.document.activeElement.dataset.action, 'pick');
  assert.equal(h.prefs.question, 'builtin');
});
test('volume drag, mute badge, quiet times and failure recovery', async (t) => {
  const h = await setup(t);
  const { $, click, change } = h;
  change('[data-pref="volume"]', '0', 'input');
  assert.equal($('output').textContent, '0%');
  change('[data-pref="volume"]', '0');
  await until(() => h.prefs.volume === 0);
  assert.equal($('.tc-badge').textContent, '已静音');
  click('.tc-other summary');
  click('[data-pref="quiet"]');
  await until(() => h.prefs.quiet);
  change('[data-pref="from"]', '08:00');
  assert.equal($('[data-pref="from"]').value, '23:00');
  click('[data-alert="question"]');
  await until(() => h.prefs.question === 'off');
  assert.equal($('[data-alert="question"]').disabled, false);
  h.fail = true;
  click('[data-style="soft"]');
  await until(() => $('.tc-message').textContent.includes('未能保存'));
  await until(() => $('[data-style="clear"]').getAttribute('aria-pressed') === 'true');
});

test('large histories render on demand, keep all items reachable and drop old titles', async (t) => {
  const { recentCard } = await import('../page/recent.mjs');
  const { text } = await import('../page/labels.mjs');
  const dom = new JSDOM(
    '<section><div class="tc-headline"></div><details><summary></summary><div class="tc-history"></div></details></section>',
  );
  t.after(() => dom.window.close());
  const doc = dom.window.document;
  const pane = doc.querySelector('section');
  const update = recentCard(pane, (key) => text[key][0], 'zh-CN', true);
  const data = Array.from({ length: 5 }, (_, i) => ({
    at: Date.now() - i * 5000,
    items: Array.from({ length: 128 }, (_, j) => ({
      key: `${i}-${j}`,
      title: '长标题'.repeat(32),
      kind: 'completed',
      harness: 'Codex',
      canOpen: true,
    })),
  }));
  update(data, false);
  const size = () => doc.querySelectorAll('.tc-record').length;
  assert.equal(size(), 1);
  doc.querySelector('summary').click();
  await until(() => size() === 21);
  const more = doc.querySelector('[data-more]');
  more.focus();
  more.click();
  assert.equal(size(), 41);
  assert.equal(doc.activeElement.dataset.open, '0-21');
  for (let i = 0; i < 36 && !more.hidden; i++) more.click();
  assert.equal(size(), 640);
  assert.equal(doc.querySelectorAll('.tc-group').length, 5);
  update(data, true);
  assert.ok(!pane.innerHTML.includes('长标题'));
  update([], false);
  assert.ok(pane.hidden);
  assert.equal(size(), 0);
});

test('strict control confirms a local root and exposes missing tree risk', async (t) => {
  const h = await setup(t);
  h.click('.tc-extra summary');
  h.click('[data-pref=listedOnly]');
  await until(() => h.prefs.listedOnly);
  assert.equal(h.$('.tc-roots').hidden, false);
  const url = 'thread://00000000-0000-4000-8000-000000000001?hostId=local';
  h.change('.tc-roots textarea', url, 'input');
  h.click('[data-action=roots]');
  await until(() => h.prefs.rootLinks === url);
  assert.ok(h.$('.tc-roots small').textContent);
  h.click('[data-pref=listedOnly]');
  await until(() => !h.prefs.listedOnly);
  assert.equal(h.plays.length, 0);
});
test('main-only out of box, per-group exceptions and global mute are visible without modes', async (t) => {
  const h = await setup(t, false, {});
  const { $, click } = h;
  assert.match($('.tc-scope-title').textContent, /只提醒主会话/);
  assert.equal($('[data-mode]'), null);
  assert.equal($('[data-pref=main]').checked, true);
  assert.equal($('[data-pref=agent]').checked, false);
  assert.equal($('[data-pref=delegated]').checked, false);
  click('[data-pref=delegated]');
  click('[data-expand=delegated]');
  for (const k of ['completed', 'approval', 'question'])
    click('[data-group=delegated][value=' + k + ']');
  await until(() => h.prefs.delegatedEvents?.length === 1);
  assert.deepEqual(h.prefs.delegatedEvents, ['failed']);
  assert.match($('[data-expand=delegated]').textContent, /运行失败/);
  click('[data-pref=delegated]');
  await until(() => !h.prefs.delegated);
  click('[data-pref=delegated]');
  await until(() => h.prefs.delegated);
  assert.deepEqual(h.prefs.delegatedEvents, ['failed']);
  click('[data-alert=failed]');
  await until(() => h.prefs.failed === 'off');
  assert.ok($('[data-group=delegated][value=failed]').disabled);
  click('[data-expand=delegated]');
  assert.ok($('[data-picks=delegated]').hidden);
  h.language('en-US');
  assert.ok($('[data-expand=agent]').textContent.includes('Native subagents'));
  assert.equal(h.plays.length, 0);
});
test('one click turns off unknown, agent and delegated alerts while retaining personal choices', async (t) => {
  const h = await setup(t, false, { mode: 'smart', style: 'soft', volume: 47, merge: false });
  const { $, click } = h;
  assert.ok($('[data-pref=unknown]').checked);
  click('[data-action=mainOnly]');
  await until(() => h.prefs.main === true);
  assert.equal(h.prefs.unknown, false);
  assert.equal(h.prefs.agent, false);
  assert.equal(h.prefs.delegated, false);
  assert.equal(h.prefs.style, 'soft');
  assert.equal(h.prefs.volume, 47);
  assert.equal(h.prefs.merge, false);
  click('.tc-extra summary');
  click('[data-pref=listedOnly]');
  await until(() => h.prefs.listedOnly);
  h.change('.tc-roots textarea', 'pending', 'input');
  h.language('en');
  assert.equal($('.tc-roots textarea').value, 'pending');
});
