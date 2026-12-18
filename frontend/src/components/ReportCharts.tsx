// Interactive charts for the reports: palette, top-N grouping and a Gantt timeline for open orders.
import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useApp } from '../app/context';
import { OrderRow } from '../engine/extras';
import { addDays, diffDays, fmtDate, fmtNum, fmtPct } from '../lib/format';
import { Card } from './ui';

/** Report chart colours in fixed order (light and dark sets, both checked for colour-blind separation). */
export function useRP() {
  const { prefs } = useApp();
  return useMemo(() => {
    const cs = getComputedStyle(document.documentElement); const v = (k: string) => cs.getPropertyValue(k).trim();
    return { s: [1, 2, 3, 4, 5, 6].map((i) => v(`--r${i}`)), grid: v('--border'), text: v('--text-3'), text2: v('--text-2'), surface: v('--surface'), track: v('--surface-3'), danger: v('--danger'), primary: v('--primary') };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefs.theme]);
}
/** The largest n entries by value, with the rest folded into "Other". */
export function topN<T>(rows: T[], label: (r: T) => string, value: (r: T) => number, n = 5): { name: string; value: number; key?: string }[] {
  const m = new Map<string, number>(); for (const r of rows) { const k = label(r); m.set(k, (m.get(k) ?? 0) + value(r)); }
  const all = [...m.entries()].map(([name, v]) => ({ name, value: v })).filter((x) => x.value > 0).sort((a, b) => b.value - a.value);
  const top = all.slice(0, n); const rest = all.slice(n).reduce((a, x) => a + x.value, 0);
  return rest > 0 ? [...top, { name: 'Other', value: rest }] : top;
}
/** Group rows by month (YYYY-MM) and sum each value key. */
export function byMonth<T>(rows: T[], date: (r: T) => string, vals: Record<string, (r: T) => number>, from: string, to: string) {
  const months: string[] = []; for (let m = from.slice(0, 7); m <= to.slice(0, 7); m = addDays(m + '-28', 5).slice(0, 7)) months.push(m);
  const out = months.map((month) => ({ month, ...Object.fromEntries(Object.keys(vals).map((k) => [k, 0])) } as Record<string, any>));
  const idx = new Map(months.map((m, i) => [m, i]));
  for (const r of rows) { const i = idx.get(date(r).slice(0, 7)); if (i === undefined) continue; for (const [k, f] of Object.entries(vals)) out[i][k] += f(r); }
  return out;
}
export function ChartCard({ title, sub, children, actions }: { title: string; sub?: string; children: React.ReactNode; actions?: React.ReactNode }) {
  return <Card title={title} sub={sub} actions={actions} className="no-break">{children}</Card>;
}

/** Gantt timeline of open orders: bar from order date to expected date, filled by the share delivered or received.
 *  Late orders are outlined and labelled. Hover for details; click or press Enter to open the order. */
export function OrderGantt({ rows, today, sale, partyName }: { rows: OrderRow[]; today: string; sale: boolean; partyName: (id: string) => string }) {
  const p = useRP(); const nav = useNavigate(); const [hov, setHov] = useState<{ r: OrderRow; x: number; y: number } | null>(null);
  const [only, setOnly] = useState<'all' | 'late'>('all');
  const list = rows.filter((r) => r.open && (only === 'all' || r.late)).sort((a, b) => (a.late === b.late ? a.exp.localeCompare(b.exp) : a.late ? -1 : 1)).slice(0, 30);
  if (!rows.some((r) => r.open)) return <div className="small muted" style={{ padding: 12 }}>No open orders in this period.</div>;
  const start = list.reduce((m, r) => (r.d < m ? r.d : m), today); const endRaw = list.reduce((m, r) => (r.exp > m ? r.exp : m), today);
  const from = addDays(start, -3), to = addDays(endRaw, 5); const span = Math.max(1, diffDays(to, from));
  const L = 128, W = 760, rowH = 26, top = 26, H = top + list.length * rowH + 8;
  const x = (d: string) => L + ((W - L - 10) * diffDays(d, from)) / span;
  const ticks: string[] = []; const step = span > 120 ? 30 : span > 50 ? 14 : 7; for (let d = from; d <= to; d = addDays(d, step)) if (Math.abs(diffDays(d, today)) * ((W - L - 10) / span) > 34) ticks.push(d);
  const lateN = rows.filter((r) => r.late).length;
  return (
    <div>
      <div className="row between wrap" style={{ marginBottom: 8, gap: 8 }}>
        <div className="legend">
          <span><i style={{ background: p.s[0] }} />{sale ? 'Delivered' : 'Received'}</span>
          <span><i style={{ background: p.track, border: `1px solid ${p.grid}` }} />Still to {sale ? 'deliver' : 'receive'}</span>
          <span><i style={{ background: 'transparent', border: `2px solid ${p.danger}` }} />Late (past expected date)</span>
          <span><i style={{ background: p.text2, width: 2 }} />Today</span>
        </div>
        <div className="seg"><button className={only === 'all' ? 'on' : ''} onClick={() => setOnly('all')}>All open ({rows.filter((r) => r.open).length})</button><button className={only === 'late' ? 'on' : ''} onClick={() => setOnly('late')}>Late ({lateN})</button></div>
      </div>
      {!list.length ? <div className="small muted" style={{ padding: 12 }}>No late orders.</div> :
      <div style={{ position: 'relative' }} onMouseLeave={() => setHov(null)}><div className="gantt">
        <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ minWidth: 560 }} role="img" aria-label={`Timeline of ${list.length} open orders`}>
          {ticks.map((t) => <g key={t}><line x1={x(t)} x2={x(t)} y1={top - 4} y2={H - 6} stroke={p.grid} /><text className="g-ax" x={x(t)} y={14} textAnchor="middle">{fmtDate(t).slice(0, 6)}</text></g>)}
          {list.map((r, i) => {
            const y = top + i * rowH; const x0 = x(r.d), x1 = Math.max(x(r.exp), x0 + 6); const w = x1 - x0; const done = (w * Math.min(100, r.donePct)) / 100;
            const show = (e: React.MouseEvent | React.FocusEvent) => { const box = (e.currentTarget as SVGGElement).ownerSVGElement!.getBoundingClientRect(); const sc = box.width / W; setHov({ r, x: Math.min(x1 * sc + 8, box.width - 200), y: (y + rowH) * sc }); };
            return (
              <g key={r.no} className="g-row" tabIndex={0} role="button" aria-label={`${r.no}, ${partyName(r.party)}, expected ${fmtDate(r.exp)}, ${fmtPct(r.donePct, 0)} ${sale ? 'delivered' : 'received'}${r.late ? ', late' : ''}`}
                onMouseEnter={show} onMouseMove={show} onFocus={show} onBlur={() => setHov(null)} onClick={() => nav(`/doc/${r.no}`)} onKeyDown={(e) => e.key === 'Enter' && nav(`/doc/${r.no}`)}>
                <rect className="g-hit" x={0} y={y} width={W} height={rowH} fill="transparent" />
                <text className="g-lbl" x={4} y={y + rowH / 2 + 4}>{r.no}</text>
                <rect x={x0} y={y + 6} width={w} height={rowH - 12} rx={4} fill={p.track} stroke={r.late ? p.danger : p.grid} strokeWidth={r.late ? 2 : 1} />
                {done > 0 && <rect x={x0} y={y + 6} width={Math.max(done, 4)} height={rowH - 12} rx={4} fill={p.s[0]} />}
                {r.late && <text x={Math.max(x1, x(today)) + 6} y={y + rowH / 2 + 4} style={{ fontSize: 10.5, fill: p.danger, fontWeight: 600 }}>Late {diffDays(today, r.exp)}d</text>}
              </g>
            );
          })}
          <line x1={x(today)} x2={x(today)} y1={top - 6} y2={H - 4} stroke={p.text2} strokeWidth={2} strokeDasharray="4 3" />
          <text x={x(today)} y={top - 9} textAnchor="middle" style={{ fontSize: 10.5, fill: p.text2, fontWeight: 600 }}>Today</text>
        </svg></div>
        {hov && <div className="tt g-tt" style={{ left: hov.x, top: hov.y }}>
          <div className="tt-h">{hov.r.no}</div>
          <div className="small">{partyName(hov.r.party)}</div>
          <div className="tt-r"><span>Ordered</span><b>{fmtDate(hov.r.d)}</b></div>
          <div className="tt-r"><span>Expected</span><b>{fmtDate(hov.r.exp)}{hov.r.late ? ' · late' : ''}</b></div>
          <div className="tt-r"><span>{sale ? 'Delivered' : 'Received'}</span><b>{fmtPct(hov.r.donePct, 0)}</b></div>
          <div className="tt-r"><span>Billed</span><b>{fmtPct(hov.r.billedPct, 0)}</b></div>
          <div className="tt-r"><span>Value</span><b className="num">{hov.r.cur} {fmtNum(hov.r.value, 0)}</b></div>
          <div className="xs muted" style={{ marginTop: 4 }}>Click to open</div>
        </div>}
      </div>}
      {rows.filter((r) => r.open).length > list.length && only === 'all' && <div className="xs muted" style={{ marginTop: 6 }}>Showing the 30 most urgent of {rows.filter((r) => r.open).length} open orders, late first.</div>}
    </div>
  );
}
