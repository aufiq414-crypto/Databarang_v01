/**
 * ============================================================
 * LOGMASUK & BON — SETUP.GS (Google Apps Script)
 * ============================================================
 * Cara pakai:
 * 1. Buka Google Sheets baru (atau yang ingin dipakai).
 * 2. Klik menu Extensions -> Apps Script.
 * 3. Buat 3 file di editor Apps Script:
 *    - setup.gs   (isi dengan file ini)
 *    - code.gs    (isi dengan file code.gs)
 *    - index.html (isi dengan file index.html)
 * 4. Pilih fungsi `setupDatabase` di toolbar atas lalu klik RUN (Jalankan).
 * 5. Opsional: jalankan `seedSampleData` jika ingin mengisi data contoh awal.
 * 6. Klik Deploy -> New deployment -> Web app:
 *    - Execute as: Me
 *    - Who has access: Anyone (atau Only myself / Anyone with Google account)
 * 7. Buka URL Web App yang muncul!
 */

var SHEET_NAMES = {
  MASUK: 'DATA_MASUK',
  BON: 'DATA_BON',
  MASTER: 'DATABASE_BARANG',
  HISTORY: 'RIWAYAT_INPUT',
  LOGS: 'LOG_AKTIVITAS',
  SETTINGS: 'PENGATURAN',
};

var DEFAULT_HEADERS_AQ = [
  'TGL',
  'SUPPLIER',
  'KODE BARANG',
  'NAMA BARANG',
  'KETERANGAN TAMBAHAN',
  'QTY',
  'SATUAN',
  'NOSP',
  'NO',
  'STASIUN',
  'TGG JAWAB',
  'TGL BON',
  'JML BON',
  'STASIUN',
  'PENERIMA',
  'DIBERIKAN',
  'PROSES',
];

function setupDatabase() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();

  // 1. DATA_MASUK
  var shMasuk = ensureSheet_(ss, SHEET_NAMES.MASUK, [
    'ID',
    'MONTH_KEY',
    'TGL',
    'SUPPLIER',
    'KODE_BARANG',
    'NAMA_BARANG',
    'KETERANGAN',
    'QTY',
    'SATUAN',
    'NOSP',
    'NO',
    'STASIUN',
    'TGG_JAWAB',
    'IS_URGENT',
    'MATCH_STATUS',
    'ORIGINAL_KODE',
    'ORIGINAL_NAMA',
    'BATCH_ID',
    'CREATED_AT',
    'UPDATED_AT',
  ], '#c5d9a4', [130, 85, 95, 140, 105, 220, 210, 70, 75, 105, 110, 115, 100, 80, 95, 105, 180, 110, 110, 110]);
  shMasuk.getRange('B:F').setNumberFormat('@');
  shMasuk.getRange('I:M').setNumberFormat('@');

  // 2. DATA_BON
  var shBon = ensureSheet_(ss, SHEET_NAMES.BON, [
    'ID_BON',
    'ID_MASUK',
    'TGL_BON',
    'JML_BON',
    'STASIUN',
    'PENERIMA',
    'DIBERIKAN',
    'PROSES',
    'CREATED_AT',
  ], '#f6b485', [120, 130, 95, 80, 120, 130, 110, 110, 115]);
  shBon.getRange('C:C').setNumberFormat('@');
  shBon.getRange('E:H').setNumberFormat('@');

  // 3. DATABASE_BARANG
  var shMaster = ensureSheet_(ss, SHEET_NAMES.MASTER, [
    'ID',
    'KODE_BARANG',
    'NAMA_BARANG',
    'SPESIFIKASI',
    'SATUAN',
    'UPDATED_AT',
  ], '#bfdbfe', [120, 125, 260, 260, 85, 115]);
  shMaster.getRange('B:E').setNumberFormat('@');

  // 4. RIWAYAT_INPUT
  ensureSheet_(ss, SHEET_NAMES.HISTORY, [
    'FIELD',
    'VALUE',
    'COUNT',
    'LAST_USED',
  ], '#e2e8f0', [120, 220, 75, 120]);

  // 5. LOG_AKTIVITAS
  ensureSheet_(ss, SHEET_NAMES.LOGS, [
    'ID',
    'TYPE',
    'MONTH_KEY',
    'ITEM_IDS_JSON',
    'COUNT',
    'SUMMARY',
    'CREATED_AT',
    'UNDONE',
  ], '#fde68a', [120, 115, 90, 200, 65, 280, 120, 70]);

  // 6. PENGATURAN
  var shSet = ensureSheet_(ss, SHEET_NAMES.SETTINGS, [
    'KEY',
    'VALUE',
  ], '#cbd5e1', [220, 420]);
  shSet.getRange('A:B').setNumberFormat('@');

  // Seed default settings if empty
  if (shSet.getLastRow() < 2) {
    var nowMonth = Utilities.formatDate(new Date(), Session.getScriptTimeZone() || 'Asia/Jakarta', 'yyyy-MM');
    var defaults = [
      ['nonCodeList', JSON.stringify(['3900.000', '3900', '0', '-', 'NON KODE', 'NON-KODE'])],
      ['activeMonth', nowMonth],
      ['defaultTggJawab', ''],
      ['autoCorrectNama', 'true'],
      ['autoFillSatuanIfEmpty', 'true'],
      ['autoFillKeteranganIfEmpty', 'true'],
      ['bonDateFormat', 'space'],
      ['columnHeaders', JSON.stringify(DEFAULT_HEADERS_AQ)],
    ];
    shSet.getRange(2, 1, defaults.length, 2).setValues(defaults);
  }

  SpreadsheetApp.getUi && SpreadsheetApp.getActiveSpreadsheet().toast('Setup database LogMasuk & Bon selesai!', 'Berhasil', 5);
  Logger.log('Setup database LogMasuk & Bon selesai.');
}

function ensureSheet_(ss, name, headers, bgColor, colWidths) {
  var sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
  }
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  }
  var hdrRange = sheet.getRange(1, 1, 1, headers.length);
  hdrRange
    .setBackground(bgColor)
    .setFontWeight('bold')
    .setFontSize(10)
    .setHorizontalAlignment('center')
    .setVerticalAlignment('middle');
  sheet.setRowHeight(1, 28);
  sheet.setFrozenRows(1);

  if (colWidths) {
    for (var i = 0; i < colWidths.length; i++) {
      sheet.setColumnWidth(i + 1, colWidths[i]);
    }
  }
  return sheet;
}

/**
 * Opsional: Isi data contoh awal sesuai format lampiran Excel Anda.
 */
function seedSampleData() {
  setupDatabase();
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var shMaster = ss.getSheetByName(SHEET_NAMES.MASTER);
  var shMasuk = ss.getSheetByName(SHEET_NAMES.MASUK);
  var shBon = ss.getSheetByName(SHEET_NAMES.BON);
  var now = Date.now();

  if (shMaster.getLastRow() < 2) {
    var masters = [
      ['m_3086_020', '3086.020', 'SEPATU KARET', 'Boot karet safety standar pabrik', 'set', now],
      ['m_3021_246', '3021.246', 'ELECTRODE,HARDFACING', '3.2 MM; NS 8837 (HV-90); NIKKO STEEL', 'kg', now],
      ['m_3024_002', '3024.002', 'OKSIGEN', '7.00 M3', 'buah', now],
      ['m_3091_045', '3091.045', 'BRAND SLANG (HOSE PEMADAM API)', 'DIA. 2 IN X 20 M; DENGAN STORS KOPLING', 'buah', now],
      ['m_3039_002', '3039.002', 'ROCKWOOL', 'DENSITY 80 KG/M2 TEBAL 50 MM UKURAN 600 X 5000', 'buah', now],
      ['m_3059_506', '3059.506', 'KLEM SLANG # 2"', '# 2"', 'buah', now],
      ['m_3082_017', '3082.017', 'LAMPU SENTER', 'LED standar kerja', 'buah', now],
      ['m_3054_023', '3054.023', 'STEEL,CARBON,ROUND BAR,SOLID', '25.00 MM, ST 42', 'buah', now],
      ['m_3091_019', '3091.019', 'HEAD LAMP', 'LED Rechargeable', 'buah', now],
    ];
    shMaster.getRange(2, 1, masters.length, 6).setValues(masters);
  }

  if (shMasuk.getLastRow() < 2) {
    var items = [
      ['demo_1', '2026-12', '2026-12-01', 'DSJ 1202', '3900.000', 'KOP KACA 3 KAKI', '', 3, 'buah', 'PAB261110', 'PO362/1838', 'MASAKAN', 'RONI W', 'false', 'non_code', '3900.000', 'KOP KACA 3 KAKI', '', now, now],
      ['demo_2', '2026-12', '2026-12-01', 'DSJ 1204', '3086.020', 'SEPATU KARET', '40=3SET ,41=2SET ,41=2SET ,42=5SET ,43=6SET', 16, 'set', 'PAB261173', 'PO369/1846', 'PUTERAN', 'RONI W', 'false', 'exact', '3086.020', 'SEPATU KARET', '', now + 1, now + 1],
      ['demo_3', '2026-12', '2026-12-01', 'DSJ 1205', '3900.000', 'SELANG PEMADAM', '1,5"X30M', 2, 'buah', 'TUK260182', 'PO030/1403', 'KEAMANAN', 'RONI W', 'false', 'non_code', '3900.000', 'SELANG PEMADAM', '', now + 2, now + 2],
      ['demo_4', '2026-12', '2026-12-01', 'TIGA PUTRA 1804', '3021.246', 'ELECTRODE,HARDFACING', '3.2 MM; NS 8837 (HV-90); NIKKO STEEL', 45, 'kg', 'TEK260458', 'PO335/1804', 'GILINGAN', 'P.GIANTO', 'false', 'exact', '3021.246', 'ELECTRODE,HARDFACING', '', now + 3, now + 3],
      ['demo_5', '2026-12', '2026-12-02', 'SAKTI 2479', '3900.000', 'BAUT MUR BAJA 16 X 75 FUUL DRAT', '', 100, 'buah', 'TEK260410', 'PO164/1544', 'KETEL', 'YUDHIS', 'false', 'non_code', '3900.000', 'BAUT MUR BAJA 16 X 75 FUUL DRAT', '', now + 4, now + 4],
    ];
    shMasuk.getRange(2, 1, items.length, 20).setValues(items);

    var bons = [
      ['bon_d1', 'demo_2', '2026-12-02', 16, 'PUTERAN', 'FAUZI', 'AFRIS', 'TAUFIQ', now + 10],
      ['bon_d2', 'demo_3', '2026-12-02', 2, 'DAMKAR', 'ARIL', 'RONI W', 'DANIEL', now + 11],
      ['bon_d3', 'demo_4', '2026-12-09', 45, 'GILINGAN', 'IFAN', 'YUDHIS', 'TAUFIQ', now + 12],
      ['bon_d4', 'demo_5', '2026-12-08', 100, 'KETEL', 'SUHARTONO', 'AGUS M', 'DANIEL', now + 13],
    ];
    shBon.getRange(2, 1, bons.length, 9).setValues(bons);
  }

  Logger.log('Data contoh berhasil ditambahkan.');
}
