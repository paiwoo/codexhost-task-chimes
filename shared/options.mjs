export const EVENTS = ['completed', 'failed', 'approval', 'question'];
export const SOUNDS = ['bloom', 'wood', 'glass', 'echo', 'drop', 'custom', 'off'];
export const SAMPLE_RATE = 22050;
export const MAX_SAMPLES = SAMPLE_RATE * 3;
export const DEFAULTS = Object.freeze({
  enabled: true,
  volume: 70,
  mode: 'smart',
  merge: true,
  muteFocused: false,
  quiet: false,
  from: '23:00',
  until: '08:00',
  completed: 'bloom',
  failed: 'wood',
  approval: 'glass',
  question: 'echo',
});

export function validSetting(key, value) {
  if (!Object.hasOwn(DEFAULTS, key)) return false;
  if (EVENTS.includes(key)) return SOUNDS.includes(value);
  if (key === 'volume') return Number.isInteger(value) && value >= 0 && value <= 100;
  if (key === 'mode') return ['smart', 'all', 'complete'].includes(value);
  if (key === 'from' || key === 'until')
    return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
  return typeof value === 'boolean';
}

export function preferences(raw = {}) {
  const result = { ...DEFAULTS };
  for (const key of Object.keys(DEFAULTS)) {
    if (validSetting(key, raw?.[key])) result[key] = raw[key];
  }
  if (result.from === result.until) result.quiet = false;
  return result;
}

export function quietNow(prefs, now) {
  if (!prefs.quiet || prefs.from === prefs.until) return false;
  const clock = [now.getHours(), now.getMinutes()].map((n) => String(n).padStart(2, '0')).join(':');
  return prefs.from < prefs.until
    ? clock >= prefs.from && clock < prefs.until
    : clock >= prefs.from || clock < prefs.until;
}
