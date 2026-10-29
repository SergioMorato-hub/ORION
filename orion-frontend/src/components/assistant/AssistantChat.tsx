import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Plus, Send, X } from 'lucide-react';
import { createPortal } from 'react-dom';
import { useAuth } from '../../app/AuthProvider';
import { ApiError, authApi } from '../../services/authApi';
import { OrionCore } from '../common/OrionCore';

type ChatMessage = { id: string; role: 'user' | 'assistant'; content: string };
type RetryRequest = { message: string; requestId: string; conversationId?: string };

function storageKey(userId: string) {
  return `orion:pepper:conversation:${userId}`;
}

export function AssistantChat({ onClose, embedded = false }: { onClose?: () => void; embedded?: boolean }) {
  const { user } = useAuth();
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [connectionLost, setConnectionLost] = useState(false);
  const [retryRequest, setRetryRequest] = useState<RetryRequest | null>(null);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const sendingRef = useRef(false);
  const historyLoadIdRef = useRef(0);
  const lastMessage = messages[messages.length - 1];
  const status = busy
    ? 'Procesando'
    : loadingHistory
      ? 'Recuperando conversación'
      : connectionLost
        ? 'Sin conexión'
      : error
        ? 'Error'
        : lastMessage?.role === 'assistant'
          ? 'Respuesta recibida'
          : 'En reposo';
  const coreState = busy || loadingHistory ? 'processing' : connectionLost ? 'disconnected' : error ? 'error' : 'idle';

  useEffect(() => {
    setConnectionLost(false);
    if (!user) {
      setConversationId(null);
      setMessages([]);
      setLoadingHistory(false);
      return;
    }
    const loadId = ++historyLoadIdRef.current;
    const storedConversationId = sessionStorage.getItem(storageKey(user.id));
    if (!storedConversationId) {
      setConversationId(null);
      setMessages([]);
      setLoadingHistory(false);
      return () => {
        if (historyLoadIdRef.current === loadId) historyLoadIdRef.current += 1;
      };
    }
    setConversationId(storedConversationId);
    setLoadingHistory(true);
    void authApi.assistantMessages(storedConversationId).then((history) => {
      if (historyLoadIdRef.current !== loadId) return;
      setMessages(history.map((message) => ({
        id: message.id,
        role: message.role === 'user' ? 'user' : 'assistant',
        content: message.content,
      })));
    }).catch((reason: unknown) => {
      if (historyLoadIdRef.current !== loadId) return;
      sessionStorage.removeItem(storageKey(user.id));
      setConversationId(null);
      setConnectionLost(reason instanceof TypeError);
      setError(reason instanceof ApiError ? reason.message : 'No se pudo recuperar la conversación.');
    }).finally(() => {
      if (historyLoadIdRef.current === loadId) setLoadingHistory(false);
    });
    return () => {
      if (historyLoadIdRef.current === loadId) historyLoadIdRef.current += 1;
    };
  }, [user]);

  useEffect(() => {
    const container = messagesContainerRef.current;
    container?.scrollTo({ top: container.scrollHeight, behavior: 'smooth' });
  }, [messages, busy]);

  useEffect(() => {
    if (!busy) {
      setElapsedSeconds(0);
      return;
    }
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1_000));
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [busy]);

  async function send(message: string, retry?: RetryRequest) {
    if (!user || sendingRef.current) return;
    sendingRef.current = true;
    const requestId = retry?.requestId ?? crypto.randomUUID();
    const requestConversationId = retry?.conversationId
      ?? conversationId
      ?? (sessionStorage.getItem(storageKey(user.id)) || undefined);
    setMessages((current) => [
      ...current.filter((item) => item.id !== `${requestId}:error`),
      ...(current.some((item) => item.id === requestId) ? [] : [{ id: requestId, role: 'user' as const, content: message }]),
    ]);
    setBusy(true);
    setError(null);
    setConnectionLost(false);
    try {
      const result = await authApi.sendAssistantMessage(message, requestId, requestConversationId);
      setConversationId(result.conversationId);
      sessionStorage.setItem(storageKey(user.id), result.conversationId);
      setRetryRequest(null);
      setMessages((current) => [...current, {
        id: `${requestId}:response`,
        role: 'assistant',
        content: result.response,
      }]);
    } catch (reason) {
      setConnectionLost(reason instanceof TypeError);
      setError(reason instanceof ApiError ? reason.message : 'Pepper no pudo completar la solicitud. Puedes intentarlo de nuevo.');
      setRetryRequest({ message, requestId, conversationId: requestConversationId });
      setMessages((current) => [...current, {
        id: `${requestId}:error`,
        role: 'assistant',
        content: 'No he podido confirmar el resultado. Puedes reintentar con seguridad.',
      }]);
    } finally {
      sendingRef.current = false;
      setBusy(false);
    }
  }

  function submitMessage() {
    const message = input.trim();
    if (!message || sendingRef.current) return;
    if (loadingHistory) {
      historyLoadIdRef.current += 1;
      setLoadingHistory(false);
    }
    const retry = retryRequest?.message === message ? retryRequest : undefined;
    setInput('');
    if (!retry) setRetryRequest(null);
    void send(message, retry);
  }

  function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    submitMessage();
  }

  function newConversation() {
    historyLoadIdRef.current += 1;
    if (user) sessionStorage.removeItem(storageKey(user.id));
    setConversationId(null);
    setMessages([]);
    setLoadingHistory(false);
    setError(null);
    setConnectionLost(false);
  }

  const chatPanel = (
    <section
      aria-label="Chat con Pepper"
      className={embedded
        ? 'surface instrument-panel pepper-chat pepper-chat--embedded flex h-[400px] min-h-0 flex-col overflow-hidden'
        : 'surface-elevated pepper-chat fixed bottom-20 right-4 z-50 flex h-[min(620px,75dvh)] w-[min(420px,calc(100vw-2rem))] flex-col overflow-hidden md:bottom-6 md:right-6'}
    >
      <header className="flex items-center justify-between gap-3 border-b border-[var(--border)] px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <span data-state={coreState} className={`pepper-orb grid shrink-0 place-items-center rounded-full ${embedded ? 'h-[176px] w-[176px]' : 'h-10 w-10'}`}>
            <OrionCore size={embedded ? 176 : 38} state={coreState} />
          </span>
          <div className="min-w-0">
            <h2 className="font-semibold">Pepper</h2>
            {!embedded && <p className="text-xs text-zinc-500">Asistente de ORION</p>}
            {embedded && <p className="text-xs text-[var(--text-dim)]">Asistente de ORION</p>}
          </div>
        </div>
        <div className={`flex shrink-0 items-center gap-2 ${embedded ? 'w-full justify-center' : ''}`}>
          <span role="status" className={`telemetry inline-flex items-center gap-1.5 ${connectionLost ? 'text-[var(--text-faint)]' : error ? 'text-[var(--err)]' : busy || loadingHistory ? 'text-[var(--warn)]' : ''}`}>
            <span className={`h-1.5 w-1.5 rounded-full ${connectionLost ? 'bg-[var(--text-faint)]' : error ? 'bg-[var(--err)]' : busy || loadingHistory ? 'animate-pulse bg-[var(--warn)]' : 'bg-[var(--ok)]'}`} />
            {status}
            {busy && <span className="telemetry-glitch ml-1">{elapsedSeconds}s</span>}
          </span>
          <button type="button" onClick={newConversation} aria-label="Nueva conversación" title="Nueva conversación" className="btn-icon">
            <Plus size={16} />
          </button>
          {onClose && (
            <button type="button" onClick={onClose} aria-label="Cerrar Pepper" className="btn-icon">
              <X size={16} />
            </button>
          )}
        </div>
      </header>

      <div ref={messagesContainerRef} aria-live="polite" className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
        {messages.length === 0 && (
          <div className="space-y-3">
            <p className="chat-message chat-message--assistant">
              Hola, soy Pepper. Puedes pedirme tareas puntuales, consultar tus hábitos y revisar tu planificación.
            </p>
            <div className="flex flex-wrap gap-2" aria-label="Sugerencias para Pepper">
              {['¿Qué tengo hoy?', 'Nueva tarea', 'Mis hábitos'].map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  onClick={() => setInput(suggestion)}
                  className="chat-suggestion"
                >
                  {suggestion}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((message) => (
          <div key={message.id} className={`chat-message chat-message--${message.role}`}>
            {message.content}
          </div>
        ))}
        {busy && (
          <p role="status" className="flex items-center gap-2 text-sm text-zinc-500">
            <span aria-hidden="true" className="pepper-typing">
              <span />
              <span />
              <span />
            </span>
            {elapsedSeconds < 15
              ? 'Pepper está trabajando…'
              : `Pepper sigue procesando (${elapsedSeconds} s). No repitas el mensaje todavía.`}
          </p>
        )}
      </div>

      {error && (
        <div role="alert" className="flex items-center justify-between gap-3 px-4 pb-2 text-xs text-rose-600">
          <span>{error}</span>
          {retryRequest && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void send(retryRequest.message, retryRequest)}
              className="shrink-0 font-medium underline disabled:opacity-50"
            >
              Reintentar
            </button>
          )}
        </div>
      )}
      <form onSubmit={(event) => void sendMessage(event)} className="flex items-end gap-2 border-t border-[var(--border)] p-3">
        <textarea
          value={input}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              submitMessage();
            }
          }}
          rows={2}
          maxLength={4_000}
          placeholder="Escribe a Pepper (Enter para enviar)…"
          aria-label="Mensaje para Pepper"
          className="input max-h-28 min-h-[44px] flex-1 resize-y"
        />
        <button type="submit" disabled={busy || !input.trim()} aria-label="Enviar mensaje" className="btn-primary !px-3">
          <Send size={16} />
        </button>
      </form>
    </section>
  );

  return embedded ? chatPanel : createPortal(chatPanel, document.body);
}
