type CoreState = 'idle' | 'processing' | 'error' | 'disconnected';

export function OrionCore({ size = 36, state = 'idle' }: { size?: number; state?: CoreState }) {
  return (
    <span aria-hidden="true" className="orion-core" data-state={state} style={{ width: size, height: size }}>
      <span className="orion-core__ripple" />
      <span className="orion-core__ripple" />
      <span className="orion-core__ripple" />
      <span className="orion-core__orbit" />
      <span className="orion-core__orbit orion-core__orbit--reverse" />
      <span className="orion-core__body" />
    </span>
  );
}
