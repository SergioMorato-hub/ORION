import { fireEvent, render, screen } from '@testing-library/react';
import { PepperConversationContext } from '../assistant/PepperConversationProvider';
import { PepperReactor } from './PepperReactor';

describe('PepperReactor', () => {
  function renderWithState(overrides: Partial<React.ComponentProps<typeof PepperConversationContext.Provider>['value']> = {}) {
    const send = vi.fn().mockResolvedValue(undefined);
    const base = {
      messages: [],
      conversationId: null,
      busy: false,
      loadingHistory: false,
      error: null,
      connectionLost: false,
      retryRequest: null,
      lastAssistantResponse: null,
      elapsedSeconds: 0,
      status: 'En reposo',
      coreState: 'idle' as const,
      send,
      resetConversation: vi.fn(),
    };

    const view = render(
      <PepperConversationContext.Provider value={{ ...base, ...overrides }}>
        <PepperReactor />
      </PepperConversationContext.Provider>,
    );
    return { ...view, send };
  }

  it('renders the idle state', () => {
    renderWithState();
    expect(screen.getByRole('status')).toHaveTextContent(/En reposo|PEPPER/i);
    expect(screen.getByText(/Listo para ayudarte/i)).toBeInTheDocument();
  });

  it('renders a smooth SVG wave field around the reactor', () => {
    const { container } = renderWithState();
    expect(container.querySelectorAll('.pepper-wave__rays line')).toHaveLength(96);
    expect(container.querySelector('.pepper-wave__rotation')).toBeInTheDocument();
    expect(container.querySelector('.pepper-wave__counter-rotation')).toBeInTheDocument();
  });

  it('renders the processing state', () => {
    renderWithState({ busy: true, coreState: 'processing', elapsedSeconds: 14, status: 'Procesando' });
    expect(screen.getByRole('status')).toHaveTextContent('PROCESANDO 14s');
  });

  it('renders an error state', () => {
    renderWithState({ error: 'Pepper falló', coreState: 'error', status: 'Error' });
    expect(screen.getByRole('alert')).toHaveTextContent('Pepper falló');
  });

  it('renders the disconnected state', () => {
    renderWithState({ connectionLost: true, coreState: 'disconnected', status: 'Sin conexión' });
    expect(screen.getByRole('status')).toHaveTextContent('SIN CONEXIÓN');
  });

  it('shows the latest shared assistant response in the reactor', () => {
    renderWithState({ lastAssistantResponse: 'Tu siguiente tarea es revisar el proyecto.' });
    expect(screen.getByText('Tu siguiente tarea es revisar el proyecto.')).toBeInTheDocument();
  });

  it('sends reactor commands through the shared conversation', () => {
    const { send } = renderWithState();
    fireEvent.change(screen.getByRole('textbox', { name: 'Mensaje para Pepper' }), {
      target: { value: '  ¿Qué tengo hoy?  ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar mensaje a Pepper' }));
    expect(send).toHaveBeenCalledWith('¿Qué tengo hoy?');
  });
});
