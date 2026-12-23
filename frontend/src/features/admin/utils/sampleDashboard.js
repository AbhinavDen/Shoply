// Fictional daily order counts and payment totals for 1–14 November 2026.
const statuses = ['paid', 'confirmed', 'shipped', 'delivered', 'cancelled'];
const sampleDays = [
  { counts: [3, 5, 6, 34, 2], gross: 2590000, refunds: 82000 },
  { counts: [1, 4, 9, 48, 3], gross: 3410000, refunds: 120000 },
  { counts: [1, 3, 6, 45, 2], gross: 2870000, refunds: 75000 },
  { counts: [2, 4, 8, 41, 2], gross: 3040000, refunds: 92000 },
  { counts: [2, 5, 5, 53, 3], gross: 3680000, refunds: 134000 },
  { counts: [3, 6, 9, 57, 4], gross: 4210000, refunds: 156000 },
  { counts: [2, 6, 7, 45, 3], gross: 3390000, refunds: 98000 },
  { counts: [3, 5, 9, 39, 3], gross: 3250000, refunds: 126000 },
  { counts: [4, 7, 10, 56, 4], gross: 4510000, refunds: 152000 },
  { counts: [5, 9, 12, 72, 4], gross: 5480000, refunds: 184000 },
  { counts: [7, 10, 15, 52, 4], gross: 4790000, refunds: 165000 },
  { counts: [12, 13, 17, 48, 5], gross: 5180000, refunds: 193000 },
  { counts: [13, 17, 20, 32, 3], gross: 4630000, refunds: 127000 },
  { counts: [18, 19, 8, 18, 3], gross: 3570000, refunds: 119000 },
];

export function getSampleDashboard(days) {
  const firstDay = sampleDays.length - days;
  const selected = sampleDays.slice(firstDay);
  const daily = selected.map(({ counts }, index) => ({
    date: `2026-11-${String(firstDay + index + 1).padStart(2, '0')}`,
    count: counts.reduce((total, count) => total + count, 0),
  }));
  return {
    orders: {
      daily,
      total: daily.reduce((total, day) => total + day.count, 0),
      statuses: statuses.map((status, index) => ({
        status,
        count: selected.reduce((total, day) => total + day.counts[index], 0),
      })),
    },
    grossPaymentsMinor: selected.reduce((total, day) => total + day.gross, 0),
    refundsMinor: selected.reduce((total, day) => total + day.refunds, 0),
  };
}
