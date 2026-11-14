import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Plus, Send, X } from 'lucide-react';
import { createPortal } from 'react-dom';
import { useAuth } from '../../app/AuthProvider';
import { OrionCore } from '../common/OrionCore';
import { usePepperConversation } from './PepperConversationProvider';

export function AssistantChat({ onClose, embedded = false }: { onClose?: () => void; embedded?: boolean }) {
  const { user } = useAuth();
  const { messages, busy, loadingHistory, error, connectionLost, retryRequest, status, coreState, elapsedSeconds, send, resetConversation } = usePepperConversation();
  const [input, setInput] = useState('');
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const lastMessage = messages[messages.length - 1];

  useEffect(() => {
    const container = messagesContainerRef.current;
    container?.scrollTo({ top: container.scrollHeight, behavior: 'smooth' });
  }, [messages, busy]);

  async function submitMessage() {
    const message = input.trim();
    if (!message || busy || loadingHistory || !user) return;
    const retry = retryRequest?.message === message ? retryRequest : undefined;
    setInput('');
    await send(message, retry);
  }

  function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitMessage();
  }

  function newConversation() {
    resetConversation();
    setInput('');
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
          <button type="button" onClick={newConversation} disabled={busy || loadingHistory} aria-label="Nueva conversación" title="Nueva conversación" className="btn-icon">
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
        <button type="submit" disabled={busy || loadingHistory || !input.trim()} aria-label="Enviar mensaje" className="btn-primary !px-3">
          <Send size={16} />
        </button>
      </form>
    </section>
  );

  return embedded ? chatPanel : createPortal(chatPanel, document.body);
}
