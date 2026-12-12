/**
 * Saklar sementara: semua tahap produksi boleh diubah walau order sudah
 * melewati tahap tersebut (bahkan sudah COMPLETED).
 *
 * Backend mengikuti saklar yang sama lewat `app_settings.production_edit_all_stages`
 * dan helper `public.production_edit_all_stages()`.
 *
 * Untuk mengembalikan perilaku normal: ubah nilainya ke `false` di sini, dan
 * set `{"enabled": false}` pada baris `app_settings` tersebut.
 */
export const EDIT_ANY_STAGE = true;
