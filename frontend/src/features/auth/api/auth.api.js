import { apiClient } from '../../../lib/apiClient';

export async function getCurrentUser({ signal }) {
  try {
    const result = await apiClient('/auth/me', { signal });
    return result.user;
  } catch (error) {
    if (error.status === 401) return null;
    throw error;
  }
}

export const submitAuth = (mode, body) => apiClient(`/auth/${mode}`, { method: 'POST', body });
export const getDemoAvailability = ({ signal }) => apiClient('/auth/demo', { signal });
export const endSession = (everywhere) => apiClient(everywhere ? '/auth/logout-all' : '/auth/logout', { method: 'POST' });
export const updateProfile = (body) => apiClient('/auth/me', { method: 'PATCH', body });
export const requestPasswordReset = (body) => apiClient('/auth/forgot-password', { method: 'POST', body });
export const resetPassword = (body) => apiClient('/auth/reset-password', { method: 'POST', body });
export const changePassword = (body) => apiClient('/auth/change-password', { method: 'POST', body });
export const resendVerification = () => apiClient('/auth/resend-verification', { method: 'POST', body: {} });
export const verifyEmail = (body) => apiClient('/auth/verify-email', { method: 'POST', body });
export const cancelEmailChange = () => apiClient('/auth/cancel-email-change', { method: 'POST', body: {} });
