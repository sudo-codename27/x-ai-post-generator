// Verifies the Cloudflare Access login token on every request.
// Fails closed: if Access is not configured, nobody gets in.

export class AuthError extends Error {
  constructor(message, status = 403) {
    super(message);
    this.status = status;
  }
}

let certCache = { domain: null, keys: null, at: 0 };

async function getKeys(teamDomain, force = false) {
  const fresh = Date.now() - certCache.at < 60 * 60 * 1000;
  if (!force && certCache.domain === teamDomain && certCache.keys && fresh) return certCache.keys;
  const res = await fetch(`https://${teamDomain}/cdn-cgi/access/certs`);
  if (!res.ok) throw new AuthError('Could not load Cloudflare Access keys', 503);
  const { keys } = await res.json();
  certCache = { domain: teamDomain, keys, at: Date.now() };
  return keys;
}

function b64urlBytes(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}

function b64urlJson(s) {
  return JSON.parse(new TextDecoder().decode(b64urlBytes(s)));
}

function readToken(request) {
  const header = request.headers.get('Cf-Access-Jwt-Assertion');
  if (header) return header;
  const cookie = request.headers.get('Cookie') || '';
  const m = cookie.match(/(?:^|;\s*)CF_Authorization=([^;]+)/);
  return m ? m[1] : null;
}

export async function authorize(request, env) {
  const url = new URL(request.url);

  // Local development only (wrangler dev on your own machine).
  if (env.DEV_BYPASS === 'true' && ['localhost', '127.0.0.1'].includes(url.hostname)) {
    return { email: 'dev@localhost' };
  }

  const team = (env.ACCESS_TEAM_DOMAIN || '').trim().replace(/^https?:\/\//, '').replace(/\/$/, '');
  const aud = (env.ACCESS_AUD || '').trim();
  const allowed = (env.ALLOWED_EMAIL || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
  if (!team || !aud || !allowed.length) {
    throw new AuthError('Login is not set up yet. Fill in ALLOWED_EMAIL, ACCESS_TEAM_DOMAIN and ACCESS_AUD in wrangler.toml, then deploy again.', 503);
  }

  const token = readToken(request);
  if (!token) throw new AuthError('Not logged in through Cloudflare Access.', 401);

  const parts = token.split('.');
  if (parts.length !== 3) throw new AuthError('Malformed login token.', 401);
  const [h, p, s] = parts;

  let header, payload;
  try {
    header = b64urlJson(h);
    payload = b64urlJson(p);
  } catch {
    throw new AuthError('Malformed login token.', 401);
  }
  if (header.alg !== 'RS256') throw new AuthError('Unexpected token algorithm.', 401);

  let keys = await getKeys(team);
  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    keys = await getKeys(team, true); // keys may have rotated
    jwk = keys.find((k) => k.kid === header.kid);
  }
  if (!jwk) throw new AuthError('Unknown signing key.', 401);

  const key = await crypto.subtle.importKey(
    'jwk',
    { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    key,
    b64urlBytes(s),
    new TextEncoder().encode(`${h}.${p}`),
  );
  if (!valid) throw new AuthError('Invalid login token signature.', 401);

  const now = Math.floor(Date.now() / 1000);
  const auds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!auds.includes(aud)) throw new AuthError('Token is for a different application.', 401);
  if (payload.iss !== `https://${team}`) throw new AuthError('Token issuer mismatch.', 401);
  if (!payload.exp || payload.exp < now) throw new AuthError('Login expired. Reload the page.', 401);
  if (payload.nbf && payload.nbf > now + 60) throw new AuthError('Token not yet valid.', 401);

  const email = String(payload.email || '').toLowerCase();
  if (!allowed.includes(email)) throw new AuthError('This account is not allowed.', 403);
  return { email };
}
