import { apiClient } from '../../../lib/apiClient';
export const fetchReviews = (productId, filters, signal) => apiClient(`/products/${productId}/reviews?${new URLSearchParams(filters)}`, { signal });
export const fetchEligibility = (productId, signal) => apiClient(`/products/${productId}/reviews/eligibility`, { signal });
export const fetchMyReviews = (page, signal) => apiClient(`/reviews/mine?page=${page}`, { signal });
export const saveReview = ({ productId, reviewId, input }) => apiClient(reviewId ? `/reviews/${reviewId}` : `/products/${productId}/reviews`, { method: reviewId ? 'PATCH' : 'POST', body: input });
export const deleteReview = (id) => apiClient(`/reviews/${id}`, { method: 'DELETE' });
export const fetchAdminReviews = (page, signal, sort = 'newest') => apiClient(`/admin/reviews?page=${page}${sort === 'newest' ? '' : `&sort=${sort}`}`, { signal });
export const moderateReview = ({ id, hidden, reason }) => apiClient(`/admin/reviews/${id}`, { method: 'PATCH', body: { hidden, reason } });
