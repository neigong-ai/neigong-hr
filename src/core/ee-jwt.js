import { createPublicKey, createVerify } from 'node:crypto';

/**
 * Pure Node.js RS256 JWKS verifier for DSH-NeiGong outbound `ee_jwt` tokens.
 * Follows platform/docs/ee-jwt.md strictly:
 * 1. Only accepts alg === 'RS256'
 * 2. Fetches public keys from `${issuer}/.well-known/jwks.json` by header `kid` (with 5-min cache + miss refresh)
 * 3. Validates `exp` and `nbf` (with small 30s clock skew tolerance)
 * 4. Validates `iss` === configured issuer AND `aud` === configured audience
 */

const JWKS_CACHE_TTL_MS = 5 * 60 * 1000;
const jwksCache = new Map(); // issuer -> { fetchedAt, keysByKid: Map<kid, KeyObject> }

function b64urlToBuf(str) {
  const s = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
  const pad = s.length % 4 ? '='.repeat(4 - (s.length % 4)) : '';
  return Buffer.from(s + pad, 'base64');
}

export async function loadEeJwtConfig(pool) {
  const envIssuer = String(process.env.NEIGONG_EE_ISSUER || '').trim().replace(/\/+$/, '');
  const envAudience = String(process.env.NEIGONG_EE_AUDIENCE || 'neigong-hr').trim();
  const envHeader = String(process.env.NEIGONG_EE_HEADER || 'authorization').trim().toLowerCase();

  let dbCfg = {};
  if (pool) {
    try {
      const { rows } = await pool.query(
        `SELECT value_json FROM public.hr_runtime_settings WHERE key = 'neigong_ee_jwt' LIMIT 1`,
      );
      if (rows[0]?.value_json) dbCfg = rows[0].value_json;
    } catch {
      // ignore if table not initialized yet
    }
  }

  const issuer = String(dbCfg.issuer ?? envIssuer ?? '').trim().replace(/\/+$/, '');
  const audience = String(dbCfg.audience || envAudience || 'neigong-hr').trim();
  const headerName = String(dbCfg.header_name || envHeader || 'authorization').trim().toLowerCase();
  const enabled = dbCfg.enabled !== undefined ? Boolean(dbCfg.enabled && issuer) : Boolean(issuer);

  return {
    enabled,
    issuer,
    audience,
    header_name: headerName,
    jwks_url: issuer ? `${issuer}/.well-known/jwks.json` : '',
  };
}

export async function saveEeJwtConfig(pool, { enabled, issuer, audience, header_name }) {
  const cur = await loadEeJwtConfig(pool);
  const nextIssuer = String(issuer ?? cur.issuer ?? '').trim().replace(/\/+$/, '');
  const next = {
    enabled: enabled !== undefined ? Boolean(enabled) : Boolean(nextIssuer),
    issuer: nextIssuer,
    audience: String(audience || cur.audience || 'neigong-hr').trim(),
    header_name: String(header_name || cur.header_name || 'authorization').trim().toLowerCase(),
  };
  await pool.query(
    `INSERT INTO public.hr_runtime_settings (key, value_json, updated_at)
     VALUES ('neigong_ee_jwt', $1::jsonb, now())
     ON CONFLICT (key) DO UPDATE SET value_json = EXCLUDED.value_json, updated_at = now()`,
    [JSON.stringify(next)],
  );
  jwksCache.delete(nextIssuer);
  return loadEeJwtConfig(pool);
}

async function fetchJwks(issuer, force = false) {
  const cached = jwksCache.get(issuer);
  if (!force && cached && Date.now() - cached.fetchedAt < JWKS_CACHE_TTL_MS) {
    return cached.keysByKid;
  }
  const jwksUrl = `${issuer}/.well-known/jwks.json`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(jwksUrl, { headers: { accept: 'application/json' }, signal: ctrl.signal });
    if (!res.ok) throw new Error(`JWKS HTTP ${res.status}`);
    const body = await res.json();
    const keysByKid = new Map();
    for (const jwk of body?.keys || []) {
      if (!jwk || jwk.kty !== 'RSA') continue;
      const pubKey = createPublicKey({ key: jwk, format: 'jwk' });
      const kid = String(jwk.kid || '__default__');
      keysByKid.set(kid, pubKey);
    }
    if (!keysByKid.size) throw new Error('JWKS 未包含有效的 RSA 公钥');
    jwksCache.set(issuer, { fetchedAt: Date.now(), keysByKid });
    return keysByKid;
  } finally {
    clearTimeout(timer);
  }
}

export async function testEeJwtIssuer(issuer) {
  const clean = String(issuer || '').trim().replace(/\/+$/, '');
  if (!clean) return { reachable: false, error: '请填写内功台访问地址（NEIGONG_EE_ISSUER）' };
  const started = Date.now();
  try {
    const keys = await fetchJwks(clean, true);
    return {
      reachable: true,
      latency_ms: Date.now() - started,
      jwks_url: `${clean}/.well-known/jwks.json`,
      key_count: keys.size,
      kids: [...keys.keys()],
    };
  } catch (err) {
    return {
      reachable: false,
      latency_ms: Date.now() - started,
      jwks_url: `${clean}/.well-known/jwks.json`,
      error: err.message,
    };
  }
}

export function extractEeJwtCandidate(req, headerName = 'authorization') {
  const target = String(headerName || 'authorization').toLowerCase();
  const raw = String(req.headers?.[target] || '').trim();
  if (!raw) return '';
  if (target === 'authorization') {
    const m = /^Bearer\s+([^\s]+)$/i.exec(raw);
    return m ? m[1] : '';
  }
  return /^Bearer\s+([^\s]+)$/i.test(raw) ? raw.replace(/^Bearer\s+/i, '').trim() : raw;
}

export function looksLikeJwt(token) {
  return typeof token === 'string' && token.split('.').length === 3 && token.length > 40;
}

export async function verifyEeJwt(token, cfg) {
  if (!cfg?.enabled || !cfg?.issuer) {
    throw Object.assign(new Error('未启用内功台 ee_jwt 验签'), { status: 401 });
  }
  const parts = String(token || '').split('.');
  if (parts.length !== 3) {
    throw Object.assign(new Error('ee_jwt 令牌格式无效'), { status: 401 });
  }
  let header;
  let payload;
  try {
    header = JSON.parse(b64urlToBuf(parts[0]).toString('utf8'));
    payload = JSON.parse(b64urlToBuf(parts[1]).toString('utf8'));
  } catch {
    throw Object.assign(new Error('ee_jwt 载荷解析失败'), { status: 401 });
  }

  if (header.alg !== 'RS256') {
    throw Object.assign(new Error(`拒绝非 RS256 算法的 ee_jwt（${header.alg || 'none'}）`), { status: 401 });
  }

  const kid = String(header.kid || '__default__');
  let keys = await fetchJwks(cfg.issuer, false);
  let pubKey = keys.get(kid) || (keys.size === 1 && !header.kid ? [...keys.values()][0] : null);
  if (!pubKey) {
    keys = await fetchJwks(cfg.issuer, true);
    pubKey = keys.get(kid) || (keys.size === 1 && !header.kid ? [...keys.values()][0] : null);
  }
  if (!pubKey) {
    throw Object.assign(new Error(`JWKS 中未找到对应签名公钥 kid=${kid}`), { status: 401 });
  }

  const verifier = createVerify('RSA-SHA256');
  verifier.update(`${parts[0]}.${parts[1]}`);
  verifier.end();
  const sigBuf = b64urlToBuf(parts[2]);
  if (!verifier.verify(pubKey, sigBuf)) {
    throw Object.assign(new Error('ee_jwt 签名校验失败'), { status: 401 });
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp + 30 < nowSec) {
    throw Object.assign(new Error('ee_jwt 已过期'), { status: 401 });
  }
  if (typeof payload.nbf === 'number' && payload.nbf - 30 > nowSec) {
    throw Object.assign(new Error('ee_jwt 尚未生效'), { status: 401 });
  }

  const tokenIss = String(payload.iss || '').replace(/\/+$/, '');
  if (tokenIss !== cfg.issuer) {
    throw Object.assign(new Error(`ee_jwt iss 不匹配（期望 ${cfg.issuer}，实际 ${tokenIss}）`), { status: 401 });
  }

  const audList = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!audList.includes(cfg.audience)) {
    throw Object.assign(new Error(`ee_jwt aud 不匹配（期望 ${cfg.audience}）`), { status: 401 });
  }

  return payload;
}
