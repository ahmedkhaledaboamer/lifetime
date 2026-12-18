import React, { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { FileBarChart2, Download, Printer, ArrowRight, CheckCircle2, AlertTriangle, ShieldAlert } from 'lucide-react';
import { useApp } from '../app/context';
import { useERP } from '../engine/store';
import * as R from '../engine/reports';
import * as X from '../engine/extras';
import { ModuleKey, ACCOUNT, COMPANY_IDS, COMPANIES, CompanyId, ITEM, FX_TO_AED, CUSTOMER, SUPPLIER } from '../data/masters';
import { addDays, download, fmtDate, fmtMonth, fmtNum, fmtPct, toCSV } from '../lib/format';
import { DataTable } from '../components/DataTable';
import { Badge, Card, CoTag, Empty, PageHeader } from '../components/ui';
import { vatReturn } from './Tax';
import { ComboChart, HBar, Donut } from '../components/Charts';
import { useRP, topN, byMonth, OrderGantt } from '../components/ReportCharts';

/** Who can see a report: financial statements and ledgers need Finance access; registers follow their module. */
export const REPORTS: { id: string; title: string; desc: string; group: string; to?: string; need: ModuleKey }[] = [
  { id: 'profit-loss', title: 'Profit & Loss', desc: 'Revenue, cost of sales, expenses and net profit with prior-period comparison.', group: 'Financial statements', need: 'finance' },
  { id: 'balance-sheet', title: 'Balance Sheet', desc: 'Assets, liabilities and equity at a date. Always balances.', group: 'Financial statements', need: 'finance' },
  { id: 'trial-balance', title: 'Trial Balance', desc: 'Opening, movement and closing balance for every account.', group: 'Financial statements', need: 'finance' },
  { id: 'cash-flow', title: 'Cash Flow Statement', desc: 'Indirect method, reconciled to the cash and bank accounts.', group: 'Financial statements', need: 'finance' },
  { id: 'consolidated', title: 'Consolidated Statements', desc: 'Group P&L and balance sheet in AED with inter-company eliminated.', group: 'Financial statements', need: 'finance' },
  { id: 'cost-centres', title: 'Profit & Loss by Cost Centre', desc: 'Revenue, cost and profit before tax for each branch and Head Office.', group: 'Financial statements', to: '/finance/cost-centres', need: 'finance' },
  { id: 'monthly-pl', title: 'Monthly P&L Comparison', desc: 'Profit and loss month by month across the year.', group: 'Financial statements', need: 'finance' },
  { id: 'general-ledger', title: 'General Ledger', desc: 'Every posting by account, party and voucher.', group: 'Accounting', to: '/finance/ledger', need: 'finance' },
  { id: 'receivables', title: 'Accounts Receivable Ageing', desc: 'Customer balances by days overdue.', group: 'Accounting', to: '/finance/receivables', need: 'finance' },
  { id: 'payables', title: 'Accounts Payable Ageing', desc: 'Supplier balances by days overdue.', group: 'Accounting', to: '/finance/payables', need: 'finance' },
  { id: 'vat-summary', title: 'VAT Summary', desc: 'Output and input VAT by quarter for UAE and KSA.', group: 'Tax', need: 'tax' },
  { id: 'sales-register', title: 'Sales Register', desc: 'All sales invoices and credit notes with VAT.', group: 'Sales & purchasing', need: 'sales' },
  { id: 'purchase-register', title: 'Purchase Register', desc: 'All supplier bills with VAT and currency.', group: 'Sales & purchasing', need: 'purchase' },
  { id: 'item-sales-register', title: 'Item-wise Sales Register', desc: 'Every invoice line: item, quantity, rate and value.', group: 'Sales & purchasing', need: 'sales' },
  { id: 'item-purchase-register', title: 'Item-wise Purchase Register', desc: 'Every supplier bill line: item, quantity, rate and value.', group: 'Sales & purchasing', need: 'purchase' },
  { id: 'sales-order-analysis', title: 'Sales Order Analysis', desc: 'Ordered, delivered and billed per order, with open order age.', group: 'Sales & purchasing', need: 'sales' },
  { id: 'purchase-order-analysis', title: 'Purchase Order Analysis', desc: 'Ordered, received and billed per order, with open order age.', group: 'Sales & purchasing', need: 'purchase' },
  { id: 'gross-profit', title: 'Gross Profit by Item', desc: 'Sales value, cost and margin per product.', group: 'Sales & purchasing', need: 'sales' },
  { id: 'stock-valuation', title: 'Stock Valuation', desc: 'Quantity and value by item and warehouse.', group: 'Inventory', to: '/inventory/stock', need: 'inventory' },
];

export function ReportsIndex() {
  const { allowed, can } = useApp(); const list = REPORTS.filter((r) => can(r.need) && (r.id !== 'consolidated' || allowed.length > 1));
  const groups = [...new Set(list.map((r) => r.group))];
  return (
    <div>
      <PageHeader title="Financial reports" crumbs={[['Financial Reports']]} sub={`${list.length} reports. Each follows the company selector and financial year in the top bar, and exports to Excel (CSV) or PDF.`} />
      {groups.map((g) => <div key={g} className="mb-16"><div className="small muted mb-16" style={{ fontWeight: 600, marginBottom: 8, textTransform: 'uppercase', letterSpacing: '.06em' }}>{g}</div>
        <div className="grid g3">{list.filter((r) => r.group === g).map((r) => <Link key={r.id} to={r.to ?? `/reports/${r.id}`} className="card" style={{ padding: 16, textDecoration: 'none', color: 'inherit' }}><div className="row"><FileBarChart2 size={17} style={{ color: 'var(--primary)' }} /><b className="grow">{r.title}</b><ArrowRight size={14} className="faint" /></div><p className="small muted" style={{ margin: '8px 0 0' }}>{r.desc}</p></Link>)}</div></div>)}
    </div>
  );
}

type Row = { label: React.ReactNode; a?: number; b?: number; kind?: 'section' | 'total' | 'sub' | 'indent'; code?: string };
function Statement({ rows, cols, onCsv }: { rows: Row[]; cols: string[]; onCsv?: string }) {
  const nav = useNavigate();
  return (
    <div className="table-wrap"><table className="t">
      <thead><tr><th>Line</th>{cols.map((c) => <th key={c} className="r">{c}</th>)}{cols.length === 2 && <th className="r">Change</th>}</tr></thead>
      <tbody>{rows.map((r, i) => (
        <tr key={i} className={`${r.kind ?? ''} ${r.code ? 'click' : ''}`} onClick={() => r.code && nav(`/finance/ledger?account=${r.code}`)}>
          <td>{r.label}</td>{r.kind === 'section' ? cols.map((c) => <td key={c} />) : <>{r.a !== undefined && <td className="r num">{fmtNum(r.a)}</td>}{cols.length === 2 && r.b !== undefined && <td className="r num muted">{fmtNum(r.b)}</td>}</>}
          {cols.length === 2 && (r.kind === 'section' ? <td /> : <td className="r num small">{r.b ? <span className={(r.a! - r.b) >= 0 ? 'pos' : 'neg'}>{fmtPct(((r.a! - r.b) / Math.abs(r.b)) * 100)}</span> : ''}</td>)}
        </tr>))}</tbody></table></div>
  );
}
const csvOf = (rows: Row[], cols: string[]) => toCSV([['Line', ...cols], ...rows.filter((r) => r.kind !== 'section').map((r) => [typeof r.label === 'string' ? r.label : r.code ? `${r.code} ${ACCOUNT[r.code]?.name}` : '', ...(r.a !== undefined ? [r.a.toFixed(2)] : []), ...(cols.length === 2 && r.b !== undefined ? [r.b.toFixed(2)] : [])])]);

function plRows(pl: R.PL, pp?: R.PL): Row[] {
  const op = Object.keys(pl.opex);
  return [
    { label: 'Income', kind: 'section' },
    { label: '4100 · Sales', a: pl.revenue + pl.elim, b: pp && pp.revenue + pp.elim, kind: 'indent', code: '4100' },
    ...(pl.elim ? [{ label: 'Less: inter-company sales eliminated', a: -pl.elim, b: pp && -pp.elim, kind: 'indent' as const }] : []),
    { label: '4200 · Sales returns', a: -pl.returns, b: pp && -pp.returns, kind: 'indent', code: '4200' },
    ...(pl.rebates || pp?.rebates ? [{ label: '4250 · Sales rebates & allowances', a: -pl.rebates, b: pp && -pp.rebates, kind: 'indent' as const, code: '4250' }] : []),
    { label: '4300 · Other income', a: pl.otherIncome, b: pp?.otherIncome, kind: 'indent', code: '4300' },
    { label: 'Net revenue', a: pl.netRevenue, b: pp?.netRevenue, kind: 'sub' },
    { label: 'Cost of sales', kind: 'section' },
    { label: '5100 · Cost of goods sold', a: pl.cogs + pl.elim, b: pp && pp.cogs + pp.elim, kind: 'indent', code: '5100' },
    ...(pl.elim ? [{ label: 'Less: inter-company cost eliminated', a: -pl.elim, b: pp && -pp.elim, kind: 'indent' as const }] : []),
    { label: '5200 · Stock adjustment', a: pl.stockAdj, b: pp?.stockAdj, kind: 'indent', code: '5200' },
    { label: '5300 · Damaged & expired write-off', a: pl.writeOff, b: pp?.writeOff, kind: 'indent', code: '5300' },
    { label: 'Total cost of sales', a: pl.costOfSales, b: pp?.costOfSales, kind: 'sub' },
    { label: <b>Gross profit <span className="small muted">({fmtPct(pl.grossMargin)})</span></b>, a: pl.gross, b: pp?.gross, kind: 'total' },
    { label: 'Operating expenses', kind: 'section' },
    ...op.map((k) => ({ label: `${k} · ${ACCOUNT[k].name}`, a: pl.opex[k], b: pp?.opex[k], kind: 'indent' as const, code: k })),
    { label: 'Total operating expenses', a: pl.opexTotal, b: pp?.opexTotal, kind: 'sub' },
    { label: <b>Profit before tax</b>, a: pl.pbt, b: pp?.pbt, kind: 'total' },
    { label: '7100 · Corporate tax / Zakat', a: pl.tax, b: pp?.tax, kind: 'indent', code: '7100' },
    { label: <b>Net profit after tax <span className="small muted">({fmtPct(pl.margin)})</span></b>, a: pl.net, b: pp?.net, kind: 'total' },
  ];
}

export function ReportPage() {
  const { id } = useParams(); const s = useERP(); const { scope, allowed, range, can, role } = useApp(); const nav = useNavigate();
  const meta = REPORTS.find((r) => r.id === id);
  const [from, setFrom] = useState(range.from); const [to, setTo] = useState(range.to);
  React.useEffect(() => { setFrom(range.from); setTo(range.to); }, [range.from, range.to]);
  const cur = R.scopeCur(scope); const P = useRP();
  if (!meta) return <Card><Empty title="Report not found" /></Card>;
  if (!can(meta.need)) return <Card><Empty icon={<ShieldAlert size={20} />} title="You do not have access to this report" body={`Your role (${role?.name}) does not include ${meta.need === 'finance' ? 'Finance & Accounting' : meta.need} access, which this report needs.`} /></Card>;
  if (id === 'consolidated' && allowed.length < 2) return <Card><Empty title="Consolidation needs access to more than one company" body="Your account covers one company only. Use the profit & loss and balance sheet reports for it." /></Card>;
  const prevFrom = `${Number(from.slice(0, 4)) - 1}${from.slice(4)}`, prevTo = `${Number(to.slice(0, 4)) - 1}${to.slice(4)}`;
  let body: React.ReactNode = null; let csv = ''; let check: React.ReactNode = null;
  const groupLabel = allowed.length === COMPANY_IDS.length ? 'All companies' : allowed.map((c) => COMPANIES[c].short).join(' and ');
  const scopeLabel = scope === 'ALL' ? `${groupLabel} (consolidated in AED)` : COMPANIES[scope].name;
  const rates = allowed.filter((c) => COMPANIES[c].currency !== 'AED').map((c) => `${COMPANIES[c].currency} ${FX_TO_AED[COMPANIES[c].currency]}`).join(', ');

  if (id === 'profit-loss' || id === 'consolidated' || id === 'balance-sheet' || id === 'trial-balance' || id === 'cash-flow') {
    const sc: R.Scope = id === 'consolidated' ? 'ALL' : scope; const c2 = R.scopeCur(sc);
    if (id === 'profit-loss' || id === 'consolidated') {
      const pl = R.profitLoss(s, sc, from, to, allowed), pp = R.profitLoss(s, sc, prevFrom, prevTo, allowed); const cols = [`${fmtDate(from)} – ${fmtDate(to)}`, `${fmtDate(prevFrom)} – ${fmtDate(prevTo)}`];
      const rows = plRows(pl, pp); csv = csvOf(rows, cols);
      const H = R.businessHealth(pl);
      check = <div className={`callout ${H.tone} mb-16`}>{H.tone === 'success' ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}<div><b>{H.status}.</b> Net profit {fmtNum(pl.net)} {c2} on revenue {fmtNum(pl.netRevenue)} {c2}.{pl.elim ? ` Inter-company sales of AED ${fmtNum(pl.elim, 0)} eliminated.` : ''}</div></div>;
      body = <>{id === 'consolidated' && <ConsolidationTable from={from} to={to} />}<Card title={id === 'consolidated' ? 'Consolidated profit & loss (AED)' : undefined} flush><Statement rows={rows} cols={cols} /></Card>{id === 'consolidated' && <BS sc="ALL" to={to} from={from} setCsv={() => {}} />}</>;
    }
    if (id === 'balance-sheet') { const r = R.balanceSheet(s, sc, to, `${to.slice(0, 4)}-01-01`, allowed); csv = bsCsv(r); check = <BalanceCheck diff={r.diff} />; body = <BS sc={sc} to={to} from={from} setCsv={() => {}} />; }
    if (id === 'trial-balance') {
      const tb = R.trialBalance(s, sc, from, to, allowed); const ok = Math.abs(tb.tot.closeDr - tb.tot.closeCr) < 0.05 && Math.abs(tb.tot.dr - tb.tot.cr) < 0.05;
      check = <BalanceCheck diff={ok ? 0 : tb.tot.closeDr - tb.tot.closeCr} label="Trial balance totals agree" />;
      csv = toCSV([['Code', 'Account', 'Opening Dr', 'Opening Cr', 'Debit', 'Credit', 'Closing Dr', 'Closing Cr'], ...tb.rows.map((r) => [r.code, r.name, r.openDr, r.openCr, r.dr, r.cr, r.closeDr, r.closeCr].map((x) => (typeof x === 'number' ? x.toFixed(2) : x)))]);
      body = <Card flush><div className="table-wrap"><table className="t"><thead><tr><th>Account</th><th className="r">Opening Dr</th><th className="r">Opening Cr</th><th className="r">Debit</th><th className="r">Credit</th><th className="r">Closing Dr</th><th className="r">Closing Cr</th></tr></thead>
        <tbody>{tb.rows.map((r) => <tr key={r.code} className="click" onClick={() => nav(`/finance/ledger?account=${r.code}`)}><td><span className="mono">{r.code}</span> · {r.name}</td>{[r.openDr, r.openCr, r.dr, r.cr, r.closeDr, r.closeCr].map((v, i) => <td key={i} className="r num">{v ? fmtNum(v) : ''}</td>)}</tr>)}
          <tr className="total"><td>Total</td>{[tb.tot.openDr, tb.tot.openCr, tb.tot.dr, tb.tot.cr, tb.tot.closeDr, tb.tot.closeCr].map((v, i) => <td key={i} className="r num">{fmtNum(v)}</td>)}</tr></tbody></table></div></Card>;
    }
    if (id === 'cash-flow') {
      const cf = R.cashFlow(s, sc, from, to, allowed); check = <BalanceCheck diff={cf.check} label={`Net cash flow ties to the change in cash and bank (${fmtNum(cf.opening)} → ${fmtNum(cf.closing)})`} />;
      const rows: Row[] = [{ label: 'Operating activities', kind: 'section' }, { label: 'Net profit', a: cf.profit, kind: 'indent' }, ...cf.operating.map((x) => ({ label: x.label, a: x.amount, kind: 'indent' as const })), { label: 'Net cash from operating activities', a: cf.opTotal, kind: 'sub' },
        { label: 'Investing activities', kind: 'section' }, ...cf.investing.map((x) => ({ label: x.label, a: x.amount, kind: 'indent' as const })), { label: 'Net cash from investing activities', a: cf.invTotal, kind: 'sub' },
        { label: 'Financing activities', kind: 'section' }, ...cf.financing.map((x) => ({ label: x.label, a: x.amount, kind: 'indent' as const })), { label: 'Net cash from financing activities', a: cf.finTotal, kind: 'sub' },
        { label: 'Net change in cash', a: cf.net, kind: 'total' }, { label: 'Cash and bank at start', a: cf.opening }, { label: 'Cash and bank at end', a: cf.closing, kind: 'total' }];
      csv = csvOf(rows, [c2]); body = <Card flush><Statement rows={rows} cols={[`${fmtDate(from)} – ${fmtDate(to)} (${c2})`]} /></Card>;
    }
  }
  if (id === 'monthly-pl') {
    const m = R.monthly(s, scope, from, to, allowed); const t = m.reduce((a, x) => ({ revenue: a.revenue + x.revenue, cogs: a.cogs + x.cogs, gross: a.gross + x.gross, opex: a.opex + x.opex, net: a.net + x.net }), { revenue: 0, cogs: 0, gross: 0, opex: 0, net: 0 });
    const lines: [string, keyof typeof t][] = [['Revenue', 'revenue'], ['Cost of sales', 'cogs'], ['Gross profit', 'gross'], ['Operating expenses', 'opex'], ['Net profit', 'net']];
    csv = toCSV([['Line', ...m.map((x) => x.month), 'Total'], ...lines.map(([l, k]) => [l, ...m.map((x: any) => x[k].toFixed(2)), t[k].toFixed(2)])]);
    body = <Card flush><div className="table-wrap"><table className="t"><thead><tr><th>{cur}</th>{m.map((x) => <th key={x.month} className="r">{x.month.length > 7 ? fmtDate(x.month).slice(0, 6) : fmtMonth(x.month)}</th>)}<th className="r">Total</th></tr></thead>
      <tbody>{lines.map(([l, k]) => <tr key={k} className={k === 'gross' || k === 'net' ? 'sub' : ''}><td>{l}</td>{m.map((x: any) => <td key={x.month} className={`r num ${k === 'net' ? (x[k] >= 0 ? 'pos' : 'neg') : ''}`}>{fmtNum(x[k], 0)}</td>)}<td className="r num"><b>{fmtNum(t[k], 0)}</b></td></tr>)}
        <tr><td className="muted">Net margin</td>{m.map((x) => <td key={x.month} className="r num muted">{x.revenue ? fmtPct((x.net / x.revenue) * 100) : '—'}</td>)}<td className="r num">{t.revenue ? fmtPct((t.net / t.revenue) * 100) : ''}</td></tr></tbody></table></div></Card>;
  }
  if (id === 'vat-summary') {
    const cos = (scope === 'ALL' ? allowed : [scope]).filter((c) => c !== 'QA') as CompanyId[];
    const qs = [1, 2, 3, 4].map((q) => ({ q, f: `${from.slice(0, 4)}-${String(q * 3 - 2).padStart(2, '0')}-01`, t: addDays(`${from.slice(0, 4)}-${String(q * 3 + 1 > 12 ? 12 : q * 3 + 1).padStart(2, '0')}-01`, q === 4 ? 30 : -1) })).filter((x) => x.f <= to);
    const rows = cos.flatMap((c) => qs.map((x) => ({ c, q: `Q${x.q} ${from.slice(0, 4)}`, ...vatReturn(s, c, x.f, x.t < to ? x.t : to) })));
    csv = toCSV([['Company', 'Quarter', 'Standard sales', 'Output VAT', 'Credit note VAT', 'Reverse-charge VAT', 'Purchases', 'Input VAT (incl. imports)', 'Net VAT'], ...rows.map((r) => [r.c, r.q, r.sales.toFixed(2), r.outVat.toFixed(2), r.retVat.toFixed(2), r.rcVat.toFixed(2), r.purch.toFixed(2), r.inputTotal.toFixed(2), r.net.toFixed(2)])]);
    body = <Card flush><table className="t"><thead><tr><th>Co.</th><th>Quarter</th><th className="r">Standard sales</th><th className="r">Output VAT</th><th className="r">Credit note VAT</th><th className="r">Reverse-charge VAT</th><th className="r">Purchases</th><th className="r">Input VAT (incl. imports)</th><th className="r">Net VAT payable</th></tr></thead>
      <tbody>{rows.map((r) => <tr key={r.c + r.q}><td><CoTag c={r.c} /></td><td>{r.q}</td><td className="r num">{fmtNum(r.sales)}</td><td className="r num">{fmtNum(r.outVat)}</td><td className="r num">{fmtNum(-r.retVat)}</td><td className="r num">{fmtNum(r.rcVat)}</td><td className="r num">{fmtNum(r.purch)}</td><td className="r num">{fmtNum(-r.inputTotal)}</td><td className="r num"><b>{fmtNum(r.net)}</b></td></tr>)}</tbody></table>
      {!rows.length && <Empty title="Qatar has no VAT" body="Select UAE, KSA or all companies." />}</Card>;
  }
  if (id === 'sales-register' || id === 'purchase-register') {
    const sale = id === 'sales-register'; const docs = R.docsIn(s, scope, sale ? 'Sales Invoice' : 'Purchase Invoice', allowed).filter((d) => d.d >= from && d.d <= to).slice().reverse();
    const tot = docs.reduce((a, d) => { const k = sale ? 1 : d.ex; const sg = d.isReturn ? -1 : 1; return { net: a.net + R.toScope(sg * d.net * k, d.c, scope), tax: a.tax + R.toScope(sg * d.tax * k, d.c, scope), grand: a.grand + R.toScope(sg * d.grand * k, d.c, scope) }; }, { net: 0, tax: 0, grand: 0 });
    check = <div className="callout neutral mb-16">{docs.length.toLocaleString()} documents · net {fmtNum(tot.net)} · VAT {fmtNum(tot.tax)} · total {fmtNum(tot.grand)} {cur}{!sale ? ' (foreign bills at booked rate)' : ''}</div>;
    body = <Card flush><DataTable rows={docs} exportName={id} printable searchKeys={(d) => `${d.no} ${d.party} ${CUSTOMER[d.party!]?.name ?? SUPPLIER[d.party!]?.name}`} onRow={(d) => nav(`/doc/${d.no}`)} pageSize={25}
      cols={[{ key: 'no', label: 'Number', render: (d) => <span className="mono">{d.no}</span> }, { key: 'c', label: 'Co.', render: (d) => <CoTag c={d.c} /> }, { key: 'd', label: 'Date', render: (d) => fmtDate(d.d) }, { key: 'party', label: sale ? 'Customer' : 'Supplier', value: (d) => (sale ? CUSTOMER[d.party!]?.name : SUPPLIER[d.party!]?.name) ?? '' }, { key: 'type', label: 'Type', value: (d) => (d.isReturn ? 'Credit note' : d.debitAgainst ? 'Debit note' : 'Invoice') }, { key: 'cur', label: 'Cur.' }, { key: 'net', label: 'Net', align: 'r', render: (d) => fmtNum(d.isReturn ? -d.net : d.net) }, { key: 'tax', label: 'VAT', align: 'r', render: (d) => fmtNum(d.isReturn ? -d.tax : d.tax) }, { key: 'grand', label: 'Total', align: 'r', render: (d) => fmtNum(d.isReturn ? -d.grand : d.grand) }, { key: 'status', label: 'Status', render: (d) => <Badge>{d.status}</Badge> }]} /></Card>;
  }
  if (id === 'item-sales-register' || id === 'item-purchase-register') {
    const sale = id === 'item-sales-register'; const rows = X.itemRegister(s, scope, sale ? 'Sales Invoice' : 'Purchase Invoice', from, to, allowed);
    const tot = rows.reduce((a, r) => a + r.base, 0); const items = new Set(rows.map((r) => r.item)).size;
    check = <div className="callout neutral mb-16">{rows.length.toLocaleString()} lines · {items} items · net value {fmtNum(tot)} {cur}{sale ? '' : ' (foreign bills at booked rate)'} · returns shown as negative</div>;
    body = <Card flush><DataTable rows={rows} exportName={id} printable pageSize={25} placeholder="Search invoice, party, item…" searchKeys={(r) => `${r.no} ${r.item} ${ITEM[r.item]?.name} ${CUSTOMER[r.party]?.name ?? SUPPLIER[r.party]?.name}`} onRow={(r) => nav(`/doc/${r.no}`)}
      cols={[{ key: 'no', label: 'Invoice', render: (r) => <span className="mono">{r.no}</span> }, { key: 'c', label: 'Co.', render: (r) => <CoTag c={r.c} /> }, { key: 'd', label: 'Date', render: (r) => fmtDate(r.d) },
        { key: 'party', label: sale ? 'Customer' : 'Supplier', value: (r) => (sale ? CUSTOMER[r.party]?.name : SUPPLIER[r.party]?.name) ?? r.party },
        { key: 'item', label: 'Item', render: (r) => <><span className="mono">{r.item}</span> · {ITEM[r.item]?.name}</>, value: (r) => `${r.item} ${ITEM[r.item]?.name}` }, { key: 'cat', label: 'Category', value: (r) => ITEM[r.item]?.category ?? '' },
        { key: 'qty', label: 'Qty', align: 'r', render: (r) => `${fmtNum(r.qty, 0)} ${r.uom}`, value: (r) => r.qty }, { key: 'rate', label: 'Rate', align: 'r', render: (r) => `${fmtNum(r.rate)} ${r.cur}`, value: (r) => r.rate },
        { key: 'amount', label: 'Amount', align: 'r', render: (r) => fmtNum(r.amount), value: (r) => r.amount }, { key: 'base', label: `Value (${cur})`, align: 'r', render: (r) => <b>{fmtNum(r.base)}</b>, value: (r) => r.base }]} /></Card>;
  }
  if (id === 'sales-order-analysis' || id === 'purchase-order-analysis') {
    const sale = id === 'sales-order-analysis'; const rows = X.orderAnalysis(s, scope, sale ? 'Sales Order' : 'Purchase Order', from, to, allowed);
    const open = rows.filter((r) => r.open); const openVal = open.reduce((a, r) => a + (r.value ? (r.pending * r.valueBase) / r.value : 0), 0);
    const late = open.filter((r) => r.age > 30).length;
    check = <div className={`callout ${late ? 'warning' : 'neutral'} mb-16`}>{rows.length.toLocaleString()} orders · {open.length} open · {fmtNum(openVal)} {cur} not yet billed{late ? ` · ${late} open for more than 30 days` : ''}</div>;
    body = <Card flush><DataTable rows={rows} exportName={id} printable pageSize={25} placeholder="Search order, party, status…" searchKeys={(r) => `${r.no} ${r.status} ${CUSTOMER[r.party]?.name ?? SUPPLIER[r.party]?.name}`} onRow={(r) => nav(`/doc/${r.no}`)} rowClass={(r) => (r.open && r.age > 30 ? 'warn' : '')}
      cols={[{ key: 'no', label: 'Order', render: (r) => <span className="mono">{r.no}</span> }, { key: 'c', label: 'Co.', render: (r) => <CoTag c={r.c} /> }, { key: 'd', label: 'Date', render: (r) => fmtDate(r.d) },
        { key: 'party', label: sale ? 'Customer' : 'Supplier', value: (r) => (sale ? CUSTOMER[r.party]?.name : SUPPLIER[r.party]?.name) ?? r.party }, { key: 'status', label: 'Status', render: (r) => <Badge>{r.status}</Badge>, value: (r) => r.status },
        { key: 'value', label: 'Order value', align: 'r', render: (r) => `${fmtNum(r.value)} ${r.cur}`, value: (r) => r.value }, { key: 'donePct', label: sale ? 'Delivered' : 'Received', align: 'r', render: (r) => fmtPct(r.donePct, 0), value: (r) => r.donePct },
        { key: 'billedPct', label: 'Billed', align: 'r', render: (r) => fmtPct(r.billedPct, 0), value: (r) => r.billedPct }, { key: 'pending', label: 'To bill', align: 'r', render: (r) => (r.pending ? fmtNum(r.pending) : '—'), value: (r) => r.pending },
        { key: 'age', label: 'Days open', align: 'r', render: (r) => (r.open ? <span className={r.age > 30 ? 'neg' : ''}>{r.age}</span> : <span className="muted">Done</span>), value: (r) => (r.open ? r.age : -1) }]} /></Card>;
  }
  if (id === 'gross-profit') {
    const rows = R.topProducts(s, scope, from, to, allowed); const t = rows.reduce((a, x) => ({ r: a.r + x.revenue, c: a.c + x.cost }), { r: 0, c: 0 });
    check = <div className="callout neutral mb-16">Net sales {fmtNum(t.r)} · cost {fmtNum(t.c)} · gross profit {fmtNum(t.r - t.c)} {cur} ({fmtPct(t.r ? ((t.r - t.c) / t.r) * 100 : 0)}). Excludes landed-cost and stock adjustments posted outside invoices.</div>;
    body = <Card flush><DataTable rows={rows} exportName="gross-profit" printable searchKeys={(x) => `${x.item} ${ITEM[x.item].name}`} initialSort={{ key: 'gp', dir: 'desc' }}
      cols={[{ key: 'item', label: 'Item', render: (x) => <><span className="mono">{x.item}</span> · {ITEM[x.item].name}</> }, { key: 'cat', label: 'Category', value: (x) => ITEM[x.item].category }, { key: 'qty', label: 'Qty', align: 'r', render: (x) => fmtNum(x.qty, 0) }, { key: 'revenue', label: 'Net sales', align: 'r', render: (x) => fmtNum(x.revenue) }, { key: 'cost', label: 'Cost', align: 'r', render: (x) => fmtNum(x.cost) }, { key: 'gp', label: 'Gross profit', align: 'r', render: (x) => fmtNum(x.revenue - x.cost), value: (x) => x.revenue - x.cost }, { key: 'gm', label: 'Margin', align: 'r', render: (x) => fmtPct(x.revenue ? ((x.revenue - x.cost) / x.revenue) * 100 : 0), value: (x) => (x.revenue ? (x.revenue - x.cost) / x.revenue : 0) }]} /></Card>;
  }
  // ---------------- charts ----------------
  const mx = (v: string) => (v.length > 7 ? fmtDate(v).slice(0, 6) : fmtMonth(v));
  const cname = (id: string) => CUSTOMER[id]?.name ?? SUPPLIER[id]?.name ?? id;
  let charts: React.ReactNode = null;
  const two = (a: React.ReactNode, b: React.ReactNode, even?: boolean) => <div className={`rc-grid${even ? ' even' : ''}`}>{a}{b}</div>;
  if (id === 'profit-loss' || id === 'monthly-pl' || id === 'consolidated') {
    const sc: R.Scope = id === 'consolidated' ? 'ALL' : scope; const c2 = R.scopeCur(sc); const m = R.monthly(s, sc, from, to, allowed); const pl = R.profitLoss(s, sc, from, to, allowed);
    const trend = <Card title="Revenue, gross profit and net profit" sub={`${c2} by ${m[0]?.month.length > 7 ? 'day' : 'month'} · hover for values`}><ComboChart data={m} x="month" cur={c2} fmtX={mx} zero series={[{ key: 'revenue', name: 'Revenue', type: 'area', color: P.s[0] }, { key: 'gross', name: 'Gross profit', type: 'area', color: P.s[1] }, { key: 'net', name: 'Net profit', type: 'line', color: P.s[2] }]} /><div className="legend mt-16"><span><i style={{ background: P.s[0] }} />Revenue</span><span><i style={{ background: P.s[1] }} />Gross profit</span><span><i style={{ background: P.s[2] }} />Net profit</span></div></Card>;
    const side = id === 'consolidated'
      ? <Card title="Revenue by company" sub="AED, after eliminating inter-company sales at group level"><Donut cur="AED" label="name" value="value" colors={P.s} data={allowed.map((c) => ({ name: COMPANIES[c].short, value: Math.max(0, R.profitLoss(s, c, from, to).netRevenue * FX_TO_AED[COMPANIES[c].currency]) }))} /></Card>
      : <Card title="Where the operating expenses go" sub={`${c2} · top 5 accounts`}><Donut cur={c2} label="name" value="value" colors={P.s} data={topN(Object.entries(pl.opex), ([k]) => ACCOUNT[k].name, ([, v]) => v)} onClick={(d: any) => { const k = Object.keys(pl.opex).find((x) => ACCOUNT[x].name === d.name); if (k) nav(`/finance/ledger?account=${k}`); }} /></Card>;
    charts = two(trend, side);
  }
  if (id === 'balance-sheet') {
    const r = R.balanceSheet(s, scope, to, `${to.slice(0, 4)}-01-01`, allowed);
    const le = [...r.liabilities.map((x) => ({ name: x.name, value: x.amount })), ...r.equity.map((x) => ({ name: x.name, value: x.amount })), { name: 'Current year profit', value: r.profit }];
    charts = two(<Card title="What the business owns" sub={`Assets, ${cur}`}><Donut cur={cur} label="name" value="value" colors={P.s} data={topN(r.assets, (x) => x.name, (x) => x.amount)} /></Card>,
      <Card title="How it is financed" sub={`Liabilities and equity, ${cur}`}><Donut cur={cur} label="name" value="value" colors={P.s} data={topN(le, (x) => x.name, (x) => x.value)} /></Card>, true);
  }
  if (id === 'trial-balance') {
    const tb = R.trialBalance(s, scope, from, to, allowed);
    charts = <div className="mb-16"><Card title="Most active accounts" sub={`Debits plus credits in the period, ${cur} · click a bar for the ledger`}><HBar cur={cur} label="name" value="v" color={P.s[0]} height={300} onClick={(d: any) => nav(`/finance/ledger?account=${d.code}`)} data={tb.rows.map((x) => ({ code: x.code, name: `${x.code} · ${x.name}`, v: x.dr + x.cr })).sort((a, b) => b.v - a.v).slice(0, 10)} /></Card></div>;
  }
  if (id === 'cash-flow') {
    const m = R.monthly(s, scope, from, to, allowed); const cf = R.cashFlow(s, scope, from, to, allowed);
    charts = two(<Card title="Cash in and cash out" sub={`${cur} by month · hover for values`}><ComboChart data={m} x="month" cur={cur} fmtX={mx} series={[{ key: 'cashIn', name: 'Cash in', color: P.s[1] }, { key: 'cashOut', name: 'Cash out', color: P.s[0] }]} /><div className="legend mt-16"><span><i style={{ background: P.s[1] }} />Cash in</span><span><i style={{ background: P.s[0] }} />Cash out</span></div></Card>,
      <Card title="Net cash by activity" sub={cur}><HBar cur={cur} label="name" value="v" color={P.s[2]} height={200} data={[{ name: 'Operating', v: cf.opTotal }, { name: 'Investing', v: cf.invTotal }, { name: 'Financing', v: cf.finTotal }, { name: 'Net change', v: cf.net }]} /></Card>);
  }
  if (id === 'vat-summary') {
    const cos = (scope === 'ALL' ? allowed : [scope]).filter((c) => c !== 'QA') as CompanyId[];
    const qs = [1, 2, 3, 4].map((q) => ({ q, f: `${from.slice(0, 4)}-${String(q * 3 - 2).padStart(2, '0')}-01`, t: addDays(`${from.slice(0, 4)}-${String(q * 3 + 1 > 12 ? 12 : q * 3 + 1).padStart(2, '0')}-01`, q === 4 ? 30 : -1) })).filter((x) => x.f <= to);
    const data = cos.flatMap((c) => qs.map((x) => { const v = vatReturn(s, c, x.f, x.t < to ? x.t : to); return { k: `${c} Q${x.q}`, out: v.outVat + v.rcVat - v.retVat, inp: v.inputTotal, net: v.net }; }));
    if (data.length) charts = <div className="mb-16"><Card title="Output VAT, input VAT and net payable" sub="Local currency per company and quarter · hover for values"><ComboChart data={data} x="k" cur="" series={[{ key: 'out', name: 'Output VAT', color: P.s[0] }, { key: 'inp', name: 'Input VAT', color: P.s[1] }, { key: 'net', name: 'Net payable', type: 'line', color: P.s[2] }]} /><div className="legend mt-16"><span><i style={{ background: P.s[0] }} />Output VAT</span><span><i style={{ background: P.s[1] }} />Input VAT</span><span><i style={{ background: P.s[2] }} />Net payable</span></div></Card></div>;
  }
  if (id === 'sales-register' || id === 'purchase-register') {
    const sale = id === 'sales-register'; const docs = R.docsIn(s, scope, sale ? 'Sales Invoice' : 'Purchase Invoice', allowed).filter((d) => d.d >= from && d.d <= to && d.status !== 'Cancelled');
    const val = (d: typeof docs[number]) => R.toScope((d.isReturn ? -1 : 1) * Math.abs(d.net) * (sale ? 1 : d.ex), d.c, scope);
    const m = byMonth(docs, (d) => d.d, { v: val }, from, to);
    charts = two(<Card title={sale ? 'Sales by month' : 'Purchases by month'} sub={`Net of VAT, ${cur} · hover for values`}><ComboChart data={m} x="month" cur={cur} fmtX={mx} series={[{ key: 'v', name: sale ? 'Net sales' : 'Net purchases', type: 'area', color: sale ? P.s[0] : P.s[1] }]} /></Card>,
      <Card title={sale ? 'Top customers' : 'Top suppliers'} sub={`${cur} · click a bar to open`}><HBar cur={cur} label="name" value="value" color={sale ? P.s[0] : P.s[1]} height={260} onClick={(d: any) => d.key && nav(sale ? `/sales/customers/${d.key}` : `/purchase/suppliers/${d.key}`)} data={topN(docs, (d) => d.party!, val, 8).filter((x) => x.name !== 'Other').map((x) => ({ key: x.name, name: cname(x.name), value: x.value }))} /></Card>);
  }
  if (id === 'item-sales-register' || id === 'item-purchase-register' || id === 'gross-profit') {
    const gp = id === 'gross-profit'; const sale = id !== 'item-purchase-register';
    const rows: { item: string; v: number; g?: number }[] = gp ? R.topProducts(s, scope, from, to, allowed).map((x) => ({ item: x.item, v: x.revenue, g: x.revenue - x.cost })) : X.itemRegister(s, scope, sale ? 'Sales Invoice' : 'Purchase Invoice', from, to, allowed).map((x) => ({ item: x.item, v: x.base }));
    const top = topN(rows, (r) => r.item, (r) => (gp ? r.g ?? 0 : r.v), 10).filter((x) => x.name !== 'Other');
    charts = two(<Card title={gp ? 'Top 10 items by gross profit' : `Top 10 items by ${sale ? 'sales' : 'purchases'}`} sub={`${cur} · click a bar for the item`}><HBar cur={cur} label="name" value="value" color={gp ? P.s[1] : sale ? P.s[0] : P.s[1]} height={300} onClick={(d: any) => nav(`/inventory/items/${d.code}`)} data={top.map((x) => ({ code: x.name, name: ITEM[x.name]?.name ?? x.name, value: x.value }))} /></Card>,
      <Card title={`${sale ? 'Sales' : 'Purchases'} by category`} sub={cur}><Donut cur={cur} label="name" value="value" colors={P.s} data={topN(rows, (r) => ITEM[r.item]?.category ?? 'Other', (r) => r.v, 5)} /></Card>);
  }
  if (id === 'sales-order-analysis' || id === 'purchase-order-analysis') {
    const sale = id === 'sales-order-analysis'; const rows = X.orderAnalysis(s, scope, sale ? 'Sales Order' : 'Purchase Order', from, to, allowed);
    charts = <>
      <div className="mb-16"><Card title={`Open ${sale ? 'sales' : 'purchase'} orders timeline`} sub={`Bars run from order date to expected ${sale ? 'delivery' : 'receipt'} date and fill as goods ${sale ? 'go out' : 'arrive'}. Hover for details, click to open.`}><OrderGantt rows={rows} today={s.today} sale={sale} partyName={cname} /></Card></div>
      {two(<Card title="Orders by month" sub={`Order value, ${cur}`}><ComboChart data={byMonth(rows, (r) => r.d, { v: (r) => r.valueBase, open: (r) => (r.open ? (r.value ? (r.pending * r.valueBase) / r.value : 0) : 0) }, from, to)} x="month" cur={cur} fmtX={mx} series={[{ key: 'v', name: 'Ordered', type: 'area', color: P.s[sale ? 0 : 1] }, { key: 'open', name: 'Not yet billed', color: P.s[2] }]} /><div className="legend mt-16"><span><i style={{ background: P.s[sale ? 0 : 1] }} />Ordered</span><span><i style={{ background: P.s[2] }} />Not yet billed</span></div></Card>,
        <Card title="Orders by status" sub="Number of orders"><Donut cur="" label="name" value="value" colors={P.s} data={topN(rows, (r) => r.status, () => 1, 5)} /></Card>)}
    </>;
  }
  const pointInTime = id === 'balance-sheet';
  return (
    <div>
      <PageHeader title={meta.title} crumbs={[['Financial Reports', '/reports'], [meta.title]]} sub={<>{id === 'consolidated' ? `${groupLabel}, consolidated in AED` : scopeLabel} · {pointInTime ? `as at ${fmtDate(to)}` : `${fmtDate(from)} – ${fmtDate(to)}`}{scope === 'ALL' || id === 'consolidated' ? ` · demo rates ${rates}` : ''}</>}
        actions={<>
          {!pointInTime && <input type="date" className="input sm" style={{ width: 140 }} value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} aria-label="From date" />}
          <input type="date" className="input sm" style={{ width: 140 }} value={to} min={pointInTime ? undefined : from} max={s.today} onChange={(e) => e.target.value && setTo(e.target.value)} aria-label={pointInTime ? 'As at date' : 'To date'} />
          {csv && <button className="btn sm" onClick={() => download(`${id}-${scope}-${to}.csv`, csv)}><Download size={14} />Excel / CSV</button>}
          <button className="btn sm" onClick={() => window.print()}><Printer size={14} />Print / PDF</button>
        </>} />
      <div className="print-only" style={{ marginBottom: 12 }}><b>{meta.title}</b> · {scopeLabel} · {fmtDate(from)} – {fmtDate(to)}</div>
      {check}{charts}{body}
    </div>
  );
}
function BalanceCheck({ diff, label = 'Assets equal liabilities plus equity' }: { diff: number; label?: string }) {
  return Math.abs(diff) < 0.05 ? <div className="callout success mb-16"><CheckCircle2 size={16} />{label}.</div> : <div className="callout danger mb-16"><AlertTriangle size={16} />Out of balance by {fmtNum(diff)}.</div>;
}
const bsCsv = (r: ReturnType<typeof R.balanceSheet>) => toCSV([['Section', 'Code', 'Account', 'Amount'], ...r.assets.map((x) => ['Assets', x.code, x.name, x.amount.toFixed(2)]), ['Assets', '', 'Total assets', r.totalAssets.toFixed(2)], ...r.liabilities.map((x) => ['Liabilities', x.code, x.name, x.amount.toFixed(2)]), ...r.equity.map((x) => ['Equity', x.code, x.name, x.amount.toFixed(2)]), ['Equity', '', 'Current year profit', r.profit.toFixed(2)], ['', '', 'Total liabilities and equity', (r.totalLiabilities + r.totalEquity).toFixed(2)]]);
function BS({ sc, to, from }: { sc: R.Scope; to: string; from: string; setCsv: (x: string) => void }) {
  const s = useERP(); const { allowed } = useApp(); const r = R.balanceSheet(s, sc, to, from, allowed);
  const rows: Row[] = [{ label: 'Assets', kind: 'section' }, ...r.assets.filter((x) => x.amount).map((x) => ({ label: x.code.startsWith('IC') ? x.name : `${x.code} · ${x.name}`, a: x.amount, kind: 'indent' as const, code: x.code.startsWith('IC') ? undefined : x.code })), { label: 'Total assets', a: r.totalAssets, kind: 'total' },
    { label: 'Liabilities', kind: 'section' }, ...r.liabilities.filter((x) => x.amount).map((x) => ({ label: `${x.code} · ${x.name}`, a: x.amount, kind: 'indent' as const, code: x.code })), { label: 'Total liabilities', a: r.totalLiabilities, kind: 'sub' },
    { label: 'Equity', kind: 'section' }, ...r.equity.filter((x) => x.amount).map((x) => ({ label: `${x.code} · ${x.name}`, a: x.amount, kind: 'indent' as const, code: x.code })), { label: 'Current year profit (not yet closed)', a: r.profit, kind: 'indent' }, { label: 'Total equity', a: r.totalEquity, kind: 'sub' },
    { label: 'Total liabilities and equity', a: r.totalLiabilities + r.totalEquity, kind: 'total' }];
  return <Card title={sc === 'ALL' ? `Consolidated balance sheet (AED) as at ${fmtDate(to)}` : undefined} sub={sc === 'ALL' ? `Inter-company receivable ${fmtNum(r.elim.ar)} and payable ${fmtNum(r.elim.ap)} eliminated` : undefined} flush className="mt-16"><Statement rows={rows} cols={[R.scopeCur(sc)]} /></Card>;
}
function ConsolidationTable({ from, to }: { from: string; to: string }) {
  const s = useERP(); const { allowed } = useApp();
  const per = allowed.map((c) => { const pl = R.profitLoss(s, c, from, to); const k = FX_TO_AED[COMPANIES[c].currency]; return { c, rev: pl.netRevenue * k, gross: pl.gross * k, net: pl.net * k, local: pl.net, rate: k }; });
  const elim = R.interCompanySales(s, from, to, allowed); const grp = R.profitLoss(s, 'ALL', from, to, allowed);
  return (
    <Card title="Consolidation worksheet (AED)" sub="Each company translated at its demo rate, then inter-company sales and cost eliminated" flush className="mb-16"><div className="table-wrap"><table className="t">
      <thead><tr><th />{per.map((p) => <th key={p.c} className="r"><CoTag c={p.c} /> @ {p.rate}</th>)}<th className="r">Eliminations</th><th className="r">Group</th></tr></thead>
      <tbody>
        <tr><td>Net revenue</td>{per.map((p) => <td key={p.c} className="r num">{fmtNum(p.rev, 0)}</td>)}<td className="r num neg">{fmtNum(-elim, 0)}</td><td className="r num"><b>{fmtNum(grp.netRevenue, 0)}</b></td></tr>
        <tr><td>Gross profit</td>{per.map((p) => <td key={p.c} className="r num">{fmtNum(p.gross, 0)}</td>)}<td className="r num">0</td><td className="r num"><b>{fmtNum(grp.gross, 0)}</b></td></tr>
        <tr><td>Net profit</td>{per.map((p) => <td key={p.c} className="r num">{fmtNum(p.net, 0)}</td>)}<td className="r num">0</td><td className="r num"><b>{fmtNum(grp.net, 0)}</b></td></tr>
      </tbody></table></div>
      <div className="card-b small muted">UAE sells stock to KSA and Qatar at cost plus 8%. The sale and the matching cost are removed so group revenue counts only sales to outside customers. Unrealised profit in stock still held by KSA and Qatar is not adjusted in this demo.</div>
    </Card>
  );
}
