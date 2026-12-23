// B and G are one-based internal ordinals. Client B-xx may follow a different sequence.
const internalPO = /^PO\/[^/\s]+\/\d{2}(?:0[1-9]|1[0-2])\/P\d{3,}\/B(\d{2,})\/G(\d{4,})$/i;

export function kanbanOrderHistory(konveksiCode?: string | null, clientCode?: string | null) {
  // Legacy imports can have the two columns reversed. Never infer counts from a filtered page.
  const candidates = new Set([konveksiCode, clientCode]
    .map(value => value?.trim() ?? '')
    .filter(value => internalPO.test(value)));
  const unknown = { restock: null, repeat: null };
  if (candidates.size !== 1) return unknown;
  const match = internalPO.exec([...candidates][0]);
  if (!match) return unknown;
  const batch = Number(match[1]);
  const overall = Number(match[2]);
  if (!Number.isSafeInteger(batch) || !Number.isSafeInteger(overall) || batch < 1 || overall < batch) return unknown;
  return { restock: batch - 1, repeat: overall - 1 };
}
