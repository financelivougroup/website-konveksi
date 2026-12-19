export function previousMonth(key: string) {
  const [year, month] = key.split('-').map(Number);
  return new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 7);
}

type Point = { actual: number };
export function comparisonSeries(current: Point[], previous: Point[]) {
  return Array.from({ length: Math.max(current.length, previous.length) }, (_, i) => ({
    day: i + 1, current: current[i]?.actual ?? null, previous: previous[i]?.actual ?? null,
  }));
}
