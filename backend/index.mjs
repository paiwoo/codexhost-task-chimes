import { readFile, writeFile, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { DEFAULTS, EVENTS, preferences, quietNow, validSetting } from '../shared/options.mjs';
import { Cursor, Views, eligible, prioritize } from './events.mjs';
import { decodeClip, renderWav } from './audio.mjs';
import { windowsPlayer } from './windows.mjs';

export const activate = (ctx) => start(ctx, windowsPlayer());

export async function start(ctx, player, interval = 650) {
  const cursor = new Cursor(),
    views = new Views();
  const file = join(ctx.dataDir, 'custom.pcm');
  let clip = null,
    damaged = false;
  try {
    clip = decodeClip((await readFile(file)).toString('base64'));
    damaged = !clip;
  } catch (e) {
    damaged = e.code !== 'ENOENT';
  }
  let prefs = preferences(await ctx.readSettings());
  let version = 0,
    timer,
    mergeTimer,
    stopped = false,
    busy = false,
    cancelled = false,
    changes = Promise.resolve();
  let connection = ctx.activity?.read ? 'starting' : 'unavailable';
  let last = null,
    pending = [],
    lastRead = 0,
    errors = 0;
  const status = () => ({
    prefs,
    version,
    supported: player.supported,
    connection,
    quiet: quietNow(prefs, new Date()),
    custom: clip !== null,
    damaged,
    watching: [...views.clients.values()].some((view) => Date.now() - view.at < 90000 && view.tree),
    last,
  });
  function serial(fn) {
    const operation = changes.then(fn);
    changes = operation.catch(() => {});
    return operation;
  }
  async function play(kind, manual) {
    if (stopped || busy || !player.supported || !prefs.volume || prefs[kind] === 'off') return false;
    busy = true;
    cancelled = false;
    let ok = false;
    try {
      const tone = prefs[kind] === 'custom' && !clip ? DEFAULTS[kind] : prefs[kind];
      ok = await player.play(renderWav(tone, prefs.volume, clip));
    } catch {
      ok = false;
    } finally {
      busy = false;
      if (!stopped) {
        if (!cancelled) last = { kind, manual, at: Date.now(), ok };
        pump();
      }
    }
    return cancelled ? null : ok;
  }
  function pump() {
    if (stopped || busy || mergeTimer || !pending.length) return;
    const now = new Date(),
      current = views.state(now.getTime());
    pending = pending.filter((n) => now.getTime() - n.at < 15000 && eligible(n, prefs, current, now));
    if (!pending.length) return;
    const next = prefs.merge ? prioritize(pending.splice(0)) : pending.shift();
    void play(next.kind, false);
  }
  function clearQueue() {
    clearTimeout(mergeTimer);
    mergeTimer = undefined;
    pending = [];
  }
  async function check() {
    try {
      const snapshot = await ctx.activity.read();
      if (stopped) return;
      const now = new Date();
      if (cursor.epoch !== snapshot?.epoch || (lastRead && now.getTime() - lastRead > 30000)) {
        clearQueue();
        cursor.epoch = '';
      }
      const added = cursor.read(snapshot);
      connection = 'listening';
      errors = 0;
      lastRead = now.getTime();
      if (!added.length) return;
      const view = views.state(lastRead);
      for (const item of added) {
        if (eligible(item, prefs, view, now))
          pending.push({ kind: item.kind, threadId: item.threadId, at: lastRead });
      }
      pending = pending.slice(-128);
      if (pending.length && prefs.merge && !mergeTimer && !busy) {
        mergeTimer = setTimeout(() => {
          mergeTimer = undefined;
          pump();
        }, 240);
      } else pump();
    } catch {
      connection = 'retrying';
      errors++;
    } finally {
      if (!stopped)
        timer = setTimeout(
          check,
          errors ? Math.min(10000, interval * 2 ** Math.min(errors, 5)) : interval,
        );
    }
  }
  async function save(next) {
    await ctx.writeSettings(next);
    prefs = next;
    version++;
    if (!prefs.enabled || !prefs.volume || quietNow(prefs, new Date())) {
      clearQueue();
      cancelled = busy;
      player.stop();
    }
    return status();
  }
  ctx.handle('status', status);
  ctx.handle('view', (input) => views.update(input));
  ctx.handle('change', (patch) =>
    serial(async () => {
      if (
        !patch ||
        typeof patch !== 'object' ||
        Array.isArray(patch) ||
        Object.entries(patch).some(
          ([key, value]) => !validSetting(key, value) || (value === 'custom' && !clip),
        )
      )
        throw new Error('Invalid preference');
      const next = { ...prefs, ...patch };
      if (next.from === next.until) throw new Error('Time range must not be empty');
      return save(next);
    }),
  );
  ctx.handle('reset', () => serial(() => save({ ...DEFAULTS })));
  ctx.handle('preview', async (input) => {
    const kind = input?.kind;
    if (!EVENTS.includes(kind)) return 'invalid';
    await changes;
    if (busy || pending.length) return 'busy';
    if (!player.supported) return 'unsupported';
    if (prefs[kind] === 'off' || !prefs.volume) return 'silent';
    const result = await play(kind, true);
    return result === null ? 'paused' : result ? 'played' : 'failed';
  });
  ctx.handle('importClip', (input) =>
    serial(async () => {
      const audio = decodeClip(input?.pcm);
      if (!audio) throw new Error('Invalid PCM');
      const temp = file + '.tmp';
      await writeFile(temp, audio);
      await rename(temp, file);
      clip = audio;
      damaged = false;
      version++;
      return status();
    }),
  );
  ctx.handle('removeClip', () =>
    serial(async () => {
      const next = { ...prefs };
      for (const kind of EVENTS) if (next[kind] === 'custom') next[kind] = DEFAULTS[kind];
      await save(next);
      try {
        await unlink(file);
      } catch (e) {
        if (e.code !== 'ENOENT') throw e;
      }
      clip = null;
      damaged = false;
      version++;
      return status();
    }),
  );
  if (connection !== 'unavailable' && player.supported) void check();
  return async () => {
    stopped = true;
    clearTimeout(timer);
    clearQueue();
    player.stop();
    await changes;
  };
}
