import { apiClient } from '../../../lib/apiClient';

export const fetchAdminUsers = (filters, signal) => apiClient(`/admin/users?${new URLSearchParams(filters)}`, { signal });
export const fetchAdminUser = (id, signal) => apiClient(`/admin/users/${id}`, { signal });
export function mutateAdminUser({ id, action, input }) {
  const routes = { profile: ['', 'PATCH'], role: ['/role', 'PATCH'], revoke: ['/revoke-sessions', 'POST'], delete: ['', 'DELETE'] };
  const [suffix, method] = routes[action];
  return apiClient(`/admin/users/${id}${suffix}`, { method, body: input });
}
