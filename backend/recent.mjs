import { randomUUID } from 'node:crypto';
import { prioritize } from './events.mjs';

function label(value, limit) {
  if (typeof value !== 'string') return '';
  const clean = value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ').trim();
  const chars = Array.from(clean);
  return chars.length > limit ? chars.slice(0, limit - 1).join('') + '…' : clean;
}

export function entry({ kind, threadId }, session, at) {
  return {
    kind,
    threadId,
    at,
    title: label(session?.title, 100),
    harness: label(session?.harness?.name, 36),
  };
}

function route({ remote, threadId, roomId } = {}) {
  // Only PeerNotifications supplies remote destinations, never page input.
  if (remote)
    return roomId ? '/?room=' + encodeURIComponent(roomId) : '/?session=' + encodeURIComponent(threadId);
  if (
    !threadId ||
    threadId.length > 1024 ||
    /^(web-remote:|remote:)|[\u0000-\u001f\u007f]/.test(threadId)
  )
    return;
  try {
    const value = '/?session=' + encodeURIComponent(threadId);
    if (value.length <= 2048) return value;
  } catch {
    /* Ignore malformed IDs. The chime is still valid. */
  }
}

// Keep only successful automatic playbacks. The UI receives opaque keys, never a route or ID.
export class Recent {
  batches = [];
  constructor(windows) {
    this.windows = windows;
  }
  get canOpen() {
    return this.windows?.available === true && typeof this.windows.showHost === 'function';
  }
  remember(batch, at) {
    const first = prioritize(batch);
    const items = [first, ...batch.filter((event) => event !== first)].map((event) => ({
      ...event,
      key: randomUUID(),
    }));
    this.batches.unshift({ at, items });
    this.batches.length = Math.min(this.batches.length, 5);
  }
  list(includeTitles) {
    return this.batches.map(({ at, items }) => ({
      at,
      items: items.map((item) => ({
        key: item.key,
        kind: item.kind,
        ...(item.remote ? { remote: true } : { harness: item.harness }),
        ...(includeTitles && item.title ? { title: item.title } : {}),
        canOpen: this.canOpen && !!route(item),
      })),
    }));
  }
  async open(key) {
    if (!this.canOpen || typeof key !== 'string') return false;
    const item = this.batches.flatMap((batch) => batch.items).find((item) => item.key === key);
    const target = route(item);
    if (!target) return false;
    await this.windows.showHost(target);
    return true;
  }
}
