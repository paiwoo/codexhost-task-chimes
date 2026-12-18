import { createHash } from 'node:crypto';
import { readFile, writeFile, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import {
  DEFAULTS,
  EVENTS,
  SAMPLE_RATE,
  changed,
  preferences,
  quietNow,
  validSetting,
} from '../shared/options.mjs';
import { roots } from '../shared/roots.mjs';
import { Cursor, Views, eligible, prioritize } from './events.mjs';
import { decodeClip, renderWav } from './audio.mjs';
import { Recent, entry } from './recent.mjs';
import { windowsPlayer } from './windows.mjs';
import { macosPlayer } from './macos.mjs';

export function hostPlayer(platform = process.platform) {
  if (platform === 'darwin') return macosPlayer();
  if (platform === 'win32') return windowsPlayer();
  return { supported: false, stop() {}, play: async () => false };
}

export const activate = (ctx) => start(ctx, hostPlayer());

export async function start(ctx, player, interval = 650) {
  const cursor = new Cursor(),
    views = new Views();
  let recent = new Recent(ctx.windows);
  const denied = new Set();
  const native = new Set();
  const digest = (id) => createHash('sha256').update(id).digest('hex');
  // Optional local evidence: no cross-plugin file access, thread names or history.
  const evidence = await readFile(join(ctx.dataDir, 'native-visibility-v1.json'), 'utf8').then(
    JSON.parse,
    (e) => {
      if (e.code !== 'ENOENT') throw e;
      return null;
    },
  );
  const excluded = new Set(evidence?.children ?? []);
  const ordinary = new Set(evidence?.ordinary ?? []);
  const authorized = new Set();
  const permits = (id) =>
    !native.has(id) &&
    !excluded.has(digest(id)) &&
    (!evidence?.requireEvidence || authorized.has(id));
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
    active,
    replacement,
    audioError = false,
    changes = Promise.resolve();
  let connection = ctx.activity?.read ? 'starting' : 'unavailable';
  let last = null,
    pending = [],
    lastRead = 0,
    errors = 0;
  const status = (input) => ({
    prefs,
    rootReady: views.state().ready,
    evidenceOnly: evidence?.requireEvidence === true,
    version,
    supported: player.supported,
    connection,
    quiet: quietNow(prefs, new Date()),
    custom: clip !== null,
    clipSeconds: clip ? clip.length / (2 * SAMPLE_RATE) : 0,
    audioError,
    recent: recent.list(!prefs.hideTitles && input?.includeTitles === true),
    damaged,
    watching: [...views.clients.values()].some((view) => Date.now() - view.at < 90000 && view.tree),
    last,
  });
  function serial(fn) {
    const operation = changes.then(fn);
    changes = operation.catch(() => {});
    return operation;
  }
  function cancelActive() {
    if (!active || active.cancelled) return;
    active.cancelled = true;
    player.stop();
  }
  function play(kind, preview, batch) {
    const job = { preview, cancelled: false };
    active = job;
    job.done = run(job, kind, batch);
    return job.done;
  }
  async function run(job, kind, batch) {
    const { preview } = job;
    const history = recent;
    const at = Date.now();
    let ok = false;
    try {
      const tone = kind === 'custom' || (prefs[kind] === 'custom' && clip) ? 'custom' : kind;
      ok = await player.play(renderWav(tone, prefs.volume, clip, prefs.style));
    } catch {
      ok = false;
    } finally {
      active = undefined;
      if (!stopped && !job.cancelled) {
        last = { kind, manual: !!preview, at, ok };
        if (!preview && history === recent) {
          audioError = !ok;
          if (ok) recent.remember(batch, at);
        }
      }
      pump();
    }
    return job.cancelled ? 'paused' : ok ? 'played' : 'failed';
  }
  function pump() {
    if (stopped || active || mergeTimer || !pending.length) return;
    const now = new Date(),
      current = views.state(now.getTime());
    if (prefs.mode === 'strict') for (const id of denied) current.children.add(id);
    pending = pending.filter(
      (n) =>
        permits(n.threadId) &&
        (!evidence?.requireEvidence || !current.children.has(n.threadId)) &&
        now.getTime() - n.at < 15000 &&
        eligible(n, prefs, current, now),
    );
    if (!pending.length) return;
    const batch = pending.splice(0, prefs.merge ? pending.length : 1);
    void play(prioritize(batch).kind, null, batch);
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
        if (cursor.epoch !== snapshot?.epoch) recent = new Recent(ctx.windows);
        clearQueue();
        cursor.epoch = '';
      }
      const added = cursor.read(snapshot, prefs.mode === 'strict');
      connection = 'listening';
      errors = 0;
      lastRead = now.getTime();
      denied.clear();
      authorized.clear();
      const explicit = prefs.mode === 'strict' ? roots(prefs.rootLinks) : new Set();
      const view = views.state(lastRead);
      const sessions = new Map();
      if (Array.isArray(snapshot.sessions)) {
        for (const session of snapshot.sessions) {
          if (typeof session?.threadId !== 'string' || !session.threadId) continue;
          const id = session.threadId;
          sessions.set(id, session);
          if (
            session.source?.subAgent ||
            session.source?.subagent ||
            session.isSubagent ||
            session.isSubAgent
          ) {
            native.add(id);
            if (native.size > 4096) native.delete(native.values().next().value);
          }
          if (
            !session.parentThreadId &&
            !session.isRemote &&
            !view.children.has(id) &&
            (ordinary.has(digest(id)) ||
              explicit.has(id.toLowerCase()) ||
              (session.harness?.id && session.harness.id !== 'codex'))
          )
            authorized.add(id);
          if (
            session?.parentThreadId ||
            session?.source?.subAgent ||
            session?.source?.subagent ||
            session?.isSubagent ||
            session?.isRemote
          )
            denied.add(session.threadId);
          if (session?.parentThreadId && session.parentThreadId !== session.threadId)
            view.children.add(session.threadId);
        }
      }
      if (pending.length) pending = pending.filter((n) => permits(n.threadId));
      if (!added.length) return;
      if (prefs.mode === 'strict') for (const id of denied) view.children.add(id);
      for (const item of added) {
        if (
          permits(item.threadId) &&
          eligible({ ...item, session: sessions.get(item.threadId) }, prefs, view, now)
        )
          pending.push(entry(item, sessions.get(item.threadId), lastRead));
      }
      pending = pending.slice(-128);
      if (pending.length && active?.preview) cancelActive();
      if (pending.length && prefs.merge && !mergeTimer && (!active || active.preview)) {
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
    if (next.mode !== prefs.mode || next.rootLinks !== prefs.rootLinks) clearQueue();
    prefs = next;
    version++;
    if (!prefs.enabled || !prefs.volume || quietNow(prefs, new Date())) {
      clearQueue();
      replacement = undefined;
      cancelActive();
    }
    return status();
  }
  ctx.handle('status', status);
  ctx.handle('openRecent', (input) => recent.open(input?.key));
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
      const next = changed(prefs, patch);
      if (next.from === next.until) throw new Error('Time range must not be empty');
      return save(next);
    }),
  );
  ctx.handle('reset', () => serial(() => save({ ...DEFAULTS })));
  const owns = (input, preview) =>
    typeof input?.client === 'string' &&
    /^[\w-]{1,80}$/.test(input.client) &&
    input.client === preview?.client;
  ctx.handle('stopPreview', (input) => {
    if (owns(input, replacement) && input.request === replacement.request) {
      replacement = undefined;
      return true;
    }
    if (!owns(input, active?.preview) || input.request !== active.preview.request) return false;
    cancelActive();
    return true;
  });
  ctx.handle('preview', async (input) => {
    const kind = input?.kind;
    if (!EVENTS.includes(kind) && kind !== 'custom') return 'invalid';
    await changes;
    if (!player.supported) return 'unsupported';
    if (active) {
      // Only this page's preview may be interrupted. Wait for the audio process to exit.
      if (pending.length || !owns(input, active.preview)) return 'busy';
      replacement = input;
      const done = active.done;
      cancelActive();
      await done;
      if (replacement !== input) return 'paused';
      replacement = undefined;
    }
    if (stopped || pending.length || active) return 'busy';
    if (kind === 'custom' && !clip) return 'missing';
    if (prefs[kind] === 'off' || !prefs.volume) return 'silent';
    return play(kind, input);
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
      const next = { ...prefs, customWhenOff: [] };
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
    replacement = undefined;
    const done = active?.done;
    if (active) cancelActive();
    else player.stop();
    await Promise.all([changes, done]);
  };
}
