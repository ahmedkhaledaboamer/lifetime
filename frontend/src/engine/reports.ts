// Read-only reporting over the general ledger, stock ledger and documents.
// Consolidated figures translate each company at the demo exchange rate and eliminate
// inter-company sales, cost of sales and balances.
import { ACCOUNT, COA, COMPANIES, COMPANY_IDS, CompanyId, CUSTOMER, FX_TO_AED, ITEM, ITEMS, SUPPLIER, WAREHOUSES, CATEGORIES } from '../data/masters';
import { addDays, diffDays, r2 } from '../lib/format';
import { State, Doc, valRate } from './core';

export type Scope = CompanyId | 'ALL';
export const scopeCos = (sc: Scope, allowed: CompanyId[] = COMPANY_IDS): CompanyId[] => (sc === 'ALL' ? allowed : [sc]);
export const scopeCur = (sc: Scope) => (sc === 'ALL' ? 'AED' : COMPANIES[sc].currency);
export const toScope = (n: number, c: CompanyId, sc: Scope) => (sc === 'ALL' ? n * FX_TO_AED[COMPANIES[c].currency] : n);
const CASH = ['1110', '1120', '1130'];

/** Net (debit - credit) by account for the scope and date window, in scope currency. */
export function balances(s: State, sc: Scope, from: string | null, to: string, opts: { pcv?: boolean; allowed?: CompanyId[] } = {}) {
  const cos = scopeCos(sc, opts.allowed); const out: Record<string, number> = {};
  for (const g of s.gl) {
    if (!cos.includes(g.c) || g.d > to || (from && g.d < from)) continue;
    if (!opts.pcv && g.vt === 'Period Closing Voucher') continue;
    out[g.a] = (out[g.a] || 0) + toScope(g.dr - g.cr, g.c, sc);
  }
  return out;
}

export function interCompanySales(s: State, from: string, to: string, allowed?: CompanyId[]) {
  let rev = 0;
  for (const d of s.docs) if (d.type === 'Sales Invoice' && d.internal && d.d >= from && d.d <= to && (!allowed || (allowed.includes(d.c) && allowed.includes(CUSTOMER[d.party!].internal!))))
    rev += toScope(d.isReturn ? -d.net : d.net, d.c, 'ALL');
  return r2(rev);
}

export interface PL { revenue: number; returns: number; rebates: number; otherIncome: number; netRevenue: number; cogs: number; stockAdj: number; writeOff: number; costOfSales: number; gross: number; opex: Record<string, number>; opexTotal: number; pbt: number; tax: number; net: number; margin: number; grossMargin: number; elim: number }
export function profitLoss(s: State, sc: Scope, from: string, to: string, allowed?: CompanyId[]): PL {
  const b = balances(s, sc, from, to, { allowed });
  const elim = sc === 'ALL' ? interCompanySales(s, from, to, allowed) : 0;
  const revenue = -(b['4100'] || 0) - elim, returns = b['4200'] || 0, rebates = b['4250'] || 0, otherIncome = -(b['4300'] || 0);
  const netRevenue = revenue - returns - rebates + otherIncome;
  const cogs = (b['5100'] || 0) - elim, stockAdj = b['5200'] || 0, writeOff = b['5300'] || 0;
  const costOfSales = cogs + stockAdj + writeOff; const gross = netRevenue - costOfSales;
  const opex: Record<string, number> = {}; let opexTotal = 0;
  for (const a of COA) if (a.code.startsWith('6') && !a.isGroup) { opex[a.code] = b[a.code] || 0; opexTotal += opex[a.code]; }
  const pbt = gross - opexTotal; const tax = b['7100'] || 0; const net = pbt - tax;
  return { revenue, returns, rebates, otherIncome, netRevenue, cogs, stockAdj, writeOff, costOfSales, gross, opex, opexTotal, pbt, tax, net, margin: netRevenue ? (net / netRevenue) * 100 : 0, grossMargin: netRevenue ? (gross / netRevenue) * 100 : 0, elim };
}

export function businessHealth(pl: PL) {
  const band = Math.max(1, Math.abs(pl.netRevenue) * 0.005);
  if (Math.abs(pl.net) <= band) return { status: 'Break-even' as const, tone: 'warning' as const };
  return pl.net > 0 ? { status: 'Profitable' as const, tone: 'success' as const } : { status: 'Operating at a loss' as const, tone: 'danger' as const };
}

/** Inter-company receivable (UAE) and payable (KSA/Qatar) balances in AED for consolidation. */
export function interCompanyBalances(s: State, asOf: string, allowed: CompanyId[] = COMPANY_IDS) {
  let ar = 0, ap = 0;
  for (const g of s.gl) {
    if (g.d > asOf || !allowed.includes(g.c)) continue;
    if (g.a === '1200' && g.party && CUSTOMER[g.party]?.internal && allowed.includes(CUSTOMER[g.party].internal!)) ar += toScope(g.dr - g.cr, g.c, 'ALL');
    if (g.a === '2100' && g.party && SUPPLIER[g.party]?.internal && allowed.includes(SUPPLIER[g.party].internal!)) ap += toScope(g.cr - g.dr, g.c, 'ALL');
  }
  return { ar: r2(ar), ap: r2(ap) };
}

export interface BSLine { code: string; name: string; amount: number }
export function balanceSheet(s: State, sc: Scope, asOf: string, fyStart: string, allowed?: CompanyId[]) {
  const b = balances(s, sc, null, asOf, { pcv: true, allowed });
  const line = (code: string, sign = 1): BSLine => ({ code, name: ACCOUNT[code].name, amount: r2((b[code] || 0) * sign) });
  const assets = COA.filter((a) => a.root === 'Asset' && !a.isGroup).map((a) => line(a.code));
  const liabilities = COA.filter((a) => a.root === 'Liability' && !a.isGroup).map((a) => line(a.code, -1));
  const equity = COA.filter((a) => a.root === 'Equity' && !a.isGroup).map((a) => line(a.code, -1));
  let profit = 0; for (const [a, v] of Object.entries(b)) if (/^[4-7]/.test(a)) profit -= v;
  const elim = sc === 'ALL' ? interCompanyBalances(s, asOf, allowed) : { ar: 0, ap: 0 };
  if (sc === 'ALL') {
    assets.find((x) => x.code === '1200')!.amount -= elim.ar;
    liabilities.find((x) => x.code === '2100')!.amount -= elim.ap;
    if (Math.abs(elim.ar - elim.ap) > 0.005) assets.push({ code: 'IC-GIT', name: 'Goods in transit (inter-company)', amount: r2(elim.ar - elim.ap) });
  }
  const tA = r2(assets.reduce((a, x) => a + x.amount, 0)); const tL = r2(liabilities.reduce((a, x) => a + x.amount, 0));
  const tE = r2(equity.reduce((a, x) => a + x.amount, 0) + profit);
  return { assets, liabilities, equity, profit: r2(profit), totalAssets: tA, totalLiabilities: tL, totalEquity: tE, diff: r2(tA - tL - tE), elim, fyStart };
}

export function trialBalance(s: State, sc: Scope, from: string, to: string, allowed?: CompanyId[]) {
  const open = balances(s, sc, null, addDays(from, -1), { pcv: true, allowed });
  const cos = scopeCos(sc, allowed); const mv: Record<string, { dr: number; cr: number }> = {};
  for (const g of s.gl) { if (!cos.includes(g.c) || g.d < from || g.d > to) continue; const m = (mv[g.a] = mv[g.a] || { dr: 0, cr: 0 }); m.dr += toScope(g.dr, g.c, sc); m.cr += toScope(g.cr, g.c, sc); }
  const rows = COA.filter((a) => !a.isGroup).map((a) => {
    const o = open[a.code] || 0; const m = mv[a.code] || { dr: 0, cr: 0 }; const cl = o + m.dr - m.cr;
    return { code: a.code, name: a.name, root: a.root, openDr: o > 0 ? o : 0, openCr: o < 0 ? -o : 0, dr: m.dr, cr: m.cr, closeDr: cl > 0 ? cl : 0, closeCr: cl < 0 ? -cl : 0 };
  }).filter((r) => r.openDr || r.openCr || r.dr || r.cr);
  const tot = rows.reduce((a, r) => ({ openDr: a.openDr + r.openDr, openCr: a.openCr + r.openCr, dr: a.dr + r.dr, cr: a.cr + r.cr, closeDr: a.closeDr + r.closeDr, closeCr: a.closeCr + r.closeCr }), { openDr: 0, openCr: 0, dr: 0, cr: 0, closeDr: 0, closeCr: 0 });
  return { rows, tot };
}

export function cashFlow(s: State, sc: Scope, from: string, to: string, allowed?: CompanyId[]) {
  const mv = balances(s, sc, from, to, { allowed });
  const pl = profitLoss(s, sc, from, to, allowed); const profit = pl.net;
  const ch = (code: string) => -(mv[code] || 0);
  const operating = [
    { label: 'Depreciation (non-cash)', amount: ch('1610') },
    { label: '(Increase) / decrease in receivables', amount: ch('1200') },
    { label: '(Increase) / decrease in inventory', amount: ch('1300') },
    { label: '(Increase) / decrease in VAT recoverable', amount: ch('1400') },
    { label: '(Increase) / decrease in prepaid expenses', amount: ch('1500') },
    { label: 'Increase / (decrease) in payables', amount: ch('2100') },
    { label: 'Increase / (decrease) in goods received not billed', amount: ch('2150') },
    { label: 'Increase / (decrease) in VAT payable', amount: ch('2200') },
    { label: 'Increase / (decrease) in freight & customs payable', amount: ch('2300') },
    { label: 'Increase / (decrease) in accrued expenses', amount: ch('2400') },
    { label: 'Increase / (decrease) in corporate tax & Zakat payable', amount: ch('2500') },
    { label: 'Increase / (decrease) in customer advances', amount: ch('2600') },
    { label: '(Increase) / decrease in staff advances & loans', amount: ch('1450') },
    { label: 'Increase / (decrease) in salaries payable', amount: ch('2450') },
    { label: 'Increase / (decrease) in social insurance payable', amount: ch('2460') },
    { label: 'Increase / (decrease) in end-of-service provision', amount: ch('2470') },
  ];
  const opTotal = profit + operating.reduce((a, x) => a + x.amount, 0);
  const investing = [{ label: 'Purchase of furniture, fixtures & equipment', amount: ch('1600') }];
  const invTotal = investing.reduce((a, x) => a + x.amount, 0);
  const financing = [{ label: 'Share capital & opening equity', amount: ch('3100') + ch('3200') }];
  const finTotal = financing.reduce((a, x) => a + x.amount, 0);
  const openB = balances(s, sc, null, addDays(from, -1), { pcv: true, allowed }); const closeB = balances(s, sc, null, to, { pcv: true, allowed });
  const opening = CASH.reduce((a, k) => a + (openB[k] || 0), 0), closing = CASH.reduce((a, k) => a + (closeB[k] || 0), 0);
  const elimAdj = sc === 'ALL' ? 0 : 0;
  return { profit, operating, opTotal, investing, invTotal, financing, finTotal, net: opTotal + invTotal + finTotal + elimAdj, opening, closing, check: r2(opening + opTotal + invTotal + finTotal - closing) };
}

export function cashBalance(s: State, sc: Scope, asOf: string, allowed?: CompanyId[]) { const b = balances(s, sc, null, asOf, { pcv: true, allowed }); return CASH.reduce((a, k) => a + (b[k] || 0), 0); }

export interface AgeRow { party: string; name: string; c: CompanyId; notDue: number; b30: number; b60: number; b90: number; b90p: number; total: number; limit?: number; invoices: number }
export function ageing(s: State, sc: Scope, kind: 'Customer' | 'Supplier', asOf: string, allowed?: CompanyId[]) {
  const cos = scopeCos(sc, allowed); const map = new Map<string, AgeRow>();
  for (const d of s.docs) {
    if (!cos.includes(d.c) || d.d > asOf) continue;
    if (kind === 'Customer' ? d.type !== 'Sales Invoice' && d.type !== 'Advance Invoice' : d.type !== 'Purchase Invoice') continue;
    if (sc === 'ALL' && d.internal) continue; // inter-company balances are eliminated on consolidation
    const o = kind === 'Customer' ? d.outstanding ?? 0 : d.outstandingBase ?? 0; if (Math.abs(o) < 0.01) continue;
    const amt = toScope(o, d.c, sc); const k = `${d.c}|${d.party}`;
    const row = map.get(k) || { party: d.party!, name: kind === 'Customer' ? CUSTOMER[d.party!]?.name : SUPPLIER[d.party!]?.name, c: d.c, notDue: 0, b30: 0, b60: 0, b90: 0, b90p: 0, total: 0, invoices: 0 };
    const over = diffDays(asOf, d.due || d.d);
    if (over <= 0) row.notDue += amt; else if (over <= 30) row.b30 += amt; else if (over <= 60) row.b60 += amt; else if (over <= 90) row.b90 += amt; else row.b90p += amt;
    row.total += amt; row.invoices++; if (kind === 'Customer') row.limit = CUSTOMER[d.party!]?.creditLimit;
    map.set(k, row);
  }
  return [...map.values()].sort((a, b) => b.total - a.total);
}

export function openInvoices(s: State, c: CompanyId, party: string, kind: 'Customer' | 'Supplier') {
  return s.docs.filter((d) => d.c === c && d.party === party && (kind === 'Customer' ? d.type === 'Sales Invoice' || d.type === 'Advance Invoice' : d.type === 'Purchase Invoice') && (d.outstanding ?? 0) > 0.009).sort((a, b) => a.d.localeCompare(b.d));
}

// ---------------- stock ----------------
export function stockRows(s: State, sc: Scope, allowed?: CompanyId[], wh?: string) {
  const cos = scopeCos(sc, allowed); const rows: { c: CompanyId; wh: string; item: string; qty: number; val: number; rate: number }[] = [];
  for (const [k, b] of s.bins) { const [c, w, item] = k.split('|') as [CompanyId, string, string]; if (!cos.includes(c) || (wh && w !== wh)) continue; if (b.qty === 0 && b.val === 0) continue; rows.push({ c, wh: w, item, qty: b.qty, val: toScope(b.val, c, sc), rate: toScope(valRate(b), c, sc) }); }
  return rows;
}
export function stockByItem(s: State, sc: Scope, allowed?: CompanyId[], wh?: string) {
  const m = new Map<string, { item: string; qty: number; val: number; byWh: Record<string, number> }>();
  for (const r of stockRows(s, sc, allowed, wh)) { const x = m.get(r.item) || { item: r.item, qty: 0, val: 0, byWh: {} }; x.qty += r.qty; x.val += r.val; x.byWh[`${r.c}|${r.wh}`] = (x.byWh[`${r.c}|${r.wh}`] || 0) + r.qty; m.set(r.item, x); }
  return ITEMS.map((i) => m.get(i.code) || { item: i.code, qty: 0, val: 0, byWh: {} });
}
export function reorderLevel(c: CompanyId, item: string) { const it = ITEM[item]; const k = c === 'AE' ? 1 : c === 'SA' ? 0.78 : 0.27; return Math.max(2, Math.ceil(it.demand * k * 0.9)); }
export function lowStock(s: State, sc: Scope, allowed?: CompanyId[]) {
  const out: { c: CompanyId; item: string; qty: number; level: number; onOrder: number }[] = [];
  for (const c of scopeCos(sc, allowed)) {
    const wh = WAREHOUSES[c].find((w) => w.main)!.name;
    for (const it of ITEMS) {
      const q = s.bins.get(`${c}|${wh}|${it.code}`)?.qty ?? 0; const lvl = reorderLevel(c, it.code);
      if (q < lvl) { let oo = 0; for (const d of s.docs) if (d.c === c && d.type === 'Purchase Order' && (d.status === 'To Receive and Bill' || d.status === 'Pending Approval')) for (const l of d.lines!) if (l.item === it.code) oo += l.qty * l.cf; out.push({ c, item: it.code, qty: q, level: lvl, onOrder: oo }); }
    }
  }
  return out;
}

export function stockAgeing(s: State, sc: Scope, asOf: string, allowed?: CompanyId[]) {
  const cos = scopeCos(sc, allowed); const incoming = new Map<string, { d: string; qty: number }[]>();
  for (const e of s.sle) if (e.qty > 0 && cos.includes(e.c) && e.d <= asOf) { const k = `${e.c}|${e.wh}|${e.item}`; const a = incoming.get(k) || []; a.push({ d: e.d, qty: e.qty }); incoming.set(k, a); }
  const out = new Map<string, { item: string; b30: number; b60: number; b90: number; b180: number; b180p: number; qty: number; val: number; avgAge: number }>();
  for (const [k, b] of s.bins) {
    const [c, , item] = k.split('|') as [CompanyId, string, string]; if (!cos.includes(c) || b.qty <= 0) continue;
    const row = out.get(item) || { item, b30: 0, b60: 0, b90: 0, b180: 0, b180p: 0, qty: 0, val: 0, avgAge: 0 };
    let need = b.qty; const ins = (incoming.get(k) || []).slice().reverse(); let ageSum = 0;
    for (const x of ins) { if (need <= 0) break; const q = Math.min(need, x.qty); need -= q; const age = diffDays(asOf, x.d); ageSum += age * q;
      if (age <= 30) row.b30 += q; else if (age <= 60) row.b60 += q; else if (age <= 90) row.b90 += q; else if (age <= 180) row.b180 += q; else row.b180p += q; }
    if (need > 0) { row.b180p += need; ageSum += 400 * need; }
    row.avgAge = (row.avgAge * row.qty + ageSum) / (row.qty + b.qty); row.qty += b.qty; row.val += toScope(b.val, c, sc);
    out.set(item, row);
  }
  return [...out.values()];
}

export function batchList(s: State, sc: Scope, allowed?: CompanyId[]) {
  const out: { c: CompanyId; wh: string; item: string; b: string; exp: string; mfg: string; qty: number }[] = [];
  for (const [k, b] of s.bins) { const [c, wh, item] = k.split('|') as [CompanyId, string, string]; if (!scopeCos(sc, allowed).includes(c)) continue; for (const x of b.batches) if (x.qty > 0) out.push({ c, wh, item, ...x }); }
  return out.sort((a, b) => a.exp.localeCompare(b.exp));
}
export function serialList(s: State, sc: Scope, allowed?: CompanyId[]) {
  const status = new Map<string, { sn: string; c: CompanyId; item: string; wh?: string; status: string; inDate: string; outDate?: string; customer?: string; doc?: string }>();
  for (const e of s.sle) {
    if (!e.serials || !scopeCos(sc, allowed).includes(e.c)) continue;
    for (const sn of e.serials) {
      const x = status.get(sn) || { sn, c: e.c, item: e.item, status: 'In Stock', inDate: e.d };
      if (e.qty > 0) { x.wh = e.wh; x.status = 'In Stock'; x.outDate = undefined; x.customer = undefined; }
      else { x.status = 'Delivered'; x.outDate = e.d; x.doc = e.vn; const d = s.idx.get(e.vn); x.customer = d?.party ? CUSTOMER[d.party]?.name : undefined; if (e.vt === 'Stock Entry') x.status = 'In Transit'; }
      status.set(sn, x);
    }
  }
  return [...status.values()];
}

// ---------------- dashboard series ----------------
export function monthsBetween(from: string, to: string) { const out: string[] = []; let d = from.slice(0, 7) + '-01'; while (d <= to) { out.push(d.slice(0, 7)); const [y, m] = d.split('-').map(Number); d = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`; } return out; }

export function daysBetween(from: string, to: string) { const out: string[] = []; for (let d = from; d <= to; d = addDays(d, 1)) out.push(d); return out; }
/** Revenue, expense, profit and cash buckets. Daily buckets for spans up to 62 days, monthly otherwise. */
export function monthly(s: State, sc: Scope, from: string, to: string, allowed?: CompanyId[]) {
  const cos = scopeCos(sc, allowed); const daily = diffDays(to, from) <= 62; const bk = (d: string) => (daily ? d : d.slice(0, 7));
  const ms = daily ? daysBetween(from, to) : monthsBetween(from, to);
  const z = () => ({ revenue: 0, cogs: 0, opex: 0, tax: 0, cashIn: 0, cashOut: 0, purchases: 0 });
  const m: Record<string, ReturnType<typeof z>> = Object.fromEntries(ms.map((k) => [k, z()]));
  const voucherCash = new Map<string, number>();
  for (const g of s.gl) {
    if (!cos.includes(g.c) || g.d < from || g.d > to || g.vt === 'Period Closing Voucher') continue;
    const x = m[bk(g.d)]; if (!x) continue; const v = toScope(g.dr - g.cr, g.c, sc);
    if (g.a[0] === '4') x.revenue -= v; else if (g.a[0] === '5') x.cogs += v; else if (g.a[0] === '6') x.opex += v; else if (g.a[0] === '7') x.tax += v;
    if (CASH.includes(g.a)) { const k = `${g.d}|${g.c}|${g.vn}`; voucherCash.set(k, (voucherCash.get(k) || 0) + v); }
  }
  for (const [k, v] of voucherCash) { const x = m[bk(k.slice(0, 10))]; if (v > 0) x.cashIn += v; else x.cashOut -= v; }
  const elimByMonth: Record<string, number> = {};
  if (sc === 'ALL') for (const d of s.docs) if (d.type === 'Sales Invoice' && d.internal && cos.includes(d.c) && d.d >= from && d.d <= to) elimByMonth[bk(d.d)] = (elimByMonth[bk(d.d)] || 0) + toScope(d.isReturn ? -d.net : d.net, d.c, 'ALL');
  for (const d of s.docs) if (d.type === 'Purchase Invoice' && cos.includes(d.c) && d.d >= from && d.d <= to && !(sc === 'ALL' && d.internal)) { const x = m[bk(d.d)]; if (x) x.purchases += toScope(d.grand * d.ex, d.c, sc); }
  return ms.map((k) => { const x = m[k]; void daily; const e = elimByMonth[k] || 0; const revenue = x.revenue - e, cogs = x.cogs - e; return { month: k, revenue: r2(revenue), expenses: r2(cogs + x.opex), cogs: r2(cogs), opex: r2(x.opex), gross: r2(revenue - cogs), tax: r2(x.tax), net: r2(revenue - cogs - x.opex - x.tax), cashIn: r2(x.cashIn), cashOut: r2(x.cashOut), netCash: r2(x.cashIn - x.cashOut), purchases: r2(x.purchases) }; });
}

export function salesInvoices(s: State, sc: Scope, from: string, to: string, allowed?: CompanyId[], includeInternal = false) {
  const cos = scopeCos(sc, allowed);
  return s.docs.filter((d) => d.type === 'Sales Invoice' && cos.includes(d.c) && d.d >= from && d.d <= to && (includeInternal || !d.internal || sc !== 'ALL'));
}
export function topProducts(s: State, sc: Scope, from: string, to: string, allowed?: CompanyId[]) {
  const m = new Map<string, { item: string; qty: number; revenue: number; cost: number }>();
  for (const d of salesInvoices(s, sc, from, to, allowed)) for (const l of d.lines!) {
    const sign = d.isReturn ? -1 : 1; const x = m.get(l.item) || { item: l.item, qty: 0, revenue: 0, cost: 0 };
    x.qty += sign * l.qty * l.cf; x.revenue += sign * toScope(l.amount, d.c, sc); x.cost += sign * toScope(l.qty * l.cf * (l.valRate ?? 0), d.c, sc); m.set(l.item, x);
  }
  return [...m.values()].sort((a, b) => b.revenue - a.revenue);
}
export function bySalesPerson(s: State, sc: Scope, from: string, to: string, allowed?: CompanyId[]) {
  const m = new Map<string, { sp: string; revenue: number; invoices: number; customers: Set<string> }>();
  for (const d of salesInvoices(s, sc, from, to, allowed)) { if (!d.sp) continue; const x = m.get(d.sp) || { sp: d.sp, revenue: 0, invoices: 0, customers: new Set() }; x.revenue += toScope(d.isReturn ? -d.net : d.net, d.c, sc); x.invoices += d.isReturn ? 0 : 1; x.customers.add(d.party!); m.set(d.sp, x); }
  return [...m.values()].sort((a, b) => b.revenue - a.revenue);
}
export function revenueByCompany(s: State, from: string, to: string, allowed: CompanyId[] = COMPANY_IDS) {
  return allowed.map((c) => { const pl = profitLoss(s, c, from, to); return { c, name: COMPANIES[c].short, revenueAED: pl.netRevenue * FX_TO_AED[COMPANIES[c].currency], netAED: pl.net * FX_TO_AED[COMPANIES[c].currency] }; });
}
export function inventoryByCategory(s: State, sc: Scope, from: string, to: string, allowed?: CompanyId[]) {
  const stock = stockByItem(s, sc, allowed); const tp = topProducts(s, sc, from, to, allowed);
  return CATEGORIES.map((cat) => {
    const val = stock.filter((x) => ITEM[x.item].category === cat).reduce((a, x) => a + x.val, 0);
    const cogs = tp.filter((x) => ITEM[x.item].category === cat).reduce((a, x) => a + x.cost, 0);
    const days = Math.max(1, diffDays(to, from) + 1);
    return { category: cat, value: r2(val), cogs: r2(cogs), turnover: val ? r2((cogs / val) * (365 / days)) : 0, daysOnHand: cogs ? Math.round((val / cogs) * days) : 0 };
  });
}
export function docsIn(s: State, sc: Scope, type: Doc['type'], allowed?: CompanyId[]) { const cos = scopeCos(sc, allowed); return s.docs.filter((d) => d.type === type && cos.includes(d.c)); }

/** Outstanding receivables or payables as they stood on a date, rebuilt from payment allocations and returns. */
export function outstandingAsOf(s: State, sc: Scope, kind: 'Customer' | 'Supplier', asOf: string, allowed?: CompanyId[]) {
  const cos = scopeCos(sc, allowed); const paid = new Map<string, number>();
  const invType = kind === 'Customer' ? 'Sales Invoice' : 'Purchase Invoice';
  for (const d of s.docs) {
    if (!cos.includes(d.c) || d.d > asOf) continue;
    if ((d.type === 'Payment Entry' || d.type === 'Rebate Note') && d.refs) for (const r of d.refs) paid.set(r.no, (paid.get(r.no) || 0) + r.amount);
    if (d.type === invType && d.isReturn && d.returnAgainst) paid.set(d.returnAgainst, (paid.get(d.returnAgainst) || 0) + d.grand);
    if (d.type === 'Purchase Return' && d.invoice) paid.set(d.invoice, (paid.get(d.invoice) || 0) + d.grand);
    if (d.adv) paid.set(d.no, (paid.get(d.no) || 0) + d.adv.reduce((a, x) => a + x.net + x.tax, 0));
  }
  let amount = 0, count = 0, overdue = 0, overdueCount = 0;
  for (const d of s.docs) {
    if ((d.type !== invType && !(kind === 'Customer' && d.type === 'Advance Invoice')) || d.isReturn || !cos.includes(d.c) || d.d > asOf || (sc === 'ALL' && d.internal)) continue;
    const o = d.grand - (paid.get(d.no) || 0); if (o <= 0.01) continue;
    const v = toScope(kind === 'Supplier' ? o * d.ex : o, d.c, sc); amount += v; count++;
    if ((d.due || d.d) < asOf) { overdue += v; overdueCount++; }
  }
  return { amount: r2(amount), count, overdue: r2(overdue), overdueCount };
}
export function balanceAt(s: State, sc: Scope, codes: string[], asOf: string, allowed?: CompanyId[]) {
  const b = balances(s, sc, null, asOf, { pcv: true, allowed }); return r2(codes.reduce((a, k) => a + (b[k] || 0), 0));
}

// ---------------- corporate tax, Zakat and income tax (estimates) ----------------
/** Zakat is 2.5% for a Hijri (354-day) year; a Gregorian financial year uses 2.5% × 365/354. */
const ZAKAT_RATE = 2.5778;
type TaxLine = { label: string; amount: number; kind?: 'total' | 'sub' | 'note'; pct?: string };

export function profitTax(s: State, c: CompanyId, year: string, gccPct: number) {
  const from = `${year}-01-01`, to = s.today < `${year}-12-31` ? s.today : `${year}-12-31`;
  const pbt = profitLoss(s, c, from, to).pbt; const profit = Math.max(pbt, 0); const foreign = (100 - gccPct) / 100;
  const lines: TaxLine[] = [{ label: 'Accounting profit before tax (year to date)', amount: pbt }];
  let total = 0;
  if (c === 'AE') {
    const band = 375000; const taxable = Math.max(profit - band, 0); total = taxable * 0.09;
    lines.push({ label: 'Less: amount taxed at 0%', amount: -Math.min(profit, band) }, { label: 'Taxable income at 9%', amount: taxable, kind: 'sub' }, { label: 'UAE corporate tax at 9%', amount: total, kind: 'total' });
  } else if (c === 'SA') {
    const open = balances(s, c, null, `${Number(year) - 1}-12-31`, { pcv: true }); const now = balances(s, c, null, to, { pcv: true });
    const equity = -((open['3100'] || 0) + (open['3200'] || 0)); const fixed = (now['1600'] || 0) + (now['1610'] || 0);
    const base = Math.max(equity + profit - fixed, profit); const zakat = (base * (gccPct / 100) * ZAKAT_RATE) / 100; const itax = profit * foreign * 0.2; total = zakat + itax;
    lines.push({ label: 'Add: share capital and retained earnings at start of year', amount: equity }, { label: 'Less: net book value of fixed assets', amount: -fixed },
      { label: 'Zakat base (never below the year’s profit)', amount: base, kind: 'sub' },
      { label: `Zakat at ${ZAKAT_RATE}% on the ${gccPct}% Saudi / GCC-owned share`, amount: zakat },
      { label: `Income tax at 20% on the ${100 - gccPct}% foreign-owned share of profit`, amount: itax },
      { label: 'Total Zakat and income tax', amount: total, kind: 'total' });
  } else {
    total = profit * foreign * 0.1;
    lines.push({ label: `Profit attributable to foreign (non-GCC) owners, ${100 - gccPct}%`, amount: profit * foreign, kind: 'sub' },
      { label: `Qatari / GCC-owned share, exempt (${gccPct}%)`, amount: -(profit * gccPct) / 100, kind: 'note' },
      { label: 'Qatar income tax at 10%', amount: total, kind: 'total' });
  }
  let booked = 0; for (const g of s.gl) if (g.c === c && g.a === '7100' && g.d >= from && g.d <= to && g.vt !== 'Period Closing Voucher') booked += g.dr - g.cr;
  return { lines, total: r2(total), booked: r2(booked), diff: r2(r2(total) - r2(booked)), to };
}
