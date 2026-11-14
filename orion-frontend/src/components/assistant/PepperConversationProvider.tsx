import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useAuth } from '../../app/AuthProvider';
import { ApiError, authApi } from '../../services/authApi';

export type ChatMessage = { id: string; role: 'user' | 'assistant'; content: string };
export type RetryRequest = { message: string; requestId: string; conversationId?: string };

function storageKey(userId: string) {
  return `orion:pepper:conversation:${userId}`;
}

type PepperConversationContextValue = {
  messages: ChatMessage[];
  conversationId: string | null;
  busy: boolean;
  loadingHistory: boolean;
  error: string | null;
  connectionLost: boolean;
  retryRequest: RetryRequest | null;
  lastAssistantResponse: string | null;
  elapsedSeconds: number;
  status: string;
  coreState: 'idle' | 'processing' | 'error' | 'disconnected';
  send: (message: string, retry?: RetryRequest) => Promise<void>;
  resetConversation: () => void;
};

export const PepperConversationContext = createContext<PepperConversationContextValue | null>(null);

export function PepperConversationProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [busy, setBusy] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [connectionLost, setConnectionLost] = useState(false);
  const [retryRequest, setRetryRequest] = useState<RetryRequest | null>(null);
  const historyLoadIdRef = useRef(0);
  const sendingRef = useRef(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  const lastAssistantResponse = useMemo(() => {
    const last = [...messages].reverse().find((message) => message.role === 'assistant');
    return last?.content ?? null;
  }, [messages]);

  const status = busy
    ? 'Procesando'
    : loadingHistory
      ? 'Recuperando conversación'
      : connectionLost
        ? 'Sin conexión'
        : error
          ? 'Error'
          : lastAssistantResponse
            ? 'Respuesta recibida'
            : 'En reposo';

  const coreState: 'idle' | 'processing' | 'error' | 'disconnected' =
    busy || loadingHistory ? 'processing' : connectionLost ? 'disconnected' : error ? 'error' : 'idle';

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
      return;
    }

    setConversationId(storedConversationId);
    setLoadingHistory(true);

    void authApi.assistantMessages(storedConversationId)
      .then((history) => {
        if (historyLoadIdRef.current !== loadId) return;
        setMessages(history.map((message) => ({
          id: message.id,
          role: message.role === 'user' ? 'user' : 'assistant',
          content: message.content,
        })));
      })
      .catch((reason: unknown) => {
        if (historyLoadIdRef.current !== loadId) return;
        sessionStorage.removeItem(storageKey(user.id));
        setConversationId(null);
        setConnectionLost(reason instanceof TypeError);
        setError(reason instanceof ApiError ? reason.message : 'No se pudo recuperar la conversación.');
      })
      .finally(() => {
        if (historyLoadIdRef.current === loadId) setLoadingHistory(false);
      });

    return () => {
      if (historyLoadIdRef.current === loadId) historyLoadIdRef.current += 1;
    };
  }, [user]);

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

  const send = useCallback(async (message: string, retry?: RetryRequest) => {
    if (!user || loadingHistory || sendingRef.current) return;
    sendingRef.current = true;

    const requestId = retry?.requestId ?? crypto.randomUUID();
    const requestConversationId = retry?.conversationId ?? conversationId ?? sessionStorage.getItem(storageKey(user.id)) ?? undefined;

    setMessages((current) => [
      ...current.filter((item) => item.id !== `${requestId}:error`),
      ...(!current.some((item) => item.id === requestId) ? [{ id: requestId, role: 'user' as const, content: message }] : []),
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
  }, [conversationId, loadingHistory, user]);

  const resetConversation = useCallback(() => {
    if (sendingRef.current) return;
    historyLoadIdRef.current += 1;
    if (user) sessionStorage.removeItem(storageKey(user.id));
    setConversationId(null);
    setMessages([]);
    setLoadingHistory(false);
    setError(null);
    setConnectionLost(false);
    setRetryRequest(null);
  }, [user]);

  const value = useMemo<PepperConversationContextValue>(() => ({
    messages,
    conversationId,
    busy,
    loadingHistory,
    error,
    connectionLost,
    retryRequest,
    lastAssistantResponse,
    elapsedSeconds,
    status,
    coreState,
    send,
    resetConversation,
  }), [busy, connectionLost, conversationId, elapsedSeconds, error, lastAssistantResponse, loadingHistory, messages, retryRequest, send, resetConversation, status, coreState]);

  return (
    <PepperConversationContext.Provider value={value}>
      {children}
    </PepperConversationContext.Provider>
  );
}

export function usePepperConversation() {
  const context = useContext(PepperConversationContext);
  if (!context) {
    throw new Error('usePepperConversation must be used within PepperConversationProvider');
  }
  return context;
}
