define({
  activate(api) {
    if (!api.backend?.invoke || !api.threads?.watchTree) return;
    const id = `desktop-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    let children,
      complete = false,
      dirty = true,
      timer,
      closed = false;
    const send = () => {
      if (closed || !children) return;
      const current = children;
      Promise.resolve()
        .then(
          () =>
            !closed &&
            api.backend.invoke('view', {
              id,
              tree: true,
              complete,
              focus: '',
              ...(dirty ? { children: current } : {}),
            }),
        )
        .then(
          (ok) => {
            if (current === children) dirty = !ok;
          },
          () => {
            dirty = true;
          },
        );
    };
    const off = api.threads.watchTree((snapshot) => {
      const valid =
        snapshot?.truncated === false &&
        !!snapshot.parents &&
        typeof snapshot.parents === 'object' &&
        !Array.isArray(snapshot.parents) &&
        Object.keys(snapshot.parents).length <= 5000;
      const next = Object.entries(snapshot?.parents ?? {})
        .filter(
          ([key, parent]) =>
            key && key.length <= 128 && typeof parent === 'string' && parent && key !== parent,
        )
        .slice(0, 5000)
        .map(([key]) => key);
      const nextComplete = valid && next.length === Object.keys(snapshot.parents).length;
      if (
        nextComplete === complete &&
        next.length === children?.length &&
        next.every((v, i) => v === children[i])
      )
        return;
      complete = nextComplete;
      children = next;
      dirty = true;
      if (!timer && !closed)
        timer = setTimeout(() => {
          timer = null;
          send();
        }, 60);
    });
    const beat = setInterval(send, 12000);
    api.track(() => {
      closed = true;
      clearInterval(beat);
      clearTimeout(timer);
      if (typeof off === 'function') off();
      try {
        Promise.resolve(api.backend.invoke('view', { id, leave: true })).catch(() => {});
      } catch {}
    });
  },
});
