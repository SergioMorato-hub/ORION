import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ApiError, authApi, type AuthUser } from '../services/authApi';
import { activateUser, clearActiveUser } from '../services/db';

interface AuthContextValue {
  user: AuthUser | null;
  ready: boolean;
  startupError: string | null;
  login: (email: string, password: string) => Promise<void>;
  register: (name: string, email: string, password: string) => Promise<void>;
  updateName: (name: string) => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  logout: () => Promise<void>;
  retryRestore: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [ready, setReady] = useState(false);
  const [startupError, setStartupError] = useState<string | null>(null);

  const acceptUser = useCallback((nextUser: AuthUser) => {
    authApi.setUser(nextUser);
    setUser(nextUser);
    activateUser(nextUser.id, nextUser.name);
    setStartupError(null);
    setReady(true);
  }, []);

  const restoreSession = useCallback(async () => {
    setStartupError(null);
    if (!authApi.hasTokens()) {
      authApi.setUser(null);
      setUser(null);
      clearActiveUser();
      setReady(true);
      return;
    }

    try {
      acceptUser(await authApi.me());
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        authApi.clearTokens();
        setUser(null);
        clearActiveUser();
        setReady(true);
        return;
      }
      setStartupError(error instanceof Error ? error.message : 'No se pudo comprobar la sesión.');
      setReady(true);
    }
  }, [acceptUser]);

  useEffect(() => {
    void restoreSession();
  }, [restoreSession]);

  const login = useCallback(async (email: string, password: string) => {
    const result = await authApi.login(email, password);
    acceptUser(result.user);
  }, [acceptUser]);

  const register = useCallback(async (name: string, email: string, password: string) => {
    const result = await authApi.register(name, email, password);
    acceptUser(result.user);
  }, [acceptUser]);

  const updateName = useCallback(async (name: string) => {
    const updated = await authApi.updateProfile(name);
    acceptUser(updated);
  }, [acceptUser]);

  const changePassword = useCallback((currentPassword: string, newPassword: string) =>
    authApi.changePassword(currentPassword, newPassword), []);

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } catch (error) {
      setStartupError(error instanceof Error ? `No se pudo cerrar la sesión en el servidor: ${error.message}` : 'No se pudo cerrar la sesión en el servidor.');
    } finally {
      authApi.setUser(null);
      setUser(null);
      clearActiveUser();
      setReady(true);
    }
  }, []);

  const value = useMemo(
    () => ({ user, ready, startupError, login, register, updateName, changePassword, logout, retryRestore: restoreSession }),
    [user, ready, startupError, login, register, updateName, changePassword, logout, restoreSession],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth debe usarse dentro de AuthProvider');
  return value;
}
