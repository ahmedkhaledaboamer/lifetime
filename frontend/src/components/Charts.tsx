import React, { useMemo } from 'react';
import { ResponsiveContainer, ComposedChart, BarChart, Bar, Line, Area, AreaChart, XAxis, YAxis, CartesianGrid, Tooltip, PieChart, Pie, Cell, ReferenceLine } from 'recharts';
import { useApp } from '../app/context';
import { fmtCompact, fmtMoney } from '../lib/format';

export function usePalette() {
  const { prefs } = useApp();
  return useMemo(() => {
    const cs = getComputedStyle(document.documentElement); const v = (k: string) => cs.getPropertyValue(k).trim();
    return { series: [v('--c1'), v('--c2'), v('--c3'), v('--c4'), v('--c5'), v('--c6')], grid: v('--border'), text: v('--text-3'), success: v('--success'), danger: v('--danger'), surface: v('--surface') };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefs.theme]);
}

const Tip = ({ active, payload, label, cur, fmtLabel }: any) => {
  if (!active || !payload?.length) return null;
  return (
    <div className="tt">
      <div className="tt-h">{fmtLabel ? fmtLabel(label) : label}</div>
      {payload.map((p: any) => <div key={p.dataKey} className="tt-r"><span><i className="dot" style={{ background: p.color || p.fill }} />{p.name}</span><b className="num">{fmtMoney(p.value, cur, 0)}</b></div>)}
    </div>
  );
};

export interface Series { key: string; name: string; type?: 'bar' | 'line' | 'area'; color?: string; stack?: string }
export function ComboChart({ data, x, series, cur, height = 260, fmtX, zero }: { data: any[]; x: string; series: Series[]; cur: string; height?: number; fmtX?: (v: string) => string; zero?: boolean }) {
  const p = usePalette();
  return (
    <div style={{ height }}>
      <ResponsiveContainer>
        <ComposedChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={p.grid} vertical={false} />
          <XAxis dataKey={x} tick={{ fill: p.text, fontSize: 11 }} tickLine={false} axisLine={{ stroke: p.grid }} tickFormatter={fmtX} minTickGap={8} />
          <YAxis tick={{ fill: p.text, fontSize: 11 }} tickLine={false} axisLine={false} tickFormatter={(v) => fmtCompact(v)} width={52} />
          <Tooltip content={<Tip cur={cur} fmtLabel={fmtX} />} cursor={{ fill: p.grid, opacity: 0.35 }} />
          {zero && <ReferenceLine y={0} stroke={p.text} strokeDasharray="3 3" />}
          {series.map((s, i) => {
            const color = s.color ?? p.series[i % 6];
            if (s.type === 'line') return <Line key={s.key} dataKey={s.key} name={s.name} stroke={color} strokeWidth={2.2} dot={false} activeDot={{ r: 4 }} />;
            if (s.type === 'area') return <Area key={s.key} dataKey={s.key} name={s.name} stroke={color} fill={color} fillOpacity={0.12} strokeWidth={2} />;
            return <Bar key={s.key} dataKey={s.key} name={s.name} fill={color} radius={[3, 3, 0, 0]} maxBarSize={28} stackId={s.stack} />;
          })}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
export function HBar({ data, label, value, cur, height = 260, color, onClick }: { data: any[]; label: string; value: string; cur: string; height?: number; color?: string; onClick?: (d: any) => void }) {
  const p = usePalette();
  return (
    <div style={{ height }}>
      <ResponsiveContainer>
        <BarChart data={data} layout="vertical" margin={{ top: 0, right: 12, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={p.grid} horizontal={false} />
          <XAxis type="number" tick={{ fill: p.text, fontSize: 11 }} tickLine={false} axisLine={false} tickFormatter={(v) => fmtCompact(v)} />
          <YAxis type="category" dataKey={label} tick={{ fill: p.text, fontSize: 11 }} tickLine={false} axisLine={false} width={150} tickFormatter={(v: string) => (v.length > 22 ? v.slice(0, 21) + '…' : v)} />
          <Tooltip content={<Tip cur={cur} />} cursor={{ fill: p.grid, opacity: 0.35 }} />
          <Bar dataKey={value} name="Value" fill={color ?? p.series[0]} radius={[0, 3, 3, 0]} maxBarSize={18} onClick={onClick} style={{ cursor: onClick ? 'pointer' : undefined }} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
export function Donut({ data, label, value, cur, height = 240, colors, onClick }: { data: any[]; label: string; value: string; cur: string; height?: number; colors?: string[]; onClick?: (d: any) => void }) {
  const p0 = usePalette(); const p = colors ? { ...p0, series: colors } : p0; const total = data.reduce((a, d) => a + d[value], 0);
  return (
    <div className="row" style={{ alignItems: 'center', gap: 18, flexWrap: 'wrap' }}>
      <div style={{ height, width: height, flexShrink: 0, position: 'relative' }}>
        <ResponsiveContainer>
          <PieChart>
            <Pie data={data} dataKey={value} nameKey={label} innerRadius="62%" outerRadius="92%" paddingAngle={1.5} stroke={p.surface} strokeWidth={2} onClick={onClick} style={{ cursor: onClick ? 'pointer' : undefined }}>
              {data.map((_, i) => <Cell key={i} fill={p.series[i % 6]} />)}
            </Pie>
            <Tooltip content={({ active, payload }: any) => active && payload?.length ? <div className="tt"><div className="tt-h">{payload[0].name}</div><b className="num">{fmtMoney(payload[0].value, cur, 0)}</b> · {((payload[0].value / total) * 100).toFixed(1)}%</div> : null} />
          </PieChart>
        </ResponsiveContainer>
        <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', pointerEvents: 'none', textAlign: 'center' }}><div><div className="xs muted">Total</div><div style={{ fontWeight: 700 }}>{fmtCompact(total, cur)}</div></div></div>
      </div>
      <div className="col grow" style={{ gap: 7, minWidth: 160 }}>
        {data.map((d, i) => <div key={i} className="row small" style={{ gap: 8 }}><i className="dot" style={{ background: p.series[i % 6] }} /><span className="grow muted">{d[label]}</span><b className="num">{total ? ((d[value] / total) * 100).toFixed(1) : 0}%</b></div>)}
      </div>
    </div>
  );
}
export function Spark({ data, k, color, height = 36 }: { data: any[]; k: string; color?: string; height?: number }) {
  const p = usePalette();
  return <div style={{ height }}><ResponsiveContainer><AreaChart data={data} margin={{ top: 2, right: 0, left: 0, bottom: 0 }}><Area dataKey={k} stroke={color ?? p.series[0]} fill={color ?? p.series[0]} fillOpacity={0.12} strokeWidth={1.8} dot={false} isAnimationActive={false} /></AreaChart></ResponsiveContainer></div>;
}
export const Legend = ({ items }: { items: [string, string][] }) => <div className="legend">{items.map(([l, c]) => <span key={l}><i style={{ background: c }} />{l}</span>)}</div>;
