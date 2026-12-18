import React, { useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Plus, Trash2, Save, Info, ShieldAlert } from 'lucide-react';
import { useApp } from '../app/context';
import { useERP } from '../engine/store';
import { ACCOUNT, COA, COMPANIES, CompanyId, CUSTOMERS, CUSTOMER, FX_TO_AED, ITEMS, ITEM, Item, SUPPLIERS, SUPPLIER, WAREHOUSES, ModuleKey, rateOn, SERVICE_ITEMS, COST_CENTRE } from '../data/masters';
import { State, Doc, creditLimit, partyBalance, saleVat, suppVat, companyCur, PricingRule, SALE_TYPES, PURCHASE_TYPES } from '../engine/core';
import { bestRule, fieldsFor } from '../engine/more';
import { ExpenseForm, PrepaidForm, CashTransferForm, ServiceNoteForm, StockToolForm, CustomFieldInputs } from './More';
import { sellRate } from '../engine/seed';
import { openInvoices } from '../engine/reports';
import { fmtMoney, fmtNum, r2, fmtDate } from '../lib/format';
import { Card, Empty, Field, PageHeader, CoTag, Badge } from '../components/ui';
import { Combo, ComboOption } from '../components/Combo';
import { CcSelect } from './Extras';

const WH_INFO = Object.fromEntries(Object.values(WAREHOUSES).flat().map((w) => [w.name, w]));
export const whOptions = (names: string[]): ComboOption[] => names.map((n) => ({ value: n, label: n, sub: WH_INFO[n] ? `${WH_INFO[n].type} · ${WH_INFO[n].city}${WH_INFO[n].main ? ' · Main' : ''}` : undefined }));
export const customerOpt = (x: (typeof CUSTOMERS)[number]): ComboOption => ({ value: x.id, label: x.name, sub: `Customer · ${x.city} · ${x.company}`, keys: x.id });
export const supplierOpt = (x: (typeof SUPPLIERS)[number]): ComboOption => ({ value: x.id, label: x.name, sub: `Supplier · ${x.country}`, keys: x.id });
let itemOpts: { n: number; v: ComboOption[] } = { n: -1, v: [] };
const svcOpts: ComboOption[] = SERVICE_ITEMS.map((x) => ({ value: x.code, label: `${x.code} · ${x.name}`, sub: `Service · per ${x.uom}` }));
/** Item picker options, rebuilt when items are imported. Selling documents can also pick service items. */
export const itemOptions = (services?: boolean): ComboOption[] => { if (itemOpts.n !== ITEMS.length) itemOpts = { n: ITEMS.length, v: ITEMS.map((x) => ({ value: x.code, label: `${x.code} · ${x.name}`, sub: `${x.category} · ${x.brand}`, keys: x.barcode })) }; return services ? [...svcOpts, ...itemOpts.v] : itemOpts.v; };

export interface LineIn { item: string; uom: string; qty: number; rate: number; wh?: string; counted?: number; base?: number; manual?: boolean; rule?: string }
export type RuleFor = (item: string, qty: number) => PricingRule | undefined;
/** Sets a line's rate from its list rate and the best pricing rule, unless the rate was typed by hand. */
export const priced = (l: LineIn, base: number, ruleFor?: RuleFor): LineIn => { const it = ITEM[l.item]; const r = it && ruleFor ? ruleFor(l.item, (l.qty || 0) * (it.uoms[l.uom] ?? 1)) : undefined; return { ...l, base, manual: false, rule: r?.id, rate: r ? r2(base * (1 - r.pct / 100)) : base }; };
export const stockQty = (s: State, c: CompanyId, wh: string, item: string) => s.bins.get(`${c}|${wh}|${item}`)?.qty ?? 0;
export const custRate = (it: Item, c: CompanyId, cust?: string, uom?: string) => r2(sellRate(it, c) * (it.uoms[uom ?? it.uom] ?? 1) * (1 - (cust ? CUSTOMER[cust]?.discount ?? 0 : 0) / 100));
export const buyRate = (it: Item, sup: string, uom?: string) => { const sp = SUPPLIER[sup]; const base = sp?.internal ? it.cost * 1.08 : (it.cost * (sp && (sp.currency === 'USD' || sp.currency === 'EUR') ? 0.93 : 1)) / FX_TO_AED[sp?.currency ?? 'AED']; return r2(base * (it.uoms[uom ?? it.uom] ?? 1)); };
export function lastPrice(s: State, party: string, item: string) {
  for (let i = s.docs.length - 1; i >= 0; i--) { const d = s.docs[i]; if (d.party === party && (d.type === 'Sales Invoice' || d.type === 'Purchase Invoice') && !d.isReturn) { const l = d.lines?.find((x) => x.item === item); if (l) return { rate: l.rate, uom: l.uom, d: d.d, no: d.no }; } }
  return null;
}

const KINDS: Record<string, { title: string; m: ModuleKey; party?: 'Customer' | 'Supplier' }> = {
  quotation: { title: 'New quotation', m: 'sales', party: 'Customer' }, 'sales-order': { title: 'New sales order', m: 'sales', party: 'Customer' },
  'sales-invoice': { title: 'New sales invoice', m: 'sales', party: 'Customer' }, 'material-request': { title: 'New material request', m: 'purchase' },
  'purchase-order': { title: 'New purchase order', m: 'purchase', party: 'Supplier' }, 'payment-receive': { title: 'Receive payment from customer', m: 'finance', party: 'Customer' },
  'payment-pay': { title: 'Pay supplier', m: 'finance', party: 'Supplier' }, 'payment-request': { title: 'New payment request', m: 'finance', party: 'Supplier' },
  journal: { title: 'New journal entry', m: 'finance' }, 'stock-transfer': { title: 'New stock entry', m: 'inventory' },
  'stock-reconciliation': { title: 'New stock count', m: 'inventory' }, 'landed-cost': { title: 'New landed cost voucher', m: 'purchase' },
  expense: { title: 'New expense voucher', m: 'finance' }, prepaid: { title: 'New prepaid expense', m: 'finance' }, 'cash-transfer': { title: 'New cash / bank transfer', m: 'finance' },
  'service-note': { title: 'New service completion note', m: 'sales', party: 'Customer' }, revaluation: { title: 'Stock revaluation', m: 'inventory' },
  conversion: { title: 'Stock conversion', m: 'inventory' }, 'consumable-issue': { title: 'Consumable issue', m: 'inventory' },
};

export function NewDoc() {
  const { kind } = useParams(); const k = KINDS[kind!]; const { can, role, canApprove } = useApp(); const navTo = useNavigate();
  if (!k) return <div className="card"><Empty title="Unknown document type" /></div>;
  if (!can(k.m, 'write')) return <div className="card"><Empty icon={<ShieldAlert size={20} />} title="You cannot create this document" body={`Your role (${role?.name}) has no write access to this module.`} /></div>;
  if (kind === 'payment-pay' && !canApprove('Payment Request')) return <div className="card"><Empty icon={<ShieldAlert size={20} />} title="Supplier payments need approval" body={`Your role (${role?.name}) cannot release supplier payments directly. Raise a payment request and the Finance Manager approves it.`} action={<button className="btn primary" onClick={() => navTo(`/new/payment-request${window.location.search}`)}>Request payment approval</button>} /></div>;
  if (kind === 'payment-receive' || kind === 'payment-pay' || kind === 'payment-request') return <PaymentForm key={kind} kind={kind} />;
  if (kind === 'journal') return <JournalForm />;
  if (kind === 'stock-transfer') return <StockEntryForm />;
  if (kind === 'stock-reconciliation') return <StockCountForm />;
  if (kind === 'landed-cost') return <LandedCostForm />;
  if (kind === 'expense') return <ExpenseForm />;
  if (kind === 'prepaid') return <PrepaidForm />;
  if (kind === 'cash-transfer') return <CashTransferForm />;
  if (kind === 'service-note') return <ServiceNoteForm />;
  if (kind === 'revaluation' || kind === 'conversion' || kind === 'consumable-issue') return <StockToolForm key={kind} kind={kind} />;
  return <TradeForm key={kind} kind={kind!} />;
}

export function useCompany(initial?: CompanyId) {
  const { scope, allowed, defaults } = useApp();
  return useState<CompanyId>(initial ?? (scope === 'ALL' ? (defaults.c && allowed.includes(defaults.c) ? defaults.c : allowed[0]) : scope));
}
export function CompanySelect({ value, onChange, disabled }: { value: CompanyId; onChange: (c: CompanyId) => void; disabled?: boolean }) {
  const { allowed } = useApp();
  return <select className="select" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as CompanyId)}>{allowed.map((c) => <option key={c} value={c}>{COMPANIES[c].name} ({COMPANIES[c].currency})</option>)}</select>;
}

// ---------------- sales & purchase documents ----------------
function TradeForm({ kind }: { kind: string }) {
  const s = useERP(); const { run, defaults, custOk, whOk } = useApp(); const nav = useNavigate(); const [qs] = useSearchParams();
  const src = qs.get('from') ? s.idx.get(qs.get('from')!) : undefined;
  const isSale = ['quotation', 'sales-order', 'sales-invoice'].includes(kind); const isMR = kind === 'material-request';
  const [c, setC] = useCompany(src?.c);
  const defWh = (x: CompanyId) => (defaults.wh && WAREHOUSES[x].some((w) => w.name === defaults.wh) ? defaults.wh : WAREHOUSES[x].find((w) => w.main)!.name);
  const [stype, setStype] = useState(src?.stype ?? defaults.stype ?? 'Local'); const [ptype, setPtype] = useState(src?.ptype ?? '');
  const [custom, setCustom] = useState<Record<string, string>>(src?.custom ?? {});
  const [party, setParty] = useState<string>(src?.party ?? (isSale ? '' : isMR ? '' : (qs.get('supplier') ?? '')));
  const [d, setD] = useState(s.today); const [remarks, setRemarks] = useState('');
  const [wh, setWh] = useState(src?.wh ?? defWh(c));
  const [lines, setLines] = useState<LineIn[]>(() => {
    const pre = qs.get('items');
    if (pre) return pre.split(',').map((x) => { const [item, q] = x.split(':'); const it = ITEM[item]; return { item, uom: it.uom, qty: Number(q) || 1, rate: isSale ? custRate(it, c) : isMR ? r2(it.cost / FX_TO_AED[companyCur(c)]) : buyRate(it, qs.get('supplier') ?? it.supplier) }; });
    return src?.lines ? src.lines.map((l) => ({ item: l.item, uom: l.uom, qty: l.qty, rate: l.rate, rule: l.rule, manual: true })) : [{ item: '', uom: '', qty: 1, rate: 0 }];
  });
  const [dueDays, setDueDays] = useState<number | ''>(''); const [cc, setCc] = useState(src?.cc ?? (defaults.cc && COST_CENTRE[defaults.cc]?.c === c ? defaults.cc : ''));
  const parties = isSale ? CUSTOMERS.filter((x) => x.company === c && custOk(x.id)) : SUPPLIERS.filter((x) => x.internal !== c);
  const autoPtype = (sup: string) => (SUPPLIER[sup]?.internal ? 'Inter-company' : SUPPLIER[sup] && SUPPLIER[sup].currency !== companyCur(c) ? 'Import' : 'Local');
  const ruleFor: RuleFor | undefined = isMR ? undefined : (item, qty) => bestRule(s, { side: isSale ? 'Selling' : 'Buying', c, item, party: party || undefined, qty, d });
  const fields = isMR ? [] : fieldsFor(s, isSale ? 'Sales' : 'Purchase');
  const cur = isSale || isMR ? companyCur(c) : src?.cur ?? SUPPLIER[party]?.currency ?? companyCur(c);
  const vat = isSale ? (party ? saleVat(c, party, stype) : stype === 'Export' ? 0 : COMPANIES[c].vatRate) : isMR ? 0 : party && cur === companyCur(c) ? suppVat(c, party) : 0;
  const net = r2(lines.reduce((a, l) => a + (l.qty || 0) * (l.rate || 0), 0)); const tax = r2((net * vat) / 100); const grand = r2(net + tax);
  const lim = isSale && party ? creditLimit(s, party) : 0; const bal = isSale && party ? partyBalance(s, c, party) : 0;
  const changeCompany = (x: CompanyId) => { setC(x); setParty(''); setWh(defWh(x)); setCc(''); setLines([{ item: '', uom: '', qty: 1, rate: 0 }]); };
  const changeParty = (p: string) => {
    setParty(p); if (!isSale && !isMR) setPtype(autoPtype(p));
    const rf: RuleFor = (item, qty) => bestRule(s, { side: isSale ? 'Selling' : 'Buying', c, item, party: p || undefined, qty, d });
    setLines((ls) => ls.map((l) => (l.item ? priced(l, isSale ? custRate(ITEM[l.item], c, p, l.uom) : buyRate(ITEM[l.item], p, l.uom), rf) : l)));
  };
  const rateFor = (it: Item, uom: string) => (isSale ? (it.service ? r2(it.price * (it.uoms[uom] ?? 1) / FX_TO_AED[companyCur(c)]) : custRate(it, c, party, uom)) : isMR ? r2((it.cost * (it.uoms[uom] ?? 1)) / FX_TO_AED[companyCur(c)]) : buyRate(it, party || it.supplier, uom));
  const save = () => {
    const ls = lines.filter((l) => l.item);
    if (!isMR && !party) return alert0('Select a ' + (isSale ? 'customer' : 'supplier'));
    if (!ls.length) return alert0('Add at least one item');
    for (const f of fields) if (f.required && !custom[f.id]?.trim()) return alert0(`${f.label} is required`);
    const p: any = { c, d, lines: ls.map((l) => ({ item: l.item, uom: l.uom, qty: l.qty, rate: l.rate, rule: l.rule })), remarks: remarks || undefined, from: src?.no, cc: cc || undefined, custom: Object.values(custom).some(Boolean) ? custom : undefined };
    if (isSale) p.stype = stype; if (kind === 'purchase-order') p.ptype = ptype || autoPtype(party);
    let type = '';
    if (kind === 'quotation') { type = 'quotation'; p.customer = party; }
    if (kind === 'sales-order') { type = 'salesOrder'; p.customer = party; }
    if (kind === 'sales-invoice') { type = 'salesInvoice'; p.customer = party; p.wh = wh; if (dueDays !== '') p.dueDays = Number(dueDays); if (src?.type === 'Sales Order') p.updateStock = true; }
    if (kind === 'material-request') { type = 'materialRequest'; p.wh = wh; }
    if (kind === 'purchase-order') { type = 'purchaseOrder'; p.supplier = party; p.wh = wh; p.cur = cur; }
    const doc = run<Doc>(type, p, (r) => `${r.no} created${r.status === 'Pending Approval' ? ' and sent for approval' : ''}`);
    if (doc) nav(`/doc/${doc.no}`, { replace: true });
  };
  const { toast } = useApp(); const alert0 = (m: string) => toast(m, 'error');
  return (
    <div>
      <PageHeader title={KINDS[kind].title} crumbs={[[isSale ? 'Sales & CRM' : 'Purchase'], [KINDS[kind].title]]} sub={src ? <>Created from <b className="mono">{src.no}</b> ({src.type})</> : undefined}
        actions={<><button className="btn" onClick={() => nav(-1)}>Cancel</button><button className="btn primary" onClick={save}><Save size={15} />Save & submit</button></>} />
      <Card>
        <div className="grid g4">
          <Field label="Company"><CompanySelect value={c} onChange={changeCompany} disabled={!!src} /></Field>
          {!isMR && <Field label={isSale ? 'Customer' : 'Supplier'}>
            <Combo value={party} onChange={changeParty} disabled={!!src?.party} ariaLabel={isSale ? 'Customer' : 'Supplier'} placeholder={isSale ? 'Search customer…' : 'Search supplier…'}
              options={parties.map((x) => ({ value: x.id, label: `${x.name}${'currency' in x && (x as any).currency !== companyCur(c) ? ` (${(x as any).currency})` : ''}`, sub: (x as any).city ?? (x as any).country ?? x.id, keys: x.id }))} />
          </Field>}
          <Field label="Posting date" hint="Postings into closed periods are blocked"><input type="date" className="input" value={d} max={s.today} onChange={(e) => setD(e.target.value)} /></Field>
          {(kind === 'sales-invoice' || isMR || kind === 'purchase-order') && <Field label={kind === 'sales-invoice' ? 'Deliver from warehouse' : 'Receive into warehouse'}><Combo value={wh} onChange={setWh} options={whOptions(WAREHOUSES[c].map((w) => w.name).filter((w) => whOk(w) || w === wh))} ariaLabel="Warehouse" placeholder="Search warehouse…" /></Field>}
          {kind !== 'quotation' && !isMR && <Field label="Cost centre" hint="Blank follows the warehouse"><CcSelect c={c} value={cc} onChange={setCc} emptyLabel="From warehouse" /></Field>}
          {isSale && <Field label="Sale type" hint={stype === 'Export' ? 'Export: zero-rated VAT' : undefined}><select className="select" value={stype} disabled={!!src?.stype && kind !== 'quotation'} onChange={(e) => setStype(e.target.value)}>{SALE_TYPES.map((x) => <option key={x}>{x}</option>)}</select></Field>}
          {kind === 'purchase-order' && <Field label="Purchase type"><select className="select" value={ptype || (party ? autoPtype(party) : 'Local')} onChange={(e) => setPtype(e.target.value)}>{PURCHASE_TYPES.map((x) => <option key={x}>{x}</option>)}</select></Field>}
          {kind === 'sales-invoice' && <Field label="Payment terms (days)" hint={party ? `Customer default: ${CUSTOMER[party]?.terms} days` : undefined}><input className="input" type="number" min={0} value={dueDays} placeholder={party ? String(CUSTOMER[party]?.terms) : ''} onChange={(e) => setDueDays(e.target.value === '' ? '' : Number(e.target.value))} /></Field>}
        </div>
        {isSale && party && (
          <div className={`callout ${lim && bal + grand > lim ? 'warning' : 'neutral'} mt-16`}><Info size={16} /><div>
            <b>{CUSTOMER[party].name}</b> · {CUSTOMER[party].group} · discount {CUSTOMER[party].discount}% · terms {CUSTOMER[party].terms} days<br />
            Balance {fmtMoney(bal, cur)} · credit limit {lim ? fmtMoney(lim, cur) : 'none'}{lim && bal + grand > lim ? <> · <b>this document takes the customer over the limit{kind === 'sales-order' ? ', so the order will go for Sales Manager approval' : ''}.</b></> : ''}
          </div></div>
        )}
        {!isSale && !isMR && party && cur !== companyCur(c) && <div className="callout neutral mt-16"><Info size={16} />Supplier bills in {cur}. Rate today: 1 {cur} = {rateOn(cur, companyCur(c), d).toFixed(4)} {companyCur(c)} (demo rate). Payables are revalued at month-end.</div>}
      </Card>
      <Card title="Items" className="mt-16" flush>
        <LineEditor s={s} c={c} lines={lines} setLines={setLines} wh={wh} party={party} cur={cur} rateFor={rateFor} showStock={isSale || isMR} ruleFor={ruleFor} services={isSale} />
        <div className="row end" style={{ padding: '14px 18px', gap: 28, borderTop: '1px solid var(--border)' }}>
          <div className="col" style={{ alignItems: 'flex-end' }}><span className="xs muted">Net</span><b className="num">{fmtMoney(net, cur)}</b></div>
          <div className="col" style={{ alignItems: 'flex-end' }}><span className="xs muted">VAT {vat}%</span><b className="num">{fmtMoney(tax, cur)}</b></div>
          <div className="col" style={{ alignItems: 'flex-end' }}><span className="xs muted">Grand total</span><b className="num" style={{ fontSize: 17 }}>{fmtMoney(grand, cur)}</b></div>
        </div>
      </Card>
      {fields.length > 0 && <Card title="Additional fields" sub="Defined by your administrator in Settings" className="mt-16"><CustomFieldInputs fields={fields} value={custom} onChange={setCustom} /></Card>}
      <Card className="mt-16"><Field label="Remarks"><textarea className="textarea" rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} /></Field></Card>
    </div>
  );
}

export function LineEditor({ s, c, lines, setLines, wh, party, cur, rateFor, showStock, ruleFor, services }: { s: State; c: CompanyId; lines: LineIn[]; setLines: (f: (l: LineIn[]) => LineIn[]) => void; wh: string; party?: string; cur: string; rateFor: (it: Item, uom: string) => number; showStock?: boolean; ruleFor?: RuleFor; services?: boolean }) {
  const upd = (i: number, p: Partial<LineIn>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...p } : l)));
  /** Re-prices a line after its item, unit or quantity changes. */
  const reprice = (i: number, p: Partial<LineIn>) => setLines((ls) => ls.map((l, j) => { if (j !== i) return l; const n = { ...l, ...p }; const it = ITEM[n.item]; if (!it) return n; if (n.manual && p.qty !== undefined && p.item === undefined && p.uom === undefined) return n; return priced(n, p.item !== undefined || p.uom !== undefined || n.base == null ? rateFor(it, n.uom) : n.base, ruleFor); }));
  return (
    <div className="table-wrap">
      <table className="t">
        <thead><tr><th style={{ minWidth: 240 }}>Item</th><th>UOM</th><th className="r">Qty</th><th className="r">Rate ({cur})</th><th className="r">Amount</th>{showStock && <th className="r">In stock</th>}<th className="hide-sm">Last price</th><th /></tr></thead>
        <tbody>
          {lines.map((l, i) => {
            const it = ITEM[l.item]; const lp = it && party ? lastPrice(s, party, l.item) : null; const q = it ? stockQty(s, c, wh, l.item) : 0; const need = it ? l.qty * (it.uoms[l.uom] ?? 1) : 0;
            return (
              <tr key={i}>
                <td><Combo small value={l.item} options={itemOptions(services)} ariaLabel="Item" placeholder="Search item name, code or barcode…" onChange={(v) => { const x = ITEM[v]; if (x) reprice(i, { item: x.code, uom: x.uom }); else upd(i, { item: '', rule: undefined }); }} />
                  {l.rule && <div className="xs" style={{ marginTop: 3, color: 'var(--success)' }}>Pricing rule: {s.pricingRules.find((r) => r.id === l.rule)?.name} (−{s.pricingRules.find((r) => r.id === l.rule)?.pct}%)</div>}</td>
                <td style={{ minWidth: 130 }}><select className="select sm" style={{ width: 130 }} value={l.uom} disabled={!it} aria-label="Unit" onChange={(e) => reprice(i, { uom: e.target.value })}>
                  {it ? Object.entries(it.uoms).map(([u, f]) => <option key={u as string} value={u as string}>{u}{f !== 1 ? ` (${f} ${it.uom})` : ''}</option>) : <option />}</select></td>
                <td className="r"><input className="input sm num" style={{ width: 80, textAlign: 'right' }} type="number" min={1} step={1} value={l.qty} aria-label="Quantity" onChange={(e) => reprice(i, { qty: Number(e.target.value) })} /></td>
                <td className="r"><input className="input sm num" style={{ width: 110, textAlign: 'right' }} type="number" min={0} step="0.01" value={l.rate} aria-label="Rate" onChange={(e) => upd(i, { rate: Number(e.target.value), manual: true, rule: undefined })} /></td>
                <td className="r num">{fmtNum((l.qty || 0) * (l.rate || 0))}</td>
                {showStock && <td className={`r num ${it && !it.service && need > q ? 'neg' : ''}`}>{it ? (it.service ? <span className="faint">Service</span> : `${fmtNum(q, 0)} ${it.uom}`) : ''}</td>}
                <td className="hide-sm small muted">{lp ? `${fmtNum(lp.rate)} / ${lp.uom} on ${fmtDate(lp.d)}` : it ? 'No previous sale' : ''}</td>
                <td><button className="btn ghost sm icon" aria-label="Remove line" disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}><Trash2 size={14} /></button></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div style={{ padding: '10px 14px' }}><button className="btn sm" onClick={() => setLines((ls) => [...ls, { item: '', uom: '', qty: 1, rate: 0 }])}><Plus size={14} />Add line</button></div>
    </div>
  );
}

// ---------------- payments ----------------
function PaymentForm({ kind }: { kind: string }) {
  const s = useERP(); const { run, toast } = useApp(); const nav = useNavigate(); const [qs] = useSearchParams();
  const inv0 = qs.get('inv') ? s.idx.get(qs.get('inv')!) : undefined;
  const receive = kind === 'payment-receive'; const isReq = kind === 'payment-request';
  const [c, setC] = useCompany(inv0?.c);
  const [party, setParty] = useState(inv0?.party ?? ''); const [d, setD] = useState(s.today);
  const [account, setAccount] = useState('1120'); const [mode, setMode] = useState(receive ? 'Bank Transfer' : 'Bank Transfer');
  const [ref, setRef] = useState(''); const [chqDate, setChqDate] = useState(s.today); const [chqBank, setChqBank] = useState('');
  const invs = useMemo(() => (party ? openInvoices(s, c, party, receive ? 'Customer' : 'Supplier') : []), [s, s.version, c, party, receive]);
  const [alloc, setAlloc] = useState<Record<string, number>>(() => (inv0 ? { [inv0.no]: inv0.outstanding ?? 0 } : {}));
  const allocated = r2(Object.values(alloc).reduce((a, x) => a + (Number(x) || 0), 0));
  const [amount, setAmount] = useState<number | ''>(inv0?.outstanding ?? '');
  const cur = receive ? companyCur(c) : (SUPPLIER[party]?.currency && SUPPLIER[party].currency !== companyCur(c) ? SUPPLIER[party].currency : companyCur(c));
  const parties = receive ? CUSTOMERS.filter((x) => x.company === c) : SUPPLIERS.filter((x) => x.internal !== c);
  const partyOpts = useMemo(() => {
    const bal: Record<string, number> = {}; for (const g of s.gl) if (g.c === c && g.party) bal[g.party] = (bal[g.party] ?? 0) + g.dr - g.cr;
    return parties.map((x) => {
      const b = r2(receive ? bal[x.id] ?? 0 : -(bal[x.id] ?? 0)); const where = 'city' in x ? x.city : x.country;
      return { value: x.id, label: x.name, keys: x.id, sub: `${where} · ${b > 0.005 ? `${receive ? 'owes' : 'we owe'} ${fmtMoney(b, companyCur(c))}` : 'nothing outstanding'}` };
    });
  }, [s, s.version, c, receive]);
  const pdc = receive && mode === 'Post-dated cheque';
  const save = () => {
    if (!party) return toast(`Select a ${receive ? 'customer' : 'supplier'}`, 'error');
    const refs = Object.entries(alloc).filter(([, v]) => Number(v) > 0).map(([no, v]) => ({ no, amount: Number(v) }));
    if (isReq) { const doc = run<Doc>('paymentRequest', { c, d, supplier: party, refs, account }, (r) => `${r.no} sent for Finance approval`); if (doc) nav(`/doc/${doc.no}`, { replace: true }); return; }
    const amt = Number(amount);
    if (pdc) {
      if (!ref.trim()) return toast('Enter the cheque number', 'error');
      if (!(amt > 0)) return toast('Enter the cheque amount', 'error');
      if (chqDate < d) return toast('A post-dated cheque must be dated on or after today', 'error');
      const ch = run('addCheque', { c, no: ref.trim(), bank: chqBank || 'Customer bank', party, pt: 'Customer', type: 'Received', amount: amt, received: d, chequeDate: chqDate, status: 'In Hand', invoice: refs[0]?.no }, `Cheque ${ref} recorded as post-dated (in hand)`);
      if (ch) nav('/finance/cheques'); return;
    }
    const doc = run<Doc>('payment', { c, d, payType: receive ? 'Receive' : 'Pay', party, amount: amt, refs, account, mode, ref: ref || undefined }, (r) => `${r.no} posted`);
    if (doc) nav(`/doc/${doc.no}`, { replace: true });
  };
  return (
    <div>
      <PageHeader title={KINDS[kind].title} crumbs={[['Finance & Accounting'], [KINDS[kind].title]]}
        sub={isReq ? 'The payment is released only after a Finance Manager approves it.' : receive ? 'Allocate the receipt against open invoices. Any balance stays as a customer advance.' : 'Foreign currency payments post the exchange difference to 6900.'}
        actions={<><button className="btn" onClick={() => nav(-1)}>Cancel</button><button className="btn primary" onClick={save}><Save size={15} />{isReq ? 'Submit for approval' : pdc ? 'Record cheque' : 'Post payment'}</button></>} />
      <Card>
        <div className="grid g4">
          <Field label="Company"><CompanySelect value={c} disabled={!!inv0} onChange={(x) => { setC(x); setParty(''); setAlloc({}); }} /></Field>
          <Field label={receive ? 'Customer' : 'Supplier'}><Combo value={party} disabled={!!inv0} onChange={(v) => { setParty(v); setAlloc({}); setAmount(''); }} options={partyOpts} ariaLabel={receive ? 'Customer' : 'Supplier'} placeholder={receive ? 'Search customer…' : 'Search supplier…'} /></Field>
          <Field label="Posting date"><input type="date" className="input" value={d} max={s.today} onChange={(e) => setD(e.target.value)} /></Field>
          <Field label={receive ? 'Deposit to' : 'Pay from'}><select className="select" value={account} onChange={(e) => setAccount(e.target.value)}>{['1120', '1130', '1110'].map((a) => <option key={a} value={a}>{a} · {ACCOUNT[a].name}</option>)}</select></Field>
          {!isReq && <Field label="Mode"><select className="select" value={mode} onChange={(e) => setMode(e.target.value)}>{['Bank Transfer', 'Cheque', 'Cash', 'Card', ...(receive ? ['Post-dated cheque'] : [])].map((m) => <option key={m}>{m}</option>)}</select></Field>}
          {!isReq && <Field label={pdc || mode === 'Cheque' ? 'Cheque number' : 'Reference'}><input className="input" value={ref} onChange={(e) => setRef(e.target.value)} /></Field>}
          {pdc && <Field label="Cheque date"><input type="date" className="input" value={chqDate} min={d} onChange={(e) => setChqDate(e.target.value)} /></Field>}
          {pdc && <Field label="Drawn on bank"><input className="input" value={chqBank} onChange={(e) => setChqBank(e.target.value)} placeholder="e.g. Mashreq Bank" /></Field>}
          {!isReq && <Field label={`Amount (${cur})`} hint={allocated ? `Allocated ${fmtMoney(allocated, cur)}` : undefined}><input className="input num" type="number" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value === '' ? '' : Number(e.target.value))} /></Field>}
        </div>
        {pdc && <div className="callout neutral mt-16"><Info size={16} />A post-dated cheque is held in hand and posts nothing until it is deposited and cleared from Cheques & PDC.</div>}
      </Card>
      <Card title="Open invoices" sub={party ? `${invs.length} open` : 'Select a party first'} className="mt-16" flush actions={invs.length > 0 && !pdc && <button className="btn sm" onClick={() => { const a: Record<string, number> = {}; let left = Number(amount) || invs.reduce((x, i) => x + (i.outstanding ?? 0), 0); for (const i of invs) { const v = r2(Math.min(left, i.outstanding ?? 0)); if (v > 0) a[i.no] = v; left -= v; } setAlloc(a); if (amount === '') setAmount(r2(Object.values(a).reduce((x, y) => x + y, 0))); }}>Allocate oldest first</button>}>
        {invs.length ? (
          <div className="table-wrap"><table className="t"><thead><tr><th>Invoice</th><th>Date</th><th>Due</th><th className="r">Total</th><th className="r">Outstanding</th><th className="r">Allocate</th></tr></thead>
            <tbody>{invs.map((i) => <tr key={i.no}><td className="mono">{i.no}</td><td>{fmtDate(i.d)}</td><td className={i.due! < s.today ? 'neg' : ''}>{fmtDate(i.due)}</td><td className="r num">{fmtNum(i.grand)}</td><td className="r num">{fmtNum(i.outstanding!)}</td>
              <td className="r"><input className="input sm num" style={{ width: 120, textAlign: 'right' }} type="number" min={0} max={i.outstanding} step="0.01" value={alloc[i.no] ?? ''} aria-label={`Allocate to ${i.no}`} onChange={(e) => setAlloc({ ...alloc, [i.no]: Number(e.target.value) })} /></td></tr>)}</tbody></table></div>
        ) : <Empty title={party ? 'No open invoices' : 'Select a party'} body={party && receive ? 'You can still record the receipt as an advance.' : undefined} />}
      </Card>
    </div>
  );
}

// ---------------- journal ----------------
function JournalForm() {
  const s = useERP(); const { run, toast } = useApp(); const nav = useNavigate();
  const [c, setC] = useCompany(); const [d, setD] = useState(s.today); const [title, setTitle] = useState(''); const [remarks, setRemarks] = useState('');
  const [approval, setApproval] = useState(true);
  const [lines, setLines] = useState<{ a: string; dr: number | ''; cr: number | ''; party?: string; cc?: string }[]>([{ a: '6800', dr: '', cr: '' }, { a: '2400', dr: '', cr: '' }]);
  const dr = r2(lines.reduce((x, l) => x + (Number(l.dr) || 0), 0)), cr = r2(lines.reduce((x, l) => x + (Number(l.cr) || 0), 0));
  const upd = (i: number, p: any) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...p } : l)));
  const save = (draft: boolean) => {
    if (!title.trim()) return toast('Enter a title for the journal', 'error');
    const ls = lines.map((l) => ({ a: l.a, dr: Number(l.dr) || 0, cr: Number(l.cr) || 0, party: l.party || undefined, pt: l.party ? (CUSTOMER[l.party] ? 'Customer' : 'Supplier') : undefined, cc: /^[456]/.test(l.a) && l.cc ? l.cc : undefined }));
    if (ls.some((l) => (l.a === '1200' || l.a === '2100') && !l.party && (l.dr || l.cr))) return toast('Receivable and payable lines need a party', 'error');
    const doc = run<Doc>('journal', { c, d, title, lines: ls, remarks, draft, requireApproval: !draft && approval }, (r) => `${r.no} ${r.status === 'Pending Approval' ? 'sent for approval' : r.status === 'Draft' ? 'saved as draft' : 'posted'}`);
    if (doc) nav(`/doc/${doc.no}`, { replace: true });
  };
  return (
    <div>
      <PageHeader title="New journal entry" crumbs={[['Finance & Accounting'], ['Journal Entries', '/list/journals'], ['New']]} sub="Every journal must balance: total debits equal total credits."
        actions={<><button className="btn" onClick={() => nav(-1)}>Cancel</button><button className="btn" onClick={() => save(true)}>Save draft</button><button className="btn primary" disabled={dr !== cr || !dr} onClick={() => save(false)}><Save size={15} />{approval ? 'Submit for approval' : 'Post'}</button></>} />
      <Card>
        <div className="grid g4">
          <Field label="Company"><CompanySelect value={c} onChange={(x) => { setC(x); setLines((ls) => ls.map((l) => ({ ...l, cc: undefined }))); }} /></Field>
          <Field label="Posting date"><input type="date" className="input" value={d} max={s.today} onChange={(e) => setD(e.target.value)} /></Field>
          <Field label="Title"><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. December rent accrual" /></Field>
          <Field label="Approval"><label className="check" style={{ height: 34 }}><input type="checkbox" checked={approval} onChange={(e) => setApproval(e.target.checked)} />Send to Finance Manager before posting</label></Field>
        </div>
      </Card>
      <Card title="Lines" className="mt-16" flush>
        <div className="table-wrap"><table className="t"><thead><tr><th>Account</th><th>Party</th><th>Cost centre</th><th className="r">Debit ({companyCur(c)})</th><th className="r">Credit ({companyCur(c)})</th><th /></tr></thead>
          <tbody>{lines.map((l, i) => (
            <tr key={i}>
              <td><select className="select sm" value={l.a} onChange={(e) => upd(i, { a: e.target.value, party: undefined })} aria-label="Account">{COA.filter((a) => !a.isGroup).map((a) => <option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}</select></td>
              <td>{(l.a === '1200' || l.a === '2100') ? <div style={{ minWidth: 220 }}><Combo small value={l.party ?? ''} onChange={(v) => upd(i, { party: v })} ariaLabel="Party" placeholder={l.a === '1200' ? 'Search customer…' : 'Search supplier…'}
                options={l.a === '1200' ? CUSTOMERS.filter((x) => x.company === c).map(customerOpt) : SUPPLIERS.map(supplierOpt)} /></div> : <span className="faint small">—</span>}</td>
              <td>{/^[456]/.test(l.a) ? <CcSelect small c={c} value={l.cc ?? ''} onChange={(v) => upd(i, { cc: v })} emptyLabel="Head Office" /> : <span className="faint small">—</span>}</td>
              <td className="r"><input className="input sm num" style={{ width: 130, textAlign: 'right' }} type="number" min={0} step="0.01" value={l.dr} onChange={(e) => upd(i, { dr: e.target.value === '' ? '' : Number(e.target.value), cr: '' })} aria-label="Debit" /></td>
              <td className="r"><input className="input sm num" style={{ width: 130, textAlign: 'right' }} type="number" min={0} step="0.01" value={l.cr} onChange={(e) => upd(i, { cr: e.target.value === '' ? '' : Number(e.target.value), dr: '' })} aria-label="Credit" /></td>
              <td><button className="btn ghost sm icon" disabled={lines.length <= 2} onClick={() => setLines(lines.filter((_, j) => j !== i))} aria-label="Remove line"><Trash2 size={14} /></button></td>
            </tr>))}
            <tr className="total"><td colSpan={3}>Totals {dr !== cr && <Badge t="danger">Out of balance by {fmtNum(Math.abs(dr - cr))}</Badge>}{dr === cr && dr > 0 && <Badge t="success">Balanced</Badge>}</td><td className="r num">{fmtNum(dr)}</td><td className="r num">{fmtNum(cr)}</td><td /></tr>
          </tbody></table></div>
        <div style={{ padding: '10px 14px' }}><button className="btn sm" onClick={() => setLines([...lines, { a: '6800', dr: '', cr: '' }])}><Plus size={14} />Add line</button></div>
      </Card>
      <Card className="mt-16"><Field label="Remarks"><textarea className="textarea" rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} /></Field></Card>
    </div>
  );
}

// ---------------- stock ----------------
function StockEntryForm() {
  const s = useERP(); const { run, toast } = useApp(); const nav = useNavigate(); const [qs] = useSearchParams();
  const [c, setC] = useCompany();
  const [purpose, setPurpose] = useState<'Material Transfer' | 'Material Issue' | 'Material Receipt'>((qs.get('purpose') as any) || 'Material Transfer');
  const whs = WAREHOUSES[c].map((w) => w.name);
  const [from, setFrom] = useState(whs[0]); const [to, setTo] = useState(whs[1]); const [d, setD] = useState(s.today); const [reason, setReason] = useState(purpose === 'Material Issue' ? 'Damaged' : '');
  const [lines, setLines] = useState<LineIn[]>([{ item: qs.get('item') ?? '', uom: qs.get('item') ? ITEM[qs.get('item')!].uom : '', qty: Number(qs.get('qty')) || 1, rate: 0 }]);
  const save = () => {
    const ls = lines.filter((l) => l.item); if (!ls.length) return toast('Add at least one item', 'error');
    if (purpose === 'Material Issue' && !reason) return toast('Choose a reason for the issue', 'error');
    const doc = run<Doc>('stockEntry', { c, d, purpose, wh: purpose === 'Material Receipt' ? undefined : from, toWh: purpose === 'Material Issue' ? undefined : to, lines: ls.map((l) => ({ ...l, rate: purpose === 'Material Receipt' ? l.rate : undefined })), reason: reason || undefined, remarks: reason || undefined }, (r) => `${r.no} posted`);
    if (doc) nav(`/doc/${doc.no}`, { replace: true });
  };
  return (
    <div>
      <PageHeader title="New stock entry" crumbs={[['Inventory'], ['Stock Entries', '/list/stock-entries'], ['New']]} sub="Transfers move stock at valuation rate. Issues post to write-off; receipts post to stock adjustment."
        actions={<><button className="btn" onClick={() => nav(-1)}>Cancel</button><button className="btn primary" onClick={save}><Save size={15} />Post</button></>} />
      <Card>
        <div className="grid g4">
          <Field label="Company"><CompanySelect value={c} onChange={(x) => { setC(x); setFrom(WAREHOUSES[x][0].name); setTo(WAREHOUSES[x][1].name); }} /></Field>
          <Field label="Purpose"><select className="select" value={purpose} onChange={(e) => setPurpose(e.target.value as any)}><option>Material Transfer</option><option>Material Issue</option><option>Material Receipt</option></select></Field>
          {purpose !== 'Material Receipt' && <Field label="From warehouse"><Combo value={from} onChange={setFrom} options={whOptions(whs)} ariaLabel="From warehouse" placeholder="Search warehouse…" /></Field>}
          {purpose !== 'Material Issue' && <Field label="To warehouse"><Combo value={to} onChange={setTo} options={whOptions(whs)} ariaLabel="To warehouse" placeholder="Search warehouse…" /></Field>}
          {purpose === 'Material Issue' && <Field label="Reason"><select className="select" value={reason} onChange={(e) => setReason(e.target.value)}><option value="">Select…</option><option>Damaged</option><option>Expired</option><option>Internal use</option><option>Sample</option></select></Field>}
          <Field label="Posting date"><input type="date" className="input" value={d} max={s.today} onChange={(e) => setD(e.target.value)} /></Field>
        </div>
      </Card>
      <Card title="Items" className="mt-16" flush>
        <LineEditor s={s} c={c} lines={lines} setLines={setLines} wh={purpose === 'Material Receipt' ? to : from} cur={companyCur(c)} rateFor={(it) => (purpose === 'Material Receipt' ? r2(it.cost / FX_TO_AED[companyCur(c)]) : 0)} showStock />
      </Card>
    </div>
  );
}
function StockCountForm() {
  const s = useERP(); const { run, toast } = useApp(); const nav = useNavigate();
  const [c, setC] = useCompany(); const [wh, setWh] = useState(WAREHOUSES[c][0].name); const [d, setD] = useState(s.today); const [approval, setApproval] = useState(true);
  const [counts, setCounts] = useState<Record<string, number | ''>>({}); const [q, setQ] = useState('');
  const rows = ITEMS.filter((it) => stockQty(s, c, wh, it.code) > 0 || counts[it.code] !== undefined).filter((it) => !q || (it.code + it.name).toLowerCase().includes(q.toLowerCase()));
  const save = () => {
    const list = Object.entries(counts).filter(([, v]) => v !== '').map(([item, counted]) => ({ item, counted: Number(counted) }));
    if (!list.length) return toast('Enter at least one counted quantity', 'error');
    const doc = run<Doc>('stockReconciliation', { c, d, wh, counts: list, requireApproval: approval }, (r) => `${r.no} ${r.status === 'Pending Approval' ? 'sent for Inventory Manager approval' : 'posted'}`);
    if (doc) nav(`/doc/${doc.no}`, { replace: true });
  };
  return (
    <div>
      <PageHeader title="New stock count" crumbs={[['Inventory'], ['Stock Reconciliation', '/list/stock-reconciliations'], ['New']]} sub="Enter physical counts. Only items with a difference are adjusted."
        actions={<><button className="btn" onClick={() => nav(-1)}>Cancel</button><button className="btn primary" onClick={save}><Save size={15} />{approval ? 'Submit for approval' : 'Post adjustment'}</button></>} />
      <Card>
        <div className="grid g4">
          <Field label="Company"><CompanySelect value={c} onChange={(x) => { setC(x); setWh(WAREHOUSES[x][0].name); setCounts({}); }} /></Field>
          <Field label="Warehouse"><Combo value={wh} onChange={(v) => { setWh(v); setCounts({}); }} options={whOptions(WAREHOUSES[c].map((w) => w.name))} ariaLabel="Warehouse" placeholder="Search warehouse…" /></Field>
          <Field label="Count date"><input type="date" className="input" value={d} max={s.today} onChange={(e) => setD(e.target.value)} /></Field>
          <Field label="Approval"><label className="check" style={{ height: 34 }}><input type="checkbox" checked={approval} onChange={(e) => setApproval(e.target.checked)} />Requires Inventory Manager approval</label></Field>
        </div>
      </Card>
      <Card title="Count sheet" className="mt-16" flush actions={<input className="input sm" style={{ width: 220 }} placeholder="Filter items…" value={q} onChange={(e) => setQ(e.target.value)} />}>
        <div className="table-wrap"><table className="t"><thead><tr><th>Item</th><th className="r">System qty</th><th className="r">Counted</th><th className="r">Difference</th></tr></thead>
          <tbody>{rows.map((it) => { const sys = stockQty(s, c, wh, it.code); const v = counts[it.code]; const diff = v === '' || v === undefined ? null : Number(v) - sys; return (
            <tr key={it.code}><td><span className="mono">{it.code}</span> · {it.name}</td><td className="r num">{fmtNum(sys, 0)}</td>
              <td className="r"><input className="input sm num" style={{ width: 100, textAlign: 'right' }} type="number" min={0} value={v ?? ''} onChange={(e) => setCounts({ ...counts, [it.code]: e.target.value === '' ? '' : Number(e.target.value) })} aria-label={`Counted ${it.code}`} /></td>
              <td className={`r num ${diff ? (diff > 0 ? 'pos' : 'neg') : ''}`}>{diff === null ? '' : diff > 0 ? `+${diff}` : diff}</td></tr>); })}</tbody></table></div>
      </Card>
    </div>
  );
}
function LandedCostForm() {
  const s = useERP(); const { run, toast } = useApp(); const nav = useNavigate(); const [qs] = useSearchParams();
  const pr0 = qs.get('pr') ? s.idx.get(qs.get('pr')!) : undefined;
  const [c, setC] = useCompany(pr0?.c); const [d, setD] = useState(s.today);
  const [sel, setSel] = useState<string[]>(pr0 ? [pr0.no] : []);
  const [charges, setCharges] = useState<{ desc: string; amount: number | '' }[]>([{ desc: 'Sea freight', amount: '' }, { desc: 'Customs duty 5%', amount: '' }, { desc: 'Clearing & handling', amount: '' }]);
  const prs = s.docs.filter((x) => x.type === 'Purchase Receipt' && x.c === c).slice(-25).reverse();
  const total = r2(charges.reduce((a, x) => a + (Number(x.amount) || 0), 0));
  const save = () => {
    if (!sel.length) return toast('Select at least one purchase receipt', 'error');
    const doc = run<Doc>('landedCost', { c, d, receipts: sel, charges: charges.filter((x) => Number(x.amount) > 0).map((x) => ({ desc: x.desc, amount: Number(x.amount) })) }, (r) => `${r.no} posted. Charges added to stock value.`);
    if (doc) nav(`/doc/${doc.no}`, { replace: true });
  };
  return (
    <div>
      <PageHeader title="New landed cost voucher" crumbs={[['Purchase'], ['Landed Cost Vouchers', '/list/landed-costs'], ['New']]} sub="Charges are spread across the receipt lines by value. Stock still on hand absorbs its share; sold stock goes to cost of sales."
        actions={<><button className="btn" onClick={() => nav(-1)}>Cancel</button><button className="btn primary" onClick={save}><Save size={15} />Post</button></>} />
      <div className="grid g2">
        <Card title="Purchase receipts">
          <div className="grid g2 mb-16"><Field label="Company"><CompanySelect value={c} disabled={!!pr0} onChange={(x) => { setC(x); setSel([]); }} /></Field><Field label="Posting date"><input type="date" className="input" value={d} max={s.today} onChange={(e) => setD(e.target.value)} /></Field></div>
          <div className="col" style={{ gap: 6, maxHeight: 340, overflowY: 'auto' }}>{prs.map((p) => <label key={p.no} className="check" style={{ padding: '6px 4px' }}><input type="checkbox" checked={sel.includes(p.no)} onChange={(e) => setSel(e.target.checked ? [...sel, p.no] : sel.filter((x) => x !== p.no))} /><span className="mono">{p.no}</span><span className="muted small grow">{SUPPLIER[p.party!]?.name} · {fmtDate(p.d)}</span><span className="num small">{fmtMoney(p.grand, p.cur, 0)}</span></label>)}</div>
        </Card>
        <Card title={`Charges (${companyCur(c)})`}>
          {charges.map((x, i) => <div key={i} className="row mb-16" style={{ marginBottom: 8 }}><input className="input" value={x.desc} onChange={(e) => setCharges(charges.map((y, j) => (j === i ? { ...y, desc: e.target.value } : y)))} aria-label="Charge description" /><input className="input num" style={{ width: 140, textAlign: 'right' }} type="number" min={0} value={x.amount} onChange={(e) => setCharges(charges.map((y, j) => (j === i ? { ...y, amount: e.target.value === '' ? '' : Number(e.target.value) } : y)))} aria-label="Charge amount" /></div>)}
          <button className="btn sm" onClick={() => setCharges([...charges, { desc: 'Other charge', amount: '' }])}><Plus size={14} />Add charge</button>
          <div className="row between mt-16"><b>Total charges</b><b className="num">{fmtMoney(total, companyCur(c))}</b></div>
        </Card>
      </div>
    </div>
  );
}
