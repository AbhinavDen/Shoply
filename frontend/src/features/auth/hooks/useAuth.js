import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getCurrentUser, getDemoAvailability, submitAuth, endSession, updateProfile, requestPasswordReset, resetPassword, changePassword, resendVerification, verifyEmail, cancelEmailChange } from '../api/auth.api.js';

const userKey = ['auth', 'user'];

async function replaceUser(client, user) {
  await client.cancelQueries();
  // Clear data from the previous account while retaining active auth observers.
  client.removeQueries({ predicate: ({ queryKey }) => queryKey[0] !== 'auth' || queryKey[1] !== 'user' });
  client.setQueryData(userKey, user);
}

export function useAuth() {
  return useQuery({ queryKey: userKey, queryFn: getCurrentUser, retry: false, staleTime: 30_000 });
}

export function useDemoAvailability() {
  return useQuery({ queryKey: ['auth', 'demo'], queryFn: getDemoAvailability, retry: false, staleTime: 30_000 });
}

export function useUpdateProfile() {
  const client = useQueryClient();
  const userId = client.getQueryData(userKey)?.id;
  return useMutation({
    mutationFn: updateProfile,
    onMutate: () => client.cancelQueries({ queryKey: userKey }),
    onSuccess: ({ user }) => {
      if (client.getQueryData(userKey)?.id === userId) client.setQueryData(userKey, user);
    },
    onError: (error) => {
      if (error.status === 401 && client.getQueryData(userKey)?.id === userId) return replaceUser(client, null);
    },
  });
}

export function useAuthSubmit(mode) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body) => submitAuth(mode, body),
    onSuccess: ({ user }) => replaceUser(client, user),
  });
}

export function usePasswordRecovery(reset) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: reset ? resetPassword : requestPasswordReset,
    retry: false,
    gcTime: 0,
    onSuccess: () => reset ? replaceUser(client, null) : undefined,
  });
}

export function useChangePassword() {
  const client = useQueryClient();
  const userId = client.getQueryData(userKey)?.id;
  return useMutation({
    mutationFn: changePassword,
    retry: false,
    gcTime: 0,
    onSuccess: async ({ user }) => {
      if (client.getQueryData(userKey)?.id !== userId) return;
      await client.cancelQueries({ queryKey: userKey });
      if (client.getQueryData(userKey)?.id === userId) client.setQueryData(userKey, user);
    },
    onError: (error) => {
      if (error.status === 401 && client.getQueryData(userKey)?.id === userId) return replaceUser(client, null);
    },
  });
}

export function useLogout() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: endSession,
    onSuccess: () => replaceUser(client, null),
    onError: (error) => {
      if (error.status === 401) return replaceUser(client, null);
    },
  });
}

export function useEmailVerification(action) {
  const client = useQueryClient();
  const userId = client.getQueryData(userKey)?.id;
  return useMutation({
    mutationFn: action === 'verify' ? verifyEmail : action === 'cancel' ? cancelEmailChange : resendVerification,
    retry: false,
    gcTime: 0,
    onSuccess: async (result) => {
      if (action === 'verify') return client.invalidateQueries({ queryKey: userKey });
      if (client.getQueryData(userKey)?.id !== userId) return;
      if (action === 'resend') return client.invalidateQueries({ queryKey: userKey });
      await client.cancelQueries({ queryKey: userKey });
      if (result.user && client.getQueryData(userKey)?.id === userId) client.setQueryData(userKey, result.user);
    },
    onError: (error) => {
      if (action !== 'verify' && error.status === 401 && client.getQueryData(userKey)?.id === userId) return replaceUser(client, null);
    },
  });
}
