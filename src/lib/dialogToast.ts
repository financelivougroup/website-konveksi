/** Notifikasi berada di luar dialog; mengkliknya tidak boleh menutup dialog. */
export function keepOpenForToast(event: { target: EventTarget | null; preventDefault: () => void }) {
  if (event.target instanceof Element && event.target.closest('[data-sonner-toaster]')) event.preventDefault();
}
