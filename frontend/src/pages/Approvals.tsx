import React, { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Check, X, Undo2, ExternalLink, ShieldCheck } from 'lucide-react';
import { useApp } from '../app/context';
import { useERP } from '../engine/store';
import { Approval, companyCur } from '../engine/core';
import { ACCOUNT, APPROVAL_KINDS, ITEM } from '../data/masters';
import { fmtDate, fmtMoney, fmtNum } from '../lib/format';
import * as H from '../engine/hr';
const amt = (a: Approval, d?: number) => (a.cur === 'days' ? `${a.amount} day${a.amount === 1 ? '' : 's'}` : fmtMoney(a.amount, a.cur, d));
import { Badge, Card, CoTag, Empty, PageHeader, Field } from '../components/ui';

export function Approvals() {
  const s = useERP(); const { allowed, canApprove, run, confirm, user, role } = useApp(); const nav = useNavigate(); const [qs, setQs] = useSearchParams();
  const [st, setSt] = useState<string>('Pending'); const [kind, setKind] = useState('');
  const list = useMemo(() => s.approvals.filter((a) => allowed.includes(a.c) && (!st || a.status === st) && (!kind || a.kind === kind)), [s, s.version, allowed, st, kind]);
  const sel = s.approvals.find((a) => a.id === qs.get('id') && allowed.includes(a.c)) ?? list[0];
  const [comment, setComment] = useState('');
  const counts = (x: string) => s.approvals.filter((a) => allowed.includes(a.c) && a.status === x).length;
  const doc = sel ? s.idx.get(sel.docNo) : undefined; const hrRec = sel ? H.findRec(s, sel.docNo) : undefined;
  const mine = sel && canApprove(sel.kind) && allowed.includes(sel.c);
  const self = sel && sel.requester === user?.name && role?.name !== 'Super Admin';
  const decide = async (action: 'Approve' | 'Reject' | 'Return') => {
    if (!sel) return;
    if (action !== 'Approve' && !comment.trim()) return;
    const effect = { 'Sales Order': 'The order is released for delivery.', 'Purchase Order': 'The order can be received.', 'Journal Entry': 'The journal posts to the ledger.', 'Stock Adjustment': 'Stock and the stock adjustment account are updated.', 'Payment Request': 'A payment entry is posted from the bank and allocated to the bills.', 'Leave Request': 'The leave is approved and shows in attendance.', 'Expense Claim': 'The expense and VAT post to the ledger and the amount is reimbursed with the next payrun.', 'Cash Advance / Loan': 'The request can be paid with a cash advance / loan voucher and is recovered through payroll.' }[sel.kind];
    if (!(await confirm({ title: `${action === 'Return' ? 'Return' : action} ${sel.docNo}?`, danger: action === 'Reject', confirm: action === 'Return' ? 'Return for revision' : action, body: action === 'Approve' ? effect : action === 'Reject' ? 'The document is closed and cannot be resubmitted.' : 'The requester can edit and resubmit it.' }))) return;
    if (run('decide', { id: sel.id, action, comment: comment.trim() || undefined }, `${sel.docNo} ${action === 'Return' ? 'returned for revision' : action === 'Reject' ? 'rejected' : 'approved'}`)) setComment('');
  };
  return (
    <div>
      <PageHeader title="Workflow & approvals" crumbs={[['Workflow & Approvals']]} sub="Sales orders over credit limit, large purchase orders, supplier payments, manual journals and stock count adjustments wait here for the right role." />
      <div className="row wrap mb-16">
        <div className="seg">{['Pending', 'Approved', 'Rejected', 'Returned for Revision', ''].map((x) => <button key={x} className={st === x ? 'on' : ''} onClick={() => { setSt(x); setQs({}); }}>{x === 'Returned for Revision' ? 'Returned' : x || 'All'} ({x ? counts(x) : s.approvals.filter((a) => allowed.includes(a.c)).length})</button>)}</div>
        <select className="select sm" style={{ width: 200 }} value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Approval type"><option value="">All types</option>{APPROVAL_KINDS.map((k) => <option key={k}>{k}</option>)}</select>
        <span className="small muted"><ShieldCheck size={14} style={{ verticalAlign: -2 }} /> You can approve: {role?.approve.length ? role.approve.join(', ') : 'nothing (view only)'}</span>
      </div>
      <div className="grid" style={{ gridTemplateColumns: 'minmax(0,1.1fr) minmax(0,1.6fr)' }}>
        <Card flush>
          {list.map((a) => <div key={a.id} className="list-row click" style={a.id === sel?.id ? { background: 'var(--primary-soft)' } : undefined} onClick={() => setQs({ id: a.id })}>
            <CoTag c={a.c} /><div className="col grow" style={{ gap: 1, minWidth: 0 }}><b style={{ fontWeight: 600 }}>{a.kind} · <span className="mono">{a.docNo}</span></b><span className="xs muted" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.summary.split(' · ').slice(1).join(' · ') || a.reason}</span><span className="xs faint">{a.requester} · {fmtDate(a.submitted)}</span></div>
            <div className="col" style={{ alignItems: 'flex-end', gap: 3 }}><span className="num small">{amt(a, 0)}</span><Badge>{a.status === 'Returned for Revision' ? 'Returned' : a.status}</Badge></div></div>)}
          {!list.length && <Empty title="Nothing here" body="No approvals match these filters." />}
        </Card>
        {sel && (doc || hrRec) ? (
          <Card title={<span className="row">{sel.kind} <span className="mono">{sel.docNo}</span> <Badge>{sel.status}</Badge></span>} sub={`${sel.id} · submitted by ${sel.requester} on ${fmtDate(sel.submitted)}`} actions={<button className="btn sm" onClick={() => nav(doc ? `/doc/${doc.no}` : H.hrLink(s, sel.docNo) ?? '/hr')}><ExternalLink size={13} />Open document</button>}>
            <div className="callout warning mb-16">{sel.reason}</div>
            <dl className="dl mb-16"><dt>Amount</dt><dd className="num">{amt(sel)}</dd><dt>Company</dt><dd><CoTag c={sel.c} /></dd>{doc?.party && <><dt>Party</dt><dd>{sel.summary.split(' · ')[1]}</dd></>}{doc?.title && <><dt>Title</dt><dd>{doc.title}</dd></>}{doc?.wh && <><dt>Warehouse</dt><dd>{doc.wh}</dd></>}{hrRec && <HRDetail s={s} no={sel.docNo} />}</dl>
            {doc?.lines && <table className="t mb-16"><thead><tr><th>Item</th><th className="r">Qty</th><th className="r">{sel.kind === 'Stock Adjustment' ? 'Difference' : 'Amount'}</th></tr></thead><tbody>{doc.lines.slice(0, 8).map((l, i) => <tr key={i}><td>{ITEM[l.item]?.name}</td><td className="r num">{sel.kind === 'Stock Adjustment' ? `${l.counted} counted` : l.qty}</td><td className="r num">{sel.kind === 'Stock Adjustment' ? `${l.diff! > 0 ? '+' : ''}${l.diff} (${fmtNum(l.amount)})` : fmtNum(l.amount)}</td></tr>)}</tbody></table>}
            {doc?.je && <table className="t mb-16"><thead><tr><th>Account</th><th className="r">Debit</th><th className="r">Credit</th></tr></thead><tbody>{doc.je.map((l, i) => <tr key={i}><td><span className="mono">{l.a}</span> · {ACCOUNT[l.a]?.name}</td><td className="r num">{l.dr ? fmtNum(l.dr) : ''}</td><td className="r num">{l.cr ? fmtNum(l.cr) : ''}</td></tr>)}</tbody></table>}
            {doc?.refs && <table className="t mb-16"><thead><tr><th>Bill</th><th className="r">Amount</th></tr></thead><tbody>{doc.refs.map((r) => <tr key={r.no}><td className="mono">{r.no}</td><td className="r num">{fmtNum(r.amount)}</td></tr>)}</tbody></table>}
            <div className="small muted" style={{ fontWeight: 600, marginBottom: 8 }}>History</div>
            <div className="timeline mb-16">{sel.history.map((h, i) => <div key={i} className="ti"><span className="td" style={{ background: /Reject/.test(h.action) ? 'var(--danger)' : /Approve/.test(h.action) ? 'var(--success)' : /Return/.test(h.action) ? 'var(--warning)' : undefined }} /><div><b>{h.action}</b> · {h.user}<div className="xs muted">{fmtDate(h.at)}</div>{h.comment && <div className="small">“{h.comment}”</div>}</div></div>)}</div>
            {sel.status === 'Pending' && (mine ? (self ? <div className="callout neutral">You submitted this request. Another approver must decide it (segregation of duties).</div> : <>
              <Field label="Comment" hint="Required when rejecting or returning"><textarea className="textarea" rows={2} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Reason or instructions" /></Field>
              <div className="row mt-16"><button className="btn success" onClick={() => decide('Approve')}><Check size={15} />Approve</button><button className="btn" disabled={!comment.trim()} onClick={() => decide('Return')}><Undo2 size={15} />Return for revision</button><button className="btn danger" disabled={!comment.trim()} onClick={() => decide('Reject')}><X size={15} />Reject</button></div>
            </>) : <div className="callout neutral">Your role ({role?.name}) cannot approve {sel.kind.toLowerCase()}s. It is waiting for {({ 'Sales Order': 'a Sales Manager', 'Purchase Order': 'a Purchase Manager', 'Payment Request': 'a Finance Manager', 'Journal Entry': 'a Finance Manager', 'Stock Adjustment': 'an Inventory Manager', 'Leave Request': 'an HR Manager', 'Expense Claim': 'an HR Manager', 'Cash Advance / Loan': 'an HR Manager' } as any)[sel.kind]}.</div>)}
          </Card>
        ) : <Card><Empty title="Select an approval" /></Card>}
      </div>
    </div>
  );
}

/** Details of an HR request shown in the approval panel. */
function HRDetail({ s, no }: { s: ReturnType<typeof useERP>; no: string }) {
  const r = H.findRec(s, no)!; const e = H.emp(s, r.emp); const c = e?.c ?? r.c;
  const rows: [string, React.ReactNode][] = [['Employee', e ? `${e.name} (${e.id}), ${e.designation}` : r.emp]];
  if ('type' in r) { const b = e ? H.leaveBalance(s, e, r.from.slice(0, 4)).find((x) => x.type === r.type) : undefined; rows.push(['Leave', `${r.type}, ${fmtDate(r.from)} to ${fmtDate(r.to)}`], ['Reason', r.reason], ['Balance', b && r.type !== 'Unpaid' ? `${b.allowance} allowance, ${b.taken} taken, ${b.pending} pending, ${b.balance} ${r.status === 'Pending' ? 'after this request' : 'remaining'}` : 'Unpaid leave: deducted from pay']); }
  else if ('category' in r) rows.push(['Expense', `${r.category}, paid ${fmtDate(r.d)}`], ['Description', r.desc], ['Amount', `${fmtNum(r.net)} + VAT ${fmtNum(r.vat)} = ${fmtMoney(r.total, companyCur(c))}`]);
  else rows.push(['Request', `${r.kind}, ${r.instalments} instalment(s) from ${r.startYm}`], ['Schedule', r.schedule.map((x) => `${x.ym}: ${fmtNum(x.amount)}`).join(' · ')], ['Reason', r.reason], ['Other open advances & loans', fmtNum(s.hr.loans.filter((l) => l.emp === r.emp && l.no !== r.no && l.status === 'Disbursed').reduce((a, l) => a + H.outstanding(l), 0))]);
  return <>{rows.map(([k, v]) => <React.Fragment key={k}><dt>{k}</dt><dd>{v}</dd></React.Fragment>)}</>;
}
