import React, { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Plus, Lock, Unlock, RefreshCw, Landmark, CheckCheck, Link2 } from 'lucide-react';
import { useApp } from '../app/context';
import { useERP } from '../engine/store';
import { companyCur, Doc, GLRow } from '../engine/core';
import * as R from '../engine/reports';
import { ACCOUNT, COA, COMPANIES, CompanyId, CUSTOMER, SUPPLIER, FX_TO_AED, rateOn, eurToAedOn, COMPANY_IDS } from '../data/masters';
import { addDays, fmtDate, fmtMoney, fmtNum, fmtMonth, monthEnd } from '../lib/format';
import { DataTable, Col } from '../components/DataTable';
import { Badge, Card, CoTag, Empty, Field, Modal, PageHeader, Tabs } from '../components/ui';
import { Combo } from '../components/Combo';
import { customerOpt, supplierOpt } from './DocForm';
import { StatementImport } from './Extras';

const pname = (p?: string) => (p ? CUSTOMER[p]?.name ?? SUPPLIER[p]?.name ?? p : '');
function useCo() { const { scope, allowed } = useApp(); const [c, setC] = useState<CompanyId>(scope === 'ALL' ? allowed[0] : scope); return [scope === 'ALL' ? c : scope, setC, scope === 'ALL'] as const; }
function CoPick({ c, setC, show }: { c: CompanyId; setC: (c: CompanyId) => void; show: boolean }) {
  const { allowed } = useApp(); if (!show) return null;
  return <select className="select sm" style={{ width: 170 }} value={c} onChange={(e) => setC(e.target.value as CompanyId)} aria-label="Company">{allowed.map((x) => <option key={x} value={x}>{COMPANIES[x].short}</option>)}</select>;
}

export function Accounts() {
  const s = useERP(); const { scope, allowed } = useApp(); const nav = useNavigate();
  const b = useMemo(() => R.balances(s, scope, null, s.today, { pcv: true, allowed }), [s, s.version, scope, allowed]);
  const cur = R.scopeCur(scope);
  const groupBal = (code: string): number => COA.filter((a) => a.parent === code).reduce((x, a) => x + (a.isGroup ? groupBal(a.code) : b[a.code] || 0), 0);
  const sign = (root: string) => (root === 'Asset' || root === 'Expense' ? 1 : -1);
  return (
    <div>
      <PageHeader title="Chart of accounts" crumbs={[['Finance & Accounting'], ['Chart of Accounts']]} sub={`One shared chart for all three companies · balances at ${fmtDate(s.today)} in ${cur}`} />
      <Card flush><table className="t"><thead><tr><th>Code</th><th>Account</th><th>Type</th><th>Cash flow class</th><th className="r">Balance ({cur})</th></tr></thead>
        <tbody>{COA.map((a) => { const v = (a.isGroup ? groupBal(a.code) : b[a.code] || 0) * sign(a.root); return (
          <tr key={a.code} className={a.isGroup ? 'sub' : 'click'} onClick={() => !a.isGroup && nav(`/finance/ledger?account=${a.code}`)}>
            <td className="mono" style={{ paddingLeft: a.parent ? (COA.find((x) => x.code === a.parent)?.parent ? 36 : 22) : 12 }}>{a.code}</td><td style={{ fontWeight: a.isGroup ? 700 : 400 }}>{a.name}{a.bank && <Badge t="info" plain>Bank</Badge>}</td><td className="muted">{a.root}</td><td className="muted small">{a.cf ?? ''}</td><td className="r num">{fmtNum(v)}</td></tr>); })}</tbody></table></Card>
    </div>
  );
}

export function Ledger() {
  const s = useERP(); const { scope, allowed, range } = useApp(); const nav = useNavigate(); const [qs, setQs] = useSearchParams();
  const account = qs.get('account') ?? ''; const co = (qs.get('company') as CompanyId) || '';
  const [from, setFrom] = useState(range.from); const [to, setTo] = useState(range.to); const [party, setParty] = useState('');
  const cos = co ? [co] : scope === 'ALL' ? allowed : [scope];
  const rows = useMemo(() => {
    const out: (GLRow & { bal?: number })[] = []; let bal = 0;
    if (account) { for (const g of s.gl) if (cos.includes(g.c) && g.a === account && g.d < from) bal += R.toScope(g.dr - g.cr, g.c, scope); }
    const opening = bal;
    for (const g of s.gl) { if (!cos.includes(g.c) || g.d < from || g.d > to || (account && g.a !== account) || (party && g.party !== party)) continue; bal += R.toScope(g.dr - g.cr, g.c, scope); out.push(account ? { ...g, bal } : g); }
    return { rows: (account || party || out.length < 6000 ? out : out.slice(-6000)).reverse(), opening, closing: bal, dr: out.reduce((a, g) => a + g.dr, 0), cr: out.reduce((a, g) => a + g.cr, 0) };
  }, [s, s.version, account, from, to, party, cos.join()]);
  const set = (k: string, v: string) => { const n = new URLSearchParams(qs); if (v) n.set(k, v); else n.delete(k); setQs(n); };
  const cols: Col<any>[] = [
    { key: 'd', label: 'Date', render: (g) => fmtDate(g.d) }, { key: 'c', label: 'Co.', render: (g) => <CoTag c={g.c} /> },
    { key: 'a', label: 'Account', render: (g) => `${g.a} · ${ACCOUNT[g.a]?.name}`, value: (g) => g.a }, { key: 'vt', label: 'Voucher type' },
    { key: 'vn', label: 'Voucher', render: (g) => <span className="mono">{g.vn}</span> }, { key: 'party', label: 'Party', value: (g) => pname(g.party) },
    { key: 'dr', label: 'Debit', align: 'r', render: (g) => (g.dr ? fmtNum(g.dr) : '') }, { key: 'cr', label: 'Credit', align: 'r', render: (g) => (g.cr ? fmtNum(g.cr) : '') },
    ...(account ? [{ key: 'bal', label: `Balance (${R.scopeCur(scope)})`, align: 'r' as const, render: (g: any) => fmtNum(g.bal) }] : []),
  ];
  return (
    <div>
      <PageHeader title="General ledger" crumbs={[['Finance & Accounting'], ['General Ledger']]} sub={`${rows.rows.length.toLocaleString()} postings · debits ${fmtNum(rows.dr)} · credits ${fmtNum(rows.cr)}${account ? ` · opening ${fmtNum(rows.opening)} · closing ${fmtNum(rows.closing)}` : ''}. Amounts in each company's own currency${account && scope === 'ALL' ? '; running balance in AED' : ''}.`} />
      <Card flush><DataTable rows={rows.rows} cols={cols} onRow={(g) => !g.vn.startsWith('OPEN') && !g.vn.startsWith('PCV') && nav(`/doc/${g.vn}`)} exportName={`general-ledger${account ? '-' + account : ''}`} printable pageSize={25} searchKeys={(g) => `${g.vn} ${g.vt} ${pname(g.party)} ${g.a}`}
        toolbar={<>
          <select className="select sm" style={{ width: 230 }} value={account} onChange={(e) => set('account', e.target.value)} aria-label="Account"><option value="">All accounts</option>{COA.filter((a) => !a.isGroup).map((a) => <option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}</select>
          {scope === 'ALL' && <select className="select sm" style={{ width: 130 }} value={co} onChange={(e) => set('company', e.target.value)} aria-label="Company"><option value="">All companies</option>{allowed.map((c) => <option key={c} value={c}>{COMPANIES[c].short}</option>)}</select>}
          <div style={{ width: 240 }}><Combo small clearable value={party} onChange={setParty} ariaLabel="Party" placeholder="All parties" options={[...Object.values(CUSTOMER).filter((x) => cos.includes(x.company)).map(customerOpt), ...Object.values(SUPPLIER).map(supplierOpt)]} /></div>
          <input type="date" className="input sm" style={{ width: 140 }} value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} aria-label="From" /><input type="date" className="input sm" style={{ width: 140 }} value={to} onChange={(e) => e.target.value && setTo(e.target.value)} aria-label="To" />
        </>} /></Card>
    </div>
  );
}

function AgeingPage({ kind }: { kind: 'Customer' | 'Supplier' }) {
  const s = useERP(); const { scope, allowed, can, canApprove } = useApp(); const nav = useNavigate();
  const [asOf, setAsOf] = useState(s.today);
  const rows = useMemo(() => R.ageing(s, scope, kind, asOf, allowed), [s, s.version, scope, allowed, asOf, kind]);
  const cur = R.scopeCur(scope);
  const tot = rows.reduce((a, r) => ({ notDue: a.notDue + r.notDue, b30: a.b30 + r.b30, b60: a.b60 + r.b60, b90: a.b90 + r.b90, b90p: a.b90p + r.b90p, total: a.total + r.total }), { notDue: 0, b30: 0, b60: 0, b90: 0, b90p: 0, total: 0 });
  const isC = kind === 'Customer';
  return (
    <div>
      <PageHeader title={isC ? 'Accounts receivable' : 'Accounts payable'} crumbs={[['Finance & Accounting'], [isC ? 'Receivables' : 'Payables']]} sub={`Ageing by due date as at ${fmtDate(asOf)} · ${cur}${!isC ? ' · foreign currency bills at booked rate' : ''}`}
        actions={can('finance', 'write') && <button className="btn primary" onClick={() => nav(isC ? '/new/payment-receive' : canApprove('Payment Request') ? '/new/payment-pay' : '/new/payment-request')}><Plus size={15} />{isC ? 'Receive payment' : canApprove('Payment Request') ? 'Pay supplier' : 'Request supplier payment'}</button>} />
      <div className="grid g5 mb-16">{([['Not yet due', tot.notDue], ['1–30 days', tot.b30], ['31–60 days', tot.b60], ['61–90 days', tot.b90], ['Over 90 days', tot.b90p]] as [string, number][]).map(([l, v], i) => <Card key={l}><div className="xs muted">{l}</div><div style={{ fontSize: 18, fontWeight: 700, color: i >= 3 && v > 0 ? 'var(--danger)' : undefined }} className="num">{fmtMoney(v, cur, 0)}</div><div className="xs muted">{tot.total ? ((v / tot.total) * 100).toFixed(1) : 0}% of {fmtMoney(tot.total, '', 0)}</div></Card>)}</div>
      <Card flush><DataTable rows={rows} onRow={(r) => nav(isC ? `/sales/customers/${r.party}` : `/purchase/suppliers/${r.party}`)} exportName={isC ? 'receivables-ageing' : 'payables-ageing'} printable searchKeys={(r) => `${r.party} ${r.name}`}
        toolbar={<input type="date" className="input sm" style={{ width: 150 }} value={asOf} max={s.today} onChange={(e) => e.target.value && setAsOf(e.target.value)} aria-label="As at date" />}
        footer={rows.length ? <tr className="total"><td colSpan={3}>Total</td><td className="r num">{fmtNum(tot.notDue)}</td><td className="r num">{fmtNum(tot.b30)}</td><td className="r num">{fmtNum(tot.b60)}</td><td className="r num">{fmtNum(tot.b90)}</td><td className="r num">{fmtNum(tot.b90p)}</td><td className="r num">{fmtNum(tot.total)}</td>{isC && <td />}</tr> : undefined}
        cols={[{ key: 'name', label: kind, render: (r) => <b style={{ fontWeight: 600 }}>{r.name}</b> }, { key: 'c', label: 'Co.', render: (r) => <CoTag c={r.c} /> }, { key: 'invoices', label: 'Invoices', align: 'r' },
          ...(['notDue', 'b30', 'b60', 'b90', 'b90p'] as const).map((k) => ({ key: k, label: ({ notDue: 'Not due', b30: '1–30', b60: '31–60', b90: '61–90', b90p: '90+' })[k], align: 'r' as const, render: (r: R.AgeRow) => <span className={k === 'b90p' && r[k] > 0 ? 'neg' : ''}>{r[k] ? fmtNum(r[k]) : '—'}</span> })),
          { key: 'total', label: 'Total', align: 'r', render: (r) => <b>{fmtNum(r.total)}</b> },
          ...(isC ? [{ key: 'limit', label: 'Credit limit', align: 'r' as const, render: (r: R.AgeRow) => (r.limit ? fmtNum(r.limit, 0) : '—') }] : [])]} /></Card>
    </div>
  );
}
export const Receivables = () => <AgeingPage kind="Customer" />;
export const Payables = () => <AgeingPage kind="Supplier" />;

export function Reconciliation() {
  const s = useERP(); const { scope, allowed, can, run } = useApp(); const nav = useNavigate();
  const [tab, setTab] = useState<'payments' | 'bank'>('payments');
  // unallocated customer receipts
  const unalloc = useMemo(() => s.docs.filter((d) => d.type === 'Payment Entry' && d.payType === 'Receive' && allowed.includes(d.c) && (scope === 'ALL' || d.c === scope)).map((d) => ({ d, left: Math.round((d.grand - (d.refs ?? []).reduce((a, r) => a + r.amount, 0)) * 100) / 100 })).filter((x) => x.left > 0.01), [s, s.version, scope, allowed]);
  const [pick, setPick] = useState<{ pe: Doc; left: number } | null>(null);
  return (
    <div>
      <PageHeader title="Reconciliation" crumbs={[['Finance & Accounting'], ['Payment Reconciliation']]} sub="Match advances to invoices, and tick off bank postings against the bank statement." />
      <Tabs value={tab} onChange={setTab} tabs={[['payments', `Unallocated receipts (${unalloc.length})`], ['bank', 'Bank reconciliation']]} />
      {tab === 'payments' ? <Card flush>{unalloc.length ? <table className="t"><thead><tr><th>Receipt</th><th>Co.</th><th>Customer</th><th>Date</th><th className="r">Received</th><th className="r">Unallocated</th><th className="r">Open invoices</th><th /></tr></thead>
        <tbody>{unalloc.map(({ d, left }) => { const open = R.openInvoices(s, d.c, d.party!, 'Customer'); return <tr key={d.no}><td className="mono link" onClick={() => nav(`/doc/${d.no}`)} style={{ cursor: 'pointer' }}>{d.no}</td><td><CoTag c={d.c} /></td><td>{pname(d.party)}</td><td>{fmtDate(d.d)}</td><td className="r num">{fmtNum(d.grand)}</td><td className="r num"><b>{fmtNum(left)}</b></td><td className="r num">{open.length}</td><td>{can('finance', 'write') && open.length > 0 && <button className="btn sm" onClick={() => setPick({ pe: d, left })}><Link2 size={13} />Allocate</button>}</td></tr>; })}</tbody></table>
        : <Empty title="All receipts are allocated" />}</Card> : <BankReco />}
      {pick && <AllocateModal pe={pick.pe} left={pick.left} onClose={() => setPick(null)} />}
    </div>
  );
}
function AllocateModal({ pe, left, onClose }: { pe: Doc; left: number; onClose: () => void }) {
  const s = useERP(); const { run } = useApp(); const open = R.openInvoices(s, pe.c, pe.party!, 'Customer');
  const [inv, setInv] = useState(open[0]?.no ?? ''); const sel = s.idx.get(inv); const [amt, setAmt] = useState<number>(Math.min(left, open[0]?.outstanding ?? 0));
  return <Modal title={`Allocate ${pe.no}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={() => run('reconcile', { pe: pe.no, inv, amount: amt }, `Allocated ${fmtNum(amt)} to ${inv}`) !== undefined && onClose()}>Allocate</button></>}>
    <p className="small muted" style={{ marginTop: 0 }}>{fmtNum(left)} {pe.cur} of this receipt is not matched to any invoice. Allocation does not create new ledger entries; it only clears the invoice.</p>
    <Field label="Invoice"><select className="select" value={inv} onChange={(e) => { setInv(e.target.value); setAmt(Math.min(left, s.idx.get(e.target.value)?.outstanding ?? 0)); }}>{open.map((i) => <option key={i.no} value={i.no}>{i.no} · due {fmtDate(i.due)} · {fmtNum(i.outstanding!)} outstanding</option>)}</select></Field>
    <div className="mt-16"><Field label={`Amount (max ${fmtNum(Math.min(left, sel?.outstanding ?? 0))})`}><input className="input num" type="number" min={0} value={amt} onChange={(e) => setAmt(Number(e.target.value))} /></Field></div>
  </Modal>;
}
function BankReco() {
  const s = useERP(); const { can, run } = useApp(); const [c, setC, show] = useCo(); const [acc, setAcc] = useState('1120'); const [sel, setSel] = useState<number[]>([]); const [stmt, setStmt] = useState(s.today); const [imp, setImp] = useState(false);
  const cut = '2026-11-01'; // statements up to October are reconciled in the seed data
  const rows = s.gl.filter((g) => g.c === c && g.a === acc && g.d >= cut).slice().reverse();
  const book = R.balanceAt(s, c, [acc], s.today);
  const uncleared = rows.filter((g) => !s.bankCleared[g.id]); const unclearedNet = uncleared.reduce((a, g) => a + g.dr - g.cr, 0);
  return <Card flush title="Bank reconciliation" sub={`Postings since ${fmtDate(cut)}. Earlier months are already reconciled.`} actions={<><CoPick c={c} setC={(x) => { setC(x); setSel([]); }} show={show} /><select className="select sm" style={{ width: 210 }} value={acc} onChange={(e) => { setAcc(e.target.value); setSel([]); }} aria-label="Bank account"><option value="1120">1120 · Main Operating Bank</option><option value="1130">1130 · Collections Bank</option></select></>}>
    <div className="grid g4 card-b"><div><div className="xs muted">Book balance</div><b className="num">{fmtMoney(book, companyCur(c))}</b></div><div><div className="xs muted">Uncleared items</div><b className="num">{uncleared.length} · {fmtNum(unclearedNet)}</b></div><div><div className="xs muted">Expected statement balance</div><b className="num">{fmtMoney(book - unclearedNet, companyCur(c))}</b></div>
      <div className="row">{can('finance', 'write') && <><input type="date" className="input sm" value={stmt} max={s.today} onChange={(e) => setStmt(e.target.value)} aria-label="Statement date" style={{ width: 140 }} /><button className="btn sm primary" disabled={!sel.length} onClick={() => { if (run('bankClear', { ids: sel, d: stmt }, `${sel.length} postings marked as cleared`) !== undefined) setSel([]); }}><CheckCheck size={14} />Clear {sel.length}</button><button className="btn sm" onClick={() => setImp(true)}>Import statement</button></>}</div></div>
    {imp && <StatementImport c={c} acc={acc} onClose={() => { setImp(false); setSel([]); }} />}
    <div className="table-wrap" style={{ maxHeight: 520, overflowY: 'auto' }}><table className="t"><thead><tr><th style={{ width: 34 }} /><th>Date</th><th>Voucher</th><th>Type</th><th className="r">Deposit</th><th className="r">Withdrawal</th><th>Cleared</th></tr></thead>
      <tbody>{rows.map((g) => { const cl = s.bankCleared[g.id]; return <tr key={g.id}><td>{!cl && can('finance', 'write') && <input type="checkbox" checked={sel.includes(g.id)} onChange={(e) => setSel(e.target.checked ? [...sel, g.id] : sel.filter((x) => x !== g.id))} aria-label={`Select ${g.vn}`} />}</td><td>{fmtDate(g.d)}</td><td className="mono">{g.vn}</td><td>{g.vt}{g.party ? ` · ${pname(g.party)}` : ''}</td><td className="r num">{g.dr ? fmtNum(g.dr) : ''}</td><td className="r num">{g.cr ? fmtNum(g.cr) : ''}</td><td>{cl ? <span className="row" style={{ gap: 6 }}><Badge t="success">{fmtDate(cl)}</Badge>{can('finance', 'write') && <button className="btn ghost sm" onClick={() => run('bankClear', { ids: [g.id], d: cl, undo: true }, 'Clearing undone')}>Undo</button>}</span> : <Badge t="warning">Uncleared</Badge>}</td></tr>; })}</tbody></table></div>
  </Card>;
}

export function Banks() {
  const s = useERP(); const { scope, allowed } = useApp(); const nav = useNavigate();
  const cos = scope === 'ALL' ? allowed : [scope];
  return (
    <div>
      <PageHeader title="Banking" crumbs={[['Finance & Accounting'], ['Banking']]} sub="Cash and bank balances per company. Click an account to see its ledger." />
      <div className="grid g3">{cos.flatMap((c) => ['1110', '1120', '1130'].map((a) => { const bal = R.balanceAt(s, c, [a], s.today); const last30 = s.gl.filter((g) => g.c === c && g.a === a && g.d > addDays(s.today, -30)); return (
        <button key={c + a} className="card kpi" onClick={() => nav(`/finance/ledger?account=${a}&company=${c}`)}>
          <div className="k-top"><span className="k-ic"><Landmark size={15} /></span><span className="grow" style={{ color: 'var(--text)', fontWeight: 600 }}>{a === '1110' ? 'Cash in hand' : a === '1120' ? `${COMPANIES[c].bank} · Operating` : `${COMPANIES[c].bank} · Collections`}</span><CoTag c={c} /></div>
          <div className="k-val">{fmtMoney(bal, COMPANIES[c].currency)}</div>
          <div className="k-foot">Last 30 days: in {fmtNum(last30.reduce((x, g) => x + g.dr, 0), 0)} · out {fmtNum(last30.reduce((x, g) => x + g.cr, 0), 0)}</div>
        </button>); }))}</div>
    </div>
  );
}

export function Cheques() {
  const s = useERP(); const { scope, allowed, can, run, confirm } = useApp(); const nav = useNavigate(); const [st, setSt] = useState('In Hand');
  const rows = s.cheques.filter((c) => allowed.includes(c.c) && (scope === 'ALL' || c.c === scope) && (!st || c.status === st)).slice().reverse();
  const counts = (x: string) => s.cheques.filter((c) => allowed.includes(c.c) && (scope === 'ALL' || c.c === scope) && c.status === x).length;
  const act = async (id: string, action: 'Deposit' | 'Clear' | 'Bounce') => {
    const ch = s.cheques.find((x) => x.id === id)!;
    const ok = await confirm({ title: `${action} cheque ${ch.no}?`, danger: action === 'Bounce', confirm: action, body: action === 'Deposit' ? 'The cheque moves to Deposited. Nothing posts until it clears.' : action === 'Clear' ? `A payment entry for ${fmtMoney(ch.amount, COMPANIES[ch.c].currency)} posts to the collections bank and is allocated to ${ch.invoice ?? 'the oldest open invoice'}.` : 'The invoice stays outstanding and the customer is flagged for follow-up.' });
    if (ok) run('cheque', { id, action }, `Cheque ${ch.no} ${action === 'Deposit' ? 'deposited' : action === 'Clear' ? 'cleared' : 'marked as bounced'}`);
  };
  return (
    <div>
      <PageHeader title="Cheques & post-dated cheques" crumbs={[['Finance & Accounting'], ['Cheques & PDC']]} sub="Gulf customers often pay by post-dated cheque. Track each one from receipt to deposit and clearing."
        actions={can('finance', 'write') && <button className="btn primary" onClick={() => nav('/new/payment-receive')}><Plus size={15} />Record cheque</button>} />
      <div className="seg mb-16">{['In Hand', 'Deposited', 'Cleared', 'Bounced', ''].map((x) => <button key={x} className={st === x ? 'on' : ''} onClick={() => setSt(x)}>{x || 'All'} ({x ? counts(x) : s.cheques.filter((c) => allowed.includes(c.c) && (scope === 'ALL' || c.c === scope)).length})</button>)}</div>
      <Card flush><DataTable rows={rows} exportName="cheques" searchKeys={(c) => `${c.no} ${pname(c.party)} ${c.bank} ${c.invoice ?? ''}`}
        cols={[{ key: 'no', label: 'Cheque no.', render: (c) => <span className="mono">{c.no}</span> }, { key: 'c', label: 'Co.', render: (c) => <CoTag c={c.c} /> }, { key: 'party', label: 'Customer', value: (c) => pname(c.party) }, { key: 'bank', label: 'Bank' }, { key: 'received', label: 'Received', render: (c) => fmtDate(c.received) },
          { key: 'chequeDate', label: 'Cheque date', render: (c) => <span className={c.status === 'In Hand' && c.chequeDate <= s.today ? 'neg' : ''}>{fmtDate(c.chequeDate)}</span> }, { key: 'amount', label: 'Amount', align: 'r', render: (c) => fmtMoney(c.amount, COMPANIES[c.c].currency) }, { key: 'invoice', label: 'Against', render: (c) => (c.invoice ? <span className="mono xs">{c.invoice}</span> : '') }, { key: 'status', label: 'Status', render: (c) => <Badge>{c.status}</Badge> },
          { key: 'act', label: '', sortable: false, csv: false, render: (c) => can('finance', 'write') && <span className="row" style={{ gap: 4 }}>{c.status === 'In Hand' && <button className="btn sm" disabled={c.chequeDate > s.today} title={c.chequeDate > s.today ? 'Cannot deposit before the cheque date' : undefined} onClick={() => act(c.id, 'Deposit')}>Deposit</button>}{c.status === 'Deposited' && <><button className="btn sm primary" onClick={() => act(c.id, 'Clear')}>Clear</button><button className="btn sm danger" onClick={() => act(c.id, 'Bounce')}>Bounce</button></>}{c.pe && <button className="btn ghost sm" onClick={() => nav(`/doc/${c.pe}`)}>{c.pe}</button>}</span> }]} /></Card>
    </div>
  );
}

export function Currency() {
  const s = useERP(); const { can, run, confirm, allowed } = useApp(); const nav = useNavigate();
  const fx = s.docs.filter((d) => d.type === 'Purchase Invoice' && d.cur !== companyCur(d.c) && (d.outstanding ?? 0) > 0.01 && allowed.includes(d.c));
  const months = ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12'];
  const reval = async (c: CompanyId) => { if (await confirm({ title: `Revalue ${COMPANIES[c].short} foreign payables?`, body: `Open USD and EUR bills are restated at ${fmtDate(s.today)} demo rates. The difference posts to 6900 Exchange Gain / Loss.` })) { const r = run<Doc>('revalue', { c, d: s.today }, (x) => `${x.no} posted`); if (r) nav(`/doc/${r.no}`); } };
  return (
    <div>
      <PageHeader title="Multi-currency" crumbs={[['Finance & Accounting'], ['Multi-Currency']]} sub="Each company keeps its books in its own currency. Imports are billed in USD and EUR; realised and unrealised exchange differences post automatically." />
      <div className="grid g2 mb-16">
        <Card title="Demo exchange rates" sub="Value of 1 unit in AED. Fixed demo rates, not live market data."><table className="t"><thead><tr><th>Currency</th><th className="r">AED</th><th>Used for</th></tr></thead><tbody>
          <tr><td>SAR</td><td className="r num">{FX_TO_AED.SAR}</td><td className="small muted">KSA consolidation</td></tr><tr><td>QAR</td><td className="r num">{FX_TO_AED.QAR}</td><td className="small muted">Qatar consolidation</td></tr><tr><td>USD</td><td className="r num">{FX_TO_AED.USD}</td><td className="small muted">Imports from China and Taiwan (pegged)</td></tr><tr><td>EUR</td><td className="r num">{eurToAedOn(s.today).toFixed(4)}</td><td className="small muted">Imports from Germany (moves monthly)</td></tr></tbody></table></Card>
        <Card title="EUR / AED, last six months" flush><table className="t"><thead><tr>{months.map((m) => <th key={m} className="r">{fmtMonth(m)}</th>)}</tr></thead><tbody><tr>{months.map((m) => <td key={m} className="r num">{eurToAedOn(m + '-15').toFixed(4)}</td>)}</tr></tbody></table>
          <div className="card-b small muted">Bills booked in one month and paid in another produce a realised gain or loss. Month-end revaluation restates what is still unpaid.</div></Card>
      </div>
      <Card title="Open foreign currency bills" flush actions={can('finance', 'write') && <span className="row">{allowed.filter((c) => fx.some((d) => d.c === c)).map((c) => <button key={c} className="btn sm primary" onClick={() => reval(c)}><RefreshCw size={13} />Revalue {COMPANIES[c].short}</button>)}</span>}>
        <DataTable rows={fx} onRow={(d) => nav(`/doc/${d.no}`)} exportName="foreign-currency-bills"
          cols={[{ key: 'no', label: 'Bill', render: (d) => <span className="mono">{d.no}</span> }, { key: 'c', label: 'Co.', render: (d) => <CoTag c={d.c} /> }, { key: 'party', label: 'Supplier', value: (d) => pname(d.party) }, { key: 'cur', label: 'Cur.' }, { key: 'outstanding', label: 'Outstanding', align: 'r', render: (d) => fmtNum(d.outstanding!) },
            { key: 'booked', label: 'Booked value', align: 'r', render: (d) => fmtNum(d.outstandingBase!), value: (d) => d.outstandingBase! }, { key: 'now', label: 'At today’s rate', align: 'r', render: (d) => fmtNum(d.outstanding! * rateOn(d.cur, companyCur(d.c), s.today)), value: (d) => d.outstanding! * rateOn(d.cur, companyCur(d.c), s.today) },
            { key: 'diff', label: 'Unrealised gain (+) / loss (−)', align: 'r', render: (d) => { const v = d.outstandingBase! - d.outstanding! * rateOn(d.cur, companyCur(d.c), s.today); return <span className={v >= 0 ? 'pos' : 'neg'}>{fmtNum(v)}</span>; }, value: (d) => d.outstandingBase! - d.outstanding! * rateOn(d.cur, companyCur(d.c), s.today) }]} />
      </Card>
    </div>
  );
}

export function Periods() {
  const s = useERP(); const { can, run, confirm, allowed } = useApp();
  const months: string[] = []; for (let d = '2025-01-01'; d <= s.today; d = addDays(monthEnd(d), 1)) months.push(d.slice(0, 7));
  const toggle = async (c: CompanyId, m: string, closed: boolean) => {
    if (await confirm({ title: `${closed ? 'Close' : 'Reopen'} ${fmtMonth(m)} for ${COMPANIES[c].short}?`, danger: !closed, body: closed ? 'No document can be posted, changed or cancelled with a date in this month once it is closed.' : 'Reopening allows back-dated postings. Finance Managers normally keep closed periods frozen.' }))
      run('period', { c, month: m, closed }, `${fmtMonth(m)} ${closed ? 'closed' : 'reopened'} for ${COMPANIES[c].short}`);
  };
  return (
    <div>
      <PageHeader title="Accounting periods" crumbs={[['Finance & Accounting'], ['Accounting Periods']]} sub="Closing a month freezes its postings. FY 2025 was closed with a period closing voucher that moved the year's profit to retained earnings." />
      <Card flush><div className="table-wrap"><table className="t"><thead><tr><th>Month</th>{allowed.map((c) => <th key={c}><CoTag c={c} /> {COMPANIES[c].short}</th>)}</tr></thead>
        <tbody>{months.slice().reverse().map((m) => <tr key={m}><td><b>{fmtMonth(m)}</b></td>{allowed.map((c) => { const cl = s.closedPeriods[`${c}|${m}`]; return <td key={c}><span className="row" style={{ gap: 8 }}>{cl ? <Badge t="danger"><Lock size={11} />Closed</Badge> : <Badge t="success">Open</Badge>}<span className="xs muted hide-sm">{cl ? `by ${cl.by}, ${fmtDate(cl.on)}` : ''}</span>{can('finance', 'write') && <button className="btn ghost sm" onClick={() => toggle(c, m, !cl)}>{cl ? <><Unlock size={13} />Reopen</> : <><Lock size={13} />Close</>}</button>}</span></td>; })}</tr>)}</tbody></table></div></Card>
    </div>
  );
}
