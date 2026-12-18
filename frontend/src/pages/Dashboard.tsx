import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { PlayCircle, TrendingUp, Wallet, Receipt, PiggyBank, Percent, Landmark, ArrowDownToLine, ArrowUpFromLine, Package, FileWarning, CheckCircle2, AlertTriangle, MinusCircle, CalendarRange } from 'lucide-react';
import { useApp } from '../app/context';
import { useERP } from '../engine/store';
import * as R from '../engine/reports';
import { COMPANY_IDS, COMPANIES, ITEM, SALES_PERSONS, CUSTOMER, SUPPLIER } from '../data/masters';
import { addDays, diffDays, fmtCompact, fmtDate, fmtMonth, fmtMoney, fmtPct } from '../lib/format';
import { Badge, Card, CoTag, Delta, Empty, PageHeader, Seg, Progress } from '../components/ui';
import { ComboChart, Donut, HBar, usePalette, Legend } from '../components/Charts';
import { TYPE_MODULE } from '../lib/doclists';
import { GuidedTours } from './GuidedTours';

export type Period = 'today' | 'week' | 'month' | 'quarter' | 'year' | 'custom';
export function periodRange(p: Period, anchor: string, custom: { from: string; to: string }) {
  const y = anchor.slice(0, 4), m = Number(anchor.slice(5, 7));
  let from = anchor, to = anchor;
  if (p === 'week') { const d = new Date(anchor + 'T00:00:00Z').getUTCDay(); from = addDays(anchor, -((d + 6) % 7)); }
  if (p === 'month') from = anchor.slice(0, 8) + '01';
  if (p === 'quarter') from = `${y}-${String(Math.floor((m - 1) / 3) * 3 + 1).padStart(2, '0')}-01`;
  if (p === 'year') from = `${y}-01-01`;
  if (p === 'custom') { from = custom.from; to = custom.to; }
  // previous period: same length immediately before, or the same span last year for year-to-date
  const len = diffDays(to, from);
  const prev = p === 'year' ? { from: `${Number(y) - 1}-01-01`, to: `${Number(y) - 1}${to.slice(4)}` } : p === 'month' || p === 'quarter'
    ? { from: shiftMonths(from, p === 'month' ? -1 : -3), to: minDate(shiftMonths(to, p === 'month' ? -1 : -3), addDays(from, -1)) }
    : { from: addDays(from, -len - 1), to: addDays(from, -1) };
  return { from, to, prev };
}
const minDate = (a: string, b: string) => (a < b ? a : b);
function shiftMonths(d: string, n: number) { const [y, m, day] = d.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1 + n, 1)); const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate(); return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(Math.min(day, last)).padStart(2, '0')}`; }

export function Dashboard() {
  const s = useERP(); const { scope, allowed, prefs, canApprove, can } = useApp(); const nav = useNavigate(); const pal = usePalette();
  const anchor = prefs.fy === s.today.slice(0, 4) ? s.today : `${prefs.fy}-12-31`;
  const [period, setPeriod] = useState<Period>('year');
  const [custom, setCustom] = useState({ from: addDays(anchor, -89), to: anchor });
  const { from, to, prev } = periodRange(period, anchor, custom);
  const cur = R.scopeCur(scope);
  const validCustom = custom.from <= custom.to;

  const d = useMemo(() => {
    const pl = R.profitLoss(s, scope, from, to, allowed), plP = R.profitLoss(s, scope, prev.from, prev.to, allowed);
    const bal = (codes: string[], at: string) => R.balanceAt(s, scope, codes, at, allowed);
    const elimAR = scope === 'ALL' ? R.interCompanyBalances(s, to, allowed) : { ar: 0, ap: 0 }; const elimARp = scope === 'ALL' ? R.interCompanyBalances(s, prev.to, allowed) : { ar: 0, ap: 0 };
    const k = {
      revenue: [pl.netRevenue, plP.netRevenue], expenses: [pl.costOfSales + pl.opexTotal, plP.costOfSales + plP.opexTotal], net: [pl.net, plP.net], gross: [pl.gross, plP.gross],
      margin: [pl.margin, plP.margin], cash: [bal(['1110', '1120', '1130'], to), bal(['1110', '1120', '1130'], prev.to)],
      ar: [bal(['1200'], to) - elimAR.ar, bal(['1200'], prev.to) - elimARp.ar], ap: [-bal(['2100'], to) - elimAR.ap, -bal(['2100'], prev.to) - elimARp.ap],
      inv: [bal(['1300'], to), bal(['1300'], prev.to)],
    };
    const out = R.outstandingAsOf(s, scope, 'Customer', to, allowed), outP = R.outstandingAsOf(s, scope, 'Customer', prev.to, allowed);
    const series = R.monthly(s, scope, from, to, allowed);
    const daily = diffDays(to, from) <= 62;
    return { pl, plP, k, out, outP, series, daily, health: R.businessHealth(pl),
      top: R.topProducts(s, scope, from, to, allowed).slice(0, 8).map((x) => ({ ...x, name: ITEM[x.item].name })),
      sp: R.bySalesPerson(s, scope, from, to, allowed).map((x) => ({ name: SALES_PERSONS[x.sp]?.name ?? x.sp, revenue: x.revenue, invoices: x.invoices, customers: x.customers.size })),
      byCo: R.revenueByCompany(s, from, to, allowed),
      arAge: R.ageing(s, scope, 'Customer', s.today, allowed), apAge: R.ageing(s, scope, 'Supplier', s.today, allowed),
      cat: R.inventoryByCategory(s, scope, from, to, allowed),
    };
  }, [s, s.version, scope, from, to, prev.from, prev.to, allowed]);

  const bucket = (rows: R.AgeRow[]) => [['Not due', 'notDue'], ['1–30', 'b30'], ['31–60', 'b60'], ['61–90', 'b90'], ['90+', 'b90p']].map(([l, k]) => ({ bucket: l, amount: rows.reduce((a, r: any) => a + r[k], 0) }));
  const fmtX = d.daily ? (v: string) => fmtDate(v).slice(0, 6) : fmtMonth;
  const pend = s.approvals.filter((a) => a.status === 'Pending' && allowed.includes(a.c));
  const low = R.lowStock(s, scope, allowed);
  const overdue = s.docs.filter((x) => x.type === 'Sales Invoice' && !x.isReturn && allowed.includes(x.c) && (scope === 'ALL' || x.c === scope) && (x.outstanding ?? 0) > 0.01 && x.due! < s.today).sort((a, b) => a.due!.localeCompare(b.due!)).slice(0, 6);
  const recent = s.docs.slice(-400).filter((x) => allowed.includes(x.c) && can(TYPE_MODULE[x.type]) && (scope === 'ALL' || x.c === scope) && ['Sales Invoice', 'Purchase Invoice', 'Payment Entry', 'Sales Order', 'Purchase Order', 'Journal Entry'].includes(x.type)).slice(-8).reverse();
  const H = d.health; const HIcon = H.tone === 'success' ? CheckCircle2 : H.tone === 'danger' ? AlertTriangle : MinusCircle;

  // finance roles see profit, cash and balances; other roles see the figures their own modules cover
  const fin = can('finance'), sal = can('sales'), stk = can('inventory');
  const KPIS_ALL: { k: keyof typeof d.k | 'out'; label: string; icon: any; to: string; invert?: boolean; pct?: boolean; show: boolean }[] = [
    { k: 'revenue', label: 'Revenue', icon: TrendingUp, to: fin ? '/reports/profit-loss' : '/reports/sales-register', show: fin || sal },
    { k: 'expenses', label: 'Expenses', icon: Receipt, to: '/reports/profit-loss', invert: true, show: fin },
    { k: 'net', label: 'Net profit', icon: PiggyBank, to: '/reports/profit-loss', show: fin },
    { k: 'gross', label: 'Gross profit', icon: Wallet, to: '/reports/gross-profit', show: fin || sal },
    { k: 'margin', label: 'Net profit margin', icon: Percent, to: '/reports/profit-loss', pct: true, show: fin },
    { k: 'cash', label: 'Cash & bank', icon: Landmark, to: '/finance/banks', show: fin },
    { k: 'ar', label: 'Accounts receivable', icon: ArrowDownToLine, to: '/finance/receivables', invert: true, show: fin },
    { k: 'ap', label: 'Accounts payable', icon: ArrowUpFromLine, to: '/finance/payables', invert: true, show: fin },
    { k: 'inv', label: 'Inventory valuation', icon: Package, to: '/inventory/stock', show: fin || stk },
    { k: 'out', label: 'Outstanding invoices', icon: FileWarning, to: '/list/sales-invoices', invert: true, show: fin || sal },
  ];
  const KPIS = KPIS_ALL.filter((x) => x.show);
  const [tours, setTours] = useState(false);
  const openPO = s.docs.filter((x) => x.type === 'Purchase Order' && allowed.includes(x.c) && (scope === 'ALL' || x.c === scope) && (x.status === 'To Receive and Bill' || x.status === 'To Bill')).slice().reverse();
  const opexTop = Object.entries(d.pl.opex).sort((a, b) => b[1] - a[1]);

  return (
    <div>
      <PageHeader hero eyebrow={new Date(s.today + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} title="Dashboard" sub={<>{scope === 'ALL' ? `${allowed.length === COMPANY_IDS.length ? 'All companies' : allowed.map((c) => COMPANIES[c].short).join(' and ')}, consolidated in AED at demo rates` : COMPANIES[scope].name} · {fmtDate(from)} – {fmtDate(to)} <span className="faint">· compared with {fmtDate(prev.from)} – {fmtDate(prev.to)}</span></>}
        actions={<>
          <button className="btn primary" onClick={() => setTours(true)}><PlayCircle size={15} />Guided tours</button>
          <Seg value={period} onChange={setPeriod} options={[['today', 'Today'], ['week', 'Week'], ['month', 'Month'], ['quarter', 'Quarter'], ['year', 'Year'], ['custom', 'Custom']]} />
          {period === 'custom' && <span className="row" style={{ gap: 6 }}><CalendarRange size={16} className="faint" /><input type="date" className="input sm" style={{ width: 140 }} value={custom.from} max={custom.to} onChange={(e) => e.target.value && setCustom({ ...custom, from: e.target.value })} /><span className="faint">to</span><input type="date" className="input sm" style={{ width: 140 }} value={custom.to} min={custom.from} max={s.today} onChange={(e) => e.target.value && setCustom({ ...custom, to: e.target.value })} /></span>}
        </>} />
      {!validCustom && <div className="callout warning mb-16">The start date must be before the end date.</div>}

      {fin && <section className="card health mb-16" aria-label="Business health">
        <div className="h-left">
          <div className="small muted">Business health · {period === 'year' ? `FY ${prefs.fy} to date` : 'selected period'}</div>
          <div className="h-status" style={{ color: `var(--${H.tone})` }}><span className="ring" style={{ background: `var(--${H.tone}-soft)` }}><HIcon size={20} /></span>{H.status}</div>
          <div className="small muted">Calculated from posted revenue, cost of sales and operating expenses. Break-even is a net result within ±0.5% of revenue.</div>
        </div>
        <div className="h-grid">
          {[['Revenue', d.pl.netRevenue, d.plP.netRevenue], ['Cost of sales', d.pl.costOfSales, d.plP.costOfSales], ['Gross profit', d.pl.gross, d.plP.gross], ['Operating expenses', d.pl.opexTotal, d.plP.opexTotal], ['Net profit', d.pl.net, d.plP.net]].map(([l, v, p]: any) => (
            <div key={l} className="h-cell"><div className="l">{l}</div><div className="v" style={l === 'Net profit' ? { color: v >= 0 ? 'var(--success)' : 'var(--danger)' } : undefined}>{fmtCompact(v, cur)}</div><div className="op"><Delta cur={v} prev={p} invert={l === 'Cost of sales' || l === 'Operating expenses'} /></div></div>
          ))}
          <div className="h-cell"><div className="l">Net margin</div><div className="v">{fmtPct(d.pl.margin)}</div><div className="op">Gross margin {fmtPct(d.pl.grossMargin)}</div></div>
        </div>
      </section>}

      <div className="grid g5 mb-16">
        {KPIS.map((x) => {
          const Icon = x.icon;
          const [v, p] = x.k === 'out' ? [d.out.amount, d.outP.amount] : (d.k as any)[x.k];
          return (
            <button key={x.k} className="card kpi" onClick={() => nav(x.to)} title={`Open ${x.label.toLowerCase()}`}>
              <div className="k-top"><span className="k-ic"><Icon size={15} /></span>{x.label}</div>
              <div className="k-val" style={x.k === 'net' ? { color: v >= 0 ? 'var(--success)' : 'var(--danger)' } : undefined}>{x.pct ? fmtPct(v) : fmtCompact(v, cur)}</div>
              <div className="k-foot">{x.pct ? <span className={`delta ${v >= p ? 'up' : 'down'}`}>{v >= p ? '+' : ''}{(v - p).toFixed(1)} pts</span> : <Delta cur={v} prev={p} invert={x.invert} />}
                <span>{x.k === 'out' ? `${d.out.count} open · ${d.out.overdueCount} overdue` : `vs ${x.pct ? fmtPct(p) : fmtCompact(p, cur)}`}</span></div>
            </button>
          );
        })}
      </div>

      {fin ? <div className="grid g-2-1 mb-16">
        <Card title="Revenue vs expenses" sub={d.daily ? 'Daily' : 'Monthly'} actions={<Legend items={[['Revenue', pal.series[0]], ['Expenses', pal.series[2]], ['Net profit', pal.series[1]]]} />}>
          <ComboChart data={d.series} x="month" cur={cur} fmtX={fmtX} series={[{ key: 'revenue', name: 'Revenue' }, { key: 'expenses', name: 'Expenses', color: pal.series[2] }, { key: 'net', name: 'Net profit', type: 'line', color: pal.series[1] }]} zero />
        </Card>
        <Card title="Revenue by company" sub="Before inter-company eliminations · AED at demo rates">
          {d.byCo.some((x) => x.revenueAED) ? <Donut data={d.byCo.filter((x) => x.revenueAED > 0)} label="name" value="revenueAED" cur="AED" height={200} /> : <Empty title="No revenue in this period" />}
          {fin && <div className="col mt-16" style={{ gap: 8 }}>{d.byCo.map((x) => <div key={x.c} className="row small"><CoTag c={x.c} /><span className="grow muted">Net profit</span><b className={`num ${x.netAED >= 0 ? 'pos' : 'neg'}`}>{fmtMoney(x.netAED, 'AED', 0)}</b></div>)}</div>}
        </Card>
      </div> : sal && <div className="grid g-2-1 mb-16">
        <Card title="Sales trend" sub={d.daily ? 'Daily net sales' : 'Monthly net sales'}>
          <ComboChart data={d.series} x="month" cur={cur} fmtX={fmtX} series={[{ key: 'revenue', name: 'Net sales' }]} />
        </Card>
        <Card title="Revenue by company" sub="Before inter-company eliminations · AED at demo rates">
          {d.byCo.some((x) => x.revenueAED) ? <Donut data={d.byCo.filter((x) => x.revenueAED > 0)} label="name" value="revenueAED" cur="AED" height={200} /> : <Empty title="No revenue in this period" />}
          {fin && <div className="col mt-16" style={{ gap: 8 }}>{d.byCo.map((x) => <div key={x.c} className="row small"><CoTag c={x.c} /><span className="grow muted">Net profit</span><b className={`num ${x.netAED >= 0 ? 'pos' : 'neg'}`}>{fmtMoney(x.netAED, 'AED', 0)}</b></div>)}</div>}
        </Card>
      </div>}

      {!fin && can('purchase') && <div className="grid g-2-1 mb-16">
        <Card title="Purchases" sub="Supplier bills including VAT">
          <ComboChart data={d.series} x="month" cur={cur} fmtX={fmtX} series={[{ key: 'purchases', name: 'Purchases', color: pal.series[3] }]} />
        </Card>
        <Card title="Open purchase orders" sub={`${openPO.length} waiting for receipt or bill`} flush actions={<button className="btn sm ghost" onClick={() => nav('/list/purchase-orders')}>Open</button>}>
          {openPO.slice(0, 7).map((x) => <div key={x.no} className="list-row click" onClick={() => nav(`/doc/${x.no}`)}><CoTag c={x.c} /><div className="col grow" style={{ gap: 0, minWidth: 0 }}><b style={{ fontWeight: 600 }}>{x.no}</b><span className="xs muted">{SUPPLIER[x.party!]?.name} · {x.status}</span></div><span className="num small">{fmtCompact(x.grand * x.ex, COMPANIES[x.c].currency)}</span></div>)}
          {!openPO.length && <Empty title="No open purchase orders" />}
        </Card>
      </div>}
      {fin && <div className="grid g2 mb-16">
        <Card title="Profit trend" sub="Gross and net profit">
          <ComboChart data={d.series} x="month" cur={cur} fmtX={fmtX} height={240} series={[{ key: 'gross', name: 'Gross profit', type: 'area', color: pal.series[0] }, { key: 'net', name: 'Net profit', type: 'line', color: pal.series[1] }]} zero />
        </Card>
        <Card title="Cash flow" sub="Money in and out of cash and bank accounts">
          <ComboChart data={d.series} x="month" cur={cur} fmtX={fmtX} height={240} series={[{ key: 'cashIn', name: 'Cash in', color: pal.series[1] }, { key: 'cashOut', name: 'Cash out', color: pal.series[3] }, { key: 'netCash', name: 'Net cash', type: 'line', color: pal.series[4] }]} zero />
        </Card>
      </div>}

      {sal && <div className="grid g2 mb-16">
        <Card title="Top-selling products" sub="By net sales value" actions={<button className="btn sm ghost" onClick={() => nav('/sales/analytics')}>View all</button>}>
          {d.top.length ? <HBar data={d.top} label="name" value="revenue" cur={cur} height={260} onClick={(x) => nav(`/inventory/items/${x.item}`)} /> : <Empty title="No sales in this period" />}
        </Card>
        <Card title="Sales by salesperson" sub="Net sales value">
          {d.sp.length ? <HBar data={d.sp} label="name" value="revenue" cur={cur} height={260} color={pal.series[4]} /> : <Empty title="No sales in this period" />}
        </Card>
      </div>}

      {fin && <div className="grid g3 mb-16">
        <Card title="Receivables ageing" sub={`As at ${fmtDate(s.today)}`} actions={<button className="btn sm ghost" onClick={() => nav('/finance/receivables')}>Details</button>}>
          <ComboChart data={bucket(d.arAge)} x="bucket" cur={cur} height={210} series={[{ key: 'amount', name: 'Receivable', color: pal.series[0] }]} />
        </Card>
        <Card title="Payables ageing" sub={`As at ${fmtDate(s.today)}`} actions={<button className="btn sm ghost" onClick={() => nav('/finance/payables')}>Details</button>}>
          <ComboChart data={bucket(d.apAge)} x="bucket" cur={cur} height={210} series={[{ key: 'amount', name: 'Payable', color: pal.series[2] }]} />
        </Card>
        <Card title="Expense breakdown" sub="Operating expenses in the period">
          {d.pl.opexTotal ? <Donut data={opexTop.filter(([, v]) => v > 0).map(([k, v]) => ({ name: ({ '6100': 'Salaries', '6200': 'Rent', '6300': 'Utilities', '6400': 'Marketing', '6500': 'Logistics', '6600': 'Depreciation', '6700': 'Bank charges', '6800': 'G&A', '6900': 'FX gain/loss' } as any)[k], v: Math.max(0, v) }))} label="name" value="v" cur={cur} height={170} /> : <Empty title="No expenses in this period" />}
        </Card>
      </div>}

      {(fin || stk) && <Card title="Inventory turnover by category" sub="Stock value now, cost of goods sold in the period, annualised turnover" className="mb-16" actions={<button className="btn sm ghost" onClick={() => nav('/inventory/ageing')}>Stock ageing</button>}>
        <div className="grid g-3-2">
          <ComboChart data={d.cat} x="category" cur={cur} height={230} series={[{ key: 'value', name: 'Stock value', color: pal.series[0] }, { key: 'cogs', name: 'Cost of sales', color: pal.series[1] }]} />
          <div className="table-wrap"><table className="t"><thead><tr><th>Category</th><th className="r">Stock value</th><th className="r">Turnover</th><th className="r">Days on hand</th></tr></thead>
            <tbody>{d.cat.map((x) => <tr key={x.category}><td>{x.category}</td><td className="r">{fmtCompact(x.value, cur)}</td><td className="r">{x.turnover.toFixed(1)}×</td><td className="r">{x.daysOnHand || '—'}</td></tr>)}</tbody></table></div>
        </div>
      </Card>}

      <div className="grid g3">
        <Card title="Pending approvals" sub={`${pend.length} waiting`} flush actions={can('approvals') && <button className="btn sm ghost" onClick={() => nav('/approvals')}>Open</button>}>
          {pend.slice(0, 6).map((a) => <div key={a.id} className="list-row click" onClick={() => nav(`/approvals?id=${a.id}`)}><CoTag c={a.c} /><div className="col grow" style={{ gap: 0, minWidth: 0 }}><b style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.summary}</b><span className="xs muted">{a.reason}</span></div>{canApprove(a.kind) ? <Badge t="warning">Your action</Badge> : <span className="num small">{fmtCompact(a.amount, a.cur)}</span>}</div>)}
          {!pend.length && <Empty title="Nothing waiting" />}
        </Card>
        {(fin || stk) && <Card title="Low stock alerts" sub={`${low.length} items below reorder level`} flush actions={<button className="btn sm ghost" onClick={() => nav('/purchase/reorder')}>Reorder</button>}>
          {low.slice(0, 6).map((x) => <div key={x.c + x.item} className="list-row click" onClick={() => nav(`/inventory/items/${x.item}`)}><CoTag c={x.c} /><div className="col grow" style={{ gap: 3 }}><b style={{ fontWeight: 600 }}>{ITEM[x.item].name}</b><Progress pct={(x.qty / x.level) * 100} tone={x.qty === 0 ? 'bad' : 'warn'} /></div><span className="num small nowrap">{x.qty} / {x.level}</span></div>)}
          {!low.length && <Empty title="All items above reorder level" />}
        </Card>}
        {(fin || sal) && <Card title="Overdue invoices" sub="Oldest first" flush actions={<button className="btn sm ghost" onClick={() => nav(fin ? '/finance/receivables' : '/list/sales-invoices')}>{fin ? 'Collections' : 'Invoices'}</button>}>
          {overdue.map((x) => <div key={x.no} className="list-row click" onClick={() => nav(`/doc/${x.no}`)}><CoTag c={x.c} /><div className="col grow" style={{ gap: 0 }}><b style={{ fontWeight: 600 }}>{CUSTOMER[x.party!]?.name}</b><span className="xs muted">{x.no} · {diffDays(s.today, x.due!)} days overdue</span></div><span className="num small neg">{fmtMoney(x.outstanding!, x.cur, 0)}</span></div>)}
          {!overdue.length && <Empty title="No overdue invoices" />}
        </Card>}
      </div>
      <Card title="Recent transactions" flush className="mt-16">
        {recent.map((x) => <div key={x.no} className="list-row click" onClick={() => nav(`/doc/${x.no}`)}><CoTag c={x.c} /><span className="mono" style={{ width: 160 }}>{x.no}</span><span className="grow">{x.type}{x.party ? ` · ${CUSTOMER[x.party]?.name ?? SUPPLIER[x.party]?.name}` : x.title ? ` · ${x.title}` : ''}</span><span className="small muted hide-sm">{fmtDate(x.d)}</span><Badge>{x.status}</Badge><span className="num" style={{ width: 120, textAlign: 'right' }}>{fmtMoney(x.grand, x.cur, 0)}</span></div>)}
      </Card>
      {tours && <GuidedTours onClose={() => setTours(false)} />}
    </div>
  );
}
