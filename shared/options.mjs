import { roots } from './roots.mjs';
export const SCOPES = ['main', 'delegated', 'agent', 'unknown'];
export const EVENTS = Object.freeze(['completed', 'approval', 'question', 'failed']);
export const STYLES = ['clear', 'soft'];
export const SOUNDS = ['builtin', 'custom', 'off'];
export const SAMPLE_RATE = 22050;
export const MAX_SAMPLES = SAMPLE_RATE * 3;
export const DEFAULTS = Object.freeze({
  enabled: true,
  volume: 70,
  style: 'clear',
  main: true,
  delegated: false,
  agent: false,
  unknown: false,
  listedOnly: false,
  mainEvents: EVENTS,
  delegatedEvents: EVENTS,
  agentEvents: EVENTS,
  unknownEvents: EVENTS,
  rootLinks: '',
  merge: true,
  muteFocused: false,
  hideTitles: false,
  customWhenOff: Object.freeze([]),
  quiet: false,
  from: '23:00',
  until: '08:00',
  completed: 'builtin',
  failed: 'builtin',
  approval: 'builtin',
  question: 'builtin',
});

export function validSetting(key, value) {
  if (!Object.hasOwn(DEFAULTS, key)) return false;
  if (key === 'customWhenOff') return false; // Derived when muting an event.
  if (EVENTS.includes(key)) return SOUNDS.includes(value);
  if (key === 'style') return STYLES.includes(value);
  if (key === 'volume') return Number.isInteger(value) && value >= 0 && value <= 100;
  if (key === 'rootLinks') {
    try {
      roots(value);
      return typeof value === 'string';
    } catch {
      return false;
    }
  }
  if (key.endsWith('Events'))
    return (
      Array.isArray(value) &&
      value.length > 0 &&
      value.length <= EVENTS.length &&
      new Set(value).size === value.length &&
      value.every((k) => EVENTS.includes(k))
    );
  if (key === 'from' || key === 'until')
    return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
  return typeof value === 'boolean';
}

export function preferences(raw = {}) {
  // Retired 0.1.0 tone names fall back to the new theme. Keep Off and Custom intact.
  const result = { ...DEFAULTS };
  for (const key of Object.keys(DEFAULTS)) {
    if (validSetting(key, raw?.[key])) result[key] = raw[key];
  }
  result.customWhenOff = EVENTS.filter(
    (kind) =>
      result[kind] === 'off' &&
      Array.isArray(raw?.customWhenOff) &&
      raw.customWhenOff.includes(kind),
  );
  if (result.from === result.until) result.quiet = false;
  return result;
}

// Decode old settings in memory. Only an explicit save writes the new format.
export function loadSettings(raw, guarded = false) {
  const p = preferences(raw);
  if (!raw || Object.hasOwn(raw, 'main') || !Object.keys(raw).length) return p;
  if (raw.mode === 'strict') return { ...p, listedOnly: true };
  if (raw.mode === 'complete') {
    for (const kind of EVENTS)
      if (kind !== 'completed') Object.assign(p, changed(p, { [kind]: 'off' }));
  }
  if (!guarded) {
    p.unknown = true;
    p.delegated = true;
    if (!['all', 'complete'].includes(raw.mode))
      p.delegatedEvents = EVENTS.filter((k) => k !== 'completed');
  }
  return p;
}
export function allows(p, scope, kind) {
  return (
    SCOPES.includes(scope) && p[scope] && p[scope + 'Events'].includes(kind) && p[kind] !== 'off'
  );
}

// Peers have no local hierarchy. Never bypass a local-only list or a fully muted event.
export function allowsRemote(p, kind) {
  return !p.listedOnly && SCOPES.some((scope) => allows(p, scope, kind));
}

export function quietNow(prefs, now) {
  if (!prefs.quiet || prefs.from === prefs.until) return false;
  const clock = [now.getHours(), now.getMinutes()].map((n) => String(n).padStart(2, '0')).join(':');
  return prefs.from < prefs.until
    ? clock >= prefs.from && clock < prefs.until
    : clock >= prefs.from || clock < prefs.until;
}

// Keep the v0.2.0 Off representation so older clients still respect muted events.
export function sourceFor(prefs, kind) {
  if (prefs[kind] !== 'off') return prefs[kind];
  return prefs.customWhenOff.includes(kind) ? 'custom' : 'builtin';
}

export function changed(prefs, patch) {
  const next = { ...prefs, ...patch };
  next.customWhenOff = EVENTS.filter(
    (kind) => next[kind] === 'off' && sourceFor(prefs, kind) === 'custom',
  );
  return next;
}
