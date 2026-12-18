import { EVENTS, quietNow } from '../shared/options.mjs';

// Activity is a bounded snapshot. Never replay the backlog at activation or after a Host restart.
import { confirmed, identity } from '../shared/roots.mjs';
export class Cursor {
  epoch = '';
  revision = -1;
  seen = new Set();
  grouped = new Set();
  read(snapshot, strict = false) {
    const { epoch, revision, notifications } = snapshot ?? {};
    if (
      typeof epoch !== 'string' ||
      !epoch ||
      !Number.isSafeInteger(revision) ||
      revision < 0 ||
      !Array.isArray(notifications)
    ) {
      throw new Error('Invalid activity snapshot');
    }
    const first = this.epoch !== epoch;
    if (!first && revision <= this.revision) return [];
    if (first) {
      this.seen.clear();
      this.grouped.clear();
    }
    const result = [];
    for (const n of notifications) {
      if (
        !n ||
        !EVENTS.includes(n.kind) ||
        typeof n.threadId !== 'string' ||
        !n.threadId ||
        typeof n.key !== 'string' ||
        !n.key ||
        !Number.isSafeInteger(n.revision) ||
        n.revision < 1 ||
        n.revision > revision
      )
        continue;
      if (!first && n.revision <= this.revision) continue;
      const id = JSON.stringify([n.threadId, n.kind, n.key]);
      const group = identity(n);
      if (this.seen.has(id) || (strict && this.grouped.has(group))) continue;
      this.grouped.add(group);
      if (this.grouped.size > 2048) this.grouped.delete(this.grouped.values().next().value);
      if (!first) result.push(n);
      this.seen.add(id);
      if (this.seen.size > 2048) this.seen.delete(this.seen.values().next().value);
    }
    this.epoch = epoch;
    this.revision = revision;
    return result.sort((a, b) => a.revision - b.revision);
  }
}

// Only thread IDs are kept in RAM. A disconnected view must not silence later alerts.
export class Views {
  clients = new Map();
  update(input, now = Date.now()) {
    const { id, children, focus } = input ?? {};
    if (typeof id !== 'string' || !/^[\w-]{1,80}$/.test(id)) return false;
    if (input.leave === true) return this.clients.delete(id);
    const validId = (v) => typeof v === 'string' && v.length > 0 && v.length <= 1024;
    if (
      children !== undefined &&
      (!Array.isArray(children) || children.length > 5000 || !children.every(validId))
    )
      return false;
    if (focus !== '' && !validId(focus)) return false;
    const prev = this.clients.get(id);
    if (children === undefined && !prev) return false;
    this.clients.delete(id);
    if (this.clients.size >= 16) this.clients.delete(this.clients.keys().next().value);
    this.clients.set(id, {
      children: children ? new Set(children) : prev.children,
      focus,
      tree: input.tree === true,
      complete: input.complete === true,
      at: now,
    });
    return true;
  }
  state(now = Date.now()) {
    const children = new Set(),
      focused = new Set();
    for (const [id, client] of this.clients) {
      if (now - client.at > 90000) {
        this.clients.delete(id);
        continue;
      }
      if (client.focus && now - client.at < 25000) focused.add(client.focus);
      for (const key of client.children) children.add(key);
    }
    const clients = [...this.clients.values()].filter((c) => c.tree);
    return { children, focused, ready: clients.length > 0 && clients.every((c) => c.complete) };
  }
}

export function eligible(event, prefs, views, date) {
  if (
    event.session?.source?.subAgent ||
    event.session?.source?.subagent ||
    event.session?.isSubagent ||
    event.session?.isSubAgent
  )
    return false;
  if (!prefs.enabled || !prefs.volume || quietNow(prefs, date) || prefs[event.kind] === 'off')
    return false;
  if (
    prefs.mode === 'strict' &&
    !confirmed(event.threadId, prefs.rootLinks, views.ready, views.children, event.session)
  )
    return false;
  if (event.kind !== 'completed') return prefs.mode !== 'complete';
  if (prefs.mode === 'smart' && views.children.has(event.threadId)) return false;
  return !prefs.muteFocused || !views.focused.has(event.threadId);
}

const order = ['completed', 'question', 'approval', 'failed'];
export function prioritize(list) {
  return list.reduce(
    (best, event) => (!best || order.indexOf(event.kind) > order.indexOf(best.kind) ? event : best),
    null,
  );
}
