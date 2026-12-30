const crypto = require('crypto');
const VISITOR_COOKIE = 'ctgd_visitor';
const BASE_URL = (process.env.SUPABASE_URL || 'https://wzlpqmxknvwlpnrkbjyy.supabase.co').replace(/\/+$/, '');
const API_KEY = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || 'sb_publishable__8pUCnt0B6AKRFHF5iO2bQ_L28P32Qp';
const ACCESS_COOKIE = 'ctgd_sb_access';
const REFRESH_COOKIE = 'ctgd_sb_refresh';

function send(res, status, body, cookies) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  if (cookies && cookies.length) res.setHeader('Set-Cookie', cookies);
  return res.status(status).json(body);
}
function cookie(name, value, age) {
  return name + '=' + encodeURIComponent(value || '') + '; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=' + age;
}
function clearCookies() { return [cookie(ACCESS_COOKIE, '', 0), cookie(REFRESH_COOKIE, '', 0), cookie(VISITOR_COOKIE, '', 0)]; }
function visitorSecret() { return process.env.SESSION_SECRET || serviceKey(); }
function signVisitorPayload(payload) { return crypto.createHmac('sha256', visitorSecret()).update(payload).digest('hex'); }
function createVisitorSession() {
  const payload = Date.now().toString() + '.' + crypto.randomBytes(24).toString('hex');
  const token = payload + '.' + signVisitorPayload(payload);
  return {
    session: {
      user: { id: 'visitor', email: null, is_anonymous: true },
      profile: { user_id: 'visitor', username: 'visitor', display_name: 'Visitor', role: 'visitor', is_active: true },
      access: serviceKey(), visitor: true
    },
    cookies: [cookie(VISITOR_COOKIE, token, 28800)]
  };
}
function verifyVisitorSession(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return false;
  const payload = parts[0] + '.' + parts[1];
  const issuedAt = Number(parts[0]);
  if (!Number.isFinite(issuedAt) || Date.now() - issuedAt < 0 || Date.now() - issuedAt > 28800000) return false;
  try {
    const expected = Buffer.from(signVisitorPayload(payload), 'hex');
    const supplied = Buffer.from(parts[2], 'hex');
    return expected.length === supplied.length && crypto.timingSafeEqual(expected, supplied);
  } catch (_) { return false; }
}
function parseCookies(header) {
  const out = {};
  String(header || '').split(';').forEach(function (part) {
    const i = part.indexOf('=');
    if (i < 0) return;
    try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch (_) {}
  });
  return out;
}
async function parseResponse(response) {
  const raw = await response.text();
  let data = {};
  try { data = raw ? JSON.parse(raw) : {}; } catch (_) { data = { message: raw }; }
  if (!response.ok) {
    const e = new Error(data.msg || data.message || data.error_description || data.error || 'Permintaan Supabase gagal.');
    e.status = response.status;
    throw e;
  }
  return data;
}
async function authRequest(path, body, token) {
  const headers = { apikey: API_KEY, 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  return parseResponse(await fetch(BASE_URL + '/auth/v1/' + path, { method: 'POST', headers, body: JSON.stringify(body || {}) }));
}
async function getUser(token) {
  return parseResponse(await fetch(BASE_URL + '/auth/v1/user', {
    headers: { apikey: API_KEY, Authorization: 'Bearer ' + token }, cache: 'no-store'
  }));
}
async function db(path, token, options) {
  options = options || {};
  const headers = { apikey: API_KEY, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
  if (options.prefer) headers.Prefer = options.prefer;
  const response = await fetch(BASE_URL + '/rest/v1/' + path, {
    method: options.method || 'GET', headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body), cache: 'no-store'
  });
  if (response.status === 204) return null;
  return parseResponse(response);
}
async function profileFor(user, token) {
  // Supabase anonymous users receive a transient Auth identity but do not need
  // a manually provisioned profiles row or a pre-created visitor account.
  if (user && user.is_anonymous) {
    return { user_id: user.id, username: 'visitor', display_name: 'Visitor', role: 'visitor', is_active: true };
  }
  const rows = await db('profiles?select=user_id,username,display_name,role,is_active&user_id=eq.' + encodeURIComponent(user.id) + '&limit=1', token);
  if (rows && rows[0]) {
    if (rows[0].is_active === false) { const e = new Error('Akun ini sedang dinonaktifkan. Hubungi Superadmin.'); e.status = 403; throw e; }
    return rows[0];
  }
  throw new Error('Profil pengguna belum tersedia. Silakan hubungi Superadmin.');
}
async function resolveSession(req, res) {
  const jar = parseCookies(req.headers.cookie);
  if (verifyVisitorSession(jar[VISITOR_COOKIE])) {
    return {
      user: { id: 'visitor', email: null, is_anonymous: true },
      profile: { user_id: 'visitor', username: 'visitor', display_name: 'Visitor', role: 'visitor', is_active: true },
      access: serviceKey(), visitor: true
    };
  }
  let access = jar[ACCESS_COOKIE] || '';
  let refresh = jar[REFRESH_COOKIE] || '';
  let user = null;
  let refreshedCookies = null;
  if (access) { try { user = await getUser(access); } catch (_) {} }
  if (!user && refresh) {
    try {
      const renewed = await authRequest('token?grant_type=refresh_token', { refresh_token: refresh });
      access = renewed.access_token;
      refresh = renewed.refresh_token || refresh;
      user = renewed.user;
      refreshedCookies = [
        cookie(ACCESS_COOKIE, access, Math.max(60, Number(renewed.expires_in) || 3600)),
        cookie(REFRESH_COOKIE, refresh, 2592000)
      ];
    } catch (_) { access = ''; refresh = ''; }
  }
  if (!user || !access) return null;
  const profile = await profileFor(user, access);
  if (refreshedCookies) res.setHeader('Set-Cookie', refreshedCookies);
  return { user: user, profile: profile, access: access };
}
function sessionPayload(session) {
  const p = session.profile;
  return {
    id: session.user.id, email: session.user.email || null,
    role: p.role, username: p.username || session.user.email || 'visitor',
    label: p.display_name || p.username || (p.role === 'visitor' ? 'Visitor' : session.user.email || ''),
  };
}
function uid(prefix) { return prefix + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8); }
function num(v) { return Number.isFinite(Number(v)) ? Number(v) : 0; }
function normCode(v) { return String(v || '').trim().replace(/^'+/, '').replace(/\s+/g, '').toUpperCase(); }

async function fetchAllRows(path, token, pageSize) {
  const size = Math.max(100, Number(pageSize) || 1000);
  const all = [];
  let offset = 0;
  while (true) {
    const page = await db(path + '&limit=' + size + '&offset=' + offset, token);
    if (Array.isArray(page)) all.push.apply(all, page);
    if (!Array.isArray(page) || page.length < size) break;
    offset += size;
  }
  return all;
}

async function loadInitialData(token) {
  const results = await Promise.all([
    fetchAllRows('data_masuk?select=*&order=created_at_ms.asc,id.asc', token, 1000),
    fetchAllRows('data_bon?select=*&order=created_at_ms.asc,id_bon.asc', token, 1000),
    Promise.resolve([]),
    fetchAllRows('riwayat_input?select=*&order=last_used_ms.desc,id.asc', token, 1000),
    db('log_aktivitas?select=*&order=created_at_ms.desc&limit=150', token),
    db('pengaturan?select=key,value', token)
  ]);
  const bonMap = {};
  (results[1] || []).forEach(function (b) {
    if (!bonMap[b.id_masuk]) bonMap[b.id_masuk] = [];
    bonMap[b.id_masuk].push({
      id: b.id_bon, tglBon: b.tgl_bon, jmlBon: num(b.jml_bon), stasiun: b.stasiun,
      penerima: b.penerima, diberikan: b.diberikan, proses: b.proses, createdAt: num(b.created_at_ms)
    });
  });
  const items = (results[0] || []).map(function (r) {
    return {
      id: r.id, monthKey: r.month_key, tgl: r.tgl, supplier: r.supplier, kodeBarang: r.kode_barang,
      namaBarang: r.nama_barang, keterangan: r.keterangan, qty: num(r.qty), satuan: r.satuan,
      nosp: r.nosp, no: r.no, stasiun: r.stasiun, tggJawab: r.tgg_jawab, isUrgent: !!r.is_urgent,
      matchStatus: r.match_status, originalKode: r.original_kode, originalNama: r.original_nama,
      batchId: r.batch_id, createdAt: num(r.created_at_ms), updatedAt: num(r.updated_at_ms), bons: bonMap[r.id] || []
    };
  });
  const masterDb = (results[2] || []).map(function (r) {
    return { id: r.id, kodeBarang: r.kode_barang, namaBarang: r.nama_barang, spesifikasi: r.spesifikasi, satuan: r.satuan, updatedAt: num(r.updated_at_ms) };
  });
  const history = { supplier: [], namaBarang: [], keterangan: [], satuan: [], nosp: [], no: [], stasiun: [], tggJawab: [], penerima: [], diberikan: [], proses: [] };
  (results[3] || []).forEach(function (r) {
    if (history[r.field] && r.value) history[r.field].push({ value: r.value, count: num(r.count) || 1, lastUsed: num(r.last_used_ms) });
  });
  const logs = (results[4] || []).map(function (r) {
    return { id: r.id, type: r.type, monthKey: r.month_key, itemIds: r.item_ids || [], count: num(r.count), summary: r.summary, createdAt: num(r.created_at_ms), undone: !!r.undone };
  });
  const raw = {};
  (results[5] || []).forEach(function (r) { raw[r.key] = r.value; });
  function setting(key, fallback) {
    if (raw[key] === undefined) return fallback;
    try { return JSON.parse(raw[key]); } catch (_) { return raw[key]; }
  }
  const defaults = ['TGL','SUPPLIER','KODE BARANG','NAMA BARANG','KETERANGAN TAMBAHAN','QTY','SATUAN','NOSP','NO','STASIUN','TGG JAWAB','TGL BON','JML BON','STASIUN','PENERIMA','DIBERIKAN','PROSES'];
  const settings = {
    nonCodeList: setting('nonCodeList', ['3900.000','3900','0','-','NON KODE','NON-KODE']),
    activeMonth: raw.activeMonth || new Date().toISOString().slice(0, 7),
    defaultTggJawab: raw.defaultTggJawab || '',
    autoCorrectNama: setting('autoCorrectNama', true) !== false,
    autoFillSatuanIfEmpty: setting('autoFillSatuanIfEmpty', true) !== false,
    autoFillKeteranganIfEmpty: setting('autoFillKeteranganIfEmpty', true) !== false,
    bonDateFormat: raw.bonDateFormat === 'dash' ? 'dash' : 'space',
    columnHeaders: setting('columnHeaders', defaults)
  };
  return { items: items, masterDb: masterDb, history: history, logs: logs, settings: settings };
}
function rowForItem(item, batchId) {
  const stamp = Date.now();
  return {
    id: item.id || uid('itm'), month_key: item.monthKey || String(item.tgl || '').slice(0, 7), tgl: item.tgl || '',
    supplier: item.supplier || '', kode_barang: item.kodeBarang || '', nama_barang: item.namaBarang || '',
    keterangan: item.keterangan || '', qty: num(item.qty), satuan: item.satuan || '', nosp: item.nosp || '',
    no: item.no || '', stasiun: item.stasiun || '', tgg_jawab: item.tggJawab || '', is_urgent: !!item.isUrgent,
    match_status: item.matchStatus || 'unmatched', original_kode: item.originalKode || item.kodeBarang || '',
    original_nama: item.originalNama || item.namaBarang || '', batch_id: batchId || item.batchId || '',
    created_at_ms: num(item.createdAt) || stamp, updated_at_ms: stamp
  };
}
function historyForItem(item) {
  return [
    ['supplier', item.supplier], ['namaBarang', item.namaBarang], ['keterangan', item.keterangan],
    ['satuan', item.satuan], ['nosp', item.nosp], ['no', item.no], ['stasiun', item.stasiun], ['tggJawab', item.tggJawab]
  ].map(function (v) { return { field: v[0], value: v[1] }; });
}
async function recordHistory(token, entries) {
  const valid = (entries || []).filter(function (e) { return e && e.field && String(e.value || '').trim() && !['0','-'].includes(String(e.value).trim()); });
  if (!valid.length) return;
  const old = await db('riwayat_input?select=id,field,value,count&limit=10000', token);
  const index = new Map((old || []).map(function (r) { return [r.field + '||' + String(r.value).toUpperCase(), r]; }));
  const inserts = [], patches = [], stamp = Date.now();
  valid.forEach(function (e) {
    const value = String(e.value).trim(), key = e.field + '||' + value.toUpperCase(), found = index.get(key);
    if (found) { found.value = value; found.count = num(found.count) + 1; patches.push(found); }
    else { const fresh = { field: e.field, value: value, count: 1, last_used_ms: stamp }; index.set(key, fresh); inserts.push(fresh); }
  });
  await Promise.all(patches.map(function (r) {
    // Filter by the stable text key instead of the bigint primary key. This
    // avoids sending an undefined/non-numeric id to PostgREST if an older
    // history row is missing its id in the returned payload.
    const fieldFilter = encodeURIComponent(String(r.field || ''));
    const valueFilter = encodeURIComponent(String(r.value || ''));
    if (!fieldFilter || !valueFilter) return Promise.resolve();
    return db('riwayat_input?field=eq.' + fieldFilter + '&value=eq.' + valueFilter, token, {
      method: 'PATCH', body: { count: r.count, last_used_ms: stamp }, prefer: 'return=minimal'
    });
  }));
  if (inserts.length) await db('riwayat_input', token, { method: 'POST', body: inserts, prefer: 'return=minimal' });
}
async function addLog(token, type, monthKey, ids, count, summary) {
  await db('log_aktivitas', token, {
    method: 'POST',
    body: { id: uid('log'), type: type, month_key: monthKey || '', item_ids: ids || [], count: count || 0, summary: summary || '', created_at_ms: Date.now(), undone: false },
    prefer: 'return=minimal'
  });
}
async function upsertMaster(token, item) {
  const code = normCode(item.kodeBarang);
  if (!code) return;
  let rows = await db('database_barang?select=id,kode_barang&kode_barang=eq.' + encodeURIComponent(code) + '&limit=1', token);
  if (!rows || !rows[0]) rows = await db('database_barang?select=id,kode_barang&kode_barang=ilike.' + encodeURIComponent(code) + '&limit=1', token);
  const found = rows && rows[0];
  const body = { kode_barang: String(item.kodeBarang || '').trim(), nama_barang: String(item.namaBarang || '').trim(), spesifikasi: String(item.spesifikasi || '').trim(), satuan: String(item.satuan || '').trim(), updated_at_ms: Date.now() };
  if (found) await db('database_barang?id=eq.' + encodeURIComponent(found.id), token, { method: 'PATCH', body: body, prefer: 'return=minimal' });
  else await db('database_barang', token, { method: 'POST', body: Object.assign({ id: item.id || uid('mdb') }, body), prefer: 'return=minimal' });
}
async function deleteIds(table, column, ids, token) {
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    const filter = encodeURIComponent('in.(' + chunk.map(function (v) { return '"' + String(v).replace(/"/g, '\\"') + '"'; }).join(',') + ')');
    await db(table + '?' + column + '=' + filter, token, { method: 'DELETE', prefer: 'return=minimal' });
  }
}
async function doAction(action, args, session) {
  const token = session.access, role = session.profile.role;
  const canWrite = ['superadmin','admin','user'].includes(role);
  const canDelete = ['superadmin','admin'].includes(role);
  const canSettings = ['superadmin','admin'].includes(role);
  const deleteActions = ['deleteIncomingItem','deleteBonItem','deleteMasterItem','deleteMasterByCodes','clearMasterDb','deleteIncomingByFilter','undoBatch','clearHistoryField'];
  function denied() { const e = new Error('Hak akses tidak mencukupi untuk tindakan ini.'); e.status = 403; throw e; }
  if (role === 'visitor' && action !== 'getInitialData') denied();
  if (action === 'getInitialData') return loadInitialData(token);
  if (action === 'lookupMasterByCode') {
    if (!canWrite) denied();
    const code = normCode(args[0]);
    if (!code) return null;
    let rows = await db('database_barang?select=kode_barang,nama_barang,spesifikasi,satuan&kode_barang=eq.' + encodeURIComponent(code) + '&limit=1', token);
    if (!rows || !rows[0]) {
      rows = await db('database_barang?select=kode_barang,nama_barang,spesifikasi,satuan&kode_barang=ilike.' + encodeURIComponent(code) + '&limit=1', token);
    }
    const row = rows && rows[0];
    return row ? {
      kodeBarang: row.kode_barang || '',
      namaBarang: row.nama_barang || '',
      spesifikasi: row.spesifikasi || '',
      satuan: row.satuan || ''
    } : null;
  }
  if (action === 'lookupMasterByCodes') {
    if (!canWrite) denied();
    const input = Array.isArray(args[0]) ? args[0] : [];
    const codes = Array.from(new Set(input.map(normCode).filter(Boolean)));
    const found = {};
    for (let i = 0; i < codes.length; i += 40) {
      const chunk = codes.slice(i, i + 40);
      const filter = chunk.map(function (code) { return 'kode_barang.ilike.' + encodeURIComponent(code); }).join(',');
      const rows = await db('database_barang?select=kode_barang,nama_barang,spesifikasi,satuan&or=(' + filter + ')&limit=1000', token);
      (rows || []).forEach(function (row) {
        const key = normCode(row.kode_barang);
        if (key) found[key] = {
          kodeBarang: row.kode_barang || '', namaBarang: row.nama_barang || '',
          spesifikasi: row.spesifikasi || '', satuan: row.satuan || ''
        };
      });
    }
    return found;
  }
  if (action === 'searchMasterByCode') {
    if (!canWrite) denied();
    const code = normCode(args[0]);
    if (!code) return [];
    const rows = await db('database_barang?select=kode_barang,nama_barang,spesifikasi,satuan&kode_barang=ilike.' + encodeURIComponent(code) + '*&order=kode_barang.asc&limit=12', token);
    return (rows || []).map(function (row) {
      return {
        kodeBarang: row.kode_barang || '',
        namaBarang: row.nama_barang || '',
        spesifikasi: row.spesifikasi || '',
        satuan: row.satuan || ''
      };
    });
  }
  if (action === 'previewMasterDeleteCodes') {
    if (!canDelete) denied();
    const input = Array.isArray(args[0]) ? args[0] : [];
    const codes = Array.from(new Set(input.map(normCode).filter(Boolean)));
    const wanted = new Set(codes);
    const rows = await fetchAllRows('database_barang?select=id,kode_barang&order=id.asc', token, 1000);
    const matchedRows = (rows || []).filter(function (row) { return wanted.has(normCode(row.kode_barang)); });
    const matchedCodes = Array.from(new Set(matchedRows.map(function (row) { return normCode(row.kode_barang); })));
    return { totalCodes: codes.length, matchedCodes: matchedCodes, notFound: codes.filter(function (code) { return !matchedCodes.includes(code); }) };
  }
  if (!canWrite || (deleteActions.includes(action) && !canDelete) || (action === 'updateSettings' && !canSettings)) denied();

  if (action === 'saveIncomingBatch') {
    const rows = Array.isArray(args[0]) ? args[0] : [], batch = uid('batch');
    const saved = rows.map(function (r) { return rowForItem(r, batch); });
    if (saved.length) await db('data_masuk', token, { method: 'POST', body: saved, prefer: 'return=minimal' });
    await recordHistory(token, rows.reduce(function (all, r) { return all.concat(historyForItem(r)); }, []));
    await addLog(token, 'paste_masuk', args[2] ? '' : (saved[0] ? saved[0].month_key : ''), saved.map(function (r) { return r.id; }), saved.length, args[1] || ('Paste ' + saved.length + ' baris'));
  } else if (action === 'addIncomingItem') {
    const item = args[0] || {}, row = rowForItem(item);
    await db('data_masuk', token, { method: 'POST', body: row, prefer: 'return=minimal' });
    if (args[1] && item.kodeBarang && item.namaBarang) await upsertMaster(token, { kodeBarang: item.kodeBarang, namaBarang: item.namaBarang, spesifikasi: item.keterangan, satuan: item.satuan });
    await recordHistory(token, historyForItem(item));
    await addLog(token, 'manual_masuk', item.isUrgent ? '' : row.month_key, [row.id], 1, 'Input manual' + (item.isUrgent ? ' [URGENT]' : '') + ': ' + (item.namaBarang || ''));
  } else if (action === 'updateIncomingItem') {
    const item = args[0] || {}, row = rowForItem(item); delete row.created_at_ms;
    await db('data_masuk?id=eq.' + encodeURIComponent(item.id), token, { method: 'PATCH', body: row, prefer: 'return=minimal' });
    await recordHistory(token, historyForItem(item));
  } else if (action === 'toggleUrgentItem') {
    const id = args[0], rows = await db('data_masuk?select=is_urgent&id=eq.' + encodeURIComponent(id) + '&limit=1', token);
    if (rows && rows[0]) await db('data_masuk?id=eq.' + encodeURIComponent(id), token, { method: 'PATCH', body: { is_urgent: !rows[0].is_urgent, updated_at_ms: Date.now() }, prefer: 'return=minimal' });
  } else if (action === 'deleteIncomingItem') {
    const id = args[0];
    await db('data_bon?id_masuk=eq.' + encodeURIComponent(id), token, { method: 'DELETE', prefer: 'return=minimal' });
    await db('data_masuk?id=eq.' + encodeURIComponent(id), token, { method: 'DELETE', prefer: 'return=minimal' });
  } else if (action === 'saveBonItem') {
    const itemId = args[0], bon = args[1] || {}, editingId = args[2];
    const body = { tgl_bon: bon.tglBon || '', jml_bon: num(bon.jmlBon), stasiun: bon.stasiun || '', penerima: bon.penerima || '', diberikan: bon.diberikan || '', proses: bon.proses || '' };
    if (editingId) await db('data_bon?id_bon=eq.' + encodeURIComponent(editingId), token, { method: 'PATCH', body: body, prefer: 'return=minimal' });
    else {
      await db('data_bon', token, { method: 'POST', body: Object.assign({ id_bon: uid('bon'), id_masuk: itemId, created_at_ms: Date.now() }, body), prefer: 'return=minimal' });
      await addLog(token, 'manual_bon', '', [itemId], 1, 'Bon ' + bon.jmlBon + ' -> ' + (bon.penerima || '') + ' (' + (bon.stasiun || '') + ')');
    }
    await recordHistory(token, [['stasiun',bon.stasiun],['penerima',bon.penerima],['diberikan',bon.diberikan],['proses',bon.proses]].map(function (v) { return { field: v[0], value: v[1] }; }));
  } else if (action === 'deleteBonItem') {
    await db('data_bon?id_bon=eq.' + encodeURIComponent(args[0]), token, { method: 'DELETE', prefer: 'return=minimal' });
  } else if (action === 'upsertMasterItem') {
    await upsertMaster(token, args[0] || {});
  } else if (action === 'importMasterBatch') {
    const inputRows = Array.isArray(args[0]) ? args[0] : [];
    const mode = args[1] || 'merge';
    if (mode === 'replace' && !canDelete) denied();

    // Normalize and deduplicate the incoming file before touching the database.
    // The last occurrence of a code wins, matching the usual spreadsheet workflow.
    const incomingByCode = new Map();
    inputRows.forEach(function (item) {
      if (!item) return;
      const code = normCode(item.kodeBarang);
      if (!code) return;
      incomingByCode.set(code, {
        kode_barang: String(item.kodeBarang || '').trim(),
        nama_barang: String(item.namaBarang || '').trim(),
        spesifikasi: String(item.spesifikasi || '').trim(),
        satuan: String(item.satuan || '').trim()
      });
    });
    const incoming = Array.from(incomingByCode.entries());
    if (!incoming.length) throw new Error('Tidak ada Kode Barang yang valid untuk diimpor.');

    // Read the existing code map once (instead of once per spreadsheet row).
    const existingIds = new Map();
    if (mode !== 'replace') {
      // Supabase REST limits each response to 1,000 rows by default.
      // Page through the complete master table so imports above 1,000 rows
      // correctly reuse IDs and never collide with existing normalized codes.
      const pageSize = 1000;
      let offset = 0;
      while (true) {
        const page = await db('database_barang?select=id,kode_barang&order=id.asc&limit=' + pageSize + '&offset=' + offset, token);
        (page || []).forEach(function (row) {
          const code = normCode(row.kode_barang);
          if (code && row.id) existingIds.set(code, row.id);
        });
        if (!page || page.length < pageSize) break;
        offset += pageSize;
      }
    }

    const stamp = Date.now();
    const payload = incoming.map(function (entry) {
      const code = entry[0], fields = entry[1];
      return Object.assign({
        id: existingIds.get(code) || uid('mdb'),
        updated_at_ms: stamp
      }, fields);
    });

    // Send bulk upserts in bounded chunks. Reusing the existing row id updates
    // by id while preserving the unique normalized-code constraint.
    if (mode === 'replace') {
      await db('database_barang?id=not.is.null', token, { method: 'DELETE', prefer: 'return=minimal' });
    }
    for (let i = 0; i < payload.length; i += 300) {
      await db('database_barang?on_conflict=id', token, {
        method: 'POST',
        body: payload.slice(i, i + 300),
        prefer: 'resolution=merge-duplicates,return=minimal'
      });
    }
    await addLog(token, 'import_db', '', [], payload.length, args[2] || ('Import DB ' + payload.length + ' barang'));

    // Do not download the entire master database after import. The rows are
    // persisted in Supabase; the UI intentionally does not render this catalog.
    return { importedCount: payload.length };
  } else if (action === 'deleteMasterByCodes') {
    const input = Array.isArray(args[0]) ? args[0] : [];
    const wanted = new Set(input.map(normCode).filter(Boolean));
    if (!wanted.size) throw new Error('Tidak ada kode barang valid untuk dihapus.');
    const rows = await fetchAllRows('database_barang?select=id,kode_barang&order=id.asc', token, 1000);
    const matched = (rows || []).filter(function (row) { return wanted.has(normCode(row.kode_barang)); });
    await deleteIds('database_barang', 'id', matched.map(function (row) { return row.id; }), token);
    await addLog(token, 'delete_master_codes', '', [], matched.length, 'Hapus ' + matched.length + ' kode barang dari daftar');
    return { deletedCount: matched.length, requestedCount: wanted.size };
  } else if (action === 'deleteMasterItem') {
    await db('database_barang?id=eq.' + encodeURIComponent(args[0]), token, { method: 'DELETE', prefer: 'return=minimal' });
  } else if (action === 'clearMasterDb') {
    await db('database_barang?id=not.is.null', token, { method: 'DELETE', prefer: 'return=minimal' });
  } else if (action === 'deleteIncomingByFilter') {
    const f = args[0] || {}, rows = await db('data_masuk?select=id,month_key,tgl,is_urgent&limit=10000', token);
    const today = new Date().toISOString().slice(0, 10);
    const ids = (rows || []).filter(function (r) {
      const scope = f.scope === 'all' || (f.scope === 'regular' && !r.is_urgent) || (f.scope === 'urgent' && r.is_urgent);
      let date = true;
      if (f.dateMode === 'today') date = r.tgl === today;
      else if (f.dateMode === 'month') date = r.month_key === f.monthKey;
      else if (f.dateMode === 'range') date = (!f.startDate || r.tgl >= f.startDate) && (!f.endDate || r.tgl <= f.endDate);
      return scope && date;
    }).map(function (r) { return r.id; });
    if (ids.length) { await deleteIds('data_bon', 'id_masuk', ids, token); await deleteIds('data_masuk', 'id', ids, token); }
  } else if (action === 'updateSettings') {
    const rows = Object.entries(args[0] || {}).map(function (entry) {
      const v = entry[1];
      return { key: entry[0], value: typeof v === 'object' ? JSON.stringify(v) : String(v) };
    });
    if (rows.length) await db('pengaturan?on_conflict=key', token, { method: 'POST', body: rows, prefer: 'resolution=merge-duplicates,return=minimal' });
  } else if (action === 'undoBatch') {
    const logs = await db('log_aktivitas?select=item_ids&id=eq.' + encodeURIComponent(args[0]) + '&limit=1', token);
    const ids = logs && logs[0] && Array.isArray(logs[0].item_ids) ? logs[0].item_ids : [];
    if (ids.length) { await deleteIds('data_bon', 'id_masuk', ids, token); await deleteIds('data_masuk', 'id', ids, token); }
    await db('log_aktivitas?id=eq.' + encodeURIComponent(args[0]), token, { method: 'PATCH', body: { undone: true }, prefer: 'return=minimal' });
  } else if (action === 'clearHistoryField') {
    await db('riwayat_input?field=eq.' + encodeURIComponent(args[0]), token, { method: 'DELETE', prefer: 'return=minimal' });
  } else {
    const e = new Error('Aksi tidak dikenal.'); e.status = 400; throw e;
  }
  return loadInitialData(token);
}


function serviceKey() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || '';
  if (!key) {
    const e = new Error('SUPABASE_SERVICE_ROLE_KEY belum dikonfigurasi di Vercel.');
    e.status = 503;
    throw e;
  }
  return key;
}
async function adminAuth(path, method, body) {
  const key = serviceKey();
  const headers = { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' };
  const response = await fetch(BASE_URL + '/auth/v1/admin/' + path, {
    method: method || 'GET', headers,
    body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store'
  });
  if (response.status === 204) return null;
  return parseResponse(response);
}
async function adminDb(path, method, body, prefer) {
  const key = serviceKey();
  const response = await fetch(BASE_URL + '/rest/v1/' + path, {
    method: method || 'GET',
    headers: { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', Prefer: prefer || 'return=representation' },
    body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store'
  });
  if (response.status === 204) return null;
  return parseResponse(response);
}
function requireSuperadmin(session) {
  if (!session || !session.profile || session.profile.role !== 'superadmin') {
    const e = new Error('Menu Pengaturan User hanya bisa diakses Superadmin.');
    e.status = 403;
    throw e;
  }
}
async function manageUsers(action, payload, session) {
  requireSuperadmin(session);
  payload = payload || {};
  if (action === 'list') {
    const auth = await adminAuth('users?page=1&per_page=1000', 'GET');
    const users = Array.isArray(auth.users) ? auth.users : [];
    const profiles = await adminDb('profiles?select=user_id,username,display_name,role,is_active', 'GET');
    const profileMap = new Map((profiles || []).map(function (p) { return [p.user_id, p]; }));
    return users.filter(function (u) { return !u.is_anonymous; }).map(function (u) {
      const p = profileMap.get(u.id) || {};
      return {
        id: u.id, email: u.email || '', username: p.username || (u.user_metadata && u.user_metadata.username) || '',
        display_name: p.display_name || (u.user_metadata && u.user_metadata.display_name) || '',
        role: p.role || 'visitor', created_at: u.created_at || null,
        last_sign_in_at: u.last_sign_in_at || null, email_confirmed_at: u.email_confirmed_at || null,
        banned_until: u.banned_until || null, active: p.is_active !== false, is_anonymous: !!u.is_anonymous
      };
    }).sort(function (a,b) { return String(a.created_at).localeCompare(String(b.created_at)); });
  }
  if (action === 'changeOwnPassword') {
    const password = String(payload.password || '');
    if (password.length < 8) { const e = new Error('Password minimal 8 karakter.'); e.status = 400; throw e; }
    await adminAuth('users/' + encodeURIComponent(session.user.id), 'PUT', { password: password });
    return { changed: true };
  }
  if (action === 'create') {
    const email = String(payload.email || '').trim().toLowerCase();
    const username = String(payload.username || '').trim();
    const displayName = String(payload.display_name || '').trim();
    const password = String(payload.password || '');
    const role = String(payload.role || 'user');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { const e = new Error('Format email tidak valid.'); e.status = 400; throw e; }
    if (password.length < 8) { const e = new Error('Password minimal 8 karakter.'); e.status = 400; throw e; }
    if (!username || !displayName) { const e = new Error('Username dan nama lengkap wajib diisi.'); e.status = 400; throw e; }
    if (!['superadmin','admin','user','visitor'].includes(role)) { const e = new Error('Role tidak valid.'); e.status = 400; throw e; }
    const created = await adminAuth('users', 'POST', {
      email: email, password: password, email_confirm: true,
      user_metadata: { username: username, display_name: displayName }
    });
    try {
      await adminDb('profiles?on_conflict=user_id', 'POST', {
        user_id: created.id, username: username, display_name: displayName, role: role, is_active: true, updated_at: new Date().toISOString()
      }, 'resolution=merge-duplicates,return=minimal');
    } catch (err) {
      try { await adminAuth('users/' + encodeURIComponent(created.id), 'DELETE'); } catch (_) {}
      throw err;
    }
    return { id: created.id, email: email, username: username, display_name: displayName, role: role };
  }
  if (action === 'update') {
    const id = String(payload.id || '');
    if (!id) { const e = new Error('ID pengguna tidak valid.'); e.status = 400; throw e; }
    if (id === session.user.id) { const e = new Error('Akun Superadmin yang sedang digunakan tidak dapat diubah dari menu ini.'); e.status = 400; throw e; }
    const role = String(payload.role || 'user');
    if (!['superadmin','admin','user','visitor'].includes(role)) { const e = new Error('Role tidak valid.'); e.status = 400; throw e; }
    const currentRows = await adminDb('profiles?select=role&user_id=eq.' + encodeURIComponent(id) + '&limit=1', 'GET');
    if (currentRows && currentRows[0] && currentRows[0].role === 'superadmin' && role !== 'superadmin') {
      const allSuperadmins = await adminDb('profiles?select=user_id&role=eq.superadmin&limit=10000', 'GET');
      if ((allSuperadmins || []).length <= 1) { const e = new Error('Superadmin terakhir tidak boleh diturunkan rolenya.'); e.status = 409; throw e; }
    }
    const email = String(payload.email || '').trim().toLowerCase();
    const username = String(payload.username || '').trim();
    const displayName = String(payload.display_name || '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !username || !displayName) { const e = new Error('Email, username, dan nama lengkap wajib valid.'); e.status = 400; throw e; }
    const authUpdate = { email: email, email_confirm: true, user_metadata: { username: username, display_name: displayName } };
    if (payload.password) {
      if (String(payload.password).length < 8) { const e = new Error('Password minimal 8 karakter.'); e.status = 400; throw e; }
      authUpdate.password = String(payload.password);
    }
    await adminAuth('users/' + encodeURIComponent(id), 'PUT', authUpdate);
    await adminDb('profiles?on_conflict=user_id', 'POST', {
      user_id: id, username: username, display_name: displayName, role: role, updated_at: new Date().toISOString()
    }, 'resolution=merge-duplicates,return=minimal');
    return { id: id, email: email, username: username, display_name: displayName, role: role };
  }
  if (action === 'status') {
    const id = String(payload.id || '');
    if (!id || id === session.user.id) { const e = new Error('Akun sendiri tidak dapat dinonaktifkan.'); e.status = 400; throw e; }
    if (payload.active === false) {
      const target = await adminDb('profiles?select=role&user_id=eq.' + encodeURIComponent(id) + '&limit=1', 'GET');
      if (target && target[0] && target[0].role === 'superadmin') {
        const allSuperadmins = await adminDb('profiles?select=user_id&role=eq.superadmin&limit=10000', 'GET');
        if ((allSuperadmins || []).length <= 1) { const e = new Error('Superadmin terakhir tidak boleh dinonaktifkan.'); e.status = 409; throw e; }
      }
    }
    const duration = payload.active === false ? '876000h' : 'none';
    await adminAuth('users/' + encodeURIComponent(id), 'PUT', { ban_duration: duration });
    await adminDb('profiles?user_id=eq.' + encodeURIComponent(id), 'PATCH', { is_active: payload.active !== false, updated_at: new Date().toISOString() }, 'return=minimal');
    return { id: id, active: payload.active !== false };
  }
  if (action === 'delete') {
    const id = String(payload.id || '');
    if (!id || id === session.user.id) { const e = new Error('Akun Superadmin yang sedang login tidak dapat dihapus.'); e.status = 400; throw e; }
    const target = await adminDb('profiles?select=role&user_id=eq.' + encodeURIComponent(id) + '&limit=1', 'GET');
    if (target && target[0] && target[0].role === 'superadmin') {
      const all = await adminDb('profiles?select=user_id,role', 'GET');
      const count = (all || []).filter(function (p) { return p.role === 'superadmin'; }).length;
      if (count <= 1) { const e = new Error('Superadmin terakhir tidak boleh dihapus.'); e.status = 400; throw e; }
    }
    await adminAuth('users/' + encodeURIComponent(id), 'DELETE');
    return { id: id, deleted: true };
  }
  const e = new Error('Aksi Pengaturan User tidak dikenal.'); e.status = 400; throw e;
}

module.exports = {
  send: send, cookie: cookie, clearCookies: clearCookies, parseCookies: parseCookies,
  authRequest: authRequest, getUser: getUser, profileFor: profileFor, resolveSession: resolveSession,
  sessionPayload: sessionPayload, doAction: doAction, manageUsers: manageUsers, createVisitorSession: createVisitorSession, ACCESS_COOKIE: ACCESS_COOKIE, REFRESH_COOKIE: REFRESH_COOKIE
};
