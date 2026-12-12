// X Agent dashboard (runs in your browser)
(function () {
  'use strict';
  var $ = function (s) { return document.querySelector(s); };
  var MAX = 280;
  var state = { paused: false };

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
  function counter(ta, out) {
    var n = ta.value.length;
    out.textContent = n + ' / ' + MAX;
    out.classList.toggle('over', n > MAX);
  }
  function lines(s) { return s.split('\n').map(function (x) { return x.trim(); }).filter(Boolean); }
  function commas(s) { return s.split(',').map(function (x) { return x.trim(); }).filter(Boolean); }

  // Two sample tweets are the same if only capitals or spacing differ.
  function sampleKey(t) { return t.trim().replace(/\s+/g, ' ').toLowerCase(); }
  // Removes repeated lines from a sample box (the first one stays). Returns how many.
  function dropDuplicates(box) {
    var seen = new Set(), all = lines(box.value);
    var kept = all.filter(function (t) { var k = sampleKey(t); if (seen.has(k)) return false; seen.add(k); return true; });
    if (kept.length < all.length) box.value = kept.join('\n');
    return all.length - kept.length;
  }

  // Names the saved entries that "Never write about" keeps out of drafts.
  function skippedNote(r) {
    var list = (r && r.skipped) || [];
    if (!list.length) return '';
    var names = list.slice(0, 3).map(function (t) { return '"' + (t.length > 30 ? t.slice(0, 30) + '…' : t) + '"'; });
    return '. Not used (Never write about): ' + names.join(', ') + (list.length > 3 ? ' and ' + (list.length - 3) + ' more' : '');
  }

  // ---------- tabs ----------
  var loaders = {};
  document.querySelectorAll('#tabs button').forEach(function (b) {
    b.addEventListener('click', function () {
      document.querySelectorAll('#tabs button').forEach(function (x) { x.classList.toggle('active', x === b); });
      document.querySelectorAll('main section').forEach(function (s) { s.classList.toggle('active', s.id === b.dataset.tab); });
      if (loaders[b.dataset.tab]) loaders[b.dataset.tab]();
    });
  });

  // ---------- status + master switch ----------
  function nextSlot(win) {
    var start = win.start.split(':'), end = win.end.split(':');
    var s = +start[0] * 60 + (+start[1] || 0), e = +end[0] * 60 + (+end[1] || 0);
    var now = new Date(Date.now() + win.offset_min * 60000);
    var m = now.getUTCHours() * 60 + now.getUTCMinutes();
    var next = Math.floor(m / 30) * 30 + 30;
    if (m < s) next = s;
    if (next >= e) return 'tomorrow ' + win.start;
    return String(Math.floor(next / 60)).padStart(2, '0') + ':' + String(next % 60).padStart(2, '0');
  }
  function renderState(s) {
    state = s;
    document.body.classList.toggle('paused', s.paused);
    $('#masterLabel').textContent = s.paused ? 'Paused' : 'Running';
    var pending = (s.counts && s.counts.pending) || 0;
    var badge = $('#qBadge');
    badge.hidden = !pending; badge.textContent = pending;
    var parts = [];
    if (s.mock) parts.push('TEST MODE (mock AI)');
    if (s.paused) parts.push('Paused: no drafts until you resume');
    else parts.push('Next draft ' + nextSlot(s.window) + ' IST · ' + s.next_lane);
    if (!s.paused && s.backlog) parts.push('Catching up: ' + s.backlog + ' missed draft' + (s.backlog === 1 ? '' : 's') + ' left');
    if (!s.mock && !s.keys.groq) parts.push('⚠ Groq key missing');
    if (!s.mock && !s.keys.openrouter) parts.push('⚠ OpenRouter key missing');
    if (s.last_run && !s.last_run.ok) parts.push('⚠ Last run failed (see Activity)');
    $('#status').textContent = parts.join('  ·  ');
  }
  function loadState() { return api('/api/state').then(renderState).catch(function (e) { $('#status').textContent = e.message; }); }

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
      row.appendChild(el('button', { cls: 'b op', text: 'Open in X', on: { click: function () {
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
    ta.addEventListener('input', function () { counter(ta, cnt); });
    counter(ta, cnt);
    card.appendChild(ta);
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
  $('#genNormal').addEventListener('click', function () { gen('normal', this); });
  $('#genSpicy').addEventListener('click', function () { gen('spicy', this); });

  // ---------- compose ----------
  var draft = $('#draft');
  draft.addEventListener('input', function () { counter(draft, $('#draftCount')); });
  $('#saveDraft').addEventListener('click', function () {
    var b = this;
    busy(b, function () {
      return api('/api/drafts', 'POST', { text: draft.value }).then(function () {
        draft.value = ''; counter(draft, $('#draftCount')); toast('Saved to queue'); loadState();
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
      .then(function () { draft.value = ''; counter(draft, $('#draftCount')); toast('Opened in X and saved to Posted'); loadState(); })
      .catch(function (e) { toast(e.message, true); });
  });

  // ---------- persona ----------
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

  loaders.persona = function () {
    return api('/api/settings').then(function (s) {
      $('#p_about').value = s.persona.about || '';
      $('#p_voice').value = s.persona.voice || '';
      $('#p_topics').value = (s.persona.topics || []).join(', ');
      $('#p_never').value = (s.persona.never || []).join(', ');
      $('#p_language').value = s.persona.language || 'English';
      var tags = s.persona.hashtags || {};
      fillTags($('#h_normal'), tags.normal);
      fillTags($('#h_spicy'), tags.spicy);
      $('#s_normal').value = (s.samples.normal || []).join('\n');
      $('#s_spicy').value = (s.samples.spicy || []).join('\n');
      $('#mix').value = s.spicy_pct;
      $('#mixVal').textContent = s.spicy_pct + '%';
    });
  };
  $('#mix').addEventListener('input', function () { $('#mixVal').textContent = this.value + '%'; });
  $('#saveSettings').addEventListener('click', function () {
    var b = this;
    busy(b, function () {
      var removed = dropDuplicates($('#s_normal')) + dropDuplicates($('#s_spicy'));
      var note = removed ? ' (duplicate removed)' : '';
      return api('/api/settings', 'PUT', {
        persona: {
          about: $('#p_about').value, voice: $('#p_voice').value, language: $('#p_language').value,
          topics: commas($('#p_topics').value), never: commas($('#p_never').value),
          hashtags: { normal: readTags($('#h_normal')), spicy: readTags($('#h_spicy')) },
        },
        samples: { normal: lines($('#s_normal').value), spicy: lines($('#s_spicy').value) },
        spicy_pct: +$('#mix').value,
      }).then(function (r) { toast('Persona saved' + note + skippedNote(r)); loadState(); });
    });
  });

  // ---------- start ----------
  loadState().then(loaders.queue);
  setInterval(loadState, 60000);
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) { loadState(); var a = document.querySelector('#tabs button.active'); if (loaders[a.dataset.tab]) loaders[a.dataset.tab](); }
  });
})();
