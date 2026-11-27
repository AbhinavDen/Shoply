import { apiClient } from '../../../lib/apiClient';

export function fetchDashboard(days, signal) {
  return apiClient(`/admin/dashboard?days=${encodeURIComponent(days)}`, { signal });
}
