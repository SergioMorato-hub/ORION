import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

const tooltipStyle = {
  background: 'var(--surface-elev)',
  color: 'var(--text)',
  border: '1px solid var(--border-strong)',
  borderRadius: 12,
  fontSize: 12,
};

export function WeeklyChart({ data }: { data: { label: string; done: number }[] }) {
  return (
    <div className="h-56">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--border)" />
          <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fontSize: 12, fill: 'var(--text-dim)' }} />
          <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fontSize: 12, fill: 'var(--text-dim)' }} />
          <Tooltip cursor={{ fill: 'var(--accent-dim)' }} contentStyle={tooltipStyle} />
          <Bar dataKey="done" name="Completadas" fill="var(--accent)" radius={[6, 6, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}