import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../auth';
import { fetchAdminUser, fetchAdminUsers, mutateAdminUser } from '../api/adminUsers.api';

export function useAdminUsers(filters) {
  const { data: user } = useAuth();
  return useQuery({ queryKey: ['admin', 'users', user?.id, filters],
    queryFn: ({ signal }) => fetchAdminUsers(filters, signal), enabled: user?.role === 'admin', retry: false });
}
export function useAdminUser(id) {
  const { data: user } = useAuth();
  return useQuery({ queryKey: ['admin', 'users', user?.id, 'detail', id],
    queryFn: ({ signal }) => fetchAdminUser(id, signal), enabled: !!id && user?.role === 'admin', retry: false });
}
export function useAdminUserMutation() {
  const client = useQueryClient();
  return useMutation({ mutationFn: mutateAdminUser, onSuccess: async () => {
    await client.invalidateQueries({ queryKey: ['admin', 'users'] });
    await client.invalidateQueries({ queryKey: ['admin', 'dashboard'] });
    await client.invalidateQueries({ queryKey: ['auth', 'user'] });
  } });
}
