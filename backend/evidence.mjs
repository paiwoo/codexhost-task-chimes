// Codex supplies a read-state record for durable user threads, not native subagents.
// Both true and false mean a record exists. Never infer eligibility from a null or a title.
export function readEvidence(activity, ids, signal, timeout = 1300) {
  const candidates = [...new Set(ids)];
  if (
    signal.aborted ||
    !candidates.length ||
    candidates.length > 32 ||
    typeof activity?.watchUnread !== 'function'
  )
    return Promise.resolve(new Set());
  return new Promise((resolve) => {
    let off,
      done = false;
    const release = () => {
      const fn = off;
      off = undefined;
      try {
        if (typeof fn === 'function') fn();
      } catch {
        /* An old Host may already be disconnecting. */
      }
    };
    const finish = (confirmed = []) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      release();
      resolve(new Set(confirmed));
    };
    const abort = () => finish();
    const timer = setTimeout(abort, timeout);
    signal.addEventListener('abort', abort, { once: true });
    try {
      off = activity.watchUnread(candidates, (values) => {
        if (done || !values || typeof values !== 'object' || Array.isArray(values)) return;
        const verified = candidates.filter(
          (id) => Object.hasOwn(values, id) && typeof values[id] === 'boolean',
        );
        // Host publishes an all-null snapshot first, then a complete result for this batch.
        if (verified.length) finish(verified);
      });
      if (done) release(); // A test double or cached provider can answer synchronously.
    } catch {
      finish();
    }
  });
}
