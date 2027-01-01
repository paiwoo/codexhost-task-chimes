// Titles and harness names come from the Host. Keep them out of HTML and URLs.
export function recentCard(panel, t, locale, local) {
  const doc = panel.ownerDocument;
  const time = new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const day = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' });
  const headline = panel.querySelector('.tc-headline');
  const history = panel.querySelector('details');
  const summary = history.querySelector('summary');
  const list = history.querySelector('.tc-history');
  const element = (tag, cls, text) => {
    const node = doc.createElement(tag);
    node.className = cls;
    if (text) node.textContent = text;
    return node;
  };
  const format = (at) => {
    const date = new Date(at);
    return (
      (date.toDateString() === new Date().toDateString() ? '' : day.format(date) + ' · ') +
      time.format(date)
    );
  };
  const row = (item, at, main) => {
    const container = element('div', 'tc-record');
    const meta = element('div', 'tc-meta');
    if (main) meta.append(element('b', '', t('recent')));
    const info = [format(at), item.title && t(item.kind), !main && item.harness]
      .filter(Boolean)
      .join(' · ');
    meta.append(element('small', '', info));
    const line = element('div', 'tc-line');
    const title = item.title || t(item.kind);
    const name = element('strong', '', title);
    name.dir = 'auto';
    name.title = title;
    line.append(name);
    if (item.canOpen && local) {
      const open = element('button', 'tc-link', t('open'));
      open.type = 'button';
      open.dataset.open = item.key;
      open.title = t('openHint');
      open.setAttribute('aria-label', `${t('openHint')} · ${title} · ${info}`);
      line.append(open);
    }
    container.append(meta, line);
    return container;
  };
  const more = element('button', 'tc-link tc-more', t('loadMore'));
  more.type = 'button';
  more.dataset.more = '';
  let previous,
    rows = [],
    dirty,
    index = 0,
    group;
  // A five-batch burst can contain 640 alerts. Append only as the reader approaches the end.
  function appendRows() {
    const end = Math.min(index + 20, rows.length);
    const focused = panel.getRootNode().activeElement === more;
    let next;
    for (; index < end; index++) {
      const { item, at, heading } = rows[index];
      if (heading) {
        group = element('div', 'tc-group');
        group.append(element('b', 'tc-group-title', heading));
        list.insertBefore(group, more);
      }
      const record = row(item, at, false);
      next ??= record;
      group.append(record);
    }
    more.hidden = index >= rows.length;
    if (focused && next) {
      next.tabIndex = -1;
      (next.querySelector('button') ?? next).focus();
    }
  }
  more.addEventListener('click', appendRows);
  list.addEventListener(
    'scroll',
    () => {
      if (
        !more.hidden &&
        history.open &&
        !dirty &&
        list.scrollTop + list.clientHeight >= list.scrollHeight - 180
      )
        appendRows();
    },
    { passive: true },
  );
  const draw = () => {
    if (!dirty || !history.open) return;
    index = 0;
    list.replaceChildren(more);
    appendRows();
    dirty = false;
  };
  history.addEventListener('toggle', draw);
  return (batches, hidden) => {
    const top = batches[0];
    const key = JSON.stringify([
      top?.items[0]?.key,
      top?.items[0]?.canOpen,
      hidden,
      top?.items[0]?.title,
      new Date().getDate(),
    ]);
    if (key === previous) return;
    previous = key;
    const active = panel.getRootNode().activeElement;
    const focusKey = panel.contains(active) && active?.dataset.open;
    const wasMore = active === more;
    panel.hidden = !top;
    list.replaceChildren();
    headline.replaceChildren();
    if (!top) {
      rows = [];
      history.open = false;
      dirty = false;
      return;
    }
    const visible = (item) => {
      if (item.remote) return { ...item, title: undefined, harness: t('remoteTask') };
      return hidden ? { ...item, title: undefined } : item;
    };
    const first = visible(top.items[0]);
    rows = [];
    for (const [i, batch] of batches.entries()) {
      const start = i === 0 ? 1 : 0;
      for (let j = start; j < batch.items.length; j++) {
        rows.push({
          item: visible(batch.items[j]),
          at: batch.at,
          heading:
            j === start ? (i === 0 ? t('sameBatch') : format(batch.at) + ' · ' + t('earlier')) : '',
        });
      }
    }
    const extra = top.items.length - 1;
    const canExpand = extra > 0 || batches.length > 1;
    const card = row(first, top.at, true);
    const note = element('small', 'tc-source', first.harness);
    note.hidden = !first.harness;
    card.append(note);
    headline.append(card);
    history.hidden = !canExpand;
    summary.textContent = extra ? t('more').replace('{n}', extra) : t('history');
    if (!canExpand) history.open = false;
    dirty = true;
    if (focusKey && canExpand) history.open = true;
    draw();
    if (wasMore) summary.focus({ preventScroll: true });
    if (focusKey) {
      const selected = rows.findIndex((row) => row.item.key === focusKey);
      while (index <= selected && history.open && index < rows.length) appendRows();
      const focus = Array.from(panel.querySelectorAll('[data-open]')).find(
        (el) => el.dataset.open === focusKey,
      );
      (focus ?? (canExpand ? summary : panel)).focus({ preventScroll: true });
    }
  };
}
