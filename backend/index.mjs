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
  allowsRemote,
  SCOPES,
  quietNow,
  validSetting,
} from '../shared/options.mjs';
import { confirmed, roots } from '../shared/roots.mjs';
import {
  Cursor,
  PeerNotifications,
  Views,
  audible,
  nativeAgent,
  eligible,
  prioritize,
} from './events.mjs';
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

const VERIFY_MS = 5000;
const MAX_EVENTS = 128;

export async function start(ctx, player, interval = 650) {
  const cursor = new Cursor(),
    peers = new PeerNotifications(),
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
  const checks = new Set();
  // Automatic alerts only. No notification keys, thread IDs, titles or audio in diagnostics.
  const diagnostics = [];
  function received(kind, receivedAt) {
    const trace = { kind, receivedAt, stage: 'received' };
    diagnostics.unshift(trace);
    if (diagnostics.length > 12) diagnostics.pop();
    return trace;
  }
  function filtered(item, reason) {
    Object.assign(item.trace, { stage: 'filtered', reason, finishedAt: Date.now() });
    return false;
  }
  let waiting = [],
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
    diagnostics: diagnostics.map((trace) => ({ ...trace })),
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
    for (const item of active.batch ?? []) filtered(item, 'cancelled');
    player.stop();
  }
  function play(kind, preview, batch) {
    const job = { preview, batch, cancelled: false };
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
        if (!preview) {
          const stage = ok ? 'playerOk' : 'playerFailed';
          const finishedAt = Date.now();
          for (const item of batch)
            Object.assign(item.trace, { stage, finishedAt, batchSize: batch.length });
        }
        if (!preview && history === recent) {
          audioError = !ok;
          if (ok) recent.remember(batch, at);
        }
      }
      pump();
    }
    return job.cancelled ? 'paused' : ok ? 'played' : 'failed';
  }
  function pump(fresh = false) {
    if (stopped || active || mergeTimer || !pending.length) return;
    // During merging or another playback the event may disappear or acquire a parent.
    // Pull the next poll forward rather than racing a second activity read.
    if (
      !fresh &&
      pending.some((n) => !n.remote) &&
      (pending.some((n) => n.deferred) || waiting.some((n) => n.checked))
    ) {
      if (timer && connection === 'listening') {
        clearTimeout(timer);
        void check();
      }
      return;
    }
    const now = new Date(),
      current = views.state(now.getTime());
    pending = pending.filter((n) => keep(n, current, now));
    if (!pending.length) return;
    const batch = pending.splice(0, prefs.merge ? pending.length : 1);
    void play(prioritize(batch).kind, null, batch);
  }
  function dispatch(before, fresh) {
    const queued = pending.length > before;
    while (pending.length > MAX_EVENTS) filtered(pending.shift(), 'capacity');
    if (pending.length && active?.preview) cancelActive();
    // Items confirmed inside the first merge window join it without starting a second one.
    if (!before && queued && prefs.merge && !mergeTimer && (!active || active.preview)) {
      mergeTimer = setTimeout(() => {
        mergeTimer = undefined;
        pump();
      }, 240);
    } else pump(fresh);
  }
  function onNotification(event) {
    if (stopped) return;
    const peer = peers.take(event);
    if (!peer) return;
    const now = new Date(),
      at = now.getTime();
    const trace = received(peer.kind, at);
    trace.remote = true;
    const item = { ...peer, at, trace };
    if (!keep(item, views.state(at), now)) return;
    const before = pending.length;
    Object.assign(trace, { stage: 'queued', queuedAt: at });
    pending.push(item);
    dispatch(before, false);
  }
  function clearQueue(localOnly = false) {
    for (const item of waiting) filtered(item, 'cancelled');
    for (const request of checks) request.abort();
    checks.clear();
    waiting = [];
    pending = pending.filter((n) => (localOnly && n.remote) || filtered(n, 'cancelled'));
    if (pending.length) return;
    clearTimeout(mergeTimer);
    mergeTimer = undefined;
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
    if (prefs.listedOnly) {
      if (!view.ready && listed.has(id.toLowerCase())) return 'waitingTree';
      return confirmed(id, listed, view.ready, view.children, s) ? 'main' : null;
    }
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
  function keep(item, view, now, snapshot) {
    if (now.getTime() - item.at >= (item.deferred ? VERIFY_MS : 15000))
      return filtered(item, 'expired');
    if (item.deferred && snapshot && !stillPresent(item, snapshot)) return filtered(item, 'withdrawn');
    if (!audible(item, prefs, view, now)) return filtered(item, 'muted');
    if (item.remote && (!allowsRemote(prefs, item.kind) || excluded.has(digest(item.threadId))))
      return filtered(item, 'restricted');
    if (item.scope) {
      const scope = scopeOf(item.threadId, view, item.checked);
      if (scope !== item.scope || !eligible(item, prefs, view, now))
        return filtered(item, scope === 'agent' || scope === 'delegated' ? scope : 'cancelled');
    }
    return true;
  }
  // A receipt belongs only to the events in this request. Never reuse it for a later turn.
  function verify(items, allowUnknown = false) {
    if (!items.length) return;
    const request = new AbortController();
    checks.add(request);
    for (const item of items) item.request = request;
    const ids = items.map((item) => item.threadId);
    // Preserve the original short wait when the user explicitly selected unknowns only.
    const budget = allowUnknown ? undefined : items[0].at + VERIFY_MS - lastRead;
    void readEvidence(ctx.activity, ids, request.signal, budget).then((found) => {
      checks.delete(request);
      if (request.signal.aborted) return;
      for (const item of items) {
        item.request = undefined;
        item.checked = found.has(item.threadId);
        item.fallback = allowUnknown && !item.checked;
        item.retryAt = Date.now() + 650;
      }
    });
  }
  async function check() {
    timer = undefined;
    try {
      // Require a fresh activity snapshot after each receipt, even at unchanged revision.
      const confirmedBeforeRead = new Set(waiting.filter((n) => n.checked));
      const snapshot = await ctx.activity.read();
      if (stopped) return;
      const now = new Date();
      if (cursor.epoch !== snapshot?.epoch || (lastRead && now.getTime() - lastRead > 30000)) {
        if (cursor.epoch !== snapshot?.epoch) {
          if (cursor.epoch) recent = new Recent(ctx.windows);
          native.clear();
        }
        clearQueue(true);
        cursor.epoch = '';
      }
      if (cursor.epoch && snapshot.revision < cursor.revision) {
        clearQueue(true);
        throw Error('Stale activity revision');
      }
      const added = cursor.read(snapshot, true);
      connection = 'listening';
      errors = 0;
      lastRead = now.getTime();
      const view = views.state(lastRead);
      observeSessions(snapshot);
      pending = pending.filter((n) => keep(n, view, now, snapshot));
      const before = pending.length;
      const batch = waiting;
      waiting = [];
      for (const { threadId, key, revision, kind } of added)
        batch.push({ threadId, key, revision, kind, at: lastRead, trace: received(kind, lastRead) });
      const candidates = [], unknownOnly = [];
      for (const item of batch) {
        if (!keep(item, view, now, snapshot)) continue;
        const id = item.threadId;
        const checked = confirmedBeforeRead.has(item);
        const scope = scopeOf(id, view, checked);
        if (!scope || (item.deferred && (scope === 'agent' || scope === 'delegated'))) {
          filtered(item, scope ?? 'excluded');
          continue;
        }
        const main = allows(prefs, 'main', item.kind);
        const unknown = allows(prefs, 'unknown', item.kind);
        const needsTree = main && (scope === 'waitingTree' || (scope === 'unknown' && !unknown));
        const needsReceipt =
          scope === 'verify' &&
          main !== unknown &&
          !item.fallback &&
          typeof ctx.activity.watchUnread === 'function';
        if (needsTree || needsReceipt) {
          if (waiting.length >= MAX_EVENTS) {
            filtered(item, 'capacity');
            continue;
          }
          item.trace.reason = needsTree ? 'waitingTree' : 'waitingReceipt';
          item.deferred = true;
          waiting.push(item);
          if (needsReceipt && !item.request && !item.checked && (item.retryAt ?? 0) <= lastRead)
            (unknown ? unknownOnly : candidates).push(item);
          continue;
        }
        if (!eligible({ ...item, scope }, prefs, view, now)) {
          filtered(item, scope === 'verify' ? 'noCheck' : scope);
          continue;
        }
        delete item.trace.reason;
        Object.assign(item.trace, { stage: 'queued', queuedAt: lastRead });
        pending.push({
          ...entry(item, sessions.get(id), item.at),
          trace: item.trace,
          scope,
          checked,
          ...(item.deferred ? { deferred: true, revision: item.revision, key: item.key } : {}),
        });
      }
      for (const request of checks) {
        if (!waiting.some((n) => n.request === request)) request.abort();
      }
      verify(candidates);
      verify(unknownOnly, true);
      dispatch(before, true);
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
  let unsubscribe;
  if (player.supported) {
    if (connection !== 'unavailable') void check();
    try {
      unsubscribe = ctx.notifications?.subscribe?.(onNotification, { includeRemote: true });
    } catch {
      // Optional on older Hosts and when subscription permission is unavailable.
    }
  }
  return async () => {
    stopped = true;
    try {
      unsubscribe?.();
    } catch {
      // Host shutdown may have disconnected the service already.
    }
    peers.seen.clear();
    clearTimeout(timer);
    clearQueue();
    replacement = undefined;
    const done = active?.done;
    if (active) cancelActive();
    else player.stop();
    await Promise.all([changes, done]);
  };
}
