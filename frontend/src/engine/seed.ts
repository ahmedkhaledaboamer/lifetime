// Deterministic two-year business simulation (Jan 2025 to the demo date) for the three companies.
// It drives the same engine functions the UI uses, so every figure on screen is traceable to
// a posted document. The fixed random seed means the data is identical on every load.
import {
  COMPANY_IDS, CompanyId, COMPANIES, ITEMS, ITEM, CUSTOMERS, CUSTOMER, SUPPLIER, WAREHOUSES, FX_TO_AED, rateOn, Item,
} from '../data/masters';
import { addDays, daysInMonth, dow, r2, rng, monthEnd } from '../lib/format';
import { seedMore } from './seedMore';
import { seedHRHistory, seedHRSchedule, seedHRLate } from './seedHR';
import { HR_GO_LIVE } from '../data/hr';
import * as E from './core';

export const DEMO_TODAY = '2026-12-14';
const SCALE: Record<CompanyId, number> = { AE: 1, SA: 0.78, QA: 0.27 };
const SEASON = [1.2, 1.0, 0.95, 0.85, 0.8, 0.75, 0.75, 0.85, 1.0, 1.05, 1.1, 1.15];

const local = (aed: number, c: CompanyId) => aed / FX_TO_AED[COMPANIES[c].currency];
export function sellRate(item: Item, c: CompanyId) {
  const v = local(item.price, c); return v >= 100 ? Math.round(v) : Math.round(v * 4) / 4;
}
const costLocal = (item: Item, c: CompanyId) => r2(local(item.cost, c));

function supplierFor(item: Item, c: CompanyId) {
  if (c === 'SA' && item.category === 'Nutrition') return 'SUP-13';
  if (c === 'SA' && item.code === 'AC-FL01') return 'SUP-12';
  if (c === 'QA' && item.category === 'Accessories') return 'SUP-15';
  const sup = SUPPLIER[item.supplier];
  if (c !== 'AE' && sup.country === 'UAE') return 'SUP-17'; // sourced from LTF UAE (inter-company)
  return item.supplier;
}
const supplierRate = (item: Item, sup: string, c: CompanyId) => {
  const s = SUPPLIER[sup];
  if (s.internal) return r2(item.cost * 1.08); // AED transfer price, cost + 8%
  return r2((item.cost * (s.currency === 'USD' || s.currency === 'EUR' ? 0.93 : 1)) / FX_TO_AED[s.currency]);
};

export function buildSeed(today = DEMO_TODAY): E.State {
  const s = E.newState(today);
  const R = rng(20261214);
  const start = '2025-01-01';
  const queue = new Map<string, (() => void)[]>();
  const at = (d: string, fn: () => void) => { if (d > today) return; const q = queue.get(d) || []; q.push(fn); queue.set(d, q); };
  const onOrder: Record<string, number> = {};
  const lcvPayable: Record<CompanyId, number> = { AE: 0, SA: 0, QA: 0 };
  const salesByMonth: Record<string, number> = {};
  const tryDo = <T,>(fn: () => T): T | undefined => { try { return fn(); } catch (e) { if (e instanceof E.ErpError) return undefined; throw e; } };
  const as = <T,>(user: string, fn: () => T) => { const prev = s.user; s.user = user; try { return fn(); } finally { s.user = prev; } };
  seedHRHistory(s); seedHRSchedule(s, at, today);

  // ---------- opening balances (1 Jan 2025) ----------
  for (const c of COMPANY_IDS) {
    const k = SCALE[c]; const whs = WAREHOUSES[c];
    const stock: { wh: string; item: string; qty: number; rate: number; exp?: string }[] = [];
    for (const it of ITEMS) {
      const m = it.demand * k;
      stock.push({ wh: whs[0].name, item: it.code, qty: Math.max(2, Math.ceil(m * 1.8)), rate: costLocal(it, c) });
      if (whs[1] && it.category !== 'Nutrition' && R.chance(0.5)) stock.push({ wh: whs[1].name, item: it.code, qty: Math.max(1, Math.ceil(m * 0.15)), rate: costLocal(it, c) });
      if (whs[2] && it.category === 'Nutrition') stock.push({ wh: whs[2].name, item: it.code, qty: Math.max(6, Math.ceil(m * 0.12)), rate: costLocal(it, c), exp: addDays('2026-10-15', R.int(0, 110)) });
    }
    const cur = COMPANIES[c].currency; const L = (aed: number) => r2(local(aed * (c === 'AE' ? 1 : c === 'SA' ? 0.8 : 0.3), c));
    E.postOpening(s, c, start, stock, [
      { a: '1110', dr: L(60000), cr: 0 }, { a: '1120', dr: L(2600000), cr: 0 }, { a: '1130', dr: L(300000), cr: 0 },
      { a: '1600', dr: L(900000), cr: 0 }, { a: '1610', dr: 0, cr: L(150000) }, { a: '3100', dr: 0, cr: L(3000000) },
    ]);
    void cur;
  }

  // ---------- helpers ----------
  const custOf = (c: CompanyId) => CUSTOMERS.filter((x) => x.company === c && !x.internal);
  const avail = (c: CompanyId, wh: string, item: string) => E.bin(s, c, wh, item).qty;
  const fitLines = (c: CompanyId, wh: string, lines: { item: string; qty: number; uom: string; cf: number; rate: number }[]) =>
    lines.map((l) => { const a = Math.floor(avail(c, wh, l.item) / l.cf); return { ...l, qty: Math.min(l.qty, a) }; }).filter((l) => l.qty > 0);

  function schedulePayment(inv: E.Doc) {
    const cust = CUSTOMER[inv.party!]; if (!cust) return;
    if (cust.group === 'Walk-in') { E.createPayment(s, { c: inv.c, d: inv.d, payType: 'Receive', party: cust.id, amount: inv.grand, refs: [{ no: inv.no, amount: inv.grand }], account: '1110', mode: R.chance(0.6) ? 'Card' : 'Cash' }); return; }
    const delay = cust.reliability === 'good' ? R.int(-6, 8) : cust.reliability === 'average' ? R.int(0, 28) : R.int(18, 75);
    const payDay = addDays(inv.due!, delay);
    if (cust.pdc && R.chance(0.55) && !cust.internal) {
      const recv = addDays(inv.d, R.int(5, 12));
      at(recv, () => {
        if ((inv.outstanding ?? 0) <= 0.01) return;
        const ch = E.addCheque(s, { c: inv.c, no: String(100000 + R.int(0, 899999)), bank: R.pick(inv.c === 'AE' ? ['Emirates NBD', 'ADCB', 'Mashreq', 'FAB'] : inv.c === 'SA' ? ['Al Rajhi Bank', 'SNB', 'Riyad Bank'] : ['QNB', 'Commercial Bank']), party: cust.id, pt: 'Customer', type: 'Received', amount: inv.outstanding!, received: recv, chequeDate: inv.due!, status: 'In Hand', invoice: inv.no });
        at(inv.due!, () => { E.chequeAction(s, { id: ch.id, action: 'Deposit', d: inv.due }); const clr = addDays(inv.due!, 2);
          at(clr, () => { if (cust.reliability === 'slow' && R.chance(0.06)) { E.chequeAction(s, { id: ch.id, action: 'Bounce', d: clr }); at(addDays(clr, 20), () => { if (inv.outstanding! > 0.01) E.createPayment(s, { c: inv.c, d: addDays(clr, 20), payType: 'Receive', party: cust.id, amount: inv.outstanding!, refs: [{ no: inv.no, amount: inv.outstanding! }], ref: 'Replacement for bounced cheque ' + ch.no }); }); }
            else E.chequeAction(s, { id: ch.id, action: 'Clear', d: clr }); }); });
      });
      return;
    }
    at(payDay, () => { const o = inv.outstanding ?? 0; if (o <= 0.01) return; E.createPayment(s, { c: inv.c, d: payDay, payType: 'Receive', party: cust.id, amount: o, refs: [{ no: inv.no, amount: o }], mode: 'Bank Transfer', ref: `TT${R.int(100000, 999999)}` }); });
  }

  function scheduleSupplierPayment(pinv: E.Doc) {
    const sup = SUPPLIER[pinv.party!];
    const payDay = addDays(pinv.due!, R.int(-3, 9));
    at(payDay, () => {
      const o = pinv.outstanding ?? 0; if (o <= 0.01) return;
      const aed = o * rateOn(pinv.cur, 'AED', payDay);
      if (payDay >= addDays(today, -5) && aed > s.thresholds.paymentApprovalAED) { as('Priya Nair', () => E.createPaymentRequest(s, { c: pinv.c, d: payDay, supplier: sup.id, refs: [{ no: pinv.no, amount: o }] })); return; }
      E.createPayment(s, { c: pinv.c, d: payDay, payType: 'Pay', party: sup.id, amount: o, refs: [{ no: pinv.no, amount: o }], ref: `TT${R.int(100000, 999999)}` });
    });
  }

  function receivePO(po: E.Doc, d: string) {
    at(d, () => {
      if (po.status !== 'To Receive and Bill') return;
      const sup = SUPPLIER[po.party!];
      const pr = E.createPurchaseReceipt(s, { c: po.c, d, supplier: po.party!, lines: po.lines!, from: po.no });
      po.lines!.forEach((l) => (onOrder[`${po.c}|${l.item}`] = Math.max(0, (onOrder[`${po.c}|${l.item}`] || 0) - l.qty * l.cf)));
      if (sup.currency === 'USD' || sup.currency === 'EUR') {
        const val = pr.lines!.reduce((a, l) => a + l.qty * l.cf * (l.valRate ?? 0), 0);
        const charges = [{ desc: 'Sea freight & insurance', amount: r2(val * 0.04) }, { desc: 'Customs duty 5%', amount: r2(val * 1.04 * 0.05) }, { desc: 'Clearing & DO charges', amount: r2(local(650, po.c)) }];
        E.createLandedCost(s, { c: po.c, d, receipts: [pr.no], charges, remarks: `Import charges for ${pr.no}` });
        lcvPayable[po.c] += charges.reduce((a, x) => a + x.amount, 0);
      }
      const bd = addDays(d, R.int(1, 3));
      at(bd, () => { const pinv = E.createPurchaseInvoice(s, { c: po.c, d: bd, supplier: po.party!, lines: pr.lines!, from: pr.no, billNo: `${sup.id.replace('SUP-', 'B')}-${R.int(10000, 99999)}` }); scheduleSupplierPayment(pinv); });
    });
  }

  function replenish(c: CompanyId, d: string, growth: number) {
    const wh = E.mainWh(c); const bySup: Record<string, any[]> = {};
    for (const it of ITEMS) {
      const m = it.demand * SCALE[c] * growth;
      const have = avail(c, wh, it.code) + (onOrder[`${c}|${it.code}`] || 0);
      const reorder = Math.max(2, Math.ceil(m * 0.9)); const target = Math.max(4, Math.ceil(m * 2.3));
      if (have >= reorder) continue;
      if (d >= addDays(today, -12) && ['SM-CC03', 'TM-C900', 'NU-PRE3', 'AC-JR01'].includes(it.code) && c === 'AE') continue; // leave a few low-stock alerts at demo date
      const sup = supplierFor(it, c);
      const box = Object.values(it.uoms).sort((a, b) => b - a)[0];
      let q = target - have; if (box > 1) q = Math.ceil(q / box) * box;
      (bySup[sup] = bySup[sup] || []).push({ item: it.code, qty: q, uom: it.uom, cf: 1, rate: supplierRate(it, sup, c) });
    }
    for (const [sup, lines] of Object.entries(bySup)) {
      const S = SUPPLIER[sup];
      let use = lines;
      if (S.internal) {
        // LTF UAE ships from its own stock and invoices the sister company (inter-company)
        const fitted = fitLines('AE', E.mainWh('AE'), lines.map((l) => ({ ...l, rate: l.rate })));
        if (!fitted.length) continue;
        const cust = c === 'SA' ? 'CUS-035' : 'CUS-036';
        const si = tryDo(() => E.createSalesInvoice(s, { c: 'AE', d, customer: cust, lines: fitted, remarks: `Inter-company supply to ${COMPANIES[c].short}` }));
        if (!si) continue;
        schedulePayment(si);
        use = fitted;
      }
      const mr = E.createMaterialRequest(s, { c, d, lines: use.map((l) => ({ item: l.item, qty: l.qty, uom: l.uom })), auto: true });
      const recent = d >= addDays(today, -3);
      const po = as('Daniel Costa', () => E.createPurchaseOrder(s, { c, d, supplier: sup, lines: use, from: mr.no, autoApprove: !recent || !!S.internal }));
      use.forEach((l) => (onOrder[`${c}|${l.item}`] = (onOrder[`${c}|${l.item}`] || 0) + l.qty));
      if (po.status === 'Pending Approval') { use.forEach((l) => (onOrder[`${c}|${l.item}`] -= l.qty)); continue; }
      receivePO(po, addDays(d, S.internal ? R.int(4, 6) : R.int(Math.max(2, S.leadDays - 4), S.leadDays + 5)));
    }
  }

  function monthlySales(c: CompanyId, ym: string, growth: number, season: number) {
    const custs = custOf(c); const nInv = Math.round((c === 'AE' ? 46 : c === 'SA' ? 38 : 18) * season);
    const dim = daysInMonth(ym);
    const invs = Array.from({ length: nInv }, () => ({ cust: R.weighted(custs, (x) => x.weight), day: R.int(1, dim), lines: new Map<string, number>() }));
    for (const it of ITEMS) {
      const exp = it.demand * SCALE[c] * season * growth * (0.82 + R.next() * 0.36);
      let units = Math.floor(exp) + (R.chance(exp - Math.floor(exp)) ? 1 : 0);
      const box = Math.max(...Object.values(it.uoms));
      while (units > 0) {
        const chunk = it.price >= 3000 ? R.int(1, 3) : it.price >= 500 ? R.int(1, 6) : box > 1 ? box * R.int(1, 4) : R.int(5, 30);
        const q = Math.min(units, chunk); units -= q;
        const inv = it.price >= 3000 || box > 1 && q >= box ? R.pick(invs.filter((x) => x.cust.group !== 'Walk-in')) ?? R.pick(invs) : R.pick(invs);
        inv.lines.set(it.code, (inv.lines.get(it.code) || 0) + q);
      }
    }
    for (const inv of invs) {
      if (!inv.lines.size) continue;
      const d = `${ym}-${String(inv.day).padStart(2, '0')}`; if (d > today) continue;
      at(d, () => sellOne(c, d, inv.cust.id, inv.lines));
    }
  }

  function sellOne(c: CompanyId, d: string, custId: string, qty: Map<string, number>) {
    const cust = CUSTOMER[custId]; const disc = cust.discount / 100;
    let lines = [...qty.entries()].map(([code, q]) => {
      const it = ITEM[code]; const box = Object.entries(it.uoms).find(([u, f]) => f > 1 && q % f === 0 && q >= f);
      const [uom, cf] = box ? box : [it.uom, 1];
      return { item: code, qty: q / cf, uom, cf, rate: r2(sellRate(it, c) * cf * (1 - disc)) };
    });
    const whs = WAREHOUSES[c]; const wh = whs[1] && R.chance(0.15) ? whs[1].name : whs[0].name;
    lines = fitLines(c, wh, lines);
    if (!lines.length) return;
    const recent = d > addDays(today, -9);
    const b2b = cust.group === 'Gym Chain' || cust.group === 'Hotel & Corporate';
    let inv: E.Doc | undefined;
    if (b2b) {
      const qd = addDays(d, -R.int(4, 14));
      const q = as('Sara Al Mansoori', () => E.createQuotation(s, { c, d: qd < start ? start : qd, customer: custId, lines }));
      const so = as('Sara Al Mansoori', () => E.createSalesOrder(s, { c, d: addDays(d, -R.int(1, 3)), customer: custId, lines, from: q.no, skipCredit: true }));
      if (recent && R.chance(0.45)) return; // still open: to deliver and bill
      const dn = tryDo(() => E.createDeliveryNote(s, { c, d, customer: custId, lines, wh, from: so.no }));
      if (!dn) { so.status = 'To Deliver and Bill'; return; }
      if (recent && R.chance(0.3)) return; // delivered, not billed yet
      inv = E.createSalesInvoice(s, { c, d, customer: custId, lines: dn.lines!, from: dn.no });
    } else if (cust.group !== 'Walk-in') {
      const so = as('Neha Varghese', () => E.createSalesOrder(s, { c, d: addDays(d, -1), customer: custId, lines, skipCredit: true }));
      if (recent && R.chance(0.35)) return;
      inv = tryDo(() => E.createSalesInvoice(s, { c, d, customer: custId, lines, from: so.no, wh }));
    } else {
      inv = tryDo(() => E.createSalesInvoice(s, { c, d, customer: custId, lines, wh }));
    }
    if (!inv) return;
    salesByMonth[`${c}|${d.slice(0, 7)}`] = (salesByMonth[`${c}|${d.slice(0, 7)}`] || 0) + inv.net;
    if (inv.einv && d < addDays(today, -1)) E.submitEinvoice(s, { no: inv.no, d, id: fakeId(inv.no) });
    schedulePayment(inv);
    if (R.chance(0.012) && cust.group !== 'Walk-in') {
      const rd = addDays(d, R.int(6, 20)); const l = inv.lines![0];
      at(rd, () => { const ret = tryDo(() => E.createSalesInvoice(s, { c, d: rd, customer: custId, lines: [{ ...l, qty: 1, batches: undefined, serials: undefined }], isReturn: true, returnAgainst: inv!.no, remarks: 'Goods returned: damaged in transit' })); if (ret?.einv) E.submitEinvoice(s, { no: ret.no, d: rd, id: fakeId(ret.no) }); });
    }
  }

  function monthlyExpenses(c: CompanyId, ym: string) {
    const k = c === 'AE' ? 1 : c === 'SA' ? 0.76 : 0.27; const v = COMPANIES[c].vatRate / 100;
    const L = (aed: number) => r2(local(aed * k * (0.95 + R.next() * 0.1), c));
    const exp = (day: number, title: string, a: string, amt: number, vat = false, credit = '1120') => {
      const d = `${ym}-${String(Math.min(day, daysInMonth(ym))).padStart(2, '0')}`; if (d > today) return;
      at(d, () => { const tax = vat ? r2(amt * v) : 0; E.createJournal(s, { c, d, title, lines: [{ a, dr: amt, cr: 0 }, ...(tax ? [{ a: '1400', dr: tax, cr: 0 }] : []), { a: credit, dr: 0, cr: r2(amt + tax) }] }); });
    };
    exp(1, 'Warehouse & showroom rent', '6200', L(52000), c !== 'QA');
    { const pay = L(162000); if (ym < HR_GO_LIVE) exp(25, 'Monthly payroll', '6100', pay); } // from go-live, payruns in HR post salaries
    exp(28, 'Electricity, water & telecom', '6300', L(9500), true);
    exp(15, 'Digital marketing & events', '6400', L(24000), true);
    exp(20, 'Office & administrative expenses', '6800', L(15000), true);
    exp(26, 'Bank charges', '6700', L(1900));
    const md = monthEnd(ym + '-01');
    if (md <= today) {
      at(md, () => {
        const logi = r2((salesByMonth[`${c}|${ym}`] || 0) * 0.018);
        if (logi > 0) E.createJournal(s, { c, d: md, title: 'Outbound delivery & logistics', lines: [{ a: '6500', dr: logi, cr: 0 }, { a: '1120', dr: 0, cr: logi }] });
        { const dep9 = L(9000); E.createJournal(s, { c, d: md, title: 'Monthly depreciation', lines: [{ a: '6600', dr: dep9, cr: 0 }, { a: '1610', dr: 0, cr: dep9 }] }); }
        { let due = 0; for (const g of s.gl) if (g.c === c && g.a === '2300') due += g.cr - g.dr; lcvPayable[c] = 0; const x = r2(due); if (x > 0) E.createJournal(s, { c, d: md, title: 'Settlement of freight, customs, import VAT & clearing', lines: [{ a: '2300', dr: x, cr: 0 }, { a: '1120', dr: 0, cr: x }] }); }
        // sweep collections and cash into the operating bank
        let b30 = 0, cash = 0; for (const g of s.gl) if (g.c === c) { if (g.a === '1130') b30 += g.dr - g.cr; if (g.a === '1110') cash += g.dr - g.cr; }
        const sweep = r2(b30 - local(200000, c) * k), dep = r2(cash - local(40000, c) * k);
        const rows: any[] = []; if (sweep > 0) rows.push({ a: '1130', dr: 0, cr: sweep }); if (dep > 0) rows.push({ a: '1110', dr: 0, cr: dep });
        const tot = r2((sweep > 0 ? sweep : 0) + (dep > 0 ? dep : 0)); if (tot > 0) E.createJournal(s, { c, d: md, title: 'Bank sweep: collections & cash deposit', lines: [{ a: '1120', dr: tot, cr: 0 }, ...rows] });
      });
    }
  }

  function vatSettlement(c: CompanyId, d: string, qEnd: string) {
    if (COMPANIES[c].vatRate === 0) return;
    at(d, () => {
      let out = 0, inp = 0; for (const g of s.gl) if (g.c === c && g.d <= qEnd) { if (g.a === '2200') out += g.cr - g.dr; if (g.a === '1400') inp += g.dr - g.cr; }
      out = r2(out); inp = r2(inp); const net = r2(out - inp);
      E.createJournal(s, { c, d, title: `VAT return settlement · quarter ending ${qEnd}`, lines: [{ a: '2200', dr: out, cr: 0 }, { a: '1400', dr: 0, cr: inp }, net >= 0 ? { a: '1120', dr: 0, cr: net } : { a: '1120', dr: -net, cr: 0 }] });
    });
  }

  // ---------- plan the calendar ----------
  for (let y = 2025; y <= Number(today.slice(0, 4)); y++) for (let m = 1; m <= 12; m++) {
    const ym = `${y}-${String(m).padStart(2, '0')}`; if (ym + '-01' > today) break;
    const growth = y === 2025 ? 1 : 1.13;
    for (const c of COMPANY_IDS) {
      at(ym + '-01', () => monthlySales(c, ym, growth, SEASON[m - 1]));
      monthlyExpenses(c, ym);
      if ([1, 4, 7, 10].includes(m)) { const qEnd = monthEnd(`${m === 1 ? y - 1 : y}-${String(m === 1 ? 12 : m - 1).padStart(2, '0')}-01`); if (qEnd >= start) vatSettlement(c, `${ym}-28`, qEnd); }
      if (m % 3 === 0) at(`${ym}-${String(R.int(10, 25)).padStart(2, '0')}`, () => damaged(c, ym));
      at(`${ym}-03`, () => topUpShowroom(c, ym));
    }
  }
  function damaged(c: CompanyId, ym: string) {
    const it = R.pick(ITEMS.filter((x) => x.category === 'Accessories')); const wh = E.mainWh(c); const q = Math.min(R.int(2, 8), avail(c, wh, it.code));
    if (q > 0) as('Imran Sheikh', () => tryDo(() => E.createStockEntry(s, { c, d: `${ym}-${String(R.int(10, 25)).padStart(2, '0')}`, purpose: 'Material Issue', wh, lines: [{ item: it.code, qty: q }], reason: 'Damaged', remarks: 'Damaged during handling, written off' })));
  }
  function topUpShowroom(c: CompanyId, ym: string) {
    const whs = WAREHOUSES[c]; if (!whs[1]) return;
    const picks = ITEMS.filter((x) => x.category !== 'Nutrition').filter(() => R.chance(0.18));
    const lines = picks.map((it) => ({ item: it.code, qty: it.price >= 3000 ? 1 : it.price >= 500 ? R.int(1, 3) : R.int(6, 20) })).filter((l) => avail(c, whs[0].name, l.item) >= l.qty * 3);
    if (lines.length) as('Imran Sheikh', () => tryDo(() => E.createStockEntry(s, { c, d: `${ym}-03`, purpose: 'Material Transfer', wh: whs[0].name, toWh: whs[1].name, lines, remarks: 'Monthly showroom replenishment' })));
  }

  // ---------- run the simulation day by day ----------
  for (let d = start; d <= today; d = addDays(d, 1)) {
    const growth = d < '2026-01-01' ? 1 : 1.13;
    if (dow(d) === 1 || d.endsWith('-01') || d.endsWith('-15')) for (const c of COMPANY_IDS) replenish(c, d, growth * SEASON[Number(d.slice(5, 7)) - 1]);
    const fns = queue.get(d); if (fns) { for (let i = 0; i < fns.length; i++) fns[i](); queue.delete(d); }
    if (d === '2025-12-31') for (const c of COMPANY_IDS) E.closePeriodYear(s, c, '2025');
  }

  s.seeding = false;
  scenarios(s, R, today, as, tryDo);
  seedMore(s);
  seedHRLate(s);
  s.notes = s.notes.slice(0, 12);

  // e-invoicing allowance counter: UAE invoices this calendar year
  s.einvUsed = s.docs.filter((d) => d.type === 'Sales Invoice' && d.c === 'AE' && d.einv?.status === 'Accepted' && d.d.startsWith(today.slice(0, 4))).length;
  // close every month before last month
  for (const c of COMPANY_IDS) for (let d = start; d < today.slice(0, 7) + '-01'; d = addDays(monthEnd(d), 1)) { const mo = d.slice(0, 7); if (mo < '2026-11') s.closedPeriods[`${c}|${mo}`] = { by: 'Priya Nair', on: addDays(monthEnd(d), 10) }; }
  s.seeding = false; s.user = 'System';
  return s;
}

export const fakeId = (no: string) => {
  let h = 2166136261; for (const ch of no) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  const hex = (n: number) => (n >>> 0).toString(16).padStart(8, '0');
  const a = hex(h), b = hex(Math.imul(h, 2654435761)), c2 = hex(Math.imul(h ^ 0x5bd1e995, 1597334677));
  return `${a}-${b.slice(0, 4)}-4${b.slice(5, 8)}-a${c2.slice(1, 4)}-${c2}${a.slice(0, 4)}`;
};

// Hand-written scenarios near the demo date, so every workflow has live work waiting.
function scenarios(s: E.State, R: ReturnType<typeof rng>, today: string, as: any, tryDo: any) {
  const d1 = addDays(today, -1), d2 = addDays(today, -2), d3 = addDays(today, -3), d5 = addDays(today, -5);
  // 1. RFQ with three supplier quotations waiting for comparison
  const mr = as('Imran Sheikh', () => E.createMaterialRequest(s, { c: 'AE', d: addDays(today, -7), lines: [{ item: 'TM-C900', qty: 12 }, { item: 'BK-AIR', qty: 10 }], remarks: 'Q1 gym fit-out pipeline (FitZone new branches)' }));
  const rfq = as('Daniel Costa', () => E.createRFQ(s, { c: 'AE', d: addDays(today, -6), lines: [{ item: 'TM-C900', qty: 12 }, { item: 'BK-AIR', qty: 10 }], suppliers: ['SUP-01', 'SUP-16', 'SUP-03'], from: mr.no }));
  const quotes: [string, number, number, number, string][] = [['SUP-01', 2420, 610, 32, 'USD'], ['SUP-16', 2580, 585, 24, 'USD'], ['SUP-03', 2310, 560, 18, 'EUR']];
  for (const [sup, a, b, lead, cur] of quotes) as('Daniel Costa', () => E.createSupplierQuotation(s, { c: 'AE', d: addDays(today, -4), supplier: sup, from: rfq.no, leadDays: lead, cur, lines: [{ item: 'TM-C900', qty: 12, rate: a }, { item: 'BK-AIR', qty: 10, rate: b }] }));

  // 2. Sales order blocked by credit limit
  as('Neha Varghese', () => E.createSalesOrder(s, { c: 'AE', d: d2, customer: 'CUS-002', lines: [{ item: 'TM-H500', qty: 6, rate: 5200 }, { item: 'BK-S300', qty: 6, rate: 4200 }, { item: 'AC-YM6', qty: 2, uom: 'Carton', cf: 40, rate: 1800 }], remarks: 'New studio opening in JLT' }));
  as('Sara Al Mansoori', () => E.createSalesOrder(s, { c: 'SA', d: d1, customer: 'CUS-016', lines: [{ item: 'SM-CC03', qty: 3, rate: sellRate(ITEM['SM-CC03'], 'SA') }, { item: 'SM-LP04', qty: 3, rate: sellRate(ITEM['SM-LP04'], 'SA') }, { item: 'TM-C900', qty: 8, rate: sellRate(ITEM['TM-C900'], 'SA') }], remarks: 'Dammam flagship refit' }));
  // 3. Large purchase order waiting for approval
  as('Daniel Costa', () => E.createPurchaseOrder(s, { c: 'AE', d: d1, supplier: 'SUP-04', lines: [{ item: 'SM-SM02', qty: 6, rate: 7400 }, { item: 'SM-CC03', qty: 6, rate: 8900 }, { item: 'SM-MP07', qty: 4, rate: 5800 }], remarks: 'Stock for Q1 corporate wellness tenders' }));
  // 4. Supplier payment request above the limit
  const open = s.docs.filter((d) => d.type === 'Purchase Invoice' && d.c === 'AE' && (d.outstanding ?? 0) > 0 && d.cur === 'USD' && !s.approvals.some((a) => a.docNo && s.idx.get(a.docNo)?.refs?.some((r) => r.no === d.no)));
  if (open.length) as('Rahul Menon', () => E.createPaymentRequest(s, { c: 'AE', d: d1, supplier: open[0].party!, refs: open.slice(0, 1).map((x) => ({ no: x.no, amount: x.outstanding! })), remarks: 'Release before Chinese New Year shutdown' }));
  // 5. Journal entries for approval: one pending, one returned
  as('Rahul Menon', () => E.createJournal(s, { c: 'AE', d: today, title: 'Year-end staff bonus accrual', requireApproval: true, lines: [{ a: '6100', dr: 185000, cr: 0 }, { a: '2400', dr: 0, cr: 185000 }], remarks: 'Accrual per HR bonus schedule FY2026' }));
  const je2 = as('Faisal Al Qahtani', () => E.createJournal(s, { c: 'SA', d: d3, title: 'Reclassify marketing prepayment', requireApproval: true, lines: [{ a: '1500', dr: 42000, cr: 0 }, { a: '6400', dr: 0, cr: 42000 }] }));
  as('Priya Nair', () => E.decideApproval(s, { id: je2.approval!, action: 'Return', comment: 'Attach the agency contract and split by quarter, please.', d: d2 }));
  // 6. Stock count variance waiting for Inventory Manager
  const wh = WAREHOUSES.AE[2].name; const ym = E.bin(s, 'AE', wh, 'AC-YM6').qty; const fr = E.bin(s, 'AE', wh, 'AC-FR45').qty;
  as('Rahul Menon', () => tryDo(() => E.createStockReconciliation(s, { c: 'AE', d: d1, wh, counts: [{ item: 'AC-YM6', counted: Math.max(0, ym - 7) }, { item: 'AC-FR45', counted: fr + 2 }], requireApproval: true, remarks: 'Cycle count, aisle B' })));
  // 7. Approval history: an approved PO and a rejected SO
  const po2 = as('Daniel Costa', () => E.createPurchaseOrder(s, { c: 'SA', d: d5, supplier: 'SUP-13', lines: [{ item: 'NU-WPI2', qty: 600, rate: 160 }, { item: 'NU-WPC1', qty: 500, rate: 88 }] }));
  if (po2.approval) as('Omar Haddad', () => E.decideApproval(s, { id: po2.approval, action: 'Approve', comment: 'Approved. Ramadan promotion stock.', d: d3 }));
  const so3 = as('Neha Varghese', () => E.createSalesOrder(s, { c: 'AE', d: d5, customer: 'CUS-007', lines: [{ item: 'SM-LP04', qty: 4, rate: 12400 }, { item: 'SM-SM02', qty: 4, rate: 11500 }] }));
  if (so3.approval) as('Sara Al Mansoori', () => E.decideApproval(s, { id: so3.approval, action: 'Reject', comment: 'Customer has invoices over 60 days. Collect first.', d: d3 }));
  // 8. Open quotations and a lost one
  as('Sara Al Mansoori', () => E.createQuotation(s, { c: 'AE', d: d2, customer: 'CUS-004', lines: [{ item: 'RC-IB01', qty: 2, rate: 8500 }, { item: 'RC-CP01', qty: 4, rate: 3705 }, { item: 'RC-MG01', qty: 10, rate: 655 }], remarks: 'Spa recovery zone' }));
  as('Sara Al Mansoori', () => E.createQuotation(s, { c: 'QA', d: d3, customer: 'CUS-027', lines: [{ item: 'TM-C900', qty: 4, rate: sellRate(ITEM['TM-C900'], 'QA') }, { item: 'EL-X700', qty: 2, rate: sellRate(ITEM['EL-X700'], 'QA') }] }));
  // 9. Two recent invoices still waiting for e-invoice submission
  // (any invoice from the last day was left pending by the simulation)
  void R;
}
