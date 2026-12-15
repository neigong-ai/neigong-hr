export function sendJson(res, status, payload) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

export const ok = (res, data = null, message = '操作成功', status = 200) =>
  sendJson(res, status, { success: true, message, data });

export const fail = (res, status, message) =>
  sendJson(res, status, { success: false, message, data: null });

export async function readJsonBody(req, maxBytes = 8 * 1024 * 1024) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > maxBytes) {
      throw Object.assign(new Error('请求体过大'), { status: 413 });
    }
  }
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw Object.assign(new Error('JSON 请求格式无效'), { status: 422 });
  }
}

export function maskPhone(val) {
  const s = String(val || '').trim();
  if (!s) return '';
  return s.length >= 7 ? `${s.slice(0, 3)}****${s.slice(-4)}` : '****';
}

export function maskIdCard(val) {
  const s = String(val || '').trim();
  if (!s) return '';
  return s.length >= 10 ? `${s.slice(0, 6)}${'*'.repeat(Math.max(4, s.length - 10))}${s.slice(-4)}` : '********';
}

export function maskSalaryBand(val) {
  const n = Number(val || 0);
  if (!Number.isFinite(n) || n <= 0) return '—';
  // Display privacy-safe K-band instead of raw exact base salary in roster list
  const low = Math.floor(n / 5000) * 5;
  return `¥${low}k–${low + 5}k（受控脱敏）`;
}
