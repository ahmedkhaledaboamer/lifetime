import React, { useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Send, Trophy, ArrowRight, ShoppingCart, Plus, Search } from 'lucide-react';
import { useApp } from '../app/context';
import { useERP } from '../engine/store';
import { Doc, companyCur } from '../engine/core';
import * as R from '../engine/reports';
import { COMPANIES, ITEM, SUPPLIERS, SUPPLIER, FX_TO_AED, rateOn, CompanyId } from '../data/masters';
import { fmtDate, fmtMoney, fmtNum, fmtCompact } from '../lib/format';
import { DataTable } from '../components/DataTable';
import { Badge, Card, CoTag, Empty, Field, Modal, PageHeader } from '../components/ui';
import { buyRate } from './DocForm';

export function Suppliers() {
  const s = useERP(); const { scope, allowed } = useApp(); const nav = useNavigate();
  const rows = useMemo(() => SUPPLIERS.map((sp) => {
    const bills = s.docs.filter((d) => d.party === sp.id && d.type === 'Purchase Invoice' && allowed.includes(d.c) && (scope === 'ALL' || d.c === scope));
    const ytd = bills.filter((d) => d.d >= `${s.today.slice(0, 4)}-01-01`).reduce((a, d) => a + R.toScope(d.grand * d.ex, d.c, scope), 0);
    const due = bills.reduce((a, d) => a + R.toScope(d.outstandingBase ?? 0, d.c, scope), 0);
    return { ...sp, ytd, due, bills: bills.length };
  }), [s, s.version, scope, allowed]);
  const cur = R.scopeCur(scope);
  return (
    <div>
      <PageHeader title="Suppliers" sub={`${SUPPLIERS.length} suppliers in ${new Set(SUPPLIERS.map((x) => x.country)).size} countries · foreign suppliers bill in USD or EUR`} crumbs={[['Purchase'], ['Suppliers']]} />
      <Card flush><DataTable rows={rows} onRow={(r) => nav(`/purchase/suppliers/${r.id}`)} exportName="suppliers" searchKeys={(r) => `${r.id} ${r.name} ${r.country} ${r.category}`} initialSort={{ key: 'ytd', dir: 'desc' }}
        cols={[{ key: 'id', label: 'ID', render: (r) => <span className="mono">{r.id}</span> }, { key: 'name', label: 'Supplier', render: (r) => <b style={{ fontWeight: 600 }}>{r.name}</b> }, { key: 'country', label: 'Country' }, { key: 'currency', label: 'Currency' }, { key: 'category', label: 'Category' }, { key: 'terms', label: 'Terms', align: 'r', render: (r) => `${r.terms} days` }, { key: 'leadDays', label: 'Lead time', align: 'r', render: (r) => `${r.leadDays} days` },
          { key: 'ytd', label: `Purchases YTD (${cur})`, align: 'r', render: (r) => fmtCompact(r.ytd) }, { key: 'due', label: `Payable (${cur})`, align: 'r', render: (r) => fmtNum(r.due) }]} /></Card>
    </div>
  );
}

export function SupplierView() {
  const { id } = useParams(); const s = useERP(); const { allowed, can } = useApp(); const nav = useNavigate();
  const sp = SUPPLIER[id!]; if (!sp) return <div className="card"><Empty title="Supplier not found" /></div>;
  const docs = s.docs.filter((d) => d.party === sp.id && allowed.includes(d.c)).slice().reverse();
  const open = docs.filter((d) => d.type === 'Purchase Invoice' && (d.outstanding ?? 0) > 0.01);
  const items = Object.values(ITEM).filter((i) => i.supplier === sp.id);
  return (
    <div>
      <PageHeader title={sp.name} crumbs={[['Purchase'], ['Suppliers', '/purchase/suppliers'], [sp.id]]} sub={`${sp.country} · bills in ${sp.currency} · ${sp.terms} days terms · ${sp.leadDays} days lead time · ${sp.contact} · ${sp.email}`}
        actions={can('purchase', 'write') && <button className="btn primary" onClick={() => nav(`/new/purchase-order?supplier=${sp.id}`)}><Plus size={15} />Purchase order</button>} />
      <div className="grid g3 mb-16">
        <Card><div className="xs muted">Open bills</div><div style={{ fontSize: 20, fontWeight: 700 }}>{open.length}</div><div className="xs muted">{fmtMoney(open.reduce((a, d) => a + (d.outstanding ?? 0), 0), sp.currency)} outstanding</div></Card>
        <Card><div className="xs muted">Purchase orders</div><div style={{ fontSize: 20, fontWeight: 700 }}>{docs.filter((d) => d.type === 'Purchase Order').length}</div></Card>
        <Card><div className="xs muted">Items supplied</div><div className="small">{items.map((i) => i.name).join(', ') || sp.category}</div></Card>
      </div>
      <Card flush><DataTable rows={docs} onRow={(d) => nav(`/doc/${d.no}`)} exportName={`supplier-${sp.id}`} searchKeys={(d) => `${d.no} ${d.type} ${d.status}`}
        cols={[{ key: 'no', label: 'Number', render: (d: Doc) => <span className="mono">{d.no}</span> }, { key: 'c', label: 'Co.', render: (d: Doc) => <CoTag c={d.c} /> }, { key: 'type', label: 'Type' }, { key: 'd', label: 'Date', render: (d: Doc) => fmtDate(d.d) }, { key: 'grand', label: 'Amount', align: 'r', render: (d: Doc) => fmtMoney(d.grand, d.cur) }, { key: 'outstanding', label: 'Outstanding', align: 'r', render: (d: Doc) => (d.outstanding ? fmtMoney(d.outstanding, d.cur) : '') }, { key: 'status', label: 'Status', render: (d: Doc) => <Badge>{d.status}</Badge> }]} /></Card>
    </div>
  );
}

/** RFQ list, side-by-side supplier quotation comparison, and RFQ creation from a material request. */
export function RfqPage() {
  const s = useERP(); const { allowed, scope, can, run } = useApp(); const nav = useNavigate(); const [qs, setQs] = useSearchParams();
  const rfqs = s.docs.filter((d) => d.type === 'Request for Quotation' && allowed.includes(d.c) && (scope === 'ALL' || d.c === scope)).slice().reverse();
  const sel = s.idx.get(qs.get('id') ?? '') ?? rfqs.find((r) => r.status !== 'Completed') ?? rfqs[0];
  const mr = qs.get('mr') ? s.idx.get(qs.get('mr')!) : undefined;
  const [newRfq, setNewRfq] = useState<boolean>(!!mr);
  const [quoteFor, setQuoteFor] = useState<string | null>(null);
  return (
    <div>
      <PageHeader title="RFQ & supplier comparison" crumbs={[['Purchase'], ['RFQ & Comparison']]} sub="Send one request to several suppliers, record their prices, then order from the best offer."
        actions={can('purchase', 'write') && <button className="btn primary" onClick={() => setNewRfq(true)}><Send size={15} />New RFQ</button>} />
      <div className="grid" style={{ gridTemplateColumns: 'minmax(0,1fr) minmax(0,2.6fr)' }}>
        <Card title="Requests" flush>
          {rfqs.slice(0, 30).map((r) => <div key={r.no} className="list-row click" style={r.no === sel?.no ? { background: 'var(--primary-soft)' } : undefined} onClick={() => setQs({ id: r.no })}><CoTag c={r.c} /><div className="col grow" style={{ gap: 0 }}><span className="mono">{r.no}</span><span className="xs muted">{fmtDate(r.d)} · {r.suppliers?.length} suppliers</span></div><Badge>{r.status}</Badge></div>)}
          {!rfqs.length && <Empty title="No RFQs yet" />}
        </Card>
        {sel ? <Comparison rfq={sel} onQuote={(sup) => setQuoteFor(sup)} /> : <Card><Empty title="Select an RFQ" /></Card>}
      </div>
      {newRfq && <NewRfqModal mr={mr} onClose={() => setNewRfq(false)} onDone={(no) => { setNewRfq(false); setQs({ id: no }); }} />}
      {quoteFor && sel && <QuoteModal rfq={sel} supplier={quoteFor} onClose={() => setQuoteFor(null)} />}
    </div>
  );
}
function Comparison({ rfq, onQuote }: { rfq: Doc; onQuote: (sup: string) => void }) {
  const s = useERP(); const { can, confirm, run } = useApp(); const nav = useNavigate();
  const base = companyCur(rfq.c);
  const quotes = (rfq.quotes ?? []).map((n) => s.idx.get(n)!).filter(Boolean);
  const totalBase = (q: Doc) => q.net * q.ex;
  const best = quotes.length ? quotes.reduce((a, b) => (totalBase(a) <= totalBase(b) ? a : b)) : undefined;
  const fastest = quotes.length ? quotes.reduce((a, b) => ((a.leadDays ?? 99) <= (b.leadDays ?? 99) ? a : b)) : undefined;
  const pending = (rfq.suppliers ?? []).filter((sp) => !quotes.some((q) => q.party === sp));
  const order = async (q: Doc) => { if (await confirm({ title: `Order from ${SUPPLIER[q.party!].name}?`, body: `A purchase order for ${fmtMoney(q.grand, q.cur)} is created from ${q.no}. Orders above the approval threshold go to the Purchase Manager.` })) { const po = run<Doc>('purchaseOrder', { c: q.c, d: s.today, supplier: q.party, from: q.no, cur: q.cur, leadDays: q.leadDays, lines: q.lines!.map((l) => ({ item: l.item, uom: l.uom, cf: l.cf, qty: l.qty, rate: l.rate })) }, (r) => `${r.no} created${r.status === 'Pending Approval' ? ' and sent for approval' : ''}`); if (po) nav(`/doc/${po.no}`); } };
  return (
    <Card title={<span className="mono">{rfq.no}</span>} sub={`${COMPANIES[rfq.c].short} · ${fmtDate(rfq.d)} · ${rfq.status}${rfq.from ? ` · from ${rfq.from}` : ''}`} actions={<button className="btn sm" onClick={() => nav(`/doc/${rfq.no}`)}>Open RFQ</button>} flush>
      <div className="table-wrap"><table className="t">
        <thead><tr><th>Item</th><th className="r">Qty</th>{quotes.map((q) => <th key={q.no} className="r" style={{ minWidth: 150 }}>{SUPPLIER[q.party!].name.split(' ').slice(0, 2).join(' ')}<div className="xs faint">{q.cur} · {q.leadDays} days</div></th>)}</tr></thead>
        <tbody>
          {rfq.lines!.map((l) => { const prices = quotes.map((q) => (q.lines!.find((x) => x.item === l.item)?.rate ?? NaN) * q.ex); const min = Math.min(...prices.filter((x) => !isNaN(x)));
            return <tr key={l.item}><td>{ITEM[l.item].name}</td><td className="r num">{l.qty}</td>{quotes.map((q, i) => { const ql = q.lines!.find((x) => x.item === l.item); return <td key={q.no} className="r num" style={prices[i] === min ? { color: 'var(--success)', fontWeight: 650 } : undefined}>{ql ? fmtNum(ql.rate) : '—'}<div className="xs faint">≈ {base} {fmtNum(prices[i])}</div></td>; })}</tr>; })}
          <tr className="total"><td colSpan={2}>Total in {base}</td>{quotes.map((q) => <td key={q.no} className="r num">{fmtNum(totalBase(q))}{q === best && <div><Badge t="success"><Trophy size={11} />Lowest</Badge></div>}{q === fastest && q !== best && <div><Badge t="info">Fastest</Badge></div>}</td>)}</tr>
          {can('purchase', 'write') && quotes.length > 0 && <tr><td colSpan={2} />{quotes.map((q) => <td key={q.no} className="r">{q.status === 'Ordered' ? <Badge t="success">Ordered</Badge> : rfq.status !== 'Completed' && <button className={`btn sm ${q === best ? 'primary' : ''}`} onClick={() => order(q)}><ShoppingCart size={13} />Order</button>}</td>)}</tr>}
        </tbody></table></div>
      {!quotes.length && <Empty title="No quotations yet" body="Record supplier prices as they come in." />}
      {pending.length > 0 && <div className="card-b"><div className="small muted mb-16" style={{ marginBottom: 8 }}>Waiting for:</div><div className="row wrap">{pending.map((sp) => <span key={sp} className="row" style={{ gap: 6 }}><Badge t="warning">{SUPPLIER[sp].name}</Badge>{can('purchase', 'write') && rfq.status !== 'Completed' && <button className="btn sm" onClick={() => onQuote(sp)}>Record quote</button>}</span>)}</div></div>}
      <div className="card-b small muted">Prices are compared in {base} using demo exchange rates on the quotation date. Exchange rates: USD {FX_TO_AED.USD} AED, EUR {rateOn('EUR', 'AED', rfq.d).toFixed(4)} AED.</div>
    </Card>
  );
}
function NewRfqModal({ mr, onClose, onDone }: { mr?: Doc; onClose: () => void; onDone: (no: string) => void }) {
  const s = useERP(); const { allowed, run, scope } = useApp();
  const mrs = s.docs.filter((d) => d.type === 'Material Request' && d.status === 'Pending' && allowed.includes(d.c));
  const [from, setFrom] = useState(mr?.no ?? mrs[mrs.length - 1]?.no ?? ''); const src = s.idx.get(from);
  const [sups, setSups] = useState<string[]>(() => src ? [ITEM[src.lines![0].item].supplier] : []);
  const save = () => { if (!src) return; const r = run<Doc>('rfq', { c: src.c, d: s.today, from: src.no, suppliers: sups, lines: src.lines!.map((l) => ({ item: l.item, uom: l.uom, cf: l.cf, qty: l.qty })) }, (x) => `${x.no} sent to ${sups.length} suppliers`); if (r) onDone(r.no); };
  return (
    <Modal title="New request for quotation" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!src || sups.length < 1} onClick={save}><Send size={14} />Send RFQ</button></>}>
      <Field label="Material request"><select className="select" value={from} onChange={(e) => setFrom(e.target.value)}><option value="">Select…</option>{mrs.map((m) => <option key={m.no} value={m.no}>{m.no} · {m.lines!.map((l) => `${l.qty}× ${l.item}`).join(', ')}</option>)}</select></Field>
      {!mrs.length && <p className="small muted">No pending material requests. Create one first from Purchase › Material Requests.</p>}
      <div className="field mt-16"><label>Suppliers (choose two or more to compare)</label>
        <div className="col" style={{ gap: 4, maxHeight: 260, overflowY: 'auto' }}>{SUPPLIERS.filter((x) => !x.internal && x.category !== 'Freight & customs' && x.category !== 'Services').map((x) => <label key={x.id} className="check"><input type="checkbox" checked={sups.includes(x.id)} onChange={(e) => setSups(e.target.checked ? [...sups, x.id] : sups.filter((y) => y !== x.id))} />{x.name} <span className="xs muted">{x.country} · {x.currency}</span></label>)}</div></div>
    </Modal>
  );
}
function QuoteModal({ rfq, supplier, onClose }: { rfq: Doc; supplier: string; onClose: () => void }) {
  const s = useERP(); const { run } = useApp(); const sp = SUPPLIER[supplier];
  const [rates, setRates] = useState<Record<string, number>>(() => Object.fromEntries(rfq.lines!.map((l) => [l.item, buyRate(ITEM[l.item], supplier, l.uom)])));
  const [lead, setLead] = useState(sp.leadDays);
  const save = () => { if (run('supplierQuotation', { c: rfq.c, d: s.today, supplier, from: rfq.no, leadDays: lead, cur: sp.currency, lines: rfq.lines!.map((l) => ({ item: l.item, uom: l.uom, cf: l.cf, qty: l.qty, rate: rates[l.item] })) }, 'Supplier quotation recorded')) onClose(); };
  return (
    <Modal title={`Quotation from ${sp.name}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save}>Save quotation</button></>}>
      <table className="t"><thead><tr><th>Item</th><th className="r">Qty</th><th className="r">Rate ({sp.currency})</th></tr></thead><tbody>{rfq.lines!.map((l) => <tr key={l.item}><td>{ITEM[l.item].name}</td><td className="r">{l.qty}</td><td className="r"><input className="input sm num" style={{ width: 120, textAlign: 'right' }} type="number" min={0} value={rates[l.item]} onChange={(e) => setRates({ ...rates, [l.item]: Number(e.target.value) })} aria-label={`Rate ${l.item}`} /></td></tr>)}</tbody></table>
      <Field label="Lead time (days)"><input className="input" type="number" min={1} value={lead} onChange={(e) => setLead(Number(e.target.value))} /></Field>
    </Modal>
  );
}

export function Reorder() {
  const s = useERP(); const { scope, allowed, can, run } = useApp(); const nav = useNavigate();
  const all = R.lowStock(s, scope, allowed);
  const [sel, setSel] = useState<string[]>([]); const [q, setQ] = useState(''); const n = q.trim().toLowerCase();
  const rows = n ? all.filter((r) => `${r.item} ${ITEM[r.item].name} ${SUPPLIER[ITEM[r.item].supplier].name}`.toLowerCase().includes(n)) : all;
  const raise = () => {
    const byCo: Record<string, { item: string; qty: number }[]> = {};
    for (const r of all) if (sel.includes(r.c + r.item)) (byCo[r.c] = byCo[r.c] || []).push({ item: r.item, qty: Math.max(1, r.level * 2 - r.qty - r.onOrder) });
    let n = 0; for (const [c, lines] of Object.entries(byCo)) if (run('materialRequest', { c, d: s.today, lines, auto: true })) n++;
    if (n) { setSel([]); nav('/list/material-requests'); }
  };
  return (
    <div>
      <PageHeader title="Reorder levels" crumbs={[['Purchase'], ['Reorder Levels']]} sub="Items in each main warehouse below their reorder level. Suggested quantity refills to twice the level, less what is already on order."
        actions={can('purchase', 'write') && <button className="btn primary" disabled={!sel.length} onClick={raise}><ArrowRight size={15} />Raise material requests ({sel.length})</button>} />
      <Card flush>
        <div className="tbl-bar"><div className="search-in" style={{ width: 300 }}><Search size={15} /><input className="input sm" aria-label="Search item" placeholder="Search item name, code or supplier…" value={q} onChange={(e) => setQ(e.target.value)} /></div><span className="small muted">{rows.length} of {all.length} items</span></div>
        {rows.length ? <table className="t"><thead><tr><th style={{ width: 36 }}><input type="checkbox" aria-label="Select all shown" checked={rows.length > 0 && rows.every((r) => sel.includes(r.c + r.item))} onChange={(e) => { const keys = rows.map((r) => r.c + r.item); setSel(e.target.checked ? [...new Set([...sel, ...keys])] : sel.filter((x) => !keys.includes(x))); }} /></th><th>Co.</th><th>Item</th><th>Preferred supplier</th><th className="r">In stock</th><th className="r">Reorder level</th><th className="r">On order</th><th className="r">Suggested</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.c + r.item}><td><input type="checkbox" aria-label={`Select ${r.item}`} checked={sel.includes(r.c + r.item)} onChange={(e) => setSel(e.target.checked ? [...sel, r.c + r.item] : sel.filter((x) => x !== r.c + r.item))} /></td><td><CoTag c={r.c} /></td><td><span className="mono">{r.item}</span> · {ITEM[r.item].name}</td><td>{SUPPLIER[ITEM[r.item].supplier].name}</td><td className={`r num ${r.qty === 0 ? 'neg' : ''}`}>{r.qty}</td><td className="r num">{r.level}</td><td className="r num">{r.onOrder}</td><td className="r num"><b>{Math.max(1, r.level * 2 - r.qty - r.onOrder)}</b></td></tr>)}</tbody></table>
          : <Empty title={all.length ? 'No item matches your search' : 'All items are above their reorder level'} />}
      </Card>
    </div>
  );
}
