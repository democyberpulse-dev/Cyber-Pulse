import React, { createContext, useContext, useState, useEffect } from 'react';
import { authApi, getToken, setToken, clearToken, ApiError, type ApiUser } from '@/lib/api';

export type Role = 'Student' | 'Instructor';

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  university?: string;
  studyPlan?: string;
  major?: string;
  githubConnected?: boolean;
  githubUsername?: string;
  onboardingCompleted?: boolean;
  picture?: string;       // Google profile photo URL
  provider?: 'google';    // set for OAuth users
}

interface AuthContextType {
  user: User | null;
  // `status` mirrors the failed request's HTTP status so callers can branch
  // on it (e.g. login.tsx offers a "resend verification email" action only
  // for 403 — an unverified account — not for a plain wrong-password 401).
  login: (email: string, password: string) => Promise<{ success: boolean; error?: string; status?: number }>;
  // Registration no longer logs the user in — the account stays unverified
  // until the emailed link is clicked (POST /register just confirms an
  // email was sent). On success, `message`/`email` are what register.tsx
  // shows on its "check your inbox" screen.
  register: (data: {
    name: string;
    email: string;
    password: string;
    role: Role;
  }) => Promise<{ success: boolean; message?: string; email?: string; error?: string }>;
  /** Called by /auth-callback after Google redirects back with ?token=... */
  loginWithToken: (token: string) => Promise<{ success: boolean; isNewUser?: boolean; error?: string }>;
  logout: () => Promise<void>;
  updateUser: (updates: Partial<User>) => Promise<void>;
  /** Re-fetches the current user from the backend without changing any
   * fields — used after a server-side change the frontend didn't make
   * itself (e.g. the GitHub OAuth callback updating github_connected). */
  refreshUser: () => Promise<void>;
  isLoading: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

function apiUserToUser(u: ApiUser): User {
  return {
    id: String(u.id),
    name: u.name,
    email: u.email,
    role: u.role,
    university: u.university ?? undefined,
    studyPlan: u.study_plan ?? undefined,
    major: u.major ?? undefined,
    githubConnected: u.github_connected,
    githubUsername: u.github_username ?? undefined,
    onboardingCompleted: u.onboarding_completed,
    picture: u.picture ?? undefined,
    provider: (u.provider as 'google' | undefined) ?? undefined,
  };
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  // Restore session on load: if we still have a token, ask the backend who
  // it belongs to (don't trust a locally-cached user object — the backend
  // is the source of truth for role/onboarding state).
  useEffect(() => {
    (async () => {
      const token = getToken();
      if (!token) {
        setIsLoading(false);
        return;
      }
      try {
        const apiUser = await authApi.me();
        // A manual login/loginWithToken may have replaced the token while
        // this restore request was still in flight. If so, this response
        // is stale — applying it would overwrite the newer session.
        if (getToken() === token) {
          setUser(apiUserToUser(apiUser));
        }
      } catch {
        // Only clear the token if it's still the same one this request
        // was made for. A fresh, valid token from a login that completed
        // in the meantime must never be wiped out by this now-stale
        // failure — that was the root cause of the "sign in twice" bug.
        if (getToken() === token) {
          clearToken();
        }
      } finally {
        setIsLoading(false);
      }
    })();
  }, []);

  // ── Email / password login ────────────────────────────────────────────
  const login = async (
    email: string,
    password: string
  ): Promise<{ success: boolean; error?: string; status?: number }> => {
    try {
      const res = await authApi.login({ email, password });
      setToken(res.access_token);
      setUser(apiUserToUser(res.user));
      return { success: true };
    } catch (err) {
      if (err instanceof ApiError) return { success: false, error: err.message, status: err.status };
      return { success: false, error: 'Could not reach the server. Please try again.' };
    }
  };

  // ── Email / password registration ────────────────────────────────────
  // No token/user is set here anymore — /register only confirms an email
  // was sent. The caller (register.tsx) shows the "check your inbox"
  // message and routes to /login, it does not go straight to onboarding.
  const register = async (data: {
    name: string;
    email: string;
    password: string;
    role: Role;
  }): Promise<{ success: boolean; message?: string; email?: string; error?: string }> => {
    try {
      const res = await authApi.register(data);
      return { success: true, message: res.message, email: res.email };
    } catch (err) {
      if (err instanceof ApiError) return { success: false, error: err.message };
      return { success: false, error: 'Could not reach the server. Please try again.' };
    }
  };

  // ── Google OAuth: called by /auth-callback with the ?token= from the URL ─
  const loginWithToken = async (
    token: string
  ): Promise<{ success: boolean; isNewUser?: boolean; error?: string }> => {
    try {
      setToken(token);
      const apiUser = await authApi.me();
      setUser(apiUserToUser(apiUser));
      return { success: true, isNewUser: !apiUser.onboarding_completed };
    } catch {
      clearToken();
      return { success: false, error: "We couldn't retrieve your account details." };
    }
  };

  // ── Update profile ──────────────────────────────────────────────────
  const updateUser = async (updates: Partial<User>) => {
    // Translate camelCase frontend fields -> snake_case API fields.
    const apiUpdates: Record<string, unknown> = {};
    if (updates.name !== undefined) apiUpdates.name = updates.name;
    if (updates.university !== undefined) apiUpdates.university = updates.university;
    if (updates.studyPlan !== undefined) apiUpdates.study_plan = updates.studyPlan;
    if (updates.major !== undefined) apiUpdates.major = updates.major;
    if (updates.githubConnected !== undefined) apiUpdates.github_connected = updates.githubConnected;
    if (updates.githubUsername !== undefined) apiUpdates.github_username = updates.githubUsername;
    if (updates.onboardingCompleted !== undefined) apiUpdates.onboarding_completed = updates.onboardingCompleted;
    if (updates.picture !== undefined) apiUpdates.picture = updates.picture;

    const apiUser = await authApi.updateMe(apiUpdates);
    setUser(apiUserToUser(apiUser));
  };

  // ── Refresh from server (no local edits) ────────────────────────────
  const refreshUser = async () => {
    if (!getToken()) return;
    try {
      const apiUser = await authApi.me();
      setUser(apiUserToUser(apiUser));
    } catch {
      // Non-fatal — caller can retry; existing local state is left as-is.
    }
  };

  // ── Logout ───────────────────────────────────────────────────────────
  const logout = async () => {
    try {
      await authApi.logout();
    } catch {
      // Non-fatal — local state is cleared regardless
    }
    setUser(null);
    clearToken();
  };

  return (
    <AuthContext.Provider
      value={{ user, login, register, loginWithToken, logout, updateUser, refreshUser, isLoading }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
