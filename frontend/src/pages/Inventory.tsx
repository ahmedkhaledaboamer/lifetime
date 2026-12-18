import React, { useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Plus, ArrowLeftRight, Trash2, ScanLine, Search, Warehouse as WhIcon } from 'lucide-react';
import { useApp } from '../app/context';
import { useERP } from '../engine/store';
import * as R from '../engine/reports';
import { sellRate } from '../engine/seed';
import { CATEGORIES, COMPANIES, ITEMS, ITEM, SUPPLIER, WAREHOUSES, CompanyId, COMPANY_IDS } from '../data/masters';
import { addDays, diffDays, fmtCompact, fmtDate, fmtMoney, fmtNum } from '../lib/format';
import { DataTable } from '../components/DataTable';
import { Badge, Card, CoTag, Empty, PageHeader, Tabs } from '../components/ui';
import { HBar } from '../components/Charts';
import { Combo } from '../components/Combo';
import { itemOptions, whOptions } from './DocForm';

const cosOf = (scope: R.Scope, allowed: CompanyId[]) => (scope === 'ALL' ? allowed : [scope]);

export function Items() {
  const s = useERP(); const { scope, allowed } = useApp(); const nav = useNavigate(); const [cat, setCat] = useState('');
  const stock = useMemo(() => R.stockByItem(s, scope, allowed), [s, s.version, scope, allowed]);
  const cur = R.scopeCur(scope);
  const rows = ITEMS.filter((i) => !cat || i.category === cat).map((i) => ({ ...i, qty: stock.find((x) => x.item === i.code)!.qty, val: stock.find((x) => x.item === i.code)!.val }));
  return (
    <div>
      <PageHeader title="Item master" crumbs={[['Inventory'], ['Item Master']]} sub={`${ITEMS.length} items · ${ITEMS.filter((i) => i.serial).length} serial-tracked · ${ITEMS.filter((i) => i.batch).length} batch-tracked with expiry`} />
      <Card flush><DataTable placeholder="Search item name, code or barcode…" rows={rows} onRow={(i) => nav(`/inventory/items/${i.code}`)} exportName="items" searchKeys={(i) => `${i.code} ${i.name} ${i.brand} ${i.barcode} ${i.category}`} pageSize={25}
        toolbar={<select className="select sm" style={{ width: 170 }} value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Category"><option value="">All categories</option>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select>}
        cols={[{ key: 'code', label: 'Code', render: (i) => <span className="mono">{i.code}</span> }, { key: 'name', label: 'Name', render: (i) => <b style={{ fontWeight: 600 }}>{i.name}</b> }, { key: 'category', label: 'Category' }, { key: 'brand', label: 'Brand' }, { key: 'uom', label: 'UOM' },
          { key: 'track', label: 'Tracking', render: (i) => (i.serial ? <Badge t="brand" plain>Serial no.</Badge> : i.batch ? <Badge t="info" plain>Batch + expiry</Badge> : <span className="faint">—</span>), value: (i) => (i.serial ? 'serial' : i.batch ? 'batch' : '') },
          { key: 'barcode', label: 'Barcode', render: (i) => <span className="mono xs">{i.barcode}</span> }, { key: 'supplier', label: 'Supplier', value: (i) => SUPPLIER[i.supplier].name },
          { key: 'qty', label: 'In stock', align: 'r', render: (i) => fmtNum(i.qty, 0) }, { key: 'val', label: `Value (${cur})`, align: 'r', render: (i) => fmtNum(i.val, 0) }]} /></Card>
    </div>
  );
}

export function ItemView() {
  const { code } = useParams(); const s = useERP(); const { allowed, can } = useApp(); const nav = useNavigate();
  const it = ITEM[code!]; if (!it) return <div className="card"><Empty title="Item not found" /></div>;
  const bins = [...s.bins.entries()].filter(([k]) => k.endsWith('|' + it.code) && allowed.includes(k.split('|')[0] as CompanyId)).map(([k, b]) => ({ c: k.split('|')[0] as CompanyId, wh: k.split('|')[1], ...b })).filter((b) => b.qty || b.val);
  const moves = s.sle.filter((e) => e.item === it.code && allowed.includes(e.c)).slice(-200).reverse();
  return (
    <div>
      <PageHeader title={it.name} crumbs={[['Inventory'], ['Item Master', '/inventory/items'], [it.code]]} sub={<><span className="mono">{it.code}</span> · {it.category} · {it.brand} · barcode <span className="mono">{it.barcode}</span> · {it.serial ? 'serial-tracked' : it.batch ? `batch-tracked, ${it.shelfMonths} months shelf life` : 'no tracking'}</>}
        actions={can('inventory', 'write') && <button className="btn" onClick={() => nav(`/new/stock-transfer?item=${it.code}`)}><ArrowLeftRight size={15} />Transfer</button>} />
      <div className="grid g4 mb-16">
        {COMPANY_IDS.filter((c) => allowed.includes(c)).map((c) => <Card key={c}><div className="row"><CoTag c={c} /><span className="xs muted">Selling price</span></div><div style={{ fontSize: 18, fontWeight: 700 }} className="num">{fmtMoney(sellRate(it, c), COMPANIES[c].currency)}</div><div className="xs muted">per {it.uom}{Object.entries(it.uoms).filter(([u]) => u !== it.uom).map(([u, f]) => ` · ${u} = ${f}`).join('')}</div></Card>)}
        <Card><div className="xs muted">Preferred supplier</div><b>{SUPPLIER[it.supplier].name}</b><div className="xs muted">{SUPPLIER[it.supplier].currency} · {SUPPLIER[it.supplier].leadDays} days lead</div></Card>
      </div>
      <Card title="Stock by warehouse" flush className="mb-16">
        <table className="t"><thead><tr><th>Co.</th><th>Warehouse</th><th className="r">Qty</th><th className="r">Valuation rate</th><th className="r">Value</th><th>Batches / serials</th></tr></thead>
          <tbody>{bins.map((b) => <tr key={b.c + b.wh}><td><CoTag c={b.c} /></td><td>{b.wh}</td><td className="r num">{b.qty}</td><td className="r num">{fmtNum(b.qty ? b.val / b.qty : 0)}</td><td className="r num">{fmtMoney(b.val, COMPANIES[b.c].currency)}</td><td className="xs mono">{b.batches.filter((x) => x.qty > 0).map((x) => `${x.b} (${x.qty}, exp ${x.exp})`).join(' · ')}{b.serials.length ? `${b.serials.length} serials: ${b.serials.slice(0, 2).join(', ')}…` : ''}</td></tr>)}</tbody></table>
        {!bins.length && <Empty title="No stock" />}
      </Card>
      <Card title="Recent stock movements" flush>
        <DataTable rows={moves} onRow={(e) => nav(`/doc/${e.vn}`)} exportName={`stock-ledger-${it.code}`} pageSize={10}
          cols={[{ key: 'd', label: 'Date', render: (e) => fmtDate(e.d) }, { key: 'c', label: 'Co.', render: (e) => <CoTag c={e.c} /> }, { key: 'wh', label: 'Warehouse' }, { key: 'vt', label: 'Voucher type' }, { key: 'vn', label: 'Voucher', render: (e) => <span className="mono">{e.vn}</span> }, { key: 'qty', label: 'Qty', align: 'r', render: (e) => <span className={e.qty < 0 ? 'neg' : 'pos'}>{e.qty > 0 ? '+' : ''}{e.qty}</span> }, { key: 'rate', label: 'Rate', align: 'r', render: (e) => fmtNum(e.rate) }, { key: 'balQty', label: 'Balance', align: 'r' }]} />
      </Card>
    </div>
  );
}

export function Warehouses() {
  const s = useERP(); const { scope, allowed } = useApp(); const nav = useNavigate();
  const rows = cosOf(scope, allowed).flatMap((c) => WAREHOUSES[c].map((w) => { const st = R.stockRows(s, c, undefined, w.name); return { c, ...w, items: st.filter((x) => x.qty > 0).length, qty: st.reduce((a, x) => a + x.qty, 0), val: st.reduce((a, x) => a + x.val, 0) }; }));
  return (
    <div>
      <PageHeader title="Warehouses" crumbs={[['Inventory'], ['Warehouses']]} sub="Each company has its own warehouses. Stock is valued at moving average per warehouse." />
      <div className="grid g3">{rows.map((w) => (
        <button key={w.c + w.name} className="card kpi" onClick={() => nav(`/inventory/stock?wh=${encodeURIComponent(w.name)}`)}>
          <div className="k-top"><span className="k-ic"><WhIcon size={15} /></span><b className="grow" style={{ color: 'var(--text)' }}>{w.name}</b><CoTag c={w.c} /></div>
          <div className="k-val">{fmtMoney(w.val, COMPANIES[w.c].currency, 0)}</div>
          <div className="k-foot">{w.type} · {w.city} · {w.items} items · {fmtNum(w.qty, 0)} units{w.main && <Badge t="brand" plain>Main</Badge>}</div>
        </button>
      ))}</div>
    </div>
  );
}

export function StockBalance() {
  const s = useERP(); const { scope, allowed } = useApp(); const nav = useNavigate(); const [qs] = useSearchParams();
  const [wh, setWh] = useState(qs.get('wh') ?? ''); const [cat, setCat] = useState('');
  const rows = useMemo(() => R.stockRows(s, scope, allowed, wh || undefined).filter((r) => r.qty !== 0 && (!cat || ITEM[r.item].category === cat)), [s, s.version, scope, allowed, wh, cat]);
  const cur = R.scopeCur(scope); const total = rows.reduce((a, r) => a + r.val, 0);
  return (
    <div>
      <PageHeader title="Stock balance" crumbs={[['Inventory'], ['Stock Balance']]} sub={`${rows.length} item-warehouse balances · total value ${fmtMoney(total, cur, 0)} · ties to account 1300 Stock in Hand`} />
      <Card flush><DataTable placeholder="Search item name or code…" rows={rows} onRow={(r) => nav(`/inventory/items/${r.item}`)} exportName="stock-balance" printable searchKeys={(r) => `${r.item} ${ITEM[r.item].name} ${r.wh}`} initialSort={{ key: 'val', dir: 'desc' }} pageSize={25}
        toolbar={<><div style={{ width: 240 }}><Combo small clearable value={wh} onChange={setWh} options={whOptions(cosOf(scope, allowed).flatMap((c) => WAREHOUSES[c]).map((w) => w.name))} ariaLabel="Warehouse" placeholder="All warehouses" /></div>
          <select className="select sm" style={{ width: 160 }} value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Category"><option value="">All categories</option>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></>}
        cols={[{ key: 'c', label: 'Co.', render: (r) => <CoTag c={r.c} /> }, { key: 'wh', label: 'Warehouse' }, { key: 'item', label: 'Item', render: (r) => <><span className="mono">{r.item}</span> · {ITEM[r.item].name}</> }, { key: 'cat', label: 'Category', value: (r) => ITEM[r.item].category }, { key: 'qty', label: 'Qty', align: 'r', render: (r) => fmtNum(r.qty, 0) }, { key: 'rate', label: `Valuation rate (${cur})`, align: 'r', render: (r) => fmtNum(r.rate) }, { key: 'val', label: `Value (${cur})`, align: 'r', render: (r) => fmtNum(r.val) }]} /></Card>
    </div>
  );
}

export function WriteOffs() {
  const s = useERP(); const { scope, allowed, can } = useApp(); const nav = useNavigate();
  const [q, setQ] = useState(''); const n = q.trim().toLowerCase();
  const hit = (code: string) => !n || `${code} ${ITEM[code]?.name ?? ''}`.toLowerCase().includes(n);
  const batches = R.batchList(s, scope, allowed).filter((b) => hit(b.item) || b.b.toLowerCase().includes(n));
  const expired = batches.filter((b) => b.exp < s.today); const near = batches.filter((b) => b.exp >= s.today && b.exp <= addDays(s.today, 90));
  const issues = s.docs.filter((d) => d.type === 'Stock Entry' && d.purpose === 'Material Issue' && allowed.includes(d.c) && (scope === 'ALL' || d.c === scope) && (!n || d.no.toLowerCase().includes(n) || (d.lines ?? []).some((l) => hit(l.item)))).slice().reverse();
  return (
    <div>
      <PageHeader title="Damaged & expired stock" crumbs={[['Inventory'], ['Damaged & Expired']]} sub="Expired batches cannot be sold (FEFO picks the earliest unexpired batch). Write them off with a material issue to account 5300."
        actions={can('inventory', 'write') && <button className="btn primary" onClick={() => nav('/new/stock-transfer?purpose=Material Issue')}><Trash2 size={15} />Write off stock</button>} />
      <div className="search-in mb-16" style={{ maxWidth: 360 }}><Search size={15} /><input className="input" aria-label="Search item" placeholder="Search item name, code or batch…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <div className="grid g2 mb-16">
        <Card title={`Expired batches (${expired.length})`} flush>{expired.length ? <table className="t"><thead><tr><th>Batch</th><th>Item</th><th>Warehouse</th><th className="r">Qty</th><th>Expired</th><th /></tr></thead><tbody>{expired.map((b) => <tr key={b.b + b.wh}><td className="mono xs">{b.b}</td><td>{ITEM[b.item].name}</td><td>{b.wh}</td><td className="r num">{b.qty}</td><td className="neg">{fmtDate(b.exp)}</td><td>{can('inventory', 'write') && <button className="btn sm" onClick={() => nav(`/new/stock-transfer?purpose=Material Issue&item=${b.item}&qty=${b.qty}`)}>Write off</button>}</td></tr>)}</tbody></table> : <Empty title="No expired stock" />}</Card>
        <Card title={`Expiring within 90 days (${near.length})`} flush>{near.length ? <table className="t"><thead><tr><th>Batch</th><th>Item</th><th>Warehouse</th><th className="r">Qty</th><th>Expires</th></tr></thead><tbody>{near.map((b) => <tr key={b.b + b.wh}><td className="mono xs">{b.b}</td><td>{ITEM[b.item].name}</td><td>{b.wh}</td><td className="r num">{b.qty}</td><td><Badge t="warning">{diffDays(b.exp, s.today)} days</Badge></td></tr>)}</tbody></table> : <Empty title="Nothing expiring soon" />}</Card>
      </div>
      <Card title="Write-off history" flush><DataTable rows={issues} onRow={(d) => nav(`/doc/${d.no}`)} exportName="write-offs"
        cols={[{ key: 'no', label: 'Number', render: (d) => <span className="mono">{d.no}</span> }, { key: 'c', label: 'Co.', render: (d) => <CoTag c={d.c} /> }, { key: 'd', label: 'Date', render: (d) => fmtDate(d.d) }, { key: 'reason', label: 'Reason', value: (d) => d.reason ?? d.remarks ?? '' }, { key: 'items', label: 'Items', value: (d) => d.lines!.map((l) => `${l.qty}× ${l.item}`).join(', ') }, { key: 'grand', label: 'Value', align: 'r', render: (d) => fmtMoney(d.grand, d.cur) }]} /></Card>
    </div>
  );
}

export function Batches() {
  const s = useERP(); const { scope, allowed } = useApp();
  const rows = R.batchList(s, scope, allowed);
  return (
    <div>
      <PageHeader title="Batches" crumbs={[['Inventory'], ['Batches']]} sub="Nutrition and consumables are tracked by batch with manufacturing and expiry dates. Sales pick first-expiry-first-out." />
      <Card flush><DataTable placeholder="Search item name or code…" rows={rows} exportName="batches" searchKeys={(b) => `${b.b} ${b.item} ${ITEM[b.item].name} ${b.wh}`} pageSize={25}
        cols={[{ key: 'b', label: 'Batch', render: (b) => <span className="mono">{b.b}</span> }, { key: 'c', label: 'Co.', render: (b) => <CoTag c={b.c} /> }, { key: 'item', label: 'Item', value: (b) => ITEM[b.item].name }, { key: 'wh', label: 'Warehouse' }, { key: 'qty', label: 'Qty', align: 'r' }, { key: 'mfg', label: 'Manufactured', render: (b) => fmtDate(b.mfg) }, { key: 'exp', label: 'Expiry', render: (b) => fmtDate(b.exp) },
          { key: 'st', label: 'Status', render: (b) => <Badge t={b.exp < s.today ? 'danger' : b.exp <= addDays(s.today, 90) ? 'warning' : 'success'}>{b.exp < s.today ? 'Expired' : b.exp <= addDays(s.today, 90) ? 'Near expiry' : 'Good'}</Badge>, value: (b) => b.exp }]} /></Card>
    </div>
  );
}
export function Serials() {
  const s = useERP(); const { scope, allowed } = useApp(); const nav = useNavigate();
  const rows = useMemo(() => R.serialList(s, scope, allowed), [s, s.version, scope, allowed]);
  return (
    <div>
      <PageHeader title="Serial numbers" crumbs={[['Inventory'], ['Serial Numbers']]} sub={`${rows.length.toLocaleString()} serial numbers for cardio machines. Each one traces from supplier receipt to the customer it was delivered to.`} />
      <Card flush><DataTable rows={rows} exportName="serial-numbers" searchKeys={(r) => `${r.sn} ${r.item} ${r.customer ?? ''} ${r.doc ?? ''}`} pageSize={25} onRow={(r) => r.doc && nav(`/doc/${r.doc}`)} placeholder="Search serial number or customer…"
        cols={[{ key: 'sn', label: 'Serial number', render: (r) => <span className="mono">{r.sn}</span> }, { key: 'c', label: 'Co.', render: (r) => <CoTag c={r.c} /> }, { key: 'item', label: 'Item', value: (r) => ITEM[r.item].name }, { key: 'status', label: 'Status', render: (r) => <Badge>{r.status}</Badge> }, { key: 'wh', label: 'Warehouse', value: (r) => (r.status === 'In Stock' ? r.wh ?? '' : '') }, { key: 'inDate', label: 'Received', render: (r) => fmtDate(r.inDate) }, { key: 'customer', label: 'Customer', value: (r) => r.customer ?? '' }, { key: 'outDate', label: 'Delivered', render: (r) => fmtDate(r.outDate) }]} /></Card>
    </div>
  );
}

// EAN-13 encoding tables (left odd / left even / right) and first-digit parity patterns.
const EAN_L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const EAN_G = EAN_L.map((p) => p.split('').reverse().map((b) => (b === '1' ? '0' : '1')).join(''));
const EAN_R = EAN_L.map((p) => p.split('').map((b) => (b === '1' ? '0' : '1')).join(''));
const EAN_PAR = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];
export function ean13Bits(code: string) {
  const d = code.split('').map(Number); const par = EAN_PAR[d[0]];
  return '101' + d.slice(1, 7).map((x, i) => (par[i] === 'L' ? EAN_L : EAN_G)[x]).join('') + '01010' + d.slice(7).map((x) => EAN_R[x]).join('') + '101';
}
/** Scannable EAN-13 barcode drawn as SVG. */
function Bars({ code }: { code: string }) {
  const bits = ean13Bits(code);
  return <svg viewBox={`-9 0 ${bits.length + 18} 50`} width={190} height={56} shapeRendering="crispEdges" aria-label={`Barcode ${code}`}><rect x={-9} width={bits.length + 18} height={50} fill="#fff" />{bits.split('').map((b, i) => (b === '1' ? <rect key={i} x={i} y={2} width={1} height={i < 3 || (i >= 45 && i < 50) || i >= 92 ? 46 : 41} fill="#000" /> : null))}</svg>;
}
export function Barcodes() {
  const s = useERP(); const { scope, allowed } = useApp(); const nav = useNavigate();
  const [scan, setScan] = useState(''); const hit = ITEMS.find((i) => i.barcode === scan.trim() || i.code.toLowerCase() === scan.trim().toLowerCase());
  const stock = hit ? R.stockByItem(s, scope, allowed).find((x) => x.item === hit.code) : undefined;
  return (
    <div>
      <PageHeader title="Barcodes" crumbs={[['Inventory'], ['Barcodes']]} sub="Every item carries an EAN-13 barcode. Scan or type one to look the item up, as a handheld scanner would at the counter or in the warehouse." />
      <Card className="mb-16"><div className="row wrap"><ScanLine size={20} className="faint" /><input className="input" style={{ maxWidth: 360, height: 40, fontFamily: 'var(--mono)' }} placeholder="Scan or type a barcode…" value={scan} onChange={(e) => setScan(e.target.value)} autoFocus aria-label="Barcode" />
        {scan && (hit ? <div className="row"><Badge t="success">Found</Badge><b>{hit.name}</b><span className="muted">{stock ? `${stock.qty} in stock` : ''}</span><button className="btn sm" onClick={() => nav(`/inventory/items/${hit.code}`)}>Open item</button></div> : <Badge t="danger">No item with this barcode</Badge>)}</div>
        <div className="xs muted mt-8">Try {ITEMS[0].barcode} or {ITEMS[20].barcode}.</div></Card>
      <div className="grid g4">{ITEMS.map((i) => <div key={i.code} className="card" style={{ padding: 12, textAlign: 'center', cursor: 'pointer' }} onClick={() => setScan(i.barcode)}><div className="small" style={{ fontWeight: 600, minHeight: 36 }}>{i.name}</div><div style={{ background: '#fff', padding: 6, borderRadius: 6, display: 'inline-block' }}><Bars code={i.barcode} /></div><div className="mono xs">{i.barcode}</div></div>)}</div>
    </div>
  );
}

export function StockLedger() {
  const s = useERP(); const { scope, allowed, range } = useApp(); const nav = useNavigate(); const [item, setItem] = useState('');
  const rows = useMemo(() => s.sle.filter((e) => cosOf(scope, allowed).includes(e.c) && e.d >= range.from && e.d <= range.to && (!item || e.item === item)).slice(-3000).reverse(), [s, s.version, scope, allowed, range, item]);
  return (
    <div>
      <PageHeader title="Stock ledger" crumbs={[['Inventory'], ['Stock Ledger']]} sub={`Every stock movement with running balance · ${fmtDate(range.from)} – ${fmtDate(range.to)}${rows.length >= 3000 ? ' · latest 3,000 rows' : ''}`} />
      <Card flush><DataTable placeholder="Search item name or code…" rows={rows} onRow={(e) => nav(`/doc/${e.vn}`)} exportName="stock-ledger" printable searchKeys={(e) => `${e.vn} ${e.item} ${e.wh} ${e.vt} ${e.batch ?? ''}`} pageSize={25}
        toolbar={<div style={{ width: 280 }}><Combo small clearable value={item} onChange={setItem} options={itemOptions()} ariaLabel="Item" placeholder="All items" /></div>}
        cols={[{ key: 'd', label: 'Date', render: (e) => fmtDate(e.d) }, { key: 'c', label: 'Co.', render: (e) => <CoTag c={e.c} /> }, { key: 'item', label: 'Item', render: (e) => <span className="mono">{e.item}</span> }, { key: 'wh', label: 'Warehouse' }, { key: 'vt', label: 'Voucher type' }, { key: 'vn', label: 'Voucher', render: (e) => <span className="mono">{e.vn}</span> }, { key: 'qty', label: 'In / out', align: 'r', render: (e) => <span className={e.qty < 0 ? 'neg' : 'pos'}>{e.qty > 0 ? '+' : ''}{e.qty}</span> }, { key: 'rate', label: 'Rate', align: 'r', render: (e) => fmtNum(e.rate) }, { key: 'val', label: 'Value change', align: 'r', render: (e) => fmtNum(e.val) }, { key: 'balQty', label: 'Balance qty', align: 'r' }, { key: 'balVal', label: 'Balance value', align: 'r', render: (e) => fmtNum(e.balVal) }]} /></Card>
    </div>
  );
}

export function StockAgeingPage() {
  const s = useERP(); const { scope, allowed } = useApp(); const nav = useNavigate();
  const rows = useMemo(() => R.stockAgeing(s, scope, s.today, allowed), [s, s.version, scope, allowed]); const cur = R.scopeCur(scope);
  return (
    <div>
      <PageHeader title="Stock ageing" crumbs={[['Inventory'], ['Stock Ageing']]} sub={`Quantity on hand by age since receipt (FIFO) as at ${fmtDate(s.today)}`} />
      <Card title="Slowest-moving stock" sub="Average age in days" className="mb-16"><HBar data={rows.slice().sort((a, b) => b.avgAge - a.avgAge).slice(0, 10).map((r) => ({ name: ITEM[r.item].name, v: Math.round(r.avgAge), item: r.item }))} label="name" value="v" cur="" onClick={(x) => nav(`/inventory/items/${x.item}`)} /></Card>
      <Card flush><DataTable placeholder="Search item name or code…" rows={rows} exportName="stock-ageing" printable searchKeys={(r) => `${r.item} ${ITEM[r.item].name}`} onRow={(r) => nav(`/inventory/items/${r.item}`)} initialSort={{ key: 'avgAge', dir: 'desc' }}
        cols={[{ key: 'item', label: 'Item', render: (r) => <><span className="mono">{r.item}</span> · {ITEM[r.item].name}</> }, { key: 'b30', label: '0–30 d', align: 'r' }, { key: 'b60', label: '31–60 d', align: 'r' }, { key: 'b90', label: '61–90 d', align: 'r' }, { key: 'b180', label: '91–180 d', align: 'r' }, { key: 'b180p', label: '180+ d', align: 'r', render: (r) => <span className={r.b180p ? 'neg' : ''}>{r.b180p}</span> }, { key: 'qty', label: 'Total qty', align: 'r' }, { key: 'val', label: `Value (${cur})`, align: 'r', render: (r) => fmtNum(r.val) }, { key: 'avgAge', label: 'Avg age (days)', align: 'r', render: (r) => Math.round(r.avgAge) }]} /></Card>
    </div>
  );
}
