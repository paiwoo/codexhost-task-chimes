import { EVENTS, SCOPES, allows, STYLES, changed, sourceFor } from '../shared/options.mjs';
import { recentCard } from './recent.mjs';
import { diagnosticLine, text } from './labels.mjs';
import { convertWav } from './wav.mjs';

const paths = {
  stop: 'M6 6h12v12H6Z',
  completed: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM8 12l3 3 5-6',
  failed: 'M12 8v5m0 3.5v.1M10.25 4a2 2 0 0 1 3.5 0l8 14a2 2 0 0 1-1.75 3H4a2 2 0 0 1-1.75-3Z',
  approval: 'M12 2 4 5v6c0 5 4 9 8 11 4-2 8-6 8-11V5ZM9 11l2 2 4-4',
  question:
    'M21 11a8 8 0 0 1-8 8H9l-5 3 .8-5A8 8 0 0 1 11 3h2a8 8 0 0 1 8 8ZM9.8 9a2.3 2.3 0 1 1 3.7 1.7Q12 11.5 12 12.5m0 2.5v.1',
  play: 'M7 5.7q0-1.8 1.6-.8l10 6.2q1.6.9 0 1.8l-10 6.2Q7 20.1 7 18.3Z',
};
const icon = (key) =>
  `<svg aria-hidden="true" viewBox="0 0 24 24" fill="${key === 'play' || key === 'stop' ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="${key === 'play' ? 0 : 1.8}" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[key]}"/></svg>`;

export function mount(root, api) {
  const local =
    api.hostTarget === 'desktop' ||
    ['localhost', 'tauri.localhost', '127.0.0.1', '[::1]'].includes(
      root.ownerDocument?.location?.hostname,
    );
  const client = `tc-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  let sequence = 0,
    recent,
    scheme = api.colorScheme,
    anyFailed = false,
    opening = false;
  let locale = api.locale,
    state,
    ended = false,
    working = 0,
    preview,
    ticket = 0,
    deferred;
  let messageTimer,
    timer,
    confirmation,
    edits = Promise.resolve();
  const t = (key) => text[key]?.[locale?.startsWith('zh') ? 0 : 1] ?? '';
  const call = (method, input = {}) => api.backend.invoke(method, input);
  const $ = (sel) => root.querySelector(sel);
  const each = (sel, fn) => root.querySelectorAll(sel).forEach(fn);
  const control = (key) => $(`[data-pref="${key}"]`);
  const toggle = (key) =>
    `<span class="tc-hit"><input class="tc-toggle" type="checkbox" role="switch" data-pref="${key}" aria-label="${t(key === 'enabled' ? 'on' : key)}"></span>`;
  const row = (key, hint) =>
    `<label class="tc-row"><span><b>${t(key)}</b><small>${t(hint)}</small></span>${toggle(key)}</label>`;
  const player = (key) =>
    `<button type="button" class="tc-test" data-play="${key}" aria-label="${t('test')} · ${t(key)}">${icon('play')}${icon('stop')}</button>`;
  const options = (name, keys) =>
    `<div class="tc-options" role="group" aria-label="${t(name)}">${keys.map((key) => `<button type="button" data-${name}="${key}">${t(key)}</button>`).join('')}</div>`;
  function message(key, error = false) {
    if (ended || !$('.tc-message')) return;
    const area = $('.tc-message');
    if (!error && (confirmation || (area.textContent && area.classList.contains('tc-warn'))))
      return;
    clearTimeout(messageTimer);
    area.textContent = t(key);
    area.classList.toggle('tc-warn', error);
    messageTimer = setTimeout(
      () => {
        area.textContent = '';
      },
      error ? 6000 : 2000,
    );
  }
  function ask(key, yes, origin) {
    confirmation = { yes, origin };
    $('.tc-message').hidden = true;
    $('.tc-confirm span').textContent = t(key);
    $('.tc-confirm').hidden = false;
    $('[data-action="cancel"]').focus();
  }
  function closeAsk(confirmed = false) {
    if (!confirmation) return;
    const { origin, yes } = confirmation;
    confirmation = undefined;
    $('.tc-confirm').hidden = true;
    $('.tc-message').hidden = false;
    const target =
      confirmed && origin.dataset.action === 'remove' ? $('[data-action="pick"]') : origin;
    target?.focus();
    if (confirmed) yes();
  }
  const scopeRow = (k) => `<div class="tc-scope">
   <div class="tc-row"><button type="button" data-expand="${k}" aria-expanded="false" aria-controls="${client}-${k}"><b>${t(k)}</b><small></small></button><label>${toggle(k)}</label></div>
   <div class="tc-picks" id="${client}-${k}" data-picks="${k}" hidden>
    <small>${t('choose')}</small>
    ${EVENTS.map((kind) => `<label><input type="checkbox" data-group="${k}" value="${kind}" aria-label="${t(k)} · ${t(kind)}">${t(kind)}</label>`).join('')}
   </div></div>`;
  function build() {
    if (ended) return;
    confirmation = undefined;
    deferred = undefined;
    const draft = $('.tc-roots textarea[data-dirty]')?.value;
    const opened = Array.from(
      root.querySelectorAll('[data-expand][aria-expanded=true]'),
      (e) => e.dataset.expand,
    );
    const expanded = Array.from(root.querySelectorAll('details[open]')).map((el) => el.className);
    root.innerHTML = `<div class="tc" data-scheme="${scheme === 'dark' ? 'dark' : 'light'}">
      <div class="tc-panel">
      <header><img class="tc-logo" width="38" height="38" alt=""><div class="tc-brand"><h1>${t('title')}</h1><small>${t('host')}</small></div>
        <span class="tc-badge" role="status"></span><label class="tc-master" title="${t('on')}">${toggle('enabled')}</label></header>
      <div class="tc-alert" role="alert" hidden></div>
      <section class="tc-recent" tabindex="-1" aria-label="${t('recent')}" hidden>
        <div class="tc-headline" aria-live="polite"></div>
        <details class="tc-batches"><summary></summary><div class="tc-history"></div></details>
      </section>
      <div class="tc-level"><label><b>${t('volume')}</b>
        <input type="range" data-pref="volume" min="0" max="100" step="1" aria-label="${t('volume')}"><output></output>
      </label></div>
      <div class="tc-row tc-style"><b>${t('style')}</b>${options('style', STYLES)}</div>
      <h2 class="tc-scope-title">${t('scope')}<button type="button" data-action="mainOnly">${t('mainOnly')}</button><small role="status"></small></h2>
      ${SCOPES.slice(0, 3).map(scopeRow).join('')}
      <small class="tc-identity"></small>
      <details class="tc-extra"><summary>${t('extra')}<small></small></summary>
      ${scopeRow('unknown')}<small>${t('unknownHint')}</small>
      <label class="tc-row"><b>${t('listedOnly')}</b>${toggle('listedOnly')}</label>
      <div class="tc-roots" hidden><label>${t('roots')}<textarea maxlength="8192" rows="3" placeholder="thread://…?hostId=local"></textarea></label><small></small><button type="button" data-action="roots">${t('confirmRoots')}</button></div>
      </details>
      <h2>${t('events')}</h2>
      ${EVENTS.map(
        (key) => `<div class="tc-row tc-event" data-event="${key}">
        <label class="tc-event-name" for="${client}-${key}">${icon(key)}<b>${t(key)}</b></label>
        <select hidden aria-label="${t(key)} · ${t('source')}" data-source="${key}"><option value="builtin"></option><option value="custom">${t('custom')}</option></select>
        ${player(key)}
        <label class="tc-hit"><input id="${client}-${key}" class="tc-toggle" type="checkbox" role="switch" data-alert="${key}" aria-label="${t(key)}"></label>
      </div>`,
      ).join('')}
      <details class="tc-local"><summary>${t('local')}<small></small></summary>
        <div class="tc-import"><small>${t('format')} ${t('transfer')}</small>
          <input type="file" accept=".wav,audio/wav" aria-label="${t('pick')}" hidden>
          <div class="tc-buttons">${player('custom')}<button type="button" data-action="pick"></button><button type="button" data-action="remove">${t('remove')}</button></div>
        </div>
      </details>
      <details class="tc-other"><summary>${t('other')}<small>${t('otherHint')}</small></summary>
        ${row('merge', 'mergeHint')}${row('muteFocused', 'focusHint')}${row('quiet', 'quietHint')}
        <div class="tc-times" hidden><input type="time" aria-label="${t('from')}" data-pref="from"><span>${t('to')}</span><input type="time" aria-label="${t('until')}" data-pref="until"></div>
        ${local ? row('hideTitles', 'privacyHint') : `<small>${t('remoteHint')}</small>`}
        <footer><small>${t('previewHint')}</small><button type="button" data-action="reset">${t('reset')}</button></footer>
      </details>
      ${local ? `<details class="tc-diagnostics"><summary>${t('diagnostics')}<small></small></summary>
        <small>${t('diagnosticsHint')}</small><div class="tc-trace"></div></details>` : ''}
      </div>
      <aside class="tc-confirm" role="group" hidden><span></span><button type="button" data-action="cancel">${t('cancel')}</button><button type="button" data-action="confirm">${t('confirm')}</button></aside>
      <div class="tc-message" aria-live="polite"></div>
    </div>`;
    each('details', (el) => {
      el.open = expanded.includes(el.className);
    });
    if (draft !== undefined) {
      const field = $('.tc-roots textarea');
      field.value = draft;
      field.dataset.dirty = '1';
    }
    for (const k of opened) {
      $('[data-expand="' + k + '"]').setAttribute('aria-expanded', 'true');
      $('[data-picks="' + k + '"]').hidden = false;
    }
    recent = recentCard($('.tc-recent'), t, locale || 'en', local);
    const logo = $('.tc-logo');
    Promise.resolve()
      .then(() => api.assets.url('assets/icon.png'))
      .then((url) => {
        if (!ended) logo.src = url;
      })
      .catch(() => {
        logo.hidden = true;
      });
    update();
  }
  function volume(v) {
    $('output').textContent = `${v}%`;
    control('volume').style.setProperty('--level', `${v}%`);
  }
  function update() {
    if (!state || ended || !$('.tc-level')) return;
    const { prefs: p, connection, supported, quiet, audioError, custom, damaged } = state;
    const groups = SCOPES.filter((k) => p[k]);
    const none = !groups.some(
      (k) =>
        EVENTS.some((kind) => allows(p, k, kind)) &&
        !(k === 'main' && p.listedOnly && (!p.rootLinks.trim() || !state.rootReady)),
    );
    const badge = !supported
      ? 'unsupported'
      : connection === 'unavailable'
        ? 'unavailable'
        : !p.enabled
          ? 'paused'
          : !p.volume || none
            ? 'silent'
            : quiet
              ? 'quietNow'
              : connection;
    $('.tc-badge').textContent = t(badge);
    $('.tc-badge').dataset.live = String(badge === 'listening');
    const alert =
      damaged || (!custom && EVENTS.some((k) => p[k] === 'custom'))
        ? 'missing'
        : audioError
          ? 'audioError'
          : none
            ? !groups.length
              ? 'noScope'
              : groups.length === 1 && p.main && p.listedOnly
                ? !p.rootLinks.trim()
                  ? 'emptyList'
                  : !state.rootReady
                    ? 'waitingTree'
                    : 'noEvents'
                : 'noEvents'
            : '';
    $('.tc-alert').hidden = !alert;
    $('.tc-alert').textContent = t(alert);
    recent(state.recent ?? [], !local || p.hideTitles);
    if (local) {
      const entries = state.diagnostics ?? [];
      const list = $('.tc-trace');
      const lines = entries.map((item) => diagnosticLine(item, t)).join('\n');
      if (list.textContent !== lines) list.textContent = lines;
      $('.tc-diagnostics summary small').textContent = entries.length ? '' : t('noAlerts');
    }
    for (const key of EVENTS) {
      const select = $(`[data-source="${key}"]`),
        sw = $(`[data-alert="${key}"]`);
      const source = sourceFor(p, key);
      select.hidden = !custom && source !== 'custom';
      select.querySelector('[value="builtin"]').textContent = t(p.style);
      select.querySelector('[value="custom"]').disabled = !custom;
      if (select.value !== source) select.value = source;
      sw.checked = p[key] !== 'off';
      select.disabled = !sw.checked;
      $(`[data-event="${key}"]`).classList.toggle('tc-inactive', !sw.checked);
    }
    each('[data-play]', (button) => {
      const key = button.dataset.play,
        current = preview?.kind === key;
      const inactive = key === 'custom' ? !custom : p[key] === 'off';
      button.hidden = key === 'custom' && !custom;
      button.disabled = !current && (inactive || !supported || !p.volume);
      const hint = t(current ? 'stop' : 'test') + ' · ' + t(key);
      button.classList.toggle('tc-playing', current);
      button.setAttribute('aria-label', hint);
      button.title = current ? hint : hint + ' — ' + t('previewHint');
    });
    each('[data-pref]', (input) => {
      const key = input.dataset.pref;
      if (input.type === 'checkbox') input.checked = p[key];
      else if (input !== deferred && input.value !== String(p[key])) input.value = String(p[key]);
    });
    if (!deferred) volume(p.volume);
    each('[data-style]', (button) => {
      button.setAttribute('aria-pressed', String(button.dataset.style === p.style));
    });
    const only = groups.length === 1 && p.main && !p.listedOnly;
    $('[data-action=mainOnly]').hidden = only;
    $('.tc-scope-title small').hidden = !only;
    $('.tc-scope-title small').textContent = only ? t('mainOnly') : '';
    $('.tc-extra summary small').textContent = [
      p.unknown ? t('unknownActive') : '',
      p.listedOnly ? t('listActive') : '',
    ]
      .filter(Boolean)
      .join(' · ');
    $('.tc-identity').textContent = [
      p.agent ? t('agentHint') : '',
      p.main && !state.rootReady
        ? t('waitingTree')
        : p.main && !state.canCheck && !p.listedOnly
          ? t('noCheck')
          : '',
      state.exclusions ? t('excluded') : '',
    ]
      .filter(Boolean)
      .join(' ');
    for (const k of SCOPES) {
      const selection = p[k + 'Events'];
      const button = $('[data-expand="' + k + '"]');
      const effective = selection.filter((kind) => p[kind] !== 'off');
      button.querySelector('small').textContent = !p[k]
        ? t('off')
        : !effective.length
          ? t('silent')
          : selection.length === EVENTS.length
            ? t('allEvents')
            : effective.map(t).join(' · ');
      button.title = t(k) + ' · ' + t('exceptions');
      button.setAttribute(
        'aria-label',
        t(k) + ' · ' + button.querySelector('small').textContent + ' · ' + t('exceptions'),
      );
      $('[data-picks="' + k + '"] small').textContent = t(p[k] ? 'choose' : 'enableFirst');
      each('[data-group="' + k + '"]', (input) => {
        input.disabled = !p[k] || p[input.value] === 'off';
        input.checked = !input.disabled && selection.includes(input.value);
      });
    }
    const box = $('.tc-roots'),
      field = box.querySelector('textarea');
    box.hidden = !p.listedOnly;
    if (!field.dataset.dirty) field.value = p.rootLinks || '';
    box.querySelector('small').textContent = !p.rootLinks.trim()
      ? t('emptyList')
      : state.rootReady
        ? ''
        : t('waitingTree');
    $('.tc-times').hidden = !p.quiet;
    $('.tc-local summary small').textContent = custom
      ? t('seconds').replace('{n}', state.clipSeconds.toFixed(2))
      : t('pick');
    $('[data-action="remove"]').hidden = !custom && !damaged;
    $('[data-action="pick"]').textContent = t(custom ? 'replace' : 'pick');
  }
  function save(method, input, feedback = 'success') {
    if (ended) return;
    working++;
    ticket++;
    if (method === 'change') {
      state = { ...state, prefs: changed(state.prefs, input) };
      update();
    }
    message('saving');
    edits = edits.then(async () => {
      let next;
      try {
        next = await call(method, input);
      } catch {
        anyFailed = true;
      }
      working--;
      if (ended || working) return;
      if (next) {
        const field = $('.tc-roots textarea');
        if (field && next.prefs.rootLinks === field.value.trim()) delete field.dataset.dirty;
        // Save responses omit titles. Retain the existing card until the next status snapshot.
        state = { ...next, recent: state.recent };
        update();
      }
      message(anyFailed ? 'savingError' : feedback, anyFailed);
      anyFailed = false;
      await refresh();
    });
  }
  async function refresh() {
    if (ended || working || deferred) return;
    const id = ++ticket;
    try {
      const result = await call('status', { includeTitles: local });
      if (ended || id !== ticket || deferred) return;
      state = result;
      if (!$('.tc-level')) build();
      else update();
    } catch {
      if (ended || id !== ticket) return;
      if (state && $('.tc-level')) {
        state.connection = 'retrying';
        update();
      } else
        root.innerHTML = `<div class="tc tc-empty" role="alert">${t('noConnection')} <button type="button" data-action="retry">${t('retry')}</button></div>`;
    }
  }
  async function sample(kind) {
    const current = preview;
    if (current?.kind === kind) {
      preview = undefined;
      update();
      try {
        if (current.sent) await call('stopPreview', { client, request: current.request });
        if (!preview) message('stopped');
      } catch {
        message('audioError', true);
      }
      return;
    }
    const job = { kind, request: ++sequence };
    preview = job;
    update();
    await edits;
    if (ended || preview !== job) return;
    try {
      job.sent = true;
      const result = await call('preview', { client, kind, request: job.request });
      if (preview !== job) return;
      if (result === 'paused') message('stopped');
      else message(result === 'failed' ? 'audioError' : result, result !== 'played');
    } catch {
      if (preview === job) message('audioError', true);
    } finally {
      if (preview === job) {
        preview = undefined;
        update();
        void refresh();
      }
    }
  }
  async function click(event) {
    const btn = event.target.closest?.('button');
    if (!btn || btn.disabled) return;
    const { action, expand, play, style, open } = btn.dataset;
    if (action === 'mainOnly') {
      save('change', {
        main: true,
        delegated: false,
        agent: false,
        unknown: false,
        listedOnly: false,
      });
      each('[data-expand]', (b) => b.setAttribute('aria-expanded', 'false'));
      each('[data-picks]', (e) => {
        e.hidden = true;
      });
      $('.tc-extra').open = false;
      control('main').focus({ preventScroll: true });
      return;
    }
    if (expand) {
      const picks = $('[data-picks="' + expand + '"]');
      picks.hidden = !picks.hidden;
      btn.setAttribute('aria-expanded', String(!picks.hidden));
      return;
    }
    if (action === 'roots') {
      const field = $('.tc-roots textarea');
      save('change', { rootLinks: field.value.trim() });
      return;
    }
    if (open && local && !opening) {
      opening = true;
      btn.setAttribute('aria-busy', 'true');
      try {
        if (!(await call('openRecent', { key: open }))) message('openFailed', true);
      } catch {
        message('openFailed', true);
      } finally {
        opening = false;
        btn.removeAttribute('aria-busy');
      }
    } else if (style && style !== state.prefs.style) save('change', { style });
    else if (play) void sample(play);
    else if (action === 'retry') void refresh();
    else if (action === 'pick') $('input[type="file"]').click();
    else if (action === 'remove') ask('confirmRemove', () => save('removeClip'), btn);
    else if (action === 'reset') ask('confirmReset', () => save('reset'), btn);
    else if (action === 'cancel') closeAsk();
    else if (action === 'confirm') closeAsk(true);
  }
  async function change(event) {
    const el = event.target,
      key = el.dataset.pref;
    if (el.dataset.group) {
      const k = el.dataset.group;
      const selected = EVENTS.filter((kind) =>
        kind === el.value ? el.checked : state.prefs[k + 'Events'].includes(kind),
      );
      save(
        'change',
        selected.length ? { [k + 'Events']: selected } : { [k]: false, [k + 'Events']: EVENTS },
      );
      return;
    }
    if (el.dataset.alert) {
      const kind = el.dataset.alert;
      const source = state.custom ? sourceFor(state.prefs, kind) : 'builtin';
      save('change', { [kind]: el.checked ? source : 'off' });
      return;
    }
    if (el.dataset.source) {
      save('change', { [el.dataset.source]: el.value });
      return;
    }
    if (el.type === 'file') {
      const file = el.files?.[0];
      el.value = '';
      if (!file) return;
      try {
        if (file.size > 4 * 1024 * 1024) throw new Error('size');
        const pcm = convertWav(await file.arrayBuffer());
        if (ended) return;
        const apply = () => save('importClip', { pcm }, 'imported');
        if (state.custom) ask('confirmReplace', apply, $('[data-action="pick"]'));
        else apply();
      } catch {
        message('wavError', true);
      }
      return;
    }
    if (!key) return;
    deferred = undefined;
    if (
      el.type === 'time' &&
      (!el.value || el.value === state.prefs[key === 'from' ? 'until' : 'from'])
    ) {
      update();
      message('sameTime', true);
      return;
    }
    save('change', {
      [key]:
        el.type === 'checkbox' ? el.checked : el.type === 'range' ? Number(el.value) : el.value,
    });
  }
  function input(event) {
    if (event.target.tagName === 'TEXTAREA') event.target.dataset.dirty = '1';
    if (event.target.type === 'range') {
      deferred = event.target;
      volume(Number(deferred.value));
    }
  }
  function cancelDrag(event) {
    if (deferred === event.target) {
      deferred = undefined;
      update();
    }
  }
  function keydown(event) {
    if (event.key === 'Escape' && confirmation) {
      event.stopPropagation();
      closeAsk();
    }
  }
  const listeners = {
    click,
    input,
    change,
    keydown,
    pointercancel: cancelDrag,
    focusout: cancelDrag,
  };
  for (const [type, fn] of Object.entries(listeners)) root.addEventListener(type, fn);
  const offLocale = api.onLocaleChange?.((next) => {
    locale = next;
    if (state) build();
  });
  const offScheme = api.onColorSchemeChange?.((next) => {
    scheme = next;
    if ($('.tc')) $('.tc').dataset.scheme = scheme;
  });
  const offSettings = api.storage?.onChange?.(() => {
    if (!working) void refresh();
  });
  root.innerHTML = `<div class="tc tc-empty" role="status">${t('starting')}</div>`;
  void refresh();
  timer = setInterval(() => {
    if (!root.ownerDocument?.hidden) void refresh();
  }, 2000);
  function dispose() {
    if (ended) return;
    ended = true;
    if (preview?.sent) {
      try {
        Promise.resolve(call('stopPreview', { client, request: preview.request })).catch(() => {});
      } catch {}
    }
    preview = undefined;
    clearTimeout(messageTimer);
    clearInterval(timer);
    for (const [type, fn] of Object.entries(listeners)) root.removeEventListener(type, fn);
    offLocale?.();
    offScheme?.();
    offSettings?.();
    root.replaceChildren();
  }
  api.signal?.addEventListener('abort', dispose, { once: true });
  return dispose;
}
