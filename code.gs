/**
 * ============================================================
 * LOGMASUK & BON — CODE.GS (Google Apps Script Backend)
 * ============================================================
 * Pasangkan dengan `setup.gs` dan `index.html`.
 */

function doGet() {
  return jsonBridgeResponse_({
    ok: true,
    service: 'Data Barang CTGD API',
    message: 'Backend aktif. Buka aplikasi melalui domain Vercel.'
  });
}

/**
 * Verifikasi login Admin (server-side)
 */
function verifyLogin(username, password) {
  // Login is handled by the Vercel API. Never store admin passwords in this project.
  return { ok: false, message: 'Gunakan login melalui aplikasi Vercel.' };
}

/**
 * Private bridge endpoint called only by the Vercel server-side API.
 * Configure CTGD_BRIDGE_SECRET in Apps Script Project Settings > Script Properties.
 */
function doPost(e) {
  try {
    var payload = JSON.parse(e && e.postData && e.postData.contents || '{}');
    var expected = PropertiesService.getScriptProperties().getProperty('CTGD_BRIDGE_SECRET') || '';
    var supplied = String(payload.bridgeKey || '');
    if (!expected || !supplied || expected !== supplied) {
      return jsonBridgeResponse_({ ok: false, error: 'Akses backend ditolak.' });
    }

    var handlers = {
      getInitialData: getInitialData,
      saveIncomingBatch: saveIncomingBatch,
      addIncomingItem: addIncomingItem,
      updateIncomingItem: updateIncomingItem,
      toggleUrgentItem: toggleUrgentItem,
      deleteIncomingItem: deleteIncomingItem,
      saveBonItem: saveBonItem,
      deleteBonItem: deleteBonItem,
      upsertMasterItem: upsertMasterItem,
      importMasterBatch: importMasterBatch,
      deleteMasterItem: deleteMasterItem,
      clearMasterDb: clearMasterDb,
      deleteIncomingByFilter: deleteIncomingByFilter,
      updateSettings: updateSettings,
      undoBatch: undoBatch,
      clearHistoryField: clearHistoryField
    };
    var action = String(payload.action || '');
    var args = Array.isArray(payload.args) ? payload.args : [];
    if (!Object.prototype.hasOwnProperty.call(handlers, action)) {
      return jsonBridgeResponse_({ ok: false, error: 'Aksi tidak diizinkan.' });
    }
    if (args.length > 3) {
      return jsonBridgeResponse_({ ok: false, error: 'Parameter tidak valid.' });
    }
    var result = handlers[action].apply(null, args);
    return jsonBridgeResponse_({ ok: true, data: result });
  } catch (err) {
    return jsonBridgeResponse_({ ok: false, error: err && err.message ? err.message : 'Kesalahan backend.' });
  }
}

function jsonBridgeResponse_(value) {
  return ContentService.createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}

function getSs_() {
  var spreadsheetId = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  if (spreadsheetId) return SpreadsheetApp.openById(spreadsheetId);
  var active = SpreadsheetApp.getActiveSpreadsheet();
  if (!active) throw new Error('SPREADSHEET_ID belum diatur pada Script Properties.');
  return active;
}

function genId_(prefix) {
  return prefix + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
}

function safeStr_(v) {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) {
    return Utilities.formatDate(v, Session.getScriptTimeZone() || 'Asia/Jakarta', 'yyyy-MM-dd');
  }
  return String(v).trim();
}

function safeBool_(v) {
  return v === true || String(v).toLowerCase() === 'true' || v === '1';
}

function safeNum_(v) {
  if (typeof v === 'number') return isFinite(v) ? v : 0;
  var n = Number(String(v || '').replace(',', '.'));
  return isFinite(n) ? n : 0;
}

function normCode_(v) {
  return String(v || '').trim().replace(/^'+/, '').replace(/\s+/g, '').toUpperCase();
}

/** Read entire state in 1 fast call for snappy web app loading */
function getInitialData() {
  var ss = getSs_();
  // Auto-run setup if sheets do not exist yet
  if (!ss.getSheetByName(SHEET_NAMES.MASUK)) {
    setupDatabase();
  }

  var bonsByItem = {};
  var shBon = ss.getSheetByName(SHEET_NAMES.BON);
  var bonRows = shBon.getLastRow() >= 2 ? shBon.getRange(2, 1, shBon.getLastRow() - 1, 9).getValues() : [];
  for (var b = 0; b < bonRows.length; b++) {
    var br = bonRows[b];
    var idMasuk = safeStr_(br[1]);
    if (!idMasuk) continue;
    if (!bonsByItem[idMasuk]) bonsByItem[idMasuk] = [];
    bonsByItem[idMasuk].push({
      id: safeStr_(br[0]),
      tglBon: safeStr_(br[2]),
      jmlBon: safeNum_(br[3]),
      stasiun: safeStr_(br[4]),
      penerima: safeStr_(br[5]),
      diberikan: safeStr_(br[6]),
      proses: safeStr_(br[7]),
      createdAt: safeNum_(br[8]) || Date.now(),
    });
  }

  var shMasuk = ss.getSheetByName(SHEET_NAMES.MASUK);
  var masukRows = shMasuk.getLastRow() >= 2 ? shMasuk.getRange(2, 1, shMasuk.getLastRow() - 1, 20).getValues() : [];
  var items = [];
  for (var i = 0; i < masukRows.length; i++) {
    var r = masukRows[i];
    var id = safeStr_(r[0]);
    if (!id) continue;
    var tgl = safeStr_(r[2]);
    items.push({
      id: id,
      monthKey: safeStr_(r[1]) || (tgl ? tgl.slice(0, 7) : ''),
      tgl: tgl,
      supplier: safeStr_(r[3]),
      kodeBarang: safeStr_(r[4]),
      namaBarang: safeStr_(r[5]),
      keterangan: safeStr_(r[6]),
      qty: safeNum_(r[7]),
      satuan: safeStr_(r[8]),
      nosp: safeStr_(r[9]),
      no: safeStr_(r[10]),
      stasiun: safeStr_(r[11]),
      tggJawab: safeStr_(r[12]),
      isUrgent: safeBool_(r[13]),
      matchStatus: safeStr_(r[14]) || 'unmatched',
      originalKode: safeStr_(r[15]),
      originalNama: safeStr_(r[16]),
      batchId: safeStr_(r[17]),
      createdAt: safeNum_(r[18]) || Date.now(),
      updatedAt: safeNum_(r[19]) || Date.now(),
      bons: bonsByItem[id] || [],
    });
  }

  var shMaster = ss.getSheetByName(SHEET_NAMES.MASTER);
  var masterRows = shMaster.getLastRow() >= 2 ? shMaster.getRange(2, 1, shMaster.getLastRow() - 1, 6).getValues() : [];
  var masterDb = [];
  for (var m = 0; m < masterRows.length; m++) {
    var mr = masterRows[m];
    if (!safeStr_(mr[1])) continue;
    masterDb.push({
      id: safeStr_(mr[0]) || genId_('mdb'),
      kodeBarang: safeStr_(mr[1]),
      namaBarang: safeStr_(mr[2]),
      spesifikasi: safeStr_(mr[3]),
      satuan: safeStr_(mr[4]),
      updatedAt: safeNum_(mr[5]) || Date.now(),
    });
  }

  var shHist = ss.getSheetByName(SHEET_NAMES.HISTORY);
  var histRows = shHist.getLastRow() >= 2 ? shHist.getRange(2, 1, shHist.getLastRow() - 1, 4).getValues() : [];
  var history = {
    supplier: [],
    namaBarang: [],
    keterangan: [],
    satuan: [],
    nosp: [],
    no: [],
    stasiun: [],
    tggJawab: [],
    penerima: [],
    diberikan: [],
    proses: [],
  };
  for (var h = 0; h < histRows.length; h++) {
    var hr = histRows[h];
    var f = safeStr_(hr[0]);
    var val = safeStr_(hr[1]);
    if (f && val && history[f]) {
      history[f].push({
        value: val,
        count: safeNum_(hr[2]) || 1,
        lastUsed: safeNum_(hr[3]) || Date.now(),
      });
    }
  }

  var shLogs = ss.getSheetByName(SHEET_NAMES.LOGS);
  var logRows = shLogs.getLastRow() >= 2 ? shLogs.getRange(2, 1, shLogs.getLastRow() - 1, 8).getValues() : [];
  var logs = [];
  for (var l = logRows.length - 1; l >= 0 && logs.length < 150; l--) {
    var lr = logRows[l];
    if (!safeStr_(lr[0])) continue;
    var ids = [];
    try {
      ids = JSON.parse(safeStr_(lr[3]) || '[]');
    } catch (err) {
      ids = [];
    }
    logs.push({
      id: safeStr_(lr[0]),
      type: safeStr_(lr[1]),
      monthKey: safeStr_(lr[2]),
      itemIds: ids,
      count: safeNum_(lr[4]),
      summary: safeStr_(lr[5]),
      createdAt: safeNum_(lr[6]) || Date.now(),
      undone: safeBool_(lr[7]),
    });
  }

  var shSet = ss.getSheetByName(SHEET_NAMES.SETTINGS);
  var setRows = shSet.getLastRow() >= 2 ? shSet.getRange(2, 1, shSet.getLastRow() - 1, 2).getValues() : [];
  var setMap = {};
  for (var s = 0; s < setRows.length; s++) {
    setMap[safeStr_(setRows[s][0])] = safeStr_(setRows[s][1]);
  }
  var nowMonth = Utilities.formatDate(new Date(), Session.getScriptTimeZone() || 'Asia/Jakarta', 'yyyy-MM');
  var nonCodeList = ['3900.000', '3900', '0', '-', 'NON KODE', 'NON-KODE'];
  try {
    if (setMap.nonCodeList) nonCodeList = JSON.parse(setMap.nonCodeList);
  } catch (e1) {}
  var columnHeaders = DEFAULT_HEADERS_AQ.slice();
  try {
    if (setMap.columnHeaders) columnHeaders = JSON.parse(setMap.columnHeaders);
  } catch (e2) {}

  var settings = {
    nonCodeList: nonCodeList,
    activeMonth: setMap.activeMonth || nowMonth,
    defaultTggJawab: setMap.defaultTggJawab || '',
    autoCorrectNama: setMap.autoCorrectNama !== 'false',
    autoFillSatuanIfEmpty: setMap.autoFillSatuanIfEmpty !== 'false',
    autoFillKeteranganIfEmpty: setMap.autoFillKeteranganIfEmpty !== 'false',
    bonDateFormat: setMap.bonDateFormat === 'dash' ? 'dash' : 'space',
    columnHeaders: columnHeaders,
  };

  return {
    items: items,
    masterDb: masterDb,
    history: history,
    logs: logs,
    settings: settings,
  };
}

function recordHistoryRows_(ss, entriesList) {
  if (!entriesList || entriesList.length === 0) return;
  var sh = ss.getSheetByName(SHEET_NAMES.HISTORY);
  var lastRow = sh.getLastRow();
  var data = lastRow >= 2 ? sh.getRange(2, 1, lastRow - 1, 4).getValues() : [];
  var index = {};
  for (var i = 0; i < data.length; i++) {
    var k = safeStr_(data[i][0]) + '||' + safeStr_(data[i][1]).toUpperCase();
    index[k] = i;
  }
  var now = Date.now();
  var changed = false;
  for (var e = 0; e < entriesList.length; e++) {
    var pair = entriesList[e];
    var f = pair.field;
    var v = safeStr_(pair.value);
    if (!f || !v || v === '0' || v === '-') continue;
    changed = true;
    var key = f + '||' + v.toUpperCase();
    if (index[key] !== undefined) {
      var idx = index[key];
      data[idx][1] = v;
      data[idx][2] = safeNum_(data[idx][2]) + 1;
      data[idx][3] = now;
    } else {
      index[key] = data.length;
      data.push([f, v, 1, now]);
    }
  }
  if (changed && data.length > 0) {
    if (lastRow >= 2) sh.getRange(2, 1, lastRow - 1, 4).clearContent();
    sh.getRange(2, 1, data.length, 4).setValues(data);
  }
}

function appendLog_(ss, type, monthKey, itemIds, count, summary) {
  var sh = ss.getSheetByName(SHEET_NAMES.LOGS);
  var id = genId_('log');
  var now = Date.now();
  sh.appendRow([id, type, monthKey || '', JSON.stringify(itemIds || []), count || 0, summary || '', now, 'false']);
  return { id: id, type: type, monthKey: monthKey || '', itemIds: itemIds || [], count: count || 0, summary: summary || '', createdAt: now, undone: false };
}

function saveIncomingBatch(rows, logSummary, isUrgentBatch) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var ss = getSs_();
    var sh = ss.getSheetByName(SHEET_NAMES.MASUK);
    var now = Date.now();
    var batchId = genId_('batch');
    var values = [];
    var itemIds = [];
    var histEntries = [];
    var monthKey = '';

    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      var id = r.id || genId_('itm');
      itemIds.push(id);
      if (!monthKey && r.monthKey) monthKey = r.monthKey;
      values.push([
        id,
        r.monthKey || (r.tgl ? String(r.tgl).slice(0, 7) : ''),
        r.tgl || '',
        r.supplier || '',
        r.kodeBarang || '',
        r.namaBarang || '',
        r.keterangan || '',
        safeNum_(r.qty),
        r.satuan || '',
        r.nosp || '',
        r.no || '',
        r.stasiun || '',
        r.tggJawab || '',
        r.isUrgent ? 'true' : 'false',
        r.matchStatus || 'unmatched',
        r.originalKode || r.kodeBarang || '',
        r.originalNama || r.namaBarang || '',
        batchId,
        now + i,
        now + i,
      ]);
      histEntries.push(
        { field: 'supplier', value: r.supplier },
        { field: 'namaBarang', value: r.namaBarang },
        { field: 'keterangan', value: r.keterangan },
        { field: 'satuan', value: r.satuan },
        { field: 'nosp', value: r.nosp },
        { field: 'no', value: r.no },
        { field: 'stasiun', value: r.stasiun },
        { field: 'tggJawab', value: r.tggJawab }
      );
    }

    if (values.length > 0) {
      sh.getRange(sh.getLastRow() + 1, 1, values.length, 20).setValues(values);
    }
    recordHistoryRows_(ss, histEntries);
    appendLog_(ss, 'paste_masuk', isUrgentBatch ? '' : monthKey, itemIds, values.length, logSummary || ('Paste ' + values.length + ' baris'));
    return getInitialData();
  } finally {
    lock.releaseLock();
  }
}

function addIncomingItem(item, saveToDb) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var ss = getSs_();
    var sh = ss.getSheetByName(SHEET_NAMES.MASUK);
    var now = Date.now();
    var id = genId_('itm');
    var mk = item.monthKey || (item.tgl ? String(item.tgl).slice(0, 7) : '');
    sh.appendRow([
      id,
      mk,
      item.tgl || '',
      item.supplier || '',
      item.kodeBarang || '',
      item.namaBarang || '',
      item.keterangan || '',
      safeNum_(item.qty),
      item.satuan || '',
      item.nosp || '',
      item.no || '',
      item.stasiun || '',
      item.tggJawab || '',
      item.isUrgent ? 'true' : 'false',
      item.matchStatus || 'unmatched',
      item.kodeBarang || '',
      item.namaBarang || '',
      '',
      now,
      now,
    ]);

    if (saveToDb && item.kodeBarang && item.namaBarang) {
      upsertMasterInternal_(ss, {
        kodeBarang: item.kodeBarang,
        namaBarang: item.namaBarang,
        spesifikasi: item.keterangan || '',
        satuan: item.satuan || '',
      });
    }

    recordHistoryRows_(ss, [
      { field: 'supplier', value: item.supplier },
      { field: 'namaBarang', value: item.namaBarang },
      { field: 'keterangan', value: item.keterangan },
      { field: 'satuan', value: item.satuan },
      { field: 'nosp', value: item.nosp },
      { field: 'no', value: item.no },
      { field: 'stasiun', value: item.stasiun },
      { field: 'tggJawab', value: item.tggJawab },
    ]);
    appendLog_(
      ss,
      'manual_masuk',
      item.isUrgent ? '' : mk,
      [id],
      1,
      'Input manual' + (item.isUrgent ? ' [URGENT]' : '') + ': ' + (item.namaBarang || '')
    );
    return getInitialData();
  } finally {
    lock.releaseLock();
  }
}

function findRowById_(sheet, id) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return -1;
  var ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) {
    if (safeStr_(ids[i][0]) === String(id)) return i + 2;
  }
  return -1;
}

function updateIncomingItem(item) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var ss = getSs_();
    var sh = ss.getSheetByName(SHEET_NAMES.MASUK);
    var rowNum = findRowById_(sh, item.id);
    if (rowNum < 0) return getInitialData();
    var existing = sh.getRange(rowNum, 1, 1, 20).getValues()[0];
    var now = Date.now();
    var mk = item.monthKey || (item.tgl ? String(item.tgl).slice(0, 7) : safeStr_(existing[1]));
    sh.getRange(rowNum, 1, 1, 20).setValues([[
      item.id,
      mk,
      item.tgl || '',
      item.supplier || '',
      item.kodeBarang || '',
      item.namaBarang || '',
      item.keterangan || '',
      safeNum_(item.qty),
      item.satuan || '',
      item.nosp || '',
      item.no || '',
      item.stasiun || '',
      item.tggJawab || '',
      item.isUrgent ? 'true' : 'false',
      item.matchStatus || safeStr_(existing[14]),
      safeStr_(existing[15]),
      safeStr_(existing[16]),
      safeStr_(existing[17]),
      safeNum_(existing[18]) || now,
      now,
    ]]);
    recordHistoryRows_(ss, [
      { field: 'supplier', value: item.supplier },
      { field: 'namaBarang', value: item.namaBarang },
      { field: 'keterangan', value: item.keterangan },
      { field: 'satuan', value: item.satuan },
      { field: 'nosp', value: item.nosp },
      { field: 'no', value: item.no },
      { field: 'stasiun', value: item.stasiun },
      { field: 'tggJawab', value: item.tggJawab },
    ]);
    return getInitialData();
  } finally {
    lock.releaseLock();
  }
}

function toggleUrgentItem(itemId) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var ss = getSs_();
    var sh = ss.getSheetByName(SHEET_NAMES.MASUK);
    var rowNum = findRowById_(sh, itemId);
    if (rowNum > 0) {
      var cur = safeBool_(sh.getRange(rowNum, 14).getValue());
      sh.getRange(rowNum, 14).setValue(cur ? 'false' : 'true');
      sh.getRange(rowNum, 20).setValue(Date.now());
    }
    return getInitialData();
  } finally {
    lock.releaseLock();
  }
}

function deleteIncomingItem(itemId) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var ss = getSs_();
    var sh = ss.getSheetByName(SHEET_NAMES.MASUK);
    var rowNum = findRowById_(sh, itemId);
    if (rowNum > 0) sh.deleteRow(rowNum);

    var shBon = ss.getSheetByName(SHEET_NAMES.BON);
    var lastBon = shBon.getLastRow();
    if (lastBon >= 2) {
      var bonVals = shBon.getRange(2, 1, lastBon - 1, 9).getValues();
      var kept = bonVals.filter(function (r) { return safeStr_(r[1]) !== String(itemId); });
      shBon.getRange(2, 1, lastBon - 1, 9).clearContent();
      if (kept.length > 0) shBon.getRange(2, 1, kept.length, 9).setValues(kept);
    }
    return getInitialData();
  } finally {
    lock.releaseLock();
  }
}

function saveBonItem(itemId, bonData, editingBonId) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var ss = getSs_();
    var shBon = ss.getSheetByName(SHEET_NAMES.BON);
    var now = Date.now();
    if (editingBonId) {
      var rowNum = findRowById_(shBon, editingBonId);
      if (rowNum > 0) {
        var old = shBon.getRange(rowNum, 1, 1, 9).getValues()[0];
        shBon.getRange(rowNum, 1, 1, 9).setValues([[
          editingBonId,
          itemId,
          bonData.tglBon || '',
          safeNum_(bonData.jmlBon),
          bonData.stasiun || '',
          bonData.penerima || '',
          bonData.diberikan || '',
          bonData.proses || '',
          safeNum_(old[8]) || now,
        ]]);
      }
    } else {
      shBon.appendRow([
        genId_('bon'),
        itemId,
        bonData.tglBon || '',
        safeNum_(bonData.jmlBon),
        bonData.stasiun || '',
        bonData.penerima || '',
        bonData.diberikan || '',
        bonData.proses || '',
        now,
      ]);
      appendLog_(ss, 'manual_bon', '', [itemId], 1, 'Bon ' + bonData.jmlBon + ' -> ' + (bonData.penerima || '') + ' (' + (bonData.stasiun || '') + ')');
    }
    recordHistoryRows_(ss, [
      { field: 'stasiun', value: bonData.stasiun },
      { field: 'penerima', value: bonData.penerima },
      { field: 'diberikan', value: bonData.diberikan },
      { field: 'proses', value: bonData.proses },
    ]);
    return getInitialData();
  } finally {
    lock.releaseLock();
  }
}

function deleteBonItem(bonId) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var ss = getSs_();
    var shBon = ss.getSheetByName(SHEET_NAMES.BON);
    var rowNum = findRowById_(shBon, bonId);
    if (rowNum > 0) shBon.deleteRow(rowNum);
    return getInitialData();
  } finally {
    lock.releaseLock();
  }
}

function upsertMasterInternal_(ss, item) {
  var sh = ss.getSheetByName(SHEET_NAMES.MASTER);
  var key = normCode_(item.kodeBarang);
  if (!key) return;
  var now = Date.now();
  var lastRow = sh.getLastRow();
  if (lastRow >= 2) {
    var rows = sh.getRange(2, 1, lastRow - 1, 6).getValues();
    for (var i = 0; i < rows.length; i++) {
      if (normCode_(rows[i][1]) === key || (item.id && safeStr_(rows[i][0]) === item.id)) {
        sh.getRange(i + 2, 1, 1, 6).setValues([[
          safeStr_(rows[i][0]) || genId_('mdb'),
          item.kodeBarang.trim(),
          (item.namaBarang || '').trim(),
          (item.spesifikasi || '').trim(),
          (item.satuan || '').trim(),
          now,
        ]]);
        return;
      }
    }
  }
  sh.appendRow([
    item.id || genId_('mdb'),
    item.kodeBarang.trim(),
    (item.namaBarang || '').trim(),
    (item.spesifikasi || '').trim(),
    (item.satuan || '').trim(),
    now,
  ]);
}

function upsertMasterItem(item) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var ss = getSs_();
    upsertMasterInternal_(ss, item);
    return getInitialData();
  } finally {
    lock.releaseLock();
  }
}

function importMasterBatch(items, mode, summary) {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var ss = getSs_();
    var sh = ss.getSheetByName(SHEET_NAMES.MASTER);
    var now = Date.now();
    var map = {};
    var order = [];

    if (mode === 'merge' && sh.getLastRow() >= 2) {
      var existing = sh.getRange(2, 1, sh.getLastRow() - 1, 6).getValues();
      for (var i = 0; i < existing.length; i++) {
        var ek = normCode_(existing[i][1]);
        if (!ek) continue;
        map[ek] = existing[i];
        order.push(ek);
      }
    }

    for (var j = 0; j < items.length; j++) {
      var it = items[j];
      var k = normCode_(it.kodeBarang);
      if (!k) continue;
      if (!map[k]) {
        order.push(k);
        map[k] = [it.id || genId_('mdb'), safeStr_(it.kodeBarang), safeStr_(it.namaBarang), safeStr_(it.spesifikasi), safeStr_(it.satuan), now];
      } else {
        map[k][1] = safeStr_(it.kodeBarang);
        map[k][2] = safeStr_(it.namaBarang);
        map[k][3] = safeStr_(it.spesifikasi);
        map[k][4] = safeStr_(it.satuan);
        map[k][5] = now;
      }
    }

    var out = order.map(function (k) { return map[k]; });
    var lastRow = sh.getLastRow();
    if (lastRow >= 2) sh.getRange(2, 1, lastRow - 1, 6).clearContent();
    if (out.length > 0) sh.getRange(2, 1, out.length, 6).setValues(out);

    appendLog_(ss, 'import_db', '', [], items.length, summary || ('Import DB ' + items.length + ' barang'));
    return getInitialData();
  } finally {
    lock.releaseLock();
  }
}

function deleteMasterItem(id) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var ss = getSs_();
    var sh = ss.getSheetByName(SHEET_NAMES.MASTER);
    var rowNum = findRowById_(sh, id);
    if (rowNum > 0) sh.deleteRow(rowNum);
    return getInitialData();
  } finally {
    lock.releaseLock();
  }
}

function clearMasterDb() {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var ss = getSs_();
    var sh = ss.getSheetByName(SHEET_NAMES.MASTER);
    if (sh.getLastRow() >= 2) {
      sh.getRange(2, 1, sh.getLastRow() - 1, 6).clearContent();
    }
    return getInitialData();
  } finally {
    lock.releaseLock();
  }
}

/**
 * Hapus data input saja sesuai filter tanggal & jenis (DATABASE_BARANG tetap aman!)
 * filter: { scope: 'all'|'regular'|'urgent', dateMode: 'today'|'range'|'month'|'all', startDate, endDate, monthKey }
 */
function deleteIncomingByFilter(filter) {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var ss = getSs_();
    var shMasuk = ss.getSheetByName(SHEET_NAMES.MASUK);
    var shBon = ss.getSheetByName(SHEET_NAMES.BON);
    var todayIso = Utilities.formatDate(new Date(), Session.getScriptTimeZone() || 'Asia/Jakarta', 'yyyy-MM-dd');

    var lastMasuk = shMasuk.getLastRow();
    if (lastMasuk < 2) return getInitialData();
    var rows = shMasuk.getRange(2, 1, lastMasuk - 1, 20).getValues();
    var kept = [];
    var removedIds = {};

    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      var id = safeStr_(r[0]);
      var mk = safeStr_(r[1]);
      var tgl = safeStr_(r[2]);
      var isUrg = safeBool_(r[13]);

      var scopeMatch =
        filter.scope === 'all' ||
        (filter.scope === 'regular' && !isUrg) ||
        (filter.scope === 'urgent' && isUrg);

      var dateMatch = true;
      if (filter.dateMode === 'today') dateMatch = tgl === todayIso;
      else if (filter.dateMode === 'month') dateMatch = mk === filter.monthKey;
      else if (filter.dateMode === 'range') {
        if (filter.startDate && tgl < filter.startDate) dateMatch = false;
        if (filter.endDate && tgl > filter.endDate) dateMatch = false;
      }

      if (scopeMatch && dateMatch) {
        removedIds[id] = true;
      } else {
        kept.push(r);
      }
    }

    shMasuk.getRange(2, 1, lastMasuk - 1, 20).clearContent();
    if (kept.length > 0) shMasuk.getRange(2, 1, kept.length, 20).setValues(kept);

    // Clean orphaned bons
    var lastBon = shBon.getLastRow();
    if (lastBon >= 2) {
      var bonRows = shBon.getRange(2, 1, lastBon - 1, 9).getValues();
      var keptBons = bonRows.filter(function (br) { return !removedIds[safeStr_(br[1])]; });
      shBon.getRange(2, 1, lastBon - 1, 9).clearContent();
      if (keptBons.length > 0) shBon.getRange(2, 1, keptBons.length, 9).setValues(keptBons);
    }

    return getInitialData();
  } finally {
    lock.releaseLock();
  }
}

function updateSettings(patch) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var ss = getSs_();
    var sh = ss.getSheetByName(SHEET_NAMES.SETTINGS);
    var lastRow = sh.getLastRow();
    var rows = lastRow >= 2 ? sh.getRange(2, 1, lastRow - 1, 2).getValues() : [];
    var map = {};
    for (var i = 0; i < rows.length; i++) map[safeStr_(rows[i][0])] = i;

    Object.keys(patch).forEach(function (k) {
      var v = patch[k];
      var strVal = typeof v === 'object' ? JSON.stringify(v) : String(v);
      if (map[k] !== undefined) {
        rows[map[k]][1] = strVal;
      } else {
        map[k] = rows.length;
        rows.push([k, strVal]);
      }
    });

    if (lastRow >= 2) sh.getRange(2, 1, lastRow - 1, 2).clearContent();
    if (rows.length > 0) sh.getRange(2, 1, rows.length, 2).setValues(rows);
    return getInitialData();
  } finally {
    lock.releaseLock();
  }
}

function undoBatch(logId) {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var ss = getSs_();
    var shLogs = ss.getSheetByName(SHEET_NAMES.LOGS);
    var logRow = findRowById_(shLogs, logId);
    if (logRow < 0) return getInitialData();
    var idsJson = safeStr_(shLogs.getRange(logRow, 4).getValue());
    var ids = [];
    try { ids = JSON.parse(idsJson || '[]'); } catch (e) {}
    var idSet = {};
    for (var i = 0; i < ids.length; i++) idSet[ids[i]] = true;

    var shMasuk = ss.getSheetByName(SHEET_NAMES.MASUK);
    var lastMasuk = shMasuk.getLastRow();
    if (lastMasuk >= 2 && ids.length > 0) {
      var mRows = shMasuk.getRange(2, 1, lastMasuk - 1, 20).getValues();
      var kept = mRows.filter(function (r) { return !idSet[safeStr_(r[0])]; });
      shMasuk.getRange(2, 1, lastMasuk - 1, 20).clearContent();
      if (kept.length > 0) shMasuk.getRange(2, 1, kept.length, 20).setValues(kept);
    }
    shLogs.getRange(logRow, 8).setValue('true');
    return getInitialData();
  } finally {
    lock.releaseLock();
  }
}

function clearHistoryField(field) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var ss = getSs_();
    var sh = ss.getSheetByName(SHEET_NAMES.HISTORY);
    var lastRow = sh.getLastRow();
    if (lastRow >= 2) {
      var rows = sh.getRange(2, 1, lastRow - 1, 4).getValues();
      var kept = rows.filter(function (r) { return safeStr_(r[0]) !== field; });
      sh.getRange(2, 1, lastRow - 1, 4).clearContent();
      if (kept.length > 0) sh.getRange(2, 1, kept.length, 4).setValues(kept);
    }
    return getInitialData();
  } finally {
    lock.releaseLock();
  }
}
