import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useAuth } from '../app/AuthProvider';
import {
  ApiError,
  authApi,
  telegramApi,
  type AssistantPreference,
  type AssistantPreferenceKey,
  type AssistantPreferenceValue,
  type AssistantRecommendation,
  type TelegramLinkCode,
  type TelegramStatus,
} from '../services/authApi';

const PREFERENCE_LABELS: Record<AssistantPreferenceKey, string> = {
  'assistant.response_style': 'Estilo de respuesta',
  'assistant.default_task_duration': 'Duración predeterminada de tarea (minutos)',
  'assistant.preferred_workout_time': 'Hora preferida para entrenar',
  'assistant.prefers_morning_work': 'Prefiere trabajar por la mañana',
};
const PREFERENCE_KEYS = Object.keys(PREFERENCE_LABELS) as AssistantPreferenceKey[];

const SHORTCUTS: [string, string][] = [
  ['N', 'Nueva tarea'],
  ['/ · Ctrl/Cmd + K', 'Buscar'],
  ['D', 'Centro de control'],
  ['I', 'Bandeja'],
  ['T', 'Tareas'],
  ['H', 'Hábitos'],
  ['E', 'Estadísticas'],
  ['C', 'Agenda'],
  ['P', 'Proyectos'],
  ['O', 'Objetivos'],
  ['Esc', 'Cerrar ventanas'],
];

export function SettingsPage() {
  const { user, updateName, changePassword, logout } = useAuth();
  const [name, setName] = useState(user?.name ?? '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [telegramStatus, setTelegramStatus] = useState<TelegramStatus | null>(null);
  const [telegramCode, setTelegramCode] = useState<TelegramLinkCode | null>(null);
  const [telegramBusy, setTelegramBusy] = useState(false);
  const [telegramError, setTelegramError] = useState<string | null>(null);
  const [telegramNotice, setTelegramNotice] = useState<string | null>(null);
  const [preferences, setPreferences] = useState<AssistantPreference[]>([]);
  const [preferenceKey, setPreferenceKey] = useState<AssistantPreferenceKey>('assistant.response_style');
  const [preferenceValue, setPreferenceValue] = useState('');
  const [preferencesBusy, setPreferencesBusy] = useState(false);
  const [preferencesError, setPreferencesError] = useState<string | null>(null);
  const [preferencesNotice, setPreferencesNotice] = useState<string | null>(null);
  const [recommendation, setRecommendation] = useState<AssistantRecommendation | null>(null);
  const [recommendationRequested, setRecommendationRequested] = useState(false);
  const [recommendationBusy, setRecommendationBusy] = useState(false);
  const [recommendationError, setRecommendationError] = useState<string | null>(null);

  useEffect(() => setName(user?.name ?? ''), [user?.name]);

  const refreshPreferences = useCallback(async () => {
    try {
      setPreferences(await authApi.assistantPreferences());
      setPreferencesError(null);
    } catch (reason) {
      setPreferencesError(reason instanceof ApiError ? reason.message : 'No se pudieron consultar las preferencias.');
    }
  }, []);

  useEffect(() => {
    void refreshPreferences();
  }, [refreshPreferences]);

  const refreshTelegramStatus = useCallback(async () => {
    try {
      const status = await telegramApi.status();
      if (status.linked && !telegramStatus?.linked) {
        setTelegramNotice('Telegram vinculado correctamente.');
        setTelegramCode(null);
      } else if (
        !status.pendingCodeExpiresAt ||
        Date.parse(status.pendingCodeExpiresAt) <= Date.now()
      ) {
        setTelegramCode(null);
      }
      setTelegramStatus(status);
      setTelegramError(null);
    } catch (reason) {
      setTelegramError(reason instanceof ApiError ? reason.message : 'No se pudo consultar el estado de Telegram.');
    }
  }, [telegramStatus?.linked]);

  useEffect(() => {
    void refreshTelegramStatus();
  }, [refreshTelegramStatus]);

  useEffect(() => {
    if (!telegramStatus?.pendingCodeExpiresAt || telegramStatus.linked) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) void refreshTelegramStatus();
    }, 4_000);
    return () => window.clearInterval(timer);
  }, [refreshTelegramStatus, telegramStatus?.linked, telegramStatus?.pendingCodeExpiresAt]);

  async function generateTelegramCode() {
    setTelegramBusy(true);
    setTelegramError(null);
    setTelegramNotice(null);
    try {
      const result = await telegramApi.connect();
      setTelegramCode(result);
      setTelegramStatus((current) =>
        current ? { ...current, pendingCodeExpiresAt: result.expiresAt } : current,
      );
    } catch (reason) {
      setTelegramError(reason instanceof ApiError ? reason.message : 'No se pudo generar el código. Inténtalo de nuevo.');
    } finally {
      setTelegramBusy(false);
    }
  }

  async function copyTelegramCode() {
    if (!telegramCode) return;
    try {
      await navigator.clipboard.writeText(telegramCode.command);
      setTelegramNotice('Comando copiado.');
      setTelegramError(null);
    } catch {
      setTelegramError('No se pudo copiar automáticamente. Selecciona y copia el comando.');
    }
  }

  async function disconnectTelegram() {
    if (!window.confirm('¿Quieres desvincular tu cuenta de Telegram de ORION?')) return;
    setTelegramBusy(true);
    setTelegramError(null);
    setTelegramNotice(null);
    try {
      await telegramApi.disconnect();
      setTelegramCode(null);
      await refreshTelegramStatus();
      setTelegramNotice('Cuenta de Telegram desvinculada.');
    } catch (reason) {
      setTelegramError(reason instanceof ApiError ? reason.message : 'No se pudo desvincular Telegram. Inténtalo de nuevo.');
    } finally {
      setTelegramBusy(false);
    }
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await updateName(name.trim());
      setNotice('Perfil actualizado.');
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : 'No se pudo actualizar el perfil.');
    } finally {
      setBusy(false);
    }
  }

  async function savePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await changePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setNotice('Contraseña actualizada. Por seguridad, tendrás que iniciar sesión de nuevo.');
      authApi.clearTokens();
      window.setTimeout(() => void logout(), 1200);
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : 'No se pudo cambiar la contraseña.');
    } finally {
      setBusy(false);
    }
  }

  async function savePreference(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPreferencesError(null);
    setPreferencesNotice(null);

    let value: AssistantPreferenceValue = preferenceValue.trim();
    if (preferenceKey === 'assistant.default_task_duration') {
      const duration = Number(preferenceValue);
      if (!Number.isInteger(duration) || duration < 1 || duration > 1440) {
        setPreferencesError('La duración debe ser un número entero entre 1 y 1440 minutos.');
        return;
      }
      value = duration;
    } else if (preferenceKey === 'assistant.prefers_morning_work') {
      value = preferenceValue === 'true';
    }

    setPreferencesBusy(true);
    try {
      await authApi.setAssistantPreference(preferenceKey, value);
      await refreshPreferences();
      setPreferencesNotice('Preferencia guardada.');
    } catch (reason) {
      setPreferencesError(reason instanceof ApiError ? reason.message : 'No se pudo guardar la preferencia.');
    } finally {
      setPreferencesBusy(false);
    }
  }

  async function deletePreference(key: AssistantPreferenceKey) {
    if (!window.confirm(`¿Quieres eliminar «${PREFERENCE_LABELS[key]}»?`)) return;
    setPreferencesBusy(true);
    setPreferencesError(null);
    setPreferencesNotice(null);
    try {
      await authApi.deleteAssistantPreference(key);
      await refreshPreferences();
      setPreferencesNotice('Preferencia eliminada.');
    } catch (reason) {
      setPreferencesError(reason instanceof ApiError ? reason.message : 'No se pudo eliminar la preferencia.');
    } finally {
      setPreferencesBusy(false);
    }
  }

  async function requestRecommendation() {
    setRecommendationBusy(true);
    setRecommendationError(null);
    setRecommendationRequested(true);
    try {
      const result = await authApi.assistantRecommendation();
      setRecommendation(result.recommendation);
    } catch (reason) {
      setRecommendationError(reason instanceof ApiError ? reason.message : 'No se pudo consultar la recomendación.');
    } finally {
      setRecommendationBusy(false);
    }
  }

  return (
    <div className="w-full min-w-0 max-w-xl space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Ajustes</h1>
      </header>

      <section className="card p-4 sm:p-5">
        <h2 className="font-semibold">Perfil</h2>
        <p className="mt-1 text-sm text-zinc-500">{user?.email}</p>
        <form className="mt-4 space-y-4" onSubmit={(event) => void saveProfile(event)}>
          <div>
            <label htmlFor="user-name" className="label">Nombre</label>
            <input
              id="user-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              className="input"
              required
              maxLength={120}
            />
          </div>
          <button className="btn-primary" type="submit" disabled={busy || !name.trim() || name.trim() === user?.name}>
            Guardar perfil
          </button>
        </form>
      </section>

      <section className="card p-4 sm:p-5">
        <h2 className="font-semibold">Cambiar contraseña</h2>
        <form className="mt-4 space-y-4" onSubmit={(event) => void savePassword(event)}>
          <div>
            <label htmlFor="current-password" className="label">Contraseña actual</label>
            <input id="current-password" className="input" type="password" autoComplete="current-password" required value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} />
          </div>
          <div>
            <label htmlFor="new-password" className="label">Contraseña nueva</label>
            <input id="new-password" className="input" type="password" autoComplete="new-password" minLength={8} required value={newPassword} onChange={(event) => setNewPassword(event.target.value)} />
          </div>
          <button className="btn-ghost" type="submit" disabled={busy}>Actualizar contraseña</button>
        </form>
      </section>

      <section className="card space-y-4 p-4 sm:p-5">
        <div>
          <h2 className="font-semibold">Preferencias de Pepper</h2>
          <p className="mt-1 text-sm text-zinc-500">
            Solo se guardan las preferencias que configures aquí. Pepper las consulta para adaptar sus respuestas.
          </p>
        </div>
        {preferences.length ? (
          <ul className="divide-y divide-zinc-200 dark:divide-zinc-800">
            {preferences.map((preference) => (
              <li key={preference.key} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span>
                  <span className="block font-medium">{PREFERENCE_LABELS[preference.key]}</span>
                  <span className="text-zinc-500">
                    {typeof preference.value === 'boolean'
                      ? preference.value ? 'Sí' : 'No'
                      : preference.value}
                  </span>
                </span>
                <button
                  type="button"
                  className="btn-ghost shrink-0"
                  disabled={preferencesBusy}
                  onClick={() => void deletePreference(preference.key)}
                >
                  Eliminar
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-zinc-500">Todavía no has guardado preferencias.</p>
        )}
        <form className="space-y-3 border-t border-zinc-200 pt-4 dark:border-zinc-800" onSubmit={(event) => void savePreference(event)}>
          <div>
            <label htmlFor="assistant-preference-key" className="label">Preferencia</label>
            <select
              id="assistant-preference-key"
              className="input"
              value={preferenceKey}
              disabled={preferencesBusy}
              onChange={(event) => {
                const selectedKey = PREFERENCE_KEYS.find((key) => key === event.target.value);
                if (!selectedKey) return;
                setPreferenceKey(selectedKey);
                setPreferenceValue(selectedKey === 'assistant.prefers_morning_work' ? 'true' : '');
              }}
            >
              {PREFERENCE_KEYS.map((key) => <option key={key} value={key}>{PREFERENCE_LABELS[key]}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="assistant-preference-value" className="label">Valor</label>
            {preferenceKey === 'assistant.prefers_morning_work' ? (
              <select
                id="assistant-preference-value"
                className="input"
                value={preferenceValue || 'true'}
                disabled={preferencesBusy}
                onChange={(event) => setPreferenceValue(event.target.value)}
              >
                <option value="true">Sí</option>
                <option value="false">No</option>
              </select>
            ) : (
              <input
                id="assistant-preference-value"
                className="input"
                type={
                  preferenceKey === 'assistant.default_task_duration'
                    ? 'number'
                    : preferenceKey === 'assistant.preferred_workout_time'
                      ? 'time'
                      : 'text'
                }
                min={preferenceKey === 'assistant.default_task_duration' ? 1 : undefined}
                max={preferenceKey === 'assistant.default_task_duration' ? 1440 : undefined}
                maxLength={preferenceKey === 'assistant.response_style' ? 80 : undefined}
                value={preferenceValue}
                disabled={preferencesBusy}
                onChange={(event) => setPreferenceValue(event.target.value)}
                required
              />
            )}
          </div>
          <button className="btn-primary" type="submit" disabled={preferencesBusy || !preferenceValue.trim()}>
            {preferencesBusy ? 'Guardando…' : 'Guardar preferencia'}
          </button>
        </form>
        {(preferencesError || preferencesNotice) && (
          <p role={preferencesError ? 'alert' : 'status'} className={`text-sm ${preferencesError ? 'text-rose-600' : 'text-emerald-600'}`}>
            {preferencesError ?? preferencesNotice}
          </p>
        )}
      </section>

      <section className="card space-y-3 p-4 sm:p-5">
        <div>
          <h2 className="font-semibold">Recomendación basada en tus tareas</h2>
          <p className="mt-1 text-sm text-zinc-500">
            Se calcula solo cuando la solicitas y no crea tareas ni envía notificaciones.
          </p>
        </div>
        <button
          type="button"
          className="btn-ghost"
          disabled={recommendationBusy}
          onClick={() => void requestRecommendation()}
        >
          {recommendationBusy ? 'Consultando…' : 'Consultar recomendación'}
        </button>
        {recommendationRequested && !recommendationBusy && !recommendationError && (
          recommendation ? (
            <div className="rounded-lg bg-zinc-50 p-3 text-sm dark:bg-zinc-800/70">
              <p className="font-medium">{recommendation.title}</p>
              <p className="mt-1 text-zinc-500">{recommendation.reason}</p>
            </div>
          ) : (
            <p className="text-sm text-zinc-500">No hay datos suficientes para recomendar una tarea.</p>
          )
        )}
        {recommendationError && <p role="alert" className="text-sm text-rose-600">{recommendationError}</p>}
      </section>

      <section className="card space-y-4 p-4 sm:p-5">
        <div>
          <h2 className="font-semibold">Telegram</h2>
          <p className="mt-1 text-sm text-zinc-500">
            Estado:{' '}
            {telegramStatus ? (telegramStatus.linked ? 'Vinculado' : 'No vinculado') : 'Consultando…'}
            {telegramStatus?.linked && telegramStatus.username && (
              <span> · @{telegramStatus.username}</span>
            )}
          </p>
        </div>

        {telegramStatus?.linked ? (
          <div className="space-y-3">
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              Tu cuenta ya puede conversar con el bot. La vinculación se realizó el{' '}
              {telegramStatus.linkedAt
                ? new Date(telegramStatus.linkedAt).toLocaleString()
                : '—'}.
            </p>
            <button className="btn-danger" type="button" disabled={telegramBusy} onClick={() => void disconnectTelegram()}>
              Desvincular Telegram
            </button>
          </div>
        ) : (
          <>
            {telegramStatus?.pendingCodeExpiresAt && (
              <p className="text-sm text-zinc-600 dark:text-zinc-400">
                {telegramCode
                  ? 'Código activo hasta'
                  : 'Ya hay un código activo (por seguridad solo se muestra al generarlo). Puedes renovarlo hasta'}{' '}
                {new Date(telegramStatus.pendingCodeExpiresAt).toLocaleString()}.
              </p>
            )}
            {telegramCode && (
              <div className="space-y-3 rounded-lg bg-zinc-50 p-4 dark:bg-zinc-800/70">
                <label htmlFor="telegram-link-command" className="label">Comando de vinculación</label>
                <div className="flex gap-2">
                  <input
                    id="telegram-link-command"
                    className="input font-mono"
                    value={telegramCode.command}
                    readOnly
                    onFocus={(event) => event.currentTarget.select()}
                  />
                  <button type="button" className="btn-ghost shrink-0" onClick={() => void copyTelegramCode()}>
                    Copiar
                  </button>
                </div>
                <p className="text-sm text-zinc-500">
                  Caduca: {new Date(telegramCode.expiresAt).toLocaleString()}
                </p>
              </div>
            )}
            <ol className="list-inside list-decimal space-y-1 text-sm text-zinc-600 dark:text-zinc-400">
              <li>Genera un código y copia el comando completo.</li>
              <li>
                Abre el chat privado con{' '}
                {telegramStatus ? (
                  <a className="text-indigo-600 underline dark:text-indigo-400" href={telegramStatus.botUrl} target="_blank" rel="noreferrer">
                    @{telegramStatus.botUsername}
                  </a>
                ) : 'el bot de ORION'}
                {' '}y pulsa Iniciar si Telegram te lo solicita.
              </li>
              <li>Pega y envía allí el comando copiado. ORION actualizará el estado al completar el vínculo.</li>
            </ol>
            <div className="flex flex-wrap gap-2">
              <button
                className="btn-primary"
                type="button"
                disabled={telegramBusy || !telegramStatus?.configured}
                onClick={() => void generateTelegramCode()}
              >
                {telegramBusy ? 'Procesando…' : telegramStatus?.pendingCodeExpiresAt ? 'Generar un código nuevo' : 'Generar código de vinculación'}
              </button>
              <button className="btn-ghost" type="button" disabled={telegramBusy} onClick={() => void refreshTelegramStatus()}>
                Actualizar estado
              </button>
            </div>
            {telegramStatus && !telegramStatus.configured && (
              <p className="text-sm text-amber-700 dark:text-amber-400">
                Telegram no está configurado en el servidor. Contacta con la persona que administra ORION.
              </p>
            )}
          </>
        )}
        {(telegramError || telegramNotice) && (
          <p role={telegramError ? 'alert' : 'status'} className={`text-sm ${telegramError ? 'text-rose-600' : 'text-emerald-600'}`}>
            {telegramError ?? telegramNotice}
          </p>
        )}
      </section>

      {(error || notice) && <p role={error ? 'alert' : 'status'} className={`text-sm ${error ? 'text-rose-600' : 'text-emerald-600'}`}>{error ?? notice}</p>}

      <button type="button" className="btn-danger" onClick={() => void logout()}>
        Cerrar sesión
      </button>

      <section className="card p-4 sm:p-5">
        <h2 className="mb-3 font-semibold">Atajos de teclado</h2>
        <ul className="divide-y divide-zinc-200/80 dark:divide-zinc-800">
          {SHORTCUTS.map(([keys, action]) => (
            <li key={action} className="flex items-center justify-between py-2.5 text-sm">
              <span className="text-zinc-600 dark:text-zinc-400">{action}</span>
              <kbd className="rounded-md border border-zinc-200 bg-zinc-50 px-2 py-0.5 font-mono text-xs dark:border-zinc-700 dark:bg-zinc-800">
                {keys}
              </kbd>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}