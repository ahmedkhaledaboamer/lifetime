// Cost centres, order analysis, item-wise registers, data import, bank statement matching and print formats.
import {
  ACCOUNT, CATEGORIES, COMPANIES, COMPANY_IDS, COST_CENTRE, COST_CENTRES, CUSTOMER, CUSTOMERS, CompanyId, CustomerGroup, FX_TO_AED,
  GROUP_DEFAULTS, ITEM, ITEMS, SALES_PERSONS, SUPPLIER, SUPPLIERS, WAREHOUSES, ccOfWh, ean13, upsertMaster,
} from '../data/masters';
import { Doc, ErpError, GLRow, PrintFormat, State, checkPeriod, postGL, stockIn } from './core';
import { Scope, docsIn, toScope } from './reports';
import { addDays, diffDays, r2 } from '../lib/format';

const fail = (m: string): never => { throw new ErpError(m); };

// ---------------- cost centres ----------------
/** Cost centre of a ledger row: set on the row or its document, else the branch of the document's warehouse
 *  (following the document chain back to the order), else the main warehouse for trading and Head Office for overheads. */
export function ccOf(s: State, g: GLRow): string {
  if (g.cc) return g.cc;
  let d: Doc | undefined = s.idx.get(g.vn); let n = 0;
  while (d && n++ < 4) {
    if (d.cc) return d.cc;
    const src = d.from ? s.idx.get(d.from) : undefined;
    if (src && (src.type === 'Delivery Note' || src.type === 'Purchase Receipt')) { d = src; continue; } // the goods moved from the delivery's warehouse
    const wh = d.wh ?? d.lines?.find((l) => l.wh)?.wh;
    if (wh && WAREHOUSES[d.c].some((w) => w.name === wh)) return ccOfWh(d.c, wh);
    d = d.from ? s.idx.get(d.from) : undefined;
  }
  return g.a.startsWith('4') || g.a.startsWith('5') ? ccOfWh(g.c) : `CC-${g.c}-00`;
}
export interface CcRow { code: string; name: string; type: string; revenue: number; cogs: number; gross: number; opex: number; net: number; margin: number }
/** Profit before tax by cost centre. The total equals profit before tax on the P&L. */
export function costCentrePL(s: State, c: CompanyId, from: string, to: string) {
  const m = new Map<string, CcRow>(COST_CENTRES[c].map((x) => [x.code, { code: x.code, name: x.name, type: x.type, revenue: 0, cogs: 0, gross: 0, opex: 0, net: 0, margin: 0 }]));
  for (const g of s.gl) {
    if (g.c !== c || g.d < from || g.d > to || g.vt === 'Period Closing Voucher') continue;
    const k = g.a[0]; if (k !== '4' && k !== '5' && k !== '6') continue;
    const r = m.get(ccOf(s, g)) ?? m.get(`CC-${c}-00`)!;
    if (k === '4') r.revenue += g.cr - g.dr; else if (k === '5') r.cogs += g.dr - g.cr; else r.opex += g.dr - g.cr;
  }
  const rows = [...m.values()].map((r) => { const gross = r.revenue - r.cogs; const net = gross - r.opex; return { ...r, gross, net, margin: r.revenue ? (net / r.revenue) * 100 : 0 }; });
  const tot = rows.reduce((a, r) => ({ revenue: a.revenue + r.revenue, cogs: a.cogs + r.cogs, gross: a.gross + r.gross, opex: a.opex + r.opex, net: a.net + r.net }), { revenue: 0, cogs: 0, gross: 0, opex: 0, net: 0 });
  return { rows, tot };
}
export const ccName = (code?: string) => (code ? COST_CENTRE[code]?.name ?? code : '');

// ---------------- order analysis ----------------
export interface OrderRow { no: string; c: CompanyId; d: string; party: string; status: string; cur: string; value: number; valueBase: number; orderedQty: number; doneQty: number; donePct: number; billed: number; billedPct: number; pending: number; age: number; open: boolean; exp: string; late: boolean }
export function orderAnalysis(s: State, sc: Scope, type: 'Sales Order' | 'Purchase Order', from: string, to: string, allowed?: CompanyId[]): OrderRow[] {
  const sale = type === 'Sales Order'; const fulT = sale ? 'Delivery Note' : 'Purchase Receipt'; const invT = sale ? 'Sales Invoice' : 'Purchase Invoice';
  const live = (k?: Doc): k is Doc => !!k && !k.isReturn && k.status !== 'Cancelled';
  return docsIn(s, sc, type, allowed).filter((o) => o.d >= from && o.d <= to).map((o) => {
    const kids = o.links.map((n) => s.idx.get(n)).filter(live);
    const ful = kids.filter((k) => k.type === fulT);
    const inv = new Map<string, Doc>();
    for (const k of kids) if (k.type === invT) inv.set(k.no, k);
    for (const f of ful) for (const n of f.links) { const k = s.idx.get(n); if (live(k) && k.type === invT) inv.set(k.no, k); }
    const qty = (ds: Doc[]) => ds.reduce((a, d) => a + (d.lines ?? []).reduce((x, l) => x + l.qty * (l.cf || 1), 0), 0);
    const orderedQty = qty([o]); const doneQty = Math.min(orderedQty, qty(sale ? [...ful, ...kids.filter((k) => k.type === invT)] : ful));
    const billed = r2([...inv.values()].reduce((a, d) => a + d.net, 0));
    const donePct = orderedQty ? (doneQty / orderedQty) * 100 : 0; const billedPct = o.net ? Math.min(100, (billed / o.net) * 100) : 0;
    const open = !['Cancelled', 'Closed', 'Completed', 'Rejected'].includes(o.status) && (donePct < 99.9 || billedPct < 99.9);
    return { no: o.no, c: o.c, d: o.d, party: o.party ?? '', status: o.status, cur: o.cur, value: o.net, valueBase: toScope(o.net * o.ex, o.c, sc), orderedQty, doneQty, donePct, billed, billedPct, pending: r2(Math.max(0, o.net - billed)), age: open ? diffDays(s.today, o.d) : 0, open, exp: o.due ?? addDays(o.d, 14), late: open && donePct < 99.9 && (o.due ?? addDays(o.d, 14)) < s.today };
  }).reverse();
}

// ---------------- item-wise registers ----------------
export interface ItemRegRow { key: string; no: string; c: CompanyId; d: string; party: string; item: string; qty: number; uom: string; rate: number; amount: number; cur: string; base: number; ret: boolean }
export function itemRegister(s: State, sc: Scope, type: 'Sales Invoice' | 'Purchase Invoice', from: string, to: string, allowed?: CompanyId[]): ItemRegRow[] {
  const out: ItemRegRow[] = [];
  for (const d of docsIn(s, sc, type, allowed)) {
    if (d.d < from || d.d > to || d.status === 'Cancelled') continue; const sg = d.isReturn ? -1 : 1;
    (d.lines ?? []).forEach((l, i) => out.push({ key: `${d.no}#${i}`, no: d.no, c: d.c, d: d.d, party: d.party ?? '', item: l.item, qty: sg * Math.abs(l.qty), uom: l.uom, rate: l.rate, amount: sg * Math.abs(l.amount), cur: d.cur, base: toScope(sg * Math.abs(l.amount) * d.ex, d.c, sc), ret: !!d.isReturn }));
  }
  return out.reverse();
}

// ---------------- CSV ----------------
export function parseCSV(text: string): Record<string, string>[] {
  const rows: string[][] = []; let row: string[] = []; let f = ''; let q = false; const t = text.replace(/^﻿/, '');
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q) { if (ch === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += ch; continue; }
    if (ch === '"') q = true;
    else if (ch === ',') { row.push(f); f = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && t[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
    else f += ch;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  const data = rows.filter((r) => r.some((x) => x.trim() !== ''));
  if (!data.length) return [];
  const head = data[0].map((h) => h.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''));
  return data.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()])));
}
export const csvLine = (r: (string | number)[]) => r.map((x) => (/[,"\n]/.test(String(x)) ? `"${String(x).replace(/"/g, '""')}"` : String(x))).join(',');

// ---------------- data import ----------------
export type ImportKind = 'customers' | 'suppliers' | 'items' | 'opening-stock' | 'opening-balances';
export const IMPORTS: { kind: ImportKind; title: string; desc: string; cols: [string, boolean, string][]; sample: string[][] }[] = [
  { kind: 'customers', title: 'Customers', desc: 'Customer master with company, group, credit limit and payment terms. A row with an existing ID updates that customer.',
    cols: [['id', false, 'Blank to number automatically'], ['name', true, ''], ['company', true, 'AE, SA or QA'], ['group', true, 'Gym Chain, Hotel & Corporate, Retail Partner, Studio or Walk-in'], ['city', false, ''], ['contact', false, ''], ['email', false, ''], ['phone', false, ''], ['credit_limit', false, 'Company currency'], ['terms_days', false, 'Defaults from the group'], ['tax_id', false, 'TRN or VAT number']],
    sample: [['', 'Pulse Fitness Club LLC', 'AE', 'Gym Chain', 'Dubai', 'Rania Saleh', 'accounts@pulsefitness.demo', '+971 50 111 2233', '250000', '45', '100234567800003'], ['', 'Al Noor Wellness Studio', 'SA', 'Studio', 'Riyadh', 'Faris Al Otaibi', 'info@alnoor.demo', '+966 55 222 3344', '60000', '30', '310987654300003']] },
  { kind: 'suppliers', title: 'Suppliers', desc: 'Supplier master with country, billing currency, terms and lead time.',
    cols: [['id', false, 'Blank to number automatically'], ['name', true, ''], ['country', true, ''], ['currency', true, 'AED, SAR, QAR, USD or EUR'], ['terms_days', false, 'Default 30'], ['lead_days', false, 'Default 14'], ['contact', false, ''], ['email', false, ''], ['phone', false, ''], ['category', false, '']],
    sample: [['', 'Orion Strength Equipment Co.', 'China', 'USD', '60', '45', 'Li Wei', 'sales@orion.demo', '+86 21 5555 0101', 'Strength equipment']] },
  { kind: 'items', title: 'Items', desc: 'Item master with category, stock unit, prices in AED and batch or serial tracking.',
    cols: [['code', true, 'Unique: letters, digits and dashes'], ['name', true, ''], ['category', true, CATEGORIES.join(', ')], ['uom', true, 'Stock unit, e.g. Nos, Pair, Tub'], ['price_aed', true, 'Selling price'], ['cost_aed', true, 'Standard cost'], ['brand', false, ''], ['barcode', false, 'Generated if blank'], ['supplier_id', false, 'Default supplier'], ['tracking', false, 'none, batch or serial']],
    sample: [['ST-LP450', 'Leg Press 450', 'Strength', 'Nos', '14500', '9800', 'IronForge', '', 'SUP-01', 'serial'], ['NU-ISO2', 'Isolate Whey 2 kg', 'Nutrition', 'Tub', '289', '172', 'PureFuel', '', '', 'batch']] },
  { kind: 'opening-stock', title: 'Opening stock', desc: 'Quantity and unit cost per warehouse on the go-live date. Posts to Stock in Hand against Retained Earnings.',
    cols: [['company', true, 'AE, SA or QA'], ['warehouse', true, 'Exact warehouse name'], ['item_code', true, ''], ['qty', true, 'In the stock unit'], ['rate', true, 'Unit cost in company currency'], ['expiry', false, 'YYYY-MM-DD, batch items only']],
    sample: [['AE', 'Sharjah Store', 'AC-YM6', '40', '18', ''], ['SA', 'Jeddah Showroom', 'FW-DB25', '12', '410', '']] },
  { kind: 'opening-balances', title: 'Opening balances', desc: 'Balance sheet balances on the go-live date. Receivable and payable lines need a party. Any difference goes to Retained Earnings.',
    cols: [['company', true, 'AE, SA or QA'], ['account', true, 'Account code, e.g. 1120'], ['debit', false, ''], ['credit', false, ''], ['party_id', false, 'Required for 1200 and 2100']],
    sample: [['AE', '1120', '125000', '', ''], ['AE', '1200', '18500', '', 'CUS-001'], ['AE', '2100', '', '9200', 'SUP-01'], ['AE', '2300', '', '45000', '']] },
];
export interface ImportCheck { rows: any[]; errors: { row: number; msg: string }[]; notes: string[] }
const num = (v: string) => (v === '' || v == null ? NaN : Number(String(v).replace(/,/g, '')));
const GROUPS: CustomerGroup[] = ['Gym Chain', 'Hotel & Corporate', 'Retail Partner', 'Studio', 'Walk-in'];
const money = (n: number) => Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Validates every row of an import. The same check runs in the preview and again when the import is applied. */
export function checkImport(kind: ImportKind, raw: Record<string, string>[]): ImportCheck {
  const errors: ImportCheck['errors'] = []; const notes: string[] = []; const rows: any[] = [];
  const err = (i: number, m: string) => { errors.push({ row: i + 2, msg: m }); };
  if (!raw.length) errors.push({ row: 0, msg: 'The file has no data rows' });
  const meta = IMPORTS.find((x) => x.kind === kind)!;
  if (raw.length) for (const [c, req] of meta.cols) if (req && !(c in raw[0])) errors.push({ row: 1, msg: `Missing column "${c}"` });
  if (errors.length) return { rows, errors, notes };
  const seen = new Set<string>();
  raw.forEach((r, i) => {
    const co = (r.company || '').toUpperCase() as CompanyId;
    if (kind === 'customers') {
      const grp = GROUPS.find((g) => g.toLowerCase() === (r.group || '').toLowerCase());
      if (!r.name) return err(i, 'Name is required');
      if (!COMPANY_IDS.includes(co)) return err(i, `Company "${r.company}" must be AE, SA or QA`);
      if (!grp) return err(i, `Group "${r.group}" is not a customer group`);
      if (r.id && seen.has(r.id)) return err(i, `ID ${r.id} appears twice`); if (r.id) seen.add(r.id);
      if (r.id && CUSTOMER[r.id]?.internal) return err(i, `${r.id} is an inter-company customer and cannot be changed by import`);
      if (r.id && CUSTOMER[r.id] && CUSTOMER[r.id].company !== co) return err(i, `${r.id} belongs to ${CUSTOMER[r.id].company}; its company cannot change`);
      if (!r.id && CUSTOMERS.some((x) => x.name.toLowerCase() === r.name.toLowerCase() && x.company === co)) return err(i, `A customer named "${r.name}" already exists in ${co}`);
      if (r.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(r.email)) return err(i, `Email "${r.email}" is not valid`);
      const lim = r.credit_limit ? num(r.credit_limit) : 0; if (!(lim >= 0)) return err(i, 'Credit limit must be a number');
      const terms = r.terms_days ? num(r.terms_days) : GROUP_DEFAULTS[grp].terms; if (!(terms >= 0)) return err(i, 'Terms must be a number of days');
      rows.push({ id: r.id || '', name: r.name, company: co, group: grp, city: r.city || '', contact: r.contact || '', email: r.email || '', phone: r.phone || '', creditLimit: lim, terms, taxId: r.tax_id || undefined, update: !!(r.id && CUSTOMER[r.id]) });
    }
    if (kind === 'suppliers') {
      const cur = (r.currency || '').toUpperCase();
      if (!r.name) return err(i, 'Name is required');
      if (!r.country) return err(i, 'Country is required');
      if (!FX_TO_AED[cur]) return err(i, `Currency "${r.currency}" is not set up`);
      if (r.id && seen.has(r.id)) return err(i, `ID ${r.id} appears twice`); if (r.id) seen.add(r.id);
      if (r.id && SUPPLIER[r.id]?.internal) return err(i, `${r.id} is an inter-company supplier and cannot be changed by import`);
      const terms = r.terms_days ? num(r.terms_days) : 30, lead = r.lead_days ? num(r.lead_days) : 14;
      if (!(terms >= 0) || !(lead >= 0)) return err(i, 'Terms and lead time must be numbers of days');
      rows.push({ id: r.id || '', name: r.name, country: r.country, currency: cur, terms, leadDays: lead, contact: r.contact || '', email: r.email || '', phone: r.phone || '', category: r.category || 'General', update: !!(r.id && SUPPLIER[r.id]) });
    }
    if (kind === 'items') {
      const code = (r.code || '').toUpperCase(); const cat = CATEGORIES.find((x) => x.toLowerCase() === (r.category || '').toLowerCase()); const tr = (r.tracking || 'none').toLowerCase();
      if (!/^[A-Z0-9][A-Z0-9-]{1,19}$/.test(code)) return err(i, `Code "${r.code}" must be 2–20 letters, digits or dashes`);
      if (seen.has(code)) return err(i, `Code ${code} appears twice`); seen.add(code);
      if (!r.name) return err(i, 'Name is required');
      if (!cat) return err(i, `Category "${r.category}" must be one of ${CATEGORIES.join(', ')}`);
      if (!r.uom) return err(i, 'Unit is required');
      const price = num(r.price_aed), cost = num(r.cost_aed); if (!(price > 0) || !(cost > 0)) return err(i, 'Price and cost must be positive numbers');
      if (!['none', 'batch', 'serial'].includes(tr)) return err(i, 'Tracking must be none, batch or serial');
      if (r.supplier_id && !SUPPLIER[r.supplier_id]) return err(i, `Supplier ${r.supplier_id} does not exist`);
      if (r.barcode && !/^\d{8,14}$/.test(r.barcode)) return err(i, 'Barcode must be 8–14 digits');
      const ex = ITEM[code];
      if (ex && ((ex.batch ? 'batch' : ex.serial ? 'serial' : 'none') !== tr || ex.uom !== r.uom)) return err(i, `${code} exists; its unit and tracking cannot change`);
      if (ex) notes.push(`${code} exists and will be updated`);
      rows.push({ code, name: r.name, category: cat, uom: r.uom, price, cost, brand: r.brand || '', barcode: r.barcode || '', supplier: r.supplier_id || ex?.supplier || SUPPLIERS.find((x) => !x.internal)!.id, tracking: tr, update: !!ex });
    }
    if (kind === 'opening-stock') {
      const it = ITEM[(r.item_code || '').toUpperCase()]; const qty = num(r.qty), rate = num(r.rate);
      if (!COMPANY_IDS.includes(co)) return err(i, `Company "${r.company}" must be AE, SA or QA`);
      if (!WAREHOUSES[co].some((w) => w.name === r.warehouse)) return err(i, `"${r.warehouse}" is not a ${co} warehouse`);
      if (!it) return err(i, `Item "${r.item_code}" does not exist. Import it first`);
      if (!(qty > 0) || (it.serial && !Number.isInteger(qty))) return err(i, 'Quantity must be positive' + (it.serial ? ' and whole for serial items' : ''));
      if (!(rate > 0)) return err(i, 'Rate must be a positive unit cost');
      if (r.expiry && (!it.batch || !/^\d{4}-\d{2}-\d{2}$/.test(r.expiry))) return err(i, it.batch ? 'Expiry must be YYYY-MM-DD' : 'Expiry applies to batch items only');
      rows.push({ c: co, wh: r.warehouse, item: it.code, qty, rate, exp: r.expiry || undefined });
    }
    if (kind === 'opening-balances') {
      const a = ACCOUNT[r.account]; const dr = r.debit ? num(r.debit) : 0, cr = r.credit ? num(r.credit) : 0;
      if (!COMPANY_IDS.includes(co)) return err(i, `Company "${r.company}" must be AE, SA or QA`);
      if (!a || a.isGroup) return err(i, `Account "${r.account}" is not a posting account`);
      if (!['Asset', 'Liability', 'Equity'].includes(a.root)) return err(i, `${a.code} is a profit and loss account; opening balances are for balance sheet accounts`);
      if (a.code === '1300') return err(i, 'Stock in Hand comes from the opening stock import');
      if (!(dr >= 0) || !(cr >= 0) || (dr > 0) === (cr > 0)) return err(i, 'Enter either a debit or a credit');
      const pt = a.code === '1200' ? 'Customer' : a.code === '2100' ? 'Supplier' : undefined;
      if (pt && !r.party_id) return err(i, `${a.code} needs a ${pt.toLowerCase()} in party_id`);
      if (pt === 'Customer' && CUSTOMER[r.party_id]?.company !== co) return err(i, `Customer ${r.party_id} does not exist in ${co}`);
      if (pt === 'Supplier' && !SUPPLIER[r.party_id]) return err(i, `Supplier ${r.party_id} does not exist`);
      if (!pt && r.party_id) return err(i, 'Only receivable and payable lines take a party');
      rows.push({ c: co, a: a.code, dr: r2(dr), cr: r2(cr), party: pt ? r.party_id : undefined, pt });
    }
  });
  if (!errors.length && kind === 'opening-balances') for (const c of COMPANY_IDS) {
    const rs = rows.filter((x) => x.c === c); if (!rs.length) continue;
    const diff = r2(rs.reduce((a, x) => a + x.dr - x.cr, 0));
    if (diff) notes.push(`${c}: debits and credits differ by ${money(diff)} ${COMPANIES[c].currency}. The difference posts to 3200 Retained Earnings.`);
  }
  if (!errors.length && kind === 'opening-stock') for (const c of COMPANY_IDS) {
    const v = r2(rows.filter((x) => x.c === c).reduce((a, x) => a + x.qty * x.rate, 0));
    if (v) notes.push(`${c}: stock value ${money(v)} ${COMPANIES[c].currency} posts to 1300 Stock in Hand.`);
  }
  return { rows, errors, notes };
}

const nextId = (prefix: string, ids: string[], width: number) => {
  const n = ids.reduce((m, id) => { const x = id.startsWith(prefix) ? Number(id.slice(prefix.length)) : NaN; return Number.isFinite(x) && x > m ? x : m; }, 0);
  return `${prefix}${String(n + 1).padStart(width, '0')}`;
};

export function importData(s: State, p: { kind: ImportKind; rows: Record<string, string>[]; d?: string }) {
  const chk = checkImport(p.kind, p.rows);
  if (chk.errors.length) fail(`Row ${chk.errors[0].row}: ${chk.errors[0].msg}`);
  const d = p.d ?? s.today; const refs: string[] = [];
  if (p.kind === 'opening-stock' || p.kind === 'opening-balances') for (const c of COMPANY_IDS) if (chk.rows.some((x) => x.c === c)) checkPeriod(s, c, d);
  if (p.kind === 'customers') for (const r of chk.rows) {
    const id = r.id || nextId('CUS-', CUSTOMERS.map((x) => x.id), 3); const ex = CUSTOMER[id];
    const sp = Object.entries(SALES_PERSONS).find(([, x]) => x.company === r.company)![0];
    upsertMaster('customer', { ...(ex ?? { reliability: 'good', weight: 1, salesPerson: sp, discount: GROUP_DEFAULTS[r.group as CustomerGroup].discount }), id, name: r.name, company: r.company, group: r.group, city: r.city, contact: r.contact, email: r.email, phone: r.phone, creditLimit: r.creditLimit, terms: r.terms, taxId: r.taxId });
    refs.push(id);
  }
  if (p.kind === 'suppliers') for (const r of chk.rows) {
    const id = r.id || nextId('SUP-', SUPPLIERS.map((x) => x.id), 2);
    upsertMaster('supplier', { ...(SUPPLIER[id] ?? {}), id, name: r.name, country: r.country, currency: r.currency, terms: r.terms, leadDays: r.leadDays, contact: r.contact, email: r.email, phone: r.phone, category: r.category });
    refs.push(id);
  }
  if (p.kind === 'items') for (const r of chk.rows) {
    const ex = ITEM[r.code];
    upsertMaster('item', {
      ...(ex ?? { demand: 0, uoms: { [r.uom]: 1 }, batch: r.tracking === 'batch', serial: r.tracking === 'serial', shelfMonths: r.tracking === 'batch' ? 18 : undefined }),
      code: r.code, name: r.name, category: r.category, uom: r.uom, price: r.price, cost: r.cost, brand: r.brand || ex?.brand || '', supplier: r.supplier,
      barcode: r.barcode || ex?.barcode || ean13('6291042' + String(10000 + ITEMS.length * 7).padStart(5, '0')),
    });
    refs.push(r.code);
  }
  if (p.kind === 'opening-stock') for (const c of COMPANY_IDS) {
    const rs = chk.rows.filter((x) => x.c === c); if (!rs.length) continue;
    const k = `OPEN-STK|${c}`; s.counters[k] = (s.counters[k] || 0) + 1; const vn = `OPEN-STK-${c}-${String(s.counters[k]).padStart(3, '0')}`;
    let val = 0; for (const x of rs) val += stockIn(s, c, d, x.wh, x.item, x.qty, x.rate, 'Opening', vn, { exp: x.exp }).val;
    val = r2(val);
    postGL(s, c, d, 'Opening', vn, [{ a: '1300', dr: val, cr: 0, remark: 'Opening stock import' }, { a: '3200', dr: 0, cr: val, remark: 'Opening stock import' }]);
    refs.push(vn);
  }
  if (p.kind === 'opening-balances') for (const c of COMPANY_IDS) {
    const rs = chk.rows.filter((x) => x.c === c); if (!rs.length) continue;
    const k = `OPEN-BAL|${c}`; s.counters[k] = (s.counters[k] || 0) + 1; const vn = `OPEN-BAL-${c}-${String(s.counters[k]).padStart(3, '0')}`;
    const diff = r2(rs.reduce((a, x) => a + x.dr - x.cr, 0));
    postGL(s, c, d, 'Opening', vn, [...rs.map((x) => ({ a: x.a, dr: x.dr, cr: x.cr, party: x.party, pt: x.pt, remark: 'Opening balance import' })), ...(diff ? [{ a: '3200', dr: diff < 0 ? -diff : 0, cr: diff > 0 ? diff : 0, remark: 'Opening balance difference' }] : [])]);
    refs.push(vn);
  }
  s.audit.unshift({ at: s.today, user: s.user, action: `Imported ${chk.rows.length} ${IMPORTS.find((x) => x.kind === p.kind)!.title.toLowerCase()} row(s)`, ref: refs.slice(0, 3).join(', ') });
  return { count: chk.rows.length, refs };
}

// ---------------- bank statements ----------------
export interface StmtLine { d: string; desc: string; ref: string; amount: number }
export interface StmtMatch { line: StmtLine; g?: GLRow; how?: string }
export function readStatement(raw: Record<string, string>[]): { lines: StmtLine[]; errors: string[] } {
  const lines: StmtLine[] = []; const errors: string[] = [];
  if (!raw.length) errors.push('The file has no statement lines');
  raw.forEach((r, i) => {
    const amt = r.amount !== undefined && r.amount !== '' ? num(r.amount) : (num(r.credit || '0') || 0) - (num(r.debit || '0') || 0);
    const d = r.date || r.value_date || '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) { errors.push(`Row ${i + 2}: date "${d}" must be YYYY-MM-DD`); return; }
    if (!Number.isFinite(amt) || amt === 0) { errors.push(`Row ${i + 2}: amount must be a non-zero number (money in positive, money out negative)`); return; }
    lines.push({ d, desc: r.description || r.narration || '', ref: r.reference || r.ref || '', amount: r2(amt) });
  });
  return { lines, errors };
}
/** Matches each statement line to one uncleared posting on the bank account: same amount, posted up to 3 days after or 10 days before
 *  the bank date, preferring a line whose reference or description carries the voucher number. */
export function matchStatement(s: State, c: CompanyId, acc: string, lines: StmtLine[]): StmtMatch[] {
  const open = s.gl.filter((g) => g.c === c && g.a === acc && !s.bankCleared[g.id]); const used = new Set<number>();
  return lines.map((line) => {
    const cands = open.filter((g) => !used.has(g.id) && Math.abs(r2(g.dr - g.cr) - line.amount) < 0.005 && diffDays(line.d, g.d) >= -3 && diffDays(line.d, g.d) <= 10);
    const text = `${line.ref} ${line.desc}`.toUpperCase();
    const byRef = cands.find((g) => text.includes(g.vn.toUpperCase()));
    const g = byRef ?? cands.sort((a, b) => Math.abs(diffDays(line.d, a.d)) - Math.abs(diffDays(line.d, b.d)))[0];
    if (g) used.add(g.id);
    return { line, g, how: g ? (byRef ? 'Reference' : 'Amount and date') : undefined };
  });
}
/** A sample statement for the demo: the latest uncleared postings as the bank shows them, plus bank charges with no posting. */
export function sampleStatement(s: State, c: CompanyId, acc: string): string {
  const open = s.gl.filter((g) => g.c === c && g.a === acc && !s.bankCleared[g.id]).slice(-10);
  const pname = (p?: string) => (p ? CUSTOMER[p]?.name ?? SUPPLIER[p]?.name ?? p : '');
  const rows: (string | number)[][] = open.map((g, i) => { const d = addDays(g.d, i % 3); return [d > s.today ? s.today : d, `${g.dr ? 'TRANSFER IN' : 'TRANSFER OUT'} ${(pname(g.party) || g.vt).toUpperCase()}`, i % 2 ? g.vn : `FT${String(g.id).padStart(8, '0')}`, r2(g.dr - g.cr).toFixed(2)]; });
  rows.push([s.today, 'BANK CHARGES', `CHG${s.today.replace(/-/g, '')}`, '-52.50']);
  return ['date,description,reference,amount', ...rows.map(csvLine)].join('\n');
}

// ---------------- print formats ----------------
export const DEFAULT_PRINT: Record<CompanyId, PrintFormat> = {
  AE: { accent: '#c2380f', arabic: false, showQr: false, footer: 'Thank you for your business.', bankDetails: `${COMPANIES.AE.bank} · IBAN AE07 0000 0000 0000 0000 001 (demo)`, terms: 'Goods remain the property of the seller until paid in full. Warranty as per manufacturer terms. Returns within 7 days in original packaging.' },
  SA: { accent: '#c2380f', arabic: true, showQr: true, footer: 'Thank you for your business · شكراً لتعاملكم معنا', bankDetails: `${COMPANIES.SA.bank} · IBAN SA03 0000 0000 0000 0000 0002 (demo)`, terms: 'Prices include VAT where shown. Warranty as per manufacturer terms. Returns within 7 days with the original invoice.' },
  QA: { accent: '#c2380f', arabic: false, showQr: false, footer: 'Thank you for your business.', bankDetails: `${COMPANIES.QA.bank} · IBAN QA58 0000 0000 0000 0000 0003 (demo)`, terms: 'Goods remain the property of the seller until paid in full. Warranty as per manufacturer terms.' },
};
export const printFormat = (s: State, c: CompanyId): PrintFormat => ({ ...DEFAULT_PRINT[c], ...(s.printFormats[c] ?? {}) });
export function setPrintFormat(s: State, p: { c: CompanyId; f: PrintFormat }) {
  if (!COMPANY_IDS.includes(p.c)) fail('Unknown company');
  if (!/^#[0-9a-f]{6}$/i.test(p.f.accent || '')) fail('Pick an accent colour');
  if ((p.f.terms || '').length > 600 || (p.f.footer || '').length > 200 || (p.f.bankDetails || '').length > 200) fail('Keep the terms under 600 characters, and the footer and bank details under 200');
  s.printFormats[p.c] = { accent: p.f.accent, terms: p.f.terms || '', bankDetails: p.f.bankDetails || '', footer: p.f.footer || '', arabic: !!p.f.arabic, showQr: !!p.f.showQr };
}
