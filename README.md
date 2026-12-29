# Data Barang CTGD — Vercel + Google Sheets

Aplikasi web Data Barang CTGD. Frontend berjalan di Vercel, sedangkan data dan proses bisnis tetap menggunakan Google Sheets melalui Google Apps Script sebagai backend privat.

## Arsitektur

- `index.html`: antarmuka aplikasi.
- `api/index.js`: Vercel serverless API, autentikasi sesi, dan pemeriksaan hak akses.
- `code.gs`: backend Google Apps Script dengan endpoint bridge.
- `setup.gs`: pembuatan sheet dan header database.

Browser tidak berkomunikasi langsung dengan Google Apps Script. Semua permintaan melewati `/api` di Vercel. Cookie sesi bersifat HttpOnly, Secure, dan SameSite=Lax. Visitor hanya dapat membaca data; operasi perubahan memerlukan sesi admin.

## 1. Siapkan Google Sheets

1. Buat atau buka Google Spreadsheet yang akan menjadi database.
2. Dari spreadsheet, buka **Extensions → Apps Script**.
3. Ganti isi file `Code.gs` dengan isi `code.gs` dari repository.
4. Buat file script `setup.gs` dan salin isi file `setup.gs` dari repository.
5. Jalankan fungsi `setupDatabase` satu kali dan setujui izin Google.
6. Pastikan tab berikut tersedia: `DATA_MASUK`, `DATA_BON`, `DATABASE_BARANG`, `RIWAYAT_INPUT`, `LOG_AKTIVITAS`, dan `PENGATURAN`.
7. Jangan jalankan `seedSampleData` pada spreadsheet produksi kecuali memang ingin menambahkan data contoh.

## 2. Buat rahasia penghubung Apps Script

1. Di Apps Script buka **Project Settings**.
2. Pada **Script Properties**, tambahkan:
   - Property: `CTGD_BRIDGE_SECRET`
   - Value: rahasia acak panjang minimal 32 karakter.
   - Property: `SPREADSHEET_ID`
   - Value: ID spreadsheet dari URL Google Sheets (bagian di antara `/d/` dan `/edit`).
3. Simpan nilai rahasia ini. Nilainya harus sama persis dengan environment variable Vercel `APPS_SCRIPT_SHARED_SECRET`.
4. Jangan memasukkan nilai rahasia ke file repository atau frontend.

Contoh membuat rahasia acak di terminal:
```bash
openssl rand -hex 32
```

## 3. Deploy Apps Script sebagai backend

1. Klik **Deploy → New deployment**.
2. Pilih type **Web app**.
3. Set **Execute as: Me**.
4. Set **Who has access: Anyone**. Akses publik diperlukan agar Vercel dapat memanggil endpoint; operasi tetap ditolak kecuali permintaan memiliki bridge secret yang benar.
5. Klik **Deploy**, setujui izin, lalu salin URL Web App yang berakhiran `/exec`.
6. Simpan URL itu untuk environment variable `APPS_SCRIPT_URL` di Vercel.
7. Setiap kali mengubah kode Apps Script, buat **New version** lalu perbarui deployment yang sama.

> URL Apps Script adalah endpoint backend, bukan alamat aplikasi yang dibagikan kepada pengguna.

## 4. Import project ke Vercel

1. Buka https://vercel.com/ dan login menggunakan GitHub.
2. Klik **Add New → Project**.
3. Import repository `aufiq414-crypto/Databarang_v01`.
4. Pilih branch `feat/vercel-deployment` untuk menguji perubahan ini.
5. Framework Preset: **Other**.
6. Root Directory: `./`.
7. Build Command: kosongkan.
8. Output Directory: `.`.
9. Install Command: kosongkan.

## 5. Tambahkan Environment Variables di Vercel

Buka **Project → Settings → Environment Variables** dan tambahkan:

| Name | Value |
|---|---|
| `APPS_SCRIPT_URL` | URL Web App Apps Script yang berakhiran `/exec` |
| `APPS_SCRIPT_SHARED_SECRET` | Nilai yang sama dengan `CTGD_BRIDGE_SECRET` |
| `SESSION_SECRET` | Rahasia acak baru minimal 32 karakter, khusus untuk menandatangani sesi |
| `ADMIN_USERS_JSON` | JSON daftar akun admin baru |

Contoh format `ADMIN_USERS_JSON` (ganti seluruh nilai contoh):
```json
[
  {
    "username": "admin-baru",
    "password": "GANTI_DENGAN_PASSWORD_UNIK_YANG_PANJANG",
    "label": "Administrator"
  }
]
```

Gunakan password unik yang panjang. Jangan memakai kembali password yang pernah tersimpan di versi lama repository. Aktifkan environment untuk **Production**, **Preview**, dan **Development** sesuai kebutuhan.

Jangan pernah menggunakan prefix `NEXT_PUBLIC_` atau menaruh secret di `index.html`.

## 6. Deploy dan uji

1. Klik **Deploy** di Vercel.
2. Buka URL deployment.
3. Login menggunakan akun yang disimpan pada `ADMIN_USERS_JSON`.
4. Uji baca data, input manual, paste batch, edit/hapus barang, input/edit/hapus bon, database barang, import, export, pengaturan, riwayat, dan undo.
5. Buka jendela privat atau browser lain dan login sebagai Visitor. Pastikan data dapat dilihat tetapi semua perubahan ditolak.
6. Periksa **Vercel → Logs** jika API mengembalikan error.
7. Lakukan pengujian dengan data uji terlebih dahulu sebelum pemakaian operasional.

## Keamanan dan batasan

- Password admin lama yang pernah berada di source code harus dianggap sudah terekspos. Buat password baru dan jangan gunakan kredensial lama.
- Sesi ditandatangani server dan disimpan pada cookie HttpOnly selama 12 jam.
- Endpoint Vercel membatasi aksi backend dengan allowlist dan memblokir operasi tulis untuk Visitor.
- Apps Script menerima perintah hanya dengan bridge secret yang disimpan pada Script Properties.
- Jangan membagikan URL deployment Apps Script sebagai aplikasi pengguna.
- Lakukan backup spreadsheet sebelum migrasi dan sebelum pengujian operasi hapus/import.
- Saat ini bridge secret dibagikan antara Vercel dan Apps Script; rotasi kedua nilai secara bersamaan jika pernah terekspos.
- Sebelum penggunaan publik berskala besar, tambahkan rate limiting dan audit log autentikasi pada lapisan API.

## Troubleshooting

- **Konfigurasi server belum lengkap**: periksa keempat environment variable, lalu Redeploy.
- **Akses backend ditolak**: pastikan `APPS_SCRIPT_SHARED_SECRET` sama persis dengan Script Property `CTGD_BRIDGE_SECRET`.
- **Respons backend tidak valid / HTML muncul**: pastikan `APPS_SCRIPT_URL` memakai URL deployment Web App `/exec`, bukan URL editor.
- **Sheet tidak ditemukan**: pastikan Apps Script terikat ke spreadsheet yang benar dan `setupDatabase` sudah dijalankan.
- **Perubahan Apps Script tidak terlihat**: buat versi deployment Apps Script baru dan update deployment Web App.

## Catatan

Repository ini tidak menyimpan kredensial, spreadsheet ID, maupun URL backend produksi. Administrator harus mengisi semua secret pada konfigurasi deployment. Deployment belum dapat dinyatakan siap produksi sebelum seluruh pengujian di atas berhasil.
