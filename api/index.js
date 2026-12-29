const store = require('../lib/supabase-store');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return store.send(res, 405, { ok: false, error: 'Method tidak diizinkan.' });
  }

  const origin = req.headers.origin;
  if (origin) {
    try {
      if (new URL(origin).host !== req.headers.host) {
        return store.send(res, 403, { ok: false, error: 'Origin tidak diizinkan.' });
      }
    } catch (_) {
      return store.send(res, 403, { ok: false, error: 'Origin tidak valid.' });
    }
  }

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); }
    catch (_) { return store.send(res, 400, { ok: false, error: 'JSON tidak valid.' }); }
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return store.send(res, 400, { ok: false, error: 'Permintaan tidak valid.' });
  }

  const action = body.action;
  const args = Array.isArray(body.args) ? body.args : [];
  if (typeof action !== 'string' || args.length > 3) {
    return store.send(res, 400, { ok: false, error: 'Permintaan tidak valid.' });
  }

  try {
    if (action === 'login') {
      const email = String(args[0] || '').trim().toLowerCase();
      const password = String(args[1] || '');
      if (!email || !password) return store.send(res, 400, { ok: false, error: 'Email dan password wajib diisi.' });
      const auth = await store.authRequest('token?grant_type=password', { email: email, password: password });
      const profile = await store.profileFor(auth.user, auth.access_token);
      const cookies = [
        store.cookie(store.ACCESS_COOKIE, auth.access_token, Math.max(60, Number(auth.expires_in) || 3600)),
        store.cookie(store.REFRESH_COOKIE, auth.refresh_token, 2592000)
      ];
      return store.send(res, 200, { ok: true, session: store.sessionPayload({ user: auth.user, profile: profile }) }, cookies);
    }

    if (action === 'visitor') {
      const auth = await store.authRequest('signup', {});
      const profile = await store.profileFor(auth.user, auth.access_token);
      const cookies = [
        store.cookie(store.ACCESS_COOKIE, auth.access_token, Math.max(60, Number(auth.expires_in) || 3600)),
        store.cookie(store.REFRESH_COOKIE, auth.refresh_token, 2592000)
      ];
      return store.send(res, 200, { ok: true, session: store.sessionPayload({ user: auth.user, profile: profile }) }, cookies);
    }

    if (action === 'logout') {
      const jar = store.parseCookies(req.headers.cookie);
      const access = jar[store.ACCESS_COOKIE];
      if (access) {
        try { await store.authRequest('logout', {}, access); } catch (_) {}
      }
      return store.send(res, 200, { ok: true }, store.clearCookies());
    }

    const session = await store.resolveSession(req, res);
    if (action === 'session') {
      return store.send(res, 200, { ok: true, session: session ? store.sessionPayload(session) : null });
    }
    if (!session) {
      return store.send(res, 401, { ok: false, error: 'Sesi berakhir. Silakan login kembali.' });
    }
    if (action === 'manageUsers') {
      const data = await store.manageUsers(String(args[0] || ''), args[1] || {}, session);
      return store.send(res, 200, { ok: true, data: data });
    }

    const data = await store.doAction(action, args, session);
    return store.send(res, 200, { ok: true, data: data });
  } catch (error) {
    const status = Number(error && error.status) || 500;
    const message = status >= 500 ? 'Server gagal memproses permintaan. Periksa konfigurasi Supabase.' : (error.message || 'Permintaan gagal.');
    return store.send(res, status, { ok: false, error: message });
  }
};
