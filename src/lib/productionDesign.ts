type OrderGroup = { sourceOrderId?: string; workOrders: { sourceOrderId?: string }[] };
type Preparation = { snapshot: { source: { clientId: string }; sampleCode: string } | null };

export function productionDesign(group: OrderGroup, preparations: Record<string, Preparation>) {
  const id = group.sourceOrderId ?? group.workOrders[0]?.sourceOrderId;
  if (!id || !group.workOrders.every(wo => wo.sourceOrderId === id)) return;
  const snapshot = preparations[id]?.snapshot;
  if (snapshot) return { clientId: snapshot.source.clientId, sampleCode: snapshot.sampleCode };
}
