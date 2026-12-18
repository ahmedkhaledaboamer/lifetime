// HR & payroll engine: employees, attendance, leave, overtime, claims, additions, deductions,
// production wages, cash advances and loans, and monthly payruns that post to the general ledger.
import * as E from './core';
import { State, fail, postGL, companyCur, Approval } from './core';
import { ACCOUNT, COMPANIES, CompanyId, ApprovalKind, COST_CENTRE } from '../data/masters';
import {
  Employee, HRState, LeaveReq, LeaveType, LEAVE_TYPES, PAID_LEAVE, AttStatus, AttMark, Payrun, Slip, LoanRec, ClaimRec,
  defaultAllowance, SOCIAL, OT_RATES, CLAIM_CATEGORIES, ADDITION_KINDS, DEDUCTION_REASONS, Holiday, Shift, TimeSlot, PayrollGroup,
} from '../data/hr';
import { addDays, addMonths, daysInMonth, dow, monthEnd, r2, fmtMoney } from '../lib/format';

const CASH = ['1110', '1120', '1130'];
export const HR_KINDS: ApprovalKind[] = ['Leave Request', 'Expense Claim', 'Cash Advance / Loan'];
const hr = (s: State): HRState => s.hr;
export const emp = (s: State, id: string) => hr(s).employees.find((e) => e.id === id);
const need = (s: State, id: string) => emp(s, id) ?? fail('Choose an employee');
export const empOfUser = (s: State, name?: string) => (name ? hr(s).employees.find((e) => e.name === name && e.active) : undefined);
const ymOf = (d: string) => d.slice(0, 7);
const validDate = (d?: string) => !!d && /^\d{4}-\d{2}-\d{2}$/.test(d);
const validYm = (ym?: string) => !!ym && /^\d{4}-\d{2}$/.test(ym);
const audit = (s: State, action: string, ref: string) => { if (!s.seeding) s.audit.unshift({ at: s.today, user: s.user, action, ref }); };
const glBal = (s: State, c: CompanyId, a: string) => r2(s.gl.reduce((x, g) => (g.c === c && g.a === a ? x + g.dr - g.cr : x), 0));
export function hrNo(s: State, prefix: string, c: CompanyId, d: string) {
  const key = `${prefix}-${c}-${d.slice(2, 4)}`; s.counters[key] = (s.counters[key] || 0) + 1;
  return `${key}-${String(s.counters[key]).padStart(5, '0')}`;
}
/** Monthly fixed pay: basic plus allowances. */
export const fixedPay = (e: Employee) => r2(e.basic + e.housing + e.transport + e.other);
export const hourly = (e: Employee) => r2(e.basic / 30 / 8);
const isNational = (e: Employee) => e.nationality === SOCIAL[e.c].nationality;

// ---------------- calendar and attendance ----------------
export const holiday = (s: State, c: CompanyId, d: string) => hr(s).holidays.find((h) => h.c === c && h.d === d);
export const shiftOf = (s: State, e: Employee) => hr(s).shifts.find((x) => x.id === e.shift) ?? hr(s).shifts.find((x) => x.c === e.c)!;
export const slotOf = (s: State, sh: Shift) => hr(s).slots.find((x) => x.id === sh.slot) ?? hr(s).slots[0];
export const workingDay = (s: State, e: Employee, d: string) => shiftOf(s, e).days.includes(dow(d)) && !holiday(s, e.c, d);
/** Working days between two dates (inclusive) on the employee's shift, excluding public holidays. */
export function workingDays(s: State, e: Employee, from: string, to: string) {
  let n = 0; for (let d = from; d <= to; d = addDays(d, 1)) if (workingDay(s, e, d)) n++; return n;
}
const hash = (str: string) => { let x = 2166136261; for (let i = 0; i < str.length; i++) { x ^= str.charCodeAt(i); x = Math.imul(x, 16777619); }
  x ^= x >>> 16; x = Math.imul(x, 0x85ebca6b); x ^= x >>> 13; x = Math.imul(x, 0xc2b2ae35); x ^= x >>> 16; return (x >>> 0) / 4294967296; };
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const toTime = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export interface DayAtt { d: string; status: AttStatus | 'Scheduled'; in?: string; out?: string; lateMin: number; hours: number; leave?: LeaveType; holiday?: string; marked?: AttMark }
const leaveOn = (s: State, empId: string, d: string) => hr(s).leaves.find((l) => l.emp === empId && l.status === 'Approved' && l.from <= d && l.to >= d);
/** One day of attendance: a manual mark wins, then approved leave, holidays and rest days, then the (simulated) biometric punches. */
export function dayAttendance(s: State, e: Employee, d: string): DayAtt | undefined {
  if (d < e.joined || (e.left && d > e.left)) return undefined;
  const sh = shiftOf(s, e); const sl = slotOf(s, sh); const hol = holiday(s, e.c, d); const rest = !sh.days.includes(dow(d));
  const mark = hr(s).att[`${e.id}|${d}`];
  const span = (i?: string, o?: string) => (i && o ? Math.max(0, r2((toMin(o) - toMin(i) - sl.breakMin) / 60)) : 0);
  if (mark) {
    const late = mark.in ? Math.max(0, toMin(mark.in) - toMin(sl.start) - sl.grace) : 0;
    return { d, status: mark.status, in: mark.in, out: mark.out, lateMin: mark.status === 'Late' ? late : 0, hours: span(mark.in, mark.out), marked: mark };
  }
  const lv = leaveOn(s, e.id, d);
  if (hol) return { d, status: 'Holiday', lateMin: 0, hours: 0, holiday: hol.name };
  if (rest) return { d, status: 'Weekend', lateMin: 0, hours: 0 };
  if (lv) return { d, status: 'On Leave', lateMin: 0, hours: 0, leave: lv.type };
  if (d > s.today) return { d, status: 'Scheduled', lateMin: 0, hours: 0 };
  const r = hash(`${e.id}|${d}`), r2_ = hash(`${d}|${e.id}`), r3 = hash(`${e.id}${d}x`);
  if (r < 0.008 && e.group.endsWith('OPS')) return { d, status: 'Absent', lateMin: 0, hours: 0 }; // occasional no-shows in warehouse and service crews
  const start = toMin(sl.start), end = toMin(sl.end);
  const lateIn = r < 0.09; const inM = lateIn ? start + sl.grace + 1 + Math.floor(r2_ * 40) : start - 15 + Math.floor(r2_ * (15 + sl.grace));
  const outM = end + Math.floor(r3 * 35);
  const i = toTime(inM); const o = d === s.today ? undefined : toTime(outM);
  return { d, status: lateIn ? 'Late' : 'Present', in: i, out: o, lateMin: lateIn ? inM - start - sl.grace : 0, hours: span(i, o) };
}
export function monthAttendance(s: State, e: Employee, ym: string) {
  const days: DayAtt[] = []; const end = monthEnd(ym + '-01');
  for (let d = ym + '-01'; d <= end; d = addDays(d, 1)) { const a = dayAttendance(s, e, d); if (a) days.push(a); }
  const count = (st: string) => days.filter((x) => x.status === st).length;
  const unpaid = days.filter((x) => x.status === 'On Leave' && x.leave && !PAID_LEAVE[x.leave]).length;
  return {
    days, present: count('Present') + count('Late') + count('Half Day') * 0.5, late: count('Late'), absent: count('Absent') + count('Half Day') * 0.5, leave: count('On Leave'), unpaid,
    holidays: count('Holiday'), weekends: count('Weekend'), scheduled: count('Scheduled'), lateMin: days.reduce((a, x) => a + x.lateMin, 0), hours: r2(days.reduce((a, x) => a + x.hours, 0)),
  };
}
/** True when a submitted payrun already covers this employee for the month, so the month's inputs are frozen. */
export const payrollDone = (s: State, empId: string, ym: string) => hr(s).payruns.some((p) => p.ym === ym && p.status !== 'Draft' && p.status !== 'Cancelled' && p.slips.some((x) => x.emp === empId));
const notFrozen = (s: State, e: Employee, d: string, what: string) => { if (payrollDone(s, e.id, ymOf(d))) fail(`Payroll for ${ymOf(d)} is already processed for ${e.name}. ${what} cannot be changed for that month.`); };

export function markAttendance(s: State, p: { emp: string; d: string; status: AttStatus; in?: string; out?: string; note?: string; clear?: boolean }) {
  const e = need(s, p.emp); if (!validDate(p.d)) fail('Enter a date');
  if (p.d > s.today) fail('Attendance cannot be marked for a future date');
  if (p.d < e.joined) fail(`${e.name} joined on ${e.joined}`);
  notFrozen(s, e, p.d, 'Attendance');
  const k = `${e.id}|${p.d}`;
  if (p.clear) { delete hr(s).att[k]; audit(s, `Cleared attendance correction for ${p.d}`, e.id); return; }
  if (!['Present', 'Late', 'Absent', 'Half Day', 'On Leave', 'Holiday', 'Weekend'].includes(p.status)) fail('Choose a status');
  const timed = p.status === 'Present' || p.status === 'Late' || p.status === 'Half Day';
  if (timed && !(p.in && /^\d{2}:\d{2}$/.test(p.in))) fail('Enter the check-in time');
  if (timed && p.out && toMin(p.out) <= toMin(p.in!)) fail('Check-out must be after check-in');
  hr(s).att[k] = { emp: e.id, d: p.d, status: p.status, in: timed ? p.in : undefined, out: timed ? p.out || undefined : undefined, note: p.note?.trim() || undefined, by: s.user, at: s.today };
  audit(s, `Corrected attendance for ${p.d}: ${p.status}`, e.id);
}

// ---------------- leave ----------------
export const allowanceOf = (s: State, e: Employee, type: LeaveType, year: string) => hr(s).allowance[`${e.id}|${year}|${type}`] ?? defaultAllowance(e.c, type, e.joined, year);
export function leaveBalance(s: State, e: Employee, year: string) {
  return LEAVE_TYPES.map((type) => {
    const ls = hr(s).leaves.filter((l) => l.emp === e.id && l.type === type && l.from.startsWith(year));
    const taken = ls.filter((l) => l.status === 'Approved').reduce((a, l) => a + l.days, 0);
    const pending = ls.filter((l) => l.status === 'Pending').reduce((a, l) => a + l.days, 0);
    const allowance = allowanceOf(s, e, type, year);
    return { type, allowance, taken, pending, balance: r2(allowance - taken - pending) };
  });
}
export function setAllowance(s: State, p: { emp: string; year: string; type: LeaveType; days: number }) {
  const e = need(s, p.emp); if (!LEAVE_TYPES.includes(p.type)) fail('Choose a leave type');
  if (!(p.days >= 0 && p.days <= 60)) fail('Allowance must be between 0 and 60 days');
  hr(s).allowance[`${e.id}|${p.year}|${p.type}`] = r2(p.days);
  audit(s, `Set ${p.type} leave allowance ${p.year} to ${p.days} days`, e.id);
}
export function applyLeave(s: State, p: { emp: string; type: LeaveType; from: string; to: string; reason?: string; applied?: string; status?: 'Approved'; decidedBy?: string }) {
  const e = need(s, p.emp); if (!LEAVE_TYPES.includes(p.type)) fail('Choose a leave type');
  if (!validDate(p.from) || !validDate(p.to)) fail('Enter the leave dates');
  if (p.to < p.from) fail('The end date is before the start date');
  if (p.from < e.joined) fail(`${e.name} joined on ${e.joined}`);
  if (p.from.slice(0, 4) !== p.to.slice(0, 4)) fail('Split leave that crosses the year end into two requests');
  const days = workingDays(s, e, p.from, p.to); if (!days) fail('There are no working days in this period (weekends and public holidays are excluded)');
  if (hr(s).leaves.some((l) => l.emp === e.id && (l.status === 'Pending' || l.status === 'Approved') && l.from <= p.to && l.to >= p.from)) fail(`${e.name} already has leave in this period`);
  for (let d = p.from; d <= p.to; d = addDays(d, 1)) if (payrollDone(s, e.id, ymOf(d)) && !PAID_LEAVE[p.type]) fail(`Payroll for ${ymOf(d)} is already processed. Unpaid leave for that month must be adjusted in the next payrun.`);
  if (p.type !== 'Unpaid') { const b = leaveBalance(s, e, p.from.slice(0, 4)).find((x) => x.type === p.type)!; if (days > b.balance) fail(`Not enough ${p.type.toLowerCase()} leave: ${b.balance} day(s) available, ${days} requested`); }
  if (!p.reason?.trim() && p.type !== 'Annual') fail('Give a reason for this leave');
  const applied = p.applied ?? s.today;
  const l: LeaveReq = { no: hrNo(s, 'LV', e.c, applied), emp: e.id, c: e.c, type: p.type, from: p.from, to: p.to, days, reason: p.reason?.trim() || 'Annual leave', status: 'Pending', applied, by: s.user };
  hr(s).leaves.push(l);
  if (p.status === 'Approved') { l.status = 'Approved'; l.decidedBy = p.decidedBy ?? s.user; }
  else requestHR(s, 'Leave Request', l.no, e.c, days, 'days', `${e.name} · ${p.type} leave ${p.from} to ${p.to}`, `${days} working day(s) of ${p.type.toLowerCase()} leave.`, applied);
  audit(s, `Applied for ${p.type} leave (${days} days)`, l.no);
  return l;
}
export function cancelLeave(s: State, p: { no: string }) {
  const l = hr(s).leaves.find((x) => x.no === p.no) ?? fail('Leave request not found');
  if (l.status !== 'Pending' && l.status !== 'Approved') fail(`This request is already ${l.status.toLowerCase()}`);
  if (l.status === 'Approved' && l.from <= s.today) fail('Leave that has started cannot be cancelled. Correct the attendance instead.');
  l.status = 'Cancelled'; withdraw(s, l.approval);
  audit(s, 'Cancelled leave request', l.no);
}

// ---------------- approvals (Workflow & Approvals) ----------------
function requestHR(s: State, kind: ApprovalKind, no: string, c: CompanyId, amount: number, cur: string, summary: string, reason: string, at: string) {
  const id = `APR-${String(s.approvals.length + 1).padStart(4, '0')}`;
  s.approvals.unshift({ id, kind, docNo: no, c, requester: s.user, amount, cur, submitted: at, status: 'Pending', summary: `${kind} ${no} · ${summary}`, reason, history: [{ at, user: s.user, action: 'Submitted for approval', comment: reason }] });
  const rec = findRec(s, no); if (rec) rec.approval = id;
  if (!s.seeding) E.note(s, 'warning', `Approval needed: ${kind}`, `${no} · ${summary}`, `/approvals?id=${id}`);
}
function withdraw(s: State, id?: string) { const a = id && s.approvals.find((x) => x.id === id); if (a && a.status === 'Pending') { a.status = 'Rejected'; a.history.push({ at: s.today, user: s.user, action: 'Withdrawn by requester' }); } }
export function findRec(s: State, no: string): LeaveReq | ClaimRec | LoanRec | undefined {
  return hr(s).leaves.find((x) => x.no === no) ?? hr(s).claims.find((x) => x.no === no) ?? hr(s).loans.find((x) => x.no === no);
}
/** Called by decideApproval for HR requests. */
function decideHR(s: State, a: Approval, action: 'Approve' | 'Reject' | 'Return', at: string) {
  const rec = findRec(s, a.docNo) ?? fail('Request not found');
  if (rec.status !== 'Pending') fail(`This request is already ${String(rec.status).toLowerCase()}`);
  if (action === 'Approve') {
    if (a.kind === 'Leave Request') {
      const l = rec as LeaveReq; const e = need(s, l.emp);
      if (l.type !== 'Unpaid') { const b = leaveBalance(s, e, l.from.slice(0, 4)).find((x) => x.type === l.type)!; if (b.balance < 0) fail(`Not enough ${l.type.toLowerCase()} leave left to approve this request`); }
      l.status = 'Approved'; l.decidedBy = s.user;
    } else if (a.kind === 'Expense Claim') postClaim(s, rec as ClaimRec, at);
    else (rec as LoanRec).status = 'Approved';
  } else { rec.status = action === 'Reject' ? 'Rejected' : 'Returned'; if ('decidedBy' in rec || a.kind === 'Leave Request') (rec as LeaveReq).decidedBy = s.user; }
}
E.approvalHooks['Leave Request'] = decideHR; E.approvalHooks['Expense Claim'] = decideHR; E.approvalHooks['Cash Advance / Loan'] = decideHR;
/** Sends a returned request back for approval. */
export function resubmitHR(s: State, p: { no: string; comment?: string }) {
  const rec = findRec(s, p.no) ?? fail('Request not found'); if (rec.status !== 'Returned') fail('Only requests returned for revision can be resubmitted');
  const a = s.approvals.find((x) => x.id === rec.approval); rec.status = 'Pending';
  if (a) { a.status = 'Pending'; a.history.push({ at: s.today, user: s.user, action: 'Resubmitted', comment: p.comment }); }
}

// ---------------- overtime, production wages, additions, deductions ----------------
export function addOvertime(s: State, p: { emp: string; d: string; hours: number; kind: string; reason?: string }) {
  const e = need(s, p.emp); const g = hr(s).groups.find((x) => x.id === e.group);
  if (!g?.overtime) fail(`${e.name} is in the ${g?.name ?? 'current'} payroll group, which is not eligible for overtime`);
  if (!validDate(p.d) || p.d > s.today) fail('Enter the date the overtime was worked (not in the future)');
  if (!(p.hours > 0 && p.hours <= 12)) fail('Overtime must be between 0.5 and 12 hours a day');
  const rate = OT_RATES[p.kind] ?? fail('Choose the overtime type'); notFrozen(s, e, p.d, 'Overtime');
  const r = { no: hrNo(s, 'OT', e.c, p.d), emp: e.id, c: e.c, d: p.d, hours: r2(p.hours), kind: p.kind, rate, amount: r2(p.hours * hourly(e) * rate), reason: p.reason?.trim() || '', by: s.user };
  hr(s).overtime.push(r); audit(s, `Recorded ${p.hours} h overtime`, r.no); return r;
}
export function addProduction(s: State, p: { emp: string; d: string; task: string; units: number; rate?: number; ref?: string }) {
  const e = need(s, p.emp); const g = hr(s).groups.find((x) => x.id === e.group);
  if (!g?.production) fail(`${e.name}'s payroll group does not pay production wages`);
  if (!validDate(p.d) || p.d > s.today) fail('Enter the date the work was done (not in the future)');
  if (!p.task?.trim()) fail('Describe the work done');
  if (!(p.units > 0 && Number.isInteger(Number(p.units)))) fail('Enter the number of units as a whole number');
  const rate = r2(Number(p.rate || e.pieceRate || 0)); if (!(rate > 0)) fail('Enter the piece rate');
  notFrozen(s, e, p.d, 'Production wages');
  const r = { no: hrNo(s, 'PW', e.c, p.d), emp: e.id, c: e.c, d: p.d, task: p.task.trim(), units: Number(p.units), rate, amount: r2(Number(p.units) * rate), ref: p.ref?.trim() || undefined, by: s.user };
  hr(s).production.push(r); audit(s, `Recorded production wage: ${r.units} × ${r.task}`, r.no); return r;
}
export function addAddition(s: State, p: { emp: string; ym: string; kind: string; amount: number; note?: string }) {
  const e = need(s, p.emp); if (!ADDITION_KINDS.includes(p.kind)) fail('Choose the payment type');
  if (!validYm(p.ym)) fail('Choose the payroll month'); if (!(p.amount > 0)) fail('Enter an amount');
  notFrozen(s, e, p.ym + '-01', 'Additional payments');
  const r = { no: hrNo(s, 'ADD', e.c, p.ym + '-01'), emp: e.id, c: e.c, ym: p.ym, kind: p.kind, amount: r2(p.amount), note: p.note?.trim() || '', by: s.user };
  hr(s).additions.push(r); audit(s, `Added ${p.kind.toLowerCase()} ${fmtMoney(r.amount, companyCur(e.c))}`, r.no); return r;
}
/** Commission at a flat percentage of each salesperson's invoiced sales (net of VAT and returns) for the month. */
export function calcCommission(s: State, p: { c: CompanyId; ym: string; pct: number }) {
  if (!(p.pct > 0 && p.pct <= 10)) fail('Commission must be between 0.1% and 10%');
  const out: string[] = [];
  for (const e of hr(s).employees.filter((x) => x.c === p.c && x.sp && x.active)) {
    if (hr(s).additions.some((a) => a.emp === e.id && a.ym === p.ym && a.kind === 'Commission')) continue;
    const sales = s.docs.filter((d) => d.type === 'Sales Invoice' && d.c === p.c && d.sp === e.sp && d.d.startsWith(p.ym) && d.status !== 'Cancelled').reduce((a, d) => a + d.net * d.ex * (d.isReturn && d.net > 0 ? -1 : 1), 0);
    const amt = r2((sales * p.pct) / 100); if (amt <= 0 || payrollDone(s, e.id, p.ym)) continue;
    out.push(addAddition(s, { emp: e.id, ym: p.ym, kind: 'Commission', amount: amt, note: `${p.pct}% of ${fmtMoney(r2(sales), companyCur(p.c))} invoiced in ${p.ym}` }).no);
  }
  if (!out.length && !s.seeding) fail('No new commission to add: either there were no sales or commission is already recorded for this month');
  return out;
}
export function addDeduction(s: State, p: { emp: string; ym: string; d?: string; reason: string; account: string; amount: number }) {
  const e = need(s, p.emp); if (!p.reason?.trim()) fail('Give the reason for the deduction');
  if (!ACCOUNT[p.account] || !/^[56]/.test(p.account) || ACCOUNT[p.account].isGroup) fail('Choose the expense account the recovery is credited to');
  if (!validYm(p.ym)) fail('Choose the payroll month'); if (!(p.amount > 0)) fail('Enter an amount');
  if (p.amount > fixedPay(e)) fail('A deduction cannot be more than one month of fixed pay. Split it over several months.');
  notFrozen(s, e, p.ym + '-01', 'Deductions');
  const d = p.d && validDate(p.d) ? p.d : s.today;
  const r = { no: hrNo(s, 'DED', e.c, p.ym + '-01'), emp: e.id, c: e.c, ym: p.ym, d, reason: p.reason.trim(), account: p.account, amount: r2(p.amount), by: s.user };
  hr(s).deductions.push(r); audit(s, `Recorded deduction: ${r.reason}`, r.no); return r;
}
/** Removes an overtime, production, addition or deduction line that no payrun has used yet. */
export function removeHRLine(s: State, p: { no: string }) {
  for (const k of ['overtime', 'production', 'additions', 'deductions'] as const) {
    const list = hr(s)[k] as { no: string; payrun?: string }[]; const i = list.findIndex((x) => x.no === p.no);
    if (i >= 0) {
      if (list[i].payrun) fail(`${p.no} is included in payrun ${list[i].payrun} and cannot be removed`);
      const pr = hr(s).payruns.find((x) => x.status === 'Draft' && x.slips.some((sl) => Object.values(sl.refs).flat().some((r) => (typeof r === 'string' ? r : r.no) === p.no)));
      if (pr) fail(`${p.no} is in draft payrun ${pr.no}. Recalculate or cancel that payrun first.`);
      list.splice(i, 1); audit(s, 'Removed payroll input', p.no); return;
    }
  }
  fail('Record not found');
}

// ---------------- expense claims ----------------
export function createClaim(s: State, p: { emp: string; d: string; category: string; net: number; vat?: boolean; desc: string; status?: 'Approved' }) {
  const e = need(s, p.emp); const cat = CLAIM_CATEGORIES.find((x) => x.name === p.category) ?? fail('Choose a category');
  if (!validDate(p.d) || p.d > s.today) fail('Enter the date the expense was paid (not in the future)');
  const net = r2(Number(p.net)); if (!(net > 0)) fail('Enter the amount before VAT');
  if (!p.desc?.trim()) fail('Describe the expense');
  const vat = p.vat && cat.vat ? r2((net * COMPANIES[e.c].vatRate) / 100) : 0;
  const r: ClaimRec = { no: hrNo(s, 'ECL', e.c, p.d), emp: e.id, c: e.c, d: p.d, category: cat.name, account: cat.account, net, vat, total: r2(net + vat), desc: p.desc.trim(), status: 'Pending', by: s.user };
  hr(s).claims.push(r);
  if (p.status === 'Approved') postClaim(s, r, p.d);
  else requestHR(s, 'Expense Claim', r.no, e.c, r.total, companyCur(e.c), `${e.name} · ${cat.name}`, `${r.desc}. Reimbursed with the next payrun.`, s.seeding ? p.d : s.today);
  audit(s, 'Submitted expense claim', r.no); return r;
}
function postClaim(s: State, r: ClaimRec, d: string) {
  const e = need(s, r.emp);
  postGL(s, r.c, d, 'Expense Claim', r.no, [
    { a: r.account, dr: r.net, cr: 0, cc: e.cc, remark: `${e.name} · ${r.desc}` }, ...(r.vat ? [{ a: '1400', dr: r.vat, cr: 0, remark: r.no }] : []),
    { a: '2450', dr: 0, cr: r.total, remark: `Payable to ${e.name} with payroll` },
  ]);
  r.status = 'Approved'; r.posted = d;
}
export function cancelClaim(s: State, p: { no: string }) {
  const r = hr(s).claims.find((x) => x.no === p.no) ?? fail('Claim not found'); if (r.status !== 'Pending' && r.status !== 'Returned') fail('Only pending or returned claims can be withdrawn');
  r.status = 'Cancelled'; withdraw(s, r.approval); audit(s, 'Withdrew expense claim', r.no);
}

// ---------------- cash advances and loans ----------------
export function requestLoan(s: State, p: { emp: string; kind: 'Cash Advance' | 'Loan'; amount: number; instalments: number; startYm: string; reason: string; applied?: string }) {
  const e = need(s, p.emp); const amount = r2(Number(p.amount)); const n = Number(p.instalments);
  if (p.kind !== 'Cash Advance' && p.kind !== 'Loan') fail('Choose cash advance or loan');
  if (!(amount > 0)) fail('Enter the amount');
  if (!(Number.isInteger(n) && n >= 1 && n <= (p.kind === 'Loan' ? 12 : 3))) fail(p.kind === 'Loan' ? 'A loan is recovered over 1 to 12 months' : 'A cash advance is recovered over 1 to 3 months');
  const limit = p.kind === 'Loan' ? e.basic * 3 : fixedPay(e);
  const open = hr(s).loans.filter((l) => l.emp === e.id && l.kind === p.kind && !['Rejected', 'Cancelled', 'Closed'].includes(l.status)).reduce((a, l) => a + outstanding(l), 0);
  if (amount + open > limit) fail(`${p.kind} limit for ${e.name} is ${fmtMoney(limit, companyCur(e.c))} (${p.kind === 'Loan' ? 'three months basic' : 'one month fixed pay'}); ${fmtMoney(open, companyCur(e.c))} is already outstanding`);
  if (!validYm(p.startYm)) fail('Choose the month recovery starts');
  if (!p.reason?.trim()) fail('Give the reason for the request');
  const applied = p.applied ?? s.today;
  if (p.startYm < ymOf(applied)) fail('Recovery cannot start before the request month');
  const each = r2(amount / n); const schedule = Array.from({ length: n }, (_, i) => ({ ym: addMonths(p.startYm + '-01', i).slice(0, 7), amount: i === n - 1 ? r2(amount - each * (n - 1)) : each }));
  const l: LoanRec = { no: hrNo(s, 'LN', e.c, applied), emp: e.id, c: e.c, kind: p.kind, amount, instalments: n, startYm: p.startYm, reason: p.reason.trim(), status: 'Pending', applied, by: s.user, schedule };
  hr(s).loans.push(l);
  requestHR(s, 'Cash Advance / Loan', l.no, e.c, amount, companyCur(e.c), `${e.name} · ${p.kind}`, `${p.kind} of ${fmtMoney(amount, companyCur(e.c))}, recovered in ${n} instalment(s) from ${p.startYm}. ${l.reason}`, applied);
  audit(s, `Requested ${p.kind.toLowerCase()}`, l.no); return l;
}
export const outstanding = (l: LoanRec) => (l.status === 'Disbursed' || l.status === 'Approved' || l.status === 'Pending' ? r2(l.schedule.filter((x) => !x.payrun).reduce((a, x) => a + x.amount, 0)) : 0);
/** Cash Advance / Loan Voucher: pays an approved request from cash or bank. Dr Employee Advances & Loans, Cr bank. */
export function disburseLoan(s: State, p: { no: string; d: string; account: string }) {
  const l = hr(s).loans.find((x) => x.no === p.no) ?? fail('Request not found'); const e = need(s, l.emp);
  if (l.status !== 'Approved') fail(l.status === 'Pending' ? 'The request is still waiting for approval' : `This request is ${l.status.toLowerCase()}`);
  if (!CASH.includes(p.account)) fail('Pay from cash or a bank account'); if (!validDate(p.d) || p.d > s.today) fail('Enter the payment date (not in the future)');
  if (glBal(s, l.c, p.account) < l.amount) fail(`Not enough balance in ${ACCOUNT[p.account].name}`);
  if (payrollDone(s, e.id, l.startYm)) { // first recovery month already paid: move the schedule on
    let ym = l.startYm; while (payrollDone(s, e.id, ym)) ym = addMonths(ym + '-01', 1).slice(0, 7);
    l.schedule = l.schedule.map((x, i) => ({ ...x, ym: addMonths(ym + '-01', i).slice(0, 7) })); l.startYm = ym;
  }
  const vn = hrNo(s, 'LNV', l.c, p.d);
  postGL(s, l.c, p.d, 'Employee Loan', vn, [{ a: '1450', dr: l.amount, cr: 0, remark: `${l.kind} to ${e.name} · ${l.no}` }, { a: p.account, dr: 0, cr: l.amount, remark: `${l.kind} ${l.no}` }]);
  l.status = 'Disbursed'; l.voucher = { no: vn, d: p.d, account: p.account, by: s.user };
  audit(s, `Paid ${l.kind.toLowerCase()} ${l.no}`, vn); return l;
}
export function cancelLoan(s: State, p: { no: string }) {
  const l = hr(s).loans.find((x) => x.no === p.no) ?? fail('Request not found');
  if (!['Pending', 'Approved', 'Returned'].includes(l.status)) fail('Only requests that have not been paid can be cancelled');
  l.status = 'Cancelled'; withdraw(s, l.approval); audit(s, 'Cancelled request', l.no);
}

// ---------------- payroll ----------------
export const inRun = (s: State, e: Employee, c: CompanyId, ym: string, group: string) =>
  e.c === c && (!group || e.group === group) && e.joined <= monthEnd(ym + '-01') && (!e.left || e.left >= ym + '-01') && (e.active || (e.left && e.left >= ym + '-01'));

function slipFor(s: State, e: Employee, ym: string, runNo?: string): Slip {
  const dim = daysInMonth(ym); const first = ym + '-01', last = monthEnd(first);
  const from = e.joined > first ? e.joined : first; const to = e.left && e.left < last ? e.left : last;
  const daysEmployed = Math.max(0, Number(to.slice(8)) - Number(from.slice(8)) + 1);
  const factor = daysEmployed >= dim ? 1 : daysEmployed / dim;
  const att = monthAttendance(s, e, ym);
  const lopDays = r2(att.absent + att.unpaid);
  const pro = (v: number) => r2(v * factor);
  const basic = pro(e.basic), housing = pro(e.housing), transport = pro(e.transport), other = pro(e.other);
  const lop = r2((fixedPay(e) / 30) * lopDays);
  const free = <T extends { payrun?: string }>(x: T) => !x.payrun || x.payrun === runNo;
  const ots = hr(s).overtime.filter((x) => x.emp === e.id && x.d.startsWith(ym) && free(x));
  const prods = hr(s).production.filter((x) => x.emp === e.id && x.d.startsWith(ym) && free(x));
  const adds = hr(s).additions.filter((x) => x.emp === e.id && x.ym === ym && free(x));
  const deds = hr(s).deductions.filter((x) => x.emp === e.id && x.ym === ym && free(x));
  const claims = hr(s).claims.filter((x) => x.emp === e.id && x.status === 'Approved' && (x.posted ?? x.d) <= last && free(x));
  const loans = hr(s).loans.filter((l) => l.emp === e.id && l.status === 'Disbursed').flatMap((l) => l.schedule.filter((x) => x.ym === ym && free(x)).map((x) => ({ no: l.no, ym, amount: x.amount })));
  const ot = r2(ots.reduce((a, x) => a + x.amount, 0)), prod = r2(prods.reduce((a, x) => a + x.amount, 0)), add = r2(adds.reduce((a, x) => a + x.amount, 0));
  const gross = r2(basic + housing + transport + other - lop + ot + prod + add);
  const soc = SOCIAL[e.c]; const siBase = r2(basic + housing);
  const si = isNational(e) ? r2((siBase * soc.employee) / 100) : 0;
  const employerSi = r2((siBase * (isNational(e) ? soc.employer : soc.employerOthers)) / 100);
  const years = (Number(ym.slice(0, 4)) - Number(e.joined.slice(0, 4)));
  const gratuity = isNational(e) ? 0 : r2((basic / 30) * ((e.c === 'SA' ? (years >= 5 ? 30 : 15) : years >= 5 ? 30 : 21) / 12));
  const ded = r2(deds.reduce((a, x) => a + x.amount, 0));
  let loan = r2(loans.reduce((a, x) => a + x.amount, 0)); const deferred = loan > r2(gross - si - ded);
  if (deferred) loan = 0; // pay too low this month: recovery moves to next month
  const claimAmt = r2(claims.reduce((a, x) => a + x.total, 0));
  const net = r2(gross - si - ded - loan + claimAmt);
  return {
    emp: e.id, name: e.name, dept: e.dept, cc: e.cc, days: dim, worked: r2(att.present + att.scheduled), lopDays, late: att.late, basic, housing, transport, other, lop, otHours: r2(ots.reduce((a, x) => a + x.hours, 0)), ot, prod, add, gross,
    si, loan, ded, claims: claimAmt, net, employerSi, gratuity,
    refs: { ot: ots.map((x) => x.no), prod: prods.map((x) => x.no), add: adds.map((x) => x.no), ded: deds.map((x) => x.no), claims: claims.map((x) => x.no), loans: deferred ? [] : loans, deferred: deferred ? loans : undefined },
  };
}
export const runTotals = (p: Payrun) => {
  const t = { gross: 0, net: 0, si: 0, employerSi: 0, gratuity: 0, loan: 0, ded: 0, claims: 0, ot: 0, prod: 0, add: 0, lop: 0, fixed: 0 };
  for (const x of p.slips) { t.gross += x.gross; t.net += x.net; t.si += x.si; t.employerSi += x.employerSi; t.gratuity += x.gratuity; t.loan += x.loan; t.ded += x.ded; t.claims += x.claims; t.ot += x.ot; t.prod += x.prod; t.add += x.add; t.lop += x.lop; t.fixed += x.basic + x.housing + x.transport + x.other; }
  for (const k of Object.keys(t) as (keyof typeof t)[]) t[k] = r2(t[k]);
  return { ...t, cost: r2(t.gross + t.employerSi + t.gratuity) };
};
export function createPayrun(s: State, p: { c: CompanyId; ym: string; group?: string; d?: string }) {
  if (!COMPANIES[p.c]) fail('Choose a company'); if (!validYm(p.ym)) fail('Choose the payroll month');
  if (p.ym > ymOf(s.today)) fail('Payroll cannot be run for a future month');
  const group = p.group || ''; if (group && !hr(s).groups.some((g) => g.id === group && g.c === p.c)) fail('Choose a payroll group of this company');
  const emps = hr(s).employees.filter((e) => inRun(s, e, p.c, p.ym, group));
  const taken = emps.filter((e) => hr(s).payruns.some((r) => r.ym === p.ym && r.status !== 'Cancelled' && r.slips.some((x) => x.emp === e.id)));
  if (taken.length === emps.length) fail(emps.length ? `Every employee in this selection is already in a payrun for ${p.ym}` : 'No employees to pay in this selection');
  const d = p.d || (s.today < `${p.ym}-25` ? s.today : `${p.ym}-25`);
  if (!validDate(d) || d.slice(0, 7) < p.ym || d > s.today) fail('The posting date must be in or after the payroll month and not in the future');
  E.checkPeriod(s, p.c, d);
  const no = hrNo(s, 'PRUN', p.c, d);
  const run: Payrun = { no, c: p.c, ym: p.ym, group, d, status: 'Draft', slips: [], by: s.user, created: s.today };
  run.slips = emps.filter((e) => !taken.includes(e)).map((e) => slipFor(s, e, p.ym, no));
  hr(s).payruns.push(run); audit(s, `Created payrun for ${p.ym}`, no); return run;
}
const getRun = (s: State, no: string) => hr(s).payruns.find((x) => x.no === no) ?? fail('Payrun not found');
export function recalcPayrun(s: State, p: { no: string }) {
  const run = getRun(s, p.no); if (run.status !== 'Draft') fail('Only draft payruns can be recalculated');
  run.slips = run.slips.map((x) => slipFor(s, need(s, x.emp), run.ym, run.no)); audit(s, 'Recalculated payrun', run.no); return run;
}
/** Posts the payrun: Dr salaries, employer contributions and gratuity by cost centre; Cr salaries payable, loans, recoveries and contributions payable. */
export function submitPayrun(s: State, p: { no: string }) {
  const run = getRun(s, p.no); if (run.status !== 'Draft') fail('Only draft payruns can be submitted');
  E.checkPeriod(s, run.c, run.d);
  run.slips = run.slips.map((x) => slipFor(s, need(s, x.emp), run.ym, run.no));
  if (!run.slips.length) fail('This payrun has no employees');
  const byCc = new Map<string, { gross: number; er: number; gr: number }>();
  for (const x of run.slips) { const k = byCc.get(x.cc) ?? { gross: 0, er: 0, gr: 0 }; k.gross += x.gross; k.er += x.employerSi; k.gr += x.gratuity; byCc.set(x.cc, k); }
  const t = runTotals(run); const rows: Parameters<typeof postGL>[5] = [];
  for (const [cc, k] of byCc) {
    rows.push({ a: '6100', dr: r2(k.gross), cr: 0, cc, remark: `Salaries ${run.ym} · ${COST_CENTRE[cc]?.name ?? cc}` });
    if (k.er) rows.push({ a: '6110', dr: r2(k.er), cr: 0, cc, remark: `Employer ${SOCIAL[run.c].scheme} ${run.ym}` });
    if (k.gr) rows.push({ a: '6120', dr: r2(k.gr), cr: 0, cc, remark: `End-of-service accrual ${run.ym}` });
  }
  const dedByAcc = new Map<string, number>();
  for (const x of run.slips) for (const no of x.refs.ded) { const r = hr(s).deductions.find((y) => y.no === no)!; dedByAcc.set(r.account, (dedByAcc.get(r.account) ?? 0) + r.amount); }
  for (const [a, v] of dedByAcc) rows.push({ a, dr: 0, cr: r2(v), remark: `Recovered from staff through payroll ${run.ym}` });
  if (t.si + t.employerSi) rows.push({ a: '2460', dr: 0, cr: r2(t.si + t.employerSi), remark: `${SOCIAL[run.c].scheme} ${run.ym}` });
  if (t.gratuity) rows.push({ a: '2470', dr: 0, cr: t.gratuity, remark: `End-of-service provision ${run.ym}` });
  if (t.loan) rows.push({ a: '1450', dr: 0, cr: t.loan, remark: `Advance and loan recovery ${run.ym}` });
  rows.push({ a: '2450', dr: 0, cr: r2(t.net - t.claims), remark: `Net salaries ${run.ym}` });
  postGL(s, run.c, run.d, 'Payroll Entry', run.no, rows);
  for (const x of run.slips) {
    const mark = (list: { no: string; payrun?: string }[], nos: string[]) => list.filter((r) => nos.includes(r.no)).forEach((r) => (r.payrun = run.no));
    mark(hr(s).overtime, x.refs.ot); mark(hr(s).production, x.refs.prod); mark(hr(s).additions, x.refs.add); mark(hr(s).deductions, x.refs.ded); mark(hr(s).claims, x.refs.claims);
    for (const l of x.refs.loans) { const ln = hr(s).loans.find((y) => y.no === l.no)!; const sc = ln.schedule.find((y) => y.ym === l.ym && !y.payrun); if (sc) sc.payrun = run.no; if (ln.schedule.every((y) => y.payrun)) ln.status = 'Closed'; }
    for (const l of x.refs.deferred ?? []) { const ln = hr(s).loans.find((y) => y.no === l.no)!; const sc = ln.schedule.find((y) => y.ym === l.ym && !y.payrun); if (sc) { const nx = addMonths(l.ym + '-01', 1).slice(0, 7); const same = ln.schedule.find((y) => y.ym === nx && !y.payrun); if (same) { same.amount = r2(same.amount + sc.amount); ln.schedule.splice(ln.schedule.indexOf(sc), 1); } else sc.ym = nx; } }
  }
  run.status = 'Submitted'; run.submitted = { d: run.d, by: s.user }; audit(s, `Submitted payrun ${run.ym}`, run.no); return run;
}
/** Pays net salaries (WPS bank transfer): Dr Salaries Payable, Cr bank. Reimbursed claims are paid with it. */
export function payPayrun(s: State, p: { no: string; d: string; account: string }) {
  const run = getRun(s, p.no); if (run.status !== 'Submitted') fail(run.status === 'Paid' ? 'This payrun is already paid' : 'Submit the payrun before paying it');
  if (!CASH.includes(p.account)) fail('Pay from cash or a bank account'); if (!validDate(p.d) || p.d < run.d || p.d > s.today) fail('The payment date must be on or after the payrun date and not in the future');
  const t = runTotals(run); if (glBal(s, run.c, p.account) < t.net) fail(`Not enough balance in ${ACCOUNT[p.account].name} to pay ${fmtMoney(t.net, companyCur(run.c))}`);
  const vn = run.no.replace('PRUN', 'SPAY');
  postGL(s, run.c, p.d, 'Salary Payment', vn, [{ a: '2450', dr: t.net, cr: 0, remark: `Net salaries ${run.ym} (${run.slips.length} employees)` }, { a: p.account, dr: 0, cr: t.net, remark: `WPS salary transfer ${run.ym}` }]);
  for (const x of run.slips) hr(s).claims.filter((c) => x.refs.claims.includes(c.no)).forEach((c) => (c.status = 'Paid'));
  run.status = 'Paid'; run.paid = { d: p.d, by: s.user, account: p.account, vn }; audit(s, `Paid salaries ${run.ym}`, run.no); return run;
}
/** Pays the social insurance / pension contributions of a payrun to the authority. */
export function paySocial(s: State, p: { no: string; d: string; account: string }) {
  const run = getRun(s, p.no); if (run.status === 'Draft' || run.status === 'Cancelled') fail('Submit the payrun first'); if (run.social) fail('Contributions for this payrun are already paid');
  const t = runTotals(run); const amt = r2(t.si + t.employerSi); if (!amt) fail('This payrun has no contributions to pay');
  if (!CASH.includes(p.account)) fail('Pay from cash or a bank account'); if (!validDate(p.d) || p.d < run.d || p.d > s.today) fail('The payment date must be on or after the payrun date and not in the future');
  if (glBal(s, run.c, p.account) < amt) fail(`Not enough balance in ${ACCOUNT[p.account].name}`);
  const vn = run.no.replace('PRUN', 'SIP');
  postGL(s, run.c, p.d, 'Salary Payment', vn, [{ a: '2460', dr: amt, cr: 0, remark: `${SOCIAL[run.c].scheme} ${run.ym}` }, { a: p.account, dr: 0, cr: amt, remark: `${SOCIAL[run.c].scheme} contribution ${run.ym}` }]);
  run.social = { d: p.d, by: s.user, account: p.account, vn }; audit(s, `Paid ${SOCIAL[run.c].scheme} ${run.ym}`, run.no); return run;
}
export function cancelPayrun(s: State, p: { no: string }) {
  const run = getRun(s, p.no); if (run.status !== 'Draft') fail('Only draft payruns can be cancelled. Posted payroll is corrected in the next month.');
  run.status = 'Cancelled'; audit(s, 'Cancelled draft payrun', run.no);
}
/** UAE Wages Protection System salary information file (SIF). Bank routing codes and IDs are demo values. */
export function wpsFile(s: State, run: Payrun) {
  const co = COMPANIES[run.c]; const ym = run.ym.replace('-', '');
  const lines = run.slips.map((x) => { const e = emp(s, x.emp)!; const fixed = r2(x.basic + x.housing + x.transport + x.other - x.lop); const variable = r2(x.net - fixed); return ['EDR', e.id, 'DEMOAGENT', e.iban.replace(/\s|\(demo\)/g, ''), `${run.ym}-01`, monthEnd(run.ym + '-01'), x.days, fixed.toFixed(2), Math.max(0, variable).toFixed(2), x.lopDays].join(','); });
  const total = r2(run.slips.reduce((a, x) => a + x.net, 0));
  lines.push(['SCR', `DEMO-${run.c}-EST-0001`, 'DEMOAGENT', s.today, '0900', ym, run.slips.length, total.toFixed(2), co.currency, co.name].join(','));
  return lines.join('\r\n') + '\r\n';
}

// ---------------- masters ----------------
export function upsertEmployee(s: State, p: Employee & { isNew?: boolean }) {
  if (!p.name?.trim()) fail('Enter the employee name'); if (!COMPANIES[p.c]) fail('Choose the company');
  if (!p.dept || !p.designation?.trim()) fail('Enter the department and designation');
  if (!validDate(p.joined)) fail('Enter the joining date');
  if (!hr(s).groups.some((g) => g.id === p.group && g.c === p.c)) fail('Choose a payroll group of this company');
  if (!hr(s).shifts.some((g) => g.id === p.shift && g.c === p.c)) fail('Choose a shift of this company');
  if (!(p.basic > 0)) fail('Enter the basic salary'); for (const k of ['housing', 'transport', 'other'] as const) if (!(Number(p[k]) >= 0)) fail('Allowances cannot be negative');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(p.email || '')) fail('Enter a valid email address');
  if (p.left && p.left < p.joined) fail('The leaving date is before the joining date');
  const list = hr(s).employees; const i = list.findIndex((x) => x.id === p.id);
  const clean: Employee = { ...p, name: p.name.trim(), designation: p.designation.trim(), basic: r2(p.basic), housing: r2(Number(p.housing) || 0), transport: r2(Number(p.transport) || 0), other: r2(Number(p.other) || 0), pieceRate: p.pieceRate ? r2(p.pieceRate) : undefined, active: !p.left || p.left > s.today };
  delete (clean as any).isNew;
  if (i >= 0) {
    if (list[i].c !== p.c) fail('An employee cannot move company. Record a leaving date and create the employee in the new company.');
    list[i] = clean; audit(s, 'Updated employee', clean.id); return clean;
  }
  const n = list.filter((x) => x.c === p.c).reduce((m, x) => Math.max(m, Number(x.id.slice(-3))), 0) + 1;
  clean.id = `EMP-${p.c}-${String(n).padStart(3, '0')}`; list.push(clean); audit(s, 'Created employee', clean.id); return clean;
}
export function setHoliday(s: State, p: Holiday & { remove?: boolean }) {
  if (!COMPANIES[p.c] || !validDate(p.d)) fail('Choose the company and date');
  const i = hr(s).holidays.findIndex((h) => h.c === p.c && h.d === p.d);
  if (p.remove) { if (i < 0) fail('Holiday not found'); hr(s).holidays.splice(i, 1); audit(s, `Removed holiday ${p.d}`, p.c); return; }
  if (!p.name?.trim()) fail('Enter the holiday name'); if (i >= 0) fail('There is already a holiday on this date');
  hr(s).holidays.push({ c: p.c, d: p.d, name: p.name.trim() }); hr(s).holidays.sort((a, b) => a.d.localeCompare(b.d)); audit(s, `Added holiday ${p.name.trim()}`, p.c);
}
export function setTimeSlot(s: State, p: TimeSlot) {
  if (!p.name?.trim()) fail('Enter a name'); if (!/^\d{2}:\d{2}$/.test(p.start) || !/^\d{2}:\d{2}$/.test(p.end)) fail('Enter start and end times');
  if (toMin(p.end) <= toMin(p.start)) fail('The end time must be after the start time');
  if (!(p.breakMin >= 0 && p.breakMin < toMin(p.end) - toMin(p.start))) fail('The break must be shorter than the slot'); if (!(p.grace >= 0 && p.grace <= 60)) fail('Grace must be 0 to 60 minutes');
  const list = hr(s).slots; const i = list.findIndex((x) => x.id === p.id); const v = { ...p, name: p.name.trim(), breakMin: Number(p.breakMin), grace: Number(p.grace) };
  if (i >= 0) list[i] = v; else list.push({ ...v, id: `TS-${String(list.length + 1).padStart(2, '0')}` });
}
export function setShift(s: State, p: Shift) {
  if (!p.name?.trim()) fail('Enter a name'); if (!hr(s).slots.some((x) => x.id === p.slot)) fail('Choose a time slot'); if (!p.days?.length) fail('Choose at least one working day');
  const list = hr(s).shifts; const i = list.findIndex((x) => x.id === p.id); const v = { ...p, name: p.name.trim(), days: [...p.days].sort() };
  if (i >= 0) { if (list[i].c !== p.c) fail('A shift cannot move company'); list[i] = v; } else list.push({ ...v, id: `SH-${p.c}-${String(list.filter((x) => x.c === p.c).length + 1).padStart(2, '0')}` });
}
export function assignShift(s: State, p: { emps: string[]; shift: string }) {
  const sh = hr(s).shifts.find((x) => x.id === p.shift) ?? fail('Choose a shift'); if (!p.emps?.length) fail('Choose at least one employee');
  for (const id of p.emps) { const e = need(s, id); if (e.c !== sh.c) fail(`${e.name} works for another company`); e.shift = sh.id; }
  audit(s, `Assigned ${p.emps.length} employee(s) to ${sh.name}`, sh.id);
}
export function setPayrollGroup(s: State, p: PayrollGroup) {
  if (!p.name?.trim()) fail('Enter a name'); if (!COMPANIES[p.c]) fail('Choose the company');
  const list = hr(s).groups; const i = list.findIndex((x) => x.id === p.id); const v = { ...p, name: p.name.trim(), description: p.description?.trim() ?? '' };
  if (i >= 0) { if (list[i].c !== p.c) fail('A payroll group cannot move company'); list[i] = v; } else list.push({ ...v, id: `PG-${p.c}-${String(list.filter((x) => x.c === p.c).length + 1).padStart(2, '0')}` });
}

// ---------------- activity log ----------------
export interface Activity { d: string; time?: string; kind: string; text: string; ref?: string; link?: string }
/** Everything recorded for one employee: punches, leave, claims, loans, payroll inputs, payslips and (if they use the ERP) the actions they took. */
export function activityLog(s: State, e: Employee, from: string, to: string): Activity[] {
  const out: Activity[] = []; const inR = (d: string) => d >= from && d <= to;
  for (let d = from; d <= to && d <= s.today; d = addDays(d, 1)) {
    const a = dayAttendance(s, e, d); if (!a || a.status === 'Weekend' || a.status === 'Holiday' || a.status === 'Scheduled') continue;
    if (a.in) out.push({ d, time: a.in, kind: 'Attendance', text: `Checked in${a.status === 'Late' ? ` (${a.lateMin} min late)` : ''}${a.marked ? ' · corrected by ' + a.marked.by : ''}` });
    if (a.out) out.push({ d, time: a.out, kind: 'Attendance', text: `Checked out · ${a.hours} h worked` });
    if (a.status === 'Absent') out.push({ d, kind: 'Attendance', text: 'Absent without leave' });
  }
  for (const l of hr(s).leaves.filter((x) => x.emp === e.id && (inR(x.applied) || inR(x.from)))) out.push({ d: l.applied, kind: 'Leave', text: `${l.type} leave ${l.from} to ${l.to} (${l.days} d) · ${l.status}`, ref: l.no, link: '/hr/leave' });
  for (const c of hr(s).claims.filter((x) => x.emp === e.id && inR(x.d))) out.push({ d: c.d, kind: 'Expense claim', text: `${c.category}: ${fmtMoney(c.total, companyCur(c.c))} · ${c.status}`, ref: c.no, link: '/hr/expense-claims' });
  for (const l of hr(s).loans.filter((x) => x.emp === e.id && inR(x.applied))) out.push({ d: l.applied, kind: l.kind, text: `${fmtMoney(l.amount, companyCur(l.c))} over ${l.instalments} month(s) · ${l.status}`, ref: l.no, link: '/hr/loan-requests' });
  for (const o of hr(s).overtime.filter((x) => x.emp === e.id && inR(x.d))) out.push({ d: o.d, kind: 'Overtime', text: `${o.hours} h ${o.kind.toLowerCase()} (×${o.rate}) ${o.reason ? '· ' + o.reason : ''}`, ref: o.no, link: '/hr/overtime' });
  for (const o of hr(s).production.filter((x) => x.emp === e.id && inR(x.d))) out.push({ d: o.d, kind: 'Production', text: `${o.units} × ${o.task}`, ref: o.no, link: '/hr/production-wages' });
  for (const r of hr(s).payruns.filter((x) => x.status !== 'Cancelled' && x.status !== 'Draft' && inR(x.d))) { const sl = r.slips.find((x) => x.emp === e.id); if (sl) out.push({ d: r.d, kind: 'Payslip', text: `Net pay ${fmtMoney(sl.net, companyCur(r.c))} for ${r.ym}`, ref: r.no, link: `/hr/payroll/${r.no}` }); }
  for (const a of s.audit.filter((x) => (x.user === e.name || x.ref === e.id) && inR(x.at))) out.push({ d: a.at, kind: x(a.user === e.name), text: a.action, ref: a.ref && a.ref !== e.id ? a.ref : undefined, link: a.ref && s.idx.has(a.ref) ? `/doc/${a.ref}` : undefined });
  return out.sort((a, b) => (b.d + (b.time ?? '99')).localeCompare(a.d + (a.time ?? '99')));
  function x(self: boolean) { return self ? 'ERP action' : 'HR record'; }
}

/** Link for an HR voucher number shown in the ledgers. */
export function hrLink(s: State, no: string) {
  if (/^(PRUN|SPAY|SIP)-/.test(no)) { const r = hr(s).payruns.find((x) => x.no === no || x.paid?.vn === no || x.social?.vn === no); return r ? `/hr/payroll/${r.no}` : undefined; }
  if (/^LNV-/.test(no)) return '/hr/loan-vouchers';
  if (/^ECL-/.test(no)) return '/hr/expense-claims';
  if (/^LN-/.test(no)) return '/hr/loan-requests';
  if (/^LV-/.test(no)) return '/hr/leave';
  return undefined;
}
