import { useState, type FormEvent, type ReactNode } from 'react';
import { ApiError } from '../services/authApi';
import { useAuth } from '../app/AuthProvider';
import { OrionCore } from '../components/common/OrionCore';

export function AuthPage() {
  const { login, register, startupError, retryRestore } = useAuth();
  const [isRegistering, setIsRegistering] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (isRegistering) await register(name.trim(), email.trim(), password);
      else await login(email.trim(), password);
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : 'No se pudo iniciar sesión.');
    } finally {
      setBusy(false);
    }
  }

  if (startupError) {
    return (
      <AuthFrame>
        <h1 className="text-xl font-semibold">No se pudo conectar</h1>
        <p className="mt-2 text-sm text-zinc-500">{startupError}</p>
        <div className="mt-6 flex gap-3">
          <button className="btn-primary" onClick={() => void retryRestore()}>Reintentar</button>
          <button className="btn-ghost" onClick={() => void retryRestore()}>Volver al inicio de sesión</button>
        </div>
      </AuthFrame>
    );
  }

  return (
    <AuthFrame>
      <h1 className="text-xl font-semibold">{isRegistering ? 'Crear cuenta' : 'Iniciar sesión'}</h1>
      <p className="mt-1 text-sm text-zinc-500">
        {isRegistering ? 'Crea una cuenta para empezar a organizarte.' : 'Accede a tu centro de control ORION.'}
      </p>
      <form className="mt-6 space-y-4" onSubmit={(event) => void submit(event)}>
        {isRegistering && (
          <div>
            <label className="label" htmlFor="auth-name">Nombre</label>
            <input id="auth-name" className="input" autoComplete="name" required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} />
          </div>
        )}
        <div>
          <label className="label" htmlFor="auth-email">Correo electrónico</label>
          <input id="auth-email" className="input" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="auth-password">Contraseña</label>
          <input id="auth-password" className="input" type="password" autoComplete={isRegistering ? 'new-password' : 'current-password'} minLength={isRegistering ? 8 : 1} required value={password} onChange={(event) => setPassword(event.target.value)} />
        </div>
        {error && <p role="alert" className="text-sm text-rose-600">{error}</p>}
        <button className="btn-primary w-full justify-center" type="submit" disabled={busy}>
          {busy ? 'Un momento…' : isRegistering ? 'Crear cuenta' : 'Entrar'}
        </button>
      </form>
      <p className="mt-5 text-center text-sm text-zinc-500">
        {isRegistering ? '¿Ya tienes cuenta?' : '¿Aún no tienes cuenta?'}{' '}
        <button type="button" className="font-medium text-indigo-600 hover:underline dark:text-indigo-400" onClick={() => { setError(null); setIsRegistering(!isRegistering); }}>
          {isRegistering ? 'Inicia sesión' : 'Regístrate'}
        </button>
      </p>
    </AuthFrame>
  );
}

function AuthFrame({ children }: { children: ReactNode }) {
  return (
    <main className="orion-atmosphere grid min-h-dvh place-items-center px-4 py-10">
      <div className="atmosphere-grain" aria-hidden="true" />
      <section className="surface w-full max-w-md p-7">
        <div className="mb-6 flex items-center gap-2.5">
          <div className="grid h-8 w-8 place-items-center rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-indigo-300">
            <OrionCore size={30} />
          </div>
          <span className="font-semibold tracking-[0.16em]">ORION</span>
        </div>
        {children}
      </section>
    </main>
  );
}
