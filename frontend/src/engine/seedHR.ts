// HR demo history: leave taken during the year, monthly payroll inputs and payruns from the HR go-live,
// staff loans, and open requests in December for the approval workflow. Uses its own random stream so the
// rest of the simulation is unchanged.
import * as E from './core';
import * as H from './hr';
import { CompanyId, COMPANY_IDS } from '../data/masters';
import { HR_GO_LIVE, LeaveType } from '../data/hr';
import { addDays, addMonths, rng } from '../lib/format';

type At = (d: string, fn: () => void) => void;
const HRM = 'Mariam Khoury', FIN = 'Priya Nair';

function run(s: E.State, user: string, fn: () => void) {
  const prev = s.user; s.user = user;
  try { fn(); } catch (e) { if (!(e instanceof E.ErpError)) throw e; console.warn('seedHR:', (e as Error).message); } finally { s.user = prev; }
}
const decide = (s: E.State, no: string, d: string, action: 'Approve' | 'Reject' | 'Return' = 'Approve', comment?: string) => {
  const rec = H.findRec(s, no); if (rec?.approval) run(s, HRM, () => E.decideApproval(s, { id: rec.approval!, action, comment, d }));
};
/** Walks forward from a date to cover n working days on the employee's shift. */
function span(s: E.State, empId: string, from: string, n: number) {
  const e = H.emp(s, empId)!; let d = from; while (!H.workingDay(s, e, d)) d = addDays(d, 1);
  const start = d; let k = 0, end = d; while (k < n) { if (H.workingDay(s, e, d)) { k++; end = d; } d = addDays(d, 1); }
  return { from: start, to: end };
}

/** Leave already taken this year, created before the simulation so payroll sees it. */
export function seedHRHistory(s: E.State) {
  const R = rng(2026_0101);
  for (const e of s.hr.employees) {
    const leave = (type: LeaveType, from: string, n: number, reason: string) => { const x = span(s, e.id, from, n); if (x.to >= s.today || s.hr.leaves.some((l) => l.emp === e.id && l.from <= x.to && l.to >= x.from)) return; run(s, e.name, () => H.applyLeave(s, { emp: e.id, type, from: x.from, to: x.to, reason, applied: addDays(x.from, -14), status: 'Approved', decidedBy: e.name === 'Mariam Khoury' ? 'Omar Haddad' : 'Mariam Khoury' })); };
    const m = R.int(3, 10); leave('Annual', `2026-${String(m).padStart(2, '0')}-${String(R.int(4, 18)).padStart(2, '0')}`, R.int(6, 14), 'Annual vacation');
    if (R.chance(0.5)) leave('Annual', `2026-${String(R.int(1, 2)).padStart(2, '0')}-${String(R.int(5, 20)).padStart(2, '0')}`, R.int(2, 4), 'Family visit');
    for (let i = R.int(0, 3); i > 0; i--) leave('Sick', `2026-${String(R.int(1, 11)).padStart(2, '0')}-${String(R.int(2, 26)).padStart(2, '0')}`, R.int(1, 2), 'Medical certificate submitted');
    if (R.chance(0.2)) leave('Emergency', `2026-${String(R.int(2, 11)).padStart(2, '0')}-${String(R.int(2, 26)).padStart(2, '0')}`, 1, 'Family emergency');
  }
  const bilal = 'EMP-AE-013'; const x = span(s, bilal, '2026-08-17', 2);
  run(s, 'Bilal Ahmed', () => H.applyLeave(s, { emp: bilal, type: 'Unpaid', from: x.from, to: x.to, reason: 'Extended home travel', applied: '2026-08-03', status: 'Approved', decidedBy: 'Mariam Khoury' }));
}

/** Monthly payroll inputs and payruns from go-live to last month, plus staff loans, run inside the day-by-day simulation. */
export function seedHRSchedule(s: E.State, at: At, today: string) {
  const R = rng(2026_1125);
  const TASKS = ['Treadmill assembly & installation', 'Multi-gym station assembly', 'Spin bike assembly', 'Preventive maintenance visit', 'Strength rack installation'];
  const day = (ym: string, lo: number, hi: number) => `${ym}-${String(R.int(lo, hi)).padStart(2, '0')}`;
  for (let ym = HR_GO_LIVE; ym <= today.slice(0, 7); ym = addMonths(ym + '-01', 1).slice(0, 7)) {
    const payday = `${ym}-25`; if (payday > today) break;
    // inputs are generated now (fixed random order) and recorded on the day they happen
    for (const c of COMPANY_IDS) {
      const emps = s.hr.employees.filter((e) => e.c === c);
      for (const e of emps.filter((x) => x.group.endsWith('OPS'))) for (let i = R.int(2, 5); i > 0; i--) {
        const d = day(ym, 1, 23); const hours = R.int(2, 8) / 2; const kind = R.chance(0.2) ? 'Rest day / holiday' : 'Normal';
        at(d, () => run(s, 'Imran Sheikh', () => H.addOvertime(s, { emp: e.id, d, hours, kind, reason: kind === 'Normal' ? 'Container unloading after hours' : 'Weekend delivery and installation' })));
      }
      for (const e of emps.filter((x) => x.pieceRate)) for (let i = R.int(3, 6); i > 0; i--) {
        const d = day(ym, 1, 23); const units = R.int(1, 6); const task = R.pick(TASKS);
        at(d, () => run(s, 'Imran Sheikh', () => H.addProduction(s, { emp: e.id, d, task, units })));
      }
      for (const e of emps.filter((x) => x.group.endsWith('SAL'))) if (R.chance(0.45)) {
        const d = day(ym, 2, 20); const cat = R.pick(['Fuel & local transport', 'Client entertainment', 'Telephone & internet']); const net = R.int(8, 60) * 10 * (c === 'QA' ? 1 : 1);
        at(d, () => run(s, e.name, () => H.createClaim(s, { emp: e.id, d, category: cat, net, vat: true, desc: cat === 'Client entertainment' ? 'Lunch meeting with gym chain buyer' : cat === 'Telephone & internet' ? 'Mobile data top-up for site visits' : 'Fuel for customer visits', status: 'Approved' })));
      }
      const driver = emps.find((x) => /Driver/.test(x.designation));
      if (driver && R.chance(0.3)) { const d = day(ym, 3, 20); const amt = R.pick([300, 400, 600]); at(d, () => run(s, HRM, () => H.addDeduction(s, { emp: driver.id, ym, d, reason: 'Traffic fine recovery', account: '6500', amount: amt }))); }
      at(payday, () => {
        run(s, HRM, () => H.calcCommission(s, { c, ym, pct: 1 }));
        let no = ''; run(s, HRM, () => { no = H.createPayrun(s, { c, ym, d: payday }).no; H.submitPayrun(s, { no }); });
        if (no) run(s, FIN, () => { H.payPayrun(s, { no, d: payday, account: '1120' }); if (ym < addMonths(today.slice(0, 7) + '-01', -1).slice(0, 7)) H.paySocial(s, { no, d: payday, account: '1120' }); });
      });
    }
  }
  // staff loans and advances, requested, approved and paid during the year
  const loan = (empId: string, name: string, kind: 'Cash Advance' | 'Loan', amount: number, n: number, d: string, reason: string) => {
    if (d > today) return;
    at(d, () => { let no = ''; run(s, name, () => { no = H.requestLoan(s, { emp: empId, kind, amount, instalments: n, startYm: d.slice(0, 7), reason, applied: d }).no; }); if (!no) return;
      decide(s, no, addDays(d, 1)); run(s, FIN, () => H.disburseLoan(s, { no, d: addDays(d, 1), account: '1120' })); });
  };
  loan('EMP-AE-006', 'Imran Sheikh', 'Loan', 9000, 6, '2026-08-03', 'School fees for two children');
  loan('EMP-AE-009', 'Tariq Hassan', 'Cash Advance', 3000, 2, '2026-10-05', 'Car repair after accident');
  loan('EMP-SA-007', 'Sanjay Patel', 'Loan', 10000, 10, '2026-06-07', 'Family medical expenses');
  loan('EMP-QA-005', 'Emmanuel Osei', 'Cash Advance', 1200, 1, '2026-11-04', 'Rent deposit for new flat');
}

/** Open items in the current month: requests waiting for approval, inputs for the December payrun. */
export function seedHRLate(s: E.State) {
  const prev = s.seeding; s.seeding = true;
  const R = rng(2026_1214);
  // leave
  run(s, 'Rahul Menon', () => H.applyLeave(s, { emp: 'EMP-AE-003', type: 'Sick', from: '2026-12-08', to: '2026-12-09', reason: 'Flu, medical certificate attached', applied: '2026-12-08', status: 'Approved', decidedBy: 'Mariam Khoury' }));
  let no = ''; run(s, 'Sanjay Patel', () => { no = H.applyLeave(s, { emp: 'EMP-SA-007', type: 'Annual', from: '2026-12-20', to: '2026-12-24', reason: 'Annual leave', applied: '2026-12-01' }).no; }); decide(s, no, '2026-12-02');
  run(s, 'Neha Varghese', () => H.applyLeave(s, { emp: 'EMP-AE-008', type: 'Annual', from: '2026-12-24', to: '2026-12-31', reason: 'Year-end family holiday', applied: '2026-12-12' }));
  run(s, 'Joseph Mathew', () => H.applyLeave(s, { emp: 'EMP-QA-001', type: 'Emergency', from: '2026-12-16', to: '2026-12-16', reason: 'Family matter', applied: '2026-12-14' }));
  // claims
  run(s, 'Yousef Al Marzouqi', () => H.createClaim(s, { emp: 'EMP-AE-007', d: '2026-12-10', category: 'Fuel & local transport', net: 420, vat: true, desc: 'Fuel for Abu Dhabi and Al Ain customer visits' }));
  run(s, 'Lama Al Ghamdi', () => H.createClaim(s, { emp: 'EMP-SA-004', d: '2026-12-11', category: 'Client entertainment', net: 650, vat: true, desc: 'Dinner with Riyadh studio owners' }));
  run(s, 'Ajith Kumar', () => { no = H.createClaim(s, { emp: 'EMP-AE-011', d: '2026-12-04', category: 'Visa & government fees', net: 85, desc: 'Site access permit, Palm Jumeirah' }).no; }); decide(s, no, '2026-12-05');
  // loans and advances
  run(s, 'Ramesh Pillai', () => { no = H.requestLoan(s, { emp: 'EMP-AE-012', kind: 'Cash Advance', amount: 1500, instalments: 1, startYm: '2026-12', reason: 'Advance against December salary', applied: '2026-12-01' }).no; });
  decide(s, no, '2026-12-02'); run(s, FIN, () => H.disburseLoan(s, { no, d: '2026-12-03', account: '1110' }));
  run(s, 'Bilal Ahmed', () => { no = H.requestLoan(s, { emp: 'EMP-AE-013', kind: 'Cash Advance', amount: 1000, instalments: 2, startYm: '2026-12', reason: 'Medical bills', applied: '2026-12-09' }).no; }); decide(s, no, '2026-12-10');
  run(s, 'Arif Hossain', () => H.requestLoan(s, { emp: 'EMP-SA-008', kind: 'Loan', amount: 6000, instalments: 6, startYm: '2027-01', reason: 'Wedding expenses', applied: '2026-12-13' }));
  // December inputs so far
  for (const e of s.hr.employees.filter((x) => x.group.endsWith('OPS'))) for (let i = R.int(1, 3); i > 0; i--) {
    const d = `2026-12-${String(R.int(1, 13)).padStart(2, '0')}`; run(s, 'Imran Sheikh', () => H.addOvertime(s, { emp: e.id, d, hours: R.int(2, 6) / 2, kind: 'Normal', reason: 'Year-end stock count preparation' }));
  }
  for (const e of s.hr.employees.filter((x) => x.pieceRate)) for (let i = R.int(2, 4); i > 0; i--) {
    const d = `2026-12-${String(R.int(1, 13)).padStart(2, '0')}`; run(s, 'Imran Sheikh', () => H.addProduction(s, { emp: e.id, d, task: 'Treadmill assembly & installation', units: R.int(1, 5) }));
  }
  run(s, HRM, () => H.addDeduction(s, { emp: 'EMP-AE-013', ym: '2026-12', d: '2026-12-07', reason: 'Traffic fine recovery', account: '6500', amount: 600 }));
  run(s, HRM, () => H.addAddition(s, { emp: 'EMP-AE-011', ym: '2026-12', kind: 'Incentive', amount: 500, note: 'Zero call-backs on installations in Q4' }));
  run(s, HRM, () => H.markAttendance(s, { emp: 'EMP-AE-009', d: '2026-12-03', status: 'Present', in: '10:05', out: '19:10', note: 'Biometric device offline at Sharjah Store' }));
  // contributions for November paid to the authorities
  for (const c of COMPANY_IDS as CompanyId[]) { const r = s.hr.payruns.find((x) => x.c === c && x.ym === '2026-11' && x.status === 'Paid'); if (r) run(s, FIN, () => H.paySocial(s, { no: r.no, d: '2026-12-10', account: '1120' })); }
  s.seeding = prev;
}
