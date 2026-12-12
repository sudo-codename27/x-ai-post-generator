// X Agent dashboard (runs in your browser)
(function () {
  'use strict';
  var $ = function (s) { return document.querySelector(s); };
  var MAX = 280;
  var state = { paused: false };
  var coverData = '';
  var cropState = { img: null, x: 0, y: 0, scale: 1, dragging: false, lastX: 0, lastY: 0, boxW: 0, boxH: 0, opts: null };

  function clamp(v, lo, hi) { return Math.min(Math.max(v, lo), hi); }

  function setCover(dataUrl) {
    coverData = dataUrl || '';
    var bg = $('#coverBg'), pre = $('#coverPreview');
    if (coverData) {
      bg.style.backgroundImage = 'url(' + coverData + ')';
      document.querySelector('header').classList.add('has-cover');
      if (pre) { pre.src = coverData; pre.style.borderStyle = 'solid'; }
    } else {
      bg.style.backgroundImage = '';
      document.querySelector('header').classList.remove('has-cover');
      if (pre) { pre.src = ''; pre.style.borderStyle = 'dashed'; }
    }
  }

  // Two wallpapers, one per kind of screen. If only one is set, it's used for both.
  var wallpaperData = '', wallWideData = '';
  var wideScreen = window.matchMedia('(min-width:640px)');
  function paintWallpaper() {
    var url = wideScreen.matches ? wallWideData || wallpaperData : wallpaperData || wallWideData;
    $('#wall').style.backgroundImage = url ? 'url(' + url + ')' : '';
    document.body.classList.toggle('has-wallpaper', !!url);
    [['#wallPreview', wallpaperData], ['#wallWidePreview', wallWideData]].forEach(function (p) {
      $(p[0]).src = p[1]; $(p[0]).style.borderStyle = p[1] ? 'solid' : 'dashed';
    });
  }
  function setWallpaper(phone, wide) { wallpaperData = phone || ''; wallWideData = wide || ''; paintWallpaper(); }
  wideScreen.addEventListener('change', paintWallpaper);
  // The wallpaper starts where the header ends
  new ResizeObserver(function () {
    document.body.style.setProperty('--head', $('header').offsetHeight + 'px');
  }).observe($('header'));

  function moveCrop(dx, dy) {
    var s = cropState;
    s.x = clamp(s.x + dx, s.boxW - s.img.width * s.scale, 0);
    s.y = clamp(s.y + dy, s.boxH - s.img.height * s.scale, 0);
    $('#cropImg').style.transform = 'translate(' + s.x + 'px,' + s.y + 'px)';
  }

  // opts: { title, hint, button, outW, outH, minW, minH, shrink, save(blob), cancel() }
  // save returns a promise; it gives 'next' when it has opened another crop.
  function openCrop(file, opts) {
    return new Promise(function (resolve) {
      if (file.size > 10 * 1024 * 1024) { toast('File too large — max 10 MB'); return resolve(false); }
      var reader = new FileReader();
      reader.onload = function (ev) {
        var img = new Image();
        img.onerror = function () { toast('This file can\'t be opened as an image', true); resolve(false); };
        img.onload = function () {
          var warn = $('#cropWarn');
          if (img.width < opts.minW || img.height < opts.minH) {
            warn.textContent = 'Image is smaller than ' + opts.minW + '\xd7' + opts.minH + ' px — it may appear blurry.';
            warn.hidden = false;
          } else { warn.hidden = true; }
          cropState.opts = opts; cropState.img = img; cropState.dragging = false;
          $('#cropTitle').textContent = opts.title;
          $('#cropHint').textContent = 'Drag to reposition · ' + opts.hint;
          $('#cropConfirm').textContent = opts.button;
          // Same shape as the saved image; narrowed so tall crops fit on screen
          var cb = $('#cropBox');
          cb.style.aspectRatio = opts.outW + '/' + opts.outH;
          cb.style.width = 'min(100%, ' + (60 * opts.outW / opts.outH) + 'vh)';
          $('#cropModal').classList.add('open');
          requestAnimationFrame(function () {
            var bW = cb.clientWidth || Math.min(window.innerWidth - 64, 588);
            var bH = bW * opts.outH / opts.outW; // exact ratio, so the saved image is never stretched
            var scale = Math.max(bW / img.width, bH / img.height);
            cropState.scale = scale; cropState.boxW = bW; cropState.boxH = bH;
            cropState.x = clamp((bW - img.width * scale) / 2, bW - img.width * scale, 0);
            cropState.y = clamp((bH - img.height * scale) / 2, bH - img.height * scale, 0);
            var ci = $('#cropImg');
            ci.src = img.src;
            ci.style.width = (img.width * scale) + 'px';
            ci.style.height = (img.height * scale) + 'px';
            ci.style.transform = 'translate(' + cropState.x + 'px,' + cropState.y + 'px)';
            resolve(true);
          });
        };
        img.src = ev.target.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function uploadImage(type, blob) {
    return fetch('/api/upload-image?type=' + type, { method: 'PUT', body: blob, headers: { 'Content-Type': 'image/jpeg' } })
      .then(function (r) { return r.ok ? r.json() : Promise.reject(r.status); })
      .then(function (r) { return r.url; });
  }
  // The server takes up to 600 KB, so a very detailed photo gets a little more compression.
  function toJpeg(canvas, quality) {
    return new Promise(function (resolve) { canvas.toBlob(resolve, 'image/jpeg', quality); }).then(function (blob) {
      return blob.size > 590000 && quality > 0.4 ? toJpeg(canvas, quality - 0.1) : blob;
    });
  }

  // drag — mouse
  $('#cropBox').addEventListener('mousedown', function (e) {
    cropState.dragging = true; cropState.lastX = e.clientX; cropState.lastY = e.clientY; e.preventDefault();
  });
  document.addEventListener('mousemove', function (e) {
    if (!cropState.dragging) return;
    moveCrop(e.clientX - cropState.lastX, e.clientY - cropState.lastY);
    cropState.lastX = e.clientX; cropState.lastY = e.clientY;
  });
  document.addEventListener('mouseup', function () { cropState.dragging = false; });
  // drag — touch
  $('#cropBox').addEventListener('touchstart', function (e) {
    var t = e.touches[0]; cropState.dragging = true; cropState.lastX = t.clientX; cropState.lastY = t.clientY; e.preventDefault();
  }, { passive: false });
  $('#cropBox').addEventListener('touchmove', function (e) {
    if (!cropState.dragging) return;
    var t = e.touches[0]; moveCrop(t.clientX - cropState.lastX, t.clientY - cropState.lastY);
    cropState.lastX = t.clientX; cropState.lastY = t.clientY; e.preventDefault();
  }, { passive: false });
  $('#cropBox').addEventListener('touchend', function () { cropState.dragging = false; });

  $('#cropConfirm').addEventListener('click', function () {
    var s = cropState, o = s.opts, c = document.createElement('canvas');
    var srcW = s.boxW / s.scale, srcH = s.boxH / s.scale;
    // shrink: don't blow a small photo up, the browser does that just as well
    c.width = o.shrink ? Math.max(1, Math.round(Math.min(o.outW, srcW))) : o.outW;
    c.height = Math.max(1, Math.round(c.width * o.outH / o.outW));
    c.getContext('2d').drawImage(s.img, -s.x / s.scale, -s.y / s.scale, srcW, srcH, 0, 0, c.width, c.height);
    var btn = this, cancelBtn = $('#cropCancel');
    btn.disabled = cancelBtn.disabled = true; btn.textContent = 'Saving…';
    toJpeg(c, 0.85).then(o.save)
      .then(function (r) { if (r !== 'next') $('#cropModal').classList.remove('open'); })
      .catch(function () { toast('Upload failed — try again'); o.cancel(); $('#cropModal').classList.remove('open'); })
      .finally(function () { btn.disabled = cancelBtn.disabled = false; btn.textContent = s.opts.button; });
  });
  $('#cropCancel').addEventListener('click', function () {
    if (cropState.opts) cropState.opts.cancel();
    $('#cropModal').classList.remove('open');
  });

  // ---------- helpers ----------
  function el(tag, attrs, children) {
    var e = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'text') e.textContent = attrs[k];
      else if (k === 'cls') e.className = attrs[k];
      else if (k === 'on') Object.keys(attrs.on).forEach(function (ev) { e.addEventListener(ev, attrs.on[ev]); });
      else e.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (c) { if (c) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return e;
  }
  function toast(msg, bad) {
    var t = $('#toast');
    t.textContent = msg;
    t.style.borderColor = bad ? 'var(--bad)' : 'var(--line)';
    t.style.display = 'block';
    clearTimeout(t._h);
    t._h = setTimeout(function () { t.style.display = 'none'; }, 3500);
  }
  function api(path, method, body) {
    var opts = { method: method || 'GET', headers: {}, credentials: 'same-origin' };
    if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    return fetch(path, opts).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (data) {
        if (r.status === 401) { location.reload(); }
        if (!r.ok) throw new Error(data.error || r.statusText);
        return data;
      });
    });
  }
  function busy(btn, fn) {
    var old = btn.textContent;
    btn.disabled = true; btn.textContent = '…';
    return Promise.resolve().then(fn).catch(function (e) { toast(e.message, true); })
      .then(function () { btn.disabled = false; btn.textContent = old; });
  }
  function fmt(iso) { return iso ? new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : ''; }
  function intentUrl(text) { return 'https://x.com/intent/tweet?text=' + encodeURIComponent(text); }
  function openInX(text) { window.open(intentUrl(text), '_blank', 'noopener'); }
  function counter(ta, out, warn) {
    var n = ta.value.length;
    out.textContent = n + ' / ' + MAX;
    out.classList.toggle('over', n > MAX);
    warn.hidden = n < MAX;
    warn.classList.toggle('over', n > MAX);
    warn.textContent = n < MAX ? '' : n === MAX ? '⚠ You\'ve reached X\'s limit of ' + MAX + ' characters.'
      : '⚠ ' + (n - MAX) + ' over X\'s limit of ' + MAX + ' characters. Shorten it before saving or posting.';
  }
  function commas(s) { return s.split(',').map(function (x) { return x.trim(); }).filter(Boolean); }

  // ---------- pages + ☰ menu ----------
  function showMenu(open) {
    if (open === document.body.classList.contains('menu-open')) return;
    // Start (or end) the moving ☰ exactly on top of the one in the bar
    var x = $('#menuClose'), from = $('#menuBtn .burger').getBoundingClientRect();
    x.style.transition = 'none';
    x.style.setProperty('--bx', (from.left - (x.offsetLeft + 10)) + 'px');
    x.style.setProperty('--by', (from.top - (x.offsetTop + 14)) + 'px');
    x.getBoundingClientRect(); // apply the start position before the move begins
    x.style.transition = '';
    document.body.classList.toggle('menu-open', open);
    $('header').inert = $('main').inert = open; // keyboard and screen readers stay in the menu
    $('#menuBtn').setAttribute('aria-expanded', open);
    (open ? x : $('#menuBtn')).focus({ preventScroll: true });
  }
  function pageBadge() {
    var onQueue = $('#tabs .active').dataset.tab === 'queue';
    $('#pageBadge').textContent = $('#qBadge').textContent;
    $('#pageBadge').hidden = $('#qBadge').hidden || !onQueue;
  }
  $('#menuBtn').addEventListener('click', function () { showMenu(true); });
  $('#menuClose').addEventListener('click', function () { showMenu(false); });
  $('#menu').addEventListener('click', function (e) { if (!e.target.closest('button')) showMenu(false); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && document.body.classList.contains('menu-open')) showMenu(false);
  });
  var loaders = {};
  document.querySelectorAll('#tabs button').forEach(function (b) {
    b.addEventListener('click', function () {
      document.querySelectorAll('#tabs button').forEach(function (x) { x.classList.toggle('active', x === b); });
      document.querySelectorAll('main section').forEach(function (s) { s.classList.toggle('active', s.id === b.dataset.tab); });
      $('#pageName').textContent = b.firstChild.textContent;
      pageBadge();
      showMenu(false);
      if (loaders[b.dataset.tab]) loaders[b.dataset.tab]();
    });
  });

  // ---------- status + master switch ----------
  function ampm(min) {
    var h = Math.floor(min / 60) % 24;
    return (h % 12 || 12) + ':' + String(min % 60).padStart(2, '0') + (h < 12 ? ' AM' : ' PM');
  }
  function nextSlot(win) {
    var start = win.start.split(':'), end = win.end.split(':');
    var s = +start[0] * 60 + (+start[1] || 0), e = +end[0] * 60 + (+end[1] || 0);
    var now = new Date(Date.now() + win.offset_min * 60000);
    var m = now.getUTCHours() * 60 + now.getUTCMinutes();
    var next = Math.floor(m / 30) * 30 + 30;
    if (m < s) next = s;
    return next >= e ? { day: ' tomorrow', time: ampm(s) } : { day: '', time: ampm(next) };
  }
  function renderState(s) {
    state = s;
    document.body.classList.toggle('paused', s.paused);
    $('#masterLabel').textContent = s.paused ? 'Pause' : 'Live';
    var pending = (s.counts && s.counts.pending) || 0;
    var badge = $('#qBadge');
    badge.hidden = !pending; badge.textContent = pending;
    pageBadge();
    // Middle of the title bar: the timer. Two pieces, so a narrow screen breaks between them.
    var timer = $('#status');
    timer.textContent = '';
    if (s.paused) timer.textContent = 'No drafts until you resume';
    else {
      var slot = nextSlot(s.window);
      timer.appendChild(el('span', { text: 'Next draft' + slot.day }));
      timer.appendChild(document.createTextNode(' '));
      timer.appendChild(el('span', { text: slot.time + ' [IST] · ' + s.next_lane }));
    }
    // Warnings go on their own line below
    var parts = [];
    if (s.mock) parts.push('TEST MODE (mock AI)');
    if (!s.paused && s.backlog) parts.push('Catching up: ' + s.backlog + ' missed draft' + (s.backlog === 1 ? '' : 's') + ' left');
    if (!s.mock && !s.keys.groq) parts.push('⚠ Groq key missing');
    if (!s.mock && !s.keys.openrouter) parts.push('⚠ OpenRouter key missing');
    if (s.last_run && !s.last_run.ok) parts.push('⚠ Last run failed (see Activity)');
    $('#alerts').textContent = parts.join('  ·  ');
  }
  function loadState() { return api('/api/state').then(renderState).catch(function (e) { $('#alerts').textContent = e.message; }); }

  $('#master').addEventListener('click', function () {
    var b = this;
    var goingTo = !state.paused;
    if (goingTo && !confirm('Pause everything?\n\nNo AI drafts will be written, and approving or posting is locked until you resume.')) return;
    b.disabled = true;
    api('/api/pause', 'POST', { paused: goingTo })
      .then(function (r) {
        var missed = r.backlog ? ' Writing ' + r.backlog + ' missed draft' + (r.backlog === 1 ? '' : 's') + ', about one a minute.' : '';
        toast(goingTo ? 'Paused. Everything stopped.' : 'Resumed.' + missed);
        return loadState();
      })
      .catch(function (e) { toast(e.message, true); })
      .then(function () { b.disabled = false; });
  });

  // ---------- draft cards ----------
  function draftCard(d, mode) {
    var card = el('div', { cls: 'card' });
    var textEl = el('div', { cls: 'text', text: d.text });
    card.appendChild(textEl);
    if (d.reason) card.appendChild(el('div', { cls: 'reason' + (d.status === 'blocked' ? ' bad' : ''), text: d.reason }));
    var meta = el('div', { cls: 'meta' }, [
      el('span', { cls: 'lane ' + d.lane, text: d.lane === 'mine' ? 'user' : d.lane }),
      el('span', { text: d.text.length + ' chars' }),
      el('span', { text: mode === 'posted' ? 'opened in X ' + fmt(d.posted_at) : fmt(d.created_at) }),
    ]);
    card.appendChild(meta);
    var row = el('div', { cls: 'row' });
    card.appendChild(row);

    if (mode === 'queue') {
      row.appendChild(el('button', { cls: 'b op post-x', text: 'X', title: 'Open in X', 'aria-label': 'Open in X', on: { click: function () {
        if (state.paused) return;
        if (d.text.length > MAX) return toast('Over 280 characters: edit first', true);
        openInX(d.text); // must happen right on the click, or the browser blocks the new tab
        api('/api/drafts/' + d.id + '/post', 'POST', {}).then(function () { card.remove(); refreshCounts(); })
          .catch(function (e) { toast(e.message, true); });
      } } }));
      row.appendChild(el('button', { cls: 'b sec op', text: 'Edit', on: { click: function () { editMode(card, d); } } }));
      row.appendChild(el('button', { cls: 'b bad op', text: 'Reject', on: { click: function (ev) {
        busy(ev.target, function () { return api('/api/drafts/' + d.id + '/reject', 'POST', {}).then(function () { card.remove(); refreshCounts(); }); });
      } } }));
    } else if (mode === 'posted' || (mode === 'archive' && d.status === 'rejected')) {
      row.appendChild(el('button', { cls: 'b sec op', text: 'Move back to queue', on: { click: function (ev) {
        busy(ev.target, function () { return api('/api/drafts/' + d.id + '/restore', 'POST', {}).then(function () { card.remove(); refreshCounts(); toast('Back in the queue'); }); });
      } } }));
    }
    if (mode === 'archive') {
      row.appendChild(el('button', { cls: 'b bad op', text: 'Delete', on: { click: function (ev) {
        if (!window.confirm('Delete this draft for good?')) return;
        busy(ev.target, function () { return api('/api/drafts/' + d.id, 'DELETE', {}).then(function () { card.remove(); toast('Deleted'); }); });
      } } }));
    }
    if (mode === 'archive') meta.insertBefore(el('span', { text: d.status }), meta.firstChild.nextSibling);
    return card;
  }

  function editMode(card, d) {
    card.textContent = '';
    var ta = el('textarea', {});
    ta.value = d.text;
    var cnt = el('span', { cls: 'count' });
    var warn = el('div', { cls: 'limit', role: 'status' });
    ta.addEventListener('input', function () { counter(ta, cnt, warn); });
    counter(ta, cnt, warn);
    card.appendChild(ta);
    card.appendChild(warn);
    card.appendChild(el('div', { cls: 'row' }, [cnt]));
    card.appendChild(el('div', { cls: 'row' }, [
      el('button', { cls: 'b op', text: 'Save', on: { click: function (ev) {
        busy(ev.target, function () {
          return api('/api/drafts/' + d.id, 'PUT', { text: ta.value }).then(function (nd) {
            card.replaceWith(draftCard(nd, 'queue'));
          });
        });
      } } }),
      el('button', { cls: 'b sec', text: 'Cancel', on: { click: function () { card.replaceWith(draftCard(d, 'queue')); } } }),
    ]));
    ta.focus();
  }

  function fillList(container, items, mode, emptyText) {
    container.textContent = '';
    if (!items.length) { container.appendChild(el('div', { cls: 'empty', text: emptyText })); return; }
    items.forEach(function (d) { container.appendChild(draftCard(d, mode)); });
  }

  loaders.queue = function () {
    return api('/api/drafts?status=pending').then(function (list) { fillList($('#queueList'), list, 'queue', 'Queue is empty. New drafts arrive every 30 minutes (10:00 am to midnight IST).'); });
  };
  loaders.posted = function () {
    return api('/api/drafts?status=posted').then(function (list) { fillList($('#postedList'), list, 'posted', 'Nothing opened in X yet.'); });
  };
  loaders.archive = function () {
    return api('/api/drafts?status=archive').then(function (list) { fillList($('#archiveList'), list, 'archive', 'Nothing blocked or rejected.'); });
  };
  $('#clearArchive').addEventListener('click', function () {
    if (state.paused) return;
    if (!window.confirm('Delete every blocked and rejected draft for good?')) return;
    var b = this;
    busy(b, function () {
      return api('/api/archive/clear', 'POST', {}).then(function (r) {
        toast('Cleared ' + r.removed + ' draft' + (r.removed === 1 ? '' : 's'));
        return loaders.archive();
      });
    });
  });
  loaders.activity = function () {
    return api('/api/runs').then(function (runs) {
      var box = $('#runsList'); box.textContent = '';
      if (!runs.length) return box.appendChild(el('div', { cls: 'empty', text: 'No activity yet.' }));
      runs.forEach(function (r) {
        box.appendChild(el('div', { cls: 'log' }, [
          el('b', { cls: r.ok ? 'ok' : 'bad', text: r.ok ? '✓ ' : '✗ ' }),
          fmt(r.at) + ' · ' + r.kind + (r.lane ? ' · ' + r.lane : '') + ' · ' + (r.detail || ''),
        ]));
      });
    });
  };
  function refreshCounts() { loadState(); }

  // ---------- generate now ----------
  function gen(lane, btn) {
    busy(btn, function () {
      return api('/api/generate', 'POST', { lane: lane }).then(function (d) {
        toast(d.status === 'blocked' ? 'Draft blocked by safety filter (see Blocked tab)' : 'New ' + lane + ' draft added', d.status === 'blocked');
        loaders.queue(); loadState();
      });
    });
  }
  $('#draftToggle').addEventListener('click', function () {
    var open = this.parentNode.classList.toggle('open');
    this.setAttribute('aria-expanded', open);
  });
  $('#genNormal').addEventListener('click', function () { gen('normal', this); });
  $('#genSpicy').addEventListener('click', function () { gen('spicy', this); });

  // ---------- compose ----------
  var draft = $('#draft');
  function countDraft() { counter(draft, $('#draftCount'), $('#draftWarn')); }
  draft.addEventListener('input', countDraft);
  $('#saveDraft').addEventListener('click', function () {
    var b = this;
    busy(b, function () {
      return api('/api/drafts', 'POST', { text: draft.value }).then(function () {
        draft.value = ''; countDraft(); toast('Saved to queue'); loadState();
      });
    });
  });
  $('#postNow').addEventListener('click', function () {
    var text = draft.value.trim();
    if (state.paused || !text) return;
    if (text.length > MAX) return toast('Over 280 characters', true);
    openInX(text); // open first, on the click
    api('/api/drafts', 'POST', { text: text })
      .then(function (d) { return api('/api/drafts/' + d.id + '/post', 'POST', {}); })
      .then(function () { draft.value = ''; countDraft(); toast('Opened in X and saved to Posted'); loadState(); })
      .catch(function (e) { toast(e.message, true); });
  });

  // ---------- persona ----------
  // Sample tweets: one field per tweet, + Add tweet, × to remove.
  var MAX_SAMPLES = 30;
  // Grows with the text; never shrinks below a height the user dragged it to.
  function grow(ta) {
    if (!ta.offsetParent) return;
    ta.style.height = 'auto';
    var h = Math.max(ta.scrollHeight + 2, +ta.dataset.manual || 0);
    ta.style.height = h + 'px';
    ta.dataset.auto = h;
  }
  // Two sample tweets are the same if only capitals or spacing differ.
  function sampleKey(t) { return t.trim().replace(/\s+/g, ' ').toLowerCase(); }
  // Removes repeated sample fields (the first one stays). Returns a note for the message.
  function dropDuplicates() {
    var removed = 0;
    ['normal', 'spicy'].forEach(function (lane) {
      var box = $('#s_' + lane), seen = new Set();
      Array.prototype.forEach.call(box.querySelectorAll('.srow'), function (row) {
        var key = sampleKey(row.querySelector('textarea').value);
        if (!key) return;
        if (seen.has(key)) { row.remove(); removed++; }
        seen.add(key);
      });
      if (!box.querySelector('.srow.editing')) box.classList.remove('editing');
      sampleCount(lane);
    });
    return removed ? ' (duplicate removed)' : '';
  }
  // Names the saved entries that "Never write about" keeps out of drafts.
  function skippedNote(r) {
    var list = (r && r.skipped) || [];
    if (!list.length) return '';
    var names = list.slice(0, 3).map(function (t) { return '"' + (t.length > 30 ? t.slice(0, 30) + '…' : t) + '"'; });
    return '. Not used (Never write about): ' + names.join(', ') + (list.length > 3 ? ' and ' + (list.length - 3) + ' more' : '');
  }
  function saveSamples(msg) {
    var note = dropDuplicates();
    return api('/api/settings', 'PUT', { samples: { normal: readSamples('normal'), spicy: readSamples('spicy') } })
      .then(function (r) { toast(msg + note + skippedNote(r)); });
  }
  function sampleCount(lane) {
    var n = document.querySelectorAll('#s_' + lane + ' textarea').length;
    $('#c_' + lane).textContent = '(' + n + ' / ' + MAX_SAMPLES + ')';
    document.querySelector('.addS[data-lane="' + lane + '"]').disabled = n >= MAX_SAMPLES;
  }
  function addSample(lane, text, focus) {
    var box = $('#s_' + lane);
    if (box.querySelectorAll('textarea').length >= MAX_SAMPLES) return;
    var ta = el('textarea', { rows: '1', placeholder: 'Write a sample tweet', 'aria-label': lane + ' sample tweet', on: {
      input: function () { grow(ta); },
      // Dragging the corner handle: remember the new height so typing doesn't undo it.
      pointerup: function () { if (Math.abs(ta.offsetHeight - (+ta.dataset.auto || 0)) > 2) ta.dataset.manual = ta.offsetHeight; },
    } });
    ta.value = text || '';
    // Save and Clear show only while this field is being edited. pointerdown keeps
    // the focus in the field, so tapping them doesn't end editing first.
    var keep = function (e) { e.preventDefault(); };
    var saveBtn = el('button', { type: 'button', cls: 'b', text: 'Save', on: { pointerdown: keep, mousedown: keep, click: function () {
      busy(saveBtn, function () { return saveSamples('Samples saved').then(function () { ta.blur(); }); });
    } } });
    var clearBtn = el('button', { type: 'button', cls: 'b sec', text: 'Clear', on: { pointerdown: keep, mousedown: keep, click: function () {
      ta.value = ''; delete ta.dataset.manual; grow(ta); ta.focus();
    } } });
    var row = el('div', { cls: 'srow' }, [
      el('div', { cls: 'sbox' }, [ta, el('div', { cls: 'sedit' }, [saveBtn, clearBtn])]),
      el('button', { type: 'button', cls: 'x', title: 'Remove', 'aria-label': 'Remove this sample', text: '×', on: { click: function () {
        var had = ta.value.trim() !== '';
        row.remove();
        if (!box.querySelector('textarea')) addSample(lane, '', false);
        sampleCount(lane);
        if (had) saveSamples('Sample removed');
      } } }),
    ]);
    row.addEventListener('focusin', function () {
      row.classList.add('editing'); box.classList.add('editing');
    });
    row.addEventListener('focusout', function (e) {
      if (row.contains(e.relatedTarget)) return;
      row.classList.remove('editing');
      if (!box.querySelector('.srow.editing')) box.classList.remove('editing');
    });
    box.appendChild(row);
    grow(ta);
    sampleCount(lane);
    if (focus) ta.focus();
  }
  function fillSamples(lane, list) {
    $('#s_' + lane).textContent = '';
    (list && list.length ? list : ['']).forEach(function (t) { addSample(lane, t, false); });
  }
  function readSamples(lane) {
    return Array.prototype.map.call(document.querySelectorAll('#s_' + lane + ' textarea'), function (ta) { return ta.value.trim(); }).filter(Boolean);
  }
  Array.prototype.forEach.call(document.querySelectorAll('.addS'), function (b) {
    b.addEventListener('click', function () { addSample(b.dataset.lane, '', true); });
  });
  window.addEventListener('resize', function () { Array.prototype.forEach.call(document.querySelectorAll('.samples textarea'), grow); });

  // Hashtags: a space, comma or Enter turns what you typed into a chip, and
  // pasted words all become chips. The # is added if it's missing.
  // Touching or hovering a chip shows the × that removes it.
  var MAX_TAGS = 50; // same limit as the server
  function tagTexts(input) {
    return Array.prototype.map.call(input.parentNode.querySelectorAll('.tag'), function (t) { return t.firstChild.textContent; });
  }
  function addTag(input, word) {
    var have = tagTexts(input);
    // X allows only letters, numbers and _ in a hashtag, with at least one letter.
    var clean = word.replace(/[^\p{L}\p{M}\p{N}_]/gu, '');
    if (!/\p{L}/u.test(clean)) return toast('Skipped "' + word + '": a hashtag needs a letter', true);
    var text = ('#' + clean).slice(0, 60);
    if (have.some(function (t) { return t.toLowerCase() === text.toLowerCase(); })) return;
    if (have.length >= MAX_TAGS) return toast('Up to ' + MAX_TAGS + ' hashtags per box', true);
    var chip = el('span', { cls: 'tag', tabindex: '0' }, [text]);
    // preventDefault keeps the chip focused, so the × doesn't vanish before the click lands.
    var keep = function (e) { e.preventDefault(); };
    chip.appendChild(el('button', { type: 'button', 'aria-label': 'Remove ' + text, text: '×', on: {
      pointerdown: keep, mousedown: keep, click: function () { chip.remove(); },
    } }));
    input.parentNode.insertBefore(chip, input);
  }
  // Turns the typed text into chips. keepLast leaves the unfinished word in the input.
  function commitTags(input, keepLast, text) {
    var parts = (text === undefined ? input.value : text).split(/[\s,]+/);
    var rest = keepLast ? parts.pop() : '';
    parts.join('#').split('#').filter(Boolean).forEach(function (t) { addTag(input, t); });
    input.value = rest;
  }
  function fillTags(input, list) {
    Array.prototype.forEach.call(input.parentNode.querySelectorAll('.tag'), function (t) { t.remove(); });
    input.value = '';
    (list || []).join(' ').split(/[\s,#]+/).filter(Boolean).forEach(function (t) { addTag(input, t); });
  }
  function readTags(input) { commitTags(input); return tagTexts(input); }
  Array.prototype.forEach.call(document.querySelectorAll('.tagbox'), function (box) {
    var input = box.querySelector('input');
    // Phone keyboards don't report which key was pressed, so watch the text itself.
    input.addEventListener('input', function () { commitTags(input, true); });
    // Read the clipboard directly: a one-line input would mangle pasted line breaks.
    input.addEventListener('paste', function (e) {
      e.preventDefault();
      // Joined here, not in input.value, which would drop the line breaks.
      commitTags(input, false, input.value + ' ' + e.clipboardData.getData('text'));
    });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); commitTags(input); }
    });
    input.addEventListener('blur', function () { commitTags(input); });
    box.addEventListener('click', function (e) { if (e.target === box) input.focus(); });
  });
  Array.prototype.forEach.call(document.querySelectorAll('.clearTags'), function (b) {
    b.addEventListener('click', function () {
      var input = document.getElementById(b.dataset.for);
      if (!tagTexts(input).length && !input.value) return;
      if (window.confirm('Remove all hashtags from this box?')) fillTags(input, []);
    });
  });

  $('#coverFile').addEventListener('change', function () {
    var f = this.files[0]; if (!f) return;
    openCrop(f, { title: 'Crop cover photo', hint: '800×250 px banner', button: 'Crop & save',
      outW: 800, outH: 250, minW: 800, minH: 250,
      save: function (blob) { return uploadImage('cover', blob).then(setCover); },
      cancel: function () {} });
    this.value = '';
  });
  $('#coverPreview').addEventListener('click', function () { $('#coverFile').click(); });
  $('#removeCover').addEventListener('click', function () { setCover(''); });

  // One photo, cropped twice: for phones, then for computers. Nothing is saved until
  // both are done. This device's crop has the exact shape of the space below the
  // header; the other one uses a typical shape.
  $('#wallFile').addEventListener('change', function () {
    var f = this.files[0]; if (!f) return;
    this.value = '';
    var area = $('#wall'), here = { w: area.clientWidth, h: area.clientHeight };
    var tall = wideScreen.matches ? { w: 390, h: 585 } : here;
    var wide = wideScreen.matches ? here : { w: 1440, h: 480 };
    function shape(s, outW, minW) {
      return { outW: outW, outH: Math.round(outW * s.h / s.w), minW: minW, minH: Math.round(minW * s.h / s.w), shrink: true };
    }
    var phoneBlob, nothing = function () {};
    openCrop(f, Object.assign(shape(tall, 1080, 540), {
      title: 'Wallpaper for phones (1 of 2)', hint: 'the space below the menu bar on a phone', button: 'Next', cancel: nothing,
      save: function (blob) {
        phoneBlob = blob;
        return openCrop(f, Object.assign(shape(wide, 1920, 1000), {
          title: 'Wallpaper for computers (2 of 2)', hint: 'the space below the menu bar on a computer', button: 'Crop & save', cancel: nothing,
          save: function (wideBlob) {
            return uploadImage('wallpaper', phoneBlob).then(function (p) {
              setWallpaper(p, wallWideData);
              return uploadImage('wallpaper_wide', wideBlob).then(function (w) { setWallpaper(p, w); });
            });
          },
        })).then(function () { return 'next'; });
      },
    }));
  });
  $('#wallPreview').addEventListener('click', function () { $('#wallFile').click(); });
  $('#wallWidePreview').addEventListener('click', function () { $('#wallFile').click(); });
  $('#removeWall').addEventListener('click', function () { setWallpaper(''); });

  loaders.persona = function () {
    return api('/api/settings').then(function (s) {
      setCover(s.persona.cover || '');
      setWallpaper(s.persona.wallpaper, s.persona.wallpaper_wide);
      $('#p_about').value = s.persona.about || '';
      $('#p_voice').value = s.persona.voice || '';
      $('#p_topics').value = (s.persona.topics || []).join(', ');
      $('#p_never').value = (s.persona.never || []).join(', ');
      $('#p_language').value = s.persona.language || 'English';
      var tags = s.persona.hashtags || {};
      fillTags($('#h_normal'), tags.normal);
      fillTags($('#h_spicy'), tags.spicy);
      fillSamples('normal', s.samples.normal);
      fillSamples('spicy', s.samples.spicy);
      $('#mix').value = s.spicy_pct;
      $('#mixVal').textContent = s.spicy_pct + '%';
    });
  };
  $('#mix').addEventListener('input', function () { $('#mixVal').textContent = this.value + '%'; });
  $('#saveSettings').addEventListener('click', function () {
    var b = this;
    busy(b, function () {
      var note = dropDuplicates();
      return api('/api/settings', 'PUT', {
        persona: {
          about: $('#p_about').value, voice: $('#p_voice').value, language: $('#p_language').value,
          topics: commas($('#p_topics').value), never: commas($('#p_never').value),
          hashtags: { normal: readTags($('#h_normal')), spicy: readTags($('#h_spicy')) },
          cover: coverData.startsWith('/images/') ? coverData : '',
          wallpaper: wallpaperData.startsWith('/images/') ? wallpaperData : '',
          wallpaper_wide: wallWideData.startsWith('/images/') ? wallWideData : '',
        },
        samples: { normal: readSamples('normal'), spicy: readSamples('spicy') },
        spicy_pct: +$('#mix').value,
      }).then(function (r) { toast('Persona saved' + note + skippedNote(r)); loadState(); });
    });
  });

  // ---------- start ----------
  api('/api/settings').then(function (s) { setCover(s.persona.cover || ''); setWallpaper(s.persona.wallpaper, s.persona.wallpaper_wide); });
  loadState().then(loaders.queue);
  setInterval(loadState, 60000);
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) { loadState(); var a = document.querySelector('#tabs button.active'); if (a.dataset.tab !== 'persona' && loaders[a.dataset.tab]) loaders[a.dataset.tab](); }  // persona: keep unsaved edits
  });
})();
