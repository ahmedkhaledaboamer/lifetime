import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, PlayCircle } from 'lucide-react';
import { useApp } from '../app/context';
import { useERP } from '../engine/store';
import { CUSTOMERS, SUPPLIERS, ITEMS, ModuleKey, ApprovalKind } from '../data/masters';
import { fmtDate } from '../lib/format';
import { TYPE_MODULE } from '../lib/doclists';
import { Modal } from '../components/ui';

/** Short guided flows for presenting the demo. Each is shown only to roles that can complete it. */
const TOUR: { title: string; steps: string[]; to: string; m: ModuleKey; approve?: ApprovalKind }[] = [
  { title: 'Quote to cash', m: 'sales', to: '/list/quotations', steps: ['Open a quotation and convert it to a sales order', 'Deliver it from the warehouse (stock and cost of sales post)', 'Invoice it, then record the customer receipt'] },
  { title: 'Credit control', m: 'approvals', approve: 'Sales Order', to: '/approvals', steps: ['A sales order over the credit limit waits for approval', 'Approve, reject or return it with a comment', 'The order is released for delivery on approval'] },
  { title: 'Procure to pay', m: 'purchase', to: '/purchase/rfq', steps: ['Compare three supplier quotations side by side', 'Create the purchase order from the best quote', 'Receive goods, add landed cost, book the bill'] },
  { title: 'Saudi e-invoice', m: 'tax', to: '/tax/ksa', steps: ['Pick a pending KSA invoice', 'Run the clearance simulation', 'Print the bilingual invoice with its ZATCA QR'] },
  { title: 'Month-end', m: 'finance', to: '/finance/periods', steps: ['Revalue foreign currency payables', 'Review the trial balance', 'Close the period to freeze postings'] },
  { title: 'Group reporting', m: 'finance', to: '/reports/consolidated', steps: ['Switch the company selector', 'See balance sheet and P&L per company', 'Consolidate in AED with inter-company eliminated'] },
];

export function GuidedTours({ onClose }: { onClose: () => void }) {
  const s = useERP(); const { can, canApprove, allowed } = useApp();
  const tours = TOUR.filter((t) => can(t.m) && (!t.approve || canApprove(t.approve)) && (t.to !== '/reports/consolidated' || allowed.length > 1));
  const docs = s.docs.filter((d) => allowed.includes(d.c) && can(TYPE_MODULE[d.type])).length;
  return (
    <Modal title="Guided tours" size="wide" onClose={onClose} footer={<button className="btn" onClick={onClose}>Close</button>}>
      <p className="small muted" style={{ marginTop: 0 }}>Short flows that each open the right screen with live data. Only the flows your role can complete are listed.</p>
      <div className="grid g2" style={{ gap: 12 }}>
        {tours.map((t, i) => (
          <Link key={t.title} to={t.to} onClick={onClose} className="card" style={{ padding: 14, textDecoration: 'none', color: 'inherit', boxShadow: 'none' }}>
            <div className="row"><PlayCircle size={17} style={{ color: 'var(--primary)' }} /><b className="grow">{i + 1}. {t.title}</b><ArrowRight size={14} className="faint" /></div>
            <ol className="small muted" style={{ margin: '8px 0 0', paddingLeft: 18, lineHeight: 1.6 }}>{t.steps.map((x) => <li key={x}>{x}</li>)}</ol>
          </Link>
        ))}
      </div>
      <div className="callout neutral mt-16 small"><div><b>Data in this demo.</b> Fictional and generated identically on every load: 3 companies, {CUSTOMERS.length} customers, {SUPPLIERS.length} suppliers, {ITEMS.length} items, {docs.toLocaleString()} documents you can open{can('finance') ? `, ${s.gl.length.toLocaleString()} ledger postings` : ''}, January 2025 to {fmtDate(s.today)}. Every figure is calculated from posted documents. Your changes are saved in this browser; reset them in Settings.</div></div>
    </Modal>
  );
}
