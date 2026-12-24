import React, { createContext, useContext } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Organization, User } from '@shared/types';
import { api } from '@client/lib/api';

interface AuthMeResponse {
  user: User;
  organizations: Organization[];
}

interface AuthContextValue {
  user: User | null;
  organizations: Organization[];
  isLoading: boolean;
  refetchAuth: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  organizations: [],
  isLoading: true,
  refetchAuth: async () => {},
  logout: async () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();

  const { data, isLoading, refetch } = useQuery<AuthMeResponse | null>({
    queryKey: ['auth', 'me'],
    queryFn: async () => {
      try {
        return await api.get<AuthMeResponse>('/api/auth/me');
      } catch {
        return null;
      }
    },
    staleTime: 60_000,
    retry: false,
  });

  const logout = async () => {
    await api.post('/api/auth/logout').catch(() => undefined);
    try {
      localStorage.removeItem('cocost_active_org');
      localStorage.removeItem('tally_active_tab');
      localStorage.removeItem('tally_assets_subtab');
      localStorage.removeItem('tally_settings_section');
    } catch {
      // ignore storage errors
    }
    queryClient.clear();
    queryClient.setQueryData(['auth', 'me'], null);
  };

  const refetchAuth = async () => {
    await refetch();
  };

  return (
    <AuthContext.Provider
      value={{
        user: data?.user ?? null,
        organizations: data?.organizations ?? [],
        isLoading,
        refetchAuth,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
