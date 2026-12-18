import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { Plus, Printer, ArrowRight, Truck, FileText, Wallet, Undo2, Send, XCircle, PackageCheck, ShieldAlert, GitPullRequestArrow, RotateCcw, Receipt, Percent, Package, Globe, Coins, Paperclip } from 'lucide-react';
import { useApp } from '../app/context';
import { useERP } from '../engine/store';
import { Doc, companyCur, State, PrintFormat } from '../engine/core';
import { printFormat, ccName } from '../engine/extras';
import { zatcaStamp, Stamp } from '../lib/zatca';
import { fakeId } from '../engine/seed';
import { ACCOUNT, COMPANIES, CUSTOMER, ITEM, SUPPLIER, SALES_PERSONS, COMPANY_IDS, HS_CODE } from '../data/masters';
import { Attachments, AdvanceModal, ReturnOrderModal, ExportModal, ExportInfo, DocExtra } from './More';
import { packOf } from '../engine/more';
import { hrLink } from '../engine/hr';
import { LISTS, TYPE_MODULE, listFor } from '../lib/doclists';
import { fmtDate, fmtMoney, fmtNum, r2 } from '../lib/format';
import { qrSvg, tlv } from '../lib/qr';
import { DataTable, Col } from '../components/DataTable';
import { Badge, Card, CoTag, Empty, Field, Modal, PageHeader, Sim, Steps, BRAND } from '../components/ui';

export const partyName = (d: Doc) => (d.party ? (d.pt === 'Supplier' ? SUPPLIER[d.party]?.name : CUSTOMER[d.party]?.name) ?? d.party : '');

export function DocList({ kind }: { kind: string }) {
  const s = useERP(); const { scope, allowed, can, custOk, whOk } = useApp(); const nav = useNavigate();
  const def = LISTS[kind];
  const [status, setStatus] = useState('');
  const rows = useMemo(() => def ? s.docs.filter((d) => d.type === def.type && allowed.includes(d.c) && (scope === 'ALL' || d.c === scope) && (!def.filter || def.filter(d)) && (d.pt !== 'Customer' || custOk(d.party)) && whOk(d.wh)).slice().reverse() : [], [s, s.version, kind, scope, allowed, custOk, whOk]);
  if (!def) return <div className="card"><Empty title="Unknown list" /></div>;
  const statuses = [...new Set(rows.map((r) => r.status))].sort();
  const view = status ? rows.filter((r) => r.status === status) : rows;
  const totals = view.reduce((a, d) => a + d.grand * (d.cur === companyCur(d.c) ? 1 : d.ex), 0);
  const cols: Col<Doc>[] = [
    { key: 'no', label: 'Number', render: (d) => <span className="mono link">{d.no}</span>, value: (d) => d.no },
    { key: 'c', label: 'Co.', render: (d) => <CoTag c={d.c} />, value: (d) => d.c },
    { key: 'd', label: 'Date', render: (d) => fmtDate(d.d), value: (d) => d.d },
    ...(def.party || def.type === 'Payment Entry' ? [{ key: 'party', label: def.type === 'Payment Entry' ? 'Party' : def.party, render: (d: Doc) => partyName(d), value: (d: Doc) => partyName(d) }] : []),
    ...(def.type === 'Journal Entry' ? [{ key: 'title', label: 'Title', value: (d: Doc) => d.title ?? '' }] : []),
    ...(def.type === 'Stock Entry' ? [{ key: 'purpose', label: 'Purpose', value: (d: Doc) => d.purpose ?? '' }, { key: 'wh', label: 'Warehouse', value: (d: Doc) => d.wh ?? d.lines?.[0]?.toWh ?? '' }] : []),
    ...(def.type === 'Payment Entry' ? [{ key: 'payType', label: 'Type', value: (d: Doc) => d.payType ?? '' }, { key: 'mode', label: 'Mode', value: (d: Doc) => d.mode ?? '' }] : []),
    ...(def.type === 'Material Request' || def.type === 'Stock Reconciliation' ? [{ key: 'wh', label: 'Warehouse', value: (d: Doc) => d.wh ?? '' }] : []),
    ...(['Quotation', 'Sales Order', 'Sales Invoice'].includes(def.type) ? [{ key: 'stype', label: 'Sale type', value: (d: Doc) => d.stype ?? 'Local' }] : []),
    ...(def.type === 'Purchase Order' ? [{ key: 'ptype', label: 'Purchase type', value: (d: Doc) => d.ptype ?? '' }] : []),
    ...(def.type === 'Advance Invoice' ? [{ key: 'from', label: 'Sales order', render: (d: Doc) => <span className="mono">{d.from}</span>, value: (d: Doc) => d.from ?? '' }, { key: 'pct', label: 'Advance', align: 'r' as const, render: (d: Doc) => `${d.pct}%`, value: (d: Doc) => d.pct ?? 0 }, { key: 'outstanding', label: 'Unpaid', align: 'r' as const, render: (d: Doc) => (d.outstanding ? fmtMoney(d.outstanding, d.cur) : '—'), value: (d: Doc) => d.outstanding ?? 0 }] : []),
    ...(def.type === 'Sales Return Order' || def.type === 'Purchase Return Order' || def.type === 'Purchase Return' ? [{ key: 'inv', label: 'Invoice', render: (d: Doc) => <span className="mono">{d.invoice}</span>, value: (d: Doc) => d.invoice ?? '' }, { key: 'reason', label: 'Reason', value: (d: Doc) => d.reason ?? d.remarks ?? '' }] : []),
    ...(def.type === 'Service Note' ? [{ key: 'tech', label: 'Technician', value: (d: Doc) => d.technician ?? '' }, { key: 'eq', label: 'Equipment', render: (d: Doc) => <span className="mono small">{d.equipment ?? '—'}</span>, value: (d: Doc) => d.equipment ?? '' }] : []),
    ...(def.type === 'Expense Voucher' ? [{ key: 'cat', label: 'Type', value: (d: Doc) => d.category ?? '' }, { key: 'acc', label: 'Expense account', value: (d: Doc) => `${d.expAccount} · ${ACCOUNT[d.expAccount!]?.name}` }, { key: 'payee', label: 'Payee', value: (d: Doc) => d.payee ?? '' }] : []),
    ...(def.type === 'Prepaid Expense' ? [{ key: 'title', label: 'Description', value: (d: Doc) => d.title ?? '' }, { key: 'rel', label: 'Released', render: (d: Doc) => `${d.schedule?.filter((x) => x.je).length}/${d.schedule?.length}`, value: (d: Doc) => d.schedule?.filter((x) => x.je).length ?? 0 }] : []),
    ...(def.type === 'Cash Transfer' ? [{ key: 'ft', label: 'From → to', value: (d: Doc) => `${ACCOUNT[d.account!]?.name} → ${ACCOUNT[d.toAccount!]?.name}` }] : []),
    { key: 'grand', label: 'Amount', align: 'r', render: (d) => fmtMoney(d.grand, d.cur), value: (d) => d.grand },
    ...(def.type === 'Sales Invoice' || def.type === 'Purchase Invoice' ? [{ key: 'outstanding', label: 'Outstanding', align: 'r' as const, render: (d: Doc) => (d.outstanding ? fmtMoney(d.outstanding, d.cur) : '—'), value: (d: Doc) => d.outstanding ?? 0 }, { key: 'due', label: 'Due', render: (d: Doc) => fmtDate(d.due), value: (d: Doc) => d.due ?? '' }] : []),
    ...(def.type === 'Sales Invoice' ? [{ key: 'einv', label: 'E-invoice', render: (d: Doc) => (d.einv ? <Badge>{d.einv.status}</Badge> : <span className="faint">n/a</span>), value: (d: Doc) => d.einv?.status ?? '' }] : []),
    { key: 'status', label: 'Status', render: (d) => <Badge>{d.status}</Badge>, value: (d) => d.status },
  ];
  return (
    <div>
      <PageHeader title={def.title} sub={def.sub} crumbs={[[({ sales: 'Sales & CRM', purchase: 'Purchase', inventory: 'Inventory', finance: 'Finance & Accounting' } as any)[def.module]], [def.title]]}
        actions={<>
          {kind === 'payments' && can('finance', 'write') && <button className="btn" onClick={() => nav('/new/payment-pay')}><Plus size={15} />Pay supplier</button>}
          {kind === 'stock-entries' && can('inventory', 'write') && <><button className="btn" onClick={() => nav('/new/revaluation')}>Revalue</button><button className="btn" onClick={() => nav('/new/conversion')}>Convert</button><button className="btn" onClick={() => nav('/new/consumable-issue')}>Issue consumables</button></>}
          {def.newKind && can(def.module, 'write') && <button className="btn primary" onClick={() => nav(`/new/${def.newKind}`)}><Plus size={15} />{kind === 'payments' ? 'Receive payment' : `New ${def.title.replace(/s$/, '').replace(/ies$/, 'y').toLowerCase()}`}</button>}
        </>} />
      <Card flush>
        <DataTable rows={view} cols={cols} onRow={(d) => nav(`/doc/${d.no}`)} exportName={`${kind}-${scope}`} printable placeholder="Search number, party, item, status…"
          searchKeys={(d) => `${d.no} ${partyName(d)} ${d.status} ${d.title ?? ''} ${d.remarks ?? ''} ${(d.lines ?? []).map((l) => `${l.item} ${ITEM[l.item]?.name ?? ''}`).join(' ')}`}
          toolbar={<><select className="select sm" style={{ width: 200 }} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status"><option value="">All statuses ({rows.length})</option>{statuses.map((x) => <option key={x} value={x}>{x} ({rows.filter((r) => r.status === x).length})</option>)}</select>
            <span className="small muted">{view.length.toLocaleString()} documents{scope !== 'ALL' ? ` · total ${fmtMoney(totals, companyCur(scope), 0)}` : ''}</span></>} />
      </Card>
    </div>
  );
}

const SALES_FLOW = ['Quotation', 'Sales Order', 'Delivery Note', 'Sales Invoice', 'Paid'];
const BUY_FLOW = ['Material Request', 'Request for Quotation', 'Purchase Order', 'Purchase Receipt', 'Purchase Invoice', 'Paid'];
function chain(s: State, d: Doc) {
  const seen = new Map<string, Doc>(); const walk = (x?: Doc) => { if (!x || seen.has(x.no)) return; seen.set(x.no, x); if (x.from) walk(s.idx.get(x.from)); x.links.forEach((n) => walk(s.idx.get(n))); };
  walk(d); d.refs?.forEach((r) => { const x = s.idx.get(r.no); if (x && !seen.has(x.no)) seen.set(x.no, x); });
  return [...seen.values()].filter((x) => x.no !== d.no);
}

export function DocView() {
  const { no } = useParams(); const s = useERP(); const { can, canApprove, allowed, run, confirm, user, custOk, whOk } = useApp(); const nav = useNavigate();
  const d = s.idx.get(no!);
  const [print, setPrint] = useState<false | PrintVariant>(false); const [ret, setRet] = useState(false); const noLines = !!d && !d.lines && !d.je && !d.refs && !d.charges; const [tab, setTab] = useState<'lines' | 'gl' | 'stock' | 'links' | 'files' | 'history'>(noLines ? 'gl' : 'lines');
  const [adv, setAdv] = useState(false); const [rord, setRord] = useState(false); const [exp, setExp] = useState<false | 'commercial' | 'packing'>(false); const [expInfo, setExpInfo] = useState<ExportInfo | undefined>();
  if (!d) { const hl = hrLink(s, no!); return hl ? <Navigate to={hl} replace /> : <div className="card"><Empty title="Document not found" body={`${no} does not exist.`} /></div>; }
  if (!allowed.includes(d.c) || !can(TYPE_MODULE[d.type]) || (d.pt === 'Customer' && !custOk(d.party)) || !whOk(d.wh)) return <div className="card"><Empty icon={<ShieldAlert size={20} />} title="You do not have access to this document" body="It belongs to a company, module, customer or warehouse outside your access." /></div>;
  const w = can(TYPE_MODULE[d.type], 'write'); const cur = d.cur; const base = companyCur(d.c);
  const gl = s.gl.filter((g) => g.vn === d.no); const sle = s.sle.filter((e) => e.vn === d.no); const rel = [...new Map(chain(s, d).map((x) => [x.no, x])).values()];
  const appr = d.approval ? s.approvals.find((a) => a.id === d.approval) : undefined;
  const audit = s.audit.filter((a) => a.ref === d.no);
  const isSale = ['Quotation', 'Sales Order', 'Delivery Note', 'Sales Invoice'].includes(d.type);
  const flow = isSale && rel.some((x) => x.type === 'Service Note') ? null : isSale ? SALES_FLOW : BUY_FLOW.includes(d.type) || d.type === 'Supplier Quotation' ? BUY_FLOW : null;
  const types = new Set([d.type, ...rel.map((x) => x.type)]);
  const inv = [d, ...rel].find((x) => (x.type === 'Sales Invoice' || x.type === 'Purchase Invoice') && !x.isReturn);
  const stepIdx = flow ? Math.max(...flow.map((f, i) => ((f === 'Paid' ? inv && (inv.outstanding ?? 1) <= 0.01 : types.has(f as any) || (f === 'Request for Quotation' && types.has('Supplier Quotation'))) ? i + 1 : 0))) : 0;

  const act = async (title: string, body: React.ReactNode, type: string, p: any, ok: string, go = true) => {
    if (!(await confirm({ title, body, confirm: 'Confirm' }))) return;
    const r = run<Doc>(type, p, ok); if (r && go && (r as any).no) nav(`/doc/${(r as any).no}`);
  };
  const copyLines = (x: Doc) => x.lines!.map((l) => ({ item: l.item, uom: l.uom, cf: l.cf, qty: l.qty, rate: l.rate }));
  const actions: React.ReactNode[] = [];
  if (w) {
    if (d.type === 'Quotation' && d.status === 'Open') {
      actions.push(<button key="so" className="btn primary" onClick={() => nav(`/new/sales-order?from=${d.no}`)}><ArrowRight size={15} />Create sales order</button>);
      actions.push(<button key="lost" className="btn danger" onClick={() => act('Mark quotation as lost?', 'The quotation stays on record with status Lost.', 'cancelDoc', { no: d.no }, `${d.no} marked as lost`, false)}><XCircle size={15} />Mark lost</button>);
    }
    if (d.type === 'Sales Order' && d.status === 'To Deliver and Bill') {
      actions.push(<button key="dn" className="btn primary" onClick={() => act('Deliver this order?', `Stock leaves ${COMPANIES[d.c].short} main warehouse at moving-average cost. Cost of sales and stock post now.`, 'deliveryNote', { c: d.c, d: s.today, customer: d.party, from: d.no, lines: copyLines(d) }, 'Delivery note posted')}><Truck size={15} />Create delivery note</button>);
      actions.push(<button key="si" className="btn" onClick={() => nav(`/new/sales-invoice?from=${d.no}`)}><FileText size={15} />Invoice directly</button>);
      if (!d.links.length) actions.push(<button key="cx" className="btn danger" onClick={() => act('Cancel this sales order?', 'This cannot be undone.', 'cancelDoc', { no: d.no }, `${d.no} cancelled`, false)}><XCircle size={15} />Cancel</button>);
    }
    if (d.type === 'Delivery Note' && d.status === 'To Bill') actions.push(<button key="si" className="btn primary" onClick={() => act('Create the sales invoice?', 'Posts receivable, revenue and output VAT. Stock already left on delivery.', 'salesInvoice', { c: d.c, d: s.today, customer: d.party, from: d.no, lines: copyLines(d) }, 'Sales invoice posted')}><FileText size={15} />Create sales invoice</button>);
    if (d.type === 'Sales Invoice' && !d.isReturn) {
      actions.push(<button key="ret" className="btn" onClick={() => setRet(true)}><Undo2 size={15} />Return / credit note</button>);
      actions.push(<button key="sro" className="btn" onClick={() => setRord(true)}><RotateCcw size={15} />Raise return order</button>);
    }
    if (d.type === 'Sales Order' && d.status !== 'Cancelled' && d.status !== 'Completed') actions.push(<button key="adv" className="btn" onClick={() => setAdv(true)}><Percent size={15} />Advance invoice</button>);
    if (d.type === 'Sales Return Order' && d.status === 'To Receive') actions.push(<button key="rcv" className="btn primary" onClick={() => act('Receive the returned goods?', 'Posts the credit note against the original invoice and puts the stock back at its original cost.', 'receiveSalesReturn', { no: d.no, d: s.today, restock: true }, 'Return received and credit note posted')}><PackageCheck size={15} />Receive return & credit</button>);
    if (d.type === 'Purchase Invoice' && (d.outstanding ?? 0) > 0.01) actions.push(<button key="pret" className="btn" onClick={() => setRord(true)}><Undo2 size={15} />Return to supplier</button>);
    if (d.type === 'Purchase Return Order' && d.status === 'To Dispatch') actions.push(<button key="dsp" className="btn primary" onClick={() => act('Dispatch the goods back to the supplier?', 'Stock leaves at its current cost and the debit note posts against the supplier invoice.', 'dispatchPurchaseReturn', { no: d.no, d: s.today }, 'Goods dispatched and debit note posted')}><Truck size={15} />Dispatch & post debit note</button>);
    if (d.type === 'Service Note' && d.status === 'To Bill') actions.push(<button key="si" className="btn primary" onClick={() => act('Bill this service note?', 'Posts the sales invoice for labour, visits and parts. Parts already left stock on the note.', 'salesInvoice', { c: d.c, d: s.today, customer: d.party, from: d.no, lines: copyLines(d), updateStock: false }, 'Sales invoice posted')}><FileText size={15} />Create sales invoice</button>);
    if (['Sales Order', 'Sales Invoice', 'Delivery Note'].includes(d.type) && !d.isReturn && d.status !== 'Cancelled' && can('finance', 'write')) actions.push(<button key="sx" className="btn" onClick={() => nav(`/new/expense?against=${d.no}`)}><Coins size={15} />Add sales expense</button>);
    if (['Purchase Order', 'Purchase Invoice', 'Purchase Receipt'].includes(d.type) && d.status !== 'Cancelled' && can('finance', 'write')) actions.push(<button key="px" className="btn" onClick={() => nav(`/new/expense?against=${d.no}`)}><Coins size={15} />Add purchase expense</button>);
    if (d.type === 'Material Request' && d.status === 'Pending') {
      actions.push(<button key="rfq" className="btn primary" onClick={() => nav(`/purchase/rfq?mr=${d.no}`)}><Send size={15} />Send RFQ</button>);
      actions.push(<button key="po" className="btn" onClick={() => nav(`/new/purchase-order?from=${d.no}&supplier=${ITEM[d.lines![0].item].supplier}`)}><ArrowRight size={15} />Create purchase order</button>);
    }
    if (d.type === 'Supplier Quotation' && d.status === 'Submitted') actions.push(<button key="po" className="btn primary" onClick={() => nav(`/new/purchase-order?from=${d.no}`)}><ArrowRight size={15} />Create purchase order</button>);
    if (d.type === 'Request for Quotation') actions.push(<button key="cmp" className="btn primary" onClick={() => nav(`/purchase/rfq?id=${d.no}`)}><GitPullRequestArrow size={15} />Compare quotations</button>);
    if (d.type === 'Purchase Order' && d.status === 'To Receive and Bill') {
      actions.push(<button key="pr" className="btn primary" onClick={() => act('Receive these goods?', `Stock is added to ${d.wh} at the order rate converted to ${base}. Batches and serial numbers are created automatically.`, 'purchaseReceipt', { c: d.c, d: s.today, supplier: d.party, from: d.no, lines: copyLines(d) }, 'Purchase receipt posted')}><PackageCheck size={15} />Receive goods</button>);
      if (!d.links.length) actions.push(<button key="cx" className="btn danger" onClick={() => act('Cancel this purchase order?', 'This cannot be undone.', 'cancelDoc', { no: d.no }, `${d.no} cancelled`, false)}><XCircle size={15} />Cancel</button>);
    }
    if (d.type === 'Purchase Receipt' && d.status === 'To Bill') {
      actions.push(<button key="pi" className="btn primary" onClick={() => act('Book the supplier bill?', 'Clears goods received not billed and posts the payable and input VAT.', 'purchaseInvoice', { c: d.c, d: s.today, supplier: d.party, from: d.no, lines: copyLines(d) }, 'Purchase invoice posted')}><Receipt size={15} />Create purchase invoice</button>);
      actions.push(<button key="lc" className="btn" onClick={() => nav(`/new/landed-cost?pr=${d.no}`)}><Plus size={15} />Add landed cost</button>);
    }
  }
  // payments are finance work: gated on finance write access, not sales or purchase access
  if (d.type === 'Prepaid Expense' && can('finance', 'write')) { /* releases are posted from the schedule card */ }
  if ((d.type === 'Sales Invoice' && !d.isReturn || d.type === 'Advance Invoice') && (d.outstanding ?? 0) > 0.01 && can('finance', 'write')) actions.push(<button key="pay" className="btn primary" onClick={() => nav(`/new/payment-receive?inv=${d.no}`)}><Wallet size={15} />Receive payment</button>);
  if (d.type === 'Purchase Invoice' && (d.outstanding ?? 0) > 0.01 && can('finance', 'write')) {
    const direct = canApprove('Payment Request');
    if (direct) actions.push(<button key="pay" className="btn primary" onClick={() => nav(`/new/payment-pay?inv=${d.no}`)}><Wallet size={15} />Pay now</button>);
    actions.push(<button key="preq" className={`btn${direct ? '' : ' primary'}`} onClick={() => nav(`/new/payment-request?inv=${d.no}`)}><Send size={15} />Request payment approval</button>);
  }
  if (appr?.status === 'Returned for Revision' && w) actions.push(<button key="rs" className="btn primary" onClick={() => act('Resubmit for approval?', 'The approver is notified again.', 'resubmit', { docNo: d.no }, 'Resubmitted for approval', false)}><RotateCcw size={15} />Resubmit</button>);
  if (appr?.status === 'Pending' && canApprove(appr.kind)) actions.push(<button key="ap" className="btn primary" onClick={() => nav(`/approvals?id=${appr.id}`)}><GitPullRequestArrow size={15} />Review approval</button>);
  if (d.einv?.status === 'Pending' && can('tax', 'write')) actions.push(<button key="ei" className="btn" onClick={() => nav(d.c === 'SA' ? `/tax/ksa?inv=${d.no}` : `/tax/uae?inv=${d.no}`)}><Send size={15} />Submit e-invoice</button>);
  const printable = ['Quotation', 'Sales Order', 'Delivery Note', 'Sales Invoice', 'Purchase Order', 'Payment Entry', 'Journal Entry', 'Advance Invoice', 'Rebate Note', 'Service Note', 'Purchase Return', 'Expense Voucher', 'Cash Transfer', 'Sales Return Order', 'Purchase Return Order'].includes(d.type);
  if (printable) actions.push(<button key="print" className="btn" onClick={() => setPrint('standard')}><Printer size={15} />Print / PDF</button>);
  if (d.type === 'Quotation' || d.type === 'Sales Order') actions.push(<button key="pf" className="btn" onClick={() => setPrint('proforma')}><FileText size={15} />Pro forma</button>);
  if ((d.type === 'Sales Invoice' && !d.isReturn) || d.type === 'Delivery Note') actions.push(<button key="ci" className="btn" onClick={() => setExp('commercial')}><Globe size={15} />Commercial invoice</button>);
  if (d.type === 'Delivery Note' || (d.type === 'Sales Invoice' && !d.isReturn)) actions.push(<button key="pk" className="btn" onClick={() => setExp('packing')}><Package size={15} />Packing list</button>);

  const listKey = listFor(d);
  return (
    <div>
      <PageHeader title={<span className="row" style={{ gap: 10 }}><span className="mono" style={{ fontSize: 19 }}>{d.no}</span><Badge>{d.status}</Badge>{d.einv && <Badge t={d.einv.status === 'Pending' ? 'warning' : 'success'}>E-invoice: {d.einv.status}</Badge>}</span>}
        crumbs={[[d.isReturn ? 'Sales Returns' : (listKey && LISTS[listKey]?.title) || d.type, listKey ? `/list/${listKey}` : undefined], [d.no]]}
        sub={<>{d.isReturn ? 'Credit note' : d.type} · <CoTag c={d.c} /> {COMPANIES[d.c].name} · {fmtDate(d.d)}{d.party && <> · {d.pt === 'Customer' ? <Link to={`/sales/customers/${d.party}`}>{partyName(d)}</Link> : <Link to={`/purchase/suppliers/${d.party}`}>{partyName(d)}</Link>}</>}</>}
        actions={actions} />
      {flow && <Steps steps={flow.map((f) => [f === 'Request for Quotation' ? 'RFQ' : f, (d.type === f && !d.isReturn ? d.no : rel.find((x) => x.type === f && !x.isReturn)?.no)])} current={Math.min(stepIdx, flow.length)} />}
      {appr && <div className={`callout ${appr.status === 'Pending' ? 'warning' : appr.status === 'Approved' ? 'success' : 'danger'} mb-16`}><GitPullRequestArrow size={16} /><div><b>{appr.kind} approval {appr.id}: {appr.status}</b> · {appr.reason}{appr.history.length > 1 && <> · last action by {appr.history[appr.history.length - 1].user}{appr.history[appr.history.length - 1].comment ? `: “${appr.history[appr.history.length - 1].comment}”` : ''}</>}</div></div>}
      <div className="grid g4 mb-16">
        <div className="card" style={{ padding: 14 }}><div className="xs muted">{d.type === 'Journal Entry' ? 'Total debit' : 'Grand total'}</div><div style={{ fontSize: 19, fontWeight: 700 }} className="num">{fmtMoney(d.grand, cur)}</div>{cur !== base && <div className="xs muted">≈ {fmtMoney(d.grand * d.ex, base)} at {d.ex.toFixed(4)}</div>}</div>
        {d.refs ? (() => { const al = d.refs.reduce((a, r) => a + r.amount, 0); return <div className="card" style={{ padding: 14 }}><div className="xs muted">Allocated · unallocated</div><div style={{ fontSize: 15, fontWeight: 650 }} className="num">{fmtMoney(al, cur)} · {fmtMoney(Math.max(0, d.grand - al), cur)}</div></div>; })() : <div className="card" style={{ padding: 14 }}><div className="xs muted">Net · VAT</div><div style={{ fontSize: 15, fontWeight: 650 }} className="num">{fmtMoney(d.net, cur)} · {fmtMoney(d.tax, cur)}</div></div>}
        <div className="card" style={{ padding: 14 }}><div className="xs muted">{d.outstanding != null ? 'Outstanding' : d.due ? 'Due / expected' : 'Owner'}</div><div style={{ fontSize: 15, fontWeight: 650 }} className={`num ${(d.outstanding ?? 0) > 0 && d.due! < s.today ? 'neg' : ''}`}>{d.outstanding != null ? fmtMoney(d.outstanding, cur) : d.due ? fmtDate(d.due) : d.owner}</div>{d.due && d.outstanding != null && <div className="xs muted">Due {fmtDate(d.due)}</div>}</div>
        <div className="card" style={{ padding: 14 }}><div className="xs muted">Details</div><div className="small">{[d.wh && `Warehouse: ${d.wh}`, d.cc && `Cost centre: ${ccName(d.cc)}`, d.sp && `Salesperson: ${SALES_PERSONS[d.sp]?.name}`, d.mode && `Mode: ${d.mode}${d.ref ? ' · ' + d.ref : ''}`, d.account && `Account: ${ACCOUNT[d.account]?.name}`, d.purpose && `Purpose: ${d.purpose}`, d.reason && `Reason: ${d.reason}`, d.title, d.validTill && `Valid till ${fmtDate(d.validTill)}`, d.leadDays && `Lead time ${d.leadDays} days`].filter(Boolean).slice(0, 3).join(' · ') || `Created by ${d.owner}`}</div></div>
      </div>
      {d.remarks && <div className="callout neutral mb-16">{d.remarks}</div>}
      <DocExtra d={d} />
      {d.impVat && <div className="callout neutral mb-16"><span><b>Import VAT · {d.impVat.mode.toLowerCase()}:</b> {fmtMoney(d.impVat.vat, companyCur(d.c), 2)} on {fmtMoney(d.impVat.base, companyCur(d.c), 2)}. {d.impVat.mode === 'Reverse charge' ? 'Self-assessed: declared as output VAT and recovered as input VAT in the same return.' : 'Paid to customs at clearance and recovered as input VAT.'}</span></div>}
      <div className="tabs" role="tablist">
        {([...(noLines ? [] : [['lines', d.je ? 'Journal lines' : d.refs ? 'Allocations' : 'Items']]), ['gl', `Accounting (${gl.length})`], ['stock', `Stock ledger (${sle.length})`], ['links', `Linked documents (${rel.length})`], ['files', `Attachments (${(s.attachments[d.no] ?? []).length})`], ['history', 'History']] as [typeof tab, string][]).map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      <Card flush>
        {tab === 'lines' && d.lines && <div className="table-wrap"><table className="t"><thead><tr><th>Item</th><th className="r">Qty</th><th>UOM</th><th className="r">Rate</th><th className="r">Amount</th>{d.lines.some((l) => l.valRate != null) && <th className="r">Unit cost ({base})</th>}{d.type === 'Stock Reconciliation' && <><th className="r">Counted</th><th className="r">Difference</th></>}<th>Warehouse</th><th>Batch / serial</th></tr></thead>
          <tbody>{d.lines.map((l, i) => <tr key={i}><td><Link to={`/inventory/items/${l.item}`}><span className="mono">{l.item}</span></Link> · {ITEM[l.item]?.name}</td><td className="r num">{fmtNum(l.qty, l.qty % 1 ? 2 : 0)}</td><td>{l.uom}{l.cf !== 1 ? ` (×${l.cf})` : ''}</td><td className="r num">{fmtNum(l.rate)}</td><td className="r num">{fmtNum(l.amount)}</td>
            {d.lines!.some((x) => x.valRate != null) && <td className="r num">{l.valRate != null ? fmtNum(l.valRate) : ''}{l.landed ? <div className="xs muted">+ landed {fmtNum(l.landed)}</div> : null}</td>}
            {d.type === 'Stock Reconciliation' && <><td className="r num">{l.counted}</td><td className={`r num ${l.diff! > 0 ? 'pos' : 'neg'}`}>{l.diff! > 0 ? '+' : ''}{l.diff}</td></>}
            <td className="small">{l.wh}{l.toWh ? ` → ${l.toWh}` : ''}</td><td className="xs mono" style={{ maxWidth: 260 }}>{l.batches?.map((b) => `${b.b} (${b.qty})`).join(', ')}{l.serials?.length ? `${l.serials.slice(0, 3).join(', ')}${l.serials.length > 3 ? ` +${l.serials.length - 3} more` : ''}` : ''}</td></tr>)}</tbody></table></div>}
        {tab === 'lines' && d.je && <div className="table-wrap"><table className="t"><thead><tr><th>Account</th><th>Party</th><th className="r">Debit</th><th className="r">Credit</th></tr></thead><tbody>{d.je.map((l, i) => <tr key={i}><td>{l.a} · {ACCOUNT[l.a]?.name}</td><td>{l.party ? CUSTOMER[l.party]?.name ?? SUPPLIER[l.party]?.name : ''}</td><td className="r num">{l.dr ? fmtNum(l.dr) : ''}</td><td className="r num">{l.cr ? fmtNum(l.cr) : ''}</td></tr>)}
          <tr className="total"><td colSpan={2}>Total {d.posted ? <Badge t="success">Posted</Badge> : <Badge t="warning">Not posted yet</Badge>}</td><td className="r num">{fmtNum(d.je.reduce((a, l) => a + l.dr, 0))}</td><td className="r num">{fmtNum(d.je.reduce((a, l) => a + l.cr, 0))}</td></tr></tbody></table></div>}
        {tab === 'lines' && d.refs && <div className="table-wrap"><table className="t"><thead><tr><th>Invoice</th><th className="r">Allocated</th></tr></thead><tbody>{d.refs.map((r) => <tr key={r.no} className="click" onClick={() => nav(`/doc/${r.no}`)}><td className="mono link">{r.no}</td><td className="r num">{fmtMoney(r.amount, cur)}</td></tr>)}{!d.refs.length && <tr><td colSpan={2} className="muted">Unallocated (advance)</td></tr>}</tbody></table></div>}
        {tab === 'lines' && d.charges && <div className="table-wrap"><table className="t"><thead><tr><th>Charge</th><th className="r">Amount</th></tr></thead><tbody>{d.charges.map((x, i) => <tr key={i}><td>{x.desc}</td><td className="r num">{fmtMoney(x.amount, cur)}</td></tr>)}</tbody></table></div>}
        {tab === 'gl' && (gl.length ? <div className="table-wrap"><table className="t"><thead><tr><th>Date</th><th>Account</th><th>Party</th><th className="r">Debit ({base})</th><th className="r">Credit ({base})</th></tr></thead><tbody>{gl.map((g) => <tr key={g.id}><td>{fmtDate(g.d)}</td><td><Link to={`/finance/ledger?account=${g.a}&company=${g.c}`}>{g.a} · {ACCOUNT[g.a]?.name}</Link></td><td>{g.party ? CUSTOMER[g.party]?.name ?? SUPPLIER[g.party]?.name : ''}</td><td className="r num">{g.dr ? fmtNum(g.dr) : ''}</td><td className="r num">{g.cr ? fmtNum(g.cr) : ''}</td></tr>)}
          <tr className="total"><td colSpan={3}>Total <Badge t="success">Balanced</Badge></td><td className="r num">{fmtNum(gl.reduce((a, g) => a + g.dr, 0))}</td><td className="r num">{fmtNum(gl.reduce((a, g) => a + g.cr, 0))}</td></tr></tbody></table></div>
          : <Empty title="No accounting entries" body={d.type === 'Quotation' || d.type === 'Sales Order' || d.type === 'Purchase Order' || d.type === 'Material Request' ? 'This document is a commitment and does not post to the ledger.' : d.status === 'Pending Approval' || d.status === 'Draft' ? 'It posts once it is approved.' : undefined} />)}
        {tab === 'stock' && (sle.length ? <div className="table-wrap"><table className="t"><thead><tr><th>Item</th><th>Warehouse</th><th className="r">Qty</th><th className="r">Rate</th><th className="r">Value</th><th className="r">Balance qty</th><th>Batch</th></tr></thead><tbody>{sle.map((e) => <tr key={e.id}><td className="mono">{e.item}</td><td>{e.wh}</td><td className={`r num ${e.qty < 0 ? 'neg' : 'pos'}`}>{e.qty > 0 ? '+' : ''}{e.qty}</td><td className="r num">{fmtNum(e.rate)}</td><td className="r num">{fmtNum(e.val)}</td><td className="r num">{e.balQty}</td><td className="xs mono">{e.batch}</td></tr>)}</tbody></table></div> : <Empty title="No stock movement" />)}
        {tab === 'links' && (rel.length ? rel.map((x) => <div key={x.no} className="list-row click" onClick={() => nav(`/doc/${x.no}`)}><span className="mono" style={{ width: 170 }}>{x.no}</span><span className="grow">{x.isReturn ? 'Credit note' : x.type}</span><span className="small muted">{fmtDate(x.d)}</span><Badge>{x.status}</Badge><span className="num" style={{ width: 130, textAlign: 'right' }}>{fmtMoney(x.grand, x.cur)}</span></div>) : <Empty title="No linked documents" />)}
        {tab === 'files' && <Attachments d={d} write={w || can('finance', 'write')} />}
        {tab === 'history' && <div className="card-b"><div className="timeline">
          <div className="ti"><span className="td" /><div><b>Created</b> by {d.owner}<div className="xs muted">{fmtDate(d.created ?? d.d)}</div></div></div>
          {appr?.history.map((h, i) => <div key={i} className="ti"><span className="td" style={{ background: /Reject/.test(h.action) ? 'var(--danger)' : /Approve/.test(h.action) ? 'var(--success)' : undefined }} /><div><b>{h.action}</b> by {h.user}{h.comment && <div className="small muted">“{h.comment}”</div>}<div className="xs muted">{fmtDate(h.at)}</div></div></div>)}
          {audit.map((a, i) => <div key={'a' + i} className="ti"><span className="td" /><div><b>{a.action}</b> by {a.user}<div className="xs muted">{fmtDate(a.at)}</div></div></div>)}
          {d.einv?.steps && <div className="ti"><span className="td" style={{ background: 'var(--success)' }} /><div><b>E-invoice {d.einv.status.toLowerCase()}</b> <Sim /><div className="xs muted">{fmtDate(d.einv.at)} · ID {d.einv.id}</div></div></div>}
        </div></div>}
      </Card>
      {print && <PrintDoc d={d} variant={print} exp={expInfo} onClose={() => { setPrint(false); setExpInfo(undefined); }} />}
      {ret && <ReturnModal d={d} onClose={() => setRet(false)} />}
      {adv && <AdvanceModal d={d} onClose={() => setAdv(false)} />}
      {rord && <ReturnOrderModal d={d} onClose={() => setRord(false)} />}
      {exp && <ExportModal d={d} kind={exp} onClose={() => setExp(false)} onPreview={(x) => { setExpInfo(x); setPrint(exp); setExp(false); }} />}
    </div>
  );
}

function ReturnModal({ d, onClose }: { d: Doc; onClose: () => void }) {
  const s = useERP(); const { run } = useApp(); const nav = useNavigate();
  const returned = (item: string) => s.docs.filter((x) => x.isReturn && x.returnAgainst === d.no).reduce((a, x) => a + (x.lines!.find((l) => l.item === item)?.qty ?? 0), 0);
  const [qty, setQty] = useState<Record<string, number>>({}); const [restock, setRestock] = useState(true); const [reason, setReason] = useState('Customer return');
  const [mode, setMode] = useState<'return' | 'debit'>('return'); const [amt, setAmt] = useState<number | ''>('');
  const lines = d.lines!.filter((l) => (qty[l.item] ?? 0) > 0).map((l) => ({ item: l.item, uom: l.uom, cf: l.cf, qty: qty[l.item], rate: l.rate }));
  const save = () => {
    if (mode === 'debit') {
      const r = run<Doc>('salesInvoice', { c: d.c, d: s.today, customer: d.party, debitAgainst: d.no, lines: [{ item: d.lines![0].item, uom: d.lines![0].uom, cf: d.lines![0].cf, qty: 1, rate: Number(amt) }], remarks: `Debit note against ${d.no}: ${reason}` }, (x) => `Debit note ${x.no} posted`);
      if (r) { onClose(); nav(`/doc/${r.no}`); } return;
    }
    const r = run<Doc>('salesInvoice', { c: d.c, d: s.today, customer: d.party, isReturn: true, returnAgainst: d.no, updateStock: restock, lines, remarks: reason }, (x) => `Credit note ${x.no} posted`);
    if (r) { onClose(); nav(`/doc/${r.no}`); }
  };
  return (
    <Modal title={`Adjust ${d.no}`} onClose={onClose} size="mid" footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={mode === 'return' ? !lines.length : !(Number(amt) > 0)} onClick={save}>Post {mode === 'return' ? 'credit note' : 'debit note'}</button></>}>
      <div className="seg mb-16"><button className={mode === 'return' ? 'on' : ''} onClick={() => setMode('return')}>Return / credit note</button><button className={mode === 'debit' ? 'on' : ''} onClick={() => setMode('debit')}>Debit note (extra charge)</button></div>
      {mode === 'return' ? <>
        <table className="t"><thead><tr><th>Item</th><th className="r">Invoiced</th><th className="r">Already returned</th><th className="r">Return qty</th></tr></thead><tbody>
          {d.lines!.map((l) => { const max = l.qty - returned(l.item); return <tr key={l.item}><td>{ITEM[l.item].name}</td><td className="r num">{l.qty}</td><td className="r num">{returned(l.item)}</td><td className="r"><input className="input sm num" style={{ width: 90, textAlign: 'right' }} type="number" min={0} max={max} value={qty[l.item] ?? ''} onChange={(e) => setQty({ ...qty, [l.item]: Math.min(max, Math.max(0, Number(e.target.value))) })} aria-label={`Return quantity ${l.item}`} /></td></tr>; })}
        </tbody></table>
        <div className="grid g2 mt-16"><Field label="Reason"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></Field><Field label="Stock"><label className="check" style={{ height: 34 }}><input type="checkbox" checked={restock} onChange={(e) => setRestock(e.target.checked)} />Return goods to warehouse</label></Field></div>
      </> : <div className="grid g2"><Field label={`Additional amount (${d.cur}, before VAT)`}><input className="input num" type="number" min={0} value={amt} onChange={(e) => setAmt(e.target.value === '' ? '' : Number(e.target.value))} /></Field><Field label="Reason"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Installation charge" /></Field></div>}
      <p className="small muted">{mode === 'return' ? 'The credit note reduces the invoice outstanding and reverses revenue and VAT. Returned stock goes back at its original cost.' : 'The debit note is a new invoice linked to the original, with VAT, and no stock movement.'}</p>
    </Modal>
  );
}

/** Fields hashed for the ZATCA stamp: what the invoice says, in a fixed order. */
const canon = (d: Doc) => JSON.stringify([d.no, d.d, COMPANIES[d.c].taxId, d.party, (d.lines ?? []).map((l) => [l.item, l.qty, l.rate, l.amount]), d.net, d.tax, d.grand, d.cur]);
export type PrintVariant = 'standard' | 'proforma' | 'commercial' | 'packing';
export function PrintDoc({ d, onClose, fmt, variant = 'standard', exp }: { d: Doc; onClose: () => void; fmt?: PrintFormat; variant?: PrintVariant; exp?: ExportInfo }) {
  const s = useERP(); const f = fmt ?? printFormat(s, d.c);
  const co = COMPANIES[d.c]; const isInv = d.type === 'Sales Invoice' && variant === 'standard'; const ksa = f.arabic && isInv; const zatca = d.c === 'SA' && isInv; const showQr = isInv && (zatca || !!f.showQr);
  useEffect(() => { document.body.classList.add('print-modal'); return () => document.body.classList.remove('print-modal'); }, []);
  const [stamp, setStamp] = useState<Stamp | null>(null); const [icv, setIcv] = useState(0);
  useEffect(() => {
    if (!zatca) return; let live = true;
    const chain = s.docs.filter((x) => x.c === 'SA' && x.type === 'Sales Invoice'); const i = chain.indexOf(d); setIcv(i + 1);
    zatcaStamp([co.name, co.taxId.replace(/\D/g, ''), `${d.d}T10:00:00Z`, d.grand.toFixed(2), d.tax.toFixed(2)], canon(d), i > 0 ? canon(chain[i - 1]) : undefined).then((x) => live && setStamp(x)).catch(() => live && setStamp(null));
    return () => { live = false; };
  }, [d.no, zatca]);
  const title = variant === 'proforma' ? 'Pro Forma Invoice' : variant === 'commercial' ? 'Commercial Invoice' : variant === 'packing' ? 'Packing List' : isInv ? (d.isReturn ? 'Tax Credit Note' : zatca && CUSTOMER[d.party!]?.group === 'Walk-in' ? 'Simplified Tax Invoice' : 'Tax Invoice') : d.type === 'Advance Invoice' ? 'Advance Payment Invoice' : d.type === 'Rebate Note' ? 'Rebate Credit Note' : d.type === 'Purchase Return' ? 'Debit Note' : d.type === 'Service Note' ? 'Service Completion Note' : d.type;
  const pk = (d.lines ?? []).filter((l) => !ITEM[l.item]?.service).map((l) => { const p = packOf(l); return { l, ...p, pkgs: exp?.pkgs[l.item] ?? p.pkgs }; });
  const advTotal = (d.adv ?? []).reduce((a, x) => a + x.net + x.tax, 0);
  const titleAr = isInv ? (d.isReturn ? 'إشعار دائن ضريبي' : zatca && CUSTOMER[d.party!]?.group === 'Walk-in' ? 'فاتورة ضريبية مبسطة' : 'فاتورة ضريبية') : '';
  const qr = stamp?.qr ?? (showQr ? tlv([co.name, co.taxId.replace(/\D/g, ''), `${d.d}T10:00:00Z`, d.grand.toFixed(2), d.tax.toFixed(2)]) : '');
  const party = d.party ? (d.pt === 'Supplier' ? SUPPLIER[d.party] : CUSTOMER[d.party]) : undefined;
  return createPortal(
    <div className="overlay print-root" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal wide">
        <div className="modal-h no-print"><h3>Print preview · {d.no}</h3><button className="btn primary" onClick={() => window.print()}><Printer size={15} />Print / Save as PDF</button><button className="btn" onClick={onClose}>Close</button></div>
        <div className="modal-b">
          <div className="doc-paper">
            <div className="row between" style={{ alignItems: 'flex-start' }}>
              <div><img src={import.meta.env.BASE_URL + 'brand/lifetime-fitness-logo-print.png'} alt="Lifetime Fitness" style={{ height: 46, width: 'auto', display: 'block', marginBottom: 12 }} /><div style={{ fontSize: 17, fontWeight: 800 }}>{co.name}</div>{ksa && <div className="ar" style={{ fontSize: 15, fontWeight: 700 }}>{co.nameAr}</div>}<div style={{ color: '#475569', marginTop: 4 }}>{co.address}<br />{co.taxIdLabel}: {co.taxId} · {co.phone}</div></div>
              <div style={{ textAlign: 'right' }}><div style={{ fontSize: 20, fontWeight: 800, color: f.accent }}>{title}</div>{titleAr && <div className="ar" style={{ fontSize: 16, fontWeight: 700 }}>{titleAr}</div>}<div className="mono" style={{ marginTop: 4 }}>{variant === 'proforma' ? `PF-${d.no}` : d.no}</div><div><bdi>Date{ksa && <> / <span className="ar">التاريخ</span></>}:</bdi> <bdi>{fmtDate(d.d)}</bdi></div>{d.due && <div><bdi>Due{ksa && <> / <span className="ar">الاستحقاق</span></>}:</bdi> <bdi>{fmtDate(d.due)}</bdi></div>}</div>
            </div>
            <div className="grid g2" style={{ marginTop: 22, gap: 20 }}>
              <div style={{ border: '1px solid #e2e8f0', borderRadius: 8, padding: 12 }}><div style={{ fontSize: 11, color: '#64748b', fontWeight: 600 }}>{d.pt === 'Supplier' ? 'SUPPLIER' : 'BILL TO'} {ksa && <span className="ar">العميل</span>}</div><b>{partyName(d) || '—'}</b><div style={{ color: '#475569' }}>{(party as any)?.city ?? (party as any)?.country}{(party as any)?.email ? ` · ${(party as any).email}` : ''}</div>{d.pt === 'Customer' && CUSTOMER[d.party!]?.group !== 'Walk-in' && <div style={{ color: '#475569' }}>{co.taxIdLabel}: {CUSTOMER[d.party!]?.taxId ?? 'Not registered'}</div>}</div>
              <div style={{ border: '1px solid #e2e8f0', borderRadius: 8, padding: 12 }}><div style={{ fontSize: 11, color: '#64748b', fontWeight: 600 }}>REFERENCE</div>{d.from && <div>Against: {d.from}</div>}{d.returnAgainst && <div>Original invoice: {d.returnAgainst}</div>}{d.invoice && <div>Invoice: {d.invoice}</div>}<div>Currency: {d.cur}</div>{d.technician && <div>Technician: {d.technician}{d.equipment ? ` · S/N ${d.equipment}` : ''}</div>}{exp && <><div>{variant === 'commercial' && <>Incoterm: {exp.incoterm} · </>}Loading: {exp.pol}{exp.pod ? ` · Discharge: ${exp.pod}` : ''}</div>{exp.consignee && <div>Consignee: {exp.consignee}</div>}<div>Marks: {exp.marks}</div></>}
                {d.custom && Object.entries(d.custom).filter(([, v]) => v).map(([k, v]) => <div key={k}>{s.customFields.find((x) => x.id === k)?.label ?? k}: {v}</div>)}{d.einv && <div>E-invoice: {d.einv.status}{d.einv.id ? ` · ${d.einv.id.slice(0, 18)}…` : ''}</div>}</div>
            </div>
            {variant === 'packing' && <table style={{ marginTop: 20 }}><thead><tr><th>#</th><th>Description</th><th className="r">Qty</th><th className="r">Packages</th><th className="r">Gross weight (kg)</th></tr></thead>
              <tbody>{pk.map((x, i) => <tr key={i}><td>{i + 1}</td><td>{x.it?.name}<div style={{ color: '#64748b', fontSize: 11 }}>{x.l.item}{x.l.serials?.length ? ` · S/N ${x.l.serials.join(', ')}` : ''}</div></td><td className="r">{x.l.qty} {x.l.uom}</td><td className="r">{x.pkgs}</td><td className="r">{fmtNum(x.kg)}</td></tr>)}
                <tr><td /><td><b>Total</b></td><td /><td className="r"><b>{pk.reduce((a, x) => a + x.pkgs, 0)}</b></td><td className="r"><b>{fmtNum(pk.reduce((a, x) => a + x.kg, 0))}</b></td></tr></tbody></table>}
            {variant === 'commercial' && <table style={{ marginTop: 20 }}><thead><tr><th>#</th><th>Description</th><th>HS code</th><th>Origin</th><th className="r">Qty</th><th className="r">Unit price</th><th className="r">Amount</th></tr></thead>
              <tbody>{(d.lines ?? []).map((l, i) => { const it = ITEM[l.item]; return <tr key={i}><td>{i + 1}</td><td>{it?.name}<div style={{ color: '#64748b', fontSize: 11 }}>{l.item}</div></td><td>{it ? HS_CODE[it.category] : ''}</td><td>{it?.service ? '—' : SUPPLIER[it?.supplier]?.country ?? ''}</td><td className="r">{l.qty} {l.uom}</td><td className="r">{fmtNum(l.rate)}</td><td className="r">{fmtNum(l.amount)}</td></tr>; })}</tbody></table>}
            {variant === 'commercial' && <div style={{ marginTop: 8, fontSize: 11, color: '#475569' }}>Packages: {pk.reduce((a, x) => a + x.pkgs, 0)} · Gross weight: {fmtNum(pk.reduce((a, x) => a + x.kg, 0))} kg · We certify that this invoice is true and correct and that the goods are of the origin shown.</div>}
            {d.lines && (variant === 'standard' || variant === 'proforma') && <table style={{ marginTop: 20 }}><thead><tr><th>#</th><th>Description {ksa && <span className="ar">الوصف</span>}</th><th className="r">Qty</th><th className="r">Rate</th><th className="r">Net</th><th className="r">VAT %</th><th className="r">VAT</th><th className="r">Total</th></tr></thead>
              <tbody>{d.lines.map((l, i) => { const vr = d.net ? (d.tax / d.net) * 100 : 0; const v = r2((l.amount * vr) / 100); return <tr key={i}><td>{i + 1}</td><td>{ITEM[l.item]?.name}<div style={{ color: '#64748b', fontSize: 11 }}>{l.item}{l.serials?.length ? ` · S/N ${l.serials.slice(0, 2).join(', ')}${l.serials.length > 2 ? '…' : ''}` : ''}{l.batches?.length ? ` · Batch ${l.batches[0].b}` : ''}</div></td><td className="r">{l.qty} {l.uom}</td><td className="r">{fmtNum(l.rate)}</td><td className="r">{fmtNum(l.amount)}</td><td className="r">{vr.toFixed(0)}</td><td className="r">{fmtNum(v)}</td><td className="r">{fmtNum(l.amount + v)}</td></tr>; })}</tbody></table>}
            {d.je && <table style={{ marginTop: 20 }}><thead><tr><th>Account</th><th className="r">Debit</th><th className="r">Credit</th></tr></thead><tbody>{d.je.map((l, i) => <tr key={i}><td>{l.a} · {ACCOUNT[l.a]?.name}</td><td className="r">{l.dr ? fmtNum(l.dr) : ''}</td><td className="r">{l.cr ? fmtNum(l.cr) : ''}</td></tr>)}</tbody></table>}
            {d.refs && <table style={{ marginTop: 20 }}><thead><tr><th>Allocated to</th><th className="r">Amount</th></tr></thead><tbody>{d.refs.map((r) => <tr key={r.no}><td>{r.no}</td><td className="r">{fmtNum(r.amount)}</td></tr>)}</tbody></table>}
            <div className="row" style={{ marginTop: 18, alignItems: 'flex-start', gap: 20 }}>
              <div className="grow">{showQr && <div className="row" style={{ alignItems: 'flex-start', gap: 12 }}><div style={{ width: 132, height: 132, flexShrink: 0 }} dangerouslySetInnerHTML={{ __html: qrSvg(qr) }} /><div style={{ fontSize: 11, color: '#475569' }}>
                {zatca ? <>ZATCA QR (TLV, Base64): seller, VAT number, time, total, VAT, invoice hash, ECDSA signature and public key.{stamp && <><div style={{ marginTop: 4 }}>Invoice counter (ICV) {icv} · Invoice hash <span className="mono">{stamp.hash.slice(0, 16)}…</span> · Previous invoice hash <span className="mono">{stamp.pih.slice(0, 16)}…</span> · Signature {stamp.verified ? 'verified' : 'not verified'}</div><div style={{ marginTop: 4 }}>Signed with a demo key created in this browser. The live system signs with the certificate ZATCA issues at onboarding.</div></>}</> : <>E-invoice QR (TLV, Base64): seller, tax number, time, total and VAT.</>}
                <div className="mono" style={{ wordBreak: 'break-all', fontSize: 8.5, marginTop: 6 }}>{qr}</div></div></div>}</div>
              {variant !== 'packing' && <table style={{ width: 280 }}><tbody>
                <tr><td>Total excluding VAT {ksa && <span className="ar">الإجمالي غير شامل الضريبة</span>}</td><td className="r">{fmtNum(d.net)}</td></tr>
                <tr><td>VAT {ksa && <span className="ar">ضريبة القيمة المضافة</span>}</td><td className="r">{fmtNum(d.tax)}</td></tr>
                <tr><td><b>Total {d.cur}</b> {ksa && <span className="ar">الإجمالي</span>}</td><td className="r"><b>{fmtNum(d.grand)}</b></td></tr>
                {advTotal > 0 && variant === 'standard' && <><tr><td>Less advance invoiced {d.adv!.map((x) => x.no).join(', ')}</td><td className="r">−{fmtNum(advTotal)}</td></tr><tr><td><b>Balance due {d.cur}</b></td><td className="r"><b>{fmtNum(d.grand - advTotal)}</b></td></tr></>}
              </tbody></table>}
            </div>
            {isInv && (f.terms || f.bankDetails) && <div className="grid g2" style={{ marginTop: 18, gap: 20, fontSize: 11, color: '#475569' }}>{f.terms ? <div><div style={{ fontSize: 10.5, color: '#64748b', fontWeight: 600 }}>TERMS AND CONDITIONS {ksa && <span className="ar">الشروط والأحكام</span>}</div>{f.terms}</div> : <div />}{f.bankDetails ? <div><div style={{ fontSize: 10.5, color: '#64748b', fontWeight: 600 }}>PAYMENT DETAILS {ksa && <span className="ar">بيانات الدفع</span>}</div>{f.bankDetails}</div> : <div />}</div>}
            <div style={{ marginTop: 28, paddingTop: 10, borderTop: '1px solid #e2e8f0', fontSize: 10.5, color: '#94a3b8' }}>{variant === 'proforma' && <div style={{ color: '#475569', marginBottom: 4 }}>This pro forma invoice is a quotation for advance payment or import clearance. It is not a tax invoice and does not create a receivable.</div>}{f.footer ? <span style={{ color: '#475569' }}>{f.footer} · </span> : null}{co.bank} · {co.email} · Demonstration document generated by {BRAND.product} with fictional data. Not a valid tax document.</div>
          </div>
        </div>
      </div>
    </div>, document.body);
}
