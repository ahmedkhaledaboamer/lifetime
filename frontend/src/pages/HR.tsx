// HR screens: employees, attendance, time slots, shifts, holidays, leave, leave allowance, overtime,
// expense claims, additional payments, deductions, production wages, cash advances and loans, payroll groups.
import React, { useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Plus, Pencil, Trash2, X, Banknote, Calculator, Users2, CheckCircle2 } from 'lucide-react';
import { useApp } from '../app/context';
import { useERP } from '../engine/store';
import * as H from '../engine/hr';
import { State, companyCur } from '../engine/core';
import { ACCOUNT, COA, COMPANIES, CompanyId, COST_CENTRES, COST_CENTRE } from '../data/masters';
import {
  Employee, LeaveReq, ClaimRec, LoanRec, DEPARTMENTS, LEAVE_TYPES, LeaveType, PAID_LEAVE, OT_RATES, CLAIM_CATEGORIES, ADDITION_KINDS, DEDUCTION_REASONS, AttStatus, SOCIAL, PayrollGroup, Shift, TimeSlot,
} from '../data/hr';
import { addDays, addMonths, fmtDate, fmtMoney, fmtMonth, fmtNum, monthEnd, r2 } from '../lib/format';
import { Badge, Card, CoTag, Empty, Field, Modal, PageHeader, Tabs } from '../components/ui';
import { Combo, ComboOption } from '../components/Combo';
import { DataTable, Col } from '../components/DataTable';

export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const CASH = ['1110', '1120', '1130'];
export const num = (v: number | '') => (v === '' ? 0 : Number(v));
export const numIn = (set: (v: number | '') => void) => (e: React.ChangeEvent<HTMLInputElement>) => set(e.target.value === '' ? '' : Number(e.target.value));
export const cur = (c: CompanyId) => companyCur(c);
export const thisYm = (s: State) => s.today.slice(0, 7);
export function useHR() {
  const s = useERP(); const app = useApp(); const cos = app.scope === 'ALL' ? app.allowed : [app.scope];
  const emps = s.hr.employees.filter((e) => cos.includes(e.c));
  return { s, ...app, cos, emps, w: app.can('hr', 'write') };
}
export const ename = (s: State, id: string) => H.emp(s, id)?.name ?? id;
export const empOptions = (emps: Employee[]): ComboOption[] => emps.filter((e) => e.active).map((e) => ({ value: e.id, label: e.name, sub: `${e.id} · ${e.designation}`, keys: `${e.dept} ${e.c}` }));
export function EmpCell({ s, id }: { s: State; id: string }) { const e = H.emp(s, id); return e ? <Link to={`/hr/employees/${e.id}`} onClick={(x) => x.stopPropagation()}><b>{e.name}</b><div className="xs muted">{e.id} · {e.designation}</div></Link> : <>{id}</>; }
export const empCols = <T extends { emp: string; c: CompanyId }>(s: State): Col<T>[] => [
  { key: 'emp', label: 'Employee', render: (x) => <EmpCell s={s} id={x.emp} />, value: (x) => ename(s, x.emp) },
  { key: 'c', label: 'Co.', render: (x) => <CoTag c={x.c} />, value: (x) => x.c },
];
export function MonthPick({ value, onChange, max }: { value: string; onChange: (v: string) => void; max?: string }) {
  return <input className="input sm" type="month" style={{ width: 150 }} value={value} max={max} aria-label="Month" onChange={(e) => e.target.value && onChange(e.target.value)} />;
}
const AccSelect = ({ value, onChange, list, label }: { value: string; onChange: (v: string) => void; list: string[]; label: string }) =>
  <select className="select" value={value} aria-label={label} onChange={(e) => onChange(e.target.value)}>{list.map((a) => <option key={a} value={a}>{a} · {ACCOUNT[a].name}</option>)}</select>;
const Foot = ({ onClose, onSave, label = 'Save', disabled }: { onClose: () => void; onSave: () => void; label?: string; disabled?: boolean }) =>
  <><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={disabled} onClick={onSave}>{label}</button></>;
/** Status colours for attendance cells, from the app's own tokens. */
export const ATT_STYLE: Record<string, { bg: string; fg: string; k: string }> = {
  Present: { bg: 'var(--success-soft, rgba(22,163,74,.14))', fg: 'var(--success)', k: 'P' }, Late: { bg: 'var(--warning-soft, rgba(217,119,6,.16))', fg: 'var(--warning)', k: 'L' },
  'Half Day': { bg: 'var(--warning-soft, rgba(217,119,6,.16))', fg: 'var(--warning)', k: 'H' }, Absent: { bg: 'var(--danger-soft, rgba(220,38,38,.14))', fg: 'var(--danger)', k: 'A' },
  'On Leave': { bg: 'var(--primary-soft)', fg: 'var(--primary)', k: 'V' }, Holiday: { bg: 'var(--surface-2)', fg: 'var(--text-3)', k: 'PH' }, Weekend: { bg: 'transparent', fg: 'var(--text-3)', k: '·' },
  Scheduled: { bg: 'transparent', fg: 'var(--text-3)', k: '' },
};

// ---------------- employees ----------------
export function Employees() {
  const { s, emps, w, run } = useHR(); const nav = useNavigate(); const [edit, setEdit] = useState<Employee | 'new' | null>(null); const [st, setSt] = useState('Active');
  const rows = emps.filter((e) => !st || (st === 'Active' ? e.active : !e.active));
  const cols: Col<Employee>[] = [
    { key: 'name', label: 'Employee', render: (e) => <><b>{e.name}</b><div className="xs muted">{e.id} · {e.nationality}</div></>, value: (e) => e.name },
    { key: 'c', label: 'Co.', render: (e) => <CoTag c={e.c} />, value: (e) => e.c },
    { key: 'dept', label: 'Department', value: (e) => e.dept }, { key: 'des', label: 'Designation', value: (e) => e.designation },
    { key: 'g', label: 'Payroll group', value: (e) => s.hr.groups.find((g) => g.id === e.group)?.name ?? e.group },
    { key: 'sh', label: 'Shift', value: (e) => s.hr.shifts.find((g) => g.id === e.shift)?.name ?? e.shift },
    { key: 'j', label: 'Joined', render: (e) => fmtDate(e.joined), value: (e) => e.joined },
    { key: 'pay', label: 'Monthly fixed pay', align: 'r', render: (e) => fmtMoney(H.fixedPay(e), cur(e.c), 0), value: (e) => H.fixedPay(e) },
    { key: 'st', label: 'Status', render: (e) => <Badge>{e.active ? 'Active' : 'Inactive'}</Badge>, value: (e) => (e.active ? 'Active' : 'Inactive') },
  ];
  return <div>
    <PageHeader title="Employees" crumbs={[['HR & Payroll'], ['Employees']]} sub="Employee master: department, payroll group, shift, salary structure, bank account for WPS and document expiry." actions={w && <button className="btn primary" onClick={() => setEdit('new')}><Plus size={15} />New employee</button>} />
    <div className="row wrap mb-16"><div className="seg">{['Active', 'Inactive', ''].map((x) => <button key={x} className={st === x ? 'on' : ''} onClick={() => setSt(x)}>{x || 'All'} ({emps.filter((e) => !x || (x === 'Active' ? e.active : !e.active)).length})</button>)}</div></div>
    <Card flush><DataTable rows={rows} cols={cols} onRow={(e) => nav(`/hr/employees/${e.id}`)} exportName="employees" placeholder="Search name, ID, department…" searchKeys={(e) => `${e.name} ${e.id} ${e.dept} ${e.designation} ${e.nationality}`} /></Card>
    {edit && <EmployeeModal e={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)} onSave={(p) => { const r = run<Employee>('upsertEmployee', p, (x) => `${x.name} saved (${x.id})`); if (r) { setEdit(null); if (edit === 'new') nav(`/hr/employees/${r.id}`); } }} />}
  </div>;
}
export function EmployeeModal({ e, onClose, onSave }: { e?: Employee; onClose: () => void; onSave: (p: Employee) => void }) {
  const { s, allowed } = useHR();
  const [f, setF] = useState<Employee>(e ?? { id: '', c: allowed[0], name: '', nationality: '', gender: 'M', dept: 'Sales', designation: '', joined: s.today, group: `PG-${allowed[0]}-OFF`, shift: `SH-${allowed[0]}-OFF`, cc: `CC-${allowed[0]}-00`, basic: 0, housing: 0, transport: 0, other: 0, email: '', phone: '', iban: '', idNo: '', idExpiry: '', passportExpiry: '', active: true });
  const set = (k: keyof Employee, v: any) => setF((x) => ({ ...x, [k]: v }));
  const setC = (c: CompanyId) => setF((x) => ({ ...x, c, group: `PG-${c}-OFF`, shift: `SH-${c}-OFF`, cc: `CC-${c}-00` }));
  const n = (k: 'basic' | 'housing' | 'transport' | 'other' | 'pieceRate') => <input className="input num" type="number" min={0} value={f[k] ?? ''} onChange={(ev) => set(k, ev.target.value === '' ? (k === 'pieceRate' ? undefined : 0) : Number(ev.target.value))} />;
  return <Modal size="wide" title={e ? `Edit ${e.name}` : 'New employee'} onClose={onClose} footer={<Foot onClose={onClose} onSave={() => onSave(f)} />}>
    <div className="grid g3">
      <Field label="Full name"><input className="input" value={f.name} onChange={(ev) => set('name', ev.target.value)} /></Field>
      <Field label="Company"><select className="select" value={f.c} disabled={!!e} onChange={(ev) => setC(ev.target.value as CompanyId)}>{allowed.map((c) => <option key={c} value={c}>{COMPANIES[c].short}</option>)}</select></Field>
      <Field label="Nationality"><input className="input" value={f.nationality} onChange={(ev) => set('nationality', ev.target.value)} /></Field>
      <Field label="Department"><select className="select" value={f.dept} onChange={(ev) => set('dept', ev.target.value)}>{DEPARTMENTS.map((d) => <option key={d}>{d}</option>)}</select></Field>
      <Field label="Designation"><input className="input" value={f.designation} onChange={(ev) => set('designation', ev.target.value)} /></Field>
      <Field label="Gender"><select className="select" value={f.gender} onChange={(ev) => set('gender', ev.target.value)}><option value="M">Male</option><option value="F">Female</option></select></Field>
      <Field label="Joining date"><input className="input" type="date" value={f.joined} onChange={(ev) => set('joined', ev.target.value)} /></Field>
      <Field label="Payroll group"><select className="select" value={f.group} onChange={(ev) => set('group', ev.target.value)}>{s.hr.groups.filter((g) => g.c === f.c).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></Field>
      <Field label="Shift"><select className="select" value={f.shift} onChange={(ev) => set('shift', ev.target.value)}>{s.hr.shifts.filter((g) => g.c === f.c).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></Field>
      <Field label="Cost centre"><select className="select" value={f.cc} onChange={(ev) => set('cc', ev.target.value)}>{COST_CENTRES[f.c].map((x) => <option key={x.code} value={x.code}>{x.name}</option>)}</select></Field>
      <Field label="Email"><input className="input" value={f.email} onChange={(ev) => set('email', ev.target.value)} /></Field>
      <Field label="Phone"><input className="input" value={f.phone} onChange={(ev) => set('phone', ev.target.value)} /></Field>
      <Field label={`Basic salary (${cur(f.c)}/month)`}>{n('basic')}</Field><Field label="Housing allowance">{n('housing')}</Field><Field label="Transport allowance">{n('transport')}</Field>
      <Field label="Other allowance">{n('other')}</Field><Field label="Piece rate (production wages)" hint="Leave empty if not paid by unit">{n('pieceRate')}</Field>
      <Field label="Bank IBAN (for WPS)"><input className="input" value={f.iban} onChange={(ev) => set('iban', ev.target.value)} /></Field>
      <Field label={f.c === 'AE' ? 'Emirates ID' : f.c === 'SA' ? 'Iqama / national ID' : 'QID'}><input className="input" value={f.idNo} onChange={(ev) => set('idNo', ev.target.value)} /></Field>
      <Field label="ID expiry"><input className="input" type="date" value={f.idExpiry} onChange={(ev) => set('idExpiry', ev.target.value)} /></Field>
      <Field label="Passport expiry"><input className="input" type="date" value={f.passportExpiry} onChange={(ev) => set('passportExpiry', ev.target.value)} /></Field>
      {e && <Field label="Leaving date" hint="Set to offboard. The employee becomes inactive after this date."><input className="input" type="date" value={f.left ?? ''} onChange={(ev) => set('left', ev.target.value || undefined)} /></Field>}
    </div>
    <div className="callout neutral mt-16">Monthly fixed pay {fmtMoney(H.fixedPay(f), cur(f.c))}. {f.nationality === SOCIAL[f.c].nationality ? `${SOCIAL[f.c].scheme} applies: employee ${SOCIAL[f.c].employee}%, employer ${SOCIAL[f.c].employer}% of basic + housing.` : `End-of-service gratuity is accrued monthly on basic salary.`}</div>
  </Modal>;
}
export function EmployeeView() {
  const { id } = useParams(); const { s, allowed, w, run, can } = useHR(); const nav = useNavigate();
  const e = H.emp(s, id!); const [tab, setTab] = useState<'profile' | 'attendance' | 'leave' | 'pay' | 'loans'>('profile'); const [edit, setEdit] = useState(false);
  const [ym, setYm] = useState(thisYm(s));
  if (!e || !allowed.includes(e.c)) return <div className="card"><Empty title="Employee not found" body={`${id} does not exist or belongs to a company you cannot see.`} /></div>;
  const c = cur(e.c); const g = s.hr.groups.find((x) => x.id === e.group); const sh = H.shiftOf(s, e); const sl = H.slotOf(s, sh);
  const slips = s.hr.payruns.filter((r) => r.status !== 'Cancelled').flatMap((r) => r.slips.filter((x) => x.emp === e.id).map((x) => ({ r, x }))).sort((a, b) => b.r.ym.localeCompare(a.r.ym));
  const loans = s.hr.loans.filter((l) => l.emp === e.id);
  const soon = (d?: string) => d && d <= addMonths(s.today, 2);
  return <div>
    <PageHeader title={e.name} crumbs={[['HR & Payroll'], ['Employees', '/hr/employees'], [e.id]]} sub={<>{e.designation} · {e.dept} · <CoTag c={e.c} /> <Badge>{e.active ? 'Active' : 'Inactive'}</Badge></>}
      actions={<>{can('hr') && <button className="btn" onClick={() => nav(`/hr/activity?emp=${e.id}`)}>Activity log</button>}{w && <button className="btn primary" onClick={() => setEdit(true)}><Pencil size={14} />Edit</button>}</>} />
    <Tabs value={tab} onChange={setTab} tabs={[['profile', 'Profile'], ['attendance', 'Attendance'], ['leave', 'Leave'], ['pay', `Payslips (${slips.length})`], ['loans', `Advances & loans (${loans.length})`]]} />
    {tab === 'profile' && <div className="grid g2">
      <Card title="Employment"><dl className="dl"><dt>Employee ID</dt><dd className="mono">{e.id}</dd><dt>Company</dt><dd>{COMPANIES[e.c].name}</dd><dt>Joined</dt><dd>{fmtDate(e.joined)}</dd>{e.left && <><dt>Leaving date</dt><dd>{fmtDate(e.left)}</dd></>}<dt>Payroll group</dt><dd>{g?.name}</dd><dt>Shift</dt><dd>{sh.name} · {sl.start}–{sl.end} · {sh.days.map((d) => WEEKDAYS[d]).join(', ')}</dd><dt>Cost centre</dt><dd>{COST_CENTRE[e.cc]?.name ?? e.cc}</dd><dt>Nationality</dt><dd>{e.nationality}</dd><dt>Email</dt><dd>{e.email}</dd><dt>Phone</dt><dd>{e.phone}</dd></dl></Card>
      <Card title="Salary structure" sub={`${c} per month`}><dl className="dl"><dt>Basic</dt><dd className="num">{fmtNum(e.basic)}</dd><dt>Housing</dt><dd className="num">{fmtNum(e.housing)}</dd><dt>Transport</dt><dd className="num">{fmtNum(e.transport)}</dd><dt>Other</dt><dd className="num">{fmtNum(e.other)}</dd><dt><b>Fixed pay</b></dt><dd className="num"><b>{fmtNum(H.fixedPay(e))}</b></dd><dt>Hourly rate (overtime)</dt><dd className="num">{fmtNum(H.hourly(e))}</dd>{e.pieceRate && <><dt>Piece rate</dt><dd className="num">{fmtNum(e.pieceRate)}</dd></>}<dt>Bank IBAN</dt><dd className="mono">{e.iban}</dd><dt>Social insurance</dt><dd>{e.nationality === SOCIAL[e.c].nationality ? SOCIAL[e.c].scheme : 'Not applicable (gratuity accrued)'}</dd></dl></Card>
      <Card title="Documents"><dl className="dl"><dt>{e.c === 'AE' ? 'Emirates ID' : e.c === 'SA' ? 'Iqama / national ID' : 'QID'}</dt><dd className="mono">{e.idNo}</dd><dt>ID expiry</dt><dd>{fmtDate(e.idExpiry)} {soon(e.idExpiry) && <Badge t="warning">Renew soon</Badge>}</dd><dt>Passport expiry</dt><dd>{fmtDate(e.passportExpiry)} {soon(e.passportExpiry) && <Badge t="warning">Renew soon</Badge>}</dd></dl></Card>
      <Card title={`Leave balance ${s.today.slice(0, 4)}`}><LeaveBalanceTable e={e} /></Card>
    </div>}
    {tab === 'attendance' && <Card title={`Attendance ${fmtMonth(ym)}`} actions={<MonthPick value={ym} onChange={setYm} max={thisYm(s)} />}><EmpMonth e={e} ym={ym} /></Card>}
    {tab === 'leave' && <><Card title={`Leave balance ${s.today.slice(0, 4)}`} className="mb-16"><LeaveBalanceTable e={e} /></Card><Card flush><LeaveTable rows={s.hr.leaves.filter((l) => l.emp === e.id)} /></Card></>}
    {tab === 'pay' && <Card flush>{slips.length ? <table className="t"><thead><tr><th>Month</th><th>Payrun</th><th className="r">Gross</th><th className="r">Deductions</th><th className="r">Claims</th><th className="r">Net pay</th><th>Status</th></tr></thead><tbody>{slips.map(({ r, x }) => <tr key={r.no} className="click" onClick={() => nav(`/hr/payroll/${r.no}?emp=${e.id}`)}><td>{fmtMonth(r.ym)}</td><td className="mono">{r.no}</td><td className="r num">{fmtNum(x.gross)}</td><td className="r num">{fmtNum(x.si + x.loan + x.ded)}</td><td className="r num">{x.claims ? fmtNum(x.claims) : ''}</td><td className="r num"><b>{fmtNum(x.net)}</b></td><td><Badge>{r.status}</Badge></td></tr>)}</tbody></table> : <Empty title="No payslips yet" />}</Card>}
    {tab === 'loans' && <Card flush><LoanTable rows={loans} /></Card>}
    {edit && <EmployeeModal e={e} onClose={() => setEdit(false)} onSave={(p) => { if (run('upsertEmployee', p, `${p.name} saved`)) setEdit(false); }} />}
  </div>;
}
export function LeaveBalanceTable({ e }: { e: Employee }) {
  const { s } = useHR(); const b = H.leaveBalance(s, e, s.today.slice(0, 4));
  return <table className="t"><thead><tr><th>Leave type</th><th className="r">Allowance</th><th className="r">Taken</th><th className="r">Pending</th><th className="r">Balance</th></tr></thead>
    <tbody>{b.map((x) => <tr key={x.type}><td>{x.type}{!PAID_LEAVE[x.type] && <span className="xs muted"> · unpaid</span>}</td><td className="r num">{x.type === 'Unpaid' ? '—' : fmtNum(x.allowance, 0)}</td><td className="r num">{fmtNum(x.taken, 0)}</td><td className="r num">{x.pending ? fmtNum(x.pending, 0) : ''}</td><td className="r num"><b>{x.type === 'Unpaid' ? '—' : fmtNum(x.balance, 0)}</b></td></tr>)}</tbody></table>;
}
export function EmpMonth({ e, ym }: { e: Employee; ym: string }) {
  const { s } = useHR(); const m = H.monthAttendance(s, e, ym);
  return <><div className="row wrap mb-16 small"><span>Present <b>{m.present}</b></span><span>Late <b>{m.late}</b> ({m.lateMin} min)</span><span>Absent <b>{m.absent}</b></span><span>Leave <b>{m.leave}</b></span><span>Holidays <b>{m.holidays}</b></span><span>Hours worked <b>{fmtNum(m.hours, 1)}</b></span></div>
    <div className="table-wrap"><table className="t"><thead><tr><th>Date</th><th>Day</th><th>Status</th><th>In</th><th>Out</th><th className="r">Hours</th><th>Note</th></tr></thead><tbody>
      {m.days.map((d) => <tr key={d.d}><td>{fmtDate(d.d)}</td><td>{WEEKDAYS[new Date(d.d + 'T00:00:00Z').getUTCDay()]}</td><td><AttTag st={d.status} />{d.leave && <span className="xs muted"> {d.leave}</span>}</td><td className="num">{d.in ?? ''}</td><td className="num">{d.out ?? ''}</td><td className="r num">{d.hours ? fmtNum(d.hours, 1) : ''}</td><td className="small muted">{d.holiday ?? (d.lateMin ? `${d.lateMin} min late` : '')}{d.marked ? `Corrected by ${d.marked.by}${d.marked.note ? ': ' + d.marked.note : ''}` : ''}</td></tr>)}
    </tbody></table></div></>;
}
export const AttTag = ({ st }: { st: string }) => { const a = ATT_STYLE[st]; return st === 'Weekend' || st === 'Scheduled' ? <span className="small muted">{st}</span> : <span className="badge" style={{ background: a?.bg, color: a?.fg }}>{st}</span>; };

// ---------------- attendance ----------------
export function Attendance() {
  const { s, emps, w, run } = useHR(); const [ym, setYm] = useState(thisYm(s)); const [mark, setMark] = useState<{ emp: string; d: string } | null>(null);
  const days: string[] = []; for (let d = ym + '-01'; d <= monthEnd(ym + '-01'); d = addDays(d, 1)) days.push(d);
  const list = emps.filter((e) => e.joined <= monthEnd(ym + '-01') && (!e.left || e.left >= ym + '-01'));
  const todayRows = list.map((e) => ({ e, a: H.dayAttendance(s, e, s.today) })).filter((x) => x.a);
  const inNow = todayRows.filter((x) => x.a!.status === 'Present' || x.a!.status === 'Late').length;
  return <div>
    <PageHeader title="Attendance" crumbs={[['HR & Payroll'], ['Attendance']]} sub="Daily check-in and check-out from the biometric devices (simulated), with approved leave, rest days and public holidays. HR can correct a day; absences and unpaid leave reduce pay in the payrun." actions={<MonthPick value={ym} onChange={setYm} max={thisYm(s)} />} />
    {ym === thisYm(s) && <div className="callout neutral mb-16">Today ({fmtDate(s.today)}): <b>{inNow}</b> checked in, <b>{todayRows.filter((x) => x.a!.status === 'Late').length}</b> late, <b>{todayRows.filter((x) => x.a!.status === 'On Leave').length}</b> on leave, <b>{todayRows.filter((x) => x.a!.status === 'Absent').length}</b> absent.</div>}
    <div className="legend mb-16">{Object.entries(ATT_STYLE).filter(([k]) => k !== 'Scheduled').map(([k, v]) => <span key={k}><b style={{ display: 'inline-block', minWidth: 20, textAlign: 'center', borderRadius: 4, background: v.bg, color: v.fg, fontSize: 11 }}>{v.k}</b> {k}</span>)}</div>
    <Card flush><div className="table-wrap"><table className="t" style={{ fontSize: 11.5 }}><thead><tr><th style={{ position: 'sticky', left: 0, background: 'var(--surface)', zIndex: 1 }}>Employee</th>{days.map((d) => <th key={d} className="c" style={{ padding: '6px 2px', minWidth: 24 }}>{Number(d.slice(8))}<div className="xs muted">{WEEKDAYS[new Date(d + 'T00:00:00Z').getUTCDay()][0]}</div></th>)}<th className="r">P</th><th className="r">L</th><th className="r">A</th><th className="r">V</th></tr></thead>
      <tbody>{list.map((e) => { const m = H.monthAttendance(s, e, ym); return <tr key={e.id}><td style={{ position: 'sticky', left: 0, background: 'var(--surface)', whiteSpace: 'nowrap' }}><Link to={`/hr/employees/${e.id}`}><b>{e.name}</b></Link> <CoTag c={e.c} /></td>
        {days.map((d) => { const a = m.days.find((x) => x.d === d); const st = a ? ATT_STYLE[a.status] : undefined; return <td key={d} className="c" title={a ? `${fmtDate(d)}: ${a.status}${a.in ? ` ${a.in}–${a.out ?? '…'}` : ''}${a.leave ? ' (' + a.leave + ')' : ''}${a.holiday ? ' · ' + a.holiday : ''}${a.marked ? ' · corrected' : ''}` : ''} style={{ padding: 2, cursor: w && a && d <= s.today ? 'pointer' : undefined }} onClick={() => w && a && d <= s.today && setMark({ emp: e.id, d })}>
          {st && <span style={{ display: 'block', borderRadius: 4, background: st.bg, color: st.fg, fontWeight: 600, lineHeight: '20px', outline: a?.marked ? '1px dashed currentColor' : undefined }}>{st.k}</span>}</td>; })}
        <td className="r num">{m.present}</td><td className="r num">{m.late}</td><td className="r num">{m.absent || ''}</td><td className="r num">{m.leave || ''}</td></tr>; })}</tbody></table></div></Card>
    {mark && <MarkModal emp={mark.emp} d={mark.d} onClose={() => setMark(null)} onSave={(p) => { if (run('markAttendance', p, p.clear ? 'Correction removed' : `Attendance corrected for ${ename(s, p.emp)}`)) setMark(null); }} />}
  </div>;
}
function MarkModal({ emp, d, onClose, onSave }: { emp: string; d: string; onClose: () => void; onSave: (p: any) => void }) {
  const { s } = useHR(); const e = H.emp(s, emp)!; const a = H.dayAttendance(s, e, d)!; const sl = H.slotOf(s, H.shiftOf(s, e));
  const [st, setSt] = useState<AttStatus>(a.status === 'Scheduled' ? 'Present' : a.status); const [i, setI] = useState(a.in ?? sl.start); const [o, setO] = useState(a.out ?? sl.end); const [note, setNote] = useState(a.marked?.note ?? '');
  const timed = st === 'Present' || st === 'Late' || st === 'Half Day';
  return <Modal title={`Correct attendance · ${e.name} · ${fmtDate(d)}`} onClose={onClose} footer={<>{a.marked && <button className="btn" onClick={() => onSave({ emp, d, clear: true })}>Remove correction</button>}<Foot onClose={onClose} onSave={() => onSave({ emp, d, status: st, in: i, out: o, note })} /></>}>
    <div className="callout neutral mb-16">Recorded: <b>{a.status}</b>{a.in ? ` · in ${a.in}` : ''}{a.out ? ` · out ${a.out}` : ''}. Shift {sl.start}–{sl.end}, {sl.grace} min grace.</div>
    <div className="grid g3"><Field label="Status"><select className="select" value={st} onChange={(ev) => setSt(ev.target.value as AttStatus)}>{['Present', 'Late', 'Half Day', 'Absent', 'On Leave', 'Holiday', 'Weekend'].map((x) => <option key={x}>{x}</option>)}</select></Field>
      {timed && <><Field label="Check-in"><input className="input" type="time" value={i} onChange={(ev) => setI(ev.target.value)} /></Field><Field label="Check-out"><input className="input" type="time" value={o} onChange={(ev) => setO(ev.target.value)} /></Field></>}</div>
    <Field label="Reason for the correction"><input className="input" value={note} onChange={(ev) => setNote(ev.target.value)} placeholder="e.g. biometric device offline" /></Field>
    {st === 'On Leave' && <div className="small muted mt-8">To record paid or unpaid leave against the allowance, use a leave request instead.</div>}
  </Modal>;
}

// ---------------- time slots, shifts, holidays, payroll groups ----------------
export function TimeSlots() {
  const { s, w, run } = useHR(); const [edit, setEdit] = useState<TimeSlot | null>(null);
  const cols: Col<TimeSlot>[] = [
    { key: 'id', label: 'Code', render: (x) => <span className="mono">{x.id}</span>, value: (x) => x.id }, { key: 'n', label: 'Time slot', render: (x) => <b>{x.name}</b>, value: (x) => x.name },
    { key: 's', label: 'Start', value: (x) => x.start }, { key: 'e', label: 'End', value: (x) => x.end }, { key: 'b', label: 'Break (min)', align: 'r', value: (x) => x.breakMin }, { key: 'g', label: 'Grace (min)', align: 'r', value: (x) => x.grace },
    { key: 'h', label: 'Working hours', align: 'r', value: (x) => r2((Number(x.end.slice(0, 2)) * 60 + Number(x.end.slice(3)) - Number(x.start.slice(0, 2)) * 60 - Number(x.start.slice(3)) - x.breakMin) / 60) },
    { key: 'u', label: 'Used by shifts', value: (x) => s.hr.shifts.filter((y) => y.slot === x.id).map((y) => `${y.name} (${y.c})`).join(', ') },
  ];
  return <div><PageHeader title="Time Slots" crumbs={[['HR & Payroll'], ['Time Slots']]} sub="Working hours with break and late-arrival grace. Shifts use a time slot; check-ins after start + grace count as late." actions={w && <button className="btn primary" onClick={() => setEdit({ id: '', name: '', start: '09:00', end: '18:00', breakMin: 60, grace: 10 })}><Plus size={15} />New time slot</button>} />
    <Card flush><DataTable rows={s.hr.slots} cols={cols} onRow={(x) => w && setEdit(x)} exportName="time-slots" /></Card>
    {edit && <SlotModal v={edit} onClose={() => setEdit(null)} onSave={(p) => { if (run('setTimeSlot', p, 'Time slot saved')) setEdit(null); }} />}</div>;
}
function SlotModal({ v, onClose, onSave }: { v: TimeSlot; onClose: () => void; onSave: (p: TimeSlot) => void }) {
  const [f, setF] = useState(v); const set = (k: keyof TimeSlot, x: any) => setF((y) => ({ ...y, [k]: x }));
  return <Modal title={v.id ? `Edit ${v.name}` : 'New time slot'} onClose={onClose} footer={<Foot onClose={onClose} onSave={() => onSave(f)} />}>
    <Field label="Name"><input className="input" value={f.name} onChange={(e) => set('name', e.target.value)} /></Field>
    <div className="grid g2"><Field label="Start"><input className="input" type="time" value={f.start} onChange={(e) => set('start', e.target.value)} /></Field><Field label="End"><input className="input" type="time" value={f.end} onChange={(e) => set('end', e.target.value)} /></Field>
      <Field label="Break (minutes)"><input className="input num" type="number" min={0} value={f.breakMin} onChange={(e) => set('breakMin', Number(e.target.value))} /></Field><Field label="Grace for late arrival (minutes)"><input className="input num" type="number" min={0} value={f.grace} onChange={(e) => set('grace', Number(e.target.value))} /></Field></div>
  </Modal>;
}
export function Shifts() {
  const { s, cos, emps, w, run } = useHR(); const [edit, setEdit] = useState<Shift | null>(null); const [assign, setAssign] = useState<Shift | null>(null);
  const rows = s.hr.shifts.filter((x) => cos.includes(x.c));
  const cols: Col<Shift>[] = [
    { key: 'n', label: 'Shift', render: (x) => <><b>{x.name}</b><div className="xs muted mono">{x.id}</div></>, value: (x) => x.name }, { key: 'c', label: 'Co.', render: (x) => <CoTag c={x.c} />, value: (x) => x.c },
    { key: 't', label: 'Time slot', value: (x) => { const sl = s.hr.slots.find((y) => y.id === x.slot); return sl ? `${sl.name} ${sl.start}–${sl.end}` : x.slot; } },
    { key: 'd', label: 'Working days', value: (x) => x.days.map((d) => WEEKDAYS[d]).join(', ') },
    { key: 'e', label: 'Employees', align: 'r', value: (x) => emps.filter((e) => e.shift === x.id && e.active).length },
    ...(w ? [{ key: 'a', label: '', csv: false as const, render: (x: Shift) => <button className="btn sm" onClick={(ev) => { ev.stopPropagation(); setAssign(x); }}><Users2 size={13} />Assign</button> }] : []),
  ];
  return <div><PageHeader title="Shift Management" crumbs={[['HR & Payroll'], ['Shift Management']]} sub="Shifts set each employee's working days and hours. Rest days follow the company's weekend (Sat–Sun in the UAE, Fri–Sat in KSA and Qatar)." actions={w && <button className="btn primary" onClick={() => setEdit({ id: '', c: cos[0], name: '', slot: s.hr.slots[0].id, days: [1, 2, 3, 4, 5] })}><Plus size={15} />New shift</button>} />
    <Card flush><DataTable rows={rows} cols={cols} onRow={(x) => w && setEdit(x)} exportName="shifts" /></Card>
    {edit && <ShiftModal v={edit} onClose={() => setEdit(null)} onSave={(p) => { if (run('setShift', p, 'Shift saved')) setEdit(null); }} />}
    {assign && <AssignModal sh={assign} onClose={() => setAssign(null)} onSave={(ids) => { if (run('assignShift', { emps: ids, shift: assign.id }, `${ids.length} employee(s) assigned to ${assign.name}`)) setAssign(null); }} />}</div>;
}
function ShiftModal({ v, onClose, onSave }: { v: Shift; onClose: () => void; onSave: (p: Shift) => void }) {
  const { s, cos } = useHR(); const [f, setF] = useState(v); const set = (k: keyof Shift, x: any) => setF((y) => ({ ...y, [k]: x }));
  return <Modal title={v.id ? `Edit ${v.name}` : 'New shift'} onClose={onClose} footer={<Foot onClose={onClose} onSave={() => onSave(f)} />}>
    <div className="grid g2"><Field label="Name"><input className="input" value={f.name} onChange={(e) => set('name', e.target.value)} /></Field><Field label="Company"><select className="select" value={f.c} disabled={!!v.id} onChange={(e) => set('c', e.target.value)}>{cos.map((c) => <option key={c} value={c}>{COMPANIES[c].short}</option>)}</select></Field></div>
    <Field label="Time slot"><select className="select" value={f.slot} onChange={(e) => set('slot', e.target.value)}>{s.hr.slots.map((x) => <option key={x.id} value={x.id}>{x.name} · {x.start}–{x.end}</option>)}</select></Field>
    <Field label="Working days"><div className="row wrap">{WEEKDAYS.map((d, i) => <label key={d} className="check"><input type="checkbox" checked={f.days.includes(i)} onChange={(e) => set('days', e.target.checked ? [...f.days, i] : f.days.filter((x) => x !== i))} />{d}</label>)}</div></Field>
  </Modal>;
}
function AssignModal({ sh, onClose, onSave }: { sh: Shift; onClose: () => void; onSave: (ids: string[]) => void }) {
  const { emps } = useHR(); const list = emps.filter((e) => e.c === sh.c && e.active); const [sel, setSel] = useState<string[]>(list.filter((e) => e.shift === sh.id).map((e) => e.id));
  return <Modal title={`Assign employees to ${sh.name}`} onClose={onClose} footer={<Foot onClose={onClose} onSave={() => onSave(sel.filter((id) => list.find((e) => e.id === id)?.shift !== sh.id))} label="Assign" />}>
    <div className="small muted mb-16">Ticked employees move to this shift. Untick has no effect; choose another shift to move someone out.</div>
    <div className="col" style={{ gap: 6 }}>{list.map((e) => <label key={e.id} className="check"><input type="checkbox" checked={sel.includes(e.id)} disabled={e.shift === sh.id} onChange={(ev) => setSel(ev.target.checked ? [...sel, e.id] : sel.filter((x) => x !== e.id))} />{e.name} <span className="xs muted">{e.designation}</span></label>)}</div>
  </Modal>;
}
export function Holidays() {
  const { s, cos, w, run, confirm } = useHR(); const [year, setYear] = useState(s.today.slice(0, 4)); const [add, setAdd] = useState(false);
  const rows = s.hr.holidays.filter((h) => cos.includes(h.c) && h.d.startsWith(year));
  const cols: Col<typeof rows[number]>[] = [
    { key: 'd', label: 'Date', render: (h) => fmtDate(h.d), value: (h) => h.d }, { key: 'w', label: 'Day', value: (h) => WEEKDAYS[new Date(h.d + 'T00:00:00Z').getUTCDay()] },
    { key: 'c', label: 'Co.', render: (h) => <CoTag c={h.c} />, value: (h) => h.c }, { key: 'n', label: 'Holiday', render: (h) => <b>{h.name}</b>, value: (h) => h.name },
    { key: 'st', label: '', render: (h) => <Badge t={h.d < s.today ? '' : 'info'}>{h.d < s.today ? 'Past' : 'Upcoming'}</Badge>, value: (h) => (h.d < s.today ? 'Past' : 'Upcoming') },
    ...(w ? [{ key: 'x', label: '', csv: false as const, render: (h: typeof rows[number]) => <button className="btn ghost icon sm" aria-label="Remove" onClick={async (ev) => { ev.stopPropagation(); if (await confirm({ title: `Remove ${h.name}?`, body: 'Attendance for that day will count as a normal working day.', danger: true, confirm: 'Remove' })) run('setHoliday', { ...h, remove: true }, 'Holiday removed'); }}><Trash2 size={14} /></button> }] : []),
  ];
  return <div><PageHeader title="Holidays" crumbs={[['HR & Payroll'], ['Holidays']]} sub="Public holidays by country. Islamic holidays are estimates until the moon sighting is announced; adjust them here when the dates are confirmed." actions={<><select className="select sm" style={{ width: 100 }} value={year} onChange={(e) => setYear(e.target.value)} aria-label="Year">{['2026', '2027'].map((y) => <option key={y}>{y}</option>)}</select>{w && <button className="btn primary" onClick={() => setAdd(true)}><Plus size={15} />Add holiday</button>}</>} />
    <Card flush><DataTable rows={rows} cols={cols} exportName={`holidays-${year}`} pageSize={25} /></Card>
    {add && <HolidayModal onClose={() => setAdd(false)} onSave={(p) => { if (run('setHoliday', p, 'Holiday added')) setAdd(false); }} />}</div>;
}
function HolidayModal({ onClose, onSave }: { onClose: () => void; onSave: (p: { c: CompanyId; d: string; name: string }) => void }) {
  const { s, cos } = useHR(); const [c, setC] = useState<CompanyId>(cos[0]); const [d, setD] = useState(s.today); const [name, setName] = useState('');
  return <Modal title="Add public holiday" onClose={onClose} footer={<Foot onClose={onClose} onSave={() => onSave({ c, d, name })} />}>
    <div className="grid g2"><Field label="Company"><select className="select" value={c} onChange={(e) => setC(e.target.value as CompanyId)}>{cos.map((x) => <option key={x} value={x}>{COMPANIES[x].short}</option>)}</select></Field><Field label="Date"><input className="input" type="date" value={d} onChange={(e) => setD(e.target.value)} /></Field></div>
    <Field label="Holiday name"><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></Field>
  </Modal>;
}
export function PayrollGroups() {
  const { s, cos, emps, w, run } = useHR(); const [edit, setEdit] = useState<PayrollGroup | null>(null);
  const rows = s.hr.groups.filter((g) => cos.includes(g.c));
  const cols: Col<PayrollGroup>[] = [
    { key: 'n', label: 'Payroll group', render: (g) => <><b>{g.name}</b><div className="xs muted mono">{g.id}</div></>, value: (g) => g.name }, { key: 'c', label: 'Co.', render: (g) => <CoTag c={g.c} />, value: (g) => g.c },
    { key: 'd', label: 'Description', value: (g) => g.description }, { key: 'o', label: 'Overtime', render: (g) => (g.overtime ? <CheckCircle2 size={15} color="var(--success)" /> : '—'), value: (g) => (g.overtime ? 'Yes' : 'No') },
    { key: 'p', label: 'Production wages', render: (g) => (g.production ? <CheckCircle2 size={15} color="var(--success)" /> : '—'), value: (g) => (g.production ? 'Yes' : 'No') },
    { key: 'e', label: 'Employees', align: 'r', value: (g) => emps.filter((e) => e.group === g.id && e.active).length },
    { key: 'f', label: 'Monthly fixed pay', align: 'r', render: (g) => fmtMoney(emps.filter((e) => e.group === g.id && e.active).reduce((a, e) => a + H.fixedPay(e), 0), cur(g.c), 0), value: (g) => emps.filter((e) => e.group === g.id && e.active).reduce((a, e) => a + H.fixedPay(e), 0) },
  ];
  return <div><PageHeader title="Payroll Groups" crumbs={[['HR & Payroll'], ['Payroll Groups']]} sub="Groups decide who can earn overtime and production wages, and let you run payroll for one group at a time." actions={w && <button className="btn primary" onClick={() => setEdit({ id: '', c: cos[0], name: '', description: '', overtime: false, production: false })}><Plus size={15} />New group</button>} />
    <Card flush><DataTable rows={rows} cols={cols} onRow={(g) => w && setEdit(g)} exportName="payroll-groups" /></Card>
    {edit && <GroupModal v={edit} onClose={() => setEdit(null)} onSave={(p) => { if (run('setPayrollGroup', p, 'Payroll group saved')) setEdit(null); }} />}</div>;
}
function GroupModal({ v, onClose, onSave }: { v: PayrollGroup; onClose: () => void; onSave: (p: PayrollGroup) => void }) {
  const { cos } = useHR(); const [f, setF] = useState(v); const set = (k: keyof PayrollGroup, x: any) => setF((y) => ({ ...y, [k]: x }));
  return <Modal title={v.id ? `Edit ${v.name}` : 'New payroll group'} onClose={onClose} footer={<Foot onClose={onClose} onSave={() => onSave(f)} />}>
    <div className="grid g2"><Field label="Name"><input className="input" value={f.name} onChange={(e) => set('name', e.target.value)} /></Field><Field label="Company"><select className="select" value={f.c} disabled={!!v.id} onChange={(e) => set('c', e.target.value)}>{cos.map((c) => <option key={c} value={c}>{COMPANIES[c].short}</option>)}</select></Field></div>
    <Field label="Description"><input className="input" value={f.description} onChange={(e) => set('description', e.target.value)} /></Field>
    <div className="row"><label className="check"><input type="checkbox" checked={f.overtime} onChange={(e) => set('overtime', e.target.checked)} />Eligible for overtime</label><label className="check"><input type="checkbox" checked={f.production} onChange={(e) => set('production', e.target.checked)} />Paid production wages</label></div>
  </Modal>;
}

// ---------------- leave ----------------
export function LeaveTable({ rows, self }: { rows: LeaveReq[]; self?: boolean }) {
  const { s, w, run, confirm, user, can } = useHR(); const nav = useNavigate();
  const cols: Col<typeof rows[number]>[] = [
    { key: 'no', label: 'Request', render: (l) => <span className="mono">{l.no}</span>, value: (l) => l.no }, ...(self ? [] : empCols<typeof rows[number]>(s)),
    { key: 't', label: 'Type', value: (l) => l.type }, { key: 'f', label: 'From', render: (l) => fmtDate(l.from), value: (l) => l.from }, { key: 'to', label: 'To', render: (l) => fmtDate(l.to), value: (l) => l.to },
    { key: 'd', label: 'Working days', align: 'r', value: (l) => l.days }, { key: 'r', label: 'Reason', value: (l) => l.reason },
    { key: 'st', label: 'Status', render: (l) => <><Badge>{l.status}</Badge>{l.decidedBy && <div className="xs muted">{l.decidedBy}</div>}</>, value: (l) => l.status },
    { key: 'x', label: '', csv: false, render: (l) => <div className="row" style={{ gap: 4 }}>{l.approval && can('approvals') && <button className="btn sm" onClick={(e) => { e.stopPropagation(); nav(`/approvals?id=${l.approval}`); }}>Approval</button>}
      {(w || l.by === user?.name) && (l.status === 'Pending' || (l.status === 'Approved' && l.from > s.today)) && <button className="btn sm" onClick={async (e) => { e.stopPropagation(); if (await confirm({ title: `Cancel ${l.no}?`, body: 'The days go back to the balance.', danger: true, confirm: 'Cancel leave' })) run('cancelLeave', { no: l.no }, 'Leave cancelled'); }}><X size={13} />Cancel</button>}
      {l.status === 'Returned' && l.by === user?.name && <button className="btn sm" onClick={(e) => { e.stopPropagation(); run('resubmitHR', { no: l.no }, 'Resubmitted for approval'); }}>Resubmit</button>}</div> },
  ];
  return <DataTable rows={[...rows].sort((a, b) => b.from.localeCompare(a.from))} cols={cols} exportName="leave-requests" placeholder="Search employee, type…" searchKeys={(l) => `${ename(s, l.emp)} ${l.type} ${l.no} ${l.reason}`} />;
}
export function Leave() {
  const { s, emps, w } = useHR(); const [qs] = useSearchParams(); const [st, setSt] = useState('Pending'); const [add, setAdd] = useState(qs.get('new') === '1' && w);
  const all = s.hr.leaves.filter((l) => emps.some((e) => e.id === l.emp)); const rows = all.filter((l) => !st || l.status === st);
  const onLeave = all.filter((l) => l.status === 'Approved' && l.from <= s.today && l.to >= s.today);
  return <div><PageHeader title="Leave Requests" crumbs={[['HR & Payroll'], ['Leave Requests']]} sub="Requests count working days only (rest days and public holidays excluded) and are checked against the allowance. Approval runs through Workflow & Approvals." actions={w && <button className="btn primary" onClick={() => setAdd(true)}><Plus size={15} />New leave request</button>} />
    <div className="row wrap mb-16"><div className="seg">{['Pending', 'Approved', 'Rejected', 'Cancelled', ''].map((x) => <button key={x} className={st === x ? 'on' : ''} onClick={() => setSt(x)}>{x || 'All'} ({all.filter((l) => !x || l.status === x).length})</button>)}</div>
      <span className="small muted">On leave today: {onLeave.length ? onLeave.map((l) => ename(s, l.emp)).join(', ') : 'nobody'}</span></div>
    <Card flush><LeaveTable rows={rows} /></Card>
    {add && <LeaveModal onClose={() => setAdd(false)} />}</div>;
}
export function LeaveModal({ onClose, emp }: { onClose: () => void; emp?: string }) {
  const { s, emps, run } = useHR(); const [e, setE] = useState(emp ?? ''); const [type, setType] = useState<LeaveType>('Annual'); const [from, setFrom] = useState(s.today); const [to, setTo] = useState(s.today); const [reason, setReason] = useState('');
  const em = H.emp(s, e); const days = em && from && to && to >= from ? H.workingDays(s, em, from, to) : 0; const bal = em ? H.leaveBalance(s, em, from.slice(0, 4)).find((x) => x.type === type) : undefined;
  return <Modal title="Leave request" onClose={onClose} footer={<Foot onClose={onClose} label="Submit for approval" onSave={() => { if (run('applyLeave', { emp: e, type, from, to, reason }, (l: any) => `${l.no} submitted for approval`)) onClose(); }} />}>
    {!emp && <Field label="Employee"><Combo value={e} onChange={setE} options={empOptions(emps)} placeholder="Choose employee" /></Field>}
    <div className="grid g3"><Field label="Leave type"><select className="select" value={type} onChange={(ev) => setType(ev.target.value as LeaveType)}>{LEAVE_TYPES.map((t) => <option key={t}>{t}</option>)}</select></Field>
      <Field label="From"><input className="input" type="date" value={from} onChange={(ev) => { setFrom(ev.target.value); if (ev.target.value > to) setTo(ev.target.value); }} /></Field><Field label="To"><input className="input" type="date" value={to} min={from} onChange={(ev) => setTo(ev.target.value)} /></Field></div>
    <Field label="Reason"><input className="input" value={reason} onChange={(ev) => setReason(ev.target.value)} placeholder={type === 'Sick' ? 'e.g. medical certificate attached' : ''} /></Field>
    {em && <div className="callout neutral">{days} working day(s). {type === 'Unpaid' ? 'Unpaid leave is deducted from pay in the payrun.' : `${type} balance: ${bal?.balance ?? 0} day(s) (allowance ${bal?.allowance}, taken ${bal?.taken}, pending ${bal?.pending}).`}</div>}
  </Modal>;
}
export function LeaveAllowance() {
  const { s, emps, w, run } = useHR(); const [year, setYear] = useState(s.today.slice(0, 4)); const [edit, setEdit] = useState<{ e: Employee; type: LeaveType; days: number } | null>(null);
  const types = LEAVE_TYPES.filter((t) => t !== 'Unpaid');
  const rows = emps.filter((e) => e.active).map((e) => ({ e, c: e.c, emp: e.id, b: H.leaveBalance(s, e, year) }));
  const cols: Col<typeof rows[number]>[] = [
    ...empCols<typeof rows[number]>(s), { key: 'j', label: 'Joined', render: (x) => fmtDate(x.e.joined), value: (x) => x.e.joined },
    ...types.map((t) => ({ key: t, label: <>{t}<div className="xs muted">balance / allowance</div></>, align: 'r' as const, value: (x: typeof rows[number]) => x.b.find((y) => y.type === t)!.balance,
      render: (x: typeof rows[number]) => { const b = x.b.find((y) => y.type === t)!; return <span className={w ? 'click' : ''} title={`Taken ${b.taken}, pending ${b.pending}${w ? ' · click to change the allowance' : ''}`} onClick={(ev) => { ev.stopPropagation(); if (w) setEdit({ e: x.e, type: t, days: b.allowance }); }}><b>{fmtNum(b.balance, 0)}</b> / {fmtNum(b.allowance, 0)}</span>; } })),
    { key: 'u', label: 'Unpaid taken', align: 'r', value: (x) => x.b.find((y) => y.type === 'Unpaid')!.taken },
  ];
  return <div><PageHeader title="Leave Allowance" crumbs={[['HR & Payroll'], ['Leave Allowance']]} sub="Yearly entitlement per leave type. Defaults follow company policy (annual leave grows after five years' service; Hajj leave after two). Click a cell to override it for one employee." actions={<select className="select sm" style={{ width: 100 }} value={year} onChange={(e) => setYear(e.target.value)} aria-label="Year">{['2026', '2027'].map((y) => <option key={y}>{y}</option>)}</select>} />
    <Card flush><DataTable rows={rows} cols={cols} exportName={`leave-allowance-${year}`} placeholder="Search employee…" searchKeys={(x) => `${x.e.name} ${x.e.id}`} /></Card>
    {edit && <AllowanceModal v={edit} year={year} onClose={() => setEdit(null)} onSave={(days) => { if (run('setAllowance', { emp: edit.e.id, year, type: edit.type, days }, 'Allowance updated')) setEdit(null); }} />}</div>;
}
function AllowanceModal({ v, year, onClose, onSave }: { v: { e: Employee; type: LeaveType; days: number }; year: string; onClose: () => void; onSave: (d: number) => void }) {
  const [d, setD] = useState<number | ''>(v.days);
  return <Modal title={`${v.type} leave ${year} · ${v.e.name}`} onClose={onClose} footer={<Foot onClose={onClose} onSave={() => onSave(num(d))} />}><Field label="Allowance (working days)"><input className="input num" type="number" min={0} value={d} onChange={numIn(setD)} /></Field></Modal>;
}

// ---------------- payroll inputs: overtime, production, additions, deductions ----------------
type InputKind = 'overtime' | 'production' | 'additions' | 'deductions';
function useInputs<K extends InputKind>(k: K, ym: string) {
  const { s, emps } = useHR(); const list = s.hr[k] as any[];
  return list.filter((x) => emps.some((e) => e.id === x.emp) && (x.ym ?? x.d.slice(0, 7)) === ym) as ReturnType<typeof useERP>['hr'][K];
}
const removeCol = <T extends { no: string; payrun?: string }>(w: boolean, run: any, confirm: any): Col<T>[] => [
  { key: 'pr', label: 'Payrun', render: (x) => (x.payrun ? <Link className="mono" to={`/hr/payroll/${x.payrun}`} onClick={(e) => e.stopPropagation()}>{x.payrun}</Link> : <Badge t="warning">Not paid yet</Badge>), value: (x) => x.payrun ?? '' },
  ...(w ? [{ key: 'x', label: '', csv: false as const, render: (x: T) => !x.payrun && <button className="btn ghost icon sm" aria-label="Remove" onClick={async (e) => { e.stopPropagation(); if (await confirm({ title: `Remove ${x.no}?`, body: 'It will not be paid in the payrun.', danger: true, confirm: 'Remove' })) run('removeHRLine', { no: x.no }, `${x.no} removed`); }}><Trash2 size={14} /></button> }] : []),
];
function InputPage({ title, sub, crumb, children, add, addLabel, ym, setYm, extra }: { title: string; sub: string; crumb: string; children: React.ReactNode; add?: () => void; addLabel: string; ym: string; setYm: (v: string) => void; extra?: React.ReactNode }) {
  const { s, w } = useHR();
  return <div><PageHeader title={title} crumbs={[['HR & Payroll'], [crumb]]} sub={sub} actions={<><MonthPick value={ym} onChange={setYm} max={thisYm(s)} />{extra}{w && add && <button className="btn primary" onClick={add}><Plus size={15} />{addLabel}</button>}</>} />{children}</div>;
}
export function Overtime() {
  const { s, emps, run, confirm, w } = useHR(); const [ym, setYm] = useState(thisYm(s)); const [add, setAdd] = useState(false); const rows = useInputs('overtime', ym);
  const cols: Col<typeof rows[number]>[] = [{ key: 'no', label: 'No.', render: (x) => <span className="mono">{x.no}</span>, value: (x) => x.no }, ...empCols<typeof rows[number]>(s), { key: 'd', label: 'Date', render: (x) => fmtDate(x.d), value: (x) => x.d },
    { key: 'k', label: 'Type', render: (x) => <>{x.kind} <span className="xs muted">×{x.rate}</span></>, value: (x) => x.kind }, { key: 'h', label: 'Hours', align: 'r', value: (x) => x.hours }, { key: 'r', label: 'Reason', value: (x) => x.reason },
    { key: 'a', label: 'Amount', align: 'r', render: (x) => fmtMoney(x.amount, cur(x.c)), value: (x) => x.amount }, ...removeCol<typeof rows[number]>(w, run, confirm)];
  return <InputPage title="Overtime" crumb="Overtime" sub="Overtime is paid at the hourly rate (basic ÷ 30 ÷ 8) × 1.25 for normal days and × 1.5 for nights, rest days and holidays, for payroll groups that allow it." ym={ym} setYm={setYm} add={() => setAdd(true)} addLabel="Record overtime">
    <Card flush><DataTable rows={rows} cols={cols} exportName={`overtime-${ym}`} footer={<tr><td colSpan={5}><b>Total</b></td><td className="r num"><b>{fmtNum(rows.reduce((a, x) => a + x.hours, 0), 1)}</b></td><td /><td colSpan={3} /></tr>} /></Card>
    {add && <OvertimeModal emps={emps.filter((e) => s.hr.groups.find((g) => g.id === e.group)?.overtime)} onClose={() => setAdd(false)} />}</InputPage>;
}
function OvertimeModal({ emps, onClose }: { emps: Employee[]; onClose: () => void }) {
  const { s, run } = useHR(); const [e, setE] = useState(''); const [d, setD] = useState(s.today); const [hours, setHours] = useState<number | ''>(2); const [kind, setKind] = useState('Normal'); const [reason, setReason] = useState('');
  const em = H.emp(s, e);
  return <Modal title="Record overtime" onClose={onClose} footer={<Foot onClose={onClose} onSave={() => { if (run('addOvertime', { emp: e, d, hours: num(hours), kind, reason }, (r: any) => `${r.no} recorded`)) onClose(); }} />}>
    <Field label="Employee" hint="Only payroll groups eligible for overtime are listed"><Combo value={e} onChange={setE} options={empOptions(emps)} placeholder="Choose employee" /></Field>
    <div className="grid g3"><Field label="Date"><input className="input" type="date" value={d} max={s.today} onChange={(ev) => setD(ev.target.value)} /></Field><Field label="Hours"><input className="input num" type="number" step={0.5} min={0.5} max={12} value={hours} onChange={numIn(setHours)} /></Field>
      <Field label="Type"><select className="select" value={kind} onChange={(ev) => setKind(ev.target.value)}>{Object.keys(OT_RATES).map((k) => <option key={k}>{k}</option>)}</select></Field></div>
    <Field label="Reason"><input className="input" value={reason} onChange={(ev) => setReason(ev.target.value)} /></Field>
    {em && <div className="callout neutral">{num(hours)} h × {fmtNum(H.hourly(em))} × {OT_RATES[kind]} = <b>{fmtMoney(r2(num(hours) * H.hourly(em) * OT_RATES[kind]), cur(em.c))}</b></div>}
  </Modal>;
}
export function ProductionWages() {
  const { s, emps, run, confirm, w } = useHR(); const [ym, setYm] = useState(thisYm(s)); const [add, setAdd] = useState(false); const rows = useInputs('production', ym);
  const cols: Col<typeof rows[number]>[] = [{ key: 'no', label: 'No.', render: (x) => <span className="mono">{x.no}</span>, value: (x) => x.no }, ...empCols<typeof rows[number]>(s), { key: 'd', label: 'Date', render: (x) => fmtDate(x.d), value: (x) => x.d },
    { key: 't', label: 'Work done', render: (x) => <>{x.task}{x.ref && <div className="xs muted mono">{x.ref}</div>}</>, value: (x) => x.task }, { key: 'u', label: 'Units', align: 'r', value: (x) => x.units }, { key: 'r', label: 'Rate', align: 'r', render: (x) => fmtNum(x.rate), value: (x) => x.rate },
    { key: 'a', label: 'Amount', align: 'r', render: (x) => fmtMoney(x.amount, cur(x.c)), value: (x) => x.amount }, ...removeCol<typeof rows[number]>(w, run, confirm)];
  return <InputPage title="Production Wages" crumb="Production Wages" sub="Piece-rate pay for assembly, installation and maintenance work, added to the payrun for the month the work was done." ym={ym} setYm={setYm} add={() => setAdd(true)} addLabel="Record work">
    <Card flush><DataTable rows={rows} cols={cols} exportName={`production-wages-${ym}`} /></Card>
    {add && <ProdModal emps={emps.filter((e) => s.hr.groups.find((g) => g.id === e.group)?.production)} onClose={() => setAdd(false)} />}</InputPage>;
}
function ProdModal({ emps, onClose }: { emps: Employee[]; onClose: () => void }) {
  const { s, run } = useHR(); const [e, setE] = useState(''); const [d, setD] = useState(s.today); const [task, setTask] = useState('Treadmill assembly & installation'); const [units, setUnits] = useState<number | ''>(1); const [rate, setRate] = useState<number | ''>(''); const [ref, setRef] = useState('');
  const em = H.emp(s, e); const rt = rate === '' ? em?.pieceRate ?? 0 : rate;
  const notes = s.docs.filter((x) => x.type === 'Service Note' && (!em || x.c === em.c)).slice(-30).reverse();
  return <Modal title="Record production work" onClose={onClose} footer={<Foot onClose={onClose} onSave={() => { if (run('addProduction', { emp: e, d, task, units: num(units), rate: rt, ref }, (r: any) => `${r.no} recorded`)) onClose(); }} />}>
    <Field label="Employee"><Combo value={e} onChange={(v) => { setE(v); setRate(''); }} options={empOptions(emps)} placeholder="Choose employee" /></Field>
    <Field label="Work done"><input className="input" value={task} onChange={(ev) => setTask(ev.target.value)} /></Field>
    <div className="grid g3"><Field label="Date"><input className="input" type="date" value={d} max={s.today} onChange={(ev) => setD(ev.target.value)} /></Field><Field label="Units"><input className="input num" type="number" min={1} value={units} onChange={numIn(setUnits)} /></Field><Field label="Rate per unit"><input className="input num" type="number" min={0} value={rate === '' ? em?.pieceRate ?? '' : rate} onChange={numIn(setRate)} /></Field></div>
    <Field label="Service note (optional)"><select className="select" value={ref} onChange={(ev) => setRef(ev.target.value)}><option value="">None</option>{notes.map((x) => <option key={x.no} value={x.no}>{x.no} · {fmtDate(x.d)}</option>)}</select></Field>
    {em && <div className="callout neutral">{num(units)} × {fmtNum(rt)} = <b>{fmtMoney(r2(num(units) * rt), cur(em.c))}</b></div>}
  </Modal>;
}
export function AdditionalPayments() {
  const { s, emps, run, confirm, w, cos } = useHR(); const [ym, setYm] = useState(thisYm(s)); const [add, setAdd] = useState(false); const [comm, setComm] = useState(false); const rows = useInputs('additions', ym);
  const cols: Col<typeof rows[number]>[] = [{ key: 'no', label: 'No.', render: (x) => <span className="mono">{x.no}</span>, value: (x) => x.no }, ...empCols<typeof rows[number]>(s), { key: 'k', label: 'Type', value: (x) => x.kind }, { key: 'n', label: 'Note', value: (x) => x.note },
    { key: 'a', label: 'Amount', align: 'r', render: (x) => fmtMoney(x.amount, cur(x.c)), value: (x) => x.amount }, ...removeCol<typeof rows[number]>(w, run, confirm)];
  return <InputPage title="Additional Payments" crumb="Additional Payments" sub="Commission, bonus, incentives and arrears paid with the month's salary. Commission can be calculated from each salesperson's invoiced sales." ym={ym} setYm={setYm} add={() => setAdd(true)} addLabel="Add payment" extra={w && <button className="btn" onClick={() => setComm(true)}><Calculator size={15} />Calculate commission</button>}>
    <Card flush><DataTable rows={rows} cols={cols} exportName={`additional-payments-${ym}`} /></Card>
    {add && <AddModal ym={ym} onClose={() => setAdd(false)} />}
    {comm && <CommModal ym={ym} cos={cos} onClose={() => setComm(false)} onSave={(c, pct) => { if (run('calcCommission', { c, ym, pct }, (r: string[]) => `${r.length} commission payment(s) added`)) setComm(false); }} />}</InputPage>;
}
function AddModal({ ym, onClose }: { ym: string; onClose: () => void }) {
  const { s, emps, run } = useHR(); const [e, setE] = useState(''); const [m, setM] = useState(ym); const [kind, setKind] = useState('Bonus'); const [amount, setAmount] = useState<number | ''>(''); const [note, setNote] = useState('');
  return <Modal title="Additional payment" onClose={onClose} footer={<Foot onClose={onClose} onSave={() => { if (run('addAddition', { emp: e, ym: m, kind, amount: num(amount), note }, (r: any) => `${r.no} added`)) onClose(); }} />}>
    <Field label="Employee"><Combo value={e} onChange={setE} options={empOptions(emps)} placeholder="Choose employee" /></Field>
    <div className="grid g3"><Field label="Payroll month"><MonthPick value={m} onChange={setM} /></Field><Field label="Type"><select className="select" value={kind} onChange={(ev) => setKind(ev.target.value)}>{ADDITION_KINDS.map((k) => <option key={k}>{k}</option>)}</select></Field><Field label={`Amount${H.emp(s, e) ? ` (${cur(H.emp(s, e)!.c)})` : ''}`}><input className="input num" type="number" min={0} value={amount} onChange={numIn(setAmount)} /></Field></div>
    <Field label="Note"><input className="input" value={note} onChange={(ev) => setNote(ev.target.value)} /></Field>
  </Modal>;
}
function CommModal({ ym, cos, onClose, onSave }: { ym: string; cos: CompanyId[]; onClose: () => void; onSave: (c: CompanyId, pct: number) => void }) {
  const [c, setC] = useState<CompanyId>(cos[0]); const [pct, setPct] = useState<number | ''>(1);
  return <Modal title={`Calculate commission · ${fmtMonth(ym)}`} onClose={onClose} footer={<Foot onClose={onClose} label="Calculate" onSave={() => onSave(c, num(pct))} />}>
    <div className="grid g2"><Field label="Company"><select className="select" value={c} onChange={(e) => setC(e.target.value as CompanyId)}>{cos.map((x) => <option key={x} value={x}>{COMPANIES[x].short}</option>)}</select></Field><Field label="Commission (% of net sales)"><input className="input num" type="number" step={0.1} min={0.1} value={pct} onChange={numIn(setPct)} /></Field></div>
    <div className="small muted">Adds one commission payment per salesperson linked to an employee, based on invoices dated in the month (net of VAT). Salespeople who already have commission for the month are skipped.</div>
  </Modal>;
}
export function Deductions() {
  const { s, run, confirm, w } = useHR(); const [ym, setYm] = useState(thisYm(s)); const [add, setAdd] = useState(false); const rows = useInputs('deductions', ym);
  const cols: Col<typeof rows[number]>[] = [{ key: 'no', label: 'No.', render: (x) => <span className="mono">{x.no}</span>, value: (x) => x.no }, ...empCols<typeof rows[number]>(s), { key: 'd', label: 'Date', render: (x) => fmtDate(x.d), value: (x) => x.d }, { key: 'r', label: 'Reason', value: (x) => x.reason },
    { key: 'acc', label: 'Credited to', render: (x) => <span className="small">{x.account} · {ACCOUNT[x.account]?.name}</span>, value: (x) => x.account },
    { key: 'a', label: 'Amount', align: 'r', render: (x) => fmtMoney(x.amount, cur(x.c)), value: (x) => x.amount }, ...removeCol<typeof rows[number]>(w, run, confirm)];
  return <InputPage title="Deduction over Expenses" crumb="Deductions" sub="Costs the company paid on an employee's behalf (traffic fines, damage, personal phone use) recovered from pay. The recovery is credited back to the expense account." ym={ym} setYm={setYm} add={() => setAdd(true)} addLabel="Add deduction">
    <Card flush><DataTable rows={rows} cols={cols} exportName={`deductions-${ym}`} /></Card>
    {add && <DedModal ym={ym} onClose={() => setAdd(false)} />}</InputPage>;
}
function DedModal({ ym, onClose }: { ym: string; onClose: () => void }) {
  const { s, emps, run } = useHR(); const [e, setE] = useState(''); const [m, setM] = useState(ym); const [reason, setReason] = useState(DEDUCTION_REASONS[0].name); const [account, setAccount] = useState(DEDUCTION_REASONS[0].account); const [amount, setAmount] = useState<number | ''>(''); const [d, setD] = useState(s.today);
  const expAcc = COA.filter((a) => !a.isGroup && /^[56]/.test(a.code)).map((a) => a.code);
  return <Modal title="Deduction over expenses" onClose={onClose} footer={<Foot onClose={onClose} onSave={() => { if (run('addDeduction', { emp: e, ym: m, d, reason, account, amount: num(amount) }, (r: any) => `${r.no} recorded`)) onClose(); }} />}>
    <Field label="Employee"><Combo value={e} onChange={setE} options={empOptions(emps)} placeholder="Choose employee" /></Field>
    <div className="grid g2"><Field label="Reason"><select className="select" value={reason} onChange={(ev) => { setReason(ev.target.value); setAccount(DEDUCTION_REASONS.find((x) => x.name === ev.target.value)!.account); }}>{DEDUCTION_REASONS.map((x) => <option key={x.name}>{x.name}</option>)}</select></Field>
      <Field label="Expense account credited"><AccSelect value={account} onChange={setAccount} list={expAcc} label="Account" /></Field>
      <Field label="Date of the expense"><input className="input" type="date" value={d} max={s.today} onChange={(ev) => setD(ev.target.value)} /></Field><Field label="Recover in payroll month"><MonthPick value={m} onChange={setM} /></Field>
      <Field label="Amount"><input className="input num" type="number" min={0} value={amount} onChange={numIn(setAmount)} /></Field></div>
  </Modal>;
}

// ---------------- expense claims ----------------
export function ClaimTable({ rows, self }: { rows: ClaimRec[]; self?: boolean }) {
  const { s, run, confirm, user, can } = useHR(); const nav = useNavigate();
  const cols: Col<typeof rows[number]>[] = [{ key: 'no', label: 'Claim', render: (x) => <span className="mono">{x.no}</span>, value: (x) => x.no }, ...(self ? [] : empCols<typeof rows[number]>(s)), { key: 'd', label: 'Date', render: (x) => fmtDate(x.d), value: (x) => x.d },
    { key: 'cat', label: 'Category', render: (x) => <>{x.category}<div className="xs muted">{x.desc}</div></>, value: (x) => x.category },
    { key: 'n', label: 'Net', align: 'r', render: (x) => fmtNum(x.net), value: (x) => x.net }, { key: 'v', label: 'VAT', align: 'r', render: (x) => (x.vat ? fmtNum(x.vat) : ''), value: (x) => x.vat },
    { key: 't', label: 'Total', align: 'r', render: (x) => fmtMoney(x.total, cur(x.c)), value: (x) => x.total },
    { key: 'st', label: 'Status', render: (x) => <><Badge>{x.status === 'Approved' ? 'Approved' : x.status}</Badge>{x.payrun && <div className="xs muted mono">{x.payrun}</div>}</>, value: (x) => x.status },
    { key: 'x', label: '', csv: false, render: (x) => <div className="row" style={{ gap: 4 }}>{x.approval && can('approvals') && <button className="btn sm" onClick={(e) => { e.stopPropagation(); nav(`/approvals?id=${x.approval}`); }}>Approval</button>}
      {(x.status === 'Pending' || x.status === 'Returned') && x.by === user?.name && <button className="btn sm" onClick={async (e) => { e.stopPropagation(); if (await confirm({ title: `Withdraw ${x.no}?`, body: 'The approval request is closed.', danger: true, confirm: 'Withdraw' })) run('cancelClaim', { no: x.no }, 'Claim withdrawn'); }}>Withdraw</button>}
      {x.status === 'Returned' && x.by === user?.name && <button className="btn sm" onClick={(e) => { e.stopPropagation(); run('resubmitHR', { no: x.no }, 'Resubmitted'); }}>Resubmit</button>}</div> }];
  return <DataTable rows={[...rows].sort((a, b) => b.d.localeCompare(a.d))} cols={cols} exportName="expense-claims" placeholder="Search employee, category…" searchKeys={(x) => `${ename(s, x.emp)} ${x.no} ${x.category} ${x.desc}`} />;
}
export function ExpenseClaims() {
  const { s, emps, w } = useHR(); const [st, setSt] = useState('Pending'); const [add, setAdd] = useState(false);
  const all = s.hr.claims.filter((x) => emps.some((e) => e.id === x.emp)); const rows = all.filter((x) => !st || x.status === st);
  return <div><PageHeader title="Expense Claims" crumbs={[['HR & Payroll'], ['Expense Claims']]} sub="Out-of-pocket expenses. When approved the expense and input VAT post to the ledger against salaries payable, and the amount is reimbursed with the next payrun." actions={w && <button className="btn primary" onClick={() => setAdd(true)}><Plus size={15} />New claim</button>} />
    <div className="row wrap mb-16"><div className="seg">{['Pending', 'Approved', 'Paid', 'Rejected', ''].map((x) => <button key={x} className={st === x ? 'on' : ''} onClick={() => setSt(x)}>{x === 'Approved' ? 'Approved, to reimburse' : x || 'All'} ({all.filter((y) => !x || y.status === x).length})</button>)}</div></div>
    <Card flush><ClaimTable rows={rows} /></Card>
    {add && <ClaimModal onClose={() => setAdd(false)} />}</div>;
}
export function ClaimModal({ onClose, emp }: { onClose: () => void; emp?: string }) {
  const { s, emps, run } = useHR(); const [e, setE] = useState(emp ?? ''); const [d, setD] = useState(s.today); const [category, setCategory] = useState(CLAIM_CATEGORIES[0].name); const [net, setNet] = useState<number | ''>(''); const [vat, setVat] = useState(true); const [desc, setDesc] = useState('');
  const em = H.emp(s, e); const cat = CLAIM_CATEGORIES.find((x) => x.name === category)!; const tax = em && vat && cat.vat ? r2((num(net) * COMPANIES[em.c].vatRate) / 100) : 0;
  return <Modal title="Expense claim" onClose={onClose} footer={<Foot onClose={onClose} label="Submit for approval" onSave={() => { if (run('createClaim', { emp: e, d, category, net: num(net), vat: vat && cat.vat, desc }, (r: any) => `${r.no} submitted for approval`)) onClose(); }} />}>
    {!emp && <Field label="Employee"><Combo value={e} onChange={setE} options={empOptions(emps)} placeholder="Choose employee" /></Field>}
    <div className="grid g3"><Field label="Date paid"><input className="input" type="date" value={d} max={s.today} onChange={(ev) => setD(ev.target.value)} /></Field><Field label="Category"><select className="select" value={category} onChange={(ev) => setCategory(ev.target.value)}>{CLAIM_CATEGORIES.map((x) => <option key={x.name}>{x.name}</option>)}</select></Field><Field label="Amount before VAT"><input className="input num" type="number" min={0} value={net} onChange={numIn(setNet)} /></Field></div>
    <Field label="Description"><input className="input" value={desc} onChange={(ev) => setDesc(ev.target.value)} /></Field>
    {cat.vat && <label className="check"><input type="checkbox" checked={vat} onChange={(ev) => setVat(ev.target.checked)} />Tax invoice with VAT (recoverable)</label>}
    {em && <div className="callout neutral mt-16">Total {fmtMoney(r2(num(net) + tax), cur(em.c))}{tax ? ` including VAT ${fmtNum(tax)}` : ''}. Expense account {cat.account} · {ACCOUNT[cat.account].name}.</div>}
  </Modal>;
}

// ---------------- cash advances and loans ----------------
export function LoanTable({ rows, self }: { rows: LoanRec[]; self?: boolean }) {
  const { s, w, run, confirm, user, can } = useHR(); const nav = useNavigate(); const [pay, setPay] = useState<string | null>(null);
  const cols: Col<typeof rows[number]>[] = [{ key: 'no', label: 'Request', render: (x) => <span className="mono">{x.no}</span>, value: (x) => x.no }, ...(self ? [] : empCols<typeof rows[number]>(s)),
    { key: 'k', label: 'Type', value: (x) => x.kind }, { key: 'd', label: 'Requested', render: (x) => fmtDate(x.applied), value: (x) => x.applied },
    { key: 'a', label: 'Amount', align: 'r', render: (x) => fmtMoney(x.amount, cur(x.c)), value: (x) => x.amount }, { key: 'i', label: 'Recovery', render: (x) => `${x.instalments} × from ${fmtMonth(x.startYm)}`, value: (x) => x.instalments },
    { key: 'o', label: 'Outstanding', align: 'r', render: (x) => (x.status === 'Disbursed' ? fmtNum(H.outstanding(x)) : ''), value: (x) => (x.status === 'Disbursed' ? H.outstanding(x) : 0) },
    { key: 'st', label: 'Status', render: (x) => <><Badge>{x.status === 'Disbursed' ? 'Paid' : x.status}</Badge>{x.voucher && <div className="xs muted mono">{x.voucher.no}</div>}</>, value: (x) => x.status },
    { key: 'x', label: '', csv: false, render: (x) => <div className="row" style={{ gap: 4 }}>{x.approval && can('approvals') && <button className="btn sm" onClick={(e) => { e.stopPropagation(); nav(`/approvals?id=${x.approval}`); }}>Approval</button>}
      {x.status === 'Approved' && (w || can('finance', 'write')) && <button className="btn sm primary" onClick={(e) => { e.stopPropagation(); setPay(x.no); }}><Banknote size={13} />Pay</button>}
      {['Pending', 'Approved', 'Returned'].includes(x.status) && (w || x.by === user?.name) && <button className="btn sm" onClick={async (e) => { e.stopPropagation(); if (await confirm({ title: `Cancel ${x.no}?`, body: 'The request is closed and will not be paid.', danger: true, confirm: 'Cancel request' })) run('cancelLoan', { no: x.no }, 'Request cancelled'); }}>Cancel</button>}
      {x.status === 'Returned' && x.by === user?.name && <button className="btn sm" onClick={(e) => { e.stopPropagation(); run('resubmitHR', { no: x.no }, 'Resubmitted'); }}>Resubmit</button>}</div> }];
  const l = pay ? s.hr.loans.find((x) => x.no === pay) : undefined;
  return <><DataTable rows={[...rows].sort((a, b) => b.applied.localeCompare(a.applied))} cols={cols} exportName="advances-loans" placeholder="Search employee…" searchKeys={(x) => `${ename(s, x.emp)} ${x.no} ${x.reason}`} />
    {l && <LoanPayModal l={l} onClose={() => setPay(null)} />}</>;
}
function LoanPayModal({ l, onClose }: { l: LoanRec; onClose: () => void }) {
  const { s, run } = useHR(); const [d, setD] = useState(s.today); const [account, setAccount] = useState('1120');
  return <Modal title={`Cash advance / loan voucher · ${l.no}`} onClose={onClose} footer={<Foot onClose={onClose} label="Post voucher" onSave={() => { if (run('disburseLoan', { no: l.no, d, account }, (r: any) => `Paid ${r.no} (${r.voucher.no})`)) onClose(); }} />}>
    <div className="callout neutral mb-16">{ename(s, l.emp)} · {l.kind} of <b>{fmtMoney(l.amount, cur(l.c))}</b>, recovered in {l.instalments} instalment(s) from {fmtMonth(l.startYm)}. Posts Dr 1450 Employee Advances & Loans, Cr the bank or cash account.</div>
    <div className="grid g2"><Field label="Payment date"><input className="input" type="date" value={d} max={s.today} onChange={(e) => setD(e.target.value)} /></Field><Field label="Paid from"><AccSelect value={account} onChange={setAccount} list={CASH} label="Paid from" /></Field></div>
  </Modal>;
}
export function LoanRequests() {
  const { s, emps, w } = useHR(); const [st, setSt] = useState('Pending'); const [add, setAdd] = useState(false);
  const all = s.hr.loans.filter((x) => emps.some((e) => e.id === x.emp)); const rows = all.filter((x) => !st || x.status === st);
  return <div><PageHeader title="Cash Advance / Loan Requests" crumbs={[['HR & Payroll'], ['Advance & Loan Requests']]} sub="Salary advances (up to one month's fixed pay, recovered over 1–3 months) and staff loans (up to three months' basic, recovered over up to 12 months). Approval runs through Workflow & Approvals." actions={w && <button className="btn primary" onClick={() => setAdd(true)}><Plus size={15} />New request</button>} />
    <div className="row wrap mb-16"><div className="seg">{['Pending', 'Approved', 'Disbursed', 'Closed', 'Rejected', ''].map((x) => <button key={x} className={st === x ? 'on' : ''} onClick={() => setSt(x)}>{x === 'Approved' ? 'Approved, to pay' : x === 'Disbursed' ? 'Paid, recovering' : x || 'All'} ({all.filter((y) => !x || y.status === x).length})</button>)}</div></div>
    <Card flush><LoanTable rows={rows} /></Card>
    {add && <LoanModal onClose={() => setAdd(false)} />}</div>;
}
export function LoanModal({ onClose, emp }: { onClose: () => void; emp?: string }) {
  const { s, emps, run } = useHR(); const [e, setE] = useState(emp ?? ''); const [kind, setKind] = useState<'Cash Advance' | 'Loan'>('Cash Advance'); const [amount, setAmount] = useState<number | ''>(''); const [n, setN] = useState<number | ''>(1); const [start, setStart] = useState(thisYm(s)); const [reason, setReason] = useState('');
  const em = H.emp(s, e);
  return <Modal title="Cash advance / loan request" onClose={onClose} footer={<Foot onClose={onClose} label="Submit for approval" onSave={() => { if (run('requestLoan', { emp: e, kind, amount: num(amount), instalments: num(n), startYm: start, reason }, (r: any) => `${r.no} submitted for approval`)) onClose(); }} />}>
    {!emp && <Field label="Employee"><Combo value={e} onChange={setE} options={empOptions(emps)} placeholder="Choose employee" /></Field>}
    <div className="grid g2"><Field label="Type"><select className="select" value={kind} onChange={(ev) => setKind(ev.target.value as any)}><option>Cash Advance</option><option>Loan</option></select></Field><Field label={`Amount${em ? ` (${cur(em.c)})` : ''}`}><input className="input num" type="number" min={0} value={amount} onChange={numIn(setAmount)} /></Field>
      <Field label="Instalments (months)"><input className="input num" type="number" min={1} max={kind === 'Loan' ? 12 : 3} value={n} onChange={numIn(setN)} /></Field><Field label="Recovery starts"><MonthPick value={start} onChange={setStart} /></Field></div>
    <Field label="Reason"><input className="input" value={reason} onChange={(ev) => setReason(ev.target.value)} /></Field>
    {em && <div className="callout neutral">Limit: {fmtMoney(kind === 'Loan' ? em.basic * 3 : H.fixedPay(em), cur(em.c))}. Monthly recovery {num(n) ? fmtMoney(r2(num(amount) / num(n)), cur(em.c)) : '—'}.</div>}
  </Modal>;
}
export function LoanVouchers() {
  const { s, emps } = useHR(); const all = s.hr.loans.filter((x) => emps.some((e) => e.id === x.emp));
  const toPay = all.filter((x) => x.status === 'Approved'); const paid = all.filter((x) => x.voucher);
  const cols: Col<typeof paid[number]>[] = [{ key: 'v', label: 'Voucher', render: (x) => <span className="mono">{x.voucher!.no}</span>, value: (x) => x.voucher!.no }, ...empCols<typeof paid[number]>(s), { key: 'd', label: 'Paid on', render: (x) => fmtDate(x.voucher!.d), value: (x) => x.voucher!.d },
    { key: 'k', label: 'Type', render: (x) => <>{x.kind}<div className="xs muted mono">{x.no}</div></>, value: (x) => x.kind }, { key: 'acc', label: 'From', render: (x) => ACCOUNT[x.voucher!.account].name, value: (x) => x.voucher!.account },
    { key: 'a', label: 'Amount', align: 'r', render: (x) => fmtMoney(x.amount, cur(x.c)), value: (x) => x.amount },
    { key: 'r', label: 'Recovered', align: 'r', render: (x) => fmtNum(r2(x.amount - H.outstanding(x))), value: (x) => r2(x.amount - H.outstanding(x)) },
    { key: 'o', label: 'Outstanding', align: 'r', render: (x) => <b>{fmtNum(H.outstanding(x))}</b>, value: (x) => H.outstanding(x) },
    { key: 'sc', label: 'Schedule', csv: false, render: (x) => <span className="xs">{x.schedule.map((y) => `${fmtMonth(y.ym)} ${fmtNum(y.amount, 0)}${y.payrun ? ' ✓' : ''}`).join(' · ')}</span> },
    { key: 'st', label: 'Status', render: (x) => <Badge>{x.status === 'Disbursed' ? 'Recovering' : x.status}</Badge>, value: (x) => x.status }];
  return <div><PageHeader title="Cash Advance / Loan Vouchers" crumbs={[['HR & Payroll'], ['Advance & Loan Vouchers']]} sub="Payment of approved requests (Dr Employee Advances & Loans, Cr bank) and their recovery through payroll, one instalment per payrun." />
    {toPay.length > 0 && <Card title={`Approved, waiting for payment (${toPay.length})`} flush className="mb-16"><LoanTable rows={toPay} /></Card>}
    <Card flush><DataTable rows={[...paid].sort((a, b) => b.voucher!.d.localeCompare(a.voucher!.d))} cols={cols} exportName="loan-vouchers" placeholder="Search employee…" searchKeys={(x) => `${ename(s, x.emp)} ${x.no} ${x.voucher!.no}`} /></Card></div>;
}
