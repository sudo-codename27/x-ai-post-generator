// X Agent: Cloudflare Worker (dashboard + API + 30-minute timer)
import { authorize, AuthError } from './auth.js';
import { draftTweet, MAX_CHARS } from './ai.js';
import { checkSafety, findNever } from './safety.js';
import { INDEX_HTML, APP_JS } from './ui.js';

const PAUSED_MSG = 'Paused. Turn the master switch back on to continue.';

const DEFAULTS = {
  paused: false,
  spicy_pct: 50,
  lane_acc: 0,
  paused_at: null,
  backlog: 0, // missed drafts still to be written after a pause
  backlog_fails: 0,
  persona: { about: '', voice: '', language: 'English', topics: [], never: [], hashtags: { normal: [], spicy: [] } },
  samples: { normal: [], spicy: [] },
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cache-Control': 'no-store',
};
const CSP =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; " +
  "img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

// ---------------- helpers ----------------
const nowIso = () => new Date().toISOString();

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...SECURITY_HEADERS },
  });
}
const fail = (message, status = 400) => json({ error: message }, status);

class HttpError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

async function getSetting(env, key) {
  const row = await env.DB.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first();
  return row ? JSON.parse(row.value) : structuredClone(DEFAULTS[key]);
}

async function setSetting(env, key, value) {
  await env.DB.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  )
    .bind(key, JSON.stringify(value))
    .run();
}

async function assertRunning(env) {
  if (await getSetting(env, 'paused')) throw new HttpError(PAUSED_MSG, 423);
}

async function logRun(env, kind, lane, ok, detail) {
  await env.DB.prepare('INSERT INTO runs (at, kind, lane, ok, detail) VALUES (?, ?, ?, ?, ?)')
    .bind(nowIso(), kind, lane, ok ? 1 : 0, String(detail || '').slice(0, 500))
    .run();
}

function parseHHMM(s) {
  const [h, m] = String(s).split(':').map(Number);
  return h * 60 + (m || 0);
}

function localMinutes(env, date) {
  const offset = Number(env.TIMEZONE_OFFSET_MIN || 330);
  const d = new Date(date.getTime() + offset * 60000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

function inWindow(env, date) {
  const m = localMinutes(env, date);
  return m >= parseHHMM(env.ACTIVE_START || '10:00') && m < parseHHMM(env.ACTIVE_END || '24:00');
}

function cleanList(v, max = 50) {
  return (Array.isArray(v) ? v : [])
    .map((x) => String(x).trim())
    .filter(Boolean)
    .slice(0, max)
    .map((x) => x.slice(0, 500));
}

async function readJson(request) {
  try {
    return await request.json();
  } catch {
    throw new HttpError('Expected a JSON body');
  }
}

// ---------------- core: make one AI draft ----------------
async function nextLane(env, { advance }) {
  const pct = Number(await getSetting(env, 'spicy_pct'));
  let acc = Number(await getSetting(env, 'lane_acc')) + pct;
  let lane = 'normal';
  if (acc >= 100) {
    lane = 'spicy';
    acc -= 100;
  }
  if (advance) await setSetting(env, 'lane_acc', acc);
  return lane;
}

async function makeDraft(env, lane, kind) {
  const [persona, samples] = await Promise.all([getSetting(env, 'persona'), getSetting(env, 'samples')]);
  const { results } = await env.DB.prepare(
    "SELECT text FROM drafts WHERE lane = ? AND status IN ('pending','posted') ORDER BY id DESC LIMIT 20",
  )
    .bind(lane)
    .all();
  const recent = results.map((r) => r.text);

  let draft;
  try {
    draft = await draftTweet(env, lane, { persona, samples, recent });
  } catch (e) {
    await logRun(env, kind, lane, false, e.message);
    throw new HttpError(e.message, 502);
  }

  // Pause may have been switched on while the AI was writing.
  if (await getSetting(env, 'paused')) {
    await logRun(env, kind, lane, false, 'Paused while drafting; draft discarded');
    throw new HttpError(PAUSED_MSG, 423);
  }

  const safety = checkSafety(draft.text, lane, { never: persona.never || [], isAI: true });
  const status = safety.blocked ? 'blocked' : 'pending';
  const reason = safety.blocked ? safety.reason : null; // draftTweet keeps the text within MAX_CHARS
  const ts = nowIso();
  const row = await env.DB.prepare(
    'INSERT INTO drafts (text, lane, status, reason, model, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING *',
  )
    .bind(draft.text, lane, status, reason, draft.model, ts, ts)
    .first();
  await logRun(env, kind, lane, true, safety.blocked ? `Blocked: ${safety.reason}` : `Draft #${row.id} added to queue`);
  return row;
}

async function housekeeping(env) {
  const cutoff = new Date(Date.now() - 30 * 86400000).toISOString();
  const runsCutoff = new Date(Date.now() - 14 * 86400000).toISOString();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM drafts WHERE status IN ('rejected','blocked') AND updated_at < ?").bind(cutoff),
    env.DB.prepare('DELETE FROM runs WHERE at < ?').bind(runsCutoff),
  ]);
}

// ---------------- catch-up after a pause ----------------
// The 30-minute slots that passed during the pause, counting today's only:
// anything older would already have been removed by the midnight clear.
function missedSlots(env, pausedAt, now) {
  if (!pausedAt) return 0;
  const offset = Number(env.TIMEZONE_OFFSET_MIN || 330) * 60000;
  const midnight = Math.floor((now.getTime() + offset) / 86400000) * 86400000 - offset;
  const from = Math.max(new Date(pausedAt).getTime(), midnight);
  const slot = 30 * 60000;
  let n = 0;
  for (let t = (Math.floor((from + offset) / slot) + 1) * slot - offset; t <= now.getTime(); t += slot) {
    if (inWindow(env, new Date(t))) n++;
  }
  return n;
}

// Writes one missed draft. A draft that fails three times in a row is given up on.
async function catchUp(env) {
  if (!(await getSetting(env, 'backlog')) || (await getSetting(env, 'paused'))) return;
  const lane = await nextLane(env, { advance: true });
  let fails = 0;
  try {
    await makeDraft(env, lane, 'catch-up');
  } catch (e) {
    if (e.status === 423) return; // paused while drafting: keep it for later
    fails = (await getSetting(env, 'backlog_fails')) + 1;
  }
  await setSetting(env, 'backlog_fails', fails % 3);
  if (fails === 0 || fails >= 3) await setSetting(env, 'backlog', Math.max(0, (await getSetting(env, 'backlog')) - 1));
}

// Midnight clear: removes AI drafts from Queue and Posted, and the user's own
// tweets from Posted. The user's own tweets in the Queue stay. Skipped while
// paused, because pause keeps the queue as it is.
async function midnightClear(env) {
  await setSetting(env, 'backlog', 0); // yesterday's missed drafts are dropped
  if (await getSetting(env, 'paused')) {
    await logRun(env, 'cron', null, true, 'Midnight clear skipped: paused');
    return;
  }
  const res = await env.DB.prepare(
    "DELETE FROM drafts WHERE status = 'posted' OR (status = 'pending' AND lane IN ('normal','spicy'))",
  ).run();
  await logRun(env, 'cron', null, true, `Midnight clear: removed ${res.meta?.changes ?? 0} tweets`);
}

async function scheduledRun(env, scheduledTime) {
  const when = new Date(scheduledTime);
  if (localMinutes(env, when) === 0) return midnightClear(env);
  if (!inWindow(env, when)) return;
  // The timer fires every minute; the minutes between slots are for catching up.
  if (localMinutes(env, when) % 30 !== 0) return catchUp(env);
  await housekeeping(env);
  if (await getSetting(env, 'paused')) {
    await logRun(env, 'cron', null, true, 'Paused: skipped');
    return;
  }
  const lane = await nextLane(env, { advance: true });
  try {
    await makeDraft(env, lane, 'cron');
  } catch {
    /* already logged */
  }
}

// ---------------- API ----------------
async function getDraft(env, id) {
  const row = await env.DB.prepare('SELECT * FROM drafts WHERE id = ?').bind(id).first();
  if (!row) throw new HttpError('Draft not found', 404);
  return row;
}

async function api(request, env, path) {
  const method = request.method;

  if (path === '/api/state' && method === 'GET') {
    const [paused, backlog, spicy_pct, counts, runs] = await Promise.all([
      getSetting(env, 'paused'),
      getSetting(env, 'backlog'),
      getSetting(env, 'spicy_pct'),
      env.DB.prepare('SELECT status, COUNT(*) AS n FROM drafts GROUP BY status').all(),
      env.DB.prepare('SELECT * FROM runs ORDER BY id DESC LIMIT 1').all(),
    ]);
    return json({
      paused,
      backlog,
      spicy_pct,
      next_lane: await nextLane(env, { advance: false }),
      counts: Object.fromEntries(counts.results.map((r) => [r.status, r.n])),
      last_run: runs.results[0] || null,
      window: { start: env.ACTIVE_START || '10:00', end: env.ACTIVE_END || '24:00', offset_min: Number(env.TIMEZONE_OFFSET_MIN || 330) },
      models: { normal: env.NORMAL_MODEL, spicy: env.SPICY_MODEL },
      keys: { groq: Boolean(env.GROQ_API_KEY), openrouter: Boolean(env.OPENROUTER_API_KEY) },
      mock: env.AI_MOCK === 'true',
    });
  }

  // Master pause: always allowed.
  if (path === '/api/pause' && method === 'POST') {
    const body = await readJson(request);
    if (typeof body.paused !== 'boolean') throw new HttpError('paused must be true or false');
    const wasPaused = await getSetting(env, 'paused');
    let backlog = await getSetting(env, 'backlog');
    if (body.paused && !wasPaused) {
      await setSetting(env, 'paused_at', nowIso());
    } else if (!body.paused && wasPaused) {
      backlog = Math.min(48, backlog + missedSlots(env, await getSetting(env, 'paused_at'), new Date()));
      await setSetting(env, 'backlog', backlog);
    }
    await setSetting(env, 'paused', body.paused);
    const note = !body.paused && backlog ? ` (${backlog} missed drafts to write)` : '';
    await logRun(env, 'manual', null, true, body.paused ? 'Master switch: PAUSED' : `Master switch: RESUMED${note}`);
    return json({ paused: body.paused, backlog });
  }

  if (path === '/api/drafts' && method === 'GET') {
    const status = new URL(request.url).searchParams.get('status') || 'pending';
    const statuses = status === 'archive' ? ['rejected', 'blocked'] : [status];
    if (!statuses.every((s) => ['pending', 'posted', 'rejected', 'blocked'].includes(s))) throw new HttpError('Bad status');
    const q = statuses.map(() => '?').join(',');
    const order = status === 'posted' ? 'posted_at DESC' : status === 'pending' ? 'id ASC' : 'updated_at DESC';
    const { results } = await env.DB.prepare(`SELECT * FROM drafts WHERE status IN (${q}) ORDER BY ${order} LIMIT 300`)
      .bind(...statuses)
      .all();
    return json(results);
  }

  // Write your own draft
  if (path === '/api/drafts' && method === 'POST') {
    await assertRunning(env);
    const { text } = await readJson(request);
    const t = String(text || '').trim();
    if (!t) throw new HttpError('Write something first');
    if (t.length > MAX_CHARS) throw new HttpError(`Over ${MAX_CHARS} characters`);
    const safety = checkSafety(t, 'mine');
    if (safety.blocked) throw new HttpError(safety.reason, 422);
    const ts = nowIso();
    const row = await env.DB.prepare(
      "INSERT INTO drafts (text, lane, status, created_at, updated_at) VALUES (?, 'mine', 'pending', ?, ?) RETURNING *",
    )
      .bind(t, ts, ts)
      .first();
    return json(row, 201);
  }

  // Generate an AI draft now
  if (path === '/api/generate' && method === 'POST') {
    await assertRunning(env);
    const { lane } = await readJson(request);
    if (!['normal', 'spicy'].includes(lane)) throw new HttpError('lane must be normal or spicy');
    return json(await makeDraft(env, lane, 'manual'), 201);
  }

  // Blocked & rejected: clear the whole list
  if (path === '/api/archive/clear' && method === 'POST') {
    await assertRunning(env);
    const res = await env.DB.prepare("DELETE FROM drafts WHERE status IN ('rejected','blocked')").run();
    return json({ removed: res.meta?.changes ?? 0 });
  }

  const m = path.match(/^\/api\/drafts\/(\d+)(?:\/(post|reject|restore))?$/);
  if (m) {
    const id = Number(m[1]);
    const action = m[2];
    await assertRunning(env);
    const d = await getDraft(env, id);
    const ts = nowIso();

    // Blocked & rejected: delete one
    if (!action && method === 'DELETE') {
      if (!['rejected', 'blocked'].includes(d.status)) throw new HttpError('Only blocked or rejected drafts can be deleted');
      await env.DB.prepare('DELETE FROM drafts WHERE id = ?').bind(id).run();
      return json({ ok: true });
    }

    if (!action && method === 'PUT') {
      if (d.status !== 'pending') throw new HttpError('Only drafts in the queue can be edited');
      const t = String((await readJson(request)).text || '').trim();
      if (!t) throw new HttpError('Draft cannot be empty');
      if (t.length > MAX_CHARS) throw new HttpError(`Over ${MAX_CHARS} characters`);
      const safety = checkSafety(t, d.lane === 'spicy' ? 'spicy' : 'mine');
      if (safety.blocked) throw new HttpError(safety.reason, 422);
      return json(
        await env.DB.prepare('UPDATE drafts SET text = ?, reason = NULL, updated_at = ? WHERE id = ? RETURNING *')
          .bind(t, ts, id)
          .first(),
      );
    }
    if (action === 'post' && method === 'POST') {
      if (d.status !== 'pending') throw new HttpError('Only drafts in the queue can be posted');
      if (d.text.length > MAX_CHARS) throw new HttpError(`Over ${MAX_CHARS} characters: edit first`);
      return json(
        await env.DB.prepare("UPDATE drafts SET status = 'posted', posted_at = ?, updated_at = ? WHERE id = ? RETURNING *")
          .bind(ts, ts, id)
          .first(),
      );
    }
    if (action === 'reject' && method === 'POST') {
      if (d.status !== 'pending') throw new HttpError('Only drafts in the queue can be rejected');
      return json(
        await env.DB.prepare("UPDATE drafts SET status = 'rejected', updated_at = ? WHERE id = ? RETURNING *").bind(ts, id).first(),
      );
    }
    if (action === 'restore' && method === 'POST') {
      if (!['posted', 'rejected'].includes(d.status)) throw new HttpError('Blocked drafts cannot be restored');
      return json(
        await env.DB.prepare("UPDATE drafts SET status = 'pending', posted_at = NULL, updated_at = ? WHERE id = ? RETURNING *")
          .bind(ts, id)
          .first(),
      );
    }
  }

  // Serve images from R2
  if (path.startsWith('/images/') && method === 'GET') {
    const key = path.slice(8);
    if (!key || key.includes('/')) throw new HttpError('Not found', 404);
    const obj = await env.IMAGES.get(key);
    if (!obj) throw new HttpError('Not found', 404);
    return new Response(obj.body, {
      headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=31536000, immutable' },
    });
  }

  // Upload the cover or a wallpaper (wallpaper: phones, wallpaper_wide: computers) to R2, purging the old one
  if (path === '/api/upload-image' && method === 'PUT') {
    const type = new URL(request.url).searchParams.get('type');
    if (!['cover', 'wallpaper', 'wallpaper_wide'].includes(type)) throw new HttpError('type must be cover, wallpaper or wallpaper_wide', 400);
    const buf = await request.arrayBuffer();
    if (buf.byteLength > 600000) throw new HttpError('Image too large (max 600 KB after crop)', 413);
    const key = `${type}-${Date.now()}.jpg`;
    const newUrl = `/images/${key}`;
    await env.IMAGES.put(key, buf, { httpMetadata: { contentType: 'image/jpeg' } });
    const persona = await getSetting(env, 'persona');
    persona[type] = newUrl;
    await setSetting(env, 'persona', persona);
    // Purge by prefix, not by the saved URL: Remove clears the URL but leaves the file.
    const { objects } = await env.IMAGES.list({ prefix: `${type}-` });
    const old = objects.map((o) => o.key).filter((k) => k !== key);
    if (old.length) await env.IMAGES.delete(old);
    return json({ url: newUrl });
  }

  // Settings: editable while paused (configuration, not operation)
  if (path === '/api/settings' && method === 'GET') {
    const [persona, samples, spicy_pct] = await Promise.all([
      getSetting(env, 'persona'),
      getSetting(env, 'samples'),
      getSetting(env, 'spicy_pct'),
    ]);
    return json({ persona, samples, spicy_pct });
  }
  if (path === '/api/settings' && method === 'PUT') {
    const body = await readJson(request);
    if (body.persona) {
      const p = body.persona;
      await setSetting(env, 'persona', {
        about: String(p.about || '').slice(0, 1000),
        voice: String(p.voice || '').slice(0, 1000),
        language: String(p.language || 'English').slice(0, 50),
        topics: cleanList(p.topics, 30),
        never: cleanList(p.never, 100),
        // Inspiration only: the AI is told not to put these in the tweet.
        hashtags: {
          normal: cleanList(p.hashtags?.normal, 50).map((h) => h.slice(0, 60)),
          spicy: cleanList(p.hashtags?.spicy, 50).map((h) => h.slice(0, 60)),
        },
        // R2 image URLs (set by /api/upload-image, not by this endpoint directly)
        cover: String(p.cover || '').startsWith('/images/') ? String(p.cover).slice(0, 200) : '',
        wallpaper: String(p.wallpaper || '').startsWith('/images/') ? String(p.wallpaper).slice(0, 200) : '',
        wallpaper_wide: String(p.wallpaper_wide || '').startsWith('/images/') ? String(p.wallpaper_wide).slice(0, 200) : '',
      });
    }
    if (body.samples) {
      await setSetting(env, 'samples', {
        normal: cleanList(body.samples.normal, 30),
        spicy: cleanList(body.samples.spicy, 30),
      });
    }
    if (body.spicy_pct !== undefined) {
      const pct = Math.round(Number(body.spicy_pct) / 10) * 10;
      if (!(pct >= 0 && pct <= 100)) throw new HttpError('spicy_pct must be 0–100');
      await setSetting(env, 'spicy_pct', pct);
    }
    // Tell the dashboard which saved entries the never-list will keep out of drafts.
    const [persona, samples] = await Promise.all([getSetting(env, 'persona'), getSetting(env, 'samples')]);
    const skipped = [persona.topics, persona.hashtags?.normal, persona.hashtags?.spicy, samples.normal, samples.spicy]
      .flatMap((list) => list || [])
      .filter((t) => findNever(t, persona.never));
    return json({ ok: true, skipped });
  }

  if (path === '/api/runs' && method === 'GET') {
    const { results } = await env.DB.prepare('SELECT * FROM runs ORDER BY id DESC LIMIT 100').all();
    return json(results);
  }

  throw new HttpError('Not found', 404);
}

// ---------------- entry points ----------------
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      await authorize(request, env);
    } catch (e) {
      const status = e instanceof AuthError ? e.status : 500;
      if (url.pathname.startsWith('/api/')) return fail(e.message, status);
      return new Response(`X Agent: ${e.message}`, {
        status,
        headers: { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS },
      });
    }

    if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      return new Response(INDEX_HTML, {
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': CSP, ...SECURITY_HEADERS },
      });
    }
    if (request.method === 'GET' && url.pathname === '/app.js') {
      return new Response(APP_JS, {
        headers: { 'Content-Type': 'text/javascript; charset=utf-8', ...SECURITY_HEADERS },
      });
    }

    if (url.pathname.startsWith('/images/')) {
      try {
        return await api(request, env, url.pathname);
      } catch (e) {
        return fail(e.message, e instanceof HttpError ? e.status : 500);
      }
    }

    if (url.pathname.startsWith('/api/')) {
      // CSRF guard: state-changing requests must be same-origin.
      if (request.method !== 'GET') {
        const origin = request.headers.get('Origin');
        if (origin && origin !== url.origin) return fail('Cross-origin request refused', 403);
        const ct = request.headers.get('Content-Type') || '';
        const isImageUpload = url.pathname === '/api/upload-image' && ct.startsWith('image/');
        if (!isImageUpload && !ct.includes('application/json')) {
          return fail('Content-Type must be application/json', 415);
        }
      }
      try {
        return await api(request, env, url.pathname);
      } catch (e) {
        return fail(e.message, e instanceof HttpError ? e.status : 500);
      }
    }
    return new Response('Not found', { status: 404, headers: SECURITY_HEADERS });
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(scheduledRun(env, event.scheduledTime));
  },
};
