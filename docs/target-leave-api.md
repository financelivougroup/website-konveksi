# Izin pengurang Target Jahit — kontrak integrasi

API sumber belum terhubung. Migrasi `20261231000100_target_leave.sql` menyediakan sisi penerima, bukan penarik data atau persetujuan izin. Integrator server memverifikasi sumber dan memetakan identitas secara eksplisit ke `register_penjahit.id` (Penjahit). Jangan cocokkan nama, akun login, atau nomor baris. Jangan kirim atau simpan diagnosis, alasan personal, dokumen, URL, payload mentah atau token dalam data maupun log. Gunakan nama jenis umum, tanpa identitas orang. Kunci `service_role` hanya di server tepercaya, bukan browser atau aplikasi pihak ketiga.

## Satu snapshot per karyawan per tanggal Jakarta

Panggil RPC `target_leave_sync` sebagai `service_role` (role JWT dan role database). Contoh badan POST ke `rpc/target_leave_sync`, data ilustrasi:

```json
{
  "p_event_id": "422d86a8-02fb-4c80-b4a8-b9e6745fa388",
  "p_revision": 1,
  "p_staff_id": 123,
  "p_date": "2026-12-29",
  "p_code": "SAKIT_BERSURAT",
  "p_days": 0.5,
  "p_status": "approved"
}
```

- UUID opak stabil **per hari**, bukan per pengiriman. Pecah rentang ke tanggal lokal. `p_revision` bilangan bulat positif yang meningkat per UUID; boleh melompati nomor. `p_staff_id` integer positif dan `p_date` tetap. Untuk pindah tanggal/orang, batalkan hari lama dahulu lalu buat UUID baru. Tiap panggilan transaksi terpisah; pantau hasil keduanya.
- Kirim semua kolom di setiap revisi, termasuk `cancelled` dan `pending`. `p_days` hanya 0.5 atau 1, bukan 0 saat batal. Revisi mengganti, tidak menjumlahkan. Hanya satu UUID `approved` per staf/tanggal, termasuk jenis nonaktif. Konsolidasikan dua setengah hari di sumber; bila jenis berbeda dan belum ada keputusan klasifikasi, hentikan dan rekonsiliasi, jangan pilih sendiri. Hari yang hilang dari respons sumber bukan pembatalan.
- Balasan `{"result":"applied","revision":1}`; `replay` bila identik dengan versi saat ini; `stale` untuk nomor lebih rendah, tanpa menimpa data. `revision` selalu nomor terkini. Isi berbeda pada revisi tersimpan ditolak. Retry timeout atau SQLSTATE `40001` dengan jeda dan identitas/revisi sama. Jangan retry otomatis `22023` (data, identitas, revisi, jenis tidak dikenal, duplikat), `42501` (akses), `23514` (bulan final). Rekonsiliasi kesalahan di sumber; jangan membuka bulan otomatis. No-op tidak mengubah bulan final.

## RPC dashboard (`authenticated`)

- `target_leave_types()` → array `[{"code":"IZIN_KELUARGA","name":"Izin keluarga","enabled":true}]` (contoh satu elemen). `target_leave_type_save(p_code text,p_name text,p_enabled boolean)` → satu objek dengan bentuk sama. Keduanya membutuhkan Owner/Finance dan Edit `target-jahit`. Tambah dengan kode baru (`^[A-Z][A-Z0-9_]{0,63}$`, nama 1–100 karakter); kode adalah identitas, jangan daur ulang. Nonaktifkan, jangan hapus.
- `SAKIT_BERSURAT` dan `IZIN_KELUARGA` aktif sejak awal, termasuk untuk impor historis bulan terbuka. Perubahan berlaku **mulai hari penyimpanan di Asia/Jakarta**, termasuk izin hari ini dan mendatang yang sudah diterima. Versi terakhir pada hari yang sama menang; tanggal lampau memakai versi saat tanggal izin, bukan saat sinkronisasi. Jenis baru belum berlaku sebelum hari pembuatan. Pengaturan diblokir bila menyentuh bulan final.
- `target_leave_days()` → `[{"staff_id":123,"date":"2026-12-29","days":0.5}]` atau `[]`. Hanya revisi terkini `approved` dengan jenis aktif pada tanggal izin. Tanpa kode, nama, atau status. Sama dengan `target_salary_rows()` dalam `20261226113000_target_salary_approvals.sql`: wajib akses baca `expense` dan UID; Owner/Finance semua, lainnya hanya `target_self_id()` bila tertaut. Akses tim Bonus tidak memperluasnya. Bukan join gaji; frontend mencocokkan staf-bulan, mengabaikan hari nonkerja, menghitung nominal, akumulasi dan bonus. Kegagalan baca bukan nol izin.

## Pengaturan Target

Pada tab Target, Owner/Finance dengan akses Edit dapat menambahkan jenis (langsung aktif), menonaktifkan, atau mengaktifkan kembali. Kode berasal dari nama: huruf kapital ASCII dan angka, pemisah menjadi `_`. Gunakan kode yang tersimpan untuk integrasi. Sakelar menyimpan langsung dan halaman membaca ulang pengaturan serta target. Klik angka Target Cost / Posisi bergaris bawah untuk menelusuri target awal, hari kerja efektif, tanggal dan jumlah hari izin, potongan, dan target akhir. Tidak ada input izin per orang.

## Batas dengan settlement

`staff_settlement_months` menghitung Benefit dari pcs di atas target × tarif. `staff_settlement_person` membatasi `payable` dan `finalPayable` dengan surplus biaya terhadap gaji dan pembayaran; jalur pembayaran memeriksa `finalPayable`. Tidak ada pengurangan izin dalam rumus server itu. Bonus Target setelah penyesuaian tampilan **bukan** otorisasi pembayaran Benefit. Jika kedua angka harus sama, perlu keputusan dan perubahan terpisah termasuk snapshot, alokasi, dan validasi pembayaran. Integrasi ini tidak menulis gaji, Expense, pembayaran, pcs atau target produksi.

## Uji lokal

Gunakan hanya klon sekali pakai skema `konveksi_local` yang diperiksa melalui Supabase MCP, bukan database bersama. Siapkan profil fixture untuk setiap peran dan aturan Gudang (`20261230183000_gudang_access.sql`). Dalam satu `BEGIN … ROLLBACK`, pastikan prasyarat akses, `kpi_write_gate`, dan `target_salary_rows` tersedia. Bila RPC gaji belum ada, muat hanya definisi view dan RPC beserta ACL dari awal migrasi gaji sampai sebelum komentar `Both planning_target_list`, dalam transaksi yang sama. Jalankan migrasi izin dua kali, lalu `supabase/tests/target_leave.sql`. Cek objek dan jumlah baris kembali ke kondisi awal setelah rollback. Jangan gunakan fixture di produksi.
