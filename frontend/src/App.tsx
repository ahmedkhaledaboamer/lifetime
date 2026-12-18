import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { ShieldAlert } from 'lucide-react';
import { store } from './engine/store';
import { AppProvider, useApp } from './app/context';
import { Layout } from './components/Layout';
import { Empty, Loading } from './components/ui';
import { ModuleKey } from './data/masters';
import { Login, LoginUser } from './pages/Login';
import { Dashboard } from './pages/Dashboard';
import { CompaniesPage, InterCompanyPage, ExchangeRatesPage } from './pages/Companies';
import { DocList, DocView } from './pages/Docs';
import { NewDoc } from './pages/DocForm';
import { Customers, CustomerView, PriceLists, SalesAnalytics } from './pages/Sales';
import { Suppliers, SupplierView, RfqPage, Reorder } from './pages/Purchase';
import { Items, ItemView, Warehouses, StockBalance, WriteOffs, Batches, Serials, Barcodes, StockLedger, StockAgeingPage } from './pages/Inventory';
import { Accounts, Ledger, Receivables, Payables, Reconciliation, Banks, Cheques, Currency, Periods } from './pages/Finance';
import { TaxUAE, TaxKSA, TaxQatar, TaxTemplates, TaxProfit } from './pages/Tax';
import { ReportsIndex, ReportPage } from './pages/Reports';
import { Approvals } from './pages/Approvals';
import { UsersPage, RolesPage } from './pages/Users';
import { SettingsPage } from './pages/Settings';
import { CostCentres, AuditTrail, DataImport } from './pages/Extras';
import { kindModule } from './lib/doclists';
import { SalesTargets, Rebates, PricingRules, PriceHistory, ServiceItems, CustomFieldsCard, MyDefaults, DataFilters } from './pages/More';
import { PageHeader } from './components/ui';
import { Employees, EmployeeView, Attendance, TimeSlots, Shifts, Holidays, Leave, LeaveAllowance, Overtime, ExpenseClaims, AdditionalPayments, Deductions, ProductionWages, LoanRequests, LoanVouchers, PayrollGroups } from './pages/HR';
import { PayrollList, PayrunView, HRDashboard, HRReports, ActivityLog, MyHR } from './pages/Payroll';
import { useParams } from 'react-router-dom';

function Guard({ m, children, level }: { m: ModuleKey; children: React.ReactNode; level?: 'read' | 'write' }) {
  const { can, role } = useApp();
  if (!can(m, level)) return <div className="card"><Empty icon={<ShieldAlert size={20} />} title="You do not have access to this page" body={`Your role (${role?.name}) does not include ${level === 'write' ? 'write' : 'read'} access to this module. Ask a Super Admin to update your role in User Management.`} /></div>;
  return <>{children}</>;
}
function ListRoute() { const { kind } = useParams(); return <Guard m={kindModule(kind!)}><DocList key={kind} kind={kind!} /></Guard>; }

/** Signed in to Frappe, but not one of the ERP's users (or the user is disabled). */
function NoAccess() {
  const { logout } = useApp();
  return <div className="content"><div className="card"><Empty icon={<ShieldAlert size={20} />} title="Your account has no access to Apexaora ERP"
    body={<>Ask a Super Admin to add you in User Management. <button className="btn sm" style={{ marginLeft: 8 }} onClick={logout}>Sign out</button></>} /></div></div>;
}

function Routed() {
  const { user } = useApp(); const loc = useLocation();
  if (!user) return <NoAccess />;
  return (
    <Routes>
      <Route path="/login" element={<Navigate to="/dashboard" replace />} />
      <Route element={<Layout />}>
        <Route index element={<Navigate to="/dashboard" replace />} />
        <Route path="/overview" element={<Navigate to="/dashboard" replace />} />
        <Route path="/dashboard" element={<Guard m="dashboard"><Dashboard /></Guard>} />
        <Route path="/companies" element={<Guard m="companies"><CompaniesPage /></Guard>} />
        <Route path="/companies/inter-company" element={<Guard m="companies"><InterCompanyPage /></Guard>} />
        <Route path="/companies/exchange-rates" element={<Guard m="companies"><ExchangeRatesPage /></Guard>} />
        <Route path="/list/:kind" element={<ListRoute />} />
        <Route path="/doc/:no" element={<DocView />} />
        <Route path="/new/:kind" element={<NewDoc />} />
        <Route path="/sales/customers" element={<Guard m="sales"><Customers /></Guard>} />
        <Route path="/sales/customers/:id" element={<Guard m="sales"><CustomerView /></Guard>} />
        <Route path="/sales/price-lists" element={<Guard m="sales"><PriceLists /></Guard>} />
        <Route path="/sales/analytics" element={<Guard m="sales"><SalesAnalytics /></Guard>} />
        <Route path="/purchase/suppliers" element={<Guard m="purchase"><Suppliers /></Guard>} />
        <Route path="/purchase/suppliers/:id" element={<Guard m="purchase"><SupplierView /></Guard>} />
        <Route path="/purchase/rfq" element={<Guard m="purchase"><RfqPage /></Guard>} />
        <Route path="/purchase/reorder" element={<Guard m="purchase"><Reorder /></Guard>} />
        <Route path="/inventory/items" element={<Guard m="inventory"><Items /></Guard>} />
        <Route path="/inventory/items/:code" element={<Guard m="inventory"><ItemView /></Guard>} />
        <Route path="/inventory/warehouses" element={<Guard m="inventory"><Warehouses /></Guard>} />
        <Route path="/inventory/stock" element={<Guard m="inventory"><StockBalance /></Guard>} />
        <Route path="/inventory/write-offs" element={<Guard m="inventory"><WriteOffs /></Guard>} />
        <Route path="/inventory/batches" element={<Guard m="inventory"><Batches /></Guard>} />
        <Route path="/inventory/serials" element={<Guard m="inventory"><Serials /></Guard>} />
        <Route path="/inventory/barcodes" element={<Guard m="inventory"><Barcodes /></Guard>} />
        <Route path="/inventory/ledger" element={<Guard m="inventory"><StockLedger /></Guard>} />
        <Route path="/inventory/ageing" element={<Guard m="inventory"><StockAgeingPage /></Guard>} />
        <Route path="/finance/accounts" element={<Guard m="finance"><Accounts /></Guard>} />
        <Route path="/finance/ledger" element={<Guard m="finance"><Ledger /></Guard>} />
        <Route path="/finance/receivables" element={<Guard m="finance"><Receivables /></Guard>} />
        <Route path="/finance/payables" element={<Guard m="finance"><Payables /></Guard>} />
        <Route path="/finance/reconciliation" element={<Guard m="finance"><Reconciliation /></Guard>} />
        <Route path="/finance/banks" element={<Guard m="finance"><Banks /></Guard>} />
        <Route path="/finance/cheques" element={<Guard m="finance"><Cheques /></Guard>} />
        <Route path="/finance/currency" element={<Guard m="finance"><Currency /></Guard>} />
        <Route path="/finance/periods" element={<Guard m="finance"><Periods /></Guard>} />
        <Route path="/tax/uae" element={<Guard m="tax"><TaxUAE /></Guard>} />
        <Route path="/tax/ksa" element={<Guard m="tax"><TaxKSA /></Guard>} />
        <Route path="/tax/qatar" element={<Guard m="tax"><TaxQatar /></Guard>} />
        <Route path="/tax/corporate" element={<Guard m="tax"><TaxProfit /></Guard>} />
        <Route path="/tax/templates" element={<Guard m="tax"><TaxTemplates /></Guard>} />
        <Route path="/reports" element={<Guard m="reports"><ReportsIndex /></Guard>} />
        <Route path="/reports/:id" element={<Guard m="reports"><ReportPage /></Guard>} />
        <Route path="/approvals" element={<Guard m="approvals"><Approvals /></Guard>} />
        <Route path="/users" element={<Guard m="users"><UsersPage /></Guard>} />
        <Route path="/users/roles" element={<Guard m="users"><RolesPage /></Guard>} />
        <Route path="/settings" element={<Guard m="settings"><SettingsPage /></Guard>} />
        <Route path="/settings/import" element={<Guard m="settings"><DataImport /></Guard>} />
        <Route path="/users/audit" element={<Guard m="users"><AuditTrail /></Guard>} />
        <Route path="/sales/targets" element={<Guard m="sales"><SalesTargets /></Guard>} />
        <Route path="/sales/rebates" element={<Guard m="sales"><Rebates /></Guard>} />
        <Route path="/sales/pricing-rules" element={<Guard m="sales"><PricingRules key="s" side="Selling" /></Guard>} />
        <Route path="/purchase/pricing-rules" element={<Guard m="purchase"><PricingRules key="b" side="Buying" /></Guard>} />
        <Route path="/purchase/price-history" element={<Guard m="purchase"><PriceHistory /></Guard>} />
        <Route path="/service/items" element={<Guard m="sales"><ServiceItems /></Guard>} />
        <Route path="/settings/custom-fields" element={<Guard m="settings"><PageHeader title="Custom Fields" crumbs={[['Settings'], ['Custom Fields']]} sub="Add your own fields to sales and purchase documents without changing the system." /><CustomFieldsCard /></Guard>} />
        <Route path="/users/data-filters" element={<Guard m="users"><DataFilters /></Guard>} />
        <Route path="/me/defaults" element={<MyDefaults />} />
        <Route path="/me/hr" element={<MyHR />} />
        <Route path="/hr" element={<Guard m="hr"><HRDashboard /></Guard>} />
        <Route path="/hr/employees" element={<Guard m="hr"><Employees /></Guard>} />
        <Route path="/hr/employees/:id" element={<Guard m="hr"><EmployeeView /></Guard>} />
        <Route path="/hr/attendance" element={<Guard m="hr"><Attendance /></Guard>} />
        <Route path="/hr/time-slots" element={<Guard m="hr"><TimeSlots /></Guard>} />
        <Route path="/hr/shifts" element={<Guard m="hr"><Shifts /></Guard>} />
        <Route path="/hr/holidays" element={<Guard m="hr"><Holidays /></Guard>} />
        <Route path="/hr/leave" element={<Guard m="hr"><Leave /></Guard>} />
        <Route path="/hr/leave-allowance" element={<Guard m="hr"><LeaveAllowance /></Guard>} />
        <Route path="/hr/overtime" element={<Guard m="hr"><Overtime /></Guard>} />
        <Route path="/hr/expense-claims" element={<Guard m="hr"><ExpenseClaims /></Guard>} />
        <Route path="/hr/additional-payments" element={<Guard m="hr"><AdditionalPayments /></Guard>} />
        <Route path="/hr/deductions" element={<Guard m="hr"><Deductions /></Guard>} />
        <Route path="/hr/production-wages" element={<Guard m="hr"><ProductionWages /></Guard>} />
        <Route path="/hr/loan-requests" element={<Guard m="hr"><LoanRequests /></Guard>} />
        <Route path="/hr/loan-vouchers" element={<Guard m="hr"><LoanVouchers /></Guard>} />
        <Route path="/hr/payroll-groups" element={<Guard m="hr"><PayrollGroups /></Guard>} />
        <Route path="/hr/payroll" element={<Guard m="hr"><PayrollList /></Guard>} />
        <Route path="/hr/payroll/:no" element={<Guard m="hr"><PayrunView /></Guard>} />
        <Route path="/hr/activity" element={<Guard m="hr"><ActivityLog /></Guard>} />
        <Route path="/hr/reports" element={<Guard m="hr"><HRReports /></Guard>} />
        <Route path="/finance/cost-centres" element={<Guard m="finance"><CostCentres /></Guard>} />
        <Route path="*" element={<div className="card"><Empty title="Page not found" body="The page you opened does not exist. Use the sidebar to continue." /></div>} />
      </Route>
    </Routes>
  );
}

/** Not signed in (/ltf/login): the demo's sign-in page, with the demo accounts from the server. */
function GuestLogin() {
  const [users, setUsers] = useState<LoginUser[]>([]);
  useEffect(() => { fetch('/api/method/lifetime_fitness.ltf_api.login_users', { credentials: 'same-origin' }).then((r) => r.json()).then((d) => setUsers(d.message || []), () => {}); }, []);
  return <Login users={users} />;
}

export function App() {
  if ((window as any).ltfGuest) return <GuestLogin />;
  return <SignedIn />;
}

function SignedIn() {
  const [ready, setReady] = useState(store.ready);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (store.ready) return; store.load().then(() => setReady(true), (e) => setError(e?.message || String(e))); }, []);
  if (error) return <div className="content"><div className="card"><Empty icon={<ShieldAlert size={20} />} title="The books could not be opened" body={error} /></div></div>;
  if (!ready) return <Loading />;
  return <AppProvider><Routed /><Busy /></AppProvider>;
}

/** Over the screens while the books are reset or a backup is restored. */
function Busy() {
  const busy = useSyncExternalStore(store.subscribe, () => store.busy);
  if (!busy) return null;
  return <div role="status" aria-live="polite" style={{ position: 'fixed', inset: 0, zIndex: 1000 }}><Loading label={busy} /></div>;
}
