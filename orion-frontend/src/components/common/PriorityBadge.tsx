import type { Priority } from '../../types';

const LABELS: Record<Priority, string> = {
  low: '[BAJA]',
  medium: '[MEDIA]',
  high: '[ALTA]',
  urgent: '[URGENTE]',
};

export function PriorityBadge({ priority }: { priority: Priority }) {
  return (
    <span className="telemetry whitespace-nowrap">
      {LABELS[priority]}
    </span>
  );
}