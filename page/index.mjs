import { EVENTS, SOUNDS, STYLES } from '../shared/options.mjs';
import { text } from './labels.mjs';
import { convertWav } from './wav.mjs';

const paths = {
  wave: 'M3 10v4m4-8v12m5-15v18m5-14v10m4-7v4',
  completed: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM8 12l3 3 5-6',
  failed: 'M12 8v5m0 3.5v.1M10.25 4a2 2 0 0 1 3.5 0l8 14a2 2 0 0 1-1.75 3H4a2 2 0 0 1-1.75-3Z',
  approval: 'M12 2 4 5v6c0 5 4 9 8 11 4-2 8-6 8-11V5ZM9 11l2 2 4-4',
  question:
    'M21 11a8 8 0 0 1-8 8H9l-5 3 .8-5A8 8 0 0 1 11 3h2a8 8 0 0 1 8 8ZM9.8 9a2.3 2.3 0 1 1 3.7 1.7Q12 11.5 12 12.5m0 2.5v.1',
  play: 'M8 5v14l11-7Z',
  volume: 'M11 4 5.5 9H2.8v6h2.7l5.5 5ZM15 9a4.5 4.5 0 0 1 0 6m3-9a8 8 0 0 1 0 12',
  upload: 'M12 15V3M7 8l5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4',
};
const icon = (key) =>
  `<svg aria-hidden="true" viewBox="0 0 24 24" fill="${key === 'play' ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="${key === 'wave' ? 2.7 : 1.8}" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[key]}"/></svg>`;

export function mount(root, api) {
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
    `<input class="tc-toggle" type="checkbox" role="switch" data-pref="${key}" aria-label="${t(key === 'enabled' ? 'on' : key)}">`;
  const row = (key, hint) =>
    `<label class="tc-row"><span><b>${t(key)}</b><small>${t(hint)}</small></span>${toggle(key)}</label>`;
  function message(key, error = false) {
    if (ended || !$('.tc-message')) return;
    clearTimeout(messageTimer);
    const area = $('.tc-message');
    area.textContent = t(key);
    area.classList.toggle('tc-warn', error);
    messageTimer = setTimeout(
      () => {
        area.textContent = '';
      },
      error ? 6000 : 2000,
    );
  }
  function ask(key, yes) {
    confirmation = yes;
    $('.tc-confirm span').textContent = t(key);
    $('.tc-confirm').hidden = false;
    $('[data-action="cancel"]').focus();
  }
  function closeAsk() {
    confirmation = undefined;
    const panel = $('.tc-confirm');
    if (panel) panel.hidden = true;
  }
  function build() {
    if (ended) return;
    confirmation = undefined;
    root.innerHTML = `<div class="tc" data-scheme="${api.colorScheme === 'dark' ? 'dark' : 'light'}">
      <header><span class="tc-logo">${icon('wave')}</span><h1>${t('title')}</h1><span class="tc-badge" role="status"></span>${toggle('enabled')}</header>
      <div class="tc-sub">${t('host')}</div>
      <div class="tc-alert" role="alert" hidden></div>
      <section class="tc-box tc-level"><label>${icon('volume')}<b>${t('volume')}</b>
        <input type="range" data-pref="volume" min="0" max="100" step="1" aria-label="${t('volume')}"><output></output>
      </label>
        <div class="tc-row tc-style"><b>${t('style')}</b>
          <div class="tc-options" role="group" aria-label="${t('style')}">${STYLES.map((style) => `<button type="button" data-style="${style}">${t(style)}</button>`).join('')}</div>
        </div>
      </section>
      <h2>${t('events')}</h2><section class="tc-box">
        ${EVENTS.map(
          (
            key,
          ) => `<div class="tc-row tc-event" data-event="${key}"><span class="tc-symbol">${icon(key)}</span>
        <b>${t(key)}</b>
        <button type="button" class="tc-test" data-play="${key}" title="${t('previewHint')}" aria-label="${t('test')} · ${t(key)}">${icon('play')}<span>${t('test')}</span></button>
        <input class="tc-toggle" type="checkbox" role="switch" data-alert="${key}" aria-label="${t(key)}">
        <select hidden aria-label="${t(key)}" data-pref="${key}">${SOUNDS.map((sound) => `<option value="${sound}">${t(sound)}</option>`).join('')}</select></div>`,
        ).join('')}
        <details><summary>${icon('upload')}${t('local')}<span class="tc-dot"></span></summary>
          <div class="tc-import"><small>${t('format')} ${t('transfer')}</small>
            <input type="file" accept=".wav,audio/wav" hidden>
            <div class="tc-buttons"><button type="button" data-action="pick"></button><button type="button" data-action="remove">${t('remove')}</button></div>
          </div>
        </details>
      </section>
      <h2>${t('preferences')}</h2>
      <section class="tc-box">
        <div class="tc-row tc-mode"><b>${t('mode')}</b><div class="tc-options" role="group" aria-label="${t('mode')}">${['smart', 'all', 'complete'].map((key) => `<button type="button" data-mode="${key}">${t(key)}</button>`).join('')}</div><small></small></div>
        ${row('merge', 'mergeHint')}${row('muteFocused', 'focusHint')}${row('quiet', 'quietHint')}
        <div class="tc-times" hidden><input type="time" aria-label="${t('from')}" data-pref="from"><span>${t('to')}</span><input type="time" aria-label="${t('until')}" data-pref="until"></div>
      </section>
      <footer><small class="tc-last"></small><button type="button" data-action="reset">${t('reset')}</button></footer>
      <aside class="tc-confirm" hidden><span></span><button type="button" data-action="cancel">${t('cancel')}</button><button type="button" data-action="confirm">${t('confirm')}</button></aside>
      <div class="tc-message" aria-live="polite"></div>
    </div>`;
    update();
  }
  function volume(v) {
    $('output').textContent = `${v}%`;
    control('volume').style.setProperty('--level', `${v}%`);
  }
  function update() {
    if (!state || ended || !$('.tc-level')) return;
    const { prefs: p, connection, supported, quiet, last, custom, damaged, watching } = state;
    const none = EVENTS.every((k) => p[k] === 'off' || (p.mode === 'complete' && k !== 'completed'));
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
        : last?.ok === false
          ? 'audioError'
          : none
            ? 'noEvents'
            : '';
    $('.tc-alert').hidden = !alert;
    $('.tc-alert').textContent = t(alert);
    for (const key of EVENTS) {
      const select = control(key),
        sw = $(`[data-alert="${key}"]`),
        button = $(`[data-play="${key}"]`);
      const showSource = custom || p[key] === 'custom';
      select.hidden = !showSource;
      sw.hidden = showSource;
      sw.checked = p[key] !== 'off';
      select.querySelector('[value="builtin"]').textContent = t(p.style);
      select.querySelector('[value="custom"]').disabled = !custom;
      const inactive = p.mode === 'complete' && key !== 'completed';
      select.disabled = inactive || !showSource;
      sw.disabled = inactive || showSource;
      $(`[data-event="${key}"]`).classList.toggle('tc-inactive', inactive);
      button.disabled = inactive || !supported || !p.volume || p[key] === 'off' || !!preview;
      button.classList.toggle('tc-playing', preview === key);
      button.setAttribute('aria-busy', String(preview === key));
      button.querySelector('span').textContent = t(preview === key ? 'playing' : 'test');
    }
    each('[data-pref]', (input) => {
      const key = input.dataset.pref;
      if (input.type === 'checkbox') input.checked = p[key];
      else if (input !== deferred && input.value !== String(p[key])) input.value = String(p[key]);
    });
    if (!deferred) volume(p.volume);
    each('[data-style]', (button) => {
      button.setAttribute('aria-pressed', String(button.dataset.style === p.style));
      button.disabled = !!preview;
    });
    each('[data-mode]', (button) =>
      button.setAttribute('aria-pressed', String(button.dataset.mode === p.mode)),
    );
    $('.tc-mode small').textContent = t(p.mode === 'smart' && !watching ? 'noTree' : p.mode + 'Hint');
    $('.tc-times').hidden = !p.quiet;
    $('.tc-dot').hidden = !custom;
    $('[data-action="remove"]').hidden = !custom && !damaged;
    $('[data-action="pick"]').textContent = t(custom ? 'replace' : 'pick');
    $('.tc-last').textContent = last?.ok
      ? `${t('last')} · ${t(last.manual ? 'test' : last.kind)} · ${new Date(last.at).toLocaleTimeString(locale || 'en')}`
      : t('previewHint');
  }
  function save(method, input, feedback = 'success') {
    if (ended) return;
    working++;
    ticket++;
    if (method === 'change') {
      state = { ...state, prefs: { ...state.prefs, ...input } };
      update();
    }
    message('saving');
    edits = edits.then(async () => {
      let next;
      try {
        next = await call(method, input);
      } catch {
        message('saveError', true);
      }
      working--;
      if (ended || working) return;
      if (next) {
        state = next;
        update();
        message(feedback);
      } else await refresh();
    });
  }
  async function refresh() {
    if (ended || working || preview || deferred) return;
    const id = ++ticket;
    try {
      const result = await call('status');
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
  async function click(event) {
    const btn = event.target.closest?.('button');
    if (!btn || btn.disabled) return;
    const { action, mode, play, style } = btn.dataset;
    if (style) {
      if (style !== state.prefs.style) save('change', { style });
    } else if (mode) save('change', { mode });
    else if (play && !preview) {
      preview = play;
      ticket++;
      update();
      message('playing');
      await edits;
      if (ended) return;
      try {
        const result = await call('preview', { kind: play });
        message(result === 'failed' ? 'audioError' : result, result !== 'played');
      } catch {
        message('audioError', true);
      } finally {
        preview = '';
        update();
        void refresh();
      }
    } else if (action === 'retry') void refresh();
    else if (action === 'pick') $('input[type="file"]').click();
    else if (action === 'remove') ask('confirmRemove', () => save('removeClip'));
    else if (action === 'reset') ask('confirmReset', () => save('reset'));
    else if (action === 'cancel') closeAsk();
    else if (action === 'confirm') {
      const fn = confirmation;
      closeAsk();
      fn?.();
    }
  }
  async function change(event) {
    const el = event.target,
      key = el.dataset.pref;
    if (el.dataset.alert) {
      save('change', { [el.dataset.alert]: el.checked ? 'builtin' : 'off' });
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
        if (state.custom) ask('confirmReplace', apply);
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
      [key]: el.type === 'checkbox' ? el.checked : el.type === 'range' ? Number(el.value) : el.value,
    });
  }
  function input(event) {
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
  const listeners = { click, input, change, keydown, pointercancel: cancelDrag, focusout: cancelDrag };
  for (const [type, fn] of Object.entries(listeners)) root.addEventListener(type, fn);
  const offLocale = api.onLocaleChange?.((next) => {
    locale = next;
    if (state) build();
  });
  const offScheme = api.onColorSchemeChange?.((scheme) => {
    if ($('.tc')) $('.tc').dataset.scheme = scheme;
  });
  const offSettings = api.storage?.onChange?.(() => {
    if (!working) void refresh();
  });
  root.innerHTML = `<div class="tc tc-empty" role="status">${t('starting')}</div>`;
  void refresh();
  timer = setInterval(() => {
    if (!root.ownerDocument?.hidden) void refresh();
  }, 4000);
  function dispose() {
    if (ended) return;
    ended = true;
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
