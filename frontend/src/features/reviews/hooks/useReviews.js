import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../auth';
import * as api from '../api/reviews.api';
export function useReviews(productId, filters) {
  return useQuery({ queryKey: ['reviews', 'product', productId, filters], queryFn: ({ signal }) => api.fetchReviews(productId, filters, signal), retry: false });
}
export function useEligibility(productId) {
  const { data: user } = useAuth();
  return useQuery({ queryKey: ['reviews', 'eligibility', user?.id, productId], queryFn: ({ signal }) => api.fetchEligibility(productId, signal), enabled: Boolean(user), retry: false });
}
export function useReviewList(page, admin = false, sort = 'newest') {
  const { data: user } = useAuth();
  return useQuery({ queryKey: ['reviews', admin ? 'admin' : 'mine', user?.id, page, sort], queryFn: ({ signal }) => admin ? api.fetchAdminReviews(page, signal, sort) : api.fetchMyReviews(page, signal), enabled: Boolean(user), retry: false });
}
export function useReviewMutation(action) {
  const client = useQueryClient();
  return useMutation({ mutationFn: action === 'delete' ? api.deleteReview : action === 'moderate' ? api.moderateReview : api.saveReview,
    retry: false, onSuccess: () => Promise.all([
      client.invalidateQueries({ queryKey: ['reviews'] }), client.invalidateQueries({ queryKey: ['products'] }),
      client.invalidateQueries({ queryKey: ['orders'] }),
      client.invalidateQueries({ queryKey: ['admin', 'product'] }),
    ]),
  });
}
