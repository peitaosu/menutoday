"use client";

import React, { createContext, useContext, useEffect, useLayoutEffect, useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { authRequest, configureApiClient } from "@menu-today/api-client";

interface SessionUser {
  id: string;
  name: string;
  email: string;
}

interface AuthContextValue {
  user: SessionUser | null;
  loading: boolean;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  loading: true,
  refresh: async () => {},
  signOut: async () => {}
});

export function useAuth(): AuthContextValue {
  return useContext(AuthContext);
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            retry: 1
          }
        }
      })
  );

  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = async () => {
    setLoading(true);
    try {
      const res = await authRequest<{ user?: SessionUser }>("/get-session");
      setUser(res.ok && res.data?.user ? res.data.user : null);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  };

  const signOut = async () => {
    await authRequest("/sign-out", { method: "POST", body: {} });
    setUser(null);
    queryClient.clear();
  };

  useEffect(() => {
    configureApiClient(process.env.NEXT_PUBLIC_API_URL ?? "");
    void refresh();
  }, []);

  useLayoutEffect(() => {
    const theme = localStorage.getItem("menu_today.theme");
    if (theme) {
      document.documentElement.dataset.theme = theme;
    }
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <AuthContext.Provider
        value={{
          user,
          loading,
          refresh,
          signOut
        }}
      >
        {children}
      </AuthContext.Provider>
    </QueryClientProvider>
  );
}