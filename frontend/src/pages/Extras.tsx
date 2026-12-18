// Cost centres, audit trail, data import, bank statement import, print formats and backups.
import React, { useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CheckCircle2, AlertTriangle, Download, Upload, FileUp, Printer, Save, RotateCcw, Info } from 'lucide-react';
import { useApp } from '../app/context';
import { store, useERP } from '../engine/store';
import { Doc, PrintFormat } from '../engine/core';
import * as R from '../engine/reports';
import * as X from '../engine/extras';
import { COMPANIES, COMPANY_IDS, CompanyId, COST_CENTRES, CUSTOMER, SUPPLIER, WAREHOUSES } from '../data/masters';
import { download, fmtDate, fmtMoney, fmtNum, fmtPct, toCSV } from '../lib/format';
import { DataTable } from '../components/DataTable';
import { Badge, Card, CoTag, Empty, Field, Modal, PageHeader, Tabs } from '../components/ui';
import { PrintDoc } from './Docs';
import { HBar, Donut } from '../components/Charts';
import { useRP } from '../components/ReportCharts';

function useCo() { const { scope, allowed } = useApp(); const [c, setC] = useState<CompanyId>(scope === 'ALL' ? allowed[0] : scope); return [scope === 'ALL' ? c : scope, setC, scope === 'ALL'] as const; }
function CoPick({ c, setC, show }: { c: CompanyId; setC: (c: CompanyId) => void; show: boolean }) {
  const { allowed } = useApp(); if (!show) return null;
  return <select className="select sm" style={{ width: 170 }} value={c} onChange={(e) => setC(e.target.value as CompanyId)} aria-label="Company">{allowed.map((x) => <option key={x} value={x}>{COMPANIES[x].short}</option>)}</select>;
}
const pname = (p?: string) => (p ? CUSTOMER[p]?.name ?? SUPPLIER[p]?.name ?? p : '');
const readFile = (f: File) => new Promise<string>((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => bad(r.error); r.readAsText(f); });

// ---------------- cost centres ----------------
export function CostCentres() {
  const s = useERP(); const { range } = useApp(); const [c, setC, show] = useCo(); const nav = useNavigate(); const P = useRP();
  const [from, setFrom] = useState(range.from); const [to, setTo] = useState(range.to);
  React.useEffect(() => { setFrom(range.from); setTo(range.to); }, [range.from, range.to]);
  const { rows, tot } = useMemo(() => X.costCentrePL(s, c, from, to), [s, s.version, c, from, to]);
  const pl = R.profitLoss(s, c, from, to); const diff = tot.net - pl.pbt; const cur = COMPANIES[c].currency;
  const csv = toCSV([['Code', 'Cost centre', 'Type', 'Revenue', 'Cost of sales', 'Gross profit', 'Operating expenses', 'Profit before tax'], ...rows.map((r) => [r.code, r.name, r.type, r.revenue.toFixed(2), r.cogs.toFixed(2), r.gross.toFixed(2), r.opex.toFixed(2), r.net.toFixed(2)])]);
  return (
    <div>
      <PageHeader title="Cost centres" crumbs={[['Finance & Accounting'], ['Cost Centres']]} sub={`${COMPANIES[c].name} · profit before tax by branch, ${fmtDate(from)} – ${fmtDate(to)} (${cur})`}
        actions={<><CoPick c={c} setC={setC} show={show} />
          <input type="date" className="input sm" style={{ width: 140 }} value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} aria-label="From date" />
          <input type="date" className="input sm" style={{ width: 140 }} value={to} min={from} max={s.today} onChange={(e) => e.target.value && setTo(e.target.value)} aria-label="To date" />
          <button className="btn sm" onClick={() => download(`cost-centres-${c}-${to}.csv`, csv)}><Download size={14} />Excel / CSV</button></>} />
      {Math.abs(diff) < 0.05 ? <div className="callout success mb-16"><CheckCircle2 size={16} />Cost centre totals tie to profit before tax on the P&L ({fmtMoney(pl.pbt, cur)}).</div>
        : <div className="callout danger mb-16"><AlertTriangle size={16} />Cost centres differ from the P&L by {fmtNum(diff)}.</div>}
      <div className="rc-grid">
        <Card title="Profit before tax by cost centre" sub={`${cur} · Head Office carries shared overheads`}><HBar cur={cur} label="name" value="net" color={P.s[0]} height={220} data={rows.map((r) => ({ name: r.name, net: r.net }))} /></Card>
        <Card title="Revenue share" sub={cur}><Donut cur={cur} label="name" value="revenue" colors={P.s} data={rows.filter((r) => r.revenue > 0)} /></Card>
      </div>
      <Card flush><div className="table-wrap"><table className="t">
        <thead><tr><th>Cost centre</th><th>Type</th><th>Linked warehouse</th><th className="r">Revenue</th><th className="r">Cost of sales</th><th className="r">Gross profit</th><th className="r">Operating expenses</th><th className="r">Profit before tax</th><th className="r">Margin</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.code}><td><span className="mono">{r.code}</span> · <b>{r.name}</b></td><td>{r.type}</td><td className="small muted">{COST_CENTRES[c].find((x) => x.code === r.code)?.wh ?? 'Shared overheads'}</td>
          <td className="r num">{fmtNum(r.revenue)}</td><td className="r num">{fmtNum(r.cogs)}</td><td className="r num">{fmtNum(r.gross)}</td><td className="r num">{fmtNum(r.opex)}</td><td className={`r num ${r.net >= 0 ? 'pos' : 'neg'}`}><b>{fmtNum(r.net)}</b></td><td className="r num small">{r.revenue ? fmtPct(r.margin) : '—'}</td></tr>)}
          <tr className="total"><td colSpan={3}>Total</td><td className="r num">{fmtNum(tot.revenue)}</td><td className="r num">{fmtNum(tot.cogs)}</td><td className="r num">{fmtNum(tot.gross)}</td><td className="r num">{fmtNum(tot.opex)}</td><td className="r num">{fmtNum(tot.net)}</td><td /></tr>
        </tbody></table></div>
        <div className="card-b small muted">Sales and cost of sales follow the warehouse or branch on each document. Expenses go to the cost centre chosen on the journal or bill; anything without one sits in Head Office. Choose a cost centre on sales orders, sales invoices, purchase orders and journal lines. <Link to="/finance/ledger">Open the general ledger</Link> or <button className="btn ghost sm" onClick={() => nav('/reports/profit-loss')}>the P&L</button>.</div>
      </Card>
    </div>
  );
}
/** Cost centre picker for documents and journal lines. Empty means "from the warehouse" (documents) or Head Office (journals). */
export function CcSelect({ c, value, onChange, small, emptyLabel }: { c: CompanyId; value: string; onChange: (v: string) => void; small?: boolean; emptyLabel: string }) {
  return <select className={`select${small ? ' sm' : ''}`} value={value} onChange={(e) => onChange(e.target.value)} aria-label="Cost centre">
    <option value="">{emptyLabel}</option>{COST_CENTRES[c].map((x) => <option key={x.code} value={x.code}>{x.name}</option>)}</select>;
}

// ---------------- audit trail ----------------
const ACTION_LABEL: Record<string, string> = {
  quotation: 'Created quotation', salesOrder: 'Created sales order', deliveryNote: 'Posted delivery note', salesInvoice: 'Posted sales invoice', materialRequest: 'Created material request',
  rfq: 'Sent request for quotation', supplierQuotation: 'Recorded supplier quotation', purchaseOrder: 'Created purchase order', purchaseReceipt: 'Posted purchase receipt',
  purchaseInvoice: 'Posted purchase invoice', landedCost: 'Posted landed cost', payment: 'Posted payment', journal: 'Created journal entry', stockEntry: 'Posted stock entry',
  stockReconciliation: 'Posted stock count', paymentRequest: 'Raised payment request', decide: 'Decided approval', resubmit: 'Resubmitted for approval', cheque: 'Updated cheque',
  addCheque: 'Recorded cheque', einvoice: 'Submitted e-invoice', revalue: 'Ran currency revaluation', period: 'Changed accounting period', updateDoc: 'Edited document',
  cancelDoc: 'Cancelled document', quotationStatus: 'Changed quotation status', reconcile: 'Allocated payment', creditLimit: 'Changed credit limit', thresholds: 'Changed approval thresholds',
  upsertUser: 'Saved user', rolePerms: 'Changed role permissions', bankClear: 'Bank reconciliation', readNotes: 'Read notifications', importData: 'Imported data', printFormat: 'Changed print format',
};
function detail(a: { type: string; p: any }) {
  const p = a.p || {};
  if (a.type === 'decide') return `${p.action}${p.comment ? `: ${p.comment}` : ''}`;
  if (a.type === 'period') return `${p.c} ${p.month} ${p.closed ? 'closed' : 'reopened'}`;
  if (a.type === 'bankClear') return `${p.ids?.length ?? 0} posting(s) ${p.undo ? 'uncleared' : 'cleared'}`;
  if (a.type === 'importData') return `${p.rows?.length ?? 0} ${p.kind} row(s)`;
  if (a.type === 'thresholds') return `PO above AED ${fmtNum(p.poApprovalAED, 0)}, payments above AED ${fmtNum(p.paymentApprovalAED, 0)}`;
  if (a.type === 'creditLimit') return `${pname(p.customer)}: ${fmtNum(p.limit, 0)}`;
  if (a.type === 'upsertUser') return `${p.name} · ${p.role}`;
  if (a.type === 'rolePerms') return p.role;
  if (a.type === 'printFormat') return COMPANIES[p.c as CompanyId]?.short ?? '';
  const party = p.customer ?? p.supplier ?? p.party; const amt = p.amount;
  return [party && pname(party), amt && fmtNum(amt), p.title, p.lines?.length && `${p.lines.length} line(s)`].filter(Boolean).join(' · ');
}
export function AuditTrail() {
  const s = useERP(); const [user, setUser] = useState(''); const [type, setType] = useState('');
  const rows = useMemo(() => store.log.map((a, i) => ({ i: i + 1, at: a.at ?? '', user: a.user, type: a.type, label: ACTION_LABEL[a.type] ?? a.type, ref: a.ref ?? '', c: a.p?.c as CompanyId | undefined, detail: detail(a) })).reverse(), [s.version]);
  const users = [...new Set(rows.map((r) => r.user))].sort(); const types = [...new Set(rows.map((r) => r.type))].sort((a, b) => (ACTION_LABEL[a] ?? a).localeCompare(ACTION_LABEL[b] ?? b));
  const shown = rows.filter((r) => (!user || r.user === user) && (!type || r.type === type));
  const when = (iso: string) => (iso ? new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
  return (
    <div>
      <PageHeader title="Audit trail" crumbs={[['User Management'], ['Audit Trail']]} sub="Every change made in the system: who, when, what and on which document. Entries cannot be edited or deleted." />
      <div className="callout neutral mb-16"><Info size={16} /><div>{rows.length.toLocaleString()} change(s) recorded. The two years of demo history are generated data, so the trail starts with the first change made in this browser. In the live system the trail is kept on the server with the user's IP address and device.</div></div>
      <Card flush><DataTable rows={shown} exportName="audit-trail" printable pageSize={25} placeholder="Search user, action, document…" searchKeys={(r) => `${r.user} ${r.label} ${r.ref} ${r.detail}`}
        toolbar={<div className="row" style={{ gap: 8 }}>
          <select className="select sm" style={{ width: 170 }} value={user} onChange={(e) => setUser(e.target.value)} aria-label="User"><option value="">All users</option>{users.map((u) => <option key={u}>{u}</option>)}</select>
          <select className="select sm" style={{ width: 210 }} value={type} onChange={(e) => setType(e.target.value)} aria-label="Action"><option value="">All actions</option>{types.map((t) => <option key={t} value={t}>{ACTION_LABEL[t] ?? t}</option>)}</select></div>}
        empty={<Empty title="No changes yet" body="Create or approve a document and it appears here." />}
        cols={[{ key: 'i', label: '#', align: 'r', render: (r) => <span className="muted">{r.i}</span> }, { key: 'at', label: 'When', render: (r) => when(r.at), value: (r) => r.at },
          { key: 'user', label: 'User' }, { key: 'label', label: 'Action' }, { key: 'c', label: 'Co.', render: (r) => (r.c ? <CoTag c={r.c} /> : ''), value: (r) => r.c ?? '' },
          { key: 'ref', label: 'Reference', render: (r) => (r.ref && s.idx.get(r.ref.split(',')[0]) ? <Link className="mono" to={`/doc/${r.ref.split(',')[0]}`}>{r.ref}</Link> : <span className="mono">{r.ref}</span>) },
          { key: 'detail', label: 'Details', render: (r) => <span className="small">{r.detail}</span> }]} /></Card>
    </div>
  );
}

// ---------------- data import ----------------
export function DataImport() {
  const s = useERP(); const { can, run, toast, allowed } = useApp(); const w = can('settings', 'write');
  const [kind, setKind] = useState<X.ImportKind>('customers'); const [raw, setRaw] = useState<Record<string, string>[] | null>(null); const [file, setFile] = useState('');
  const [d, setD] = useState(s.today); const [done, setDone] = useState<{ count: number; refs: string[] } | null>(null); const inp = useRef<HTMLInputElement>(null);
  const meta = X.IMPORTS.find((x) => x.kind === kind)!;
  const chk = useMemo(() => (raw ? X.checkImport(kind, raw) : null), [raw, kind, s.version]);
  const opening = kind === 'opening-stock' || kind === 'opening-balances';
  const blocked = chk && raw && opening ? raw.map((r) => (r.company || '').toUpperCase()).filter((c, i, a) => a.indexOf(c) === i && COMPANY_IDS.includes(c as CompanyId) && !allowed.includes(c as CompanyId)) : [];
  const pick = (k: X.ImportKind) => { setKind(k); setRaw(null); setFile(''); setDone(null); };
  const template = () => download(`template-${kind}.csv`, [X.csvLine(meta.cols.map((c) => c[0])), ...meta.sample.map(X.csvLine)].join('\n'));
  const load = async (f?: File) => { if (!f) return; try { const rows = X.parseCSV(await readFile(f)); setRaw(rows); setFile(f.name); setDone(null); } catch { toast('The file could not be read', 'error'); } };
  const go = () => { const r = run<{ count: number; refs: string[] }>('importData', { kind, rows: raw, d: opening ? d : undefined }, (x) => `${x.count} row(s) imported`); if (r) { setDone(r); setRaw(null); setFile(''); } };
  const cols = raw?.length ? Object.keys(raw[0]) : [];
  return (
    <div>
      <PageHeader title="Data import" crumbs={[['Settings', '/settings'], ['Data Import']]} sub="Load masters and opening balances from Excel (saved as CSV). Every row is checked before anything is posted." />
      <Tabs tabs={X.IMPORTS.map((x) => [x.kind, x.title] as [X.ImportKind, string])} value={kind} onChange={pick} />
      <div className="grid g2 mt-16" style={{ alignItems: 'start' }}>
        <Card title={`1. Prepare the ${meta.title.toLowerCase()} file`} sub={meta.desc}>
          <div className="table-wrap"><table className="t"><thead><tr><th>Column</th><th>Required</th><th>Notes</th></tr></thead>
            <tbody>{meta.cols.map(([c, req, note]) => <tr key={c}><td className="mono">{c}</td><td>{req ? <Badge t="warning">Required</Badge> : <span className="muted small">Optional</span>}</td><td className="small">{note}</td></tr>)}</tbody></table></div>
          <div className="row wrap mt-16"><button className="btn" onClick={template}><Download size={14} />Download template</button><button className="btn ghost" onClick={() => { setRaw(X.parseCSV([X.csvLine(meta.cols.map((c) => c[0])), ...meta.sample.map(X.csvLine)].join('\n'))); setFile('Sample rows'); setDone(null); }}>Try with the sample rows</button></div>
          {kind === 'opening-stock' && <p className="small muted">Warehouses: {COMPANY_IDS.map((c) => `${c}: ${WAREHOUSES[c].map((x) => x.name).join(', ')}`).join(' · ')}</p>}
        </Card>
        <Card title="2. Upload and check" sub="CSV with a header row. Excel: File › Save As › CSV UTF-8.">
          {!w ? <Empty title="Read only" body="Your role can view this page but only a Super Admin can import data." /> : <>
            <input ref={inp} type="file" accept=".csv,text/csv" style={{ display: 'none' }} onChange={(e) => { load(e.target.files?.[0]); e.target.value = ''; }} aria-label="CSV file" />
            <div className="row wrap"><button className="btn primary" onClick={() => inp.current?.click()}><FileUp size={15} />Choose CSV file</button>{file && <span className="small">{file} · {raw?.length ?? 0} row(s)</span>}</div>
            {opening && <div className="mt-16" style={{ maxWidth: 220 }}><Field label="Go-live (opening) date" hint="Closed periods are blocked"><input type="date" className="input" value={d} max={s.today} onChange={(e) => setD(e.target.value)} /></Field></div>}
            {done && <div className="callout success mt-16"><CheckCircle2 size={16} /><div>{done.count} row(s) imported. {done.refs.length ? <>Reference: <span className="mono">{done.refs.slice(0, 6).join(', ')}{done.refs.length > 6 ? '…' : ''}</span></> : ''}{kind === 'customers' && <> · <Link to="/sales/customers">View customers</Link></>}{kind === 'suppliers' && <> · <Link to="/purchase/suppliers">View suppliers</Link></>}{kind === 'items' && <> · <Link to="/inventory/items">View items</Link></>}{kind === 'opening-stock' && <> · <Link to="/inventory/stock">View stock</Link></>}{opening && <> · <Link to="/reports/trial-balance">Trial balance</Link></>}</div></div>}
            {chk && <>
              {chk.errors.length ? <div className="callout danger mt-16"><AlertTriangle size={16} /><div><b>{chk.errors.length} problem(s). Fix the file and upload it again; nothing has been imported.</b><ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{chk.errors.slice(0, 12).map((e, i) => <li key={i}>{e.row ? `Row ${e.row}: ` : ''}{e.msg}</li>)}</ul>{chk.errors.length > 12 && <div className="small">…and {chk.errors.length - 12} more</div>}</div></div>
                : blocked && blocked.length ? <div className="callout danger mt-16"><AlertTriangle size={16} />You do not have access to {blocked.join(', ')}.</div>
                : <div className="callout success mt-16"><CheckCircle2 size={16} /><div><b>All {chk.rows.length} row(s) passed the checks.</b>{chk.notes.map((n, i) => <div key={i} className="small">{n}</div>)}</div></div>}
              <div className="row mt-16"><button className="btn primary" disabled={!!chk.errors.length || !!blocked?.length} onClick={go}><Upload size={15} />Import {chk.rows.length} row(s)</button><button className="btn" onClick={() => { setRaw(null); setFile(''); }}>Clear</button></div>
            </>}
          </>}
        </Card>
      </div>
      {raw && raw.length > 0 && <Card title="Preview" sub={`First ${Math.min(raw.length, 50)} of ${raw.length} row(s)`} flush className="mt-16"><div className="table-wrap" style={{ maxHeight: 360, overflow: 'auto' }}><table className="t">
        <thead><tr><th>Row</th>{cols.map((c) => <th key={c}>{c}</th>)}<th>Check</th></tr></thead>
        <tbody>{raw.slice(0, 50).map((r, i) => { const e = chk?.errors.filter((x) => x.row === i + 2) ?? []; return <tr key={i} className={e.length ? 'neg' : ''}><td className="muted">{i + 2}</td>{cols.map((c) => <td key={c} className="small">{r[c]}</td>)}<td>{e.length ? <Badge t="danger">{e[0].msg}</Badge> : <Badge t="success">OK</Badge>}</td></tr>; })}</tbody></table></div></Card>}
      <div className="callout neutral mt-16"><Info size={16} /><div>For go-live, load in this order: suppliers, customers and items, then opening stock, then opening balances. Customer and supplier balances post to each party's ledger; in the live migration open invoices are loaded one by one so ageing is by invoice. Imports are recorded in the <Link to="/users/audit">audit trail</Link>.</div></div>
    </div>
  );
}

// ---------------- bank statement import ----------------
export function StatementImport({ c, acc, onClose }: { c: CompanyId; acc: string; onClose: () => void }) {
  const s = useERP(); const { run, toast } = useApp(); const inp = useRef<HTMLInputElement>(null);
  const [lines, setLines] = useState<X.StmtLine[] | null>(null); const [errors, setErrors] = useState<string[]>([]); const [name, setName] = useState('');
  const matches = useMemo(() => (lines ? X.matchStatement(s, c, acc, lines) : []), [lines, s.version, c, acc]);
  const matched = matches.filter((m) => m.g); const cur = COMPANIES[c].currency;
  const use = (text: string, n: string) => { const r = X.readStatement(X.parseCSV(text)); setLines(r.lines); setErrors(r.errors); setName(n); };
  const clear = () => { const dates: Record<number, string> = {}; matched.forEach((m) => (dates[m.g!.id] = m.line.d)); if (run('bankClear', { ids: matched.map((m) => m.g!.id), d: s.today, dates }, `${matched.length} posting(s) cleared from the statement`) !== undefined) onClose(); };
  return (
    <Modal title={`Import bank statement · ${acc === '1120' ? 'Operating' : 'Collections'} account · ${COMPANIES[c].short}`} onClose={onClose} size="wide"
      footer={<><button className="btn" onClick={onClose}>Close</button><button className="btn primary" disabled={!matched.length} onClick={clear}>Clear {matched.length} matched posting(s)</button></>}>
      <p className="small" style={{ marginTop: 0 }}>Upload the statement as CSV with <span className="mono">date, description, reference, amount</span> (money in positive, out negative) or separate <span className="mono">debit</span> and <span className="mono">credit</span> columns. Each line is matched to an uncleared posting with the same amount within 10 days, preferring a voucher number in the reference.</p>
      <input ref={inp} type="file" accept=".csv,text/csv" style={{ display: 'none' }} aria-label="Statement file" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) { try { use(await readFile(f), f.name); } catch { toast('The file could not be read', 'error'); } } }} />
      <div className="row wrap"><button className="btn primary" onClick={() => inp.current?.click()}><FileUp size={15} />Choose statement file</button>
        <button className="btn" onClick={() => use(X.sampleStatement(s, c, acc), 'Sample statement')}>Use a sample statement</button>
        <button className="btn ghost" onClick={() => download(`sample-statement-${c}-${acc}.csv`, X.sampleStatement(s, c, acc))}><Download size={14} />Download sample</button>
        {name && <span className="small">{name} · {lines?.length ?? 0} line(s)</span>}</div>
      {errors.length > 0 && <div className="callout danger mt-16"><AlertTriangle size={16} /><div>{errors.slice(0, 6).map((e, i) => <div key={i}>{e}</div>)}</div></div>}
      {lines && lines.length > 0 && <>
        <div className="grid g3 mt-16"><div><div className="xs muted">Statement lines</div><b>{lines.length}</b></div><div><div className="xs muted">Matched</div><b className="pos">{matched.length}</b></div><div><div className="xs muted">Not in the books</div><b className={matched.length < lines.length ? 'neg' : ''}>{lines.length - matched.length}</b></div></div>
        <div className="table-wrap mt-16" style={{ maxHeight: 340, overflow: 'auto' }}><table className="t"><thead><tr><th>Bank date</th><th>Description</th><th>Reference</th><th className="r">Amount ({cur})</th><th>Matched posting</th></tr></thead>
          <tbody>{matches.map((m, i) => <tr key={i}><td>{fmtDate(m.line.d)}</td><td className="small">{m.line.desc}</td><td className="mono small">{m.line.ref}</td><td className={`r num ${m.line.amount < 0 ? 'neg' : ''}`}>{fmtNum(m.line.amount)}</td>
            <td>{m.g ? <span className="row" style={{ gap: 6 }}><Badge t="success">{m.how}</Badge><span className="mono small">{m.g.vn}</span><span className="small muted">{fmtDate(m.g.d)}</span></span> : <Badge t="warning">No posting found</Badge>}</td></tr>)}</tbody></table></div>
        {matched.length < lines.length && <div className="callout neutral mt-16"><Info size={16} /><div>Lines with no posting, such as bank charges, are entered with a <Link to="/new/journal">journal entry</Link> and then matched on the next import.</div></div>}
      </>}
    </Modal>
  );
}

// ---------------- print formats ----------------
export function PrintFormats() {
  const s = useERP(); const { can, run, allowed } = useApp(); const w = can('settings', 'write');
  const [c, setC] = useState<CompanyId>(allowed[0]); const [f, setF] = useState<PrintFormat>(() => X.printFormat(s, allowed[0])); const [prev, setPrev] = useState<Doc | null>(null);
  const pick = (x: CompanyId) => { setC(x); setF(X.printFormat(s, x)); };
  const upd = (p: Partial<PrintFormat>) => setF((o) => ({ ...o, ...p }));
  const last = [...s.docs].reverse().find((d) => d.c === c && d.type === 'Sales Invoice' && !d.isReturn);
  return (
    <Card title="Print formats" sub="Each company prints with its own terms, bank details and footer">
      <Tabs tabs={allowed.map((x) => [x, COMPANIES[x].short] as [CompanyId, string])} value={c} onChange={pick} />
      <div className="grid g2 mt-16">
        <Field label="Bank details on invoices"><input className="input" value={f.bankDetails} disabled={!w} onChange={(e) => upd({ bankDetails: e.target.value })} /></Field>
        <Field label="Footer"><input className="input" value={f.footer} disabled={!w} onChange={(e) => upd({ footer: e.target.value })} /></Field>
      </div>
      <div className="mt-16"><Field label="Terms and conditions"><textarea className="textarea" rows={3} value={f.terms} disabled={!w} onChange={(e) => upd({ terms: e.target.value })} /></Field></div>
      <div className="row wrap mt-16" style={{ gap: 18 }}>
        <label className="check"><input type="checkbox" checked={f.arabic} disabled={!w} onChange={(e) => upd({ arabic: e.target.checked })} />Bilingual English and Arabic labels</label>
        <label className="check"><input type="checkbox" checked={!!f.showQr} disabled={!w || c === 'SA'} onChange={(e) => upd({ showQr: e.target.checked })} />Print the e-invoice QR code{c === 'SA' ? ' (required in KSA)' : ''}</label>
        <label className="check">Title colour <input type="color" value={f.accent} disabled={!w} onChange={(e) => upd({ accent: e.target.value })} aria-label="Title colour" style={{ width: 36, height: 24, padding: 0, border: 0, background: 'none' }} /></label>
      </div>
      <div className="row wrap mt-16">{w && <button className="btn primary" onClick={() => run('printFormat', { c, f: { ...f, showQr: c === 'SA' ? true : f.showQr } }, `${COMPANIES[c].short} print format saved`)}><Save size={14} />Save</button>}
        {w && <button className="btn" onClick={() => setF(X.DEFAULT_PRINT[c])}><RotateCcw size={14} />Defaults</button>}
        <button className="btn" disabled={!last} onClick={() => last && setPrev(last)}><Printer size={14} />Preview on {last?.no ?? 'an invoice'}</button></div>
      {prev && <PrintDoc d={prev} onClose={() => setPrev(null)} fmt={f} />}
    </Card>
  );
}

// ---------------- backup ----------------
export function RestoreBackup() {
  const { confirm, toast, can } = useApp(); const inp = useRef<HTMLInputElement>(null);
  if (!can('settings', 'write')) return null;
  const pick = async (f?: File) => {
    if (!f) return; let text = ''; try { text = await readFile(f); } catch { return toast('The file could not be read', 'error'); }
    if (!(await confirm({ title: 'Restore this backup?', danger: true, confirm: 'Restore', body: `Data in this browser is replaced by ${f.name}. Changes made since that backup are lost unless you download a backup first.` }))) return;
    try { const r = await store.restore(text); toast(`${r.restored} change(s) restored${r.failed ? `, ${r.failed} could not be replayed` : ''}`); } catch (e: any) { toast(e.message, 'error'); }
  };
  return <><input ref={inp} type="file" accept=".json,application/json" style={{ display: 'none' }} aria-label="Backup file" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} /><button className="btn" onClick={() => inp.current?.click()}><Upload size={14} />Restore from backup</button></>;
}
