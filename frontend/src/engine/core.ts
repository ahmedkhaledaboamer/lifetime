// Accounting and inventory engine. Every business document posts balanced general ledger
// entries and stock ledger entries through the functions in this file, so the dashboard,
// registers and financial statements all read from the same records.
import {
  COMPANIES, CompanyId, ITEM, CUSTOMER, SUPPLIER, WAREHOUSES, rateOn, DEFAULT_ROLES, DEFAULT_USERS, Role, User,
  ApprovalKind, FX_TO_AED,
} from '../data/masters';
import { addDays, addMonths, r2 } from '../lib/format';
import { emptyHR, HRState } from '../data/hr';

export type DocType =
  | 'Quotation' | 'Sales Order' | 'Delivery Note' | 'Sales Invoice' | 'Payment Entry' | 'Material Request'
  | 'Request for Quotation' | 'Supplier Quotation' | 'Purchase Order' | 'Purchase Receipt' | 'Purchase Invoice'
  | 'Landed Cost Voucher' | 'Stock Entry' | 'Stock Reconciliation' | 'Journal Entry' | 'Payment Request'
  | 'Advance Invoice' | 'Sales Return Order' | 'Purchase Return Order' | 'Purchase Return' | 'Rebate Note' | 'Expense Voucher'
  | 'Prepaid Expense' | 'Cash Transfer' | 'Service Note';

export const PREFIX: Record<DocType, string> = {
  Quotation: 'QTN', 'Sales Order': 'SO', 'Delivery Note': 'DN', 'Sales Invoice': 'SINV', 'Payment Entry': 'PE',
  'Material Request': 'MR', 'Request for Quotation': 'RFQ', 'Supplier Quotation': 'SQ', 'Purchase Order': 'PO',
  'Purchase Receipt': 'PR', 'Purchase Invoice': 'PINV', 'Landed Cost Voucher': 'LCV', 'Stock Entry': 'STE',
  'Stock Reconciliation': 'SREC', 'Journal Entry': 'JV', 'Payment Request': 'PREQ',
  'Advance Invoice': 'ADV', 'Sales Return Order': 'SRO', 'Purchase Return Order': 'PRO', 'Purchase Return': 'PRET', 'Rebate Note': 'RBT',
  'Expense Voucher': 'EXP', 'Prepaid Expense': 'PPE', 'Cash Transfer': 'CT', 'Service Note': 'SCN',
};

export interface Line {
  item: string; qty: number; uom: string; cf: number; rate: number; amount: number; wh?: string;
  batches?: { b: string; qty: number }[]; serials?: string[]; valRate?: number; landed?: number; toWh?: string;
  counted?: number; diff?: number; rule?: string; pkgs?: number;
}
export interface GLRow { id: number; d: string; c: CompanyId; a: string; dr: number; cr: number; vt: DocType | 'Period Closing Voucher' | 'Opening' | HRVoucher; vn: string; party?: string; pt?: 'Customer' | 'Supplier'; remark?: string; cc?: string }
export interface SLE { id: number; d: string; c: CompanyId; item: string; wh: string; qty: number; rate: number; val: number; vt: string; vn: string; balQty: number; balVal: number; batch?: string; serials?: string[] }
export interface Batch { b: string; exp: string; mfg: string; qty: number }
export interface Bin { qty: number; val: number; batches: Batch[]; serials: string[] }

export type HRVoucher = 'Expense Claim' | 'Employee Loan' | 'Payroll Entry' | 'Salary Payment';
export interface Doc {
  no: string; type: DocType; c: CompanyId; d: string; status: string; party?: string; pt?: 'Customer' | 'Supplier';
  lines?: Line[]; net: number; tax: number; grand: number; cur: string; ex: number; // ex = 1 unit of doc currency in company currency
  outstanding?: number; outstandingBase?: number; due?: string; sp?: string; links: string[]; from?: string;
  remarks?: string; owner: string; isReturn?: boolean; returnAgainst?: string; wh?: string; purpose?: string;
  impVat?: { mode: 'Reverse charge' | 'Paid at customs'; base: number; vat: number };
  einv?: { status: string; id?: string; steps?: string[]; at?: string; kind?: string };
  je?: { a: string; dr: number; cr: number; party?: string; pt?: 'Customer' | 'Supplier'; cc?: string }[];
  refs?: { no: string; amount: number }[]; account?: string; mode?: string; ref?: string; payType?: 'Receive' | 'Pay';
  charges?: { desc: string; amount: number }[]; receipts?: string[]; quotes?: string[]; suppliers?: string[];
  validTill?: string; leadDays?: number; approval?: string; created?: string; internal?: boolean; reason?: string; title?: string;
  posted?: boolean; debitAgainst?: string; cc?: string;
  stype?: string; ptype?: string; custom?: Record<string, string>; invoice?: string; applied?: string; pct?: number;
  adv?: { no: string; net: number; tax: number }[]; scheme?: string; category?: string; payee?: string; against?: string;
  toAccount?: string; schedule?: { d: string; amount: number; je?: string }[]; expAccount?: string; technician?: string; equipment?: string;
}

export interface Cheque { id: string; c: CompanyId; no: string; bank: string; party: string; pt: 'Customer' | 'Supplier'; type: 'Received' | 'Issued'; amount: number; received: string; chequeDate: string; status: 'In Hand' | 'Deposited' | 'Cleared' | 'Bounced' | 'Issued'; invoice?: string; pe?: string }
export interface Approval { id: string; kind: ApprovalKind; docNo: string; c: CompanyId; requester: string; amount: number; cur: string; submitted: string; status: 'Pending' | 'Approved' | 'Rejected' | 'Returned for Revision'; summary: string; reason: string; history: { at: string; user: string; action: string; comment?: string }[] }
export interface Note { id: number; at: string; title: string; body: string; kind: 'info' | 'success' | 'warning' | 'danger'; link?: string; read?: boolean }

export interface State {
  today: string;
  docs: Doc[]; idx: Map<string, Doc>;
  gl: GLRow[]; sle: SLE[]; bins: Map<string, Bin>;
  counters: Record<string, number>;
  cheques: Cheque[]; approvals: Approval[]; notes: Note[];
  einvUsed: number;
  closedPeriods: Record<string, { by: string; on: string }>;
  bankCleared: Record<number, string>;
  roles: Role[]; users: User[];
  creditLimits: Record<string, number>;
  thresholds: { poApprovalAED: number; paymentApprovalAED: number };
  audit: { at: string; user: string; action: string; ref?: string }[];
  printFormats: Partial<Record<CompanyId, PrintFormat>>;
  targets: Record<string, { sales: number; collection: number }>;
  rebateSchemes: RebateScheme[]; pricingRules: PricingRule[]; customFields: CustomField[];
  userDefaults: Record<string, UserDefaults>; dataFilters: Record<string, DataFilter>;
  attachments: Record<string, Attachment[]>;
  hr: HRState;
  seq: number; version: number; user: string; seeding: boolean;
}

export interface RebateScheme { id: string; name: string; c: CompanyId; group?: string; customer?: string; threshold: number; pct: number; from: string; to: string; active: boolean }
export interface PricingRule { id: string; name: string; side: 'Selling' | 'Buying'; c?: CompanyId; applyOn: 'Item' | 'Category' | 'Brand' | 'All'; value?: string; group?: string; party?: string; minQty: number; pct: number; from: string; to: string; active: boolean }
export interface CustomField { id: string; label: string; applies: 'Sales' | 'Purchase' | 'Both'; type: 'text' | 'number' | 'date' | 'select'; options?: string[]; required: boolean }
export interface UserDefaults { c?: CompanyId; wh?: string; cc?: string; stype?: string; account?: string }
export interface DataFilter { sp?: string; whs?: string[] }
export interface Attachment { id: string; name: string; size: number; type: string; at: string; user: string }
export interface PrintFormat { accent: string; terms: string; bankDetails: string; footer: string; arabic: boolean; showQr?: boolean }
export class ErpError extends Error {}
export const fail = (m: string): never => { throw new ErpError(m); };

export function newState(today: string): State {
  return {
    today, docs: [], idx: new Map(), gl: [], sle: [], bins: new Map(), counters: {}, cheques: [], approvals: [], notes: [],
    einvUsed: 0, closedPeriods: {}, bankCleared: {}, roles: JSON.parse(JSON.stringify(DEFAULT_ROLES)),
    users: JSON.parse(JSON.stringify(DEFAULT_USERS)), creditLimits: {}, thresholds: { poApprovalAED: 60000, paymentApprovalAED: 100000 },
    audit: [], printFormats: {}, targets: {}, rebateSchemes: [], pricingRules: [], customFields: [], userDefaults: {}, dataFilters: {}, attachments: {}, hr: emptyHR(), seq: 0, version: 0, user: 'System', seeding: true,
  };
}

export const companyCur = (c: CompanyId) => COMPANIES[c].currency;
export const creditLimit = (s: State, cust: string) => s.creditLimits[cust] ?? CUSTOMER[cust]?.creditLimit ?? 0;

export function nextNo(s: State, type: DocType, c: CompanyId, d: string) {
  const key = `${PREFIX[type]}-${c}-${d.slice(2, 4)}`;
  s.counters[key] = (s.counters[key] || 0) + 1;
  return `${key}-${String(s.counters[key]).padStart(5, '0')}`;
}
export function getDoc(s: State, no: string) { return s.idx.get(no); }
export function addDoc(s: State, doc: Omit<Doc, 'no' | 'links' | 'owner'> & Partial<Doc>): Doc {
  const d: Doc = { links: [], owner: s.user, created: doc.d, ...doc, no: doc.no ?? nextNo(s, doc.type, doc.c, doc.d) } as Doc;
  s.docs.push(d); s.idx.set(d.no, d);
  if (d.from) { const src = s.idx.get(d.from); if (src && !src.links.includes(d.no)) src.links.push(d.no); }
  if (!s.seeding) s.audit.unshift({ at: s.today, user: s.user, action: `Created ${d.type}`, ref: d.no });
  return d;
}

export function checkPeriod(s: State, c: CompanyId, d: string) {
  const k = `${c}|${d.slice(0, 7)}`;
  if (s.closedPeriods[k]) fail(`Accounting period ${d.slice(0, 7)} is closed for ${COMPANIES[c].short}. Posting is frozen.`);
}

export function postGL(s: State, c: CompanyId, d: string, vt: GLRow['vt'], vn: string, rows: Omit<GLRow, 'id' | 'c' | 'd' | 'vt' | 'vn'>[]) {
  checkPeriod(s, c, d);
  const clean = rows.map((r) => ({ ...r, dr: r2(r.dr || 0), cr: r2(r.cr || 0) })).filter((r) => r.dr !== 0 || r.cr !== 0);
  const dr = r2(clean.reduce((a, r) => a + r.dr, 0)), cr = r2(clean.reduce((a, r) => a + r.cr, 0));
  const diff = r2(dr - cr);
  if (Math.abs(diff) > 0.05) fail(`Unbalanced entry ${vn}: debit ${dr} vs credit ${cr}`);
  if (diff !== 0) { // rounding residue from currency conversion goes to the largest row
    const big = clean.reduce((a, r) => (Math.max(r.dr, r.cr) > Math.max(a.dr, a.cr) ? r : a), clean[0]);
    if (big.cr > 0) big.cr = r2(big.cr + diff); else big.dr = r2(big.dr - diff);
  }
  for (const r of clean) s.gl.push({ id: ++s.seq, c, d, vt, vn, ...r });
}

// ---------------- stock ----------------
const binKey = (c: CompanyId, wh: string, item: string) => `${c}|${wh}|${item}`;
export function bin(s: State, c: CompanyId, wh: string, item: string): Bin {
  const k = binKey(c, wh, item);
  let b = s.bins.get(k);
  if (!b) { b = { qty: 0, val: 0, batches: [], serials: [] }; s.bins.set(k, b); }
  return b;
}
export const valRate = (b: Bin) => (b.qty > 0 ? b.val / b.qty : 0);

export function stockIn(s: State, c: CompanyId, d: string, wh: string, item: string, qty: number, rate: number, vt: string, vn: string,
  opts: { batches?: { b: string; qty: number; exp?: string; mfg?: string }[]; serials?: string[]; exp?: string } = {}) {
  if (qty <= 0) fail('Quantity must be positive');
  if (ITEM[item]?.service) return { val: 0, batches: undefined, serials: undefined };
  const it = ITEM[item]; const b = bin(s, c, wh, item);
  let batches = opts.batches;
  if (it.batch && !batches) {
    const id = `${item}-${d.slice(2, 4)}${d.slice(5, 7)}-${String(++s.seq % 1000).padStart(3, '0')}`;
    batches = [{ b: id, qty, exp: opts.exp ?? addMonths(d, it.shelfMonths || 18), mfg: addDays(d, -30) }];
  }
  if (batches) for (const x of batches) {
    const ex = b.batches.find((y) => y.b === x.b);
    if (ex) ex.qty += x.qty; else b.batches.push({ b: x.b, qty: x.qty, exp: x.exp ?? findBatchExp(s, x.b) ?? addMonths(d, 18), mfg: x.mfg ?? findBatchMfg(s, x.b) ?? d });
  }
  let serials = opts.serials;
  if (it.serial && !serials) {
    serials = [];
    for (let i = 0; i < qty; i++) { const k = `SN-${item}-${c}`; s.counters[k] = (s.counters[k] || 0) + 1; serials.push(`${item}-${c}${d.slice(2, 4)}-${String(s.counters[k]).padStart(5, '0')}`); }
  }
  if (serials) b.serials.push(...serials);
  const val = r2(qty * rate);
  b.qty += qty; b.val = r2(b.val + val);
  s.sle.push({ id: ++s.seq, d, c, item, wh, qty, rate: r2(rate), val, vt, vn, balQty: b.qty, balVal: b.val, batch: batches?.map((x) => x.b).join(', '), serials });
  return { val, batches: batches?.map((x) => ({ b: x.b, qty: x.qty })), serials };
}
const batchMeta = new Map<string, { exp: string; mfg: string }>();
function findBatchExp(s: State, b: string) { return batchMeta.get(b)?.exp; }
function findBatchMfg(s: State, b: string) { return batchMeta.get(b)?.mfg; }

export function stockOut(s: State, c: CompanyId, d: string, wh: string, item: string, qty: number, vt: string, vn: string,
  opts: { batch?: string; allowExpired?: boolean } = {}) {
  if (ITEM[item]?.service) return { val: 0, rate: 0, batches: undefined, serials: undefined };
  const it = ITEM[item]; const b = bin(s, c, wh, item);
  if (qty <= 0) fail('Quantity must be positive');
  if (b.qty + 1e-9 < qty) fail(`Insufficient stock of ${it.name} in ${wh}: ${b.qty} ${it.uom} available, ${qty} required.`);
  const rate = valRate(b);
  let batches: { b: string; qty: number }[] | undefined;
  if (it.batch) {
    batches = [];
    let need = qty;
    const pool = b.batches.filter((x) => x.qty > 0 && (opts.batch ? x.b === opts.batch : true) && (opts.allowExpired || x.exp >= d)).sort((x, y) => x.exp.localeCompare(y.exp));
    for (const x of pool) { if (need <= 0) break; const t = Math.min(need, x.qty); x.qty -= t; need -= t; batches.push({ b: x.b, qty: t }); batchMeta.set(x.b, { exp: x.exp, mfg: x.mfg }); }
    if (need > 0) {
      // undo partial allocation before failing
      for (const t of batches) { const x = b.batches.find((y) => y.b === t.b)!; x.qty += t.qty; }
      fail(`Not enough unexpired batch stock of ${it.name} in ${wh} (FEFO). ${need} ${it.uom} short.`);
    }
  }
  let serials: string[] | undefined;
  if (it.serial) serials = b.serials.splice(0, qty);
  const val = qty >= b.qty - 1e-9 ? b.val : r2(qty * rate);
  b.qty -= qty; b.val = r2(b.val - val); if (b.qty === 0) b.val = 0;
  s.sle.push({ id: ++s.seq, d, c, item, wh, qty: -qty, rate: r2(rate), val: -val, vt, vn, balQty: b.qty, balVal: b.val, batch: batches?.map((x) => `${x.b} (${x.qty})`).join(', '), serials });
  return { val, rate, batches, serials };
}

export const mainWh = (c: CompanyId) => WAREHOUSES[c].find((w) => w.main)!.name;

// ---------------- helpers ----------------
export function mkLines(lines: Partial<Line>[]): Line[] {
  return lines.map((l) => {
    const it = ITEM[l.item!];
    const uom = l.uom || it.uom; const cf = l.cf ?? it.uoms[uom] ?? 1;
    const qty = Number(l.qty) || 0; const rate = r2(Number(l.rate) || 0);
    if (!it) fail(`Unknown item ${l.item}`);
    if (qty <= 0) fail(`Quantity for ${it.name} must be greater than zero`);
    return { ...l, item: l.item!, uom, cf, qty, rate, amount: r2(qty * rate) } as Line;
  });
}
export const totals = (lines: Line[], vatPct: number) => { const net = r2(lines.reduce((a, l) => a + l.amount, 0)); const tax = r2((net * vatPct) / 100); return { net, tax, grand: r2(net + tax) }; };
export const custVat = (c: CompanyId, cust: string) => (CUSTOMER[cust]?.internal ? 0 : COMPANIES[c].vatRate);
/** Export sales are zero-rated; every other sale type follows the customer. */
export const saleVat = (c: CompanyId, cust: string, stype?: string) => (stype === 'Export' ? 0 : custVat(c, cust));
export const SALE_TYPES = ['Local', 'Export', 'Project', 'Online'];
export const PURCHASE_TYPES = ['Local', 'Import', 'Inter-company', 'Consumables'];
const COUNTRY_ALIAS: Record<string, string> = { UAE: 'United Arab Emirates', KSA: 'Saudi Arabia' };
/** Import VAT on goods bought from a supplier outside the company's country.
 *  UAE: reverse charge (output and input VAT in the same return, net nil).
 *  KSA: VAT paid to customs at clearance, recovered as input VAT. Qatar: no VAT. */
export function importVat(c: CompanyId, sup: string, netBase: number) {
  const sp = SUPPLIER[sup]; const rate = COMPANIES[c].vatRate;
  if (!sp || !rate || netBase <= 0) return undefined;
  if ((COUNTRY_ALIAS[sp.country] ?? sp.country) === COMPANIES[c].country) return undefined;
  return { mode: c === 'AE' ? 'Reverse charge' as const : 'Paid at customs' as const, base: r2(netBase), vat: r2((netBase * rate) / 100) };
}
export const suppVat = (c: CompanyId, sup: string) => { const sp = SUPPLIER[sup]; if (!sp || sp.internal) return 0; return sp.currency === companyCur(c) || (sp.currency === 'AED' && c === 'AE') ? COMPANIES[c].vatRate : 0; };

export function partyBalance(s: State, c: CompanyId | null, party: string) {
  let b = 0; for (const g of s.gl) if (g.party === party && (!c || g.c === c)) b += g.dr - g.cr; return r2(b);
}
export function invoiceStatus(s: State, d: Doc): string {
  if (d.isReturn) return 'Return';
  if (d.status === 'Cancelled' || d.status === 'Draft') return d.status;
  const o = d.outstanding ?? 0;
  if (o <= 0.01) return 'Paid';
  if (d.due && d.due < s.today) return o < d.grand - 0.01 ? 'Overdue · Part paid' : 'Overdue';
  return o < d.grand - 0.01 ? 'Partly Paid' : 'Unpaid';
}

// ---------------- selling ----------------
export function createQuotation(s: State, p: { c: CompanyId; d: string; customer: string; lines: Partial<Line>[]; validDays?: number; sp?: string; remarks?: string; status?: string; stype?: string }) {
  const lines = mkLines(p.lines); const t = totals(lines, saleVat(p.c, p.customer, p.stype));
  return addDoc(s, { type: 'Quotation', c: p.c, d: p.d, party: p.customer, pt: 'Customer', lines, ...t, cur: companyCur(p.c), ex: 1, status: p.status ?? 'Open', validTill: addDays(p.d, p.validDays ?? 30), sp: p.sp ?? CUSTOMER[p.customer]?.salesPerson, remarks: p.remarks, stype: p.stype });
}

export function createSalesOrder(s: State, p: { c: CompanyId; d: string; customer: string; lines: Partial<Line>[]; from?: string; deliveryDays?: number; sp?: string; remarks?: string; skipCredit?: boolean; stype?: string }) {
  const stype = p.stype ?? (p.from ? s.idx.get(p.from)?.stype : undefined);
  const lines = mkLines(p.lines); const t = totals(lines, saleVat(p.c, p.customer, stype));
  const lim = creditLimit(s, p.customer);
  const exposure = p.skipCredit ? 0 : partyBalance(s, p.c, p.customer) + openOrderValue(s, p.customer) + t.grand;
  const needs = !p.skipCredit && lim > 0 && exposure > lim;
  const so = addDoc(s, { type: 'Sales Order', c: p.c, d: p.d, party: p.customer, pt: 'Customer', lines, ...t, cur: companyCur(p.c), ex: 1, status: needs ? 'Pending Approval' : 'To Deliver and Bill', due: addDays(p.d, p.deliveryDays ?? 7), from: p.from, sp: p.sp ?? CUSTOMER[p.customer]?.salesPerson, remarks: p.remarks, stype });
  if (p.from) { const q = s.idx.get(p.from); if (q) q.status = 'Ordered'; }
  if (needs) requestApproval(s, 'Sales Order', so, `Credit limit ${fmtAmt(lim, so.cur)} exceeded. Exposure after this order: ${fmtAmt(exposure, so.cur)}.`);
  return so;
}
function openOrderValue(s: State, cust: string) {
  let v = 0; for (const d of s.docs) if (d.type === 'Sales Order' && d.party === cust && (d.status === 'To Deliver and Bill' || d.status === 'Pending Approval')) v += d.grand; return v;
}
const fmtAmt = (n: number, cur: string) => `${cur} ${n.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;

export function createDeliveryNote(s: State, p: { c: CompanyId; d: string; customer: string; lines: Partial<Line>[]; wh?: string; from?: string; remarks?: string }) {
  const lines = mkLines(p.lines); const wh = p.wh || mainWh(p.c);
  if (p.from) { const so = s.idx.get(p.from); if (so && so.status !== 'To Deliver and Bill') fail(`Sales Order ${so.no} is "${so.status}" and cannot be delivered.`); }
  const no = nextNo(s, 'Delivery Note', p.c, p.d);
  checkPeriod(s, p.c, p.d);
  let cogs = 0;
  const done: Line[] = [];
  try {
    for (const l of lines) { const out = stockOut(s, p.c, p.d, l.wh || wh, l.item, l.qty * l.cf, 'Delivery Note', no); l.wh = l.wh || wh; l.valRate = r2(out.rate); l.batches = out.batches; l.serials = out.serials; cogs += out.val; done.push(l); }
  } catch (e) { rollbackStock(s, no, p.c); throw e; }
  const stype = p.from ? s.idx.get(p.from)?.stype : undefined; const t = totals(lines, saleVat(p.c, p.customer, stype));
  postGL(s, p.c, p.d, 'Delivery Note', no, [{ a: '5100', dr: cogs, cr: 0 }, { a: '1300', dr: 0, cr: cogs }]);
  const dn = addDoc(s, { no, type: 'Delivery Note', c: p.c, d: p.d, party: p.customer, pt: 'Customer', lines, ...t, cur: companyCur(p.c), ex: 1, status: 'To Bill', wh, from: p.from, remarks: p.remarks, stype });
  if (p.from) { const so = s.idx.get(p.from); if (so) so.status = 'To Bill'; }
  return dn;
}
export function rollbackStock(s: State, vn: string, c: CompanyId) {
  // reverse any stock ledger rows already written for a failed voucher
  for (let i = s.sle.length - 1; i >= 0; i--) {
    const e = s.sle[i]; if (e.vn !== vn) continue;
    const b = bin(s, c, e.wh, e.item); b.qty -= e.qty; b.val = r2(b.val - e.val);
    if (e.serials && e.qty < 0) b.serials.unshift(...e.serials);
    if (e.serials && e.qty > 0) b.serials = b.serials.filter((x) => !e.serials!.includes(x));
    if (e.batch && e.qty < 0) for (const part of e.batch.split(', ')) { const m = part.match(/^(.*) \((\d+(?:\.\d+)?)\)$/); if (m) { const x = b.batches.find((y) => y.b === m[1]); if (x) x.qty += Number(m[2]); } }
    s.sle.splice(i, 1);
  }
}

export function createSalesInvoice(s: State, p: { c: CompanyId; d: string; customer: string; lines: Partial<Line>[]; updateStock?: boolean; wh?: string; from?: string; sp?: string; remarks?: string; isReturn?: boolean; returnAgainst?: string; dueDays?: number; debitAgainst?: string; stype?: string }) {
  if (p.debitAgainst) { const o = s.idx.get(p.debitAgainst); if (!o || o.type !== 'Sales Invoice' || o.isReturn) fail('Debit notes must reference an original sales invoice'); p = { ...p, updateStock: false, from: undefined }; }
  const lines = mkLines(p.lines); const c = p.c; const cust = CUSTOMER[p.customer];
  const src0 = p.from ? s.idx.get(p.from) : p.returnAgainst ? s.idx.get(p.returnAgainst) : p.debitAgainst ? s.idx.get(p.debitAgainst) : undefined;
  const stype = p.stype ?? src0?.stype;
  const t = totals(lines, saleVat(c, p.customer, stype));
  const no = nextNo(s, 'Sales Invoice', c, p.d);
  checkPeriod(s, c, p.d);
  const wh = p.wh || mainWh(c);
  let cogs = 0;
  const fromDoc = p.from ? s.idx.get(p.from) : undefined;
  const updateStock = p.updateStock ?? !(fromDoc && (fromDoc.type === 'Delivery Note' || fromDoc.type === 'Service Note'));
  if (!updateStock && !fromDoc && !p.debitAgainst && !p.isReturn) fail('Invoices without a delivery note must update stock');
  if (fromDoc && fromDoc.type === 'Sales Order' && fromDoc.status !== 'To Deliver and Bill' && fromDoc.status !== 'To Bill') fail(`Sales Order ${fromDoc.no} is "${fromDoc.status}" and cannot be invoiced.`);
  if (fromDoc && fromDoc.type === 'Delivery Note' && fromDoc.status !== 'To Bill') fail(`Delivery Note ${fromDoc.no} is already billed.`);
  if (fromDoc && fromDoc.type === 'Service Note' && fromDoc.status !== 'To Bill') fail(`Service note ${fromDoc.no} is already billed.`);
  if (p.isReturn) {
    const orig = s.idx.get(p.returnAgainst!);
    if (!orig) fail('Original invoice not found');
    if (updateStock) for (const l of lines) {
      const ol = orig!.lines!.find((x) => x.item === l.item);
      const rate = ol?.valRate ?? ITEM[l.item].cost;
      const r = stockIn(s, c, p.d, l.wh || wh, l.item, l.qty * l.cf, rate, 'Sales Invoice', no, { batches: ol?.batches ? [{ b: ol.batches[0].b, qty: l.qty * l.cf }] : undefined, serials: ol?.serials?.slice(0, l.qty * l.cf) });
      l.wh = l.wh || wh; l.valRate = rate; cogs += r.val;
    }
    postGL(s, c, p.d, 'Sales Invoice', no, [
      { a: '4200', dr: t.net, cr: 0 }, { a: '2200', dr: t.tax, cr: 0 }, { a: '1200', dr: 0, cr: t.grand, party: p.customer, pt: 'Customer' },
      ...(cogs ? [{ a: '1300', dr: cogs, cr: 0 }, { a: '5100', dr: 0, cr: cogs }] : []),
    ]);
    const doc = addDoc(s, { no, type: 'Sales Invoice', c, d: p.d, party: p.customer, pt: 'Customer', lines, ...t, cur: companyCur(c), ex: 1, status: 'Return', isReturn: true, returnAgainst: p.returnAgainst, outstanding: 0, from: p.returnAgainst, remarks: p.remarks, wh, sp: orig!.sp, internal: !!cust?.internal, stype });
    if (c !== 'QA' && !cust?.internal) doc.einv = { status: 'Pending', kind: (c === 'SA' ? 'Credit Note · ' : 'Credit Note · ') + (c === 'SA' ? (cust?.group === 'Walk-in' ? 'Simplified · Reporting' : 'Standard · Clearance') : 'UAE PINT AE · ASP') };
    orig!.outstanding = r2((orig!.outstanding ?? 0) - t.grand);
    orig!.status = invoiceStatus(s, orig!);
    return doc;
  }
  if (updateStock) {
    try {
      for (const l of lines) { const out = stockOut(s, c, p.d, l.wh || wh, l.item, l.qty * l.cf, 'Sales Invoice', no); l.wh = l.wh || wh; l.valRate = r2(out.rate); l.batches = out.batches; l.serials = out.serials; cogs += out.val; }
    } catch (e) { rollbackStock(s, no, c); throw e; }
  } else if (fromDoc?.type === 'Delivery Note' || fromDoc?.type === 'Service Note') {
    lines.forEach((l, i) => { const dl = fromDoc.lines![i]; if (dl) { l.valRate = dl.valRate; l.batches = dl.batches; l.serials = dl.serials; l.wh = dl.wh; } });
  }
  postGL(s, c, p.d, 'Sales Invoice', no, [
    { a: '1200', dr: t.grand, cr: 0, party: p.customer, pt: 'Customer' }, { a: '4100', dr: 0, cr: t.net }, { a: '2200', dr: 0, cr: t.tax },
    ...(cogs ? [{ a: '5100', dr: cogs, cr: 0 }, { a: '1300', dr: 0, cr: cogs }] : []),
  ]);
  const terms = p.dueDays ?? cust?.terms ?? 30;
  const doc = addDoc(s, { no, type: 'Sales Invoice', c, d: p.d, party: p.customer, pt: 'Customer', lines, ...t, cur: companyCur(c), ex: 1, status: 'Unpaid', outstanding: t.grand, due: addDays(p.d, terms), from: p.from, sp: p.sp ?? fromDoc?.sp ?? cust?.salesPerson, remarks: p.remarks, wh, internal: !!cust?.internal, stype });
  if (!p.debitAgainst) applyAdvances(s, doc, fromDoc);
  doc.status = invoiceStatus(s, doc);
  if (fromDoc) {
    fromDoc.status = 'Completed';
    if (fromDoc.type === 'Delivery Note' && fromDoc.from) { const so = s.idx.get(fromDoc.from); if (so) { so.status = 'Completed'; if (!so.links.includes(no)) so.links.push(no); } }
  }
  if (c !== 'QA' && !cust?.internal) doc.einv = { status: 'Pending', kind: c === 'SA' ? (cust?.group === 'Walk-in' ? 'Simplified (B2C) · Reporting' : 'Standard (B2B) · Clearance') : 'UAE PINT AE · ASP' };
  if (p.debitAgainst) { doc.debitAgainst = p.debitAgainst; const o = s.idx.get(p.debitAgainst)!; if (!o.links.includes(no)) o.links.push(no); if (doc.einv) doc.einv.kind = (c === 'SA' ? 'Debit Note · ' : 'Debit Note · ') + doc.einv.kind; }
  return doc;
}

/** Deducts paid or billed advance invoices of the same sales order from the final invoice.
 *  Revenue and VAT stay on the final invoice; the advance liability and its VAT are reversed. */
function applyAdvances(s: State, inv: Doc, fromDoc?: Doc) {
  const so = fromDoc?.type === 'Sales Order' ? fromDoc : fromDoc?.type === 'Delivery Note' && fromDoc.from ? s.idx.get(fromDoc.from) : undefined;
  if (!so) return;
  const advs = s.docs.filter((x) => x.type === 'Advance Invoice' && x.from === so.no && !x.applied);
  if (!advs.length) return;
  const net = r2(advs.reduce((a, x) => a + x.net, 0)), tax = r2(advs.reduce((a, x) => a + x.tax, 0));
  postGL(s, inv.c, inv.d, 'Sales Invoice', inv.no, [{ a: '2600', dr: net, cr: 0 }, { a: '2200', dr: tax, cr: 0 }, { a: '1200', dr: 0, cr: r2(net + tax), party: inv.party, pt: 'Customer', remark: 'Advance deducted' }]);
  inv.adv = advs.map((x) => ({ no: x.no, net: x.net, tax: x.tax })); inv.outstanding = r2((inv.outstanding ?? 0) - net - tax);
  for (const x of advs) { x.applied = inv.no; if (!x.links.includes(inv.no)) x.links.push(inv.no); x.status = invoiceStatus(s, x) === 'Paid' ? 'Adjusted' : 'Adjusted · Unpaid'; }
}

// ---------------- buying ----------------
export function createMaterialRequest(s: State, p: { c: CompanyId; d: string; lines: Partial<Line>[]; wh?: string; purpose?: string; remarks?: string; auto?: boolean }) {
  const lines = mkLines(p.lines.map((l) => ({ ...l, rate: l.rate ?? ITEM[l.item!].cost / FX_TO_AED[companyCur(p.c)] })));
  const t = totals(lines, 0);
  return addDoc(s, { type: 'Material Request', c: p.c, d: p.d, lines, ...t, cur: companyCur(p.c), ex: 1, status: 'Pending', wh: p.wh || mainWh(p.c), purpose: p.purpose ?? 'Purchase', remarks: p.remarks ?? (p.auto ? 'Raised automatically from reorder level' : undefined), due: addDays(p.d, 10) });
}

export function createRFQ(s: State, p: { c: CompanyId; d: string; lines: Partial<Line>[]; suppliers: string[]; from?: string; remarks?: string }) {
  const lines = mkLines(p.lines.map((l) => ({ ...l, rate: l.rate ?? 0.01 })));
  const rfq = addDoc(s, { type: 'Request for Quotation', c: p.c, d: p.d, lines, net: 0, tax: 0, grand: 0, cur: companyCur(p.c), ex: 1, status: 'Awaiting Quotes', suppliers: p.suppliers, from: p.from, remarks: p.remarks, quotes: [] });
  if (p.from) { const mr = s.idx.get(p.from); if (mr) mr.status = 'RFQ Sent'; }
  return rfq;
}
export function createSupplierQuotation(s: State, p: { c: CompanyId; d: string; supplier: string; lines: Partial<Line>[]; from?: string; leadDays: number; remarks?: string; cur?: string }) {
  const sup = SUPPLIER[p.supplier]; const cur = p.cur ?? sup.currency;
  const lines = mkLines(p.lines); const t = totals(lines, cur === companyCur(p.c) ? suppVat(p.c, p.supplier) : 0);
  const sq = addDoc(s, { type: 'Supplier Quotation', c: p.c, d: p.d, party: p.supplier, pt: 'Supplier', lines, ...t, cur, ex: rateOn(cur, companyCur(p.c), p.d), status: 'Submitted', from: p.from, leadDays: p.leadDays, remarks: p.remarks, validTill: addDays(p.d, 30) });
  if (p.from) { const rfq = s.idx.get(p.from); if (rfq) { rfq.quotes = [...(rfq.quotes || []), sq.no]; if ((rfq.quotes.length) >= (rfq.suppliers?.length || 1)) rfq.status = 'Quotes Received'; } }
  return sq;
}

export function createPurchaseOrder(s: State, p: { c: CompanyId; d: string; supplier: string; lines: Partial<Line>[]; from?: string; leadDays?: number; wh?: string; remarks?: string; cur?: string; autoApprove?: boolean }) {
  const sup = SUPPLIER[p.supplier]; const cur = p.cur ?? sup.currency; const c = p.c;
  const lines = mkLines(p.lines); const t = totals(lines, cur === companyCur(c) ? suppVat(c, p.supplier) : 0);
  const ex = rateOn(cur, companyCur(c), p.d);
  const aed = t.grand * ex * FX_TO_AED[companyCur(c)];
  const needs = !p.autoApprove && aed > s.thresholds.poApprovalAED;
  const po = addDoc(s, { type: 'Purchase Order', c, d: p.d, party: p.supplier, pt: 'Supplier', lines, ...t, cur, ex, status: needs ? 'Pending Approval' : 'To Receive and Bill', due: addDays(p.d, p.leadDays ?? sup.leadDays), from: p.from, wh: p.wh || mainWh(c), remarks: p.remarks, leadDays: p.leadDays ?? sup.leadDays });
  if (p.from) {
    const src = s.idx.get(p.from);
    if (src?.type === 'Supplier Quotation') { src.status = 'Ordered'; if (src.from) { const rfq = s.idx.get(src.from); if (rfq) { rfq.status = 'Completed'; rfq.links.push(po.no); if (rfq.from) { const mr = s.idx.get(rfq.from); if (mr) { mr.status = 'Ordered'; mr.links.push(po.no); } } } } }
    if (src?.type === 'Material Request') src.status = 'Ordered';
  }
  if (needs) requestApproval(s, 'Purchase Order', po, `Order value above the AED ${s.thresholds.poApprovalAED.toLocaleString()} approval threshold.`);
  else if (p.autoApprove && aed > s.thresholds.poApprovalAED) po.approval = 'Approved by Daniel Costa';
  return po;
}

export function createPurchaseReceipt(s: State, p: { c: CompanyId; d: string; supplier: string; lines: Partial<Line>[]; from?: string; wh?: string; remarks?: string; cur?: string; ex?: number }) {
  const c = p.c; const sup = SUPPLIER[p.supplier];
  const po = p.from ? s.idx.get(p.from) : undefined;
  if (po && po.status !== 'To Receive and Bill') fail(`Purchase Order ${po.no} is "${po.status}" and cannot be received.`);
  const cur = p.cur ?? po?.cur ?? sup.currency; const ex = p.ex ?? po?.ex ?? rateOn(cur, companyCur(c), p.d);
  const lines = mkLines(p.lines); const wh = p.wh || po?.wh || mainWh(c);
  const no = nextNo(s, 'Purchase Receipt', c, p.d);
  checkPeriod(s, c, p.d);
  let val = 0;
  for (const l of lines) { const base = r2((l.rate / l.cf) * ex); const r = stockIn(s, c, p.d, l.wh || wh, l.item, l.qty * l.cf, base, 'Purchase Receipt', no); l.wh = l.wh || wh; l.valRate = base; l.batches = r.batches; l.serials = r.serials; val += r.val; }
  postGL(s, c, p.d, 'Purchase Receipt', no, [{ a: '1300', dr: val, cr: 0 }, { a: '2150', dr: 0, cr: val }]);
  const t = totals(lines, cur === companyCur(c) ? suppVat(c, p.supplier) : 0);
  const pr = addDoc(s, { no, type: 'Purchase Receipt', c, d: p.d, party: p.supplier, pt: 'Supplier', lines, ...t, cur, ex, status: 'To Bill', from: p.from, wh, remarks: p.remarks });
  if (po) po.status = 'To Bill';
  return pr;
}

export function createPurchaseInvoice(s: State, p: { c: CompanyId; d: string; supplier: string; lines: Partial<Line>[]; from?: string; updateStock?: boolean; wh?: string; remarks?: string; cur?: string; ex?: number; billNo?: string; dueDays?: number }) {
  const c = p.c; const sup = SUPPLIER[p.supplier]; const src = p.from ? s.idx.get(p.from) : undefined;
  if (src?.type === 'Purchase Receipt' && src.status !== 'To Bill') fail(`Purchase Receipt ${src.no} is already billed.`);
  if (src?.type === 'Purchase Order' && src.status !== 'To Receive and Bill' && src.status !== 'To Bill') fail(`Purchase Order ${src.no} is "${src.status}".`);
  const cur = p.cur ?? src?.cur ?? sup.currency; const ex = p.ex ?? src?.ex ?? rateOn(cur, companyCur(c), p.d);
  const lines = mkLines(p.lines); const t = totals(lines, cur === companyCur(c) ? suppVat(c, p.supplier) : 0);
  const no = nextNo(s, 'Purchase Invoice', c, p.d);
  checkPeriod(s, c, p.d);
  const netBase = r2(t.net * ex), taxBase = r2(t.tax * ex), grandBase = r2(netBase + taxBase);
  const updateStock = p.updateStock ?? !src;
  const wh = p.wh || src?.wh || mainWh(c);
  const rows: any[] = [{ a: '2100', dr: 0, cr: grandBase, party: p.supplier, pt: 'Supplier' }, { a: '1400', dr: taxBase, cr: 0 }];
  if (src?.type === 'Purchase Receipt') {
    const recVal = r2(src.lines!.reduce((a, l) => a + l.qty * l.cf * (l.valRate ?? 0), 0));
    rows.push({ a: '2150', dr: recVal, cr: 0 });
    if (Math.abs(netBase - recVal) > 0.005) rows.push({ a: '5100', dr: r2(netBase - recVal), cr: 0 });
  } else if (updateStock) {
    let val = 0;
    for (const l of lines) { const base = r2((l.rate / l.cf) * ex); const r = stockIn(s, c, p.d, l.wh || wh, l.item, l.qty * l.cf, base, 'Purchase Invoice', no); l.wh = l.wh || wh; l.valRate = base; l.batches = r.batches; l.serials = r.serials; val += r.val; }
    rows.push({ a: '1300', dr: val, cr: 0 });
    if (Math.abs(netBase - val) > 0.005) rows.push({ a: '5100', dr: r2(netBase - val), cr: 0 });
  } else {
    rows.push({ a: '6800', dr: netBase, cr: 0 });
  }
  const imp = importVat(c, p.supplier, netBase);
  if (imp) rows.push({ a: '1400', dr: imp.vat, cr: 0 }, { a: imp.mode === 'Reverse charge' ? '2200' : '2300', dr: 0, cr: imp.vat });
  postGL(s, c, p.d, 'Purchase Invoice', no, rows);
  const doc = addDoc(s, { impVat: imp, no, type: 'Purchase Invoice', c, d: p.d, party: p.supplier, pt: 'Supplier', lines, ...t, cur, ex, status: 'Unpaid', outstanding: t.grand, outstandingBase: grandBase, due: addDays(p.d, p.dueDays ?? sup.terms), from: p.from, wh, remarks: p.remarks ?? (p.billNo ? `Supplier invoice ${p.billNo}` : undefined), internal: !!sup.internal });
  doc.status = invoiceStatus(s, doc);
  if (src) {
    src.status = 'Completed';
    if (src.type === 'Purchase Receipt' && src.from) { const po = s.idx.get(src.from); if (po) { po.status = 'Completed'; if (!po.links.includes(no)) po.links.push(no); } }
  }
  return doc;
}

export function createLandedCost(s: State, p: { c: CompanyId; d: string; receipts: string[]; charges: { desc: string; amount: number }[]; remarks?: string }) {
  const c = p.c; const total = r2(p.charges.reduce((a, x) => a + (Number(x.amount) || 0), 0));
  if (total <= 0) fail('Enter at least one landed cost charge');
  const recs = p.receipts.map((n) => s.idx.get(n)!).filter(Boolean);
  if (!recs.length) fail('Select at least one purchase receipt');
  const lines = recs.flatMap((r) => r.lines!.map((l) => ({ l, r })));
  const base = lines.reduce((a, x) => a + x.l.qty * x.l.cf * (x.l.valRate ?? 0), 0);
  const no = nextNo(s, 'Landed Cost Voucher', c, p.d);
  checkPeriod(s, c, p.d);
  let toStock = 0, toCogs = 0;
  for (const { l, r } of lines) {
    const share = r2((total * l.qty * l.cf * (l.valRate ?? 0)) / base);
    l.landed = r2((l.landed ?? 0) + share);
    const b = bin(s, c, l.wh || r.wh!, l.item);
    const onHand = Math.min(b.qty, l.qty * l.cf); const ratio = onHand / (l.qty * l.cf);
    const stockPart = r2(share * ratio);
    if (stockPart > 0) { b.val = r2(b.val + stockPart); s.sle.push({ id: ++s.seq, d: p.d, c, item: l.item, wh: l.wh || r.wh!, qty: 0, rate: 0, val: stockPart, vt: 'Landed Cost Voucher', vn: no, balQty: b.qty, balVal: b.val }); }
    toStock += stockPart; toCogs += r2(share - stockPart);
  }
  postGL(s, c, p.d, 'Landed Cost Voucher', no, [{ a: '1300', dr: toStock, cr: 0 }, { a: '5100', dr: toCogs, cr: 0 }, { a: '2300', dr: 0, cr: total }]);
  return addDoc(s, { no, type: 'Landed Cost Voucher', c, d: p.d, net: total, tax: 0, grand: total, cur: companyCur(c), ex: 1, status: 'Submitted', receipts: p.receipts, charges: p.charges, remarks: p.remarks, lines: lines.map(({ l }) => ({ ...l, amount: l.landed ?? 0 })) });
}

// ---------------- payments ----------------
export function createPayment(s: State, p: { c: CompanyId; d: string; payType: 'Receive' | 'Pay'; party: string; amount: number; account?: string; refs?: { no: string; amount: number }[]; mode?: string; ref?: string; remarks?: string; payRate?: number; from?: string }) {
  const c = p.c; const account = p.account || '1120';
  const pt: 'Customer' | 'Supplier' = p.payType === 'Receive' ? 'Customer' : 'Supplier';
  const amount = r2(Number(p.amount));
  if (!(amount > 0)) fail('Payment amount must be greater than zero');
  const refs = (p.refs || []).filter((r) => r.amount > 0);
  for (const r of refs) { const inv = s.idx.get(r.no); if (!inv) fail(`Invoice ${r.no} not found`); if (r.amount > (inv!.outstanding ?? 0) + 0.01) fail(`Allocation on ${r.no} exceeds its outstanding amount`); }
  const alloc = r2(refs.reduce((a, r) => a + r.amount, 0));
  if (alloc > amount + 0.01) fail('Allocated amount is more than the payment amount');
  const no = nextNo(s, 'Payment Entry', c, p.d);
  let cur = companyCur(c), ex = 1;
  if (p.payType === 'Receive') {
    postGL(s, c, p.d, 'Payment Entry', no, [{ a: account, dr: amount, cr: 0 }, { a: '1200', dr: 0, cr: amount, party: p.party, pt }]);
  } else {
    const sup = SUPPLIER[p.party]; cur = sup?.currency && sup.currency !== companyCur(c) ? sup.currency : companyCur(c);
    if (cur !== companyCur(c)) {
      ex = p.payRate ?? rateOn(cur, companyCur(c), p.d);
      let booked = 0;
      for (const r of refs) { const inv = s.idx.get(r.no)!; booked += r2(((inv.outstandingBase ?? 0) * r.amount) / (inv.outstanding || 1)); }
      const unalloc = amount - alloc; booked += unalloc * ex;
      const paid = r2(amount * ex); const diff = r2(paid - booked);
      postGL(s, c, p.d, 'Payment Entry', no, [{ a: '2100', dr: booked, cr: 0, party: p.party, pt }, { a: account, dr: 0, cr: paid }, ...(diff ? [{ a: '6900', dr: diff > 0 ? diff : 0, cr: diff < 0 ? -diff : 0 }] : [])]);
    } else {
      postGL(s, c, p.d, 'Payment Entry', no, [{ a: '2100', dr: amount, cr: 0, party: p.party, pt }, { a: account, dr: 0, cr: amount }]);
    }
  }
  for (const r of refs) {
    const inv = s.idx.get(r.no)!;
    if (inv.outstandingBase != null && inv.outstanding) inv.outstandingBase = r2(inv.outstandingBase - (inv.outstandingBase * r.amount) / inv.outstanding);
    inv.outstanding = r2((inv.outstanding ?? 0) - r.amount);
    inv.status = invoiceStatus(s, inv);
    if (!inv.links.includes(no)) inv.links.push(no);
  }
  return addDoc(s, { no, type: 'Payment Entry', c, d: p.d, party: p.party, pt, net: amount, tax: 0, grand: amount, cur, ex, status: 'Submitted', refs, account, mode: p.mode ?? 'Bank Transfer', ref: p.ref, payType: p.payType, remarks: p.remarks, from: p.from });
}

// ---------------- journals ----------------
export function createJournal(s: State, p: { c: CompanyId; d: string; title: string; lines: { a: string; dr: number; cr: number; party?: string; pt?: 'Customer' | 'Supplier'; cc?: string }[]; remarks?: string; draft?: boolean; requireApproval?: boolean }) {
  const lines = p.lines.map((l) => ({ ...l, dr: r2(Number(l.dr) || 0), cr: r2(Number(l.cr) || 0) })).filter((l) => l.dr || l.cr);
  const dr = r2(lines.reduce((a, l) => a + l.dr, 0)), cr = r2(lines.reduce((a, l) => a + l.cr, 0));
  if (lines.length < 2) fail('A journal entry needs at least two lines');
  if (Math.abs(dr - cr) > 0.005) fail(`Debits (${dr}) and credits (${cr}) must be equal`);
  const no = nextNo(s, 'Journal Entry', p.c, p.d);
  const pending = p.requireApproval;
  if (!pending && !p.draft) postGL(s, p.c, p.d, 'Journal Entry', no, lines);
  const je = addDoc(s, { no, type: 'Journal Entry', c: p.c, d: p.d, net: dr, tax: 0, grand: dr, cur: companyCur(p.c), ex: 1, status: pending ? 'Pending Approval' : p.draft ? 'Draft' : 'Submitted', je: lines, title: p.title, remarks: p.remarks, posted: !pending && !p.draft });
  if (pending) requestApproval(s, 'Journal Entry', je, 'Manual journal entries require Finance Manager approval.');
  return je;
}
function postJournalDoc(s: State, je: Doc) { postGL(s, je.c, je.d, 'Journal Entry', je.no, je.je!); je.posted = true; je.status = 'Submitted'; }

export function closePeriodYear(s: State, c: CompanyId, year: string) {
  const d = `${year}-12-31`; let inc = 0; const rows: any[] = [];
  const bal: Record<string, number> = {};
  for (const g of s.gl) if (g.c === c && g.d.startsWith(year) && g.vt !== 'Period Closing Voucher' && /^[4-7]/.test(g.a)) bal[g.a] = (bal[g.a] || 0) + g.dr - g.cr;
  for (const [a, v] of Object.entries(bal)) { const x = r2(v); if (!x) continue; rows.push({ a, dr: x < 0 ? -x : 0, cr: x > 0 ? x : 0 }); inc += -x; }
  inc = r2(inc);
  rows.push({ a: '3200', dr: inc < 0 ? -inc : 0, cr: inc > 0 ? inc : 0 });
  postGL(s, c, d, 'Period Closing Voucher', `PCV-${c}-${year}`, rows);
}

// ---------------- stock entries ----------------
export function createStockEntry(s: State, p: { c: CompanyId; d: string; purpose: 'Material Transfer' | 'Material Issue' | 'Material Receipt'; lines: Partial<Line>[]; wh?: string; toWh?: string; reason?: string; remarks?: string }) {
  const c = p.c; const no = nextNo(s, 'Stock Entry', c, p.d); checkPeriod(s, c, p.d);
  const lines = mkLines(p.lines.map((l) => ({ ...l, rate: l.rate ?? 0 })));
  let val = 0;
  try {
    for (const l of lines) {
      const from = l.wh || p.wh, to = l.toWh || p.toWh;
      if (p.purpose === 'Material Transfer') {
        if (!from || !to || from === to) fail('Choose two different warehouses for a transfer');
        const out = stockOut(s, c, p.d, from!, l.item, l.qty * l.cf, 'Stock Entry', no);
        stockIn(s, c, p.d, to!, l.item, l.qty * l.cf, out.rate, 'Stock Entry', no, { batches: out.batches?.map((b) => ({ ...b, ...batchMeta.get(b.b) })), serials: out.serials });
        l.wh = from; l.toWh = to; l.valRate = r2(out.rate); l.rate = r2(out.rate * l.cf); l.amount = r2(out.val); l.batches = out.batches; l.serials = out.serials;
      } else if (p.purpose === 'Material Issue') {
        const out = stockOut(s, c, p.d, from!, l.item, l.qty * l.cf, 'Stock Entry', no, { allowExpired: true, batch: l.batches?.[0]?.b });
        l.wh = from; l.valRate = r2(out.rate); l.rate = r2(out.rate * l.cf); l.amount = r2(out.val); l.batches = out.batches; l.serials = out.serials; val += out.val;
      } else {
        const rate = l.rate ? l.rate / l.cf : valRate(bin(s, c, to!, l.item)) || ITEM[l.item].cost / FX_TO_AED[companyCur(c)];
        const r = stockIn(s, c, p.d, to!, l.item, l.qty * l.cf, rate, 'Stock Entry', no); l.toWh = to; l.valRate = r2(rate); l.amount = r.val; val += r.val;
      }
    }
  } catch (e) { rollbackStock(s, no, c); throw e; }
  if (p.purpose === 'Material Issue') postGL(s, c, p.d, 'Stock Entry', no, [{ a: '5300', dr: val, cr: 0 }, { a: '1300', dr: 0, cr: val }]);
  if (p.purpose === 'Material Receipt') postGL(s, c, p.d, 'Stock Entry', no, [{ a: '1300', dr: val, cr: 0 }, { a: '5200', dr: 0, cr: val }]);
  const net = r2(lines.reduce((a, l) => a + l.amount, 0));
  return addDoc(s, { no, type: 'Stock Entry', c, d: p.d, lines, net, tax: 0, grand: net, cur: companyCur(c), ex: 1, status: 'Submitted', purpose: p.purpose, wh: p.wh, reason: p.reason, remarks: p.remarks });
}

export function createStockReconciliation(s: State, p: { c: CompanyId; d: string; wh: string; counts: { item: string; counted: number }[]; remarks?: string; requireApproval?: boolean }) {
  const lines: Line[] = p.counts.map((x) => {
    const b = bin(s, p.c, p.wh, x.item); const it = ITEM[x.item]; const counted = Number(x.counted); const diff = r2(counted - b.qty);
    const rate = valRate(b) || it.cost / FX_TO_AED[companyCur(p.c)];
    return { item: x.item, qty: Math.abs(diff), uom: it.uom, cf: 1, rate: r2(rate), amount: r2(diff * rate), wh: p.wh, counted, diff, valRate: r2(rate) };
  }).filter((l) => l.diff !== 0);
  if (!lines.length) fail('Counted quantities match the system. Nothing to reconcile.');
  const net = r2(lines.reduce((a, l) => a + l.amount, 0));
  const doc = addDoc(s, { type: 'Stock Reconciliation', c: p.c, d: p.d, lines, net, tax: 0, grand: net, cur: companyCur(p.c), ex: 1, status: p.requireApproval ? 'Pending Approval' : 'Draft', wh: p.wh, remarks: p.remarks });
  if (p.requireApproval) requestApproval(s, 'Stock Adjustment', doc, `Physical count differs from system stock in ${p.wh}.`);
  else postStockReco(s, doc);
  return doc;
}
function postStockReco(s: State, doc: Doc) {
  const c = doc.c; let val = 0;
  for (const l of doc.lines!) {
    const b = bin(s, c, l.wh!, l.item); const diff = r2(l.counted! - b.qty);
    if (diff > 0) val += stockIn(s, c, doc.d, l.wh!, l.item, diff, l.valRate!, 'Stock Reconciliation', doc.no).val;
    else if (diff < 0) val -= stockOut(s, c, doc.d, l.wh!, l.item, -diff, 'Stock Reconciliation', doc.no, { allowExpired: true }).val;
  }
  val = r2(val);
  postGL(s, c, doc.d, 'Stock Reconciliation', doc.no, val >= 0 ? [{ a: '1300', dr: val, cr: 0 }, { a: '5200', dr: 0, cr: val }] : [{ a: '5200', dr: -val, cr: 0 }, { a: '1300', dr: 0, cr: -val }]);
  doc.status = 'Submitted'; doc.net = doc.grand = val; doc.posted = true;
}

// ---------------- payment requests ----------------
export function createPaymentRequest(s: State, p: { c: CompanyId; d: string; supplier: string; refs: { no: string; amount: number }[]; account?: string; remarks?: string }) {
  const amount = r2(p.refs.reduce((a, r) => a + r.amount, 0));
  if (!(amount > 0)) fail('Select at least one invoice to pay');
  const sup = SUPPLIER[p.supplier]; const cur = sup.currency !== companyCur(p.c) ? sup.currency : companyCur(p.c);
  const ex = rateOn(cur, companyCur(p.c), p.d);
  const aed = amount * ex * FX_TO_AED[companyCur(p.c)];
  const needs = aed > s.thresholds.paymentApprovalAED || !s.seeding;
  const doc = addDoc(s, { type: 'Payment Request', c: p.c, d: p.d, party: p.supplier, pt: 'Supplier', net: amount, tax: 0, grand: amount, cur, ex, status: needs ? 'Pending Approval' : 'Approved', refs: p.refs, account: p.account ?? '1120', remarks: p.remarks });
  if (needs) requestApproval(s, 'Payment Request', doc, aed > s.thresholds.paymentApprovalAED ? `Above the AED ${s.thresholds.paymentApprovalAED.toLocaleString()} payment approval limit.` : 'Supplier payments are released after Finance approval.');
  return doc;
}

// ---------------- approvals ----------------
/** Approval kinds handled outside documents (HR requests) register a decision handler here. */
export const approvalHooks: Partial<Record<ApprovalKind, (s: State, a: Approval, action: 'Approve' | 'Reject' | 'Return', at: string) => void>> = {};
function requestApproval(s: State, kind: ApprovalKind, doc: Doc, reason: string) {
  const id = `APR-${String(s.approvals.length + 1).padStart(4, '0')}`;
  const party = doc.party ? (CUSTOMER[doc.party]?.name ?? SUPPLIER[doc.party]?.name) : doc.title ?? doc.wh;
  s.approvals.unshift({ id, kind, docNo: doc.no, c: doc.c, requester: s.user, amount: Math.abs(doc.grand), cur: doc.cur, submitted: doc.d, status: 'Pending', summary: `${kind} ${doc.no}${party ? ' · ' + party : ''}`, reason, history: [{ at: doc.d, user: s.user, action: 'Submitted for approval', comment: reason }] });
  doc.approval = id;
  if (!s.seeding) note(s, 'warning', `Approval needed: ${kind}`, `${doc.no} · ${reason}`, `/approvals?id=${id}`);
}

export function decideApproval(s: State, p: { id: string; action: 'Approve' | 'Reject' | 'Return'; comment?: string; d?: string }) {
  const a = s.approvals.find((x) => x.id === p.id); if (!a) fail('Approval not found');
  if (a!.status !== 'Pending') fail(`This request is already ${a!.status.toLowerCase()}.`);
  if (p.action !== 'Approve' && !p.comment?.trim()) fail('Add a comment when rejecting or returning a request.');
  const me = s.users.find((u) => u.name === s.user);
  if (me && me.role !== 'Super Admin' && a!.requester === s.user) fail('You cannot decide a request you submitted.');
  const at = p.d ?? s.today; const hook = approvalHooks[a!.kind];
  if (hook) {
    hook(s, a!, p.action, at);
    a!.status = p.action === 'Approve' ? 'Approved' : p.action === 'Reject' ? 'Rejected' : 'Returned for Revision';
    a!.history.push({ at, user: s.user, action: p.action === 'Return' ? 'Returned for revision' : p.action + 'd', comment: p.comment });
    if (!s.seeding) note(s, p.action === 'Approve' ? 'success' : 'danger', `${a!.kind} ${p.action === 'Return' ? 'returned' : p.action === 'Reject' ? 'rejected' : 'approved'}`, `${a!.docNo} by ${s.user}`, `/approvals?id=${a!.id}`);
    return a!;
  }
  const doc = s.idx.get(a!.docNo)!;
  if (p.action === 'Approve') {
    if (a!.kind === 'Sales Order') doc.status = 'To Deliver and Bill';
    if (a!.kind === 'Purchase Order') doc.status = 'To Receive and Bill';
    if (a!.kind === 'Journal Entry') postJournalDoc(s, doc);
    if (a!.kind === 'Stock Adjustment') postStockReco(s, doc);
    if (a!.kind === 'Payment Request') {
      const pe = createPayment(s, { c: doc.c, d: at, payType: 'Pay', party: doc.party!, amount: doc.grand, refs: doc.refs, account: doc.account, from: doc.no, remarks: `Released against ${doc.no}` });
      doc.status = 'Paid'; doc.links.push(pe.no);
    }
    a!.status = 'Approved';
  } else if (p.action === 'Reject') { a!.status = 'Rejected'; doc.status = 'Rejected'; }
  else { a!.status = 'Returned for Revision'; doc.status = 'Draft'; }
  a!.history.push({ at, user: s.user, action: p.action === 'Return' ? 'Returned for revision' : p.action + 'd', comment: p.comment });
  doc.approval = a!.id;
  if (!s.seeding) note(s, p.action === 'Approve' ? 'success' : 'danger', `${a!.kind} ${p.action === 'Return' ? 'returned' : p.action === 'Reject' ? 'rejected' : 'approved'}`, `${doc.no} by ${s.user}`, `/doc/${doc.no}`);
  return a!;
}
export function resubmit(s: State, p: { docNo: string; comment?: string }) {
  const doc = s.idx.get(p.docNo)!; const a = s.approvals.find((x) => x.id === doc.approval);
  if (!a || a.status !== 'Returned for Revision') fail('Only documents returned for revision can be resubmitted');
  a!.status = 'Pending'; a!.history.push({ at: s.today, user: s.user, action: 'Resubmitted', comment: p.comment });
  doc.status = 'Pending Approval';
}

// ---------------- cheques ----------------
export function addCheque(s: State, ch: Omit<Cheque, 'id'>) { const c = { ...ch, id: `CHQ-${String(s.cheques.length + 1).padStart(4, '0')}` }; s.cheques.push(c); return c; }
export function chequeAction(s: State, p: { id: string; action: 'Deposit' | 'Clear' | 'Bounce'; d?: string }) {
  const ch = s.cheques.find((x) => x.id === p.id)!; const d = p.d ?? s.today;
  if (p.action === 'Deposit') { if (ch.status !== 'In Hand') fail('Only cheques in hand can be deposited'); ch.status = 'Deposited'; return ch; }
  if (p.action === 'Clear') {
    if (ch.type === 'Received' && ch.status !== 'Deposited') fail('Deposit the cheque before clearing it');
    if (ch.type === 'Received') {
      const inv = ch.invoice ? s.idx.get(ch.invoice) : undefined;
      const refs = inv && (inv.outstanding ?? 0) > 0 ? [{ no: inv.no, amount: Math.min(ch.amount, inv.outstanding!) }] : [];
      const pe = createPayment(s, { c: ch.c, d, payType: 'Receive', party: ch.party, amount: ch.amount, refs, account: '1130', mode: 'Cheque', ref: ch.no, remarks: `PDC ${ch.no} cleared` });
      ch.pe = pe.no;
    } else {
      const inv = ch.invoice ? s.idx.get(ch.invoice) : undefined;
      const refs = inv && (inv.outstanding ?? 0) > 0 ? [{ no: inv.no, amount: Math.min(ch.amount, inv.outstanding!) }] : [];
      const pe = createPayment(s, { c: ch.c, d, payType: 'Pay', party: ch.party, amount: ch.amount, refs, mode: 'Cheque', ref: ch.no, remarks: `Issued cheque ${ch.no} cleared` });
      ch.pe = pe.no;
    }
    ch.status = 'Cleared'; return ch;
  }
  if (ch.status !== 'Deposited') fail('Only deposited cheques can bounce');
  ch.status = 'Bounced';
  if (!s.seeding) note(s, 'danger', 'Cheque bounced', `${ch.no} from ${CUSTOMER[ch.party]?.name ?? ch.party}. Invoice remains outstanding.`, '/finance/cheques');
  return ch;
}

// ---------------- e-invoicing (simulation) ----------------
export function submitEinvoice(s: State, p: { no: string; d?: string; id: string }) {
  const doc = s.idx.get(p.no)!;
  if (!doc.einv) fail('This document is not subject to e-invoicing');
  if (doc.einv!.status !== 'Pending') fail('Already submitted');
  const b2c = CUSTOMER[doc.party!]?.group === 'Walk-in';
  const steps = doc.c === 'AE'
    ? ['Validated against UAE PINT AE data model', 'Sent to Accredited Service Provider (simulated)', 'Delivered to buyer’s service provider (simulated)', 'Tax data reported to FTA (simulated)']
    : ['UBL 2.1 XML built with invoice hash and counter', 'Signed with EGS unit stamp (simulated)', b2c ? 'Reported to ZATCA (simulated)' : 'Cleared by ZATCA (simulated)', 'QR code embedded in PDF/A-3'];
  doc.einv = { ...doc.einv!, status: doc.c === 'AE' ? 'Accepted' : b2c ? 'Reported' : 'Cleared', id: p.id, steps, at: p.d ?? s.today };
  if (doc.c === 'AE') s.einvUsed++;
  return doc;
}

// ---------------- misc ----------------
export function note(s: State, kind: Note['kind'], title: string, body: string, link?: string) {
  s.notes.unshift({ id: ++s.seq, at: s.today, title, body, kind, link });
}
export function revalue(s: State, p: { c: CompanyId; d: string }) {
  const rows: any[] = []; let total = 0; const touched: Doc[] = [];
  for (const inv of s.docs) {
    if (inv.c !== p.c || inv.type !== 'Purchase Invoice' || inv.cur === companyCur(p.c) || !(inv.outstanding! > 0.01)) continue;
    const nb = r2(inv.outstanding! * rateOn(inv.cur, companyCur(p.c), p.d)); const diff = r2(nb - inv.outstandingBase!);
    if (!diff) continue;
    rows.push({ a: '2100', dr: diff < 0 ? -diff : 0, cr: diff > 0 ? diff : 0, party: inv.party, pt: 'Supplier' }); total += diff; touched.push(inv); inv.outstandingBase = nb;
  }
  if (!rows.length) fail('No foreign currency balances need revaluation at this date.');
  total = r2(total);
  rows.push({ a: '6900', dr: total > 0 ? total : 0, cr: total < 0 ? -total : 0 });
  const no = nextNo(s, 'Journal Entry', p.c, p.d);
  postGL(s, p.c, p.d, 'Journal Entry', no, rows);
  return addDoc(s, { no, type: 'Journal Entry', c: p.c, d: p.d, net: Math.abs(total), tax: 0, grand: Math.abs(total), cur: companyCur(p.c), ex: 1, status: 'Submitted', title: 'Exchange Rate Revaluation', je: rows, posted: true, remarks: `Revalued ${touched.length} foreign currency invoice(s) at ${p.d} rates` });
}
export function setPeriod(s: State, p: { c: CompanyId; month: string; closed: boolean }) {
  const k = `${p.c}|${p.month}`; if (p.closed) s.closedPeriods[k] = { by: s.user, on: s.today }; else delete s.closedPeriods[k];
}
export function updateQuotationStatus(s: State, p: { no: string; status: string }) { const d = s.idx.get(p.no)!; d.status = p.status; }
export function updateDoc(s: State, p: { no: string; lines?: Partial<Line>[]; remarks?: string; party?: string }) {
  const d = s.idx.get(p.no)!;
  if (!['Draft', 'Open'].includes(d.status) && d.type !== 'Quotation') fail('Only draft or open documents can be edited');
  if (p.lines) { d.lines = mkLines(p.lines); const vat = d.pt === 'Customer' ? custVat(d.c, p.party ?? d.party!) : d.cur === companyCur(d.c) ? suppVat(d.c, d.party!) : 0; Object.assign(d, totals(d.lines, vat)); }
  if (p.remarks != null) d.remarks = p.remarks;
  if (p.party) d.party = p.party;
}
export function cancelDoc(s: State, p: { no: string }) {
  const d = s.idx.get(p.no)!;
  if (!['Quotation', 'Sales Order', 'Purchase Order', 'Material Request', 'Request for Quotation', 'Sales Return Order', 'Purchase Return Order'].includes(d.type)) fail('Posted accounting documents are reversed with a return or journal, not cancelled');
  if (d.links.length && d.type !== 'Quotation') fail('This document already has linked documents');
  d.status = d.type === 'Quotation' ? 'Lost' : 'Cancelled';
}

// ---------------- opening balances ----------------
export function postOpening(s: State, c: CompanyId, d: string, stock: { wh: string; item: string; qty: number; rate: number; exp?: string }[], rows: { a: string; dr: number; cr: number }[]) {
  const vn = `OPEN-${c}-${d.slice(0, 4)}`; let val = 0;
  for (const x of stock) val += stockIn(s, c, d, x.wh, x.item, x.qty, x.rate, 'Opening', vn, { exp: x.exp }).val;
  val = r2(val);
  const dr = rows.reduce((a, r) => a + r.dr, 0) + val, cr = rows.reduce((a, r) => a + r.cr, 0);
  postGL(s, c, d, 'Opening', vn, [...rows, { a: '1300', dr: val, cr: 0 }, { a: '3200', dr: 0, cr: r2(dr - cr) }]);
}

/** Allocate an unallocated (advance) payment against an open invoice of the same party. No GL impact. */
export function reconcilePayment(s: State, p: { pe: string; inv: string; amount: number }) {
  const pe = s.idx.get(p.pe), inv = s.idx.get(p.inv);
  if (!pe || !inv || pe.party !== inv.party || pe.c !== inv.c) fail('Payment and invoice must belong to the same party and company');
  if (pe!.cur !== companyCur(pe!.c)) fail('Foreign currency payments are reconciled by the finance team');
  const unalloc = r2(pe!.grand - (pe!.refs || []).reduce((a, r) => a + r.amount, 0));
  const amt = r2(Number(p.amount));
  if (!(amt > 0) || amt > unalloc + 0.005 || amt > (inv!.outstanding ?? 0) + 0.005) fail('Amount must be within both the unallocated payment and the invoice outstanding');
  pe!.refs = [...(pe!.refs || []), { no: inv!.no, amount: amt }];
  if (inv!.outstandingBase != null && inv!.outstanding) inv!.outstandingBase = r2(inv!.outstandingBase - (inv!.outstandingBase * amt) / inv!.outstanding);
  inv!.outstanding = r2((inv!.outstanding ?? 0) - amt); inv!.status = invoiceStatus(s, inv!);
  if (!inv!.links.includes(pe!.no)) inv!.links.push(pe!.no);
}
