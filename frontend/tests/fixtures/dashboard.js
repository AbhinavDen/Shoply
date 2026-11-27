export function dashboardFixture() {
  return {
    period: { days: 30, startAt: '2026-10-28T23:00:00Z', endAt: '2026-11-27T12:00:00Z', timezone: 'Europe/Stockholm' },
    orders: { total: 0, customers: 0, readyToShip: 0, awaitingPayment: 0, shipped: 0,
      pendingCancellations: 0, refundsSubmittedMinor: 0, daily: [], statuses: [], recent: [] },
    products: { total: 0, active: 0, draft: 0, archived: 0, categories: 0, lowStock: 0, outOfStock: 0, stockAlerts: [] },
    payments: { successfulPaymentsMinor: 0, needsReview: 0 },
  };
}
