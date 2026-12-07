/** Start/retry an already saved order. Never repeat the create transaction. */
export async function startSavedProductionOrder(
  orderId: string,
  actor: string,
  pull: (id: string, actor: string) => Promise<{ error: { message: string } | null }>,
): Promise<void> {
  try {
    const { error } = await pull(orderId, actor);
    if (error) throw new Error(error.message);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Order ${orderId} tersimpan, tetapi belum dapat masuk produksi. Coba lagi untuk order yang sama, atau buka kembali dari kolom NEW. ${reason}`);
  }
}
