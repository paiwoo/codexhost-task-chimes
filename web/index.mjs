// The Host already supplies task events. Views contribute only optional filters.
export function activate(api) {
  if (!api.backend?.invoke) return;
  const id = `web-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  let active,
    children = [],
    tree = false,
    complete = false,
    dirty = true,
    stopped = false,
    timer,
    seq = 0;
  const cleanup = [];
  const send = () => {
    if (stopped) return;
    const focus =
      !document.hidden &&
      document.hasFocus() &&
      !active?.isBlank &&
      !active?.isRemote &&
      typeof active?.id === 'string'
        ? active.id
        : '';
    const payload = { id, focus, tree, complete, ...(dirty ? { children } : {}) };
    const ticket = ++seq,
      current = children;
    Promise.resolve()
      .then(() => !stopped && api.backend.invoke('view', payload))
      .then(
        (ok) => {
          if (ticket === seq && current === children) dirty = !ok;
        },
        () => {
          dirty = true;
        },
      );
  };
  const queue = () => {
    if (timer || stopped) return;
    timer = setTimeout(() => {
      timer = null;
      send();
    }, 60);
  };
  try {
    cleanup.push(
      api.threads?.watchTree?.((state) => {
        const valid =
          state?.truncated === false &&
          !!state.parents &&
          typeof state.parents === 'object' &&
          !Array.isArray(state.parents) &&
          Object.keys(state.parents).length <= 5000;
        const next = Object.entries(state?.parents ?? {})
          .filter(
            ([key, parent]) =>
              key && key.length <= 128 && typeof parent === 'string' && parent && key !== parent,
          )
          .slice(0, 5000)
          .map(([key]) => key);
        const nextComplete = valid && next.length === Object.keys(state.parents).length;
        if (
          nextComplete === complete &&
          tree &&
          children.length === next.length &&
          next.every((v, i) => v === children[i])
        )
          return;
        complete = nextComplete;
        children = next;
        tree = true;
        dirty = true;
        queue();
      }),
    );
  } catch {
    /* An older Host can still play chimes. */
  }
  try {
    active = api.session?.getActive?.();
    cleanup.push(
      api.session?.onChange?.((session) => {
        active = session;
        queue();
      }),
    );
  } catch {
    /* Focus suppression is optional. */
  }
  document.addEventListener('visibilitychange', queue);
  window.addEventListener('focus', queue);
  window.addEventListener('blur', queue);
  const beat = setInterval(send, 12000);
  queue();
  const close = () => {
    if (stopped) return;
    stopped = true;
    clearInterval(beat);
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', queue);
    window.removeEventListener('focus', queue);
    window.removeEventListener('blur', queue);
    for (const fn of cleanup) if (typeof fn === 'function') fn();
    try {
      Promise.resolve(api.backend.invoke('view', { id, leave: true })).catch(() => {});
    } catch {}
  };
  api.signal?.addEventListener('abort', close, { once: true });
  return close;
}
