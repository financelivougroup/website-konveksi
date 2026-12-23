export function costingNotice(rows: readonly { kind: string }[]): string {
  const count = rows.filter(row => row.kind === 'COSTING').length;
  return count ? `${count} costing menunggu persetujuan` : '';
}
