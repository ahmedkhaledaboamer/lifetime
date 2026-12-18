// Payroll screens: payruns, payrun detail with payslips, WPS file and postings, the HR dashboard,
// HR reports, the employee activity log and employee self-service.
import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Plus, Printer, RefreshCw, Send, Banknote, Download, X, Users2, CalendarClock, GitPullRequestArrow, Wallet, Plane, Receipt, HandCoins } from 'lucide-react';
import { useERP } from '../engine/store';
import * as H from '../engine/hr';
import { State } from '../engine/core';
import { ACCOUNT, COMPANIES, CompanyId, FX_TO_AED, COST_CENTRE } from '../data/masters';
import { Employee, Payrun, Slip, SOCIAL, LEAVE_TYPES } from '../data/hr';
import { addDays, addMonths, download, fmtDate, fmtMoney, fmtMonth, fmtNum, fmtCompact, monthEnd, r2, toCSV } from '../lib/format';
import { Badge, Card, CoTag, Empty, Field, Modal, PageHeader, Tabs, Seg, Progress } from '../components/ui';
import { Combo } from '../components/Combo';
import { DataTable, Col } from '../components/DataTable';
import { ComboChart, Donut, Legend } from '../components/Charts';
import { useRP } from '../components/ReportCharts';
import { useHR, cur, thisYm, MonthPick, CASH, ename, empCols, EmpCell, LeaveBalanceTable, LeaveTable, ClaimTable, LoanTable, LeaveModal, ClaimModal, LoanModal, empOptions, EmpMonth } from './HR';

const groupName = (s: State, id: string) => (id ? s.hr.groups.find((g) => g.id === id)?.name ?? id : 'All groups');
const toAED = (v: number, c: CompanyId) => v * FX_TO_AED[COMPANIES[c].currency];

// ---------------- payruns ----------------
export function PayrollList() {
  const { s, cos, w, run } = useHR(); const nav = useNavigate(); const [qs] = useSearchParams(); const [add, setAdd] = useState(qs.get('new') === '1' && w);
  const rows = s.hr.payruns.filter((r) => cos.includes(r.c)).sort((a, b) => b.ym.localeCompare(a.ym) || a.c.localeCompare(b.c));
  const cols: Col<Payrun>[] = [
    { key: 'no', label: 'Payrun', render: (r) => <span className="mono">{r.no}</span>, value: (r) => r.no }, { key: 'c', label: 'Co.', render: (r) => <CoTag c={r.c} />, value: (r) => r.c },
    { key: 'ym', label: 'Month', render: (r) => fmtMonth(r.ym), value: (r) => r.ym }, { key: 'g', label: 'Payroll group', value: (r) => groupName(s, r.group) },
    { key: 'n', label: 'Employees', align: 'r', value: (r) => r.slips.length }, { key: 'gr', label: 'Gross pay', align: 'r', render: (r) => fmtMoney(H.runTotals(r).gross, cur(r.c), 0), value: (r) => H.runTotals(r).gross },
    { key: 'net', label: 'Net pay', align: 'r', render: (r) => fmtMoney(H.runTotals(r).net, cur(r.c), 0), value: (r) => H.runTotals(r).net },
    { key: 'cost', label: 'Employer cost', align: 'r', render: (r) => fmtMoney(H.runTotals(r).cost, cur(r.c), 0), value: (r) => H.runTotals(r).cost },
    { key: 'd', label: 'Posting date', render: (r) => fmtDate(r.d), value: (r) => r.d }, { key: 'st', label: 'Status', render: (r) => <Badge>{r.status}</Badge>, value: (r) => r.status },
  ];
  return <div><PageHeader title="Payroll" crumbs={[['HR & Payroll'], ['Payroll']]} sub="Monthly payruns by company and payroll group. A payrun takes attendance, leave, overtime, production wages, additional payments, deductions, loan instalments and approved claims, posts salaries by cost centre, and pays through WPS." actions={w && <button className="btn primary" onClick={() => setAdd(true)}><Plus size={15} />New payrun</button>} />
    <Card flush><DataTable rows={rows} cols={cols} onRow={(r) => nav(`/hr/payroll/${r.no}`)} exportName="payruns" placeholder="Search payrun, month…" searchKeys={(r) => `${r.no} ${r.ym} ${r.status}`} /></Card>
    {add && <PayrunModal onClose={() => setAdd(false)} onSave={(p) => { const r = run<Payrun>('createPayrun', p, (x) => `${x.no} created with ${x.slips.length} employees`); if (r) nav(`/hr/payroll/${r.no}`); }} />}</div>;
}
function PayrunModal({ onClose, onSave }: { onClose: () => void; onSave: (p: any) => void }) {
  const { s, cos } = useHR(); const [c, setC] = useState<CompanyId>(cos[0]); const [ym, setYm] = useState(thisYm(s)); const [group, setGroup] = useState(''); const [d, setD] = useState(s.today < `${thisYm(s)}-25` ? s.today : `${thisYm(s)}-25`);
  const emps = s.hr.employees.filter((e) => H.inRun(s, e, c, ym, group)); const done = emps.filter((e) => s.hr.payruns.some((r) => r.ym === ym && r.status !== 'Cancelled' && r.slips.some((x) => x.emp === e.id)));
  return <Modal title="New payrun" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={() => onSave({ c, ym, group, d })}>Create draft</button></>}>
    <div className="grid g2"><Field label="Company"><select className="select" value={c} onChange={(e) => { setC(e.target.value as CompanyId); setGroup(''); }}>{cos.map((x) => <option key={x} value={x}>{COMPANIES[x].short}</option>)}</select></Field>
      <Field label="Payroll month"><MonthPick value={ym} onChange={(v) => { setYm(v); setD(v === thisYm(s) ? (s.today < `${v}-25` ? s.today : `${v}-25`) : `${v}-25`); }} max={thisYm(s)} /></Field>
      <Field label="Payroll group"><select className="select" value={group} onChange={(e) => setGroup(e.target.value)}><option value="">All groups</option>{s.hr.groups.filter((g) => g.c === c).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></Field>
      <Field label="Posting date"><input className="input" type="date" value={d} max={s.today} onChange={(e) => setD(e.target.value)} /></Field></div>
    <div className="callout neutral">{emps.length - done.length} employee(s) to pay{done.length ? `; ${done.length} already in another payrun for ${fmtMonth(ym)}` : ''}. The draft can be checked and recalculated before it posts.</div>
  </Modal>;
}
export function PayrunView() {
  const { no } = useParams(); const { s, allowed, w, run, confirm, can } = useHR(); const nav = useNavigate(); const [qs, setQs] = useSearchParams();
  const r = s.hr.payruns.find((x) => x.no === no); const [tab, setTab] = useState<'slips' | 'gl'>('slips'); const [pay, setPay] = useState<'' | 'salary' | 'social'>('');
  if (!r || !allowed.includes(r.c)) return <div className="card"><Empty title="Payrun not found" body={`${no} does not exist or belongs to a company you cannot see.`} /></div>;
  const t = H.runTotals(r); const c = cur(r.c); const fin = w || can('finance', 'write'); const slip = r.slips.find((x) => x.emp === qs.get('emp'));
  const gl = s.gl.filter((g) => g.vn === r.no || g.vn === r.paid?.vn || g.vn === r.social?.vn);
  const sif = () => { if (r.c === 'AE') download(`${COMPANIES.AE.regNo.replace(/\D/g, '') || 'EST'}_${r.ym.replace('-', '')}.sif`, H.wpsFile(s, r), 'text/plain;charset=utf-8'); else download(`salary-transfer-${r.c}-${r.ym}.csv`, toCSV([['Employee ID', 'Name', 'IBAN', 'Net pay', 'Currency'], ...r.slips.map((x) => [x.emp, x.name, H.emp(s, x.emp)?.iban ?? '', x.net.toFixed(2), c])])); };
  const cols: Col<Slip>[] = [
    { key: 'emp', label: 'Employee', render: (x) => <><b>{x.name}</b><div className="xs muted">{x.emp} · {x.dept}</div></>, value: (x) => x.name },
    { key: 'w', label: 'Days worked', align: 'r', render: (x) => <>{fmtNum(x.worked, 1)}{x.lopDays ? <div className="xs" style={{ color: 'var(--danger)' }}>{x.lopDays} unpaid</div> : null}</>, value: (x) => x.worked },
    { key: 'f', label: 'Fixed pay', align: 'r', render: (x) => fmtNum(x.basic + x.housing + x.transport + x.other), value: (x) => r2(x.basic + x.housing + x.transport + x.other) },
    { key: 'lop', label: 'Unpaid days', align: 'r', render: (x) => (x.lop ? `-${fmtNum(x.lop)}` : ''), value: (x) => -x.lop },
    { key: 'ot', label: 'Overtime', align: 'r', render: (x) => (x.ot ? <>{fmtNum(x.ot)}<div className="xs muted">{x.otHours} h</div></> : ''), value: (x) => x.ot },
    { key: 'pw', label: 'Production', align: 'r', render: (x) => (x.prod ? fmtNum(x.prod) : ''), value: (x) => x.prod }, { key: 'ad', label: 'Additions', align: 'r', render: (x) => (x.add ? fmtNum(x.add) : ''), value: (x) => x.add },
    { key: 'g', label: 'Gross', align: 'r', render: (x) => <b>{fmtNum(x.gross)}</b>, value: (x) => x.gross },
    { key: 'si', label: SOCIAL[r.c].scheme.split(' ')[0], align: 'r', render: (x) => (x.si ? `-${fmtNum(x.si)}` : ''), value: (x) => -x.si },
    { key: 'ln', label: 'Loan / advance', align: 'r', render: (x) => (x.loan ? `-${fmtNum(x.loan)}` : x.refs.deferred?.length ? <span className="xs muted">deferred</span> : ''), value: (x) => -x.loan },
    { key: 'de', label: 'Deductions', align: 'r', render: (x) => (x.ded ? `-${fmtNum(x.ded)}` : ''), value: (x) => -x.ded }, { key: 'cl', label: 'Claims', align: 'r', render: (x) => (x.claims ? fmtNum(x.claims) : ''), value: (x) => x.claims },
    { key: 'n', label: 'Net pay', align: 'r', render: (x) => <b>{fmtNum(x.net)}</b>, value: (x) => x.net },
  ];
  const act = (type: string, ok: string, body: string, title: string, danger?: boolean) => async () => { if (await confirm({ title, body, confirm: title.split(' ')[0], danger })) run(type, { no: r.no }, ok); };
  return <div>
    <PageHeader title={<>Payrun <span className="mono">{r.no}</span></>} crumbs={[['HR & Payroll'], ['Payroll', '/hr/payroll'], [r.no]]} sub={<><CoTag c={r.c} /> {fmtMonth(r.ym)} · {groupName(s, r.group)} · posting date {fmtDate(r.d)} · <Badge>{r.status}</Badge></>}
      actions={<>
        {r.status === 'Draft' && w && <><button className="btn" onClick={() => run('recalcPayrun', { no: r.no }, 'Payrun recalculated with the latest attendance and inputs')}><RefreshCw size={14} />Recalculate</button>
          <button className="btn" onClick={act('cancelPayrun', 'Draft cancelled', 'The employees can be included in a new payrun.', 'Cancel draft payrun?', true)}><X size={14} />Cancel</button>
          <button className="btn primary" onClick={act('submitPayrun', `${r.no} posted to the ledger`, `Posts ${fmtMoney(t.cost, c)} employer cost by cost centre: salaries ${fmtNum(t.gross)}, contributions ${fmtNum(t.employerSi)}, gratuity ${fmtNum(t.gratuity)}. Net pay ${fmtNum(t.net)} becomes payable. Inputs for ${fmtMonth(r.ym)} are then locked.`, 'Submit payrun?')}><Send size={14} />Submit</button></>}
        {r.status === 'Submitted' && fin && <button className="btn primary" onClick={() => setPay('salary')}><Banknote size={14} />Pay salaries</button>}
        {(r.status === 'Submitted' || r.status === 'Paid') && !r.social && t.si + t.employerSi > 0 && fin && <button className="btn" onClick={() => setPay('social')}><Banknote size={14} />Pay {SOCIAL[r.c].scheme.split(' ')[0]}</button>}
        {r.status !== 'Cancelled' && <button className="btn" onClick={sif}><Download size={14} />{r.c === 'AE' ? 'WPS file (SIF)' : 'Bank transfer file'}</button>}
      </>} />
    <div className="grid g5 mb-16">{[['Employees', String(r.slips.length)], ['Gross pay', fmtMoney(t.gross, c, 0)], ['Deductions', fmtMoney(r2(t.si + t.loan + t.ded), c, 0)], ['Net pay', fmtMoney(t.net, c, 0)], ['Employer cost', fmtMoney(t.cost, c, 0)]].map(([l, v]) =>
      <div key={l} className="card kpi"><div className="k-top">{l}</div><div className="k-val">{v}</div><div className="k-foot"><span>{l === 'Net pay' ? `incl. claims ${fmtNum(t.claims, 0)}` : l === 'Employer cost' ? `gross + contributions + gratuity` : l === 'Deductions' ? `${SOCIAL[r.c].scheme.split(' ')[0]}, loans, recoveries` : l === 'Gross pay' ? `OT ${fmtNum(t.ot, 0)} · additions ${fmtNum(t.add + t.prod, 0)}` : groupName(s, r.group)}</span></div></div>)}</div>
    {r.status === 'Draft' && <div className="callout warning mb-16">Draft: nothing is posted yet. Check the payslips, then submit. Recalculate picks up attendance corrections and inputs added since the draft was created.</div>}
    {r.paid && <div className="callout neutral mb-16">Salaries paid on {fmtDate(r.paid.d)} from {ACCOUNT[r.paid.account].name} by {r.paid.by} ({r.paid.vn}).{r.social ? ` ${SOCIAL[r.c].scheme} paid on ${fmtDate(r.social.d)} (${r.social.vn}).` : ''}</div>}
    <Tabs value={tab} onChange={setTab} tabs={[['slips', 'Payslips'], ['gl', `Accounting (${gl.length})`]]} />
    {tab === 'slips' && <Card flush><DataTable rows={r.slips} cols={cols} onRow={(x) => setQs({ emp: x.emp })} exportName={`payroll-register-${r.no}`} pageSize={25} printable placeholder="Search employee…" searchKeys={(x) => `${x.name} ${x.emp} ${x.dept}`}
      footer={<tr><td colSpan={2}><b>Total</b></td><td className="r num"><b>{fmtNum(t.fixed)}</b></td><td className="r num">{t.lop ? `-${fmtNum(t.lop)}` : ''}</td><td className="r num">{fmtNum(t.ot)}</td><td className="r num">{fmtNum(t.prod)}</td><td className="r num">{fmtNum(t.add)}</td><td className="r num"><b>{fmtNum(t.gross)}</b></td><td className="r num">{fmtNum(t.si)}</td><td className="r num">{fmtNum(t.loan)}</td><td className="r num">{fmtNum(t.ded)}</td><td className="r num">{fmtNum(t.claims)}</td><td className="r num"><b>{fmtNum(t.net)}</b></td></tr>} /></Card>}
    {tab === 'gl' && <Card flush>{gl.length ? <table className="t"><thead><tr><th>Voucher</th><th>Date</th><th>Account</th><th>Cost centre</th><th>Remark</th><th className="r">Debit</th><th className="r">Credit</th></tr></thead><tbody>{gl.map((g) => <tr key={g.id}><td className="mono">{g.vn}</td><td>{fmtDate(g.d)}</td><td><span className="mono">{g.a}</span> · {ACCOUNT[g.a]?.name}</td><td className="small">{g.cc ? COST_CENTRE[g.cc]?.name : ''}</td><td className="small muted">{g.remark}</td><td className="r num">{g.dr ? fmtNum(g.dr) : ''}</td><td className="r num">{g.cr ? fmtNum(g.cr) : ''}</td></tr>)}
      <tr><td colSpan={5}><b>Total</b></td><td className="r num"><b>{fmtNum(gl.reduce((a, g) => a + g.dr, 0))}</b></td><td className="r num"><b>{fmtNum(gl.reduce((a, g) => a + g.cr, 0))}</b></td></tr></tbody></table> : <Empty title="Nothing posted yet" body="The payrun posts to the ledger when it is submitted." />}</Card>}
    {slip && <Payslip r={r} x={slip} onClose={() => setQs({})} />}
    {pay && <PayModal r={r} kind={pay} onClose={() => setPay('')} />}
  </div>;
}
function PayModal({ r, kind, onClose }: { r: Payrun; kind: 'salary' | 'social'; onClose: () => void }) {
  const { s, run } = useHR(); const t = H.runTotals(r); const [d, setD] = useState(s.today); const [account, setAccount] = useState('1120');
  const amt = kind === 'salary' ? t.net : r2(t.si + t.employerSi);
  return <Modal title={kind === 'salary' ? `Pay salaries · ${r.no}` : `Pay ${SOCIAL[r.c].scheme} · ${r.no}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={() => { if (run(kind === 'salary' ? 'payPayrun' : 'paySocial', { no: r.no, d, account }, kind === 'salary' ? 'Salaries paid' : 'Contributions paid')) onClose(); }}>Post payment</button></>}>
    <div className="callout neutral mb-16">{kind === 'salary' ? <>Net pay of <b>{fmtMoney(amt, cur(r.c))}</b> to {r.slips.length} employees{r.c === 'AE' ? ' through the Wages Protection System' : ''}, including {fmtMoney(t.claims, cur(r.c))} reimbursed claims. Posts Dr 2450 Salaries Payable, Cr the bank.</> : <>Employee {fmtMoney(t.si, cur(r.c))} + employer {fmtMoney(t.employerSi, cur(r.c))} = <b>{fmtMoney(amt, cur(r.c))}</b>. Posts Dr 2460, Cr the bank.</>}</div>
    <div className="grid g2"><Field label="Payment date"><input className="input" type="date" value={d} min={r.d} max={s.today} onChange={(e) => setD(e.target.value)} /></Field><Field label="Paid from"><select className="select" value={account} onChange={(e) => setAccount(e.target.value)}>{CASH.map((a) => <option key={a} value={a}>{a} · {ACCOUNT[a].name}</option>)}</select></Field></div>
  </Modal>;
}
/** Printable payslip. */
export function Payslip({ r, x, onClose }: { r: Payrun; x: Slip; onClose: () => void }) {
  const s = useERP(); const e = H.emp(s, x.emp)!; const co = COMPANIES[r.c]; const c = cur(r.c);
  useEffect(() => { document.body.classList.add('print-modal'); return () => document.body.classList.remove('print-modal'); }, []);
  const earn: [string, number][] = [['Basic salary', x.basic], ['Housing allowance', x.housing], ['Transport allowance', x.transport], ['Other allowance', x.other], ['Overtime' + (x.otHours ? ` (${x.otHours} h)` : ''), x.ot], ['Production wages', x.prod], ['Additional payments', x.add], [`Unpaid days (${x.lopDays})`, -x.lop]];
  const ded: [string, number][] = [[`${SOCIAL[r.c].scheme} (employee share)`, x.si], ['Loan / advance instalment', x.loan], ['Deduction over expenses', x.ded]];
  return createPortal(<div className="overlay print-root" onMouseDown={(ev) => ev.target === ev.currentTarget && onClose()}><div className="modal wide">
    <div className="modal-h no-print"><h3>Payslip · {x.name} · {fmtMonth(r.ym)}</h3><button className="btn primary" onClick={() => window.print()}><Printer size={15} />Print / Save as PDF</button><button className="btn" onClick={onClose}>Close</button></div>
    <div className="modal-b"><div className="doc-paper">
      <div className="row between" style={{ alignItems: 'flex-start' }}><div><div style={{ fontSize: 17, fontWeight: 700 }}>{co.name}</div><div style={{ color: '#475569' }}>{co.address}</div></div><div style={{ textAlign: 'right' }}><div style={{ fontSize: 18, fontWeight: 700 }}>PAYSLIP</div><div>{fmtMonth(r.ym)} · {r.no}</div><div style={{ color: '#475569' }}>Pay date {fmtDate(r.paid?.d ?? r.d)}</div></div></div>
      <table style={{ marginTop: 18 }}><tbody><tr><td><b>Employee</b><br />{e.name} ({e.id})</td><td><b>Designation</b><br />{e.designation}, {e.dept}</td><td><b>Joined</b><br />{fmtDate(e.joined)}</td><td><b>Bank account</b><br />{e.iban}</td></tr>
        <tr><td><b>Days in month</b><br />{x.days}</td><td><b>Days worked / scheduled</b><br />{fmtNum(x.worked, 1)}</td><td><b>Unpaid days</b><br />{x.lopDays}</td><td><b>Late arrivals</b><br />{x.late}</td></tr></tbody></table>
      <div className="row" style={{ alignItems: 'flex-start', gap: 24, marginTop: 18 }}>
        <table><thead><tr><th>Earnings</th><th className="r">{c}</th></tr></thead><tbody>{earn.filter(([, v]) => v).map(([l, v]) => <tr key={l}><td>{l}</td><td className="r">{fmtNum(v)}</td></tr>)}<tr><td><b>Gross earnings</b></td><td className="r"><b>{fmtNum(x.gross)}</b></td></tr></tbody></table>
        <table><thead><tr><th>Deductions</th><th className="r">{c}</th></tr></thead><tbody>{ded.filter(([, v]) => v).map(([l, v]) => <tr key={l}><td>{l}</td><td className="r">{fmtNum(v)}</td></tr>)}{!ded.some(([, v]) => v) && <tr><td>None</td><td className="r">0.00</td></tr>}<tr><td><b>Total deductions</b></td><td className="r"><b>{fmtNum(r2(x.si + x.loan + x.ded))}</b></td></tr>
          {x.claims > 0 && <tr><td>Expense claims reimbursed</td><td className="r">{fmtNum(x.claims)}</td></tr>}</tbody></table></div>
      <div className="row between" style={{ marginTop: 18, padding: '12px 14px', border: '1.5px solid #0f172a', borderRadius: 8 }}><b>Net pay</b><b style={{ fontSize: 17 }}>{fmtMoney(x.net, c)}</b></div>
      <div style={{ marginTop: 14, color: '#475569', fontSize: 11 }}>Employer contributions not deducted from pay: {SOCIAL[r.c].scheme} {fmtNum(x.employerSi)} · end-of-service accrual {fmtNum(x.gratuity)}. This is a system-generated payslip.</div>
    </div></div></div></div>, document.body);
}

// ---------------- HR dashboard ----------------
export function HRDashboard() {
  const { s, cos, emps, scope, canApprove } = useHR(); const nav = useNavigate(); const P = useRP();
  const active = emps.filter((e) => e.active); const one = cos.length === 1 ? cos[0] : undefined; const ccy = one ? cur(one) : 'AED'; const conv = (v: number, c: CompanyId) => (one ? v : toAED(v, c));
  const onLeave = s.hr.leaves.filter((l) => l.status === 'Approved' && active.some((e) => e.id === l.emp) && l.from <= addDays(s.today, 14) && l.to >= s.today).sort((a, b) => a.from.localeCompare(b.from));
  const pending = s.approvals.filter((a) => a.status === 'Pending' && H.HR_KINDS.includes(a.kind) && cos.includes(a.c));
  const expiring = active.flatMap((e) => [['ID', e.idExpiry], ['Passport', e.passportExpiry]].filter(([, d]) => d && d <= addMonths(s.today, 2)).map(([k, d]) => ({ e, k, d }))).sort((a, b) => a.d.localeCompare(b.d));
  const runs = s.hr.payruns.filter((r) => cos.includes(r.c) && (r.status === 'Submitted' || r.status === 'Paid'));
  const months: { month: string; salaries: number; employer: number }[] = [];
  for (let ym = addMonths(s.today.slice(0, 7) + '-01', -11).slice(0, 7); ym <= thisYm(s); ym = addMonths(ym + '-01', 1).slice(0, 7)) {
    const rs = runs.filter((r) => r.ym === ym); months.push({ month: ym, salaries: r2(rs.reduce((a, r) => a + conv(H.runTotals(r).gross, r.c), 0)), employer: r2(rs.reduce((a, r) => a + conv(H.runTotals(r).employerSi + H.runTotals(r).gratuity, r.c), 0)) });
  }
  const last = [...months].reverse().find((m) => m.salaries); const todayIn = active.filter((e) => { const a = H.dayAttendance(s, e, s.today); return a && (a.status === 'Present' || a.status === 'Late'); }).length;
  const depts = [...new Set(active.map((e) => e.dept))].map((d) => ({ dept: d, n: active.filter((e) => e.dept === d).length, cost: r2(active.filter((e) => e.dept === d).reduce((a, e) => a + conv(H.fixedPay(e), e.c), 0)) })).sort((a, b) => b.cost - a.cost);
  const kpis: [string, string, string, any, string][] = [
    ['Active employees', String(active.length), `${todayIn} checked in today`, Users2, '/hr/employees'], ['On leave in the next 14 days', String(onLeave.length), `${onLeave.filter((l) => l.from <= s.today).length} away today`, Plane, '/hr/leave'],
    ['HR requests to approve', String(pending.length), pending.length ? `${pending.filter((a) => canApprove(a.kind)).length} for you` : 'All clear', GitPullRequestArrow, '/approvals'], ['Payroll cost (last month)', last ? fmtCompact(last.salaries + last.employer, ccy) : '—', last ? fmtMonth(last.month) : 'No payroll yet', Wallet, '/hr/payroll'],
  ];
  return <div>
    <PageHeader title="HR & Payroll" crumbs={[['HR & Payroll']]} sub={`${scope === 'ALL' ? 'All companies' : COMPANIES[scope].short}. ${one ? '' : 'Amounts converted to AED. '}Payroll runs in the ERP from January 2026; earlier salaries were booked by journal.`} />
    <div className="grid g4 mb-16">{kpis.map(([l, v, f, Icon, to]) => <button key={l} className="card kpi" onClick={() => nav(to)}><div className="k-top"><span className="k-ic"><Icon size={15} /></span>{l}</div><div className="k-val">{v}</div><div className="k-foot"><span>{f}</span></div></button>)}</div>
    <div className="rc-grid even mb-16">
      <Card title="Payroll cost by month" sub={`${ccy} · salaries (gross) and employer cost (contributions and end-of-service accrual)`}><ComboChart data={months} x="month" cur={ccy} fmtX={fmtMonth} series={[{ key: 'salaries', name: 'Salaries', stack: 'a', color: P.s[0] }, { key: 'employer', name: 'Employer cost', stack: 'a', color: P.s[1] }]} /><Legend items={[['Salaries', P.s[0]], ['Employer cost', P.s[1]]]} /></Card>
      <Card title="Monthly fixed pay by department" sub={`${ccy} · active employees`}><Donut data={depts} label="dept" value="cost" cur={ccy} /></Card>
    </div>
    <div className="grid g3">
      <Card title="Leave: today and next 14 days" flush>{onLeave.length ? onLeave.slice(0, 8).map((l) => <div key={l.no} className="list-row"><div className="col grow" style={{ gap: 1 }}><b>{ename(s, l.emp)}</b><span className="xs muted">{l.type} · {fmtDate(l.from)} to {fmtDate(l.to)}</span></div><Badge t={l.from <= s.today ? 'info' : ''}>{l.from <= s.today ? 'Away' : 'Upcoming'}</Badge></div>) : <Empty title="Nobody on leave" />}</Card>
      <Card title="Waiting for approval" flush>{pending.length ? pending.slice(0, 8).map((a) => <div key={a.id} className="list-row click" onClick={() => nav(`/approvals?id=${a.id}`)}><CoTag c={a.c} /><div className="col grow" style={{ gap: 1, minWidth: 0 }}><b>{a.kind}</b><span className="xs muted">{a.summary.split(' · ').slice(1).join(' · ')}</span></div><Badge>Pending</Badge></div>) : <Empty title="Nothing to approve" />}</Card>
      <Card title="Headcount by department" sub="Active employees">{depts.sort((a, b) => b.n - a.n).map((d) => <div key={d.dept} className="mb-16"><div className="row between small"><span>{d.dept}</span><b>{d.n}</b></div><Progress pct={(d.n / Math.max(1, active.length)) * 100} tone="ok" /></div>)}
        {expiring.length > 0 && <div className="callout warning">Documents expiring within two months: {expiring.map((x) => `${x.e.name} (${x.k} ${fmtDate(x.d)})`).join(', ')}.</div>}</Card>
    </div>
  </div>;
}

// ---------------- HR reports ----------------
type Rep = 'register' | 'attendance' | 'leave' | 'loans' | 'cost' | 'eos';
export function HRReports() {
  const { s, cos, emps } = useHR(); const [qs, setQs] = useSearchParams(); const rep = (qs.get('r') as Rep) || 'register'; const setRep = (r: Rep) => setQs({ r });
  const [ym, setYm] = useState(addMonths(thisYm(s) + '-01', -1).slice(0, 7)); const [year, setYear] = useState(s.today.slice(0, 4)); const P = useRP();
  const runs = s.hr.payruns.filter((r) => cos.includes(r.c) && r.status !== 'Cancelled' && r.status !== 'Draft');
  const reg = runs.filter((r) => r.ym === ym).flatMap((r) => r.slips.map((x) => ({ ...x, c: r.c, run: r.no })));
  const regCols: Col<typeof reg[number]>[] = [{ key: 'emp', label: 'Employee', render: (x) => <EmpCell s={s} id={x.emp} />, value: (x) => x.name }, { key: 'c', label: 'Co.', render: (x) => <CoTag c={x.c} />, value: (x) => x.c }, { key: 'dept', label: 'Department', value: (x) => x.dept },
    { key: 'cc', label: 'Cost centre', value: (x) => COST_CENTRE[x.cc]?.name ?? x.cc }, { key: 'b', label: 'Basic', align: 'r', render: (x) => fmtNum(x.basic), value: (x) => x.basic }, { key: 'al', label: 'Allowances', align: 'r', render: (x) => fmtNum(x.housing + x.transport + x.other), value: (x) => r2(x.housing + x.transport + x.other) },
    { key: 'v', label: 'Variable', align: 'r', render: (x) => fmtNum(x.ot + x.prod + x.add - x.lop), value: (x) => r2(x.ot + x.prod + x.add - x.lop) }, { key: 'g', label: 'Gross', align: 'r', render: (x) => <b>{fmtNum(x.gross)}</b>, value: (x) => x.gross },
    { key: 'd', label: 'Deductions', align: 'r', render: (x) => fmtNum(x.si + x.loan + x.ded), value: (x) => r2(x.si + x.loan + x.ded) }, { key: 'cl', label: 'Claims', align: 'r', render: (x) => (x.claims ? fmtNum(x.claims) : ''), value: (x) => x.claims },
    { key: 'n', label: 'Net pay', align: 'r', render: (x) => <b>{fmtNum(x.net)}</b>, value: (x) => x.net }, { key: 'er', label: 'Employer cost', align: 'r', render: (x) => fmtNum(x.employerSi + x.gratuity), value: (x) => r2(x.employerSi + x.gratuity) }, { key: 'r', label: 'Payrun', render: (x) => <Link className="mono" to={`/hr/payroll/${x.run}`}>{x.run}</Link>, value: (x) => x.run }];
  const att = emps.filter((e) => e.joined <= monthEnd(ym + '-01') && (!e.left || e.left >= ym + '-01')).map((e) => ({ e, emp: e.id, c: e.c, m: H.monthAttendance(s, e, ym), ot: s.hr.overtime.filter((o) => o.emp === e.id && o.d.startsWith(ym)).reduce((a, o) => a + o.hours, 0) }));
  const attCols: Col<typeof att[number]>[] = [...empCols<typeof att[number]>(s), { key: 'p', label: 'Present', align: 'r', value: (x) => x.m.present }, { key: 'l', label: 'Late', align: 'r', value: (x) => x.m.late }, { key: 'lm', label: 'Late minutes', align: 'r', value: (x) => x.m.lateMin },
    { key: 'a', label: 'Absent', align: 'r', value: (x) => x.m.absent }, { key: 'v', label: 'Leave', align: 'r', value: (x) => x.m.leave }, { key: 'u', label: 'of which unpaid', align: 'r', value: (x) => x.m.unpaid }, { key: 'h', label: 'Public holidays', align: 'r', value: (x) => x.m.holidays },
    { key: 'hw', label: 'Hours worked', align: 'r', render: (x) => fmtNum(x.m.hours, 1), value: (x) => x.m.hours }, { key: 'ot', label: 'Overtime hours', align: 'r', render: (x) => (x.ot ? fmtNum(x.ot, 1) : ''), value: (x) => x.ot }];
  const lb = emps.filter((e) => e.active).map((e) => ({ e, emp: e.id, c: e.c, b: H.leaveBalance(s, e, year) }));
  const lbCols: Col<typeof lb[number]>[] = [...empCols<typeof lb[number]>(s), ...LEAVE_TYPES.flatMap((t) => [{ key: t + 't', label: `${t} taken`, align: 'r' as const, value: (x: typeof lb[number]) => x.b.find((y) => y.type === t)!.taken }, ...(t === 'Unpaid' ? [] : [{ key: t + 'b', label: `${t} balance`, align: 'r' as const, render: (x: typeof lb[number]) => <b>{fmtNum(x.b.find((y) => y.type === t)!.balance, 0)}</b>, value: (x: typeof lb[number]) => x.b.find((y) => y.type === t)!.balance }])])];
  const loans = s.hr.loans.filter((l) => cos.includes(l.c) && l.status === 'Disbursed');
  const eos = emps.filter((e) => e.active).map((e) => { const yrs = r2((new Date(s.today).getTime() - new Date(e.joined).getTime()) / (365.25 * 864e5)); const acc = r2(runs.filter((r) => r.c === e.c).reduce((a, r) => a + (r.slips.find((x) => x.emp === e.id)?.gratuity ?? 0), 0));
    const days = e.nationality === SOCIAL[e.c].nationality ? 0 : e.c === 'SA' ? Math.min(yrs, 5) * 15 + Math.max(0, yrs - 5) * 30 : Math.min(yrs, 5) * 21 + Math.max(0, yrs - 5) * 30; return { e, emp: e.id, c: e.c, yrs, days: r2(days), est: r2((e.basic / 30) * days), acc }; });
  const eosCols: Col<typeof eos[number]>[] = [...empCols<typeof eos[number]>(s), { key: 'j', label: 'Joined', render: (x) => fmtDate(x.e.joined), value: (x) => x.e.joined }, { key: 'y', label: 'Years of service', align: 'r', render: (x) => fmtNum(x.yrs, 1), value: (x) => x.yrs },
    { key: 'b', label: 'Basic', align: 'r', render: (x) => fmtNum(x.e.basic), value: (x) => x.e.basic }, { key: 'd', label: 'Entitlement (days)', align: 'r', render: (x) => (x.days ? fmtNum(x.days, 1) : 'Pension'), value: (x) => x.days },
    { key: 'est', label: 'Estimated gratuity today', align: 'r', render: (x) => fmtMoney(x.est, cur(x.c)), value: (x) => x.est }, { key: 'acc', label: 'Accrued in ERP payruns (2026)', align: 'r', render: (x) => fmtNum(x.acc), value: (x) => x.acc }];
  const dept = [...new Set(emps.map((e) => e.dept))].map((d) => { const sl = runs.filter((r) => r.ym.startsWith(year)).flatMap((r) => r.slips.filter((x) => x.dept === d).map((x) => ({ x, c: r.c })));
    return { dept: d, n: emps.filter((e) => e.dept === d && e.active).length, gross: r2(sl.reduce((a, y) => a + toAED(y.x.gross, y.c), 0)), employer: r2(sl.reduce((a, y) => a + toAED(y.x.employerSi + y.x.gratuity, y.c), 0)) }; }).map((x) => ({ ...x, cost: r2(x.gross + x.employer) })).sort((a, b) => b.cost - a.cost);
  const REPS: [Rep, string][] = [['register', 'Payroll register'], ['attendance', 'Attendance summary'], ['leave', 'Leave balances'], ['loans', 'Loans & advances outstanding'], ['cost', 'Headcount & cost by department'], ['eos', 'End-of-service liability']];
  const ctl = rep === 'register' || rep === 'attendance' ? <MonthPick value={ym} onChange={setYm} max={thisYm(s)} /> : rep === 'leave' || rep === 'cost' ? <select className="select sm" style={{ width: 100 }} value={year} onChange={(e) => setYear(e.target.value)} aria-label="Year">{['2026', '2027'].map((y) => <option key={y}>{y}</option>)}</select> : null;
  return <div><PageHeader title="HR Reports" crumbs={[['HR & Payroll'], ['Reports']]} sub="Payroll register, attendance, leave balances, staff loans, cost by department and end-of-service liability. Every report exports to CSV." actions={ctl} />
    <div className="row wrap mb-16"><div className="seg">{REPS.map(([k, l]) => <button key={k} className={rep === k ? 'on' : ''} onClick={() => setRep(k)}>{l}</button>)}</div></div>
    {rep === 'register' && <Card flush>{reg.length ? <DataTable rows={reg} cols={regCols} exportName={`payroll-register-${ym}`} printable pageSize={25} placeholder="Search employee…" searchKeys={(x) => `${x.name} ${x.dept}`} /> : <Empty title={`No posted payroll for ${fmtMonth(ym)}`} body="Choose another month, or submit the payrun for this month." />}</Card>}
    {rep === 'attendance' && <Card flush><DataTable rows={att} cols={attCols} exportName={`attendance-summary-${ym}`} printable pageSize={25} searchKeys={(x) => x.e.name} /></Card>}
    {rep === 'leave' && <Card flush><DataTable rows={lb} cols={lbCols} exportName={`leave-balances-${year}`} printable pageSize={25} searchKeys={(x) => x.e.name} /></Card>}
    {rep === 'loans' && <Card flush><LoanTable rows={loans} /></Card>}
    {rep === 'cost' && <><div className="rc-grid even mb-16"><Card title={`Payroll cost by department, ${year}`} sub="AED, posted payruns: gross pay plus employer contributions and gratuity"><Donut data={dept.filter((d) => d.cost)} label="dept" value="cost" cur="AED" /></Card>
      <Card title="Headcount by department" sub="Active employees">{dept.map((d) => <div key={d.dept} className="mb-16"><div className="row between small"><span>{d.dept}</span><b>{d.n}</b></div><Progress pct={(d.n / Math.max(1, emps.filter((e) => e.active).length)) * 100} tone="ok" /></div>)}</Card></div>
      <Card flush><DataTable rows={dept} exportName={`cost-by-department-${year}`} cols={[{ key: 'd', label: 'Department', value: (x) => x.dept }, { key: 'n', label: 'Headcount', align: 'r', value: (x) => x.n }, { key: 'g', label: 'Gross pay (AED)', align: 'r', render: (x) => fmtNum(x.gross, 0), value: (x) => x.gross }, { key: 'e', label: 'Employer cost (AED)', align: 'r', render: (x) => fmtNum(x.employer, 0), value: (x) => x.employer }, { key: 'c', label: 'Total cost (AED)', align: 'r', render: (x) => <b>{fmtNum(x.cost, 0)}</b>, value: (x) => x.cost }, { key: 'a', label: 'Average per head', align: 'r', render: (x) => (x.n ? fmtNum(x.cost / x.n, 0) : ''), value: (x) => (x.n ? r2(x.cost / x.n) : 0) }]} /></Card></>}
    {rep === 'eos' && <><div className="callout neutral mb-16">Estimate on basic salary: 21 days a year for the first five years and 30 days after (UAE, Qatar); 15 and 30 days in KSA. Nationals are covered by the pension scheme instead. Resignation reductions are not applied. Check against current labour law before settlement.</div><Card flush><DataTable rows={eos} cols={eosCols} exportName="end-of-service-liability" printable pageSize={25} searchKeys={(x) => x.e.name} /></Card></>}
  </div>;
}

// ---------------- activity log ----------------
export function ActivityLog() {
  const { s, emps } = useHR(); const [qs, setQs] = useSearchParams(); const id = qs.get('emp') ?? ''; const e = emps.find((x) => x.id === id);
  const [from, setFrom] = useState(addDays(s.today, -30)); const [to, setTo] = useState(s.today);
  const rows = e ? H.activityLog(s, e, from, to) : [];
  const cols: Col<H.Activity>[] = [{ key: 'd', label: 'Date', render: (x) => fmtDate(x.d), value: (x) => x.d }, { key: 't', label: 'Time', value: (x) => x.time ?? '' }, { key: 'k', label: 'Activity', render: (x) => <Badge t={x.kind === 'Attendance' ? '' : 'info'}>{x.kind}</Badge>, value: (x) => x.kind },
    { key: 'x', label: 'Details', value: (x) => x.text }, { key: 'r', label: 'Reference', render: (x) => (x.ref ? (x.link ? <Link className="mono" to={x.link}>{x.ref}</Link> : <span className="mono">{x.ref}</span>) : ''), value: (x) => x.ref ?? '' }];
  return <div><PageHeader title="Activity Log Report" crumbs={[['HR & Payroll'], ['Activity Log']]} sub="Everything recorded for one employee: check-ins and check-outs, leave, claims, advances, overtime, production work, payslips, and the actions they took in the ERP if they have a user account." />
    <div className="row wrap mb-16"><div style={{ width: 300 }}><Combo value={id} onChange={(v) => setQs(v ? { emp: v } : {})} options={empOptions(emps)} placeholder="Choose employee" /></div>
      <input className="input sm" type="date" style={{ width: 150 }} value={from} onChange={(ev) => setFrom(ev.target.value)} aria-label="From" /><input className="input sm" type="date" style={{ width: 150 }} value={to} onChange={(ev) => setTo(ev.target.value)} aria-label="To" /></div>
    {e ? <Card flush><DataTable rows={rows} cols={cols} exportName={`activity-${e.id}`} printable pageSize={25} placeholder="Search activity…" searchKeys={(x) => `${x.kind} ${x.text} ${x.ref ?? ''}`} /></Card> : <Card><Empty title="Choose an employee" body="The log covers the dates above." /></Card>}
  </div>;
}

// ---------------- employee self-service ----------------
export function MyHR() {
  const s = useERP(); const { user, can } = useHR(); const e = H.empOfUser(s, user?.name); const [dlg, setDlg] = useState<'' | 'leave' | 'claim' | 'loan'>(''); const [tab, setTab] = useState<'leave' | 'claims' | 'loans' | 'pay' | 'att'>('leave'); const [slip, setSlip] = useState<{ r: Payrun; x: Slip } | null>(null);
  if (!e) return <div><PageHeader title="My HR" crumbs={[['My HR']]} /><Card><Empty title="No employee record" body="Your user account is not linked to an employee. Ask HR to create your employee record with the same name." /></Card></div>;
  const slips = s.hr.payruns.filter((r) => r.status === 'Paid' || r.status === 'Submitted').flatMap((r) => r.slips.filter((x) => x.emp === e.id).map((x) => ({ r, x }))).sort((a, b) => b.r.ym.localeCompare(a.r.ym));
  return <div><PageHeader title="My HR" crumbs={[['My HR']]} sub={<>{e.name} · {e.designation} · <CoTag c={e.c} /> · {e.id}</>}
    actions={<><button className="btn" onClick={() => setDlg('claim')}><Receipt size={15} />Expense claim</button><button className="btn" onClick={() => setDlg('loan')}><HandCoins size={15} />Advance or loan</button><button className="btn primary" onClick={() => setDlg('leave')}><Plane size={15} />Apply for leave</button></>} />
    <div className="grid g2 mb-16"><Card title={`My leave balance ${s.today.slice(0, 4)}`}><LeaveBalanceTable e={e} /></Card>
      <Card title="Latest payslip">{slips[0] ? <><dl className="dl"><dt>Month</dt><dd>{fmtMonth(slips[0].r.ym)}</dd><dt>Gross</dt><dd className="num">{fmtMoney(slips[0].x.gross, cur(e.c))}</dd><dt>Deductions</dt><dd className="num">{fmtMoney(r2(slips[0].x.si + slips[0].x.loan + slips[0].x.ded), cur(e.c))}</dd><dt><b>Net pay</b></dt><dd className="num"><b>{fmtMoney(slips[0].x.net, cur(e.c))}</b></dd></dl><button className="btn mt-16" onClick={() => setSlip(slips[0])}><Printer size={14} />View payslip</button></> : <Empty title="No payslip yet" />}</Card></div>
    <Tabs value={tab} onChange={setTab} tabs={[['leave', 'My leave'], ['claims', 'My claims'], ['loans', 'My advances & loans'], ['pay', 'My payslips'], ['att', 'My attendance']]} />
    {tab === 'leave' && <Card flush><LeaveTable rows={s.hr.leaves.filter((l) => l.emp === e.id)} self /></Card>}
    {tab === 'claims' && <Card flush><ClaimTable rows={s.hr.claims.filter((l) => l.emp === e.id)} self /></Card>}
    {tab === 'loans' && <Card flush><LoanTable rows={s.hr.loans.filter((l) => l.emp === e.id)} self /></Card>}
    {tab === 'pay' && <Card flush>{slips.length ? <table className="t"><thead><tr><th>Month</th><th className="r">Gross</th><th className="r">Deductions</th><th className="r">Net pay</th><th>Paid on</th><th /></tr></thead><tbody>{slips.map((y) => <tr key={y.r.no} className="click" onClick={() => setSlip(y)}><td>{fmtMonth(y.r.ym)}</td><td className="r num">{fmtNum(y.x.gross)}</td><td className="r num">{fmtNum(y.x.si + y.x.loan + y.x.ded)}</td><td className="r num"><b>{fmtNum(y.x.net)}</b></td><td>{y.r.paid ? fmtDate(y.r.paid.d) : <Badge t="warning">Processing</Badge>}</td><td><Printer size={14} /></td></tr>)}</tbody></table> : <Empty title="No payslips yet" />}</Card>}
    {tab === 'att' && <Card title={`Attendance ${fmtMonth(thisYm(s))}`}><EmpMonth e={e} ym={thisYm(s)} /></Card>}
    {dlg === 'leave' && <LeaveModal emp={e.id} onClose={() => setDlg('')} />}{dlg === 'claim' && <ClaimModal emp={e.id} onClose={() => setDlg('')} />}{dlg === 'loan' && <LoanModal emp={e.id} onClose={() => setDlg('')} />}
    {slip && <Payslip r={slip.r} x={slip.x} onClose={() => setSlip(null)} />}
  </div>;
}
