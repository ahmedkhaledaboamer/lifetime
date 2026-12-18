// HR master data: employees, payroll groups, time slots, shifts, holidays and leave policy.
// All people, ID numbers and bank accounts are fictional.
import type { CompanyId } from './masters';

export interface Employee {
  id: string; c: CompanyId; name: string; nationality: string; gender: 'M' | 'F'; dept: string; designation: string;
  joined: string; left?: string; group: string; shift: string; cc: string;
  basic: number; housing: number; transport: number; other: number;
  /** Piece rate for production wages (assembly, installation), in company currency per unit. */
  pieceRate?: number; sp?: string; email: string; phone: string; iban: string; idNo: string; idExpiry: string; passportExpiry: string;
  active: boolean;
}
export interface PayrollGroup { id: string; c: CompanyId; name: string; description: string; overtime: boolean; production: boolean }
export interface TimeSlot { id: string; name: string; start: string; end: string; breakMin: number; grace: number }
/** days: working weekdays, 0 = Sunday … 6 = Saturday. */
export interface Shift { id: string; c: CompanyId; name: string; slot: string; days: number[] }
export interface Holiday { c: CompanyId; d: string; name: string }

export const DEPARTMENTS = ['Management', 'Finance', 'Sales', 'Procurement', 'Warehouse', 'Service', 'HR & Admin'];
export const LEAVE_TYPES = ['Annual', 'Sick', 'Emergency', 'Unpaid', 'Hajj'] as const;
export type LeaveType = (typeof LEAVE_TYPES)[number];
/** Paid leave does not reduce pay; unpaid leave is deducted in the payrun. */
export const PAID_LEAVE: Record<LeaveType, boolean> = { Annual: true, Sick: true, Emergency: true, Unpaid: false, Hajj: true };
/** Yearly leave allowance in working days (company policy for the demo). Annual leave grows after five years' service. */
export function defaultAllowance(c: CompanyId, type: LeaveType, joined: string, year: string): number {
  const years = Number(year) - Number(joined.slice(0, 4));
  if (type === 'Annual') return c === 'AE' ? 22 : (c === 'SA' ? 21 : 18) + (years >= 5 ? 5 : 0);
  if (type === 'Sick') return 15;
  if (type === 'Emergency') return 5;
  if (type === 'Hajj') return years >= 2 ? 10 : 0;
  return 0; // unpaid leave has no allowance
}
/** Social insurance for nationals (demo rates on basic + housing; check the current rules before going live). */
export const SOCIAL: Record<CompanyId, { scheme: string; nationality: string; employee: number; employer: number; employerOthers: number }> = {
  AE: { scheme: 'GPSSA pension', nationality: 'UAE', employee: 11, employer: 12.5, employerOthers: 0 },
  SA: { scheme: 'GOSI', nationality: 'Saudi', employee: 9.75, employer: 11.75, employerOthers: 2 },
  QA: { scheme: 'GRSIA pension', nationality: 'Qatari', employee: 7, employer: 14, employerOthers: 0 },
};
export const OT_RATES: Record<string, number> = { Normal: 1.25, 'Rest day / holiday': 1.5, Night: 1.5 };

export const PAYROLL_GROUPS: PayrollGroup[] = (['AE', 'SA', 'QA'] as CompanyId[]).flatMap((c) => [
  { id: `PG-${c}-OFF`, c, name: 'Office staff', description: 'Management, finance, procurement and HR. Monthly salary.', overtime: false, production: false },
  { id: `PG-${c}-SAL`, c, name: 'Sales staff', description: 'Salespeople and showroom staff. Monthly salary plus commission.', overtime: false, production: false },
  { id: `PG-${c}-OPS`, c, name: 'Warehouse & service', description: 'Warehouse, drivers and technicians. Overtime and piece-rate wages.', overtime: true, production: true },
]);
export const TIME_SLOTS: TimeSlot[] = [
  { id: 'TS-01', name: 'Office day', start: '09:00', end: '18:00', breakMin: 60, grace: 10 },
  { id: 'TS-02', name: 'Warehouse early', start: '07:00', end: '16:00', breakMin: 60, grace: 10 },
  { id: 'TS-03', name: 'Showroom', start: '10:00', end: '19:00', breakMin: 60, grace: 15 },
  { id: 'TS-04', name: 'Evening', start: '14:00', end: '22:00', breakMin: 30, grace: 10 },
];
const WEEK: Record<CompanyId, number[]> = { AE: [1, 2, 3, 4, 5], SA: [0, 1, 2, 3, 4], QA: [0, 1, 2, 3, 4] };
export const SHIFTS: Shift[] = (['AE', 'SA', 'QA'] as CompanyId[]).flatMap((c) => [
  { id: `SH-${c}-OFF`, c, name: 'General office', slot: 'TS-01', days: WEEK[c] },
  { id: `SH-${c}-WH`, c, name: 'Warehouse', slot: 'TS-02', days: c === 'AE' ? [1, 2, 3, 4, 5, 6] : [0, 1, 2, 3, 4, 6] },
  { id: `SH-${c}-SR`, c, name: 'Showroom', slot: 'TS-03', days: c === 'AE' ? [0, 2, 3, 4, 5, 6] : [0, 1, 2, 3, 4, 6] },
]);
/** Public holidays for 2026. Islamic holidays are estimates and move when the moon is sighted. */
export const HOLIDAYS: Holiday[] = [
  ...[['2026-01-01', 'New Year’s Day'], ['2026-03-19', 'Eid al-Fitr (estimated)'], ['2026-03-20', 'Eid al-Fitr (estimated)'], ['2026-03-21', 'Eid al-Fitr (estimated)'], ['2026-05-26', 'Arafat Day (estimated)'],
    ['2026-05-27', 'Eid al-Adha (estimated)'], ['2026-05-28', 'Eid al-Adha (estimated)'], ['2026-05-29', 'Eid al-Adha (estimated)'], ['2026-06-16', 'Islamic New Year (estimated)'], ['2026-08-25', 'Prophet’s Birthday (estimated)'],
    ['2026-12-01', 'Commemoration Day'], ['2026-12-02', 'National Day'], ['2026-12-03', 'National Day']].map(([d, name]) => ({ c: 'AE' as CompanyId, d, name })),
  ...[['2026-02-22', 'Founding Day'], ['2026-03-19', 'Eid al-Fitr (estimated)'], ['2026-03-22', 'Eid al-Fitr (estimated)'], ['2026-03-23', 'Eid al-Fitr (estimated)'], ['2026-05-26', 'Arafat Day (estimated)'],
    ['2026-05-27', 'Eid al-Adha (estimated)'], ['2026-05-28', 'Eid al-Adha (estimated)'], ['2026-05-31', 'Eid al-Adha (estimated)'], ['2026-09-23', 'Saudi National Day']].map(([d, name]) => ({ c: 'SA' as CompanyId, d, name })),
  ...[['2026-02-10', 'National Sport Day'], ['2026-03-19', 'Eid al-Fitr (estimated)'], ['2026-03-22', 'Eid al-Fitr (estimated)'], ['2026-03-23', 'Eid al-Fitr (estimated)'], ['2026-05-26', 'Eid al-Adha (estimated)'],
    ['2026-05-27', 'Eid al-Adha (estimated)'], ['2026-05-28', 'Eid al-Adha (estimated)'], ['2026-12-17', 'Qatar National Day (observed)'], ['2026-12-18', 'Qatar National Day']].map(([d, name]) => ({ c: 'QA' as CompanyId, d, name })),
];

type Row = [string, string, string, 'M' | 'F', string, string, string, string, string, number, number, number, number, string, number?, string?];
// id, name, nationality, gender, dept, designation, joined, group suffix, shift suffix, basic, housing, transport, other, cost centre suffix, piece rate, salesperson
const AE: Row[] = [
  ['001', 'Omar Haddad', 'Lebanese', 'M', 'Management', 'Group CEO', '2016-03-01', 'OFF', 'OFF', 22000, 8000, 2000, 0, '00'],
  ['002', 'Priya Nair', 'Indian', 'F', 'Finance', 'Group Finance Manager', '2017-09-10', 'OFF', 'OFF', 13000, 4500, 1500, 0, '00'],
  ['003', 'Rahul Menon', 'Indian', 'M', 'Finance', 'Accountant', '2021-02-14', 'OFF', 'OFF', 7000, 2800, 800, 0, '00'],
  ['004', 'Sara Al Mansoori', 'UAE', 'F', 'Sales', 'Head of Sales', '2018-05-06', 'SAL', 'OFF', 15000, 5500, 1500, 0, '00'],
  ['005', 'Daniel Costa', 'Portuguese', 'M', 'Procurement', 'Procurement Manager', '2019-11-03', 'OFF', 'OFF', 11000, 4000, 1200, 0, '00'],
  ['006', 'Imran Sheikh', 'Pakistani', 'M', 'Warehouse', 'Warehouse Manager', '2017-01-15', 'OPS', 'WH', 9000, 3500, 1000, 0, '01'],
  ['007', 'Yousef Al Marzouqi', 'UAE', 'M', 'Sales', 'Senior Sales Executive', '2020-04-12', 'SAL', 'OFF', 7500, 3000, 1000, 0, '01', undefined, 'SP-01'],
  ['008', 'Neha Varghese', 'Indian', 'F', 'Sales', 'Key Account Manager', '2019-08-18', 'SAL', 'OFF', 8000, 3000, 1000, 0, '01', undefined, 'SP-02'],
  ['009', 'Tariq Hassan', 'Jordanian', 'M', 'Sales', 'Showroom Sales Executive', '2022-06-01', 'SAL', 'SR', 6500, 2500, 1000, 0, '02', undefined, 'SP-03'],
  ['010', 'Mariam Khoury', 'Lebanese', 'F', 'HR & Admin', 'HR Manager', '2020-01-20', 'OFF', 'OFF', 10000, 4000, 1200, 0, '00'],
  ['011', 'Ajith Kumar', 'Indian', 'M', 'Service', 'Service Technician', '2021-10-04', 'OPS', 'WH', 3500, 1200, 500, 0, '01', 40],
  ['012', 'Ramesh Pillai', 'Indian', 'M', 'Warehouse', 'Storekeeper', '2018-07-22', 'OPS', 'WH', 2800, 1000, 400, 0, '01'],
  ['013', 'Bilal Ahmed', 'Pakistani', 'M', 'Warehouse', 'Delivery Driver', '2023-03-05', 'OPS', 'WH', 2400, 900, 300, 0, '01'],
  ['014', 'Joel Fernandes', 'Indian', 'M', 'Service', 'Assembly Technician', '2024-02-11', 'OPS', 'WH', 2600, 1000, 400, 0, '03', 35],
];
const SA: Row[] = [
  ['001', 'Khalid Al Otaibi', 'Saudi', 'M', 'Management', 'Country Manager', '2017-04-02', 'OFF', 'OFF', 16000, 4000, 1600, 0, '00'],
  ['002', 'Faisal Al Qahtani', 'Saudi', 'M', 'Finance', 'Accountant', '2020-09-13', 'OFF', 'OFF', 9000, 2250, 900, 0, '00'],
  ['003', 'Mohammed Al Shammari', 'Saudi', 'M', 'Sales', 'Sales Manager', '2018-02-25', 'SAL', 'OFF', 14000, 3500, 1400, 0, '01', undefined, 'SP-04'],
  ['004', 'Lama Al Ghamdi', 'Saudi', 'F', 'Sales', 'Sales Executive', '2021-05-09', 'SAL', 'SR', 10000, 2500, 1000, 0, '02', undefined, 'SP-05'],
  ['005', 'Nora Al Harbi', 'Saudi', 'F', 'HR & Admin', 'HR & Admin Officer', '2022-01-16', 'OFF', 'OFF', 9000, 2250, 900, 0, '00'],
  ['006', 'Abdullah Al Zahrani', 'Saudi', 'M', 'Warehouse', 'Warehouse Supervisor', '2019-03-10', 'OPS', 'WH', 8000, 2000, 800, 0, '01'],
  ['007', 'Sanjay Patel', 'Indian', 'M', 'Service', 'Service Technician', '2020-11-22', 'OPS', 'WH', 5000, 1250, 500, 0, '01', 45],
  ['008', 'Arif Hossain', 'Bangladeshi', 'M', 'Warehouse', 'Storekeeper', '2022-08-07', 'OPS', 'WH', 3500, 875, 350, 0, '03'],
  ['009', 'Hamza Yusuf', 'Sudanese', 'M', 'Warehouse', 'Delivery Driver', '2023-06-18', 'OPS', 'WH', 3200, 800, 320, 0, '01'],
];
const QA: Row[] = [
  ['001', 'Joseph Mathew', 'Indian', 'M', 'Sales', 'Country Sales Manager', '2019-06-02', 'SAL', 'OFF', 9000, 3000, 1000, 0, '00', undefined, 'SP-06'],
  ['002', 'Aisha Al Kuwari', 'Qatari', 'F', 'Sales', 'Showroom Supervisor', '2021-03-14', 'SAL', 'SR', 8000, 2500, 800, 0, '02'],
  ['003', 'Vinod Nair', 'Indian', 'M', 'Finance', 'Accountant', '2020-10-11', 'OFF', 'OFF', 6500, 2000, 700, 0, '00'],
  ['004', 'Rajesh Kumar', 'Indian', 'M', 'Service', 'Service Technician', '2022-04-03', 'OPS', 'WH', 3200, 1000, 400, 0, '01', 30],
  ['005', 'Emmanuel Osei', 'Ghanaian', 'M', 'Warehouse', 'Storekeeper & Driver', '2023-09-17', 'OPS', 'WH', 2600, 800, 300, 0, '01'],
];
const IBAN: Record<CompanyId, string> = { AE: 'AE07 0331 2345 6789 01', SA: 'SA03 8000 0000 6080 1016', QA: 'QA58 DOHB 0000 1234 5678' };
const mk = (c: CompanyId, rows: Row[]): Employee[] => rows.map(([n, name, nationality, gender, dept, designation, joined, g, sh, basic, housing, transport, other, cc, pieceRate, sp], i) => ({
  id: `EMP-${c}-${n}`, c, name, nationality, gender, dept, designation, joined, group: `PG-${c}-${g}`, shift: `SH-${c}-${sh}`, cc: `CC-${c}-${cc}`,
  basic, housing, transport, other, pieceRate, sp, email: `${name.toLowerCase().replace(/[^a-z ]/g, '').trim().replace(/\s+/g, '.')}@ltf.demo`,
  phone: `${c === 'AE' ? '+971 50' : c === 'SA' ? '+966 55' : '+974 55'} 000 ${String(1000 + i * 37).slice(-4)}`,
  iban: `${IBAN[c]} ${String(100 + i * 7).padStart(4, '0')} (demo)`, idNo: `${c === 'AE' ? '784' : c === 'SA' ? '2' : '2'}XXXXXXXX${String(10 + i).slice(-2)} (demo)`,
  idExpiry: `202${7 + (i % 3)}-${String(1 + ((i * 5) % 12)).padStart(2, '0')}-15`, passportExpiry: `20${29 + (i % 6)}-${String(1 + ((i * 7) % 12)).padStart(2, '0')}-10`, active: true,
}));
export const EMPLOYEES: Employee[] = [...mk('AE', AE), ...mk('SA', SA), ...mk('QA', QA)];
// two ID cards expire soon, so the expiry alert has something to show
EMPLOYEES[11].idExpiry = '2027-01-20'; EMPLOYEES[20].idExpiry = '2026-12-30';

// ---------------- HR records kept in the application state ----------------
export const HR_GO_LIVE = '2026-01'; // payroll runs in the ERP from this month; earlier salaries were booked by journal
export type ReqStatus = 'Pending' | 'Approved' | 'Rejected' | 'Returned' | 'Cancelled';
export type AttStatus = 'Present' | 'Late' | 'Absent' | 'On Leave' | 'Holiday' | 'Weekend' | 'Half Day';
export interface LeaveReq { no: string; emp: string; c: CompanyId; type: LeaveType; from: string; to: string; days: number; reason: string; status: ReqStatus; applied: string; by: string; approval?: string; decidedBy?: string }
export interface AttMark { emp: string; d: string; status: AttStatus; in?: string; out?: string; note?: string; by: string; at: string }
export interface OvertimeRec { no: string; emp: string; c: CompanyId; d: string; hours: number; kind: string; rate: number; amount: number; reason: string; by: string; payrun?: string }
export interface ClaimRec { no: string; emp: string; c: CompanyId; d: string; category: string; account: string; net: number; vat: number; total: number; desc: string; status: ReqStatus | 'Paid'; by: string; approval?: string; payrun?: string; posted?: string }
export interface AddPay { no: string; emp: string; c: CompanyId; ym: string; kind: string; amount: number; note: string; by: string; payrun?: string }
export interface DeductRec { no: string; emp: string; c: CompanyId; ym: string; d: string; reason: string; account: string; amount: number; by: string; payrun?: string }
export interface ProdWage { no: string; emp: string; c: CompanyId; d: string; task: string; units: number; rate: number; amount: number; ref?: string; by: string; payrun?: string }
export interface LoanRec {
  no: string; emp: string; c: CompanyId; kind: 'Cash Advance' | 'Loan'; amount: number; instalments: number; startYm: string; reason: string;
  status: ReqStatus | 'Disbursed' | 'Closed'; applied: string; by: string; approval?: string; voucher?: { no: string; d: string; account: string; by: string };
  schedule: { ym: string; amount: number; payrun?: string }[];
}
export interface Slip {
  emp: string; name: string; dept: string; cc: string; days: number; worked: number; lopDays: number; late: number;
  basic: number; housing: number; transport: number; other: number; lop: number; otHours: number; ot: number; prod: number; add: number; gross: number;
  si: number; loan: number; ded: number; claims: number; net: number; employerSi: number; gratuity: number;
  refs: { ot: string[]; prod: string[]; add: string[]; ded: string[]; claims: string[]; loans: { no: string; ym: string; amount: number }[]; deferred?: { no: string; ym: string; amount: number }[] };
}
export interface Payrun {
  no: string; c: CompanyId; ym: string; group: string; d: string; status: 'Draft' | 'Submitted' | 'Paid' | 'Cancelled'; slips: Slip[];
  by: string; created: string; submitted?: { d: string; by: string }; paid?: { d: string; by: string; account: string; vn: string }; social?: { d: string; by: string; account: string; vn: string };
}
export interface HRState {
  employees: Employee[]; holidays: Holiday[]; shifts: Shift[]; slots: TimeSlot[]; groups: PayrollGroup[];
  allowance: Record<string, number>; att: Record<string, AttMark>;
  leaves: LeaveReq[]; overtime: OvertimeRec[]; claims: ClaimRec[]; additions: AddPay[]; deductions: DeductRec[]; production: ProdWage[]; loans: LoanRec[]; payruns: Payrun[];
}
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
export const emptyHR = (): HRState => ({
  employees: clone(EMPLOYEES), holidays: clone(HOLIDAYS), shifts: clone(SHIFTS), slots: clone(TIME_SLOTS), groups: clone(PAYROLL_GROUPS),
  allowance: {}, att: {}, leaves: [], overtime: [], claims: [], additions: [], deductions: [], production: [], loans: [], payruns: [],
});
export const CLAIM_CATEGORIES: { name: string; account: string; vat: boolean }[] = [
  { name: 'Fuel & local transport', account: '6500', vat: true }, { name: 'Client entertainment', account: '6400', vat: true },
  { name: 'Travel & accommodation', account: '6800', vat: true }, { name: 'Telephone & internet', account: '6300', vat: true },
  { name: 'Office supplies', account: '6800', vat: true }, { name: 'Visa & government fees', account: '6800', vat: false },
];
export const ADDITION_KINDS = ['Commission', 'Bonus', 'Incentive', 'Arrears', 'Allowance'];
export const DEDUCTION_REASONS: { name: string; account: string }[] = [
  { name: 'Traffic fine recovery', account: '6500' }, { name: 'Damaged stock recovery', account: '5300' },
  { name: 'Personal phone usage', account: '6300' }, { name: 'Company expense recovery', account: '6800' },
];
