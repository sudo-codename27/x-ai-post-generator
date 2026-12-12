// X Agent dashboard (runs in your browser)
(() => {
  'use strict';
  const MAX = 280; // X's limit for one tweet
  const MAX_SAMPLES = 30; // per list, same limit as the server
  const MAX_TAGS = 50; // per list, same limit as the server
  const LANES = ['normal', 'spicy'];
  const body = document.body;
  let state = { paused: false };

  // ---------- helpers ----------
  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => [...root.querySelectorAll(s)];
  const on = (target, event, fn) => (typeof target === 'string' ? $(target) : target).addEventListener(event, fn);
  const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const commas = (s) => s.split(',').map((x) => x.trim()).filter(Boolean);
  const fmt = (iso) => (iso ? new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '');
  const openInX = (text) => window.open('https://x.com/intent/tweet?text=' + encodeURIComponent(text), '_blank', 'noopener');

  // el('div', { cls, text, on: { event: fn }, ...attributes }, [children])
  function el(tag, { cls, text, on: events = {}, ...attrs } = {}, children = []) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    Object.entries(events).forEach(([name, fn]) => e.addEventListener(name, fn));
    Object.entries(attrs).forEach(([name, value]) => e.setAttribute(name, value));
    e.append(...children.filter(Boolean));
    return e;
  }
  const button = (text, cls, click, more = {}) =>
    el('button', { type: 'button', cls, text, ...more, on: { click, ...more.on } });

  let toastTimer;
  function toast(msg, bad) {
    const t = $('#toast');
    t.textContent = msg;
    t.style.borderColor = bad ? 'var(--bad)' : 'var(--line)';
    t.style.display = 'block';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.style.display = 'none'; }, 3500);
  }
  const toastError = (e) => toast(e.message, true);

  async function api(path, method = 'GET', data) {
    const opts = { method, credentials: 'same-origin' };
    if (data !== undefined) Object.assign(opts, { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    const r = await fetch(path, opts);
    const result = await r.json().catch(() => ({}));
    if (r.status === 401) location.reload();
    if (!r.ok) throw new Error(result.error || r.statusText);
    return result;
  }
  // Runs fn with the button switched off, and shows its error if it fails.
  async function busy(btn, fn) {
    const old = btn.textContent;
    btn.disabled = true; btn.textContent = '…';
    try { await fn(); } catch (e) { toastError(e); }
    btn.disabled = false; btn.textContent = old;
  }

  // ---------- cover + wallpaper ----------
  const images = { cover: '', wallpaper: '' };
  function showImage(type, url, target, preview) {
    images[type] = url || '';
    $(target).style.backgroundImage = url ? `url(${url})` : '';
    $(preview).src = images[type];
    $(preview).style.borderStyle = url ? 'solid' : 'dashed';
  }
  function setCover(url) {
    showImage('cover', url, '#coverBg', '#coverPreview');
    $('header').classList.toggle('has-cover', !!url);
    body.style.setProperty('--cr', url ? 250 / 800 : 0);
  }
  function setWallpaper(url) {
    showImage('wallpaper', url, '#wall', '#wallPreview');
    body.classList.toggle('has-wallpaper', !!url);
    if (!url) return body.style.removeProperty('--wr');
    // On a computer the column takes the picture's shape (kept within phone-like limits)
    const img = new Image();
    img.onload = () => body.style.setProperty('--wr', clamp(img.width / img.height, 0.5, 0.75));
    img.src = url;
  }
  function setImages(persona) { setCover(persona.cover); setWallpaper(persona.wallpaper); }
  // The wallpaper starts where the header ends
  new ResizeObserver(() => body.style.setProperty('--head', $('header').offsetHeight + 'px')).observe($('header'));

  // ---------- crop window ----------
  let crop = null; // { opts, img, scale, boxW, boxH, x, y }
  let drag = null; // last pointer position while dragging

  function moveCrop(dx, dy) {
    const { img, scale, boxW, boxH } = crop;
    crop.x = clamp(crop.x + dx, boxW - img.width * scale, 0);
    crop.y = clamp(crop.y + dy, boxH - img.height * scale, 0);
    $('#cropImg').style.transform = `translate(${crop.x}px,${crop.y}px)`;
  }
  const closeCrop = () => $('#cropModal').classList.remove('open');

  // opts: { type, title, hint, outW, outH, minW, shrink, done(url) }
  function openCrop(file, opts) {
    if (file.size > 10 * 1024 * 1024) return toast('File too large — max 10 MB');
    const ratio = opts.outH / opts.outW, minH = Math.round(opts.minW * ratio);
    const img = new Image();
    img.onerror = () => toast("This file can't be opened as an image", true);
    img.onload = () => {
      const warn = $('#cropWarn'), box = $('#cropBox');
      warn.hidden = img.width >= opts.minW && img.height >= minH;
      warn.textContent = `Image is smaller than ${opts.minW}×${minH} px — it may appear blurry.`;
      $('#cropTitle').textContent = opts.title;
      $('#cropHint').textContent = 'Drag to reposition · ' + opts.hint;
      // Same shape as the saved image; narrowed so tall crops fit on screen
      box.style.aspectRatio = opts.outW + '/' + opts.outH;
      box.style.width = `min(100%, ${60 / ratio}vh)`;
      $('#cropModal').classList.add('open');
      requestAnimationFrame(() => {
        const boxW = box.clientWidth, boxH = boxW * ratio; // exact ratio, so the saved image is never stretched
        const scale = Math.max(boxW / img.width, boxH / img.height);
        const w = img.width * scale, h = img.height * scale;
        crop = { opts, img, scale, boxW, boxH, x: (boxW - w) / 2, y: (boxH - h) / 2 };
        $('#cropImg').src = img.src;
        Object.assign($('#cropImg').style, { width: w + 'px', height: h + 'px' });
        moveCrop(0, 0);
      });
    };
    const reader = new FileReader();
    reader.onload = () => { img.src = reader.result; };
    reader.readAsDataURL(file);
  }

  // The server takes up to 600 KB, so a very detailed photo gets a little more compression.
  async function toJpeg(canvas, quality = 0.85) {
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    return blob.size > 590000 && quality > 0.4 ? toJpeg(canvas, quality - 0.1) : blob;
  }
  async function uploadImage(type, blob) {
    const r = await fetch('/api/upload-image?type=' + type, { method: 'PUT', body: blob, headers: { 'Content-Type': 'image/jpeg' } });
    if (!r.ok) throw new Error(r.status);
    return (await r.json()).url;
  }

  on('#cropBox', 'pointerdown', (e) => {
    if (!e.isPrimary || !crop) return;
    drag = { x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId); // keeps following outside the box
    e.preventDefault();
  });
  on('#cropBox', 'pointermove', (e) => {
    if (!drag || !e.isPrimary) return;
    moveCrop(e.clientX - drag.x, e.clientY - drag.y);
    drag = { x: e.clientX, y: e.clientY };
  });
  on('#cropBox', 'lostpointercapture', () => { drag = null; });
  on('#cropCancel', 'click', closeCrop);
  on('#cropConfirm', 'click', async (e) => {
    const { opts, img, scale, boxW, boxH, x, y } = crop;
    const srcW = boxW / scale, srcH = boxH / scale, canvas = el('canvas');
    // shrink: don't blow a small photo up, the browser does that just as well
    canvas.width = opts.shrink ? Math.max(1, Math.round(Math.min(opts.outW, srcW))) : opts.outW;
    canvas.height = Math.max(1, Math.round(canvas.width * opts.outH / opts.outW));
    canvas.getContext('2d').drawImage(img, -x / scale, -y / scale, srcW, srcH, 0, 0, canvas.width, canvas.height);
    const btn = e.currentTarget, old = btn.textContent;
    btn.disabled = $('#cropCancel').disabled = true; btn.textContent = 'Saving…';
    try {
      opts.done(await uploadImage(opts.type, await toJpeg(canvas)));
    } catch {
      toast('Upload failed — try again');
    }
    closeCrop();
    btn.disabled = $('#cropCancel').disabled = false; btn.textContent = old;
  });

  // Opens the crop window for the chosen file; options() is read at that moment.
  function cropOnChoose(input, options) {
    on(input, 'change', (e) => {
      const file = e.target.files[0];
      if (file) openCrop(file, options());
      e.target.value = ''; // so the same file can be chosen again
    });
  }
  cropOnChoose('#coverFile', () => ({
    type: 'cover', title: 'Crop cover photo', hint: '800×250 px banner', outW: 800, outH: 250, minW: 800, done: setCover,
  }));
  cropOnChoose('#wallFile', () => {
    // On a phone: the exact shape of the space below the header. On a computer: a
    // typical phone's, and the column then takes the shape of the picture.
    const area = $('#wall');
    const ratio = window.innerWidth < 640 ? area.clientHeight / area.clientWidth : 630 / 390;
    return {
      type: 'wallpaper', title: 'Crop wallpaper', hint: 'this is the space below the menu bar',
      outW: 1080, outH: Math.round(1080 * ratio), minW: 540, shrink: true, done: setWallpaper,
    };
  });
  on('#coverPreview', 'click', () => $('#coverFile').click());
  on('#wallPreview', 'click', () => $('#wallFile').click());
  on('#removeCover', 'click', () => setCover(''));
  on('#removeWall', 'click', () => setWallpaper(''));

  // ---------- pages + ☰ menu ----------
  const loaders = {}; // page name → function that loads it
  const currentPage = () => $('#tabs .active').dataset.tab;

  function showMenu(open) {
    if (open === body.classList.contains('menu-open')) return;
    // Start (or end) the moving ☰ exactly on top of the one in the bar
    const x = $('#menuClose'), from = $('#menuBtn .burger').getBoundingClientRect();
    x.style.transition = 'none';
    x.style.setProperty('--bx', from.left - (x.offsetLeft + 10) + 'px');
    x.style.setProperty('--by', from.top - (x.offsetTop + 14) + 'px');
    x.getBoundingClientRect(); // apply the start position before the move begins
    x.style.transition = '';
    body.classList.toggle('menu-open', open);
    $('header').inert = $('main').inert = open; // keyboard and screen readers stay in the menu
    $('#menuBtn').setAttribute('aria-expanded', open);
    (open ? x : $('#menuBtn')).focus({ preventScroll: true });
  }
  // The queue count shows in the menu, and in the bar while on the Queue page.
  function showCount() {
    const n = state.counts?.pending || 0;
    $('#qBadge').textContent = $('#pageBadge').textContent = n;
    $('#qBadge').hidden = !n;
    $('#pageBadge').hidden = !n || currentPage() !== 'queue';
  }
  on('#menuBtn', 'click', () => showMenu(true));
  on('#menuClose', 'click', () => showMenu(false));
  on('#menu', 'click', (e) => { if (!e.target.closest('button')) showMenu(false); });
  on(document, 'keydown', (e) => { if (e.key === 'Escape') showMenu(false); });
  $$('#tabs button').forEach((tab) => on(tab, 'click', () => {
    $$('#tabs button').forEach((t) => t.classList.toggle('active', t === tab));
    $$('main section').forEach((s) => s.classList.toggle('active', s.id === tab.dataset.tab));
    $('#pageName').textContent = tab.firstChild.textContent;
    showCount();
    showMenu(false);
    loaders[tab.dataset.tab]?.();
  }));

  // ---------- status + master switch ----------
  function ampm(min) {
    const h = Math.floor(min / 60) % 24;
    return `${h % 12 || 12}:${String(min % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
  }
  function nextSlot(win) {
    const minutes = (hhmm) => { const [h, m] = hhmm.split(':'); return +h * 60 + (+m || 0); };
    const start = minutes(win.start), now = new Date(Date.now() + win.offset_min * 60000);
    const m = now.getUTCHours() * 60 + now.getUTCMinutes();
    const next = m < start ? start : Math.floor(m / 30) * 30 + 30;
    return next >= minutes(win.end) ? { day: ' tomorrow', time: ampm(start) } : { day: '', time: ampm(next) };
  }
  function renderState(s) {
    state = s;
    body.classList.toggle('paused', s.paused);
    $('#masterLabel').textContent = s.paused ? 'Pause' : 'Live';
    showCount();
    // Middle of the title bar: the timer. Two pieces, so a narrow screen breaks between them.
    if (s.paused) $('#status').textContent = 'No drafts until you resume';
    else {
      const slot = nextSlot(s.window);
      $('#status').replaceChildren(
        el('span', { text: 'Next draft' + slot.day }), ' ', el('span', { text: `${slot.time} [IST] · ${s.next_lane}` }),
      );
    }
    // Warnings go on their own line below
    $('#alerts').textContent = [
      s.mock && 'TEST MODE (mock AI)',
      !s.paused && s.backlog && `Catching up: ${plural(s.backlog, 'missed draft')} left`,
      !s.mock && !s.keys.groq && '⚠ Groq key missing',
      !s.mock && !s.keys.openrouter && '⚠ OpenRouter key missing',
      s.last_run && !s.last_run.ok && '⚠ Last run failed (see Activity)',
    ].filter(Boolean).join('  ·  ');
  }
  const loadState = () => api('/api/state').then(renderState).catch((e) => { $('#alerts').textContent = e.message; });

  on('#master', 'click', async (e) => {
    const btn = e.currentTarget, paused = !state.paused;
    if (paused && !confirm('Pause everything?\n\nNo AI drafts will be written, and approving or posting is locked until you resume.')) return;
    btn.disabled = true;
    try {
      const { backlog } = await api('/api/pause', 'POST', { paused });
      const missed = backlog ? ` Writing ${plural(backlog, 'missed draft')}, about one a minute.` : '';
      toast(paused ? 'Paused. Everything stopped.' : 'Resumed.' + missed);
      await loadState();
    } catch (err) { toastError(err); }
    btn.disabled = false;
  });

  // ---------- draft cards ----------
  // Shows the length, and a warning label from 280 characters on.
  function counter(ta, out, warn) {
    const over = ta.value.length - MAX;
    out.textContent = `${ta.value.length} / ${MAX}`;
    out.classList.toggle('over', over > 0);
    warn.classList.toggle('over', over > 0);
    warn.hidden = over < 0;
    warn.textContent = over < 0 ? '' : over === 0 ? `⚠ You've reached X's limit of ${MAX} characters.`
      : `⚠ ${over} over X's limit of ${MAX} characters. Shorten it before saving or posting.`;
  }

  function draftCard(d, mode) {
    const url = '/api/drafts/' + d.id;
    // Sends the request, then takes the card off this page.
    const send = async (action, msg, method = 'POST') => {
      await api(url + action, method, {});
      card.remove();
      loadState();
      if (msg) toast(msg);
    };
    const buttons = {
      post: () => button('X', 'b op post-x', () => {
        if (state.paused) return;
        if (d.text.length > MAX) return toast('Over 280 characters: edit first', true);
        openInX(d.text); // must happen right on the click, or the browser blocks the new tab
        send('/post').catch(toastError);
      }, { title: 'Open in X', 'aria-label': 'Open in X' }),
      edit: () => button('Edit', 'b sec op', () => editMode(card, d)),
      reject: () => button('Reject', 'b bad op', (e) => busy(e.target, () => send('/reject'))),
      restore: () => button('Move back to queue', 'b sec op', (e) => busy(e.target, () => send('/restore', 'Back in the queue'))),
      remove: () => button('Delete', 'b bad op', (e) => {
        if (confirm('Delete this draft for good?')) busy(e.target, () => send('', 'Deleted', 'DELETE'));
      }),
    };
    const shown = {
      queue: ['post', 'edit', 'reject'],
      posted: ['restore'],
      archive: d.status === 'rejected' ? ['restore', 'remove'] : ['remove'],
    }[mode];
    const card = el('div', { cls: 'card' }, [
      el('div', { cls: 'text', text: d.text }),
      d.reason && el('div', { cls: 'reason' + (d.status === 'blocked' ? ' bad' : ''), text: d.reason }),
      el('div', { cls: 'meta' }, [
        el('span', { cls: 'lane ' + d.lane, text: d.lane === 'mine' ? 'user' : d.lane }),
        mode === 'archive' && el('span', { text: d.status }),
        el('span', { text: d.text.length + ' chars' }),
        el('span', { text: mode === 'posted' ? 'opened in X ' + fmt(d.posted_at) : fmt(d.created_at) }),
      ]),
      el('div', { cls: mode === 'queue' ? 'row three' : 'row' }, shown.map((name) => buttons[name]())),
    ]);
    return card;
  }

  function editMode(card, d) {
    const ta = el('textarea'), count = el('span', { cls: 'count' }), warn = el('div', { cls: 'limit', role: 'status' });
    const update = () => counter(ta, count, warn);
    const close = (saved) => card.replaceWith(draftCard(saved, 'queue'));
    ta.value = d.text;
    on(ta, 'input', update);
    update();
    card.replaceChildren(ta, warn, el('div', { cls: 'row' }, [count]), el('div', { cls: 'row three' }, [
      button('Save', 'b op', (e) => busy(e.target, async () => close(await api('/api/drafts/' + d.id, 'PUT', { text: ta.value })))),
      button('Cancel', 'b sec', () => close(d)),
    ]));
    ta.focus();
  }

  // ---------- lists ----------
  // Shows one element per item, or the message if there are none.
  function fillList(box, items, emptyText, toElement) {
    $(box).replaceChildren(...(items.length ? items.map(toElement) : [el('div', { cls: 'empty', text: emptyText })]));
  }
  const draftList = (mode, status, emptyText) => async () =>
    fillList(`#${mode}List`, await api('/api/drafts?status=' + status), emptyText, (d) => draftCard(d, mode));
  loaders.queue = draftList('queue', 'pending', 'Queue is empty. New drafts arrive every 30 minutes (10:00 am to midnight IST).');
  loaders.posted = draftList('posted', 'posted', 'Nothing opened in X yet.');
  loaders.archive = draftList('archive', 'archive', 'Nothing blocked or rejected.');
  loaders.activity = async () => fillList('#runsList', await api('/api/runs'), 'No activity yet.', (r) => el('div', { cls: 'log' }, [
    el('b', { cls: r.ok ? 'ok' : 'bad', text: r.ok ? '✓ ' : '✗ ' }),
    [fmt(r.at), r.kind, ...(r.lane ? [r.lane] : []), r.detail || ''].join(' · '),
  ]));

  on('#clearArchive', 'click', (e) => {
    if (state.paused || !confirm('Delete every blocked and rejected draft for good?')) return;
    busy(e.target, async () => {
      const { removed } = await api('/api/archive/clear', 'POST', {});
      toast('Cleared ' + plural(removed, 'draft'));
      await loaders.archive();
    });
  });

  // ---------- + Draft ----------
  on('#draftToggle', 'click', (e) => {
    e.target.setAttribute('aria-expanded', e.target.parentNode.classList.toggle('open'));
  });
  [['#genNormal', 'normal'], ['#genSpicy', 'spicy']].forEach(([id, lane]) => on(id, 'click', (e) => busy(e.target, async () => {
    const blocked = (await api('/api/generate', 'POST', { lane })).status === 'blocked';
    toast(blocked ? 'Draft blocked by safety filter (see Blocked & rejected)' : `New ${lane} draft added`, blocked);
    loaders.queue();
    loadState();
  })));

  // ---------- write ----------
  const draft = $('#draft');
  const countDraft = () => counter(draft, $('#draftCount'), $('#draftWarn'));
  function draftDone(msg) { draft.value = ''; countDraft(); toast(msg); loadState(); }
  on(draft, 'input', countDraft);
  on('#saveDraft', 'click', (e) => busy(e.target, async () => {
    await api('/api/drafts', 'POST', { text: draft.value });
    draftDone('Saved to queue');
  }));
  on('#postNow', 'click', async () => {
    const text = draft.value.trim();
    if (state.paused || !text) return;
    if (text.length > MAX) return toast('Over 280 characters', true);
    openInX(text); // open first, on the click
    try {
      const { id } = await api('/api/drafts', 'POST', { text });
      await api(`/api/drafts/${id}/post`, 'POST', {});
      draftDone('Opened in X and saved to Posted');
    } catch (e) { toastError(e); }
  });

  // ---------- persona: sample tweets ----------
  // One field per tweet, + Add tweet, × to remove.
  // keepFocus: the field stays focused, so tapping a button doesn't end editing first.
  const keepFocus = { pointerdown: (e) => e.preventDefault(), mousedown: (e) => e.preventDefault() };
  const sampleFields = (lane) => $$(`#s_${lane} textarea`);
  const readSamples = (lane) => sampleFields(lane).map((ta) => ta.value.trim()).filter(Boolean);
  // Two sample tweets are the same if only capitals or spacing differ.
  const sampleKey = (t) => t.trim().replace(/\s+/g, ' ').toLowerCase();

  // Grows with the text; never shrinks below a height the user dragged it to.
  function grow(ta) {
    if (!ta.offsetParent) return;
    ta.style.height = 'auto';
    const h = Math.max(ta.scrollHeight + 2, +ta.dataset.manual || 0);
    ta.style.height = h + 'px';
    ta.dataset.auto = h;
  }
  function sampleCount(lane) {
    const n = sampleFields(lane).length;
    $('#c_' + lane).textContent = `(${n} / ${MAX_SAMPLES})`;
    $(`.addS[data-lane="${lane}"]`).disabled = n >= MAX_SAMPLES;
  }
  const endEditing = (box) => { if (!$('.srow.editing', box)) box.classList.remove('editing'); };
  // Removes repeated sample fields (the first one stays). Returns a note for the message.
  function dropDuplicates() {
    let removed = 0;
    LANES.forEach((lane) => {
      const box = $('#s_' + lane), seen = new Set();
      $$('.srow', box).forEach((row) => {
        const key = sampleKey($('textarea', row).value);
        if (key && seen.has(key)) { row.remove(); removed++; }
        seen.add(key);
      });
      endEditing(box);
      sampleCount(lane);
    });
    return removed ? ' (duplicate removed)' : '';
  }
  // Names the saved entries that "Never write about" keeps out of drafts.
  function skippedNote({ skipped = [] }) {
    if (!skipped.length) return '';
    const names = skipped.slice(0, 3).map((t) => `"${t.length > 30 ? t.slice(0, 30) + '…' : t}"`);
    const more = skipped.length > 3 ? ` and ${skipped.length - 3} more` : '';
    return `. Not used (Never write about): ${names.join(', ')}${more}`;
  }
  // Saves the samples, plus any other settings given.
  async function saveSettings(msg, more = {}) {
    const note = dropDuplicates();
    const samples = { normal: readSamples('normal'), spicy: readSamples('spicy') };
    toast(msg + note + skippedNote(await api('/api/settings', 'PUT', { ...more, samples })));
  }

  function addSample(lane, text = '', focus = false) {
    const box = $('#s_' + lane);
    if (sampleFields(lane).length >= MAX_SAMPLES) return;
    const ta = el('textarea', { rows: 1, placeholder: 'Write a sample tweet', 'aria-label': lane + ' sample tweet', on: {
      input: () => grow(ta),
      // Dragging the corner handle: remember the new height so typing doesn't undo it.
      pointerup: () => { if (Math.abs(ta.offsetHeight - (+ta.dataset.auto || 0)) > 2) ta.dataset.manual = ta.offsetHeight; },
    } });
    ta.value = text;
    const row = el('div', { cls: 'srow', on: {
      // Save and Clear show only while this field is being edited.
      focusin: () => { row.classList.add('editing'); box.classList.add('editing'); },
      focusout: (e) => {
        if (row.contains(e.relatedTarget)) return;
        row.classList.remove('editing');
        endEditing(box);
      },
    } }, [
      el('div', { cls: 'sbox' }, [ta, el('div', { cls: 'sedit' }, [
        button('Save', 'b', (e) => busy(e.target, async () => { await saveSettings('Samples saved'); ta.blur(); }), { on: keepFocus }),
        button('Clear', 'b sec', () => { ta.value = ''; delete ta.dataset.manual; grow(ta); ta.focus(); }, { on: keepFocus }),
      ])]),
      button('×', 'x', () => {
        row.remove();
        if (!sampleFields(lane).length) addSample(lane);
        sampleCount(lane);
        if (ta.value.trim()) saveSettings('Sample removed').catch(toastError);
      }, { title: 'Remove', 'aria-label': 'Remove this sample' }),
    ]);
    box.append(row);
    grow(ta);
    sampleCount(lane);
    if (focus) ta.focus();
  }
  function fillSamples(lane, list) {
    $('#s_' + lane).replaceChildren();
    (list?.length ? list : ['']).forEach((t) => addSample(lane, t));
  }
  $$('.addS').forEach((b) => on(b, 'click', () => addSample(b.dataset.lane, '', true)));
  on(window, 'resize', () => $$('.samples textarea').forEach(grow));

  // ---------- persona: hashtags ----------
  // A space, comma or Enter turns what you typed into a chip, and pasted words
  // all become chips. The # is added if it's missing.
  // Touching or hovering a chip shows the × that removes it.
  const tagTexts = (input) => $$('.tag', input.parentNode).map((t) => t.firstChild.textContent);
  function addTag(input, word) {
    const have = tagTexts(input);
    // X allows only letters, numbers and _ in a hashtag, with at least one letter.
    const clean = word.replace(/[^\p{L}\p{M}\p{N}_]/gu, '');
    if (!/\p{L}/u.test(clean)) return toast(`Skipped "${word}": a hashtag needs a letter`, true);
    const text = ('#' + clean).slice(0, 60);
    if (have.some((t) => t.toLowerCase() === text.toLowerCase())) return;
    if (have.length >= MAX_TAGS) return toast(`Up to ${MAX_TAGS} hashtags per box`, true);
    const chip = el('span', { cls: 'tag', tabindex: 0 }, [
      text, button('×', '', () => chip.remove(), { 'aria-label': 'Remove ' + text, on: keepFocus }),
    ]);
    input.before(chip);
  }
  // Turns the typed text into chips. keepLast leaves the unfinished word in the input.
  function commitTags(input, keepLast = false, text = input.value) {
    const parts = text.split(/[\s,]+/), rest = keepLast ? parts.pop() : '';
    parts.join('#').split('#').filter(Boolean).forEach((t) => addTag(input, t));
    input.value = rest;
  }
  function fillTags(input, list = []) {
    $$('.tag', input.parentNode).forEach((t) => t.remove());
    commitTags(input, false, list.join(' '));
  }
  function readTags(input) { commitTags(input); return tagTexts(input); }

  $$('.tagbox').forEach((box) => {
    const input = $('input', box);
    // Phone keyboards don't report which key was pressed, so watch the text itself.
    on(input, 'input', () => commitTags(input, true));
    // Read the clipboard directly: a one-line input would mangle pasted line breaks.
    on(input, 'paste', (e) => {
      e.preventDefault();
      // Joined here, not in input.value, which would drop the line breaks.
      commitTags(input, false, input.value + ' ' + e.clipboardData.getData('text'));
    });
    on(input, 'keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); commitTags(input); } });
    on(input, 'blur', () => commitTags(input));
    on(box, 'click', (e) => { if (e.target === box) input.focus(); });
  });
  $$('.clearTags').forEach((b) => on(b, 'click', () => {
    const input = $('#' + b.dataset.for);
    if (!tagTexts(input).length && !input.value) return;
    if (confirm('Remove all hashtags from this box?')) fillTags(input);
  }));

  // ---------- persona: load + save ----------
  const showMix = () => { $('#mixVal').textContent = $('#mix').value + '%'; };
  loaders.persona = async () => {
    const { persona, samples, spicy_pct } = await api('/api/settings');
    setImages(persona);
    ['about', 'voice'].forEach((k) => { $('#p_' + k).value = persona[k] || ''; });
    ['topics', 'never'].forEach((k) => { $('#p_' + k).value = (persona[k] || []).join(', '); });
    $('#p_language').value = persona.language || 'English';
    LANES.forEach((lane) => {
      fillTags($('#h_' + lane), persona.hashtags?.[lane]);
      fillSamples(lane, samples[lane]);
    });
    $('#mix').value = spicy_pct;
    showMix();
  };
  on('#mix', 'input', showMix);
  on('#saveSettings', 'click', (e) => busy(e.target, async () => {
    await saveSettings('Persona saved', {
      persona: {
        about: $('#p_about').value, voice: $('#p_voice').value, language: $('#p_language').value,
        topics: commas($('#p_topics').value), never: commas($('#p_never').value),
        hashtags: { normal: readTags($('#h_normal')), spicy: readTags($('#h_spicy')) },
        ...images,
      },
      spicy_pct: +$('#mix').value,
    });
    loadState();
  }));

  // ---------- no page zoom ----------
  // Phones: the viewport tag and touch-action in index.html, plus Safari's own pinch event here.
  // Computers: Ctrl/⌘ + scroll (also a touchpad pinch) and Ctrl/⌘ with + or -. Ctrl+0 still resets.
  on(document, 'gesturestart', (e) => e.preventDefault());
  window.addEventListener('wheel', (e) => { if (e.ctrlKey || e.metaKey) e.preventDefault(); }, { passive: false });
  on(window, 'keydown', (e) => { if ((e.ctrlKey || e.metaKey) && ['+', '=', '-', '_'].includes(e.key)) e.preventDefault(); });

  // ---------- start ----------
  api('/api/settings').then((s) => setImages(s.persona));
  loadState().then(loaders.queue);
  setInterval(loadState, 60000);
  on(document, 'visibilitychange', () => {
    if (document.hidden) return;
    loadState();
    if (currentPage() !== 'persona') loaders[currentPage()]?.(); // persona: keep unsaved edits
  });
})();
