import React, { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Plus, Pencil } from 'lucide-react';
import { useApp } from '../app/context';
import { useERP } from '../engine/store';
import { creditLimit, partyBalance, Doc } from '../engine/core';
import { sellRate } from '../engine/seed';
import * as R from '../engine/reports';
import { CATEGORIES, COMPANIES, CUSTOMERS, CUSTOMER, Customer, ITEMS, ITEM, SALES_PERSONS, CompanyId } from '../data/masters';
import { fmtCompact, fmtDate, fmtMoney, fmtNum, fmtPct, fmtMonth } from '../lib/format';
import { DataTable, Col } from '../components/DataTable';
import { Badge, Card, CoTag, Empty, Field, Modal, PageHeader, Progress, Tabs } from '../components/ui';
import { ComboChart, HBar, Donut, usePalette } from '../components/Charts';
import { partyName } from './Docs';

export function Customers() {
  const s = useERP(); const { scope, allowed, custOk } = useApp(); const nav = useNavigate();
  const [group, setGroup] = useState('');
  const rows = useMemo(() => CUSTOMERS.filter((c) => allowed.includes(c.company) && custOk(c.id) && (scope === 'ALL' || c.company === scope) && (!group || c.group === group)).map((c) => {
    const bal = partyBalance(s, c.company, c.id); const lim = creditLimit(s, c.id);
    const ytd = s.docs.filter((d) => d.party === c.id && d.type === 'Sales Invoice' && d.d >= `${s.today.slice(0, 4)}-01-01`).reduce((a, d) => a + (d.isReturn ? -d.net : d.net), 0);
    return { ...c, bal, lim, ytd, util: lim ? (bal / lim) * 100 : 0 };
  }), [s, s.version, scope, allowed, group, custOk]);
  const cols: Col<typeof rows[0]>[] = [
    { key: 'id', label: 'ID', render: (r) => <span className="mono">{r.id}</span> },
    { key: 'name', label: 'Customer', render: (r) => <b style={{ fontWeight: 600 }}>{r.name}</b> },
    { key: 'company', label: 'Co.', render: (r) => <CoTag c={r.company} /> },
    { key: 'group', label: 'Group' }, { key: 'city', label: 'City' },
    { key: 'salesPerson', label: 'Salesperson', value: (r) => SALES_PERSONS[r.salesPerson]?.name ?? '' },
    { key: 'ytd', label: 'Sales YTD', align: 'r', render: (r) => fmtCompact(r.ytd, COMPANIES[r.company].currency) },
    { key: 'bal', label: 'Balance', align: 'r', render: (r) => fmtMoney(r.bal, COMPANIES[r.company].currency, 0) },
    { key: 'util', label: 'Credit used', render: (r) => r.lim ? <div className="col" style={{ gap: 3, minWidth: 110 }}><Progress pct={r.util} /><span className="xs muted">{fmtPct(r.util, 0)} of {fmtCompact(r.lim)}</span></div> : <span className="faint small">Cash only</span>, value: (r) => r.util },
  ];
  return (
    <div>
      <PageHeader title="Customers" sub={`${rows.length} customers · groups drive default discount and payment terms`} crumbs={[['Sales & CRM'], ['Customers']]} />
      <Card flush><DataTable rows={rows} cols={cols} onRow={(r) => nav(`/sales/customers/${r.id}`)} searchKeys={(r) => `${r.id} ${r.name} ${r.city} ${r.contact} ${r.group}`} exportName="customers" initialSort={{ key: 'ytd', dir: 'desc' }}
        toolbar={<select className="select sm" style={{ width: 190 }} value={group} onChange={(e) => setGroup(e.target.value)} aria-label="Customer group"><option value="">All groups</option>{['Gym Chain', 'Hotel & Corporate', 'Retail Partner', 'Studio', 'Walk-in', 'Inter-company'].map((g) => <option key={g}>{g}</option>)}</select>} /></Card>
    </div>
  );
}

export function CustomerView() {
  const { id } = useParams(); const s = useERP(); const { allowed, can, run, custOk } = useApp(); const nav = useNavigate();
  const c = CUSTOMER[id!]; const [tab, setTab] = useState<'docs' | 'ledger'>('docs'); const [edit, setEdit] = useState(false);
  if (!c || !allowed.includes(c.company) || !custOk(c.id)) return <div className="card"><Empty title="Customer not found" /></div>;
  const cur = COMPANIES[c.company].currency; const bal = partyBalance(s, c.company, c.id); const lim = creditLimit(s, c.id);
  const docs = s.docs.filter((d) => d.party === c.id).slice().reverse();
  const open = docs.filter((d) => d.type === 'Sales Invoice' && (d.outstanding ?? 0) > 0.01);
  const ytd = docs.filter((d) => d.type === 'Sales Invoice' && d.d >= `${s.today.slice(0, 4)}-01-01`).reduce((a, d) => a + (d.isReturn ? -d.net : d.net), 0);
  const ledger = (() => { let run = 0; return s.gl.filter((g) => g.party === c.id && g.c === c.company).map((g) => { run += g.dr - g.cr; return { ...g, run }; }).reverse(); })();
  const age = R.ageing(s, c.company, 'Customer', s.today).find((r) => r.party === c.id);
  return (
    <div>
      <PageHeader title={c.name} crumbs={[['Sales & CRM'], ['Customers', '/sales/customers'], [c.id]]} sub={<><CoTag c={c.company} /> {c.group} · {c.city} · {c.contact}{c.email && ` · ${c.email}`} · {c.phone}</>}
        actions={can('sales', 'write') && <><button className="btn" onClick={() => setEdit(true)}><Pencil size={14} />Credit limit</button><button className="btn" onClick={() => nav(`/new/quotation`)}><Plus size={15} />Quotation</button><button className="btn primary" onClick={() => nav('/new/sales-order')}><Plus size={15} />Sales order</button></>} />
      <div className="grid g4 mb-16">
        <Card><div className="xs muted">Balance due</div><div style={{ fontSize: 20, fontWeight: 700 }} className="num">{fmtMoney(bal, cur)}</div><div className="xs muted">{open.length} open invoices</div></Card>
        <Card><div className="xs muted">Credit limit</div><div style={{ fontSize: 20, fontWeight: 700 }} className="num">{lim ? fmtMoney(lim, cur, 0) : 'Cash only'}</div>{lim > 0 && <><Progress pct={(bal / lim) * 100} /><div className="xs muted mt-8">{fmtPct((bal / lim) * 100, 0)} used</div></>}</Card>
        <Card><div className="xs muted">Sales this year (net)</div><div style={{ fontSize: 20, fontWeight: 700 }} className="num">{fmtMoney(ytd, cur, 0)}</div><div className="xs muted">Discount {c.discount}% · terms {c.terms} days</div></Card>
        <Card><div className="xs muted">Overdue</div><div style={{ fontSize: 20, fontWeight: 700 }} className={`num ${age && age.total - age.notDue > 0 ? 'neg' : ''}`}>{fmtMoney(age ? age.total - age.notDue : 0, cur)}</div><div className="xs muted">{c.pdc ? 'Pays by post-dated cheque' : 'Pays by transfer'} · {SALES_PERSONS[c.salesPerson]?.name}</div></Card>
      </div>
      <Tabs value={tab} onChange={setTab} tabs={[['docs', `Documents (${docs.length})`], ['ledger', 'Account statement']]} />
      <Card flush>
        {tab === 'docs' ? <DataTable rows={docs} onRow={(d) => nav(`/doc/${d.no}`)} exportName={`customer-${c.id}`} searchKeys={(d) => `${d.no} ${d.type} ${d.status}`}
          cols={[{ key: 'no', label: 'Number', render: (d: Doc) => <span className="mono">{d.no}</span> }, { key: 'type', label: 'Type', value: (d: Doc) => (d.isReturn ? 'Credit note' : d.type) }, { key: 'd', label: 'Date', render: (d: Doc) => fmtDate(d.d) }, { key: 'grand', label: 'Amount', align: 'r', render: (d: Doc) => fmtMoney(d.grand, d.cur) }, { key: 'outstanding', label: 'Outstanding', align: 'r', render: (d: Doc) => (d.outstanding ? fmtMoney(d.outstanding, d.cur) : '') }, { key: 'status', label: 'Status', render: (d: Doc) => <Badge>{d.status}</Badge> }]} />
          : <DataTable rows={ledger} exportName={`statement-${c.id}`} onRow={(g) => nav(`/doc/${g.vn}`)}
            cols={[{ key: 'd', label: 'Date', render: (g: any) => fmtDate(g.d) }, { key: 'vn', label: 'Voucher', render: (g: any) => <span className="mono">{g.vn}</span> }, { key: 'vt', label: 'Type' }, { key: 'dr', label: 'Debit', align: 'r', render: (g: any) => (g.dr ? fmtNum(g.dr) : '') }, { key: 'cr', label: 'Credit', align: 'r', render: (g: any) => (g.cr ? fmtNum(g.cr) : '') }, { key: 'run', label: 'Balance', align: 'r', render: (g: any) => fmtNum(g.run) }]} />}
      </Card>
      {edit && <CreditModal c={c} current={lim} onClose={() => setEdit(false)} onSave={(v) => { if (run('creditLimit', { customer: c.id, limit: v }, 'Credit limit updated')) setEdit(false); }} />}
    </div>
  );
}
function CreditModal({ c, current, onClose, onSave }: { c: Customer; current: number; onClose: () => void; onSave: (v: number) => void }) {
  const [v, setV] = useState<number | ''>(current);
  return <Modal title={`Credit limit · ${c.name}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={() => onSave(Number(v))}>Save</button></>}>
    <Field label={`Credit limit (${COMPANIES[c.company].currency})`} hint="Sales orders that take the customer over this limit need Sales Manager approval. 0 means cash only."><input className="input num" type="number" min={0} value={v} onChange={(e) => setV(e.target.value === '' ? '' : Number(e.target.value))} autoFocus /></Field>
  </Modal>;
}

export function PriceLists() {
  const { scope, allowed } = useApp(); const [cat, setCat] = useState('');
  const cos = (scope === 'ALL' ? allowed : [scope]) as CompanyId[];
  const groups: [string, number][] = [['Gym Chain', 8], ['Hotel & Corporate', 5], ['Retail Partner', 10], ['Studio', 3]];
  const rows = ITEMS.filter((i) => !cat || i.category === cat);
  return (
    <div>
      <PageHeader title="Price lists" crumbs={[['Sales & CRM'], ['Price Lists']]} sub="Standard selling price per company currency. Customer group discounts apply automatically on new documents." />
      <div className="grid g4 mb-16">{groups.map(([g, d]) => <Card key={g}><div className="xs muted">{g}</div><div style={{ fontSize: 18, fontWeight: 700 }}>{d}% discount</div></Card>)}</div>
      <Card flush>
        <DataTable rows={rows} exportName="price-list" searchKeys={(i) => `${i.code} ${i.name} ${i.barcode}`} pageSize={25}
          toolbar={<select className="select sm" style={{ width: 170 }} value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Category"><option value="">All categories</option>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select>}
          cols={[{ key: 'code', label: 'Item', render: (i) => <span className="mono">{i.code}</span> }, { key: 'name', label: 'Name' }, { key: 'category', label: 'Category' }, { key: 'uom', label: 'Stock UOM' },
            { key: 'uoms', label: 'Other UOMs', render: (i) => Object.entries(i.uoms).filter(([u]) => u !== i.uom).map(([u, f]) => `${u} = ${f} ${i.uom}`).join(', ') || '—', value: (i) => Object.keys(i.uoms).join(' ') },
            ...cos.map((c) => ({ key: 'p' + c, label: `${COMPANIES[c].short} (${COMPANIES[c].currency})`, align: 'r' as const, render: (i: any) => fmtNum(sellRate(i, c)), value: (i: any) => sellRate(i, c) }))]} />
      </Card>
    </div>
  );
}

export function SalesAnalytics() {
  const s = useERP(); const { scope, allowed, range } = useApp(); const pal = usePalette(); const nav = useNavigate();
  const cur = R.scopeCur(scope);
  const d = useMemo(() => {
    const top = R.topProducts(s, scope, range.from, range.to, allowed);
    const sp = R.bySalesPerson(s, scope, range.from, range.to, allowed);
    const inv = R.salesInvoices(s, scope, range.from, range.to, allowed);
    const byGroup: Record<string, number> = {}; const byCust: Record<string, number> = {};
    for (const x of inv) { const v = R.toScope(x.isReturn ? -x.net : x.net, x.c, scope); const g = CUSTOMER[x.party!]?.group ?? 'Other'; byGroup[g] = (byGroup[g] || 0) + v; byCust[x.party!] = (byCust[x.party!] || 0) + v; }
    const quotes = R.docsIn(s, scope, 'Quotation', allowed).filter((q) => q.d >= range.from && q.d <= range.to);
    const won = quotes.filter((q) => q.status === 'Ordered').length, lost = quotes.filter((q) => q.status === 'Lost').length;
    return { top, sp, byGroup, byCust, quotes: quotes.length, won, lost, series: R.monthly(s, scope, range.from, range.to, allowed) };
  }, [s, s.version, scope, range.from, range.to, allowed]);
  return (
    <div>
      <PageHeader title="Sales analytics" crumbs={[['Sales & CRM'], ['Sales Analytics']]} sub={`${fmtDate(range.from)} – ${fmtDate(range.to)} · change the financial year in the top bar`} />
      <div className="grid g4 mb-16">
        <Card><div className="xs muted">Net sales</div><div style={{ fontSize: 20, fontWeight: 700 }}>{fmtCompact(d.top.reduce((a, x) => a + x.revenue, 0), cur)}</div></Card>
        <Card><div className="xs muted">Gross margin on products</div><div style={{ fontSize: 20, fontWeight: 700 }}>{fmtPct((1 - d.top.reduce((a, x) => a + x.cost, 0) / Math.max(1, d.top.reduce((a, x) => a + x.revenue, 0))) * 100)}</div></Card>
        <Card><div className="xs muted">Quotations</div><div style={{ fontSize: 20, fontWeight: 700 }}>{d.quotes}</div><div className="xs muted">{d.won} won · {d.lost} lost</div></Card>
        <Card><div className="xs muted">Quote win rate</div><div style={{ fontSize: 20, fontWeight: 700 }}>{fmtPct(d.won + d.lost ? (d.won / (d.won + d.lost)) * 100 : 0, 0)}</div></Card>
      </div>
      <div className="grid g2 mb-16">
        <Card title="Monthly sales"><ComboChart data={d.series} x="month" cur={cur} fmtX={fmtMonth} series={[{ key: 'revenue', name: 'Revenue' }, { key: 'gross', name: 'Gross profit', type: 'line', color: pal.series[1] }]} /></Card>
        <Card title="Sales by customer group"><Donut data={Object.entries(d.byGroup).map(([g, v]) => ({ g, v })).sort((a, b) => b.v - a.v)} label="g" value="v" cur={cur} /></Card>
      </div>
      <div className="grid g2 mb-16">
        <Card title="Top customers"><HBar data={Object.entries(d.byCust).map(([p, v]) => ({ name: CUSTOMER[p]?.name, v, p })).sort((a, b) => b.v - a.v).slice(0, 10)} label="name" value="v" cur={cur} height={300} onClick={(x) => nav(`/sales/customers/${x.p}`)} /></Card>
        <Card title="Salesperson performance" flush><table className="t"><thead><tr><th>Salesperson</th><th className="r">Invoices</th><th className="r">Customers</th><th className="r">Net sales</th></tr></thead><tbody>{d.sp.map((x) => <tr key={x.sp}><td>{SALES_PERSONS[x.sp]?.name} <span className="xs muted">{SALES_PERSONS[x.sp]?.company}</span></td><td className="r num">{x.invoices}</td><td className="r num">{x.customers.size}</td><td className="r num">{fmtMoney(x.revenue, cur, 0)}</td></tr>)}</tbody></table></Card>
      </div>
      <Card title="Product profitability" flush>
        <DataTable rows={d.top} exportName="product-profitability" searchKeys={(x) => `${x.item} ${ITEM[x.item].name}`} onRow={(x) => nav(`/inventory/items/${x.item}`)}
          cols={[{ key: 'item', label: 'Item', render: (x) => <><span className="mono">{x.item}</span> · {ITEM[x.item].name}</> }, { key: 'cat', label: 'Category', value: (x) => ITEM[x.item].category }, { key: 'qty', label: 'Qty sold', align: 'r', render: (x) => fmtNum(x.qty, 0) }, { key: 'revenue', label: 'Net sales', align: 'r', render: (x) => fmtNum(x.revenue) }, { key: 'cost', label: 'Cost', align: 'r', render: (x) => fmtNum(x.cost) }, { key: 'gp', label: 'Gross profit', align: 'r', render: (x) => fmtNum(x.revenue - x.cost), value: (x) => x.revenue - x.cost }, { key: 'gm', label: 'Margin', align: 'r', render: (x) => fmtPct(x.revenue ? ((x.revenue - x.cost) / x.revenue) * 100 : 0), value: (x) => (x.revenue ? (x.revenue - x.cost) / x.revenue : 0) }]} />
      </Card>
    </div>
  );
}
