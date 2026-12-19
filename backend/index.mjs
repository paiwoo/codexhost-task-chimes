import { createHash } from 'node:crypto';
import { readFile, writeFile, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import {
  DEFAULTS,
  EVENTS,
  SAMPLE_RATE,
  changed,
  loadSettings,
  allows,
  SCOPES,
  quietNow,
  validSetting,
} from '../shared/options.mjs';
import { confirmed, roots } from '../shared/roots.mjs';
import { Cursor, Views, audible, nativeAgent, eligible, prioritize } from './events.mjs';
import { decodeClip, renderWav } from './audio.mjs';
import { Recent, entry } from './recent.mjs';
import { readEvidence } from './evidence.mjs';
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
  const conflicts = new Set();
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
  const guarded = Boolean(evidence?.requireEvidence);
  let checking,
    sessions = new Map(),
    listed = new Set();
  const file = join(ctx.dataDir, 'custom.pcm');
  let clip = null,
    damaged = false;
  try {
    clip = decodeClip((await readFile(file)).toString('base64'));
    damaged = !clip;
  } catch (e) {
    damaged = e.code !== 'ENOENT';
  }
  let prefs = loadSettings(await ctx.readSettings(), guarded);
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
    evidenceOnly: guarded,
    canCheck: typeof ctx.activity?.watchUnread === 'function',
    exclusions: excluded.size > 0,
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
    pending = pending.filter(
      (n) =>
        scopeOf(n.threadId, current, n.checked) === n.scope &&
        now.getTime() - n.at < 15000 &&
        eligible(n, prefs, current, now),
    );
    if (!pending.length) return;
    const batch = pending.splice(0, prefs.merge ? pending.length : 1);
    void play(prioritize(batch).kind, null, batch);
  }
  function clearQueue() {
    checking?.abort();
    checking = undefined;
    clearTimeout(mergeTimer);
    mergeTimer = undefined;
    pending = [];
  }
  function observeSessions(snapshot) {
    conflicts.clear();
    sessions = new Map();
    listed = prefs.listedOnly ? roots(prefs.rootLinks) : new Set();
    for (const session of Array.isArray(snapshot.sessions) ? snapshot.sessions : []) {
      const id = session?.threadId;
      if (typeof id !== 'string' || !id || id.length > 1024) continue;
      if (sessions.has(id)) conflicts.add(id);
      sessions.set(id, session);
      if (nativeAgent(session)) {
        native.add(id);
        if (native.size > 4096) native.delete(native.values().next().value);
      }
    }
  }
  // Missing read state is never proof that an event belongs to a subagent.
  function scopeOf(id, view, checked = false) {
    const s = sessions.get(id);
    if (
      conflicts.has(id) ||
      excluded.has(digest(id)) ||
      s?.isRemote ||
      /^(web-remote:|remote:)/.test(id)
    )
      return null;
    const child = s?.parentThreadId || view.children.has(id);
    if (native.has(id) || nativeAgent(s)) return 'agent';
    if (child) return 'delegated';
    if (prefs.listedOnly)
      return confirmed(id, listed, view.ready, view.children, s) ? 'main' : null;
    if (s && ordinary.has(digest(id))) return 'main';
    if (!view.ready || !s?.harness?.id) return 'unknown';
    if (s.harness.id !== 'codex') return 'main';
    return checked ? 'main' : 'verify';
  }
  function stillPresent(item, snapshot) {
    return snapshot.notifications.some(
      (n) =>
        n?.threadId === item.threadId &&
        n.key === item.key &&
        n.kind === item.kind &&
        n.revision === item.revision,
    );
  }
  async function check() {
    try {
      const snapshot = await ctx.activity.read();
      if (stopped) return;
      const now = new Date();
      if (cursor.epoch !== snapshot?.epoch || (lastRead && now.getTime() - lastRead > 30000)) {
        if (cursor.epoch !== snapshot?.epoch) {
          recent = new Recent(ctx.windows);
          native.clear();
        }
        clearQueue();
        cursor.epoch = '';
      }
      if (cursor.epoch && snapshot.revision < cursor.revision) {
        clearQueue();
        throw Error('Stale activity revision');
      }
      const added = cursor.read(snapshot, true);
      connection = 'listening';
      errors = 0;
      lastRead = now.getTime();
      let view = views.state(lastRead);
      observeSessions(snapshot);
      pending = pending.filter(
        (n) =>
          scopeOf(n.threadId, view, n.checked) === n.scope &&
          (!n.checked || stillPresent(n, snapshot)),
      );
      if (!added.length) return;
      const batch = added
        .filter((n) => audible(n, prefs, view, now))
        .map((n) => ({ ...n, scope: scopeOf(n.threadId, view) }));
      const candidates = batch
        .filter(
          (n) =>
            n.scope === 'verify' &&
            allows(prefs, 'main', n.kind) !== allows(prefs, 'unknown', n.kind),
        )
        .map((n) => n.threadId);
      let verified = new Set(),
        latest = snapshot;
      if (candidates.length && typeof ctx.activity.watchUnread === 'function') {
        const request = new AbortController();
        checking = request;
        try {
          verified = await readEvidence(ctx.activity, candidates, request.signal);
          if (stopped || request.signal.aborted) return;
          // Recheck identity and the same event without consuming the next poll's revision.
          latest = await ctx.activity.read();
          if (stopped || request.signal.aborted) return;
          if (
            latest?.epoch !== snapshot.epoch ||
            !Number.isSafeInteger(latest.revision) ||
            latest.revision < snapshot.revision ||
            !Array.isArray(latest.notifications) ||
            Date.now() - lastRead >= 15000
          ) {
            clearQueue();
            return;
          }
          observeSessions(latest);
        } finally {
          if (checking === request) checking = undefined;
        }
      }
      const atPlayback = new Date();
      view = views.state(atPlayback.getTime());
      for (const item of batch) {
        const id = item.threadId,
          checked = verified.has(id);
        if (!item.scope || scopeOf(id, view) !== item.scope) continue;
        if (latest !== snapshot && !stillPresent(item, latest)) continue;
        const scope = scopeOf(id, view, checked);
        if (eligible({ ...item, scope }, prefs, view, atPlayback))
          pending.push({
            ...entry(item, sessions.get(id), lastRead),
            scope,
            checked,
            ...(checked ? { revision: item.revision, key: item.key } : {}),
          });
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
    if (
      next.listedOnly !== prefs.listedOnly ||
      next.rootLinks !== prefs.rootLinks ||
      SCOPES.some((k) => next[k] !== prefs[k] || next[k + 'Events'] !== prefs[k + 'Events'])
    )
      clearQueue();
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
