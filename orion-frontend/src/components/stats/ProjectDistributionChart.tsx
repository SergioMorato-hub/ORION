import { Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';

const tooltipStyle = {
  background: 'var(--surface-elev)',
  color: 'var(--text)',
  border: '1px solid var(--border-strong)',
  borderRadius: 12,
  fontSize: 12,
};

interface Props {
  data: { name: string; value: number; color: string }[];
}

export function ProjectDistributionChart({ data }: Props) {
  if (data.length === 0) {
    return <p className="text-sm text-zinc-500">Aún no hay tareas completadas por proyecto.</p>;
  }
  return (
    <div className="h-56">
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie data={data} dataKey="value" nameKey="name" innerRadius={55} outerRadius={85} paddingAngle={3} stroke="none">
            {data.map((d) => (
              <Cell key={d.name} fill={d.color} />
            ))}
          </Pie>
          <Tooltip contentStyle={tooltipStyle} />
          <Legend iconType="circle" wrapperStyle={{ color: 'var(--text-dim)', fontSize: 12 }} />
        </PieChart>
      </ResponsiveContainer>
    </div>
  );
}