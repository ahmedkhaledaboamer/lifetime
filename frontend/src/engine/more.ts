// Additional business documents: advance invoices, return orders, supplier returns, rebates, expense and
// prepaid vouchers, cash transfers, stock revaluation, conversion and consumable issue, service notes,
// plus the settings behind sales targets, pricing rules, custom fields, user defaults and data filters.
// Everything posts through the same postGL / stock functions as the core documents.
import * as E from './core';
import { State, Doc, Line, fail, addDoc, nextNo, postGL, checkPeriod, stockIn, stockOut, mkLines, totals, rollbackStock, bin, valRate, companyCur, saleVat, custVat, invoiceStatus } from './core';
import { ACCOUNT, COMPANIES, CompanyId, CUSTOMER, CUSTOMERS, ITEM, SALES_PERSONS, WAREHOUSES, ccOfWh, UNIT_KG } from '../data/masters';
import { addDays, addMonths, monthEnd, r2 } from '../lib/format';

const CASH = ['1110', '1120', '1130'];
const glBal = (s: State, c: CompanyId, a: string) => r2(s.gl.reduce((x, g) => (g.c === c && g.a === a ? x + g.dr - g.cr : x), 0));
const copy = (ls: Line[]) => ls.map((l) => ({ item: l.item, uom: l.uom, cf: l.cf, qty: l.qty, rate: l.rate, wh: l.wh }));

// ---------------- advance invoices ----------------
/** Bills a share of a sales order before delivery. Posts the receivable against Customer Advances (2600) with VAT;
 *  the final invoice of the order deducts it automatically. */
export function createAdvanceInvoice(s: State, p: { so: string; d: string; pct: number; remarks?: string }) {
  const so = s.idx.get(p.so); if (!so || so.type !== 'Sales Order') fail('Choose a sales order');
  if (!['To Deliver and Bill', 'To Bill'].includes(so!.status)) fail(`Sales Order ${so!.no} is "${so!.status}". Advances are billed on open orders only.`);
  const pct = Number(p.pct); if (!(pct > 0 && pct <= 100)) fail('The advance must be between 1% and 100% of the order');
  const prior = s.docs.filter((x) => x.type === 'Advance Invoice' && x.from === so!.no).reduce((a, x) => a + (x.pct ?? 0), 0);
  if (prior + pct > 100.001) fail(`Advances on ${so!.no} would exceed 100% (already ${prior}%).`);
  const c = so!.c; const net = r2((so!.net * pct) / 100); const tax = r2((net * saleVat(c, so!.party!, so!.stype)) / 100); const grand = r2(net + tax);
  const no = nextNo(s, 'Advance Invoice', c, p.d); checkPeriod(s, c, p.d);
  postGL(s, c, p.d, 'Advance Invoice', no, [{ a: '1200', dr: grand, cr: 0, party: so!.party, pt: 'Customer' }, { a: '2600', dr: 0, cr: net }, { a: '2200', dr: 0, cr: tax }]);
  const doc = addDoc(s, { no, type: 'Advance Invoice', c, d: p.d, party: so!.party, pt: 'Customer', net, tax, grand, cur: companyCur(c), ex: 1, status: 'Unpaid', outstanding: grand, due: addDays(p.d, 7), from: so!.no, pct, title: `Advance ${pct}% of ${so!.no}`, sp: so!.sp, stype: so!.stype, cc: so!.cc, remarks: p.remarks });
  doc.status = invoiceStatus(s, doc);
  return doc;
}

// ---------------- return orders ----------------
const returnedQty = (s: State, inv: string, item: string, types: Doc['type'][]) =>
  s.docs.filter((x) => types.includes(x.type) && (x.returnAgainst === inv || x.invoice === inv) && x.status !== 'Cancelled' && !(x.type.endsWith('Return Order') && x.status === 'Completed'))
    .reduce((a, x) => a + (x.lines?.filter((l) => l.item === item).reduce((q, l) => q + l.qty, 0) ?? 0), 0);
function returnLines(s: State, inv: Doc, lines: { item: string; qty: number }[], kinds: Doc['type'][]) {
  const ls = lines.filter((l) => Number(l.qty) > 0);
  if (!ls.length) fail('Enter a quantity to return for at least one item');
  return ls.map((l) => {
    const o = inv.lines!.find((x) => x.item === l.item); if (!o) fail(`${l.item} is not on ${inv.no}`);
    const left = o!.qty - returnedQty(s, inv.no, l.item, kinds);
    if (Number(l.qty) > left + 1e-9) fail(`Only ${left} ${o!.uom} of ${ITEM[l.item]?.name} can still be returned against ${inv.no}`);
    return { item: l.item, uom: o!.uom, cf: o!.cf, qty: Number(l.qty), rate: o!.rate, wh: o!.wh };
  });
}
/** A customer's request to return goods, raised before the goods come back. Receiving it posts the credit note. */
export function createSalesReturnOrder(s: State, p: { d: string; invoice: string; lines: { item: string; qty: number }[]; reason: string; remarks?: string }) {
  const inv = s.idx.get(p.invoice); if (!inv || inv.type !== 'Sales Invoice' || inv.isReturn) fail('Choose the original sales invoice');
  if (!p.reason?.trim()) fail('Enter the reason for the return');
  const lines = mkLines(returnLines(s, inv!, p.lines, ['Sales Invoice', 'Sales Return Order']));
  const t = totals(lines, saleVat(inv!.c, inv!.party!, inv!.stype));
  return addDoc(s, { type: 'Sales Return Order', c: inv!.c, d: p.d, party: inv!.party, pt: 'Customer', lines, ...t, cur: inv!.cur, ex: 1, status: 'To Receive', invoice: inv!.no, from: inv!.no, reason: p.reason, remarks: p.remarks, stype: inv!.stype, sp: inv!.sp });
}
export function receiveSalesReturn(s: State, p: { no: string; d: string; restock?: boolean }) {
  const ro = s.idx.get(p.no); if (!ro || ro.type !== 'Sales Return Order') fail('Return order not found');
  if (ro!.status !== 'To Receive') fail(`${ro!.no} is "${ro!.status}"`);
  ro!.status = 'Completed'; // stop it counting as pending while the credit note checks quantities
  try {
    const cn = E.createSalesInvoice(s, { c: ro!.c, d: p.d, customer: ro!.party!, isReturn: true, returnAgainst: ro!.invoice, updateStock: p.restock ?? true, lines: copy(ro!.lines!), remarks: `Return order ${ro!.no}: ${ro!.reason}` });
    ro!.links.push(cn.no); return cn;
  } catch (e) { ro!.status = 'To Receive'; throw e; }
}
/** Goods sent back to a supplier: stock leaves at its current cost, the payable and input VAT are reduced. */
export function createPurchaseReturn(s: State, p: { d: string; invoice: string; lines: { item: string; qty: number }[]; remarks?: string; from?: string }) {
  const inv = s.idx.get(p.invoice); if (!inv || inv.type !== 'Purchase Invoice') fail('Choose the original purchase invoice');
  const c = inv!.c; const ex = inv!.ex; const cur = inv!.cur;
  const lines = mkLines(returnLines(s, inv!, p.lines, p.from ? ['Purchase Return'] : ['Purchase Return', 'Purchase Return Order']));
  const vatPct = inv!.net ? Math.round((inv!.tax / inv!.net) * 100) : 0; const t = totals(lines, vatPct);
  const no = nextNo(s, 'Purchase Return', c, p.d); checkPeriod(s, c, p.d);
  let val = 0;
  try { for (const l of lines) { const out = stockOut(s, c, p.d, l.wh || inv!.wh!, l.item, l.qty * l.cf, 'Purchase Return', no, { allowExpired: true }); l.wh = l.wh || inv!.wh; l.valRate = r2(out.rate); l.batches = out.batches; l.serials = out.serials; val += out.val; } }
  catch (e) { rollbackStock(s, no, c); throw e; }
  val = r2(val); const netBase = r2(t.net * ex), taxBase = r2(t.tax * ex), grandBase = r2(netBase + taxBase);
  const rows: any[] = [{ a: '2100', dr: grandBase, cr: 0, party: inv!.party, pt: 'Supplier' }, { a: '1400', dr: 0, cr: taxBase }, { a: '1300', dr: 0, cr: val }];
  const diff = r2(netBase - val); if (diff) rows.push({ a: '5100', dr: diff < 0 ? -diff : 0, cr: diff > 0 ? diff : 0 });
  let impVat: Doc['impVat'];
  if (inv!.impVat) { const share = inv!.impVat.base ? netBase / inv!.impVat.base : 0; impVat = { mode: inv!.impVat.mode, base: netBase, vat: r2(inv!.impVat.vat * share) }; rows.push({ a: '1400', dr: 0, cr: impVat.vat }, { a: impVat.mode === 'Reverse charge' ? '2200' : '2300', dr: impVat.vat, cr: 0 }); }
  postGL(s, c, p.d, 'Purchase Return', no, rows);
  inv!.outstanding = r2((inv!.outstanding ?? 0) - t.grand); inv!.outstandingBase = r2((inv!.outstandingBase ?? 0) - grandBase); inv!.status = invoiceStatus(s, inv!);
  const doc = addDoc(s, { no, type: 'Purchase Return', c, d: p.d, party: inv!.party, pt: 'Supplier', lines, ...t, cur, ex, status: 'Submitted', invoice: inv!.no, from: p.from ?? inv!.no, wh: inv!.wh, remarks: p.remarks, impVat, internal: inv!.internal });
  if (p.from && !inv!.links.includes(no)) inv!.links.push(no);
  return doc;
}
export function createPurchaseReturnOrder(s: State, p: { d: string; invoice: string; lines: { item: string; qty: number }[]; reason: string; remarks?: string }) {
  const inv = s.idx.get(p.invoice); if (!inv || inv.type !== 'Purchase Invoice') fail('Choose the original purchase invoice');
  if (!p.reason?.trim()) fail('Enter the reason for the return');
  const lines = mkLines(returnLines(s, inv!, p.lines, ['Purchase Return', 'Purchase Return Order']));
  const vatPct = inv!.net ? Math.round((inv!.tax / inv!.net) * 100) : 0;
  return addDoc(s, { type: 'Purchase Return Order', c: inv!.c, d: p.d, party: inv!.party, pt: 'Supplier', lines, ...totals(lines, vatPct), cur: inv!.cur, ex: inv!.ex, status: 'To Dispatch', invoice: inv!.no, from: inv!.no, reason: p.reason, remarks: p.remarks, wh: inv!.wh });
}
export function dispatchPurchaseReturn(s: State, p: { no: string; d: string }) {
  const ro = s.idx.get(p.no); if (!ro || ro.type !== 'Purchase Return Order') fail('Return order not found');
  if (ro!.status !== 'To Dispatch') fail(`${ro!.no} is "${ro!.status}"`);
  const r = createPurchaseReturn(s, { d: p.d, invoice: ro!.invoice!, lines: ro!.lines!.map((l) => ({ item: l.item, qty: l.qty })), remarks: `Return order ${ro!.no}: ${ro!.reason}`, from: ro!.no });
  ro!.status = 'Completed'; return r;
}

// ---------------- rebates ----------------
export interface RebateRow { customer: string; name: string; sales: number; earned: number; credited: number; due: number; qualifies: boolean; progress: number }
export function rebateStatus(s: State, sch: E.RebateScheme): RebateRow[] {
  const end = sch.to < s.today ? sch.to : s.today;
  const custs = CUSTOMERS.filter((x) => x.company === sch.c && !x.internal && (sch.customer ? x.id === sch.customer : !sch.group || x.group === sch.group));
  const ids = new Set(custs.map((x) => x.id)); const sales: Record<string, number> = {}; const cred: Record<string, number> = {};
  for (const d of s.docs) {
    if (d.c !== sch.c || !d.party || !ids.has(d.party)) continue;
    if (d.type === 'Sales Invoice' && !d.debitAgainst && d.d >= sch.from && d.d <= end) sales[d.party] = (sales[d.party] ?? 0) + (d.isReturn ? -d.net : d.net);
    if (d.type === 'Rebate Note' && d.scheme === sch.id) cred[d.party] = (cred[d.party] ?? 0) + d.net;
  }
  return custs.map((x) => {
    const v = r2(sales[x.id] ?? 0); const q = v >= sch.threshold; const earned = q ? r2((v * sch.pct) / 100) : 0; const credited = r2(cred[x.id] ?? 0);
    return { customer: x.id, name: x.name, sales: v, earned, credited, due: r2(Math.max(0, earned - credited)), qualifies: q, progress: sch.threshold ? Math.min(100, (v / sch.threshold) * 100) : 100 };
  }).filter((r) => r.sales > 0 || r.credited > 0).sort((a, b) => b.sales - a.sales);
}
/** Credits the rebate a customer has earned: reduces revenue (4250) and output VAT, and settles their oldest open invoices. */
export function postRebate(s: State, p: { scheme: string; customer: string; d: string }) {
  const sch = s.rebateSchemes.find((x) => x.id === p.scheme); if (!sch) fail('Rebate scheme not found');
  const row = rebateStatus(s, sch!).find((r) => r.customer === p.customer);
  if (!row || row.due <= 0.005) fail('Nothing is due to this customer under the scheme');
  const c = sch!.c; const net = row!.due; const tax = r2((net * custVat(c, p.customer)) / 100); const grand = r2(net + tax);
  const no = nextNo(s, 'Rebate Note', c, p.d); checkPeriod(s, c, p.d);
  postGL(s, c, p.d, 'Rebate Note', no, [{ a: '4250', dr: net, cr: 0 }, { a: '2200', dr: tax, cr: 0 }, { a: '1200', dr: 0, cr: grand, party: p.customer, pt: 'Customer' }]);
  const refs: { no: string; amount: number }[] = []; let left = grand;
  for (const inv of s.docs.filter((x) => x.c === c && x.party === p.customer && (x.type === 'Sales Invoice' || x.type === 'Advance Invoice') && (x.outstanding ?? 0) > 0.009).sort((a, b) => a.d.localeCompare(b.d))) {
    if (left <= 0.005) break; const a = r2(Math.min(left, inv.outstanding!)); inv.outstanding = r2(inv.outstanding! - a); inv.status = invoiceStatus(s, inv); if (!inv.links.includes(no)) inv.links.push(no); refs.push({ no: inv.no, amount: a }); left = r2(left - a);
  }
  return addDoc(s, { no, type: 'Rebate Note', c, d: p.d, party: p.customer, pt: 'Customer', net, tax, grand, cur: companyCur(c), ex: 1, status: 'Submitted', scheme: sch!.id, refs, title: sch!.name, remarks: `${sch!.pct}% rebate on ${companyCur(c)} ${row!.sales.toLocaleString('en-US')} qualifying sales (${sch!.from} to ${sch!.to})` });
}
export function setRebateScheme(s: State, p: E.RebateScheme) {
  if (!p.name?.trim()) fail('Enter a scheme name');
  if (!(p.pct > 0 && p.pct <= 20)) fail('Rebate % must be between 0 and 20');
  if (!(p.threshold >= 0)) fail('Enter a valid sales threshold');
  if (!p.from || !p.to || p.to < p.from) fail('Enter a valid period');
  const i = s.rebateSchemes.findIndex((x) => x.id === p.id);
  if (i >= 0) s.rebateSchemes[i] = p; else s.rebateSchemes.push({ ...p, id: `RS-${String(s.rebateSchemes.length + 1).padStart(3, '0')}` });
}

// ---------------- sales targets ----------------
const salesBy = (s: State, sp: string, from: string, to: string) => r2(s.docs.reduce((a, d) => (d.type === 'Sales Invoice' && d.sp === sp && !d.internal && d.d >= from && d.d <= to ? a + (d.isReturn ? -d.net : d.net) : a), 0));
const collectedBy = (s: State, sp: string, from: string, to: string) => r2(s.docs.reduce((a, d) => (d.type === 'Payment Entry' && d.payType === 'Receive' && d.party && CUSTOMER[d.party]?.salesPerson === sp && !CUSTOMER[d.party]?.internal && d.d >= from && d.d <= to ? a + d.grand : a), 0));
/** Annual targets per salesperson. Unless set, they default to last year's result plus 15%, rounded. */
export function targetFor(s: State, sp: string, year: string) {
  const t = s.targets[`${sp}|${year}`]; if (t) return { ...t, set: true };
  const py = String(Number(year) - 1); const round = (n: number) => Math.round((n * 1.15) / 10000) * 10000;
  return { sales: round(salesBy(s, sp, `${py}-01-01`, `${py}-12-31`)), collection: round(collectedBy(s, sp, `${py}-01-01`, `${py}-12-31`)), set: false };
}
export function targetProgress(s: State, year: string) {
  const to = `${year}-12-31` < s.today ? `${year}-12-31` : s.today; const from = `${year}-01-01`;
  return Object.entries(SALES_PERSONS).map(([sp, x]) => {
    const t = targetFor(s, sp, year); const sales = salesBy(s, sp, from, to); const coll = collectedBy(s, sp, from, to);
    const months = Array.from({ length: 12 }, (_, i) => { const m = `${year}-${String(i + 1).padStart(2, '0')}`; const mt = monthEnd(m + '-01'); return { month: m, sales: m + '-01' <= to ? salesBy(s, sp, m + '-01', mt < to ? mt : to) : null, collection: m + '-01' <= to ? collectedBy(s, sp, m + '-01', mt < to ? mt : to) : null, target: r2(t.sales / 12), ctarget: r2(t.collection / 12) }; });
    return { sp, name: x.name, c: x.company, cur: companyCur(x.company), target: t, sales, coll, salesPct: t.sales ? (sales / t.sales) * 100 : 0, collPct: t.collection ? (coll / t.collection) * 100 : 0, months };
  });
}
export function setTarget(s: State, p: { sp: string; year: string; sales: number; collection: number }) {
  if (!SALES_PERSONS[p.sp]) fail('Unknown salesperson');
  if (!(p.sales >= 0 && p.collection >= 0)) fail('Targets must be zero or more');
  s.targets[`${p.sp}|${p.year}`] = { sales: r2(p.sales), collection: r2(p.collection) };
}

// ---------------- pricing rules ----------------
export function setPricingRule(s: State, p: E.PricingRule) {
  if (!p.name?.trim()) fail('Enter a rule name');
  if (!(p.pct > 0 && p.pct <= 50)) fail('Discount must be between 0 and 50%');
  if (!(p.minQty >= 1)) fail('Minimum quantity must be at least 1');
  if (p.applyOn !== 'All' && !p.value) fail(`Choose the ${p.applyOn.toLowerCase()} the rule applies to`);
  if (!p.from || !p.to || p.to < p.from) fail('Enter a valid validity period');
  const i = s.pricingRules.findIndex((x) => x.id === p.id);
  if (i >= 0) s.pricingRules[i] = p; else s.pricingRules.push({ ...p, id: `PR-${String(s.pricingRules.length + 1).padStart(3, '0')}` });
}
/** The best active rule for a line: the highest discount among rules whose item, party, company, quantity and dates match. */
export function bestRule(s: State, q: { side: 'Selling' | 'Buying'; c: CompanyId; item: string; party?: string; qty: number; d: string }) {
  const it = ITEM[q.item]; if (!it) return undefined;
  const group = q.party ? CUSTOMER[q.party]?.group : undefined;
  return s.pricingRules.filter((r) => r.active && r.side === q.side && (!r.c || r.c === q.c) && r.from <= q.d && r.to >= q.d && q.qty >= r.minQty
    && (!r.party || r.party === q.party) && (!r.group || r.group === group)
    && (r.applyOn === 'All' || (r.applyOn === 'Item' && r.value === it.code) || (r.applyOn === 'Category' && r.value === it.category) || (r.applyOn === 'Brand' && r.value === it.brand)))
    .sort((a, b) => b.pct - a.pct)[0];
}

// ---------------- custom fields, user defaults, data filters, attachments ----------------
export function setCustomField(s: State, p: E.CustomField & { remove?: boolean }) {
  if (p.remove) { s.customFields = s.customFields.filter((x) => x.id !== p.id); return; }
  if (!p.label?.trim()) fail('Enter a field label');
  if (p.type === 'select' && !(p.options?.filter(Boolean).length)) fail('Enter at least one option for a list field');
  if (s.customFields.some((x) => x.label.trim().toLowerCase() === p.label.trim().toLowerCase() && x.id !== p.id)) fail('A field with this label already exists');
  const rec = { ...p, label: p.label.trim(), options: p.type === 'select' ? p.options!.map((o) => o.trim()).filter(Boolean) : undefined }; delete (rec as any).remove;
  const i = s.customFields.findIndex((x) => x.id === p.id);
  if (i >= 0) s.customFields[i] = rec; else s.customFields.push({ ...rec, id: `CF-${String(s.customFields.length + 1).padStart(2, '0')}-${Date.now() % 1000}` });
}
export const fieldsFor = (s: State, side: 'Sales' | 'Purchase') => s.customFields.filter((f) => f.applies === side || f.applies === 'Both');
/** Checks required custom fields before a document is created. */
export function checkCustom(s: State, side: 'Sales' | 'Purchase', values?: Record<string, string>) {
  for (const f of fieldsFor(s, side)) {
    const v = values?.[f.id]?.trim();
    if (f.required && !v) fail(`${f.label} is required`);
    if (v && f.type === 'number' && !Number.isFinite(Number(v))) fail(`${f.label} must be a number`);
    if (v && f.type === 'select' && !f.options?.includes(v)) fail(`${f.label}: choose one of the listed options`);
  }
}
export function setUserDefaults(s: State, p: E.UserDefaults & { user: string }) { const { user, ...rest } = p; s.userDefaults[user] = rest; }
export function setDataFilter(s: State, p: { userId: string; sp?: string; whs?: string[] }) {
  if (!s.users.some((u) => u.id === p.userId)) fail('User not found');
  if (p.sp && !SALES_PERSONS[p.sp]) fail('Unknown salesperson');
  s.dataFilters[p.userId] = { sp: p.sp || undefined, whs: p.whs?.length ? p.whs : undefined };
}
export function attach(s: State, p: { no: string; att: E.Attachment }) {
  if (!s.idx.get(p.no)) fail('Document not found');
  if (!(p.att.size > 0 && p.att.size <= 5 * 1024 * 1024)) fail('Attachments must be smaller than 5 MB');
  (s.attachments[p.no] ??= []).push(p.att);
}
export function detach(s: State, p: { no: string; id: string }) { s.attachments[p.no] = (s.attachments[p.no] ?? []).filter((a) => a.id !== p.id); }

// ---------------- expenses, prepaid, cash transfers ----------------
const isExpense = (a: string) => !!ACCOUNT[a] && !ACCOUNT[a].isGroup && /^[56]/.test(a);
/** Pays an expense from cash or bank. Sales and purchase expenses can point at the document they belong to. */
export function createExpense(s: State, p: { c: CompanyId; d: string; account: string; amount: number; vat?: boolean; payFrom: string; payee?: string; category?: string; against?: string; cc?: string; remarks?: string }) {
  const c = p.c; if (!isExpense(p.account)) fail('Choose an expense account');
  if (!CASH.includes(p.payFrom)) fail('Pay from cash or a bank account');
  const net = r2(Number(p.amount)); if (!(net > 0)) fail('Enter the amount before VAT');
  const ag = p.against ? s.idx.get(p.against) : undefined;
  if (p.against && (!ag || ag.c !== c)) fail('The linked document must belong to the same company');
  const tax = p.vat ? r2((net * COMPANIES[c].vatRate) / 100) : 0; const grand = r2(net + tax);
  if (glBal(s, c, p.payFrom) < grand) fail(`Not enough balance in ${ACCOUNT[p.payFrom].name} for this payment`);
  const cc = p.cc || (ag ? ag.cc ?? ccOfWh(c, ag.wh ?? ag.lines?.[0]?.wh) : undefined);
  const no = nextNo(s, 'Expense Voucher', c, p.d); checkPeriod(s, c, p.d);
  postGL(s, c, p.d, 'Expense Voucher', no, [{ a: p.account, dr: net, cr: 0, cc }, { a: '1400', dr: tax, cr: 0 }, { a: p.payFrom, dr: 0, cr: grand }]);
  return addDoc(s, { no, type: 'Expense Voucher', c, d: p.d, net, tax, grand, cur: companyCur(c), ex: 1, status: 'Submitted', account: p.payFrom, expAccount: p.account, payee: p.payee, category: p.category ?? 'General expense', against: p.against, from: p.against, cc, remarks: p.remarks, title: p.payee });
}
/** An expense paid in advance (insurance, rent) and released to the P&L month by month. */
export function createPrepaid(s: State, p: { c: CompanyId; d: string; title: string; amount: number; months: number; expAccount: string; payFrom: string; vat?: boolean; cc?: string; payee?: string }) {
  const c = p.c; if (!p.title?.trim()) fail('Enter a description');
  if (!isExpense(p.expAccount)) fail('Choose the expense account to release to');
  if (!CASH.includes(p.payFrom)) fail('Pay from cash or a bank account');
  const months = Math.round(Number(p.months)); if (!(months >= 2 && months <= 36)) fail('Spread the cost over 2 to 36 months');
  const net = r2(Number(p.amount)); if (!(net > 0)) fail('Enter the amount before VAT');
  const tax = p.vat ? r2((net * COMPANIES[c].vatRate) / 100) : 0; const grand = r2(net + tax);
  if (glBal(s, c, p.payFrom) < grand) fail(`Not enough balance in ${ACCOUNT[p.payFrom].name} for this payment`);
  const no = nextNo(s, 'Prepaid Expense', c, p.d); checkPeriod(s, c, p.d);
  postGL(s, c, p.d, 'Prepaid Expense', no, [{ a: '1500', dr: net, cr: 0 }, { a: '1400', dr: tax, cr: 0 }, { a: p.payFrom, dr: 0, cr: grand }]);
  const each = r2(net / months); const schedule = Array.from({ length: months }, (_, i) => ({ d: monthEnd(addMonths(p.d.slice(0, 7) + '-01', i)), amount: i === months - 1 ? r2(net - each * (months - 1)) : each }));
  const doc = addDoc(s, { no, type: 'Prepaid Expense', c, d: p.d, net, tax, grand, cur: companyCur(c), ex: 1, status: 'Active', title: p.title, account: p.payFrom, expAccount: p.expAccount, cc: p.cc, payee: p.payee, schedule });
  runPrepaid(s, { no, quiet: true });
  return doc;
}
/** Posts every monthly release that has fallen due. */
export function runPrepaid(s: State, p: { no?: string; c?: CompanyId; quiet?: boolean }) {
  let n = 0;
  for (const d of s.docs.filter((x) => x.type === 'Prepaid Expense' && (!p.no || x.no === p.no) && (!p.c || x.c === p.c))) {
    for (const [i, l] of d.schedule!.entries()) {
      if (l.je || l.d > s.today) continue;
      const je = E.createJournal(s, { c: d.c, d: l.d, title: `Prepaid release ${i + 1}/${d.schedule!.length}: ${d.title}`, lines: [{ a: d.expAccount!, dr: l.amount, cr: 0, cc: d.cc }, { a: '1500', dr: 0, cr: l.amount }], remarks: `Released from ${d.no}` });
      je.from = d.no; d.links.push(je.no); l.je = je.no; n++;
    }
    if (d.schedule!.every((l) => l.je)) d.status = 'Completed';
  }
  if (!n && !p.quiet) fail('No releases are due yet. The next one posts at the end of the month.');
  return { posted: n };
}
export function createCashTransfer(s: State, p: { c: CompanyId; d: string; from: string; to: string; amount: number; charges?: number; ref?: string; remarks?: string }) {
  const c = p.c; if (!CASH.includes(p.from) || !CASH.includes(p.to) || p.from === p.to) fail('Choose two different cash or bank accounts');
  const amt = r2(Number(p.amount)); const ch = r2(Number(p.charges) || 0); if (!(amt > 0)) fail('Enter the amount to transfer'); if (ch < 0) fail('Charges cannot be negative');
  if (glBal(s, c, p.from) < amt + ch) fail(`Not enough balance in ${ACCOUNT[p.from].name}`);
  const no = nextNo(s, 'Cash Transfer', c, p.d); checkPeriod(s, c, p.d);
  postGL(s, c, p.d, 'Cash Transfer', no, [{ a: p.to, dr: amt, cr: 0 }, { a: '6700', dr: ch, cr: 0 }, { a: p.from, dr: 0, cr: r2(amt + ch) }]);
  return addDoc(s, { no, type: 'Cash Transfer', c, d: p.d, net: amt, tax: 0, grand: r2(amt + ch), cur: companyCur(c), ex: 1, status: 'Submitted', account: p.from, toAccount: p.to, ref: p.ref, remarks: p.remarks, title: `${ACCOUNT[p.from].name} → ${ACCOUNT[p.to].name}` });
}

// ---------------- stock: revaluation, conversion, consumables ----------------
/** Changes the valuation rate of stock on hand. The difference posts to stock adjustment (5200). */
export function createRevaluation(s: State, p: { c: CompanyId; d: string; wh: string; item: string; rate: number; remarks?: string }) {
  const c = p.c; const it = ITEM[p.item]; if (!it || it.service) fail('Choose a stock item');
  const b = bin(s, c, p.wh, p.item); if (!(b.qty > 0)) fail(`No stock of ${it!.name} in ${p.wh} to revalue`);
  const rate = Number(p.rate); if (!(rate > 0)) fail('Enter the new valuation rate');
  const old = valRate(b); const diff = r2(b.qty * rate - b.val); if (Math.abs(diff) < 0.01) fail('The new rate gives the same stock value');
  const no = nextNo(s, 'Stock Entry', c, p.d); checkPeriod(s, c, p.d);
  b.val = r2(b.val + diff);
  s.sle.push({ id: ++s.seq, d: p.d, c, item: p.item, wh: p.wh, qty: 0, rate: r2(rate), val: diff, vt: 'Stock Entry', vn: no, balQty: b.qty, balVal: b.val });
  postGL(s, c, p.d, 'Stock Entry', no, diff > 0 ? [{ a: '1300', dr: diff, cr: 0 }, { a: '5200', dr: 0, cr: diff }] : [{ a: '5200', dr: -diff, cr: 0 }, { a: '1300', dr: 0, cr: -diff }]);
  return addDoc(s, { no, type: 'Stock Entry', c, d: p.d, lines: [{ item: p.item, qty: b.qty, uom: it!.uom, cf: 1, rate: r2(rate), amount: diff, wh: p.wh, valRate: r2(old) }], net: diff, tax: 0, grand: diff, cur: companyCur(c), ex: 1, status: 'Submitted', purpose: 'Revaluation', wh: p.wh, remarks: p.remarks ?? `Rate ${r2(old)} → ${r2(rate)} on ${b.qty} ${it!.uom}` });
}
/** Converts stock into other stock (repack, kits, bundles). Output carries the full cost of what was consumed. */
export function createConversion(s: State, p: { c: CompanyId; d: string; wh: string; inputs: { item: string; qty: number }[]; outputs: { item: string; qty: number }[]; remarks?: string }) {
  const c = p.c; const ins = p.inputs.filter((x) => x.item && Number(x.qty) > 0), outs = p.outputs.filter((x) => x.item && Number(x.qty) > 0);
  if (!ins.length || !outs.length) fail('Enter at least one item consumed and one item produced');
  if ([...ins, ...outs].some((x) => ITEM[x.item]?.service)) fail('Service items cannot be converted');
  if (ins.some((x) => outs.some((y) => y.item === x.item))) fail('An item cannot be both consumed and produced');
  const no = nextNo(s, 'Stock Entry', c, p.d); checkPeriod(s, c, p.d);
  const lines: Line[] = []; let inVal = 0;
  try {
    for (const x of ins) { const it = ITEM[x.item]; const o = stockOut(s, c, p.d, p.wh, x.item, Number(x.qty), 'Stock Entry', no); inVal += o.val; lines.push({ item: x.item, qty: Number(x.qty), uom: it.uom, cf: 1, rate: r2(o.rate), amount: -r2(o.val), wh: p.wh, valRate: r2(o.rate), batches: o.batches, serials: o.serials }); }
    inVal = r2(inVal); const weight = outs.reduce((a, x) => a + ITEM[x.item].cost * Number(x.qty), 0); let outVal = 0;
    for (const x of outs) { const it = ITEM[x.item]; const share = weight ? (inVal * it.cost * Number(x.qty)) / weight : inVal / outs.length; const rate = share / Number(x.qty); const r = stockIn(s, c, p.d, p.wh, x.item, Number(x.qty), rate, 'Stock Entry', no); outVal += r.val; lines.push({ item: x.item, qty: Number(x.qty), uom: it.uom, cf: 1, rate: r2(rate), amount: r.val, toWh: p.wh, valRate: r2(rate), batches: r.batches, serials: r.serials }); }
    const diff = r2(inVal - outVal); if (diff) postGL(s, c, p.d, 'Stock Entry', no, diff > 0 ? [{ a: '5200', dr: diff, cr: 0 }, { a: '1300', dr: 0, cr: diff }] : [{ a: '1300', dr: -diff, cr: 0 }, { a: '5200', dr: 0, cr: -diff }]);
  } catch (e) { rollbackStock(s, no, c); throw e; }
  return addDoc(s, { no, type: 'Stock Entry', c, d: p.d, lines, net: inVal, tax: 0, grand: inVal, cur: companyCur(c), ex: 1, status: 'Submitted', purpose: 'Conversion', wh: p.wh, remarks: p.remarks });
}
/** Stock used up inside the business (cleaning supplies, demo units' accessories), charged to an expense and cost centre. */
export function createConsumableIssue(s: State, p: { c: CompanyId; d: string; wh: string; lines: { item: string; qty: number }[]; account: string; cc?: string; remarks?: string }) {
  const c = p.c; if (!isExpense(p.account)) fail('Choose the expense account to charge');
  const ls = p.lines.filter((l) => l.item && Number(l.qty) > 0); if (!ls.length) fail('Add at least one item');
  const no = nextNo(s, 'Stock Entry', c, p.d); checkPeriod(s, c, p.d);
  const lines: Line[] = []; let val = 0;
  try { for (const l of ls) { const it = ITEM[l.item]; if (it.service) fail('Service items are not stocked'); const o = stockOut(s, c, p.d, p.wh, l.item, Number(l.qty), 'Stock Entry', no, { allowExpired: true }); val += o.val; lines.push({ item: l.item, qty: Number(l.qty), uom: it.uom, cf: 1, rate: r2(o.rate), amount: r2(o.val), wh: p.wh, valRate: r2(o.rate), batches: o.batches, serials: o.serials }); } }
  catch (e) { rollbackStock(s, no, c); throw e; }
  val = r2(val); const cc = p.cc || ccOfWh(c, p.wh);
  postGL(s, c, p.d, 'Stock Entry', no, [{ a: p.account, dr: val, cr: 0, cc }, { a: '1300', dr: 0, cr: val }]);
  return addDoc(s, { no, type: 'Stock Entry', c, d: p.d, lines, net: val, tax: 0, grand: val, cur: companyCur(c), ex: 1, status: 'Submitted', purpose: 'Consumable Issue', wh: p.wh, expAccount: p.account, cc, remarks: p.remarks });
}

// ---------------- service ----------------
/** Records a completed service visit: labour and parts. Parts leave stock now; the note is billed afterwards. */
export function createServiceNote(s: State, p: { c: CompanyId; d: string; customer: string; technician: string; equipment?: string; work: string; lines: Partial<Line>[]; wh?: string; cc?: string; remarks?: string }) {
  const c = p.c; if (!CUSTOMER[p.customer] || CUSTOMER[p.customer].company !== c) fail('Choose a customer of this company');
  if (!p.technician?.trim()) fail('Enter the technician'); if (!p.work?.trim()) fail('Describe the work done');
  const lines = mkLines(p.lines); if (!lines.some((l) => ITEM[l.item].service)) fail('Add at least one service item (labour or visit)');
  const wh = p.wh || WAREHOUSES[c].find((w) => w.main)!.name;
  const no = nextNo(s, 'Service Note', c, p.d); checkPeriod(s, c, p.d);
  let cogs = 0;
  try { for (const l of lines) { if (ITEM[l.item].service) continue; const o = stockOut(s, c, p.d, l.wh || wh, l.item, l.qty * l.cf, 'Service Note', no); l.wh = l.wh || wh; l.valRate = r2(o.rate); l.batches = o.batches; l.serials = o.serials; cogs += o.val; } }
  catch (e) { rollbackStock(s, no, c); throw e; }
  if (cogs) postGL(s, c, p.d, 'Service Note', no, [{ a: '5100', dr: cogs, cr: 0 }, { a: '1300', dr: 0, cr: cogs }]);
  return addDoc(s, { no, type: 'Service Note', c, d: p.d, party: p.customer, pt: 'Customer', lines, ...totals(lines, custVat(c, p.customer)), cur: companyCur(c), ex: 1, status: 'To Bill', wh, technician: p.technician.trim(), equipment: p.equipment || undefined, title: p.work.trim(), cc: p.cc, remarks: p.remarks, sp: CUSTOMER[p.customer].salesPerson });
}
/** Serial numbers delivered to a customer: the machines a technician can service. */
export function customerEquipment(s: State, customer: string) {
  // an invoice raised from a delivery note repeats its serial numbers: keep the first delivery of each serial
  const out = new Map<string, { serial: string; item: string; d: string; doc: string }>();
  for (const d of s.docs) if (d.party === customer && (d.type === 'Delivery Note' || (d.type === 'Sales Invoice' && !d.isReturn))) for (const l of d.lines ?? []) for (const sn of l.serials ?? []) if (!out.has(sn)) out.set(sn, { serial: sn, item: l.item, d: d.d, doc: d.no });
  return [...out.values()].sort((a, b) => b.d.localeCompare(a.d));
}

/** Quantity of an invoice line that can still be returned (credit notes, debit notes and open return orders count). */
export function returnable(s: State, inv: Doc, item: string) {
  const o = inv.lines?.find((l) => l.item === item); if (!o) return 0;
  const kinds: Doc['type'][] = inv.type === 'Sales Invoice' ? ['Sales Invoice', 'Sales Return Order'] : ['Purchase Return', 'Purchase Return Order'];
  return Math.max(0, o.qty - returnedQty(s, inv.no, item, kinds));
}
/** Packages and weights for packing lists and commercial invoices. */
export function packOf(l: Line) {
  const it = ITEM[l.item]; const units = l.qty * l.cf; const per: Record<string, number> = { Cardio: 1, Strength: 1, 'Free Weights': 4, Accessories: 20, Nutrition: 12, Recovery: 10, Service: 0 };
  const pkgs = it?.service ? 0 : l.pkgs ?? Math.max(1, Math.ceil(units / (per[it?.category] || 10)));
  return { pkgs, units, kg: it ? r2(UNIT_KG[it.category] * units) : 0, it };
}
