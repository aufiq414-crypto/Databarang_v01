const crypto = require('crypto');

const READ_ACTIONS = new Set(['getInitialData']);
const WRITE_ACTIONS = new Set([
  'updateSettings', 'updateIncomingItem', 'saveBonItem', 'toggleUrgentItem',
  'deleteIncomingItem', 'deleteBonItem', 'saveIncomingBatch', 'addIncomingItem',
  'importMasterBatch', 'deleteMasterItem', 'clearMasterDb', 'deleteIncomingByFilter',
  'undoBatch', 'clearHistoryField', 'upsertMasterItem'
]);
const ALL_ACTIONS = new Set([...READ_ACTIONS, ...WRITE_ACTIONS]);
const COOKIE_NAME = 'ctgd_session';
const SESSION_TTL_SECONDS = 60 * 60 * 12;

function b64url(value) {
  return Buffer.from(value).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}
function sign(value, secret) {
  return crypto.createHmac('sha256', secret).update(value).digest('base64url');
}
function issueSession(user, role, secret) {
  const payload = b64url(JSON.stringify({
    sub: user, role, exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS
  }));
  return payload + '.' + sign(payload, secret);
}
function readSession(token, secret) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const expected = Buffer.from(sign(parts[0], secret));
  const actual = Buffer.from(parts[1]);
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) return null;
  try {
    const data = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    if (!data.sub || !['admin', 'visitor'].includes(data.role) || data.exp < Math.floor(Date.now() / 1000)) return null;
    return data;
  } catch (_) { return null; }
}
function parseCookies(header) {
  const cookies = {};
  String(header || '').split(';').forEach(v => {
    const i = v.indexOf('=');
    if (i < 0) return;
    const key = v.slice(0, i).trim();
    const raw = v.slice(i + 1).trim();
    try { cookies[key] = decodeURIComponent(raw); }
    catch (_) { cookies[key] = ''; }
  });
  return cookies;
}
function send(res, status, data, cookie) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  if (cookie !== undefined) res.setHeader('Set-Cookie', cookie);
  res.status(status).json(data);
}
function sessionCookie(token, maxAge = SESSION_TTL_SECONDS) {
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAge}`;
}
function clearCookie() {
  return `${COOKIE_NAME}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`;
}

module.exports = async function handler(req, res) {
  const sessionSecret = process.env.SESSION_SECRET;
  const sharedSecret = process.env.APPS_SCRIPT_SHARED_SECRET;
  const gasUrl = process.env.APPS_SCRIPT_URL;
  if (!sessionSecret || !sharedSecret || !gasUrl) {
    return send(res, 500, { ok: false, error: 'Konfigurasi server belum lengkap. Hubungi administrator.' });
  }
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return send(res, 405, { ok: false, error: 'Method tidak diizinkan.' });
  }
  const origin = req.headers.origin;
  if (origin) {
    try {
      if (new URL(origin).host !== req.headers.host) return send(res, 403, { ok: false, error: 'Origin tidak diizinkan.' });
    } catch (_) { return send(res, 403, { ok: false, error: 'Origin tidak valid.' }); }
  }

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch (_) { return send(res, 400, { ok: false, error: 'JSON tidak valid.' }); }
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return send(res, 400, { ok: false, error: 'Permintaan tidak valid.' });
  const action = body.action;
  const args = Array.isArray(body.args) ? body.args : [];
  const cookies = parseCookies(req.headers.cookie);
  const current = readSession(cookies[COOKIE_NAME], sessionSecret);

  if (action === 'login') {
    const username = String(args[0] || '').trim().toLowerCase();
    const password = String(args[1] || '');
    let admins;
    try { admins = JSON.parse(process.env.ADMIN_USERS_JSON || '[]'); }
    catch (_) { return send(res, 500, { ok: false, error: 'Konfigurasi akun admin tidak valid.' }); }
    const found = Array.isArray(admins) ? admins.find(a => String(a.username || '').toLowerCase() === username) : null;
    const supplied = Buffer.from(password);
    const stored = Buffer.from(String(found && found.password || '\u0000'));
    const valid = Boolean(found && supplied.length === stored.length && crypto.timingSafeEqual(supplied, stored));
    if (!valid) return send(res, 401, { ok: false, error: 'Username atau password salah.' });
    const token = issueSession(username, 'admin', sessionSecret);
    return send(res, 200, { ok: true, session: { role: 'admin', username, label: String(found.label || username) } }, sessionCookie(token));
  }

  if (action === 'visitor') {
    const token = issueSession('visitor', 'visitor', sessionSecret);
    return send(res, 200, { ok: true, session: { role: 'visitor', username: 'visitor', label: 'Visitor' } }, sessionCookie(token));
  }
  if (action === 'logout') return send(res, 200, { ok: true }, clearCookie());
  if (action === 'session') {
    if (!current) return send(res, 200, { ok: true, session: null });
    return send(res, 200, { ok: true, session: { role: current.role, username: current.sub, label: current.role === 'admin' ? current.sub : 'Visitor' } });
  }
  if (!current) return send(res, 401, { ok: false, error: 'Sesi berakhir. Silakan login kembali.' });
  if (typeof action !== 'string' || !ALL_ACTIONS.has(action)) return send(res, 400, { ok: false, error: 'Aksi tidak dikenal.' });
  if (WRITE_ACTIONS.has(action) && current.role !== 'admin') return send(res, 403, { ok: false, error: 'Akses admin diperlukan untuk mengubah data.' });
  if (args.length > 3) return send(res, 400, { ok: false, error: 'Jumlah parameter tidak valid.' });

  try {
    const upstream = await fetch(gasUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, args, bridgeKey: sharedSecret }),
      redirect: 'follow'
    });
    const text = await upstream.text();
    let result;
    try { result = JSON.parse(text); }
    catch (_) { throw new Error('Backend Google Apps Script mengembalikan respons yang tidak valid. Pastikan deployment Web App sudah benar.'); }
    if (!upstream.ok || !result || result.ok !== true) {
      return send(res, upstream.status >= 400 ? upstream.status : 502, { ok: false, error: result && result.error || 'Backend gagal memproses permintaan.' });
    }
    return send(res, 200, { ok: true, data: result.data });
  } catch (error) {
    return send(res, 502, { ok: false, error: error.message || 'Tidak dapat terhubung ke backend Google Sheets.' });
  }
};
