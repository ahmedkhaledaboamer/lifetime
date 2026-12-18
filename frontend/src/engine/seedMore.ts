// Demo records for the additional documents, added after the main simulation so the seeded history is unchanged.
import * as E from './core';
import * as M from './more';
import { CUSTOMER, ITEMS, WAREHOUSES, CompanyId } from '../data/masters';
import { addDays } from '../lib/format';

export function seedMore(s: E.State) {
  const prevSeeding = s.seeding, prevUser = s.user; s.seeding = true;
  const as = (user: string, fn: () => void) => { s.user = user; try { fn(); } catch (e) { if (!(e instanceof E.ErpError)) throw e; console.warn('seedMore:', (e as Error).message); } };
  const main = (c: CompanyId) => WAREHOUSES[c].find((w) => w.main)!.name;
  const stock = (c: CompanyId, wh: string, item: string) => s.bins.get(`${c}|${wh}|${item}`)?.qty ?? 0;
  const last = <T,>(xs: T[]) => xs[xs.length - 1];

  // settings
  s.rebateSchemes.push(
    { id: 'RS-001', name: 'Gym chain volume rebate 2026', c: 'AE', group: 'Gym Chain', threshold: 400000, pct: 2, from: '2026-01-01', to: '2026-12-31', active: true },
    { id: 'RS-002', name: 'Studio growth rebate 2026', c: 'SA', group: 'Studio', threshold: 120000, pct: 1.5, from: '2026-01-01', to: '2026-12-31', active: true },
  );
  s.pricingRules.push(
    { id: 'PR-001', name: 'Nutrition: 10+ units, 5% off', side: 'Selling', applyOn: 'Category', value: 'Nutrition', minQty: 10, pct: 5, from: '2026-01-01', to: '2026-12-31', active: true },
    { id: 'PR-002', name: 'Gym chains: 3+ cardio machines, 4% off', side: 'Selling', applyOn: 'Category', value: 'Cardio', group: 'Gym Chain', minQty: 3, pct: 4, from: '2026-01-01', to: '2026-12-31', active: true },
    { id: 'PR-003', name: 'Year-end accessories promotion', side: 'Selling', c: 'AE', applyOn: 'Category', value: 'Accessories', minQty: 1, pct: 7.5, from: '2026-12-01', to: '2026-12-31', active: true },
    { id: 'PR-004', name: 'CycleCore volume discount: 10+ units', side: 'Buying', applyOn: 'Brand', value: 'CycleCore', minQty: 10, pct: 3, from: '2026-01-01', to: '2027-06-30', active: true },
  );
  s.customFields.push(
    { id: 'CF-01', label: 'Customer PO number', applies: 'Sales', type: 'text', required: false },
    { id: 'CF-02', label: 'Installation required', applies: 'Sales', type: 'select', options: ['Yes', 'No'], required: false },
    { id: 'CF-03', label: 'Shipment / container ref', applies: 'Purchase', type: 'text', required: false },
  );

  // advance invoices: 30% on a large UAE order (paid) and 25% on a KSA order (not yet paid)
  for (const [c, pct, pay] of [['AE', 30, true], ['SA', 25, false]] as const) {
    const so = s.docs.filter((d) => d.type === 'Sales Order' && d.c === c && d.status === 'To Deliver and Bill' && d.d >= '2026-11-15' && !CUSTOMER[d.party!]?.internal).sort((a, b) => b.grand - a.grand)[0];
    if (so) as('Sara Al Mansoori', () => { const adv = M.createAdvanceInvoice(s, { so: so.no, d: so.d, pct, remarks: 'Advance on order confirmation as per quotation terms' }); if (pay) as('Rahul Menon', () => E.createPayment(s, { c, d: addDays(adv.d, 2) > s.today ? s.today : addDays(adv.d, 2), payType: 'Receive', party: adv.party!, amount: adv.grand, refs: [{ no: adv.no, amount: adv.grand }], mode: 'Bank Transfer', ref: 'TT-ADV-2611' })); });
  }
  // a customer return waiting to be received
  const si = last(s.docs.filter((d) => d.type === 'Sales Invoice' && d.c === 'AE' && !d.isReturn && !d.internal && d.d >= '2026-12-01' && d.lines?.some((l) => l.qty >= 2 && !l.serials?.length)));
  if (si) { const l = si.lines!.find((x) => x.qty >= 2 && !x.serials?.length)!; as('Neha Varghese', () => M.createSalesReturnOrder(s, { d: addDays(si.d, 1) > s.today ? s.today : addDays(si.d, 1), invoice: si.no, lines: [{ item: l.item, qty: 1 }], reason: 'Damaged in transit: outer carton crushed' })); }
  // supplier returns: one posted, one waiting to be dispatched
  for (const [c, order] of [['AE', false], ['SA', true]] as const) {
    const pi = last(s.docs.filter((d) => d.type === 'Purchase Invoice' && d.c === c && !d.internal && d.d >= '2026-10-01' && d.lines?.some((l) => stock(c, l.wh || d.wh!, l.item) >= 2 && !l.serials?.length)));
    if (!pi) continue; const l = pi.lines!.find((x) => stock(c, x.wh || pi.wh!, x.item) >= 2 && !x.serials?.length)!;
    as('Daniel Costa', () => { if (order) M.createPurchaseReturnOrder(s, { d: '2026-12-10', invoice: pi.no, lines: [{ item: l.item, qty: 1 }], reason: 'Wrong colour supplied' }); else M.createPurchaseReturn(s, { d: '2026-12-08', invoice: pi.no, lines: [{ item: l.item, qty: 1 }], remarks: 'Defective on arrival: returned for credit' }); });
  }
  // expenses, prepaid, cash transfer
  const aeSi = last(s.docs.filter((d) => d.type === 'Sales Invoice' && d.c === 'AE' && !d.isReturn && !d.internal && d.d >= '2026-12-01'));
  const saPo = last(s.docs.filter((d) => d.type === 'Purchase Order' && d.c === 'SA' && d.d >= '2026-11-01'));
  as('Rahul Menon', () => M.createExpense(s, { c: 'AE', d: '2026-12-09', account: '6400', amount: 1800, vat: true, payFrom: '1120', payee: 'Dubai Expo Stands LLC', category: 'Sales expense', against: aeSi?.no, remarks: 'Demo stand set-up for customer handover' }));
  as('Faisal Al Qahtani', () => M.createExpense(s, { c: 'SA', d: '2026-12-07', account: '6500', amount: 650, vat: true, payFrom: '1120', payee: 'SMSA Express', category: 'Purchase expense', against: saPo?.no, remarks: 'Courier of spare parts samples' }));
  as('Priya Nair', () => M.createExpense(s, { c: 'QA', d: '2026-12-03', account: '6800', amount: 420, payFrom: '1110', payee: 'Jarir Bookstore', category: 'General expense', remarks: 'Office stationery' }));
  as('Rahul Menon', () => M.createPrepaid(s, { c: 'AE', d: '2026-11-01', title: 'Warehouse & stock insurance Nov 2026 – Oct 2027', amount: 18000, months: 12, expAccount: '6800', payFrom: '1120', vat: true, payee: 'Oman Insurance (demo)' }));
  as('Faisal Al Qahtani', () => M.createPrepaid(s, { c: 'SA', d: '2026-11-01', title: 'Riyadh showroom rent Nov 2026 – Apr 2027', amount: 90000, months: 6, expAccount: '6200', payFrom: '1120', vat: true, payee: 'Al Olaya Properties (demo)' }));
  as('Rahul Menon', () => M.createCashTransfer(s, { c: 'AE', d: '2026-12-01', from: '1120', to: '1110', amount: 5000, ref: 'CHQ-PC-1201', remarks: 'Petty cash top-up for December' }));
  // stock: consumables used in the showroom
  const acc = ITEMS.find((it) => it.category === 'Accessories' && !it.batch && !it.serial && stock('AE', main('AE'), it.code) >= 10);
  if (acc) as('Imran Sheikh', () => M.createConsumableIssue(s, { c: 'AE', d: '2026-12-05', wh: main('AE'), lines: [{ item: acc.code, qty: 2 }], account: '6800', remarks: 'Used for showroom demo set-up' }));
  // service: a billed maintenance visit and an installation waiting to be billed
  const eq = s.docs.filter((d) => d.c === 'AE' && d.type === 'Delivery Note' && d.lines?.some((l) => l.serials?.length) && CUSTOMER[d.party!]?.group === 'Gym Chain');
  const part = ITEMS.find((it) => it.category === 'Accessories' && !it.batch && !it.serial && it.code !== acc?.code && stock('AE', main('AE'), it.code) >= 5);
  if (eq.length) {
    const a = eq[0], b = last(eq); const sa = a.lines!.find((l) => l.serials?.length)!, sb = b.lines!.find((l) => l.serials?.length)!;
    as('Imran Sheikh', () => {
      const n1 = M.createServiceNote(s, { c: 'AE', d: '2026-12-09', customer: a.party!, technician: 'Ajith Kumar', equipment: sa.serials![0], work: 'Preventive maintenance: belt tension, lubrication, console firmware update', lines: [{ item: 'SV-PMV', qty: 1, rate: 350 }, { item: 'SV-REP', qty: 2, rate: 220 }, ...(part ? [{ item: part.code, qty: 1, rate: Math.round(part.price) }] : [])] });
      s.user = 'Sara Al Mansoori'; E.createSalesInvoice(s, { c: 'AE', d: '2026-12-10', customer: n1.party!, from: n1.no, updateStock: false, lines: n1.lines!.map((l) => ({ item: l.item, uom: l.uom, cf: l.cf, qty: l.qty, rate: l.rate })) });
    });
    as('Imran Sheikh', () => M.createServiceNote(s, { c: 'AE', d: '2026-12-12', customer: b.party!, technician: 'Ajith Kumar', equipment: sb.serials![0], work: 'Installation and commissioning of new equipment, staff walkthrough', lines: [{ item: 'SV-INST', qty: 1, rate: 450 }] }));
  }
  // rebate credited to the top qualifying gym chain
  const due = M.rebateStatus(s, s.rebateSchemes[0]).find((r) => r.due > 0);
  if (due) as('Sara Al Mansoori', () => M.postRebate(s, { scheme: 'RS-001', customer: due.customer, d: '2026-12-11' }));

  s.seeding = prevSeeding; s.user = prevUser;
}
