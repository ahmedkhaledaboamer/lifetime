import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Gauge, Building2, HandCoins, ShoppingCart, Boxes, Landmark, ReceiptText, FileBarChart2, GitPullRequestArrow, Users, Settings,
  ChevronRight, Search, Bell, Plus, Sun, Moon, Menu, LogOut, UserCircle2, PanelLeftClose, PanelLeftOpen, Building, FileText, Package, Truck, BookOpen,
  Wrench, SlidersHorizontal, IdCard } from 'lucide-react';
import { useApp } from '../app/context';
import { useERP } from '../engine/store';
import { COMPANIES, CUSTOMERS, SUPPLIERS, ITEMS, COA, ModuleKey, CompanyId } from '../data/masters';
import { lowStock, ageing, batchList } from '../engine/reports';
import { CoTag, ClientLogo } from './ui';
import { fmtDate } from '../lib/format';

export interface NavItem { key: string; label: string; icon: any; to?: string; module: ModuleKey; children?: [string, string][] }
export /** Pages that belong to one company: hidden from users without access to it. */
const PAGE_COMPANY: Record<string, CompanyId> = { '/tax/uae': 'AE', '/tax/ksa': 'SA', '/tax/qatar': 'QA' };
/** Menu pages that need more than their section's module: financial statements need Finance access. */
const PAGE_MODULE: Record<string, ModuleKey> = { '/reports/profit-loss': 'finance', '/reports/balance-sheet': 'finance', '/reports/trial-balance': 'finance', '/reports/cash-flow': 'finance', '/reports/consolidated': 'finance' };
const pageVisible = (to: string, allowed: CompanyId[], can: (m: ModuleKey) => boolean) =>
  (!PAGE_COMPANY[to] || allowed.includes(PAGE_COMPANY[to])) && (!PAGE_MODULE[to] || can(PAGE_MODULE[to])) && (to !== '/reports/consolidated' || allowed.length > 1);
const NAV: NavItem[] = [
  { key: 'dashboard', label: 'Dashboard', icon: Gauge, to: '/dashboard', module: 'dashboard' },
  { key: 'companies', label: 'Company Management', icon: Building2, module: 'companies', children: [['Companies', '/companies'], ['Inter-company', '/companies/inter-company'], ['Exchange Rates', '/companies/exchange-rates']] },
  { key: 'sales', label: 'Sales & CRM', icon: HandCoins, module: 'sales', children: [['Customers', '/sales/customers'], ['Quotations', '/list/quotations'], ['Sales Orders', '/list/sales-orders'], ['Delivery Notes', '/list/delivery-notes'], ['Sales Invoices', '/list/sales-invoices'], ['Advance Invoices', '/list/advance-invoices'], ['Sales Returns', '/list/sales-returns'], ['Sales Return Orders', '/list/sales-return-orders'], ['Price Lists', '/sales/price-lists'], ['Pricing Rules', '/sales/pricing-rules'], ['Rebates', '/sales/rebates'], ['Rebate Credit Notes', '/list/rebate-notes'], ['Targets', '/sales/targets'], ['Sales Analytics', '/sales/analytics']] },
  { key: 'purchase', label: 'Purchase', icon: ShoppingCart, module: 'purchase', children: [['Suppliers', '/purchase/suppliers'], ['Material Requests', '/list/material-requests'], ['RFQ & Comparison', '/purchase/rfq'], ['Purchase Orders', '/list/purchase-orders'], ['Purchase Receipts', '/list/purchase-receipts'], ['Purchase Invoices', '/list/purchase-invoices'], ['Purchase Returns', '/list/purchase-returns'], ['Purchase Return Orders', '/list/purchase-return-orders'], ['Landed Cost Vouchers', '/list/landed-costs'], ['Supplier Price History', '/purchase/price-history'], ['Buying Pricing Rules', '/purchase/pricing-rules'], ['Reorder Levels', '/purchase/reorder']] },
  { key: 'inventory', label: 'Inventory', icon: Boxes, module: 'inventory', children: [['Item Master', '/inventory/items'], ['Warehouses', '/inventory/warehouses'], ['Stock Balance', '/inventory/stock'], ['Stock Entries', '/list/stock-entries'], ['Stock Reconciliation', '/list/stock-reconciliations'], ['Damaged & Expired', '/inventory/write-offs'], ['Batches', '/inventory/batches'], ['Serial Numbers', '/inventory/serials'], ['Barcodes', '/inventory/barcodes'], ['Stock Ledger', '/inventory/ledger'], ['Stock Ageing', '/inventory/ageing']] },
  { key: 'finance', label: 'Finance & Accounting', icon: Landmark, module: 'finance', children: [['Chart of Accounts', '/finance/accounts'], ['Cost Centres', '/finance/cost-centres'], ['General Ledger', '/finance/ledger'], ['Journal Entries', '/list/journals'], ['Expense Vouchers', '/list/expense-vouchers'], ['Prepaid Expenses', '/list/prepaid-expenses'], ['Payment Entries', '/list/payments'], ['Cash & Bank Transfers', '/list/cash-transfers'], ['Payment Requests', '/list/payment-requests'], ['Receivables', '/finance/receivables'], ['Payables', '/finance/payables'], ['Payment Reconciliation', '/finance/reconciliation'], ['Banking', '/finance/banks'], ['Cheques & PDC', '/finance/cheques'], ['Multi-Currency', '/finance/currency'], ['Accounting Periods', '/finance/periods']] },
  { key: 'service', label: 'Service', icon: Wrench, module: 'sales', children: [['Service Completion Notes', '/list/service-notes'], ['Service Items', '/service/items']] },
  { key: 'hr', label: 'HR & Payroll', icon: IdCard, module: 'hr', children: [['HR Dashboard', '/hr'], ['Employees', '/hr/employees'], ['Attendance', '/hr/attendance'], ['Time Slots', '/hr/time-slots'], ['Shift Management', '/hr/shifts'], ['Holidays', '/hr/holidays'], ['Leave Requests', '/hr/leave'], ['Leave Allowance', '/hr/leave-allowance'], ['Overtime', '/hr/overtime'], ['Expense Claims', '/hr/expense-claims'], ['Additional Payments', '/hr/additional-payments'], ['Deduction over Expenses', '/hr/deductions'], ['Production Wages', '/hr/production-wages'], ['Advance & Loan Requests', '/hr/loan-requests'], ['Advance & Loan Vouchers', '/hr/loan-vouchers'], ['Payroll Groups', '/hr/payroll-groups'], ['Payroll (Payruns)', '/hr/payroll'], ['Activity Log', '/hr/activity'], ['HR Reports', '/hr/reports']] },
  { key: 'tax', label: 'Tax & E-Invoicing', icon: ReceiptText, module: 'tax', children: [['UAE VAT & E-Invoicing', '/tax/uae'], ['KSA VAT & ZATCA', '/tax/ksa'], ['Qatar Tax', '/tax/qatar'], ['Corporate Tax & Zakat', '/tax/corporate'], ['Tax Templates', '/tax/templates']] },
  { key: 'reports', label: 'Financial Reports', icon: FileBarChart2, module: 'reports', children: [['All Reports', '/reports'], ['Profit & Loss', '/reports/profit-loss'], ['Balance Sheet', '/reports/balance-sheet'], ['Trial Balance', '/reports/trial-balance'], ['Cash Flow', '/reports/cash-flow'], ['Consolidated', '/reports/consolidated']] },
  { key: 'approvals', label: 'Workflow & Approvals', icon: GitPullRequestArrow, to: '/approvals', module: 'approvals' },
  { key: 'users', label: 'User Management', icon: Users, module: 'users', children: [['Users', '/users'], ['Roles & Permissions', '/users/roles'], ['Data Filters', '/users/data-filters'], ['Audit Trail', '/users/audit']] },
  { key: 'settings', label: 'Settings', icon: Settings, module: 'settings', children: [['General', '/settings'], ['Custom Fields', '/settings/custom-fields'], ['Data Import', '/settings/import']] },
];
export const QUICK: [string, string, ModuleKey][] = [
  ['Quotation', '/new/quotation', 'sales'], ['Sales Order', '/new/sales-order', 'sales'], ['Sales Invoice', '/new/sales-invoice', 'sales'], ['Customer receipt', '/new/payment-receive', 'finance'],
  ['Material Request', '/new/material-request', 'purchase'], ['Purchase Order', '/new/purchase-order', 'purchase'], ['Supplier payment', '/new/payment-pay', 'finance'],
  ['Journal Entry', '/new/journal', 'finance'], ['Expense voucher', '/new/expense', 'finance'], ['Cash / bank transfer', '/new/cash-transfer', 'finance'], ['Stock Transfer', '/new/stock-transfer', 'inventory'], ['Stock Count', '/new/stock-reconciliation', 'inventory'], ['Service note', '/new/service-note', 'sales'], ['Leave request', '/hr/leave?new=1', 'hr'], ['Payrun', '/hr/payroll?new=1', 'hr'],
];

export function Layout() {
  const { prefs, setPrefs, can, allowed, user } = useApp();

  const loc = useLocation();
  const [mobile, setMobile] = useState(false);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  useEffect(() => setMobile(false), [loc.pathname]);
  const activeKey = NAV.find((n) => (n.to && loc.pathname.startsWith(n.to)) || n.children?.some(([, to]) => loc.pathname === to || (to !== '/reports' && loc.pathname.startsWith(to + '/'))))?.key;
  return (
    <div className="app">
      <aside className={`sidebar ${prefs.collapsed ? 'collapsed' : ''} ${mobile ? 'mobile-open' : ''}`} aria-label="Main navigation">
        <div className="sb-brand"><Link to="/dashboard" style={{ textDecoration: 'none' }}><ClientLogo /></Link>{user && <div className="sb-role">{user.role}</div>}</div>
        <nav className="sb-nav">
          <div className="sb-section">Navigation</div>
          {NAV.filter((n) => can(n.module)).map((n) => {
            const Icon = n.icon; const isOpen = open[n.key] ?? activeKey === n.key;
            if (n.to) return <NavLink key={n.key} to={n.to} className={({ isActive }) => `sb-item ${isActive ? 'active' : ''}`} title={n.label}><Icon size={18} /><span className="sb-label">{n.label}</span></NavLink>;
            return (
              <div key={n.key}>
                <button className={`sb-item ${activeKey === n.key ? 'active' : ''}`} title={n.label} aria-expanded={isOpen}
                  onClick={() => { if (prefs.collapsed && !mobile) { setPrefs({ collapsed: false }); setOpen({ [n.key]: true }); } else setOpen((o) => ({ ...o, [n.key]: !isOpen })); }}>
                  <Icon size={18} /><span className="sb-label">{n.label}</span><ChevronRight size={15} className={`sb-chev ${isOpen ? 'open' : ''}`} />
                </button>
                {isOpen && <div className="sb-sub">{n.children!.filter(([, to]) => pageVisible(to, allowed, can)).map(([l, to]) => <NavLink key={to} to={to} end className={({ isActive }) => (isActive ? 'active' : '')}>{l}</NavLink>)}</div>}
              </div>
            );
          })}
        </nav>
      </aside>
      <div className={`scrim ${mobile ? 'on' : ''}`} onClick={() => setMobile(false)} />
      <div className="main">
        <Topbar onMenu={() => setMobile(true)} />
        <main className="content" id="content"><PageBoundary key={loc.pathname}><Outlet /></PageBoundary></main>
      </div>
    </div>
  );
}

function useOutside(ref: React.RefObject<HTMLElement>, fn: () => void) {
  useEffect(() => { const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) fn(); }; document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h); }, [ref, fn]);
}

function Topbar({ onMenu }: { onMenu: () => void }) {
  const { prefs, setPrefs, user, allowed, scope, can, logout, canApprove } = useApp();
  const nav = useNavigate();
  const [menu, setMenu] = useState<'' | 'quick' | 'bell' | 'user'>('');
  const ref = useRef<HTMLDivElement>(null); useOutside(ref, () => setMenu(''));
  return (
    <header className="topbar" ref={ref}>
      <button className="btn ghost icon show-sm" aria-label="Open menu" onClick={onMenu}><Menu size={18} /></button>
      <button className="btn ghost icon hide-sm" aria-label={prefs.collapsed ? 'Expand sidebar' : 'Collapse sidebar'} title={prefs.collapsed ? 'Expand sidebar' : 'Collapse sidebar'} onClick={() => setPrefs({ collapsed: !prefs.collapsed })}>{prefs.collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}</button>
      <GlobalSearch />
      <div className="grow" />
      <select className="select hide-sm" style={{ width: 200 }} value={scope} onChange={(e) => setPrefs({ scope: e.target.value as any })} aria-label="Company">
        {allowed.length > 1 && <option value="ALL">All companies (AED)</option>}
        {allowed.map((c) => <option key={c} value={c}>{COMPANIES[c].short} · {COMPANIES[c].currency}</option>)}
      </select>
      <select className="select hide-sm" style={{ width: 112 }} value={prefs.fy} onChange={(e) => setPrefs({ fy: e.target.value })} aria-label="Financial year">
        <option value="2026">FY 2026</option><option value="2025">FY 2025</option>
      </select>
      <div className="pop-wrap">
        <button className="btn primary icon" aria-label="Quick create" title="Quick create" onClick={() => setMenu(menu === 'quick' ? '' : 'quick')}><Plus size={18} /></button>
        {menu === 'quick' && <div className="menu" style={{ width: 230 }}><div className="mh">Create new</div>{QUICK.filter(([, , m]) => can(m, 'write')).map(([l, to, m]) => (to === '/new/payment-pay' && !canApprove('Payment Request') ? ['Supplier payment request', '/new/payment-request', m] as const : [l, to, m] as const)).map(([l, to]) => <button key={to} className="mi" onClick={() => { setMenu(''); nav(to); }}><Plus size={14} />{l}</button>)}</div>}
      </div>
      <Notifications open={menu === 'bell'} toggle={() => setMenu(menu === 'bell' ? '' : 'bell')} close={() => setMenu('')} />
      <button className="btn ghost icon" aria-label="Toggle theme" title={prefs.theme === 'dark' ? 'Light mode' : 'Dark mode'} onClick={() => setPrefs({ theme: prefs.theme === 'dark' ? 'light' : 'dark' })}>{prefs.theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}</button>
      <div className="pop-wrap">
        <button className="btn ghost" style={{ padding: '0 4px', height: 40 }} onClick={() => setMenu(menu === 'user' ? '' : 'user')} aria-label="User menu">
          <span className="avatar">{user?.name.split(' ').map((x) => x[0]).slice(0, 2).join('')}</span>
          <span className="col hide-sm" style={{ gap: 0, textAlign: 'left', lineHeight: 1.2 }}><b style={{ fontSize: 12.5 }}>{user?.name}</b><span className="xs muted">{user?.role}</span></span>
        </button>
        {menu === 'user' && (
          <div className="menu">
            <div style={{ padding: '8px 10px' }}><b>{user?.name}</b><div className="small muted">{user?.email}</div><div className="row mt-8" style={{ gap: 4 }}>{user?.companies.map((c) => <CoTag key={c} c={c} />)}</div></div>
            <div className="sep" />
            {can('users') && <button className="mi" onClick={() => { setMenu(''); nav('/users'); }}><UserCircle2 size={15} />Users & roles</button>}
            {can('settings') && <button className="mi" onClick={() => { setMenu(''); nav('/settings'); }}><Settings size={15} />Settings</button>}
            <button className="mi" onClick={() => { setMenu(''); nav('/me/defaults'); }}><SlidersHorizontal size={15} />My defaults</button>
            <button className="mi" onClick={() => { setMenu(''); nav('/me/hr'); }}><IdCard size={15} />My HR (leave, claims, payslips)</button>
            <button className="mi" onClick={() => setPrefs({ theme: prefs.theme === 'dark' ? 'light' : 'dark' })}>{prefs.theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}{prefs.theme === 'dark' ? 'Light mode' : 'Dark mode'}</button>
            <div className="sep" />
            <button className="mi" onClick={() => { logout(); nav('/login'); }}><LogOut size={15} />Sign out / switch user</button>
          </div>
        )}
      </div>
    </header>
  );
}

function GlobalSearch() {
  const s = useERP(); const { can, allowed } = useApp(); const nav = useNavigate();
  const [q, setQ] = useState(''); const [open, setOpen] = useState(false); const [i, setI] = useState(0);
  const ref = useRef<HTMLDivElement>(null); useOutside(ref, () => setOpen(false));
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => { const h = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); inputRef.current?.focus(); setOpen(true); } }; window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h); }, []);
  const results = useMemo(() => {
    const n = q.trim().toLowerCase(); if (n.length < 2) return [];
    const out: { icon: any; label: string; sub: string; to: string }[] = [];
    NAV.forEach((x) => { if (!can(x.module)) return; if (x.to && x.label.toLowerCase().includes(n)) out.push({ icon: x.icon, label: x.label, sub: 'Page', to: x.to }); x.children?.forEach(([l, to]) => l.toLowerCase().includes(n) && pageVisible(to, allowed, can) && out.push({ icon: x.icon, label: l, sub: `Page · ${x.label}`, to })); });
    if (can('sales')) CUSTOMERS.filter((c) => allowed.includes(c.company) && (c.name.toLowerCase().includes(n) || c.id.toLowerCase().includes(n))).slice(0, 5).forEach((c) => out.push({ icon: Building, label: c.name, sub: `Customer · ${c.id} · ${COMPANIES[c.company].short}`, to: `/sales/customers/${c.id}` }));
    if (can('purchase')) SUPPLIERS.filter((c) => c.name.toLowerCase().includes(n) || c.id.toLowerCase().includes(n)).slice(0, 4).forEach((c) => out.push({ icon: Truck, label: c.name, sub: `Supplier · ${c.id}`, to: `/purchase/suppliers/${c.id}` }));
    if (can('inventory')) ITEMS.filter((c) => c.name.toLowerCase().includes(n) || c.code.toLowerCase().includes(n) || c.barcode.includes(n)).slice(0, 5).forEach((c) => out.push({ icon: Package, label: c.name, sub: `Item · ${c.code} · ${c.category}`, to: `/inventory/items/${c.code}` }));
    if (can('finance')) COA.filter((a) => !a.isGroup && (a.name.toLowerCase().includes(n) || a.code.startsWith(n))).slice(0, 3).forEach((a) => out.push({ icon: BookOpen, label: `${a.code} · ${a.name}`, sub: 'Account · General ledger', to: `/finance/ledger?account=${a.code}` }));
    const N = n.toUpperCase(); let k = 0;
    for (let j = s.docs.length - 1; j >= 0 && k < 8; j--) { const d = s.docs[j]; if (allowed.includes(d.c) && d.no.includes(N)) { k++; out.push({ icon: FileText, label: d.no, sub: `${d.type} · ${fmtDate(d.d)} · ${d.status}`, to: `/doc/${d.no}` }); } }
    return out.slice(0, 14);
  }, [q, s, s.version, can, allowed]);
  const go = (to: string) => { setOpen(false); setQ(''); nav(to); };
  return (
    <div className="gsearch" ref={ref}>
      <div className="search-in"><Search size={15} />
        <input ref={inputRef} className="input" placeholder="Search customers, items, documents…" value={q} aria-label="Global search"
          onChange={(e) => { setQ(e.target.value); setOpen(true); setI(0); }} onFocus={() => setOpen(true)}
          onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); setI(Math.min(i + 1, results.length - 1)); } if (e.key === 'ArrowUp') { e.preventDefault(); setI(Math.max(i - 1, 0)); } if (e.key === 'Enter' && results[i]) go(results[i].to); if (e.key === 'Escape') setOpen(false); }} />
        <span className="kbd hide-sm" style={{ position: 'absolute', right: 9, top: '50%', transform: 'translateY(-50%)' }}>Ctrl K</span>
      </div>
      {open && q.trim().length >= 2 && (
        <div className="results">
          {results.map((r, j) => { const Icon = r.icon; return <div key={j} className={`res ${j === i ? 'on' : ''}`} onMouseEnter={() => setI(j)} onMouseDown={(e) => { e.preventDefault(); go(r.to); }}><Icon size={16} className="faint" /><div className="col grow" style={{ gap: 0 }}><b style={{ fontWeight: 600 }}>{r.label}</b><span className="xs muted">{r.sub}</span></div></div>; })}
          {!results.length && <div className="small muted" style={{ padding: 12 }}>No results for “{q}”. Try a customer name, item code, barcode or document number.</div>}
        </div>
      )}
    </div>
  );
}

const READ_KEY = 'apexaora.ltf-erp.read-alerts';
function Notifications({ open, toggle, close }: { open: boolean; toggle: () => void; close: () => void }) {
  const s = useERP(); const { scope, allowed, canApprove, run, can } = useApp(); const nav = useNavigate();
  const [read, setRead] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem(READ_KEY) || '[]'); } catch { return []; } });
  const items = useMemo(() => {
    const out: { id: string; tone: string; title: string; body: string; to: string }[] = [];
    const pend = s.approvals.filter((a) => a.status === 'Pending' && allowed.includes(a.c) && canApprove(a.kind));
    if (pend.length) out.push({ id: `apr-${pend.map((p) => p.id).join()}`, tone: 'var(--warning)', title: `${pend.length} approval${pend.length > 1 ? 's' : ''} waiting for you`, body: pend.slice(0, 2).map((p) => p.summary).join(' · '), to: '/approvals' });
    // each alert only goes to roles that can act on it
    const fin = can('finance');
    const ov = !(fin || can('sales')) ? 0 : ageing(s, scope, 'Customer', s.today, allowed).reduce((a, r) => a + (r.b60 + r.b90 + r.b90p > 0 ? 1 : 0), 0);
    if (ov) out.push({ id: `ov-${ov}`, tone: 'var(--danger)', title: `${ov} customers with invoices over 30 days overdue`, body: 'Review receivable ageing and follow up on collections.', to: fin ? '/finance/receivables' : '/list/sales-invoices' });
    const ls = fin || can('inventory') || can('purchase') ? lowStock(s, scope, allowed) : []; if (ls.length) out.push({ id: `ls-${ls.length}`, tone: 'var(--warning)', title: `${ls.length} items below reorder level`, body: ls.slice(0, 3).map((x) => ITEMS.find((i) => i.code === x.item)!.name).join(', '), to: '/purchase/reorder' });
    const exp = fin || can('inventory') ? batchList(s, scope, allowed).filter((b) => b.exp < s.today) : []; if (exp.length) out.push({ id: `ex-${exp.length}`, tone: 'var(--danger)', title: `${exp.length} expired batches still in stock`, body: 'Issue them out as expired stock.', to: '/inventory/write-offs' });
    const pdc = s.cheques.filter((c) => fin && allowed.includes(c.c) && c.status === 'In Hand' && c.chequeDate <= s.today); if (pdc.length) out.push({ id: `pdc-${pdc.length}`, tone: 'var(--info)', title: `${pdc.length} post-dated cheques due for deposit`, body: 'Deposit them today to avoid delays.', to: '/finance/cheques' });
    const pend2 = s.docs.filter((d) => can('tax') && d.einv?.status === 'Pending' && allowed.includes(d.c)); if (pend2.length) out.push({ id: `ei-${pend2.length}`, tone: 'var(--info)', title: `${pend2.length} invoices waiting for e-invoice submission`, body: 'Submit them from Tax & E-Invoicing.', to: pend2[0].c === 'SA' ? '/tax/ksa' : '/tax/uae' });
    s.notes.filter((n) => fin || !n.link?.startsWith('/finance')).slice(0, 8).forEach((n) => out.push({ id: `n-${n.id}`, tone: n.kind === 'danger' ? 'var(--danger)' : n.kind === 'success' ? 'var(--success)' : n.kind === 'warning' ? 'var(--warning)' : 'var(--info)', title: n.title, body: n.body, to: n.link ?? '/dashboard' }));
    return out;
  }, [s, s.version, scope, allowed, canApprove, can]);
  const unread = items.filter((x) => !read.includes(x.id)).length;
  const markAll = () => { const ids = items.map((x) => x.id); setRead(ids); localStorage.setItem(READ_KEY, JSON.stringify(ids)); run('readNotes', {}); };
  return (
    <div className="pop-wrap">
      <button className="btn ghost icon" aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`} onClick={toggle} style={{ position: 'relative' }}><Bell size={18} />{unread > 0 && <span className="bell-dot">{unread}</span>}</button>
      {open && (
        <div className="menu" style={{ width: 380, padding: 0 }}>
          <div className="row" style={{ padding: '12px 14px', borderBottom: '1px solid var(--border)' }}><b className="grow">Notifications</b>{unread > 0 && <button className="btn ghost sm" onClick={markAll}>Mark all as read</button>}</div>
          <div style={{ maxHeight: 420, overflowY: 'auto' }}>
            {items.map((n) => (
              <button key={n.id} className="mi" style={{ alignItems: 'flex-start', padding: '10px 14px', borderRadius: 0, opacity: read.includes(n.id) ? 0.6 : 1 }} onClick={() => { close(); nav(n.to); }}>
                <span className="dot" style={{ background: n.tone, marginTop: 6 }} /><span className="col" style={{ gap: 2 }}><b style={{ fontWeight: 600 }}>{n.title}</b><span className="small muted">{n.body}</span></span>
              </button>
            ))}
            {!items.length && <div className="small muted" style={{ padding: 16 }}>You are all caught up.</div>}
          </div>
        </div>
      )}
    </div>
  );
}

class PageBoundary extends React.Component<{ children: React.ReactNode }, { err: Error | null }> {
  state = { err: null as Error | null };
  static getDerivedStateFromError(err: Error) { return { err }; }
  componentDidCatch(err: Error) { console.error('Page error', err); }
  render() {
    if (!this.state.err) return this.props.children;
    return <div className="card" role="alert" data-page-error style={{ padding: 24 }}><b>This page could not be displayed.</b><p className="small muted">{this.state.err.message}</p><button className="btn" onClick={() => this.setState({ err: null })}>Try again</button></div>;
  }
}
