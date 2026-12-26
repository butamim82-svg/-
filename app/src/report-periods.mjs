const monthName = new Intl.DateTimeFormat('ar-AE', { month: 'short', timeZone: 'UTC' });
const monthAndYear = new Intl.DateTimeFormat('ar-AE', { month: 'long', year: 'numeric', timeZone: 'UTC' });

export function reportMonths({ from, to }, valuesByMonth, missingValues) {
  const lastMonth = to.slice(0, 7);
  const entries = [];
  for (const date = new Date(from.slice(0, 7) + '-01T00:00:00Z'); ; date.setUTCMonth(date.getUTCMonth() + 1)) {
    const key = date.toISOString().slice(0, 7);
    entries.push({ label: monthAndYear.format(date), shortLabel: monthName.format(date),
      values: valuesByMonth.get(key) ?? missingValues });
    if (key === lastMonth) return entries;
  }
}
