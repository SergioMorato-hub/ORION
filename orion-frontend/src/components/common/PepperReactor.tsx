import { useState, type FormEvent } from 'react';
import { Send } from 'lucide-react';
import { usePepperConversation } from '../assistant/PepperConversationProvider';
import { CrystalPanel } from './CrystalPanel';
import { OrionCore } from './OrionCore';

type PepperState = 'idle' | 'processing' | 'error' | 'disconnected';

const WAVE_RAYS = Array.from({ length: 96 }, (_, index) => {
  const angle = (index / 96) * Math.PI * 2;
  const innerRadius = 104 + Math.sin(angle * 3) * 3;
  const outerRadius = 128 + Math.sin(angle * 5 + 0.7) * 10 + Math.cos(angle * 9) * 4;
  const x1 = 235 + Math.cos(angle) * innerRadius;
  const y1 = 235 + Math.sin(angle) * innerRadius;
  const x2 = 235 + Math.cos(angle) * outerRadius;
  const y2 = 235 + Math.sin(angle) * outerRadius;

  return { x1, y1, x2, y2 };
});

export function PepperReactor() {
  const [input, setInput] = useState('');
  const { busy, loadingHistory, error, connectionLost, lastAssistantResponse, elapsedSeconds, coreState, status, send } = usePepperConversation();

  const visualState: PepperState = coreState;
  const stateLabel = visualState === 'idle' ? 'PEPPER' : visualState === 'processing' ? 'PROCESANDO' : visualState === 'error' ? 'ERROR' : 'SIN CONEXIÓN';

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const message = input.trim();
    if (!message || busy || loadingHistory) return;
    setInput('');
    await send(message);
  }

  return (
    <CrystalPanel className="pepper-reactor">
      <div className="pepper-reactor__header">
        <div className="pepper-reactor__status-wrap">
          <span className="panel-title">PEPPER</span>
          <span className={`pepper-reactor__status ${visualState}`} role="status" aria-live="polite">
            {visualState === 'processing' ? `PROCESANDO ${elapsedSeconds}s` : visualState === 'error' ? 'ERROR' : visualState === 'disconnected' ? 'SIN CONEXIÓN' : status}
          </span>
        </div>
      </div>

      <div className="pepper-reactor__core">
        <button type="button" className="pepper-reactor__button" aria-label={`Reactor de Pepper. Estado ${stateLabel}`} aria-pressed={false}>
          <div className="pepper-reactor__rings" aria-hidden="true">
            <span className="pepper-ring pepper-ring--one" />
            <span className="pepper-ring pepper-ring--two" />
            <span className="pepper-ring pepper-ring--three" />
            <span className="pepper-ring pepper-ring--four" />
          </div>
          <svg
            className="pepper-reactor__waves"
            viewBox="0 0 470 470"
            aria-hidden="true"
            focusable="false"
          >
            <circle className="pepper-wave__orbit pepper-wave__orbit--outer" cx="235" cy="235" r="137" />
            <circle className="pepper-wave__orbit pepper-wave__orbit--inner" cx="235" cy="235" r="94" />
            <g className="pepper-wave__rotation">
              <circle className="pepper-wave__dash" cx="235" cy="235" r="144" />
              <g className="pepper-wave__rays">
                {WAVE_RAYS.map(({ x1, y1, x2, y2 }, index) => (
                  <line
                    key={index}
                    x1={x1}
                    y1={y1}
                    x2={x2}
                    y2={y2}
                    className={index % 8 === 0 ? 'is-highlighted' : ''}
                  />
                ))}
              </g>
            </g>
            <g className="pepper-wave__counter-rotation">
              <circle className="pepper-wave__dash pepper-wave__dash--inner" cx="235" cy="235" r="99" />
            </g>
          </svg>
          <div className="pepper-reactor__nucleus" data-state={visualState}>
            <OrionCore size={120} state={visualState} />
          </div>
        </button>
      </div>

      <div className="pepper-reactor__meta">
        <p className="pepper-reactor__label">{stateLabel}</p>
        {error ? <p className="pepper-reactor__error" role="alert">{error}</p> : lastAssistantResponse ? <p className="pepper-reactor__response">{lastAssistantResponse}</p> : <p className="pepper-reactor__response pepper-reactor__response--muted">Listo para ayudarte con tareas, hábitos y objetivos.</p>}
      </div>

      <form className="pepper-reactor__form" onSubmit={handleSubmit}>
        <label className="sr-only" htmlFor="pepper-command">Mensaje para Pepper</label>
        <input
          id="pepper-command"
          type="text"
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder="Dime algo…"
          aria-label="Mensaje para Pepper"
          className="pepper-reactor__input"
        />
        <button type="submit" className="pepper-reactor__send" aria-label="Enviar mensaje a Pepper" disabled={busy || loadingHistory || !input.trim()}>
          <Send size={16} />
        </button>
      </form>
    </CrystalPanel>
  );
}
