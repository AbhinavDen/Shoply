import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../../auth';
import { fetchDashboard } from '../api/dashboard.api';

export function useDashboard(days) {
  const { data: user } = useAuth();
  return useQuery({
    queryKey: ['admin', 'dashboard', user?.id, days],
    queryFn: ({ signal }) => fetchDashboard(days, signal),
    enabled: user?.role === 'admin', retry: false,
  });
}
