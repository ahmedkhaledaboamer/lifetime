// Screens for the additional documents and settings: expense, prepaid and transfer vouchers, service notes,
// stock revaluation / conversion / consumables, sales targets, rebates, pricing rules, supplier price history,
// service items, custom fields, user defaults, data filters, attachments, and the dialogs used on documents.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Plus, Save, Trash2, Paperclip, Download, Pencil, Play, Wrench, Info } from 'lucide-react';
import { useApp } from '../app/context';
import { useERP } from '../engine/store';
import * as M from '../engine/more';
import { Doc, State, companyCur, CustomField, PricingRule, RebateScheme, SALE_TYPES, bin, valRate, saleVat } from '../engine/core';
import { ACCOUNT, COA, COMPANIES, CompanyId, CUSTOMER, CUSTOMERS, ITEM, ITEMS, CATEGORIES, SUPPLIER, SALES_PERSONS, WAREHOUSES, SERVICE_ITEMS, COST_CENTRE, FX_TO_AED } from '../data/masters';
import { addMonths, fmtDate, fmtMonth, fmtMoney, fmtNum, fmtPct, monthEnd, r2 } from '../lib/format';
import { Badge, Card, CoTag, Empty, Field, Modal, PageHeader, Progress } from '../components/ui';
import { Combo, ComboOption } from '../components/Combo';
import { DataTable, Col } from '../components/DataTable';
import { ComboChart } from '../components/Charts';
import { useRP } from '../components/ReportCharts';
import { CcSelect } from './Extras';
import { useCompany, CompanySelect, LineEditor, LineIn, whOptions, customerOpt, itemOptions, stockQty, custRate } from './DocForm';
import { putFile, getFile, deleteFile } from '../lib/files';

const CASH = ['1110', '1120', '1130'];
const EXP_ACCOUNTS = COA.filter((a) => !a.isGroup && /^[56]/.test(a.code));
const pname = (id?: string) => (id ? CUSTOMER[id]?.name ?? SUPPLIER[id]?.name ?? id : '');
const glBal = (s: State, c: CompanyId, a: string) => r2(s.gl.reduce((x, g) => (g.c === c && g.a === a ? x + g.dr - g.cr : x), 0));
const AccSelect = ({ value, onChange, list, label }: { value: string; onChange: (v: string) => void; list: string[]; label: string }) =>
  <select className="select" value={value} aria-label={label} onChange={(e) => onChange(e.target.value)}>{list.map((a) => <option key={a} value={a}>{a} · {ACCOUNT[a].name}</option>)}</select>;
const num = (v: number | '') => (v === '' ? 0 : Number(v));
const numIn = (set: (v: number | '') => void) => (e: React.ChangeEvent<HTMLInputElement>) => set(e.target.value === '' ? '' : Number(e.target.value));
const CUSTOMER_GROUPS = [...new Set(CUSTOMERS.filter((x) => !x.internal).map((x) => x.group))];
const BRANDS = [...new Set(ITEMS.map((x) => x.brand))].sort();

// ---------------- custom fields ----------------
export function CustomFieldInputs({ fields, value, onChange }: { fields: CustomField[]; value: Record<string, string>; onChange: (v: Record<string, string>) => void }) {
  const set = (id: string, v: string) => onChange({ ...value, [id]: v });
  return <div className="grid g4">{fields.map((f) => <Field key={f.id} label={`${f.label}${f.required ? ' *' : ''}`}>
    {f.type === 'select' ? <select className="select" value={value[f.id] ?? ''} onChange={(e) => set(f.id, e.target.value)} aria-label={f.label}><option value="">Select…</option>{f.options?.map((o) => <option key={o}>{o}</option>)}</select>
      : <input className="input" type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'} value={value[f.id] ?? ''} onChange={(e) => set(f.id, e.target.value)} aria-label={f.label} />}
  </Field>)}</div>;
}

// ---------------- expense voucher ----------------
export function ExpenseForm() {
  const s = useERP(); const { run, defaults } = useApp(); const nav = useNavigate(); const [qs] = useSearchParams();
  const ag0 = qs.get('against') ? s.idx.get(qs.get('against')!) : undefined;
  const [c, setC] = useCompany(ag0?.c); const [d, setD] = useState(s.today);
  const [cat, setCat] = useState(qs.get('cat') ?? (ag0 ? (ag0.pt === 'Supplier' ? 'Purchase expense' : 'Sales expense') : 'General expense'));
  const [against, setAgainst] = useState(ag0?.no ?? ''); const [account, setAccount] = useState(cat === 'Purchase expense' ? '6500' : cat === 'Sales expense' ? '6400' : '6800');
  const [amount, setAmount] = useState<number | ''>(''); const [vat, setVat] = useState(COMPANIES[c].vatRate > 0);
  const [payFrom, setPayFrom] = useState(defaults.account && CASH.includes(defaults.account) ? defaults.account : '1120');
  const [payee, setPayee] = useState(''); const [cc, setCc] = useState(''); const [remarks, setRemarks] = useState('');
  const docOpts = useMemo<ComboOption[]>(() => {
    if (cat === 'General expense') return [];
    const types = cat === 'Sales expense' ? ['Sales Invoice', 'Sales Order', 'Delivery Note'] : ['Purchase Order', 'Purchase Invoice', 'Purchase Receipt'];
    return s.docs.filter((x) => x.c === c && types.includes(x.type) && !x.isReturn).slice(-400).reverse().map((x) => ({ value: x.no, label: x.no, sub: `${x.type} · ${pname(x.party)} · ${fmtDate(x.d)}` }));
  }, [s, s.version, c, cat]);
  const net = num(amount); const rate = vat ? COMPANIES[c].vatRate : 0; const tax = r2((net * rate) / 100);
  const save = () => { const r = run<Doc>('expense', { c, d, account, amount: net, vat: vat && rate > 0, payFrom, payee: payee || undefined, category: cat, against: cat !== 'General expense' && against ? against : undefined, cc: cc || undefined, remarks: remarks || undefined }, (x) => `${x.no} posted`); if (r) nav(`/doc/${r.no}`, { replace: true }); };
  return (
    <div>
      <PageHeader title="New expense voucher" crumbs={[['Finance & Accounting'], ['Expense Vouchers', '/list/expense-vouchers'], ['New']]} sub="Pays an expense from cash or bank. Sales and purchase expenses are linked to their document and its cost centre."
        actions={<><button className="btn" onClick={() => nav(-1)}>Cancel</button><button className="btn primary" onClick={save}><Save size={15} />Post</button></>} />
      <Card>
        <div className="grid g4">
          <Field label="Company"><CompanySelect value={c} disabled={!!ag0} onChange={(x) => { setC(x); setAgainst(''); setCc(''); setVat(COMPANIES[x].vatRate > 0); }} /></Field>
          <Field label="Posting date"><input type="date" className="input" value={d} max={s.today} onChange={(e) => setD(e.target.value)} /></Field>
          <Field label="Expense type"><select className="select" value={cat} onChange={(e) => { setCat(e.target.value); setAgainst(''); setAccount(e.target.value === 'Purchase expense' ? '6500' : e.target.value === 'Sales expense' ? '6400' : '6800'); }}><option>General expense</option><option>Sales expense</option><option>Purchase expense</option></select></Field>
          {cat !== 'General expense' && <Field label={cat === 'Sales expense' ? 'Sales document' : 'Purchase document'} hint="Optional. The expense shows on that document."><Combo value={against} onChange={setAgainst} options={docOpts} ariaLabel="Linked document" placeholder="Search document number…" /></Field>}
          <Field label="Expense account"><AccSelect value={account} onChange={setAccount} list={EXP_ACCOUNTS.map((a) => a.code)} label="Expense account" /></Field>
          <Field label={`Amount before VAT (${companyCur(c)})`}><input className="input num" type="number" min={0} step="0.01" value={amount} onChange={numIn(setAmount)} /></Field>
          <Field label="VAT"><label className="check" style={{ height: 34 }}><input type="checkbox" checked={vat && rate > 0} disabled={!COMPANIES[c].vatRate} onChange={(e) => setVat(e.target.checked)} />{COMPANIES[c].vatRate ? `Recoverable VAT ${COMPANIES[c].vatRate}% on a tax invoice` : 'No VAT in Qatar'}</label></Field>
          <Field label="Pay from" hint={`Balance ${fmtMoney(glBal(s, c, payFrom), companyCur(c))}`}><AccSelect value={payFrom} onChange={setPayFrom} list={CASH} label="Pay from" /></Field>
          <Field label="Payee"><input className="input" value={payee} onChange={(e) => setPayee(e.target.value)} placeholder="e.g. Dubai Expo Stands LLC" /></Field>
          <Field label="Cost centre" hint="Blank follows the linked document"><CcSelect c={c} value={cc} onChange={setCc} emptyLabel={against ? 'From linked document' : 'Head Office'} /></Field>
        </div>
        <div className="row end mt-16" style={{ gap: 28 }}>
          <div className="col" style={{ alignItems: 'flex-end' }}><span className="xs muted">Net</span><b className="num">{fmtMoney(net, companyCur(c))}</b></div>
          <div className="col" style={{ alignItems: 'flex-end' }}><span className="xs muted">VAT</span><b className="num">{fmtMoney(tax, companyCur(c))}</b></div>
          <div className="col" style={{ alignItems: 'flex-end' }}><span className="xs muted">Paid</span><b className="num" style={{ fontSize: 17 }}>{fmtMoney(net + tax, companyCur(c))}</b></div>
        </div>
      </Card>
      <Card className="mt-16"><Field label="Remarks"><textarea className="textarea" rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} /></Field></Card>
    </div>
  );
}

// ---------------- prepaid expense ----------------
export function PrepaidForm() {
  const s = useERP(); const { run } = useApp(); const nav = useNavigate();
  const [c, setC] = useCompany(); const [d, setD] = useState(s.today); const [title, setTitle] = useState(''); const [payee, setPayee] = useState('');
  const [amount, setAmount] = useState<number | ''>(''); const [vat, setVat] = useState(COMPANIES[c].vatRate > 0); const [months, setMonths] = useState<number | ''>(12);
  const [exp, setExp] = useState('6800'); const [payFrom, setPayFrom] = useState('1120'); const [cc, setCc] = useState('');
  const net = num(amount); const n = Math.round(num(months)); const each = n > 0 ? r2(net / n) : 0;
  const plan = n >= 1 && n <= 36 ? Array.from({ length: n }, (_, i) => ({ d: monthEnd(addMonths(d.slice(0, 7) + '-01', i)), amount: i === n - 1 ? r2(net - each * (n - 1)) : each })) : [];
  const save = () => { const r = run<Doc>('prepaid', { c, d, title, payee: payee || undefined, amount: net, vat: vat && COMPANIES[c].vatRate > 0, months: n, expAccount: exp, payFrom, cc: cc || undefined }, (x) => `${x.no} posted. Releases due to date were posted too.`); if (r) nav(`/doc/${r.no}`, { replace: true }); };
  return (
    <div>
      <PageHeader title="New prepaid expense" crumbs={[['Finance & Accounting'], ['Prepaid Expenses', '/list/prepaid-expenses'], ['New']]} sub="The payment goes to Prepaid Expenses (1500) and is released to the expense account at each month-end."
        actions={<><button className="btn" onClick={() => nav(-1)}>Cancel</button><button className="btn primary" onClick={save}><Save size={15} />Post</button></>} />
      <div className="grid g2">
        <Card>
          <div className="grid g2">
            <Field label="Company"><CompanySelect value={c} onChange={(x) => { setC(x); setCc(''); setVat(COMPANIES[x].vatRate > 0); }} /></Field>
            <Field label="Payment date (first month)" hint="Must be in an open period"><input type="date" className="input" value={d} max={s.today} onChange={(e) => setD(e.target.value)} /></Field>
            <Field label="Description"><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Warehouse insurance 2027" /></Field>
            <Field label="Payee"><input className="input" value={payee} onChange={(e) => setPayee(e.target.value)} /></Field>
            <Field label={`Amount before VAT (${companyCur(c)})`}><input className="input num" type="number" min={0} value={amount} onChange={numIn(setAmount)} /></Field>
            <Field label="Spread over (months)"><input className="input num" type="number" min={2} max={36} value={months} onChange={numIn(setMonths)} /></Field>
            <Field label="Release to expense account"><AccSelect value={exp} onChange={setExp} list={EXP_ACCOUNTS.filter((a) => a.code.startsWith('6')).map((a) => a.code)} label="Expense account" /></Field>
            <Field label="Pay from" hint={`Balance ${fmtMoney(glBal(s, c, payFrom), companyCur(c))}`}><AccSelect value={payFrom} onChange={setPayFrom} list={CASH} label="Pay from" /></Field>
            <Field label="Cost centre"><CcSelect c={c} value={cc} onChange={setCc} emptyLabel="Head Office" /></Field>
            <Field label="VAT"><label className="check" style={{ height: 34 }}><input type="checkbox" checked={vat && COMPANIES[c].vatRate > 0} disabled={!COMPANIES[c].vatRate} onChange={(e) => setVat(e.target.checked)} />{COMPANIES[c].vatRate ? `Recoverable VAT ${COMPANIES[c].vatRate}%` : 'No VAT in Qatar'}</label></Field>
          </div>
        </Card>
        <Card title="Release schedule" sub={plan.length ? `${plan.length} monthly releases of about ${fmtMoney(each, companyCur(c))}` : 'Enter 2 to 36 months'} flush>
          <div className="table-wrap" style={{ maxHeight: 420 }}><table className="t"><thead><tr><th>#</th><th>Month-end</th><th className="r">Release</th><th>Status</th></tr></thead>
            <tbody>{plan.map((x, i) => <tr key={i}><td>{i + 1}</td><td>{fmtDate(x.d)}</td><td className="r num">{fmtNum(x.amount)}</td><td>{x.d <= s.today ? <Badge t="success">Posts now</Badge> : <span className="small muted">Scheduled</span>}</td></tr>)}</tbody></table></div>
        </Card>
      </div>
    </div>
  );
}

// ---------------- cash / bank transfer ----------------
export function CashTransferForm() {
  const s = useERP(); const { run } = useApp(); const nav = useNavigate();
  const [c, setC] = useCompany(); const [d, setD] = useState(s.today); const [from, setFrom] = useState('1120'); const [to, setTo] = useState('1110');
  const [amount, setAmount] = useState<number | ''>(''); const [charges, setCharges] = useState<number | ''>(''); const [ref, setRef] = useState(''); const [remarks, setRemarks] = useState('');
  const save = () => { const r = run<Doc>('cashTransfer', { c, d, from, to, amount: num(amount), charges: num(charges), ref: ref || undefined, remarks: remarks || undefined }, (x) => `${x.no} posted`); if (r) nav(`/doc/${r.no}`, { replace: true }); };
  const cur = companyCur(c);
  return (
    <div>
      <PageHeader title="New cash / bank transfer" crumbs={[['Finance & Accounting'], ['Cash & Bank Transfers', '/list/cash-transfers'], ['New']]} sub="Moves money between cash and bank accounts. Bank charges post to 6700."
        actions={<><button className="btn" onClick={() => nav(-1)}>Cancel</button><button className="btn primary" onClick={save}><Save size={15} />Post</button></>} />
      <Card>
        <div className="grid g4">
          <Field label="Company"><CompanySelect value={c} onChange={setC} /></Field>
          <Field label="Posting date"><input type="date" className="input" value={d} max={s.today} onChange={(e) => setD(e.target.value)} /></Field>
          <Field label="From" hint={`Balance ${fmtMoney(glBal(s, c, from), cur)}`}><AccSelect value={from} onChange={setFrom} list={CASH} label="From account" /></Field>
          <Field label="To" hint={`Balance ${fmtMoney(glBal(s, c, to), cur)}`}><AccSelect value={to} onChange={setTo} list={CASH} label="To account" /></Field>
          <Field label={`Amount (${cur})`}><input className="input num" type="number" min={0} value={amount} onChange={numIn(setAmount)} /></Field>
          <Field label={`Bank charges (${cur})`}><input className="input num" type="number" min={0} value={charges} onChange={numIn(setCharges)} /></Field>
          <Field label="Reference"><input className="input" value={ref} onChange={(e) => setRef(e.target.value)} placeholder="Cheque or transfer number" /></Field>
          <Field label="Remarks"><input className="input" value={remarks} onChange={(e) => setRemarks(e.target.value)} /></Field>
        </div>
        {from === to && <div className="callout warning mt-16"><Info size={16} />Choose two different accounts.</div>}
      </Card>
    </div>
  );
}

// ---------------- service completion note ----------------
export function ServiceNoteForm() {
  const s = useERP(); const { run, toast, custOk, whOk } = useApp(); const nav = useNavigate(); const [qs] = useSearchParams();
  const [c, setC] = useCompany(); const [party, setParty] = useState(qs.get('customer') ?? ''); const [d, setD] = useState(s.today);
  const [tech, setTech] = useState(''); const [equip, setEquip] = useState(''); const [work, setWork] = useState(''); const [cc, setCc] = useState('');
  const [wh, setWh] = useState(WAREHOUSES[c].find((w) => w.main)!.name);
  const [lines, setLines] = useState<LineIn[]>([{ item: 'SV-PMV', uom: 'Visit', qty: 1, rate: r2(350 / FX_TO_AED[companyCur(c)]) }]);
  const eq = useMemo(() => (party ? M.customerEquipment(s, party) : []), [s, s.version, party]);
  const rateFor = (it: any, uom: string) => (it.service ? r2((it.price * (it.uoms[uom] ?? 1)) / FX_TO_AED[companyCur(c)]) : custRate(it, c, party, uom));
  const save = () => {
    if (!party) return toast('Select a customer', 'error');
    const r = run<Doc>('serviceNote', { c, d, customer: party, technician: tech, equipment: equip || undefined, work, wh, cc: cc || undefined, lines: lines.filter((l) => l.item).map((l) => ({ item: l.item, uom: l.uom, qty: l.qty, rate: l.rate })) }, (x) => `${x.no} saved. Bill it from the note.`);
    if (r) nav(`/doc/${r.no}`, { replace: true });
  };
  const cur = companyCur(c); const net = r2(lines.reduce((a, l) => a + (l.qty || 0) * (l.rate || 0), 0));
  return (
    <div>
      <PageHeader title="New service completion note" crumbs={[['Service'], ['Service Completion Notes', '/list/service-notes'], ['New']]} sub="Records the visit: labour, call-out and parts used. Parts leave stock now; the note is then billed with a sales invoice."
        actions={<><button className="btn" onClick={() => nav(-1)}>Cancel</button><button className="btn primary" onClick={save}><Save size={15} />Save note</button></>} />
      <Card>
        <div className="grid g4">
          <Field label="Company"><CompanySelect value={c} onChange={(x) => { setC(x); setParty(''); setEquip(''); setWh(WAREHOUSES[x].find((w) => w.main)!.name); setCc(''); }} /></Field>
          <Field label="Customer"><Combo value={party} onChange={(v) => { setParty(v); setEquip(''); }} options={CUSTOMERS.filter((x) => x.company === c && !x.internal && custOk(x.id)).map(customerOpt)} ariaLabel="Customer" placeholder="Search customer…" /></Field>
          <Field label="Visit date"><input type="date" className="input" value={d} max={s.today} onChange={(e) => setD(e.target.value)} /></Field>
          <Field label="Technician"><input className="input" value={tech} onChange={(e) => setTech(e.target.value)} placeholder="e.g. Ajith Kumar" /></Field>
          <Field label="Equipment serviced" hint={party ? `${eq.length} serial numbers delivered to this customer` : 'Select a customer first'}><Combo value={equip} onChange={setEquip} disabled={!party} ariaLabel="Equipment" placeholder="Search serial number…" options={eq.map((x) => ({ value: x.serial, label: x.serial, sub: `${ITEM[x.item]?.name} · delivered ${fmtDate(x.d)} · ${x.doc}` }))} /></Field>
          <Field label="Parts from warehouse"><Combo value={wh} onChange={setWh} options={whOptions(WAREHOUSES[c].map((w) => w.name).filter((w) => whOk(w) || w === wh))} ariaLabel="Warehouse" placeholder="Search warehouse…" /></Field>
          <Field label="Cost centre"><CcSelect c={c} value={cc} onChange={setCc} emptyLabel="From warehouse" /></Field>
        </div>
        <div className="mt-16"><Field label="Work done"><textarea className="textarea" rows={2} value={work} onChange={(e) => setWork(e.target.value)} placeholder="Fault found, work carried out, recommendations" /></Field></div>
      </Card>
      <Card title="Labour, visits and parts" className="mt-16" flush>
        <LineEditor s={s} c={c} lines={lines} setLines={setLines} wh={wh} party={party} cur={cur} rateFor={rateFor} showStock services />
        <div className="row end" style={{ padding: '14px 18px', borderTop: '1px solid var(--border)' }}><div className="col" style={{ alignItems: 'flex-end' }}><span className="xs muted">To bill before VAT</span><b className="num" style={{ fontSize: 17 }}>{fmtMoney(net, cur)}</b></div></div>
      </Card>
    </div>
  );
}

// ---------------- stock tools: revaluation, conversion, consumable issue ----------------
function ItemQtyRows({ s, c, wh, rows, setRows, label }: { s: State; c: CompanyId; wh: string; rows: { item: string; qty: number | '' }[]; setRows: (r: { item: string; qty: number | '' }[]) => void; label: string }) {
  const upd = (i: number, p: any) => setRows(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));
  return (
    <div className="table-wrap"><table className="t"><thead><tr><th style={{ minWidth: 260 }}>{label}</th><th className="r">Qty</th><th className="r">In stock</th><th /></tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i}><td><Combo small value={r.item} onChange={(v) => upd(i, { item: v })} options={itemOptions()} ariaLabel={label} placeholder="Search item…" /></td>
        <td className="r"><input className="input sm num" style={{ width: 90, textAlign: 'right' }} type="number" min={0} value={r.qty} onChange={(e) => upd(i, { qty: e.target.value === '' ? '' : Number(e.target.value) })} aria-label="Quantity" /></td>
        <td className="r num small">{r.item ? `${fmtNum(stockQty(s, c, wh, r.item), 0)} ${ITEM[r.item]?.uom}` : ''}</td>
        <td><button className="btn ghost sm icon" disabled={rows.length === 1} onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label="Remove line"><Trash2 size={14} /></button></td></tr>)}</tbody></table>
      <div style={{ padding: '10px 14px' }}><button className="btn sm" onClick={() => setRows([...rows, { item: '', qty: 1 }])}><Plus size={14} />Add line</button></div></div>
  );
}
export function StockToolForm({ kind }: { kind: 'revaluation' | 'conversion' | 'consumable-issue' }) {
  const s = useERP(); const { run, whOk } = useApp(); const nav = useNavigate();
  const [c, setC] = useCompany(); const [d, setD] = useState(s.today); const whs = WAREHOUSES[c].map((w) => w.name).filter(whOk);
  const [wh, setWh] = useState(whs[0] ?? WAREHOUSES[c][0].name); const [remarks, setRemarks] = useState('');
  const [item, setItem] = useState(''); const [rate, setRate] = useState<number | ''>('');
  const [ins, setIns] = useState<{ item: string; qty: number | '' }[]>([{ item: '', qty: 1 }]); const [outs, setOuts] = useState<{ item: string; qty: number | '' }[]>([{ item: '', qty: 1 }]);
  const [account, setAccount] = useState('6800'); const [cc, setCc] = useState('');
  const b = item ? bin(s, c, wh, item) : undefined; const cur = companyCur(c);
  const title = kind === 'revaluation' ? 'Stock revaluation' : kind === 'conversion' ? 'Stock conversion' : 'Consumable issue';
  const sub = kind === 'revaluation' ? 'Sets a new valuation rate for stock on hand. The value change posts to stock adjustment (5200).' : kind === 'conversion' ? 'Consumes some items to produce others (repack, kits, bundles). Produced stock carries the full cost consumed.' : 'Issues stock for use inside the business. The cost goes to an expense account and cost centre.';
  const save = () => {
    const rows = (r: typeof ins) => r.filter((x) => x.item && num(x.qty) > 0).map((x) => ({ item: x.item, qty: num(x.qty) }));
    const r = kind === 'revaluation' ? run<Doc>('revaluation', { c, d, wh, item, rate: num(rate), remarks: remarks || undefined }, (x) => `${x.no} posted`)
      : kind === 'conversion' ? run<Doc>('conversion', { c, d, wh, inputs: rows(ins), outputs: rows(outs), remarks: remarks || undefined }, (x) => `${x.no} posted`)
        : run<Doc>('consumableIssue', { c, d, wh, lines: rows(ins), account, cc: cc || undefined, remarks: remarks || undefined }, (x) => `${x.no} posted`);
    if (r) nav(`/doc/${r.no}`, { replace: true });
  };
  return (
    <div>
      <PageHeader title={title} crumbs={[['Inventory'], ['Stock Entries', '/list/stock-entries'], [title]]} sub={sub}
        actions={<><button className="btn" onClick={() => nav(-1)}>Cancel</button><button className="btn primary" onClick={save}><Save size={15} />Post</button></>} />
      <Card>
        <div className="grid g4">
          <Field label="Company"><CompanySelect value={c} onChange={(x) => { setC(x); setWh(WAREHOUSES[x].map((w) => w.name).filter(whOk)[0] ?? WAREHOUSES[x][0].name); setItem(''); setCc(''); }} /></Field>
          <Field label="Warehouse"><Combo value={wh} onChange={setWh} options={whOptions(whs)} ariaLabel="Warehouse" placeholder="Search warehouse…" /></Field>
          <Field label="Posting date"><input type="date" className="input" value={d} max={s.today} onChange={(e) => setD(e.target.value)} /></Field>
          {kind === 'consumable-issue' && <Field label="Charge to expense"><AccSelect value={account} onChange={setAccount} list={EXP_ACCOUNTS.filter((a) => a.code.startsWith('6')).map((a) => a.code)} label="Expense account" /></Field>}
          {kind === 'consumable-issue' && <Field label="Cost centre"><CcSelect c={c} value={cc} onChange={setCc} emptyLabel="From warehouse" /></Field>}
          {kind === 'revaluation' && <Field label="Item"><Combo value={item} onChange={setItem} ariaLabel="Item" placeholder="Search item in stock…" options={itemOptions().filter((o) => stockQty(s, c, wh, o.value) > 0)} /></Field>}
          {kind === 'revaluation' && <Field label={`New valuation rate (${cur})`} hint={b && b.qty > 0 ? `Current ${fmtNum(valRate(b))} on ${b.qty} ${ITEM[item]?.uom}` : undefined}><input className="input num" type="number" min={0} step="0.01" value={rate} onChange={numIn(setRate)} /></Field>}
          <Field label="Remarks"><input className="input" value={remarks} onChange={(e) => setRemarks(e.target.value)} /></Field>
        </div>
        {kind === 'revaluation' && b && b.qty > 0 && num(rate) > 0 && <div className="callout neutral mt-16"><Info size={16} />Stock value changes from {fmtMoney(b.val, cur)} to {fmtMoney(b.qty * num(rate), cur)}: {fmtMoney(b.qty * num(rate) - b.val, cur)} to stock adjustment.</div>}
      </Card>
      {kind !== 'revaluation' && <Card title={kind === 'conversion' ? 'Consumed' : 'Items issued'} className="mt-16" flush><ItemQtyRows s={s} c={c} wh={wh} rows={ins} setRows={setIns} label="Item" /></Card>}
      {kind === 'conversion' && <Card title="Produced" sub="Cost is shared by standard cost when there is more than one output" className="mt-16" flush><ItemQtyRows s={s} c={c} wh={wh} rows={outs} setRows={setOuts} label="Item" /></Card>}
    </div>
  );
}

// ---------------- sales targets ----------------
export function SalesTargets() {
  const s = useERP(); const { prefs, scope, allowed, can, run, filter } = useApp(); const P = useRP(); const year = prefs.fy;
  const rows = M.targetProgress(s, year).filter((r) => allowed.includes(r.c) && (scope === 'ALL' || r.c === scope) && (!filter?.sp || r.sp === filter.sp));
  const [sel, setSel] = useState(rows[0]?.sp ?? ''); const [edit, setEdit] = useState<typeof rows[number] | null>(null);
  const r = rows.find((x) => x.sp === sel) ?? rows[0];
  const to = `${year}-12-31` < s.today ? `${year}-12-31` : s.today; const elapsed = Math.min(100, ((Number(to.slice(5, 7)) - 1 + Number(to.slice(8, 10)) / 31) / 12) * 100);
  const cols: Col<typeof rows[number]>[] = [
    { key: 'name', label: 'Salesperson', render: (x) => <b>{x.name}</b>, value: (x) => x.name },
    { key: 'c', label: 'Co.', render: (x) => <CoTag c={x.c} />, value: (x) => x.c },
    { key: 'ts', label: 'Sales target', align: 'r', render: (x) => <>{fmtMoney(x.target.sales, x.cur, 0)}{!x.target.set && <div className="xs muted">Default: last year + 15%</div>}</>, value: (x) => x.target.sales },
    { key: 's', label: 'Invoiced (net)', align: 'r', render: (x) => fmtMoney(x.sales, x.cur, 0), value: (x) => x.sales },
    { key: 'sp', label: 'Achieved', width: 170, render: (x) => <div><div className="row between small"><b>{fmtPct(x.salesPct, 0)}</b><Badge t={x.salesPct >= elapsed ? 'success' : x.salesPct >= elapsed * 0.9 ? 'warning' : 'danger'}>{x.salesPct >= elapsed ? 'On track' : 'Behind'}</Badge></div><Progress pct={x.salesPct} tone={x.salesPct >= elapsed ? 'ok' : 'warn'} /></div>, value: (x) => x.salesPct },
    { key: 'tc', label: 'Collection target', align: 'r', render: (x) => fmtMoney(x.target.collection, x.cur, 0), value: (x) => x.target.collection },
    { key: 'cl', label: 'Collected', align: 'r', render: (x) => fmtMoney(x.coll, x.cur, 0), value: (x) => x.coll },
    { key: 'cp', label: 'Achieved', width: 130, render: (x) => <div><b className="small">{fmtPct(x.collPct, 0)}</b><Progress pct={x.collPct} tone={x.collPct >= elapsed ? 'ok' : 'warn'} /></div>, value: (x) => x.collPct },
    ...(can('sales', 'write') ? [{ key: 'e', label: '', csv: false as const, render: (x: typeof rows[number]) => <button className="btn sm" onClick={(e) => { e.stopPropagation(); setEdit(x); }}><Pencil size={13} />Set</button> }] : []),
  ];
  const months = r?.months.map((m) => ({ ...m, cum: 0, ctarget: m.ctarget })) ?? [];
  return (
    <div>
      <PageHeader title="Sales & Collection Targets" crumbs={[['Sales & CRM'], ['Targets']]} sub={`Financial year ${year}. ${fmtPct(elapsed, 0)} of the year has passed; a salesperson is on track when their achievement is at least that.`} />
      <Card flush><DataTable rows={rows} cols={cols} onRow={(x) => setSel(x.sp)} exportName={`targets-${year}`} placeholder="Search salesperson…" searchKeys={(x) => x.name} /></Card>
      {r && <div className="rc-grid even mt-16">
        <Card title={`${r.name}: sales by month`} sub={`${r.cur}, net of VAT · bars actual, line monthly target · click a row above to switch`}>
          <ComboChart data={months} x="month" cur={r.cur} fmtX={fmtMonth} series={[{ key: 'sales', name: 'Invoiced', color: P.s[0] }, { key: 'target', name: 'Monthly target', type: 'line', color: P.s[2] }]} />
          <div className="legend mt-16"><span><i style={{ background: P.s[0] }} />Invoiced</span><span><i style={{ background: P.s[2] }} />Monthly target</span></div>
        </Card>
        <Card title={`${r.name}: collections by month`} sub={`${r.cur} received from their customers`}>
          <ComboChart data={months} x="month" cur={r.cur} fmtX={fmtMonth} series={[{ key: 'collection', name: 'Collected', color: P.s[1] }, { key: 'ctarget', name: 'Monthly target', type: 'line', color: P.s[2] }]} />
          <div className="legend mt-16"><span><i style={{ background: P.s[1] }} />Collected</span><span><i style={{ background: P.s[2] }} />Monthly target</span></div>
        </Card>
      </div>}
      {edit && <TargetModal r={edit} year={year} onClose={() => setEdit(null)} onSave={(sales, collection) => { if (run('target', { sp: edit.sp, year, sales, collection }, `Targets saved for ${edit.name}`)) setEdit(null); }} />}
    </div>
  );
}
function TargetModal({ r, year, onClose, onSave }: { r: { name: string; cur: string; target: { sales: number; collection: number } }; year: string; onClose: () => void; onSave: (a: number, b: number) => void }) {
  const [a, setA] = useState<number | ''>(r.target.sales); const [b, setB] = useState<number | ''>(r.target.collection);
  return <Modal title={`Targets ${year}: ${r.name}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={() => onSave(num(a), num(b))}>Save</button></>}>
    <div className="grid g2"><Field label={`Annual sales target (${r.cur}, net)`}><input className="input num" type="number" min={0} value={a} onChange={numIn(setA)} /></Field><Field label={`Annual collection target (${r.cur})`}><input className="input num" type="number" min={0} value={b} onChange={numIn(setB)} /></Field></div>
  </Modal>;
}

// ---------------- rebates ----------------
export function Rebates() {
  const s = useERP(); const { allowed, scope, can, run, confirm, custOk } = useApp(); const nav = useNavigate();
  const schemes = s.rebateSchemes.filter((x) => allowed.includes(x.c) && (scope === 'ALL' || x.c === scope));
  const [sel, setSel] = useState(schemes[0]?.id ?? ''); const [edit, setEdit] = useState<Partial<RebateScheme> | null>(null);
  const sch = schemes.find((x) => x.id === sel) ?? schemes[0]; const rows = sch ? M.rebateStatus(s, sch).filter((r) => custOk(r.customer)) : []; const cur = sch ? companyCur(sch.c) : '';
  const w = can('sales', 'write');
  const credit = async (r: M.RebateRow) => {
    const vat = saleVat(sch!.c, r.customer); const gross = r2(r.due * (1 + vat / 100));
    if (await confirm({ title: `Credit ${fmtMoney(r.due, cur)} to ${r.name}?`, body: `Posts a rebate credit note of ${fmtMoney(gross, cur)} including ${vat}% VAT. Revenue (4250) and output VAT go down, and the credit settles the customer's oldest open invoices.` })) {
      const d = run<Doc>('postRebate', { scheme: sch!.id, customer: r.customer, d: s.today }, (x) => `${x.no} posted`); if (d) nav(`/doc/${d.no}`);
    }
  };
  const cols: Col<M.RebateRow>[] = [
    { key: 'name', label: 'Customer', render: (r) => <Link to={`/sales/customers/${r.customer}`} onClick={(e) => e.stopPropagation()}>{r.name}</Link>, value: (r) => r.name },
    { key: 'sales', label: 'Qualifying sales', align: 'r', render: (r) => fmtMoney(r.sales, cur, 0), value: (r) => r.sales },
    { key: 'p', label: 'Towards threshold', width: 180, render: (r) => <div><div className="row between small"><span>{fmtPct(r.progress, 0)}</span>{r.qualifies ? <Badge t="success">Qualifies</Badge> : <span className="xs muted">{fmtMoney(sch!.threshold - r.sales, cur, 0)} to go</span>}</div><Progress pct={r.progress} tone={r.qualifies ? 'ok' : ''} /></div>, value: (r) => r.progress },
    { key: 'earned', label: 'Earned', align: 'r', render: (r) => fmtMoney(r.earned, cur), value: (r) => r.earned },
    { key: 'credited', label: 'Credited', align: 'r', render: (r) => fmtMoney(r.credited, cur), value: (r) => r.credited },
    { key: 'due', label: 'Due', align: 'r', render: (r) => <b>{fmtMoney(r.due, cur)}</b>, value: (r) => r.due },
    ...(w ? [{ key: 'a', label: '', csv: false as const, render: (r: M.RebateRow) => r.due > 0 ? <button className="btn sm primary" onClick={(e) => { e.stopPropagation(); credit(r); }}>Credit rebate</button> : null }] : []),
  ];
  return (
    <div>
      <PageHeader title="Customer Rebates" crumbs={[['Sales & CRM'], ['Rebates']]} sub="Volume rebates earned when a customer's net sales in the period reach the threshold. Credited with a rebate credit note."
        actions={w && <button className="btn primary" onClick={() => setEdit({ c: scope === 'ALL' ? allowed[0] : scope, pct: 2, threshold: 250000, from: `${s.today.slice(0, 4)}-01-01`, to: `${s.today.slice(0, 4)}-12-31`, active: true, group: 'Gym Chain' })}><Plus size={15} />New scheme</button>} />
      {!schemes.length ? <Card><Empty title="No rebate schemes" body="Create a scheme to start tracking rebates." /></Card> : <>
        <div className="grid g3 mb-16">{schemes.map((x) => { const rs = M.rebateStatus(s, x).filter((r) => custOk(r.customer)); return (
          <div key={x.id} className={`card click ${x.id === sch?.id ? 'selected' : ''}`} style={{ padding: 14, outline: x.id === sch?.id ? '2px solid var(--primary)' : undefined }} onClick={() => setSel(x.id)}>
            <div className="row between"><b>{x.name}</b><CoTag c={x.c} /></div>
            <div className="small muted">{x.customer ? pname(x.customer) : x.group ? `All ${x.group} customers` : 'All customers'} · {x.pct}% above {fmtMoney(x.threshold, companyCur(x.c), 0)} · {fmtDate(x.from)} – {fmtDate(x.to)}</div>
            <div className="row between mt-16 small"><span>{rs.filter((r) => r.qualifies).length} of {rs.length} qualify</span><span>Due <b className="num">{fmtMoney(rs.reduce((a, r) => a + r.due, 0), companyCur(x.c), 0)}</b></span>{w && <button className="btn ghost sm" onClick={(e) => { e.stopPropagation(); setEdit(x); }}><Pencil size={13} />Edit</button>}</div>
          </div>); })}</div>
        {sch && <Card title={sch.name} sub={`${rows.length} customers with sales in the period`} flush><DataTable rows={rows} cols={cols} exportName={`rebates-${sch.id}`} placeholder="Search customer…" searchKeys={(r) => r.name} /></Card>}
      </>}
      {edit && <SchemeModal v={edit} onClose={() => setEdit(null)} onSave={(v) => { if (run('rebateScheme', v, 'Rebate scheme saved')) setEdit(null); }} />}
    </div>
  );
}
function SchemeModal({ v, onClose, onSave }: { v: Partial<RebateScheme>; onClose: () => void; onSave: (v: RebateScheme) => void }) {
  const { allowed } = useApp(); const [x, setX] = useState<any>({ ...v }); const set = (p: any) => setX({ ...x, ...p });
  return <Modal title={v.id ? `Edit ${v.name}` : 'New rebate scheme'} size="mid" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={() => onSave({ ...x, pct: Number(x.pct), threshold: Number(x.threshold) })}>Save</button></>}>
    <div className="grid g2">
      <Field label="Scheme name"><input className="input" value={x.name ?? ''} onChange={(e) => set({ name: e.target.value })} /></Field>
      <Field label="Company"><select className="select" value={x.c} disabled={!!v.id} onChange={(e) => set({ c: e.target.value, customer: '' })}>{allowed.map((c) => <option key={c} value={c}>{COMPANIES[c].name}</option>)}</select></Field>
      <Field label="Customer group"><select className="select" value={x.group ?? ''} onChange={(e) => set({ group: e.target.value, customer: '' })}><option value="">All groups</option>{CUSTOMER_GROUPS.map((g) => <option key={g}>{g}</option>)}</select></Field>
      <Field label="Or one customer"><Combo value={x.customer ?? ''} onChange={(c) => set({ customer: c })} options={CUSTOMERS.filter((y) => y.company === x.c && !y.internal).map(customerOpt)} ariaLabel="Customer" placeholder="All customers in the group" /></Field>
      <Field label={`Threshold: net sales in period (${companyCur(x.c)})`}><input className="input num" type="number" min={0} value={x.threshold} onChange={(e) => set({ threshold: e.target.value })} /></Field>
      <Field label="Rebate % of all qualifying sales"><input className="input num" type="number" min={0} max={20} step="0.1" value={x.pct} onChange={(e) => set({ pct: e.target.value })} /></Field>
      <Field label="From"><input className="input" type="date" value={x.from} onChange={(e) => set({ from: e.target.value })} /></Field>
      <Field label="To"><input className="input" type="date" value={x.to} onChange={(e) => set({ to: e.target.value })} /></Field>
    </div>
  </Modal>;
}

// ---------------- pricing rules ----------------
export function PricingRules({ side }: { side: 'Selling' | 'Buying' }) {
  const s = useERP(); const { can, run, allowed } = useApp(); const [edit, setEdit] = useState<Partial<PricingRule> | null>(null);
  const [view, setView] = useState<'Selling' | 'Buying'>(side);
  const w = (r: { side: string }) => can(r.side === 'Selling' ? 'sales' : 'purchase', 'write');
  const rows = s.pricingRules.filter((r) => r.side === view && (!r.c || allowed.includes(r.c)));
  const cols: Col<PricingRule>[] = [
    { key: 'name', label: 'Rule', render: (r) => <b>{r.name}</b>, value: (r) => r.name },
    { key: 'on', label: 'Applies to', render: (r) => r.applyOn === 'All' ? 'All items' : `${r.applyOn}: ${r.applyOn === 'Item' ? `${r.value} · ${ITEM[r.value!]?.name}` : r.value}`, value: (r) => `${r.applyOn} ${r.value ?? ''}` },
    { key: 'who', label: view === 'Selling' ? 'Customers' : 'Suppliers', render: (r) => r.party ? pname(r.party) : r.group ? `${r.group} customers` : 'All', value: (r) => r.party ?? r.group ?? '' },
    { key: 'c', label: 'Co.', render: (r) => r.c ? <CoTag c={r.c} /> : <span className="small muted">All</span>, value: (r) => r.c ?? '' },
    { key: 'min', label: 'Min qty', align: 'r', value: (r) => r.minQty },
    { key: 'pct', label: 'Discount', align: 'r', render: (r) => <b>{r.pct}%</b>, value: (r) => r.pct },
    { key: 'v', label: 'Valid', render: (r) => `${fmtDate(r.from)} – ${fmtDate(r.to)}`, value: (r) => r.to },
    { key: 'st', label: 'Status', render: (r) => <Badge t={r.active && r.to >= s.today ? 'success' : ''}>{!r.active ? 'Inactive' : r.to < s.today ? 'Expired' : r.from > s.today ? 'Scheduled' : 'Active'}</Badge>, value: (r) => (r.active ? 1 : 0) },
    { key: 'e', label: '', csv: false, render: (r) => w(r) ? <div className="row" style={{ gap: 6 }}><button className="btn sm" onClick={(e) => { e.stopPropagation(); setEdit(r); }}><Pencil size={13} />Edit</button><button className="btn sm" onClick={(e) => { e.stopPropagation(); run('pricingRule', { ...r, active: !r.active }, `${r.name} ${r.active ? 'switched off' : 'switched on'}`); }}>{r.active ? 'Switch off' : 'Switch on'}</button></div> : null },
  ];
  return (
    <div>
      <PageHeader title="Pricing Rules" crumbs={[[side === 'Selling' ? 'Sales & CRM' : 'Purchase'], ['Pricing Rules']]} sub="Discounts applied automatically on new documents when the item, party, quantity and date match. The highest matching discount wins; a rate typed by hand is never overridden."
        actions={w({ side: view }) && <button className="btn primary" onClick={() => setEdit({ side: view, applyOn: 'Category', value: 'Cardio', minQty: 1, pct: 5, from: s.today, to: `${s.today.slice(0, 4)}-12-31`, active: true })}><Plus size={15} />New rule</button>} />
      <div className="seg mb-16">{(['Selling', 'Buying'] as const).filter((x) => can(x === 'Selling' ? 'sales' : 'purchase')).map((x) => <button key={x} className={view === x ? 'on' : ''} onClick={() => setView(x)}>{x} ({s.pricingRules.filter((r) => r.side === x).length})</button>)}</div>
      <Card flush><DataTable rows={rows} cols={cols} exportName={`pricing-rules-${view}`} placeholder="Search rule…" searchKeys={(r) => `${r.name} ${r.value ?? ''}`} /></Card>
      {edit && <RuleModal v={edit} onClose={() => setEdit(null)} onSave={(v) => { if (run('pricingRule', v, 'Pricing rule saved')) setEdit(null); }} />}
    </div>
  );
}
function RuleModal({ v, onClose, onSave }: { v: Partial<PricingRule>; onClose: () => void; onSave: (v: PricingRule) => void }) {
  const { allowed } = useApp(); const [x, setX] = useState<any>({ ...v }); const set = (p: any) => setX({ ...x, ...p });
  const values = x.applyOn === 'Category' ? CATEGORIES : x.applyOn === 'Brand' ? BRANDS : [];
  return <Modal title={v.id ? `Edit ${v.name}` : `New ${String(x.side).toLowerCase()} rule`} size="mid" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={() => onSave({ ...x, pct: Number(x.pct), minQty: Number(x.minQty), c: x.c || undefined, group: x.group || undefined, party: x.party || undefined, value: x.applyOn === 'All' ? undefined : x.value })}>Save</button></>}>
    <div className="grid g2">
      <Field label="Rule name"><input className="input" value={x.name ?? ''} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Nutrition: 10+ units, 5% off" /></Field>
      <Field label="Company"><select className="select" value={x.c ?? ''} onChange={(e) => set({ c: e.target.value })}><option value="">All companies</option>{allowed.map((c) => <option key={c} value={c}>{COMPANIES[c].name}</option>)}</select></Field>
      <Field label="Apply on"><select className="select" value={x.applyOn} onChange={(e) => set({ applyOn: e.target.value, value: e.target.value === 'Category' ? 'Cardio' : e.target.value === 'Brand' ? BRANDS[0] : '' })}><option>Item</option><option>Category</option><option>Brand</option><option>All</option></select></Field>
      {x.applyOn === 'Item' ? <Field label="Item"><Combo value={x.value ?? ''} onChange={(it) => set({ value: it })} options={itemOptions(x.side === 'Selling')} ariaLabel="Item" placeholder="Search item…" /></Field>
        : x.applyOn !== 'All' ? <Field label={x.applyOn}><select className="select" value={x.value} onChange={(e) => set({ value: e.target.value })}>{values.map((y) => <option key={y}>{y}</option>)}</select></Field> : <div />}
      {x.side === 'Selling' ? <Field label="Customer group"><select className="select" value={x.group ?? ''} onChange={(e) => set({ group: e.target.value })}><option value="">All customers</option>{CUSTOMER_GROUPS.map((g) => <option key={g}>{g}</option>)}</select></Field>
        : <Field label="Supplier"><Combo value={x.party ?? ''} onChange={(p) => set({ party: p })} options={Object.values(SUPPLIER).filter((y) => !y.internal).map((y) => ({ value: y.id, label: y.name, sub: y.country }))} ariaLabel="Supplier" placeholder="All suppliers" /></Field>}
      <Field label="Minimum quantity (stock units)"><input className="input num" type="number" min={1} value={x.minQty} onChange={(e) => set({ minQty: e.target.value })} /></Field>
      <Field label="Discount %"><input className="input num" type="number" min={0} max={50} step="0.5" value={x.pct} onChange={(e) => set({ pct: e.target.value })} /></Field>
      <div />
      <Field label="Valid from"><input className="input" type="date" value={x.from} onChange={(e) => set({ from: e.target.value })} /></Field>
      <Field label="Valid to"><input className="input" type="date" value={x.to} onChange={(e) => set({ to: e.target.value })} /></Field>
    </div>
  </Modal>;
}

// ---------------- supplier price history ----------------
export function PriceHistory() {
  const s = useERP(); const { allowed, scope } = useApp(); const P = useRP(); const nav = useNavigate();
  const cos = scope === 'ALL' ? allowed : [scope];
  const lines = useMemo(() => {
    const out: { no: string; d: string; type: string; c: CompanyId; party: string; item: string; qty: number; cur: string; rate: number; aed: number }[] = [];
    for (const d of s.docs) if ((d.type === 'Purchase Order' || d.type === 'Purchase Invoice') && cos.includes(d.c) && d.status !== 'Cancelled') for (const l of d.lines ?? []) out.push({ no: d.no, d: d.d, type: d.type, c: d.c, party: d.party!, item: l.item, qty: l.qty * l.cf, cur: d.cur, rate: l.rate / l.cf, aed: r2(((l.rate / l.cf) * d.ex) * FX_TO_AED[companyCur(d.c)]) });
    return out;
  }, [s, s.version, cos.join()]);
  const counts = useMemo(() => { const m: Record<string, number> = {}; for (const l of lines) m[l.item] = (m[l.item] ?? 0) + 1; return m; }, [lines]);
  const [item, setItem] = useState(() => Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] ?? '');
  const [kind, setKind] = useState<'Purchase Order' | 'Purchase Invoice'>('Purchase Invoice');
  const rows = lines.filter((l) => l.item === item && l.type === kind).sort((a, b) => b.d.localeCompare(a.d));
  const sups = [...new Set(rows.map((r) => r.party))].sort((a, b) => pname(a).localeCompare(pname(b))).slice(0, 6);
  const months = [...new Set(rows.map((r) => r.d.slice(0, 7)))].sort();
  const chart = months.map((m) => Object.fromEntries([['month', m], ...sups.map((sp) => { const xs = rows.filter((r) => r.party === sp && r.d.startsWith(m)); const q = xs.reduce((a, r) => a + r.qty, 0); return [sp, q ? r2(xs.reduce((a, r) => a + r.aed * r.qty, 0) / q) : null]; })]));
  const stats = sups.map((sp, i) => { const xs = rows.filter((r) => r.party === sp); const q = xs.reduce((a, r) => a + r.qty, 0); const first = xs[xs.length - 1], lastR = xs[0];
    return { sp, color: P.s[i], n: xs.length, qty: q, last: lastR.aed, lastCur: `${lastR.cur} ${fmtNum(lastR.rate)}`, lastD: lastR.d, min: Math.min(...xs.map((r) => r.aed)), max: Math.max(...xs.map((r) => r.aed)), avg: q ? xs.reduce((a, r) => a + r.aed * r.qty, 0) / q : 0, change: first.aed ? ((lastR.aed - first.aed) / first.aed) * 100 : 0 }; });
  const cols: Col<typeof rows[number]>[] = [
    { key: 'd', label: 'Date', render: (r) => fmtDate(r.d), value: (r) => r.d },
    { key: 'no', label: 'Document', render: (r) => <span className="mono link">{r.no}</span>, value: (r) => r.no },
    { key: 'c', label: 'Co.', render: (r) => <CoTag c={r.c} />, value: (r) => r.c },
    { key: 'p', label: 'Supplier', render: (r) => pname(r.party), value: (r) => pname(r.party) },
    { key: 'q', label: 'Qty', align: 'r', value: (r) => r.qty },
    { key: 'r', label: 'Unit price', align: 'r', render: (r) => `${r.cur} ${fmtNum(r.rate)}`, value: (r) => r.rate },
    { key: 'a', label: 'In AED', align: 'r', render: (r) => fmtNum(r.aed), value: (r) => r.aed },
  ];
  return (
    <div>
      <PageHeader title="Supplier Price History" crumbs={[['Purchase'], ['Supplier Price History']]} sub="Every price paid for an item, by supplier and over time. Prices are converted to AED at each document's rate so suppliers in different currencies compare fairly." />
      <Card className="mb-16"><div className="grid g3">
        <Field label="Item"><Combo value={item} onChange={setItem} ariaLabel="Item" placeholder="Search item…" options={itemOptions().filter((o) => counts[o.value]).map((o) => ({ ...o, sub: `${o.sub} · ${counts[o.value]} purchase lines` }))} /></Field>
        <Field label="Prices from"><select className="select" value={kind} onChange={(e) => setKind(e.target.value as any)}><option>Purchase Invoice</option><option>Purchase Order</option></select></Field>
        <Field label="Standard cost"><div className="num" style={{ height: 34, display: 'flex', alignItems: 'center' }}>{item ? `AED ${fmtNum(ITEM[item]?.cost ?? 0)}` : ''}</div></Field>
      </div></Card>
      {!rows.length ? <Card><Empty title="No purchases of this item" /></Card> : <>
        <div className="grid g3 mb-16">{stats.map((x) => <div key={x.sp} className="card" style={{ padding: 14 }}>
          <div className="row" style={{ gap: 8 }}><i className="dot" style={{ background: x.color }} /><b className="grow">{pname(x.sp)}</b><Badge t={x.change > 0.5 ? 'warning' : x.change < -0.5 ? 'success' : ''}>{x.change > 0 ? '+' : ''}{fmtPct(x.change, 1)} since first</Badge></div>
          <div className="grid g2 mt-16 small" style={{ gap: 6 }}><span className="muted">Last price</span><b className="num">AED {fmtNum(x.last)} <span className="xs muted">({x.lastCur}, {fmtDate(x.lastD)})</span></b><span className="muted">Lowest · highest</span><span className="num">{fmtNum(x.min)} · {fmtNum(x.max)}</span><span className="muted">Average (by qty)</span><span className="num">{fmtNum(x.avg)}</span><span className="muted">Bought</span><span className="num">{x.qty} units in {x.n} lines</span></div>
        </div>)}</div>
        <Card title="Unit price by month" sub="AED per stock unit, quantity-weighted · hover for values" className="mb-16">
          <ComboChart data={chart} x="month" cur="AED" fmtX={fmtMonth} series={sups.map((sp, i) => ({ key: sp, name: pname(sp), type: 'line' as const, color: P.s[i] }))} />
          {sups.length > 1 && <div className="legend mt-16">{stats.map((x) => <span key={x.sp}><i style={{ background: x.color }} />{pname(x.sp)}</span>)}</div>}
        </Card>
        <Card flush><DataTable rows={rows} cols={cols} onRow={(r) => nav(`/doc/${r.no}`)} exportName={`price-history-${item}`} placeholder="Search document or supplier…" searchKeys={(r) => `${r.no} ${pname(r.party)}`} /></Card>
      </>}
    </div>
  );
}

// ---------------- service items ----------------
export function ServiceItems() {
  const s = useERP(); const { allowed, scope, can } = useApp(); const nav = useNavigate(); const year = s.today.slice(0, 4);
  const cos = scope === 'ALL' ? allowed : [scope];
  const billed = useMemo(() => { const m: Record<string, { qty: number; aed: number }> = {}; for (const d of s.docs) if (d.type === 'Sales Invoice' && !d.isReturn && cos.includes(d.c) && d.d.startsWith(year)) for (const l of d.lines ?? []) if (ITEM[l.item]?.service) { const x = (m[l.item] ??= { qty: 0, aed: 0 }); x.qty += l.qty; x.aed += l.amount * FX_TO_AED[companyCur(d.c)]; } return m; }, [s, s.version, cos.join()]);
  const open = s.docs.filter((d) => d.type === 'Service Note' && d.status === 'To Bill' && cos.includes(d.c));
  return (
    <div>
      <PageHeader title="Service Items" crumbs={[['Service'], ['Service Items']]} sub="Labour, visits and contracts. Billed like any item but never stocked, so they need no warehouse or stock count."
        actions={can('sales', 'write') && <button className="btn primary" onClick={() => nav('/new/service-note')}><Wrench size={15} />New service note</button>} />
      {open.length > 0 && <div className="callout warning mb-16"><Info size={16} /><span>{open.length} service note{open.length > 1 ? 's are' : ' is'} waiting to be billed. <Link to="/list/service-notes">Open the list</Link></span></div>}
      <Card flush><div className="table-wrap"><table className="t"><thead><tr><th>Code</th><th>Service</th><th>Unit</th>{cos.map((c) => <th key={c} className="r">Price {companyCur(c)}</th>)}<th className="r">Billed {year}</th><th className="r">Revenue {year} (AED)</th></tr></thead>
        <tbody>{SERVICE_ITEMS.map((it) => <tr key={it.code}><td className="mono">{it.code}</td><td><b>{it.name}</b></td><td>{it.uom}</td>{cos.map((c) => <td key={c} className="r num">{fmtNum(r2(it.price / FX_TO_AED[companyCur(c)]))}</td>)}<td className="r num">{fmtNum(billed[it.code]?.qty ?? 0, 0)}</td><td className="r num">{fmtNum(billed[it.code]?.aed ?? 0)}</td></tr>)}</tbody></table></div></Card>
    </div>
  );
}

// ---------------- settings: custom fields, my defaults, data filters ----------------
export function CustomFieldsCard() {
  const s = useERP(); const { can, run, confirm } = useApp(); const w = can('settings', 'write'); const [edit, setEdit] = useState<Partial<CustomField> | null>(null);
  return (
    <Card title="Custom fields" sub="Extra fields on sales and purchase documents. They appear on the form, the document and its print." actions={w && <button className="btn sm" onClick={() => setEdit({ applies: 'Sales', type: 'text', required: false })}><Plus size={14} />Add field</button>} flush>
      {s.customFields.length ? <div className="table-wrap"><table className="t"><thead><tr><th>Label</th><th>Documents</th><th>Type</th><th>Options</th><th>Required</th><th /></tr></thead>
        <tbody>{s.customFields.map((f) => <tr key={f.id}><td><b>{f.label}</b></td><td>{f.applies === 'Both' ? 'Sales and purchase' : f.applies}</td><td>{({ text: 'Text', number: 'Number', date: 'Date', select: 'List' } as any)[f.type]}</td><td className="small">{f.options?.join(', ')}</td><td>{f.required ? <Badge t="warning">Required</Badge> : 'Optional'}</td>
          <td>{w && <div className="row" style={{ gap: 6 }}><button className="btn sm" onClick={() => setEdit(f)}><Pencil size={13} />Edit</button><button className="btn sm ghost icon" aria-label={`Remove ${f.label}`} onClick={async () => { if (await confirm({ title: `Remove “${f.label}”?`, body: 'Values already saved on documents stay on those documents.', danger: true })) run('customField', { ...f, remove: true }, 'Field removed'); }}><Trash2 size={14} /></button></div>}</td></tr>)}</tbody></table></div>
        : <Empty title="No custom fields" />}
      {edit && <FieldModal v={edit} onClose={() => setEdit(null)} onSave={(v) => { if (run('customField', v, 'Custom field saved')) setEdit(null); }} />}
    </Card>
  );
}
function FieldModal({ v, onClose, onSave }: { v: Partial<CustomField>; onClose: () => void; onSave: (v: CustomField) => void }) {
  const [x, setX] = useState<any>({ ...v, optionsText: v.options?.join(', ') ?? '' }); const set = (p: any) => setX({ ...x, ...p });
  return <Modal title={v.id ? `Edit ${v.label}` : 'New custom field'} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={() => { const { optionsText, ...rest } = x; onSave({ ...rest, options: x.type === 'select' ? String(optionsText).split(',') : undefined }); }}>Save</button></>}>
    <div className="grid g2">
      <Field label="Label"><input className="input" value={x.label ?? ''} onChange={(e) => set({ label: e.target.value })} placeholder="e.g. Customer PO number" /></Field>
      <Field label="Documents"><select className="select" value={x.applies} onChange={(e) => set({ applies: e.target.value })}><option value="Sales">Sales</option><option value="Purchase">Purchase</option><option value="Both">Sales and purchase</option></select></Field>
      <Field label="Type"><select className="select" value={x.type} onChange={(e) => set({ type: e.target.value })}><option value="text">Text</option><option value="number">Number</option><option value="date">Date</option><option value="select">List of options</option></select></Field>
      <Field label="Required"><label className="check" style={{ height: 34 }}><input type="checkbox" checked={!!x.required} onChange={(e) => set({ required: e.target.checked })} />Must be filled to save</label></Field>
      {x.type === 'select' && <Field label="Options (comma separated)"><input className="input" value={x.optionsText} onChange={(e) => set({ optionsText: e.target.value })} placeholder="Yes, No" /></Field>}
    </div>
  </Modal>;
}
export function MyDefaults() {
  const s = useERP(); const { user, allowed, run, defaults } = useApp();
  const [x, setX] = useState<any>({ ...defaults }); const set = (p: any) => setX({ ...x, ...p });
  const c: CompanyId | undefined = x.c;
  return (
    <div>
      <PageHeader title="My defaults" crumbs={[['My account'], ['Defaults']]} sub="Values pre-filled on new documents for you. You can still change them on each document." />
      <Card>
        <div className="grid g3">
          <Field label="Company"><select className="select" value={x.c ?? ''} onChange={(e) => set({ c: e.target.value || undefined, wh: undefined, cc: undefined })}><option value="">Current company filter</option>{allowed.map((y) => <option key={y} value={y}>{COMPANIES[y].name}</option>)}</select></Field>
          <Field label="Warehouse"><select className="select" value={x.wh ?? ''} disabled={!c} onChange={(e) => set({ wh: e.target.value || undefined })}><option value="">Main warehouse</option>{c && WAREHOUSES[c].map((w) => <option key={w.name}>{w.name}</option>)}</select></Field>
          <Field label="Cost centre">{c ? <CcSelect c={c} value={x.cc ?? ''} onChange={(v) => set({ cc: v || undefined })} emptyLabel="From warehouse" /> : <select className="select" disabled><option>Choose a company first</option></select>}</Field>
          <Field label="Sale type"><select className="select" value={x.stype ?? 'Local'} onChange={(e) => set({ stype: e.target.value })}>{SALE_TYPES.map((t) => <option key={t}>{t}</option>)}</select></Field>
          <Field label="Pay expenses from"><AccSelect value={x.account ?? '1120'} onChange={(v) => set({ account: v })} list={CASH} label="Pay from" /></Field>
        </div>
        <div className="row end mt-16"><button className="btn primary" onClick={() => run('userDefaults', { user: user!.name, ...x }, 'Your defaults are saved')}><Save size={15} />Save my defaults</button></div>
      </Card>
      {x.cc && COST_CENTRE[x.cc] && <p className="small muted mt-16">Cost centre {COST_CENTRE[x.cc].name} is used when it belongs to the document's company.</p>}
      <p className="small muted">Saved for {user?.name} in this demo's data ({s.userDefaults[user!.name] ? 'set' : 'not set yet'}).</p>
    </div>
  );
}
export function DataFilters() {
  const s = useERP(); const { can, run } = useApp(); const w = can('users', 'write'); const [edit, setEdit] = useState<string | null>(null);
  const u = s.users.find((x) => x.id === edit);
  return (
    <div>
      <PageHeader title="User Data Filters" crumbs={[['User Management'], ['Data Filters']]} sub="Limit what a user sees inside the companies they can access: only the customers of one salesperson, and only chosen warehouses. Applies to lists, pickers and documents." />
      <Card flush><div className="table-wrap"><table className="t"><thead><tr><th>User</th><th>Role</th><th>Companies</th><th>Customers</th><th>Warehouses</th><th /></tr></thead>
        <tbody>{s.users.map((x) => { const f = s.dataFilters[x.id]; return <tr key={x.id}><td><b>{x.name}</b><div className="xs muted">{x.title}</div></td><td>{x.role}</td><td>{x.companies.map((c) => <CoTag key={c} c={c} />)}</td>
          <td>{f?.sp ? <Badge t="warning">Only {SALES_PERSONS[f.sp].name}’s</Badge> : <span className="muted small">All</span>}</td><td className="small">{f?.whs?.length ? f.whs.join(', ') : <span className="muted">All</span>}</td>
          <td>{w && x.role !== 'Super Admin' && <button className="btn sm" onClick={() => setEdit(x.id)}><Pencil size={13} />Edit</button>}</td></tr>; })}</tbody></table></div></Card>
      {u && <FilterModal key={u.id} uid={u.id} onClose={() => setEdit(null)} onSave={(v) => { if (run('dataFilter', { userId: u.id, ...v }, `Data filter saved for ${u.name}`)) setEdit(null); }} />}
    </div>
  );
}
function FilterModal({ uid, onClose, onSave }: { uid: string; onClose: () => void; onSave: (v: { sp?: string; whs?: string[] }) => void }) {
  const s = useERP(); const u = s.users.find((x) => x.id === uid)!; const f = s.dataFilters[uid];
  const [sp, setSp] = useState(f?.sp ?? ''); const [whs, setWhs] = useState<string[]>(f?.whs ?? []);
  return <Modal title={`Data filter: ${u.name}`} size="mid" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={() => onSave({ sp: sp || undefined, whs })}>Save</button></>}>
    <Field label="Customers"><select className="select" value={sp} onChange={(e) => setSp(e.target.value)}><option value="">All customers of their companies</option>{Object.entries(SALES_PERSONS).filter(([, x]) => u.companies.includes(x.company)).map(([k, x]) => <option key={k} value={k}>Only customers of {x.name} ({x.company})</option>)}</select></Field>
    <div className="mt-16"><div className="small muted mb-16" style={{ marginBottom: 6 }}>Warehouses (none ticked = all)</div>
      {u.companies.map((c) => <div key={c} className="mb-16" style={{ marginBottom: 8 }}><div className="xs muted"><CoTag c={c} /> {COMPANIES[c].name}</div>{WAREHOUSES[c].map((w) => <label key={w.name} className="check" style={{ padding: '4px 0' }}><input type="checkbox" checked={whs.includes(w.name)} onChange={(e) => setWhs(e.target.checked ? [...whs, w.name] : whs.filter((y) => y !== w.name))} />{w.name}</label>)}</div>)}
    </div>
  </Modal>;
}

// ---------------- attachments ----------------
export function Attachments({ d, write }: { d: Doc; write: boolean }) {
  const s = useERP(); const { run, user, toast, confirm } = useApp(); const ref = useRef<HTMLInputElement>(null); const list = s.attachments[d.no] ?? [];
  const add = async (files: FileList | null) => {
    for (const f of Array.from(files ?? [])) {
      if (f.size > 5 * 1024 * 1024) { toast(`${f.name} is larger than 5 MB`, 'error'); continue; }
      const id = `${d.no}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      try { await putFile(id, f); } catch { toast('This browser could not store the file', 'error'); continue; }
      if (!run('attach', { no: d.no, att: { id, name: f.name, size: f.size, type: f.type || 'application/octet-stream', at: `${s.today}T${new Date().toISOString().slice(11)}`, user: user?.name ?? 'System' } }, `${f.name} attached`)) await deleteFile(id).catch(() => undefined);
    }
    if (ref.current) ref.current.value = '';
  };
  const open = async (id: string, name: string) => { const b = await getFile(id).catch(() => undefined); if (!b) return toast('The file is not stored in this browser. Attachments stay on the device they were added from.', 'error'); const url = URL.createObjectURL(b); const a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 2000); };
  const remove = async (id: string, name: string) => { if (await confirm({ title: `Remove ${name}?`, body: 'The file is deleted from this browser.', danger: true })) { if (run('detach', { no: d.no, id }, `${name} removed`)) await deleteFile(id).catch(() => undefined); } };
  return (
    <div className="card-b">
      <input ref={ref} type="file" multiple hidden onChange={(e) => add(e.target.files)} aria-label="Attach files" />
      <div className="row between mb-16"><span className="small muted">Supplier bills, delivery proofs, photos and signed copies. Up to 5 MB each, kept in this browser.</span>{write && <button className="btn sm primary" onClick={() => ref.current?.click()}><Paperclip size={14} />Attach files</button>}</div>
      {list.length ? list.map((a) => <div key={a.id} className="list-row"><Paperclip size={15} /><span className="grow">{a.name}<div className="xs muted">{a.size < 1024 ? `${a.size} bytes` : a.size < 1048576 ? `${(a.size / 1024).toFixed(0)} KB` : `${(a.size / 1048576).toFixed(1)} MB`} · {a.user} · {fmtDate(a.at.slice(0, 10))}</div></span>
        <button className="btn sm" onClick={() => open(a.id, a.name)}><Download size={14} />Download</button>{write && <button className="btn sm ghost icon" aria-label={`Remove ${a.name}`} onClick={() => remove(a.id, a.name)}><Trash2 size={14} /></button>}</div>)
        : <Empty title="No attachments" />}
    </div>
  );
}

// ---------------- document dialogs ----------------
export function AdvanceModal({ d, onClose }: { d: Doc; onClose: () => void }) {
  const s = useERP(); const { run } = useApp(); const nav = useNavigate();
  const prior = s.docs.filter((x) => x.type === 'Advance Invoice' && x.from === d.no); const used = prior.reduce((a, x) => a + (x.pct ?? 0), 0);
  const [pct, setPct] = useState<number | ''>(Math.min(30, 100 - used)); const vat = saleVat(d.c, d.party!, d.stype);
  const net = r2((d.net * num(pct)) / 100); const tax = r2((net * vat) / 100);
  const save = () => { const r = run<Doc>('advanceInvoice', { so: d.no, d: s.today, pct: num(pct) }, (x) => `${x.no} posted`); if (r) { onClose(); nav(`/doc/${r.no}`); } };
  return <Modal title={`Advance invoice for ${d.no}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!(num(pct) > 0)} onClick={save}>Post advance invoice</button></>}>
    <div className="grid g2"><Field label="Advance % of order" hint={used ? `${used}% already billed in ${prior.map((x) => x.no).join(', ')}` : undefined}><input className="input num" type="number" min={1} max={100 - used} value={pct} onChange={numIn(setPct)} /></Field>
      <Field label="Amount"><div className="num" style={{ height: 34, display: 'flex', alignItems: 'center' }}>{fmtMoney(net, d.cur)} + VAT {fmtMoney(tax, d.cur)} = <b style={{ marginLeft: 4 }}>{fmtMoney(net + tax, d.cur)}</b></div></Field></div>
    <p className="small muted">Posts the receivable against Customer Advances (2600) with VAT on the advance. When the order is invoiced, the advance and its VAT are deducted from the final invoice automatically.</p>
  </Modal>;
}
export function ReturnOrderModal({ d, onClose }: { d: Doc; onClose: () => void }) {
  const s = useERP(); const { run } = useApp(); const nav = useNavigate(); const sale = d.type === 'Sales Invoice';
  const [qty, setQty] = useState<Record<string, number>>({}); const [reason, setReason] = useState(sale ? 'Damaged in transit' : 'Defective on arrival'); const [now, setNow] = useState(!sale);
  const lines = d.lines!.map((l) => ({ item: l.item, qty: qty[l.item] ?? 0 })).filter((l) => l.qty > 0);
  const save = () => {
    const r = sale ? run<Doc>('salesReturnOrder', { d: s.today, invoice: d.no, lines, reason }, (x) => `${x.no} raised. Receive the goods from the return order.`)
      : now ? run<Doc>('purchaseReturn', { d: s.today, invoice: d.no, lines, remarks: reason }, (x) => `Debit note ${x.no} posted`)
        : run<Doc>('purchaseReturnOrder', { d: s.today, invoice: d.no, lines, reason }, (x) => `${x.no} raised. Dispatch it when the goods leave.`);
    if (r) { onClose(); nav(`/doc/${r.no}`); }
  };
  return <Modal title={sale ? `Return order against ${d.no}` : `Return goods to ${pname(d.party)}`} size="mid" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!lines.length} onClick={save}>{sale ? 'Raise return order' : now ? 'Post debit note' : 'Raise return order'}</button></>}>
    {!sale && <div className="seg mb-16"><button className={now ? 'on' : ''} onClick={() => setNow(true)}>Return now (debit note)</button><button className={!now ? 'on' : ''} onClick={() => setNow(false)}>Return order (dispatch later)</button></div>}
    <table className="t"><thead><tr><th>Item</th><th className="r">Invoiced</th><th className="r">Can return</th><th className="r">Return qty</th></tr></thead><tbody>
      {d.lines!.map((l) => { const max = M.returnable(s, d, l.item); return <tr key={l.item}><td>{ITEM[l.item]?.name}<div className="xs muted mono">{l.item}</div></td><td className="r num">{l.qty}</td><td className="r num">{max}</td><td className="r"><input className="input sm num" style={{ width: 90, textAlign: 'right' }} type="number" min={0} max={max} disabled={!max} value={qty[l.item] ?? ''} onChange={(e) => setQty({ ...qty, [l.item]: Math.min(max, Math.max(0, Number(e.target.value))) })} aria-label={`Return quantity ${l.item}`} /></td></tr>; })}
    </tbody></table>
    <div className="mt-16"><Field label="Reason"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></Field></div>
    <p className="small muted">{sale ? 'Nothing posts yet. When the goods arrive, “Receive return” posts the credit note and puts the stock back.' : now ? 'Stock leaves at its current cost; the payable and input VAT are reduced. Any price difference goes to cost of sales.' : 'Nothing posts yet. “Dispatch” posts the debit note when the goods leave.'}</p>
  </Modal>;
}
export interface ExportInfo { incoterm: string; pol: string; pod: string; consignee: string; marks: string; pkgs: Record<string, number> }
export function ExportModal({ d, kind, onClose, onPreview }: { d: Doc; kind: 'commercial' | 'packing'; onClose: () => void; onPreview: (x: ExportInfo) => void }) {
  const pol0 = d.c === 'AE' ? 'Jebel Ali, Dubai' : d.c === 'SA' ? 'King Abdulaziz Port, Dammam' : 'Hamad Port, Doha';
  const [x, setX] = useState<ExportInfo>({ incoterm: 'CIF', pol: pol0, pod: '', consignee: '', marks: `${d.no} / ${pname(d.party)}`, pkgs: Object.fromEntries((d.lines ?? []).map((l) => [l.item, M.packOf(l).pkgs])) }); const set = (p: Partial<ExportInfo>) => setX({ ...x, ...p });
  return <Modal title={kind === 'commercial' ? `Commercial invoice for ${d.no}` : `Packing list for ${d.no}`} size="mid" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={() => onPreview(x)}>Preview</button></>}>
    <div className="grid g2">
      {kind === 'commercial' && <Field label="Incoterm"><select className="select" value={x.incoterm} onChange={(e) => set({ incoterm: e.target.value })}>{['EXW', 'FCA', 'FOB', 'CFR', 'CIF', 'DAP', 'DDP'].map((t) => <option key={t}>{t}</option>)}</select></Field>}
      <Field label="Port / place of loading"><input className="input" value={x.pol} onChange={(e) => set({ pol: e.target.value })} /></Field>
      <Field label="Port / place of discharge"><input className="input" value={x.pod} onChange={(e) => set({ pod: e.target.value })} placeholder={CUSTOMER[d.party!]?.city} /></Field>
      <Field label="Consignee (if different from buyer)"><input className="input" value={x.consignee} onChange={(e) => set({ consignee: e.target.value })} /></Field>
      <Field label="Shipping marks"><input className="input" value={x.marks} onChange={(e) => set({ marks: e.target.value })} /></Field>
    </div>
    <table className="t mt-16"><thead><tr><th>Item</th><th className="r">Qty</th><th className="r">Packages</th></tr></thead><tbody>{(d.lines ?? []).filter((l) => !ITEM[l.item]?.service).map((l) => <tr key={l.item}><td>{ITEM[l.item]?.name}</td><td className="r num">{l.qty} {l.uom}</td><td className="r"><input className="input sm num" style={{ width: 80, textAlign: 'right' }} type="number" min={1} value={x.pkgs[l.item] ?? 1} onChange={(e) => set({ pkgs: { ...x.pkgs, [l.item]: Math.max(1, Number(e.target.value)) } })} aria-label={`Packages ${l.item}`} /></td></tr>)}</tbody></table>
  </Modal>;
}

/** Type-specific details shown above a document's tabs. */
export function DocExtra({ d }: { d: Doc }) {
  const s = useERP(); const { can, run } = useApp(); const nav = useNavigate(); const cur = d.cur;
  const fields = s.customFields; const custom = d.custom && Object.entries(d.custom).filter(([, v]) => v);
  const exps = d.links.map((n) => s.idx.get(n)).filter((x): x is Doc => x?.type === 'Expense Voucher');
  return <>
    {custom && custom.length > 0 && <div className="callout neutral mb-16"><Info size={16} /><span>{custom.map(([k, v]) => <span key={k} style={{ marginRight: 16 }}><b>{fields.find((f) => f.id === k)?.label ?? k}:</b> {v}</span>)}</span></div>}
    {d.adv && <div className="callout success mb-16"><Info size={16} /><span>Advance deducted: {d.adv.map((x) => <Link key={x.no} to={`/doc/${x.no}`} className="mono" style={{ marginRight: 8 }}>{x.no}</Link>)} {fmtMoney(d.adv.reduce((a, x) => a + x.net + x.tax, 0), cur)} including VAT, so the invoice total less advance is {fmtMoney(d.grand - d.adv.reduce((a, x) => a + x.net + x.tax, 0), cur)}.</span></div>}
    {d.type === 'Advance Invoice' && <div className="callout neutral mb-16"><Info size={16} /><span><b>{d.pct}% advance</b> of <Link to={`/doc/${d.from}`} className="mono">{d.from}</Link>. {d.applied ? <>Deducted on final invoice <Link to={`/doc/${d.applied}`} className="mono">{d.applied}</Link>.</> : 'It will be deducted automatically when the order is invoiced.'}</span></div>}
    {exps.length > 0 && <div className="callout neutral mb-16"><Info size={16} /><span><b>{d.pt === 'Supplier' ? 'Purchase' : 'Sales'} expenses:</b> {exps.map((x) => <Link key={x.no} to={`/doc/${x.no}`} className="mono" style={{ marginRight: 8 }}>{x.no}</Link>)} total {fmtMoney(exps.reduce((a, x) => a + x.net, 0), companyCur(d.c))} before VAT{d.type === 'Sales Invoice' && d.lines?.some((l) => l.valRate != null) ? (() => { const cost = d.lines!.reduce((a, l) => a + (l.valRate ?? 0) * l.qty * l.cf, 0); const m = d.net - cost - exps.reduce((a, x) => a + x.net, 0); return ` · margin after expenses ${fmtMoney(m, cur)} (${fmtPct(d.net ? (m / d.net) * 100 : 0)})`; })() : ''}.</span></div>}
    {d.type === 'Expense Voucher' && <div className="grid g4 mb-16">{[['Type', d.category], ['Expense account', `${d.expAccount} · ${ACCOUNT[d.expAccount!]?.name}`], ['Paid from', ACCOUNT[d.account!]?.name], ['Payee', d.payee ?? '—']].map(([k, v]) => <div key={k} className="card" style={{ padding: 12 }}><div className="xs muted">{k}</div><div className="small"><b>{v}</b></div></div>)}{d.against && <div className="card" style={{ padding: 12 }}><div className="xs muted">Linked document</div><Link to={`/doc/${d.against}`} className="mono small">{d.against}</Link></div>}</div>}
    {d.type === 'Cash Transfer' && <div className="callout neutral mb-16"><Info size={16} /><span><b>{ACCOUNT[d.account!]?.name}</b> → <b>{ACCOUNT[d.toAccount!]?.name}</b>: {fmtMoney(d.net, cur)}{d.grand > d.net ? ` plus bank charges ${fmtMoney(d.grand - d.net, cur)}` : ''}{d.ref ? ` · ref ${d.ref}` : ''}</span></div>}
    {d.type === 'Service Note' && <div className="callout neutral mb-16"><Wrench size={16} /><span><b>Technician:</b> {d.technician}{d.equipment && <> · <b>Equipment:</b> <span className="mono">{d.equipment}</span></>} · <b>Work done:</b> {d.title}</span></div>}
    {(d.type === 'Sales Return Order' || d.type === 'Purchase Return Order') && <div className="callout neutral mb-16"><Info size={16} /><span><b>Reason:</b> {d.reason} · against <Link to={`/doc/${d.invoice}`} className="mono">{d.invoice}</Link></span></div>}
    {d.type === 'Prepaid Expense' && <Card title={`Release schedule: ${d.title}`} sub={`${d.schedule!.filter((l) => l.je).length} of ${d.schedule!.length} released to ${d.expAccount} · ${ACCOUNT[d.expAccount!]?.name}`} className="mb-16" flush
      actions={can('finance', 'write') && d.status === 'Active' && <button className="btn sm" onClick={() => run('runPrepaid', { no: d.no }, (r: any) => `${r.posted} release(s) posted`)}><Play size={14} />Post due releases</button>}>
      <div className="table-wrap" style={{ maxHeight: 320 }}><table className="t"><thead><tr><th>#</th><th>Month-end</th><th className="r">Amount</th><th>Journal</th></tr></thead>
        <tbody>{d.schedule!.map((l, i) => <tr key={i}><td>{i + 1}</td><td>{fmtDate(l.d)}</td><td className="r num">{fmtNum(l.amount)}</td><td>{l.je ? <span className="mono link" onClick={() => nav(`/doc/${l.je}`)}>{l.je}</span> : <span className="small muted">{l.d <= s.today ? 'Due' : 'Scheduled'}</span>}</td></tr>)}</tbody></table></div>
    </Card>}
  </>;
}
