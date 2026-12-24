import type { Me, Permission } from '@hrms/shared';
import { holds } from '@hrms/shared';
import { MutationCache, QueryCache, QueryClient, useQuery } from '@tanstack/react-query';
import { api, ApiError } from './api.ts';

const ME = ['me'];

/**
 * Drops everything loaded for the last person. "me" is set to null rather than removed, because
 * pages showing it would not notice a removal.
 */
export function forgetSession() {
  queryClient.setQueryData(ME, null);
  queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== ME[0] });
}

/** When a session ends, whichever request notices sends the whole app back to the sign-in page. */
const noticeSignOut = (error: Error) => {
  if (error instanceof ApiError && error.code === 'not_signed_in' && queryClient.getQueryData(ME)) {
    forgetSession();
  }
};

export const queryClient: QueryClient = new QueryClient({
  queryCache: new QueryCache({ onError: noticeSignOut }),
  mutationCache: new MutationCache({ onError: noticeSignOut }),
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: (count, error) => count < 2 && error instanceof ApiError && (error.status === 0 || error.status >= 500),
    },
  },
});

/** The signed-in person, or null. */
export const useMe = () =>
  useQuery({
    queryKey: ME,
    queryFn: () =>
      api.get<Me>('/me').catch((error: unknown) => {
        if (error instanceof ApiError && error.status === 401) return null;
        throw error;
      }),
  });

export const refreshMe = () => queryClient.invalidateQueries({ queryKey: ME });

export async function signOut() {
  await api.post('/auth/sign-out').catch((error: unknown) => {
    // Already signed out is what we wanted.
    if (!(error instanceof ApiError && error.status === 401)) throw error;
  });
  forgetSession();
}

/** Only hides what someone cannot do. The API decides. */
export const can = (me: Me, permission: Permission) => holds(me.grants, permission);
