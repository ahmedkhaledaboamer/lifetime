// Application store. The books are loaded from Frappe (ERPNext's documents and ledgers in the engine's
// shape); each change runs through the engine here, for its checks and figures, and is saved in ERPNext
// by lifetime_fitness.ltf_api (see ../frappe/bridge.ts).
import { useSyncExternalStore } from 'react';
import * as E from './core';
import * as X from './extras';
import * as M from './more';
import * as H from './hr';
import { ApprovalKind, CompanyId, ModuleKey, Level, User } from '../data/masters';
import { api, applyMasters, persist, snapshot, changed } from '../frappe/bridge';

export interface Action { type: string; p: any; user: string; at?: string; ref?: string }
/** Checks required custom fields, then sets the cost centre, custom field values and purchase type on a new document. */
const withCc = (f: (s: E.State, p: any) => any, side: 'Sales' | 'Purchase' = 'Sales') => (s: E.State, p: any) => {
  if (!s.seeding) M.checkCustom(s, side, p?.custom);
  const d = f(s, p); if (d?.no) { if (p?.cc) d.cc = p.cc; if (p?.custom && Object.values(p.custom).some(Boolean)) d.custom = p.custom; if (p?.ptype) d.ptype = p.ptype; } return d;
};

export const handlers: Record<string, (s: E.State, p: any) => any> = {
  quotation: withCc(E.createQuotation), salesOrder: withCc(E.createSalesOrder), deliveryNote: E.createDeliveryNote, salesInvoice: withCc(E.createSalesInvoice),
  materialRequest: E.createMaterialRequest, rfq: E.createRFQ, supplierQuotation: E.createSupplierQuotation, purchaseOrder: withCc(E.createPurchaseOrder, 'Purchase'),
  purchaseReceipt: E.createPurchaseReceipt, purchaseInvoice: withCc(E.createPurchaseInvoice, 'Purchase'), landedCost: E.createLandedCost, payment: E.createPayment,
  journal: E.createJournal, stockEntry: E.createStockEntry, stockReconciliation: E.createStockReconciliation, paymentRequest: E.createPaymentRequest,
  decide: E.decideApproval, resubmit: E.resubmit, cheque: E.chequeAction, addCheque: (s, p) => E.addCheque(s, p), einvoice: E.submitEinvoice,
  revalue: E.revalue, period: E.setPeriod, updateDoc: E.updateDoc, cancelDoc: E.cancelDoc, quotationStatus: E.updateQuotationStatus,
  reconcile: E.reconcilePayment,
  creditLimit: (s, p: { customer: string; limit: number }) => { if (!(p.limit >= 0)) throw new E.ErpError('Enter a valid credit limit'); s.creditLimits[p.customer] = p.limit; },
  thresholds: (s, p) => { if (!(p.poApprovalAED > 0 && p.paymentApprovalAED > 0)) throw new E.ErpError('Thresholds must be positive amounts'); s.thresholds = p; },
  upsertUser: (s, p: User) => {
    if (!p.name?.trim() || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(p.email || '')) throw new E.ErpError('Enter a name and a valid email address');
    if (!p.companies?.length) throw new E.ErpError('Give the user access to at least one company');
    if (s.users.some((u) => u.email.toLowerCase() === p.email.toLowerCase() && u.id !== p.id)) throw new E.ErpError('Another user already has this email');
    const i = s.users.findIndex((u) => u.id === p.id); if (i >= 0) s.users[i] = p; else s.users.push({ ...p, id: `U-${String(s.users.length + 1).padStart(2, '0')}` });
  },
  rolePerms: (s, p: { role: string; perms: Record<ModuleKey, Level>; approve: ApprovalKind[] }) => {
    if (p.role === 'Super Admin') throw new E.ErpError('The Super Admin role cannot be restricted');
    const r = s.roles.find((x) => x.name === p.role)!; r.perms = p.perms; r.approve = p.approve;
  },
  bankClear: (s, p: { ids: number[]; d: string; undo?: boolean; dates?: Record<number, string> }) => { for (const id of p.ids) { if (p.undo) delete s.bankCleared[id]; else s.bankCleared[id] = p.dates?.[id] ?? p.d; } },
  importData: X.importData, printFormat: X.setPrintFormat,
  advanceInvoice: M.createAdvanceInvoice, salesReturnOrder: M.createSalesReturnOrder, receiveSalesReturn: M.receiveSalesReturn,
  purchaseReturn: M.createPurchaseReturn, purchaseReturnOrder: M.createPurchaseReturnOrder, dispatchPurchaseReturn: M.dispatchPurchaseReturn,
  rebateScheme: M.setRebateScheme, postRebate: M.postRebate, target: M.setTarget, pricingRule: M.setPricingRule,
  customField: M.setCustomField, userDefaults: M.setUserDefaults, dataFilter: M.setDataFilter, attach: M.attach, detach: M.detach,
  expense: M.createExpense, prepaid: M.createPrepaid, runPrepaid: M.runPrepaid, cashTransfer: M.createCashTransfer,
  revaluation: M.createRevaluation, conversion: M.createConversion, consumableIssue: M.createConsumableIssue, serviceNote: M.createServiceNote,
  // HR & payroll
  upsertEmployee: H.upsertEmployee, markAttendance: H.markAttendance, setHoliday: H.setHoliday, setTimeSlot: H.setTimeSlot, setShift: H.setShift, assignShift: H.assignShift,
  setPayrollGroup: H.setPayrollGroup, setAllowance: H.setAllowance, applyLeave: H.applyLeave, cancelLeave: H.cancelLeave, resubmitHR: H.resubmitHR,
  addOvertime: H.addOvertime, addProduction: H.addProduction, addAddition: H.addAddition, calcCommission: H.calcCommission, addDeduction: H.addDeduction, removeHRLine: H.removeHRLine,
  createClaim: H.createClaim, cancelClaim: H.cancelClaim, requestLoan: H.requestLoan, disburseLoan: H.disburseLoan, cancelLoan: H.cancelLoan,
  createPayrun: H.createPayrun, recalcPayrun: H.recalcPayrun, submitPayrun: H.submitPayrun, payPayrun: H.payPayrun, paySocial: H.paySocial, cancelPayrun: H.cancelPayrun,
  readNotes: (s) => { s.notes.forEach((n) => (n.read = true)); },
};

/** Who is signed in to Frappe, and the version of the books the state was built from. */
export interface Me { email: string; full_name: string; version: string }

/** The books as ERPNext holds them, in the engine's shape (see lifetime_fitness/ltf_state.py). */
function hydrate(raw: any): E.State {
  const s = raw as E.State;
  s.idx = new Map(s.docs.map((d) => [d.no, d]));
  s.bins = new Map(((raw.bins || []) as any[]).map(({ key, ...b }) => [key, b as E.Bin]));
  s.seeding = false; s.version = s.version || 0;
  return s;
}

class Store {
  s!: E.State; log: Action[] = []; listeners = new Set<() => void>(); ready = false; replayErrors = 0;
  me: Me | null = null; error: string | null = null;
  /** Set while the books are reset or a backup is restored (a minute or more): the screens wait behind a notice. */
  busy: string | null = null;
  constructor() { if (typeof document !== 'undefined') document.addEventListener('ltf:refresh', () => { if (!this.busy) this.refresh(); }); }
  /** Loads the signed-in user and the books from Frappe. */
  async load() {
    const boot = await api('lifetime_fitness.ltf_api.boot');
    this.me = boot;
    const res = await fetch('/api/method/lifetime_fitness.ltf_api.state', { headers: { Accept: 'application/json' }, credentials: 'same-origin' });
    if (!res.ok) throw new Error(res.status === 403 ? 'Your account has no access to the Lifetime Fitness books.' : `The books could not be loaded (${res.status}).`);
    const data = await res.json();
    applyMasters(data.masters);
    this.s = hydrate(data.state); this.log = data.log || [];
    this.ready = true; this.s.version++; this.emit();
  }
  /** Fetches the books again (after a change saved in ERPNext, or made by someone else). */
  async refresh() {
    const res = await fetch('/api/method/lifetime_fitness.ltf_api.state', { headers: { Accept: 'application/json' }, credentials: 'same-origin' });
    if (!res.ok) return;
    const data = await res.json(); const v = this.s?.version ?? 0;
    applyMasters(data.masters);
    this.s = hydrate(data.state); this.s.version = v + 1; this.log = data.log || []; this.emit();
  }
  private apply(a: Action) {
    const h = handlers[a.type]; if (!h) throw new Error('Unknown action ' + a.type);
    const prev = this.s.user; this.s.user = a.user;
    try { return h(this.s, a.p); } finally { this.s.user = prev; }
  }
  /** Runs an action, saves what it changed in ERPNext, and returns its result. Throws ErpError with a readable message on validation failure. */
  dispatch<T = any>(type: string, p: any, user: string): T {
    const a: Action = { type, p: JSON.parse(JSON.stringify(p ?? {})), user, at: new Date().toISOString() };
    const before = snapshot(this.s);
    try {
      const out = this.apply(a);
      const ref = (out as any)?.no ?? p?.no ?? p?.docNo ?? (out as any)?.refs?.join(', '); if (ref) a.ref = String(ref);
      this.log.push(a); this.s.version++; this.emit();
      persist(a, before, this.s).then((ok) => { if (!ok) this.refresh(); });
      return (out === undefined ? true : out) as T;
    } catch (e) {
      if (changed(before, this.s)) this.refresh(); // a failure after partial posting: load the books again
      throw e;
    }
  }
  private setBusy(b: string | null) { this.busy = b; this.emit(); }
  /** Puts ERPNext's books back to the demo data as installed (lifetime_fitness/demo_data.py), then loads them. */
  async reset() {
    this.setBusy('Restoring the original demo data…');
    try {
      const job = await api<{ id: string }>('lifetime_fitness.ltf_api.reset_demo', {});
      for (const end = Date.now() + 30 * 60e3; ;) {
        await new Promise((r) => setTimeout(r, 2000));
        // while the database is being replaced the server may not answer: keep asking
        const st = await api<{ id?: string; state?: string; error?: string }>('lifetime_fitness.ltf_api.reset_status').catch(() => null);
        if (st?.id === job.id && st.state === 'done') break;
        if (st?.id === job.id && st.state === 'failed') throw new E.ErpError(`The demo data could not be restored: ${st.error || 'see the Error Log'}`);
        if (Date.now() > end) throw new E.ErpError('Restoring the demo data is taking too long: reload the page in a few minutes');
      }
      this.replayErrors = 0;
      this.setBusy('Loading company books…');
      await this.refresh();
    } finally { this.setBusy(null); }
  }
  exportData() { return JSON.stringify({ format: 'apexaora-erp-backup', version: 1, exportedAt: new Date().toISOString(), actions: this.log }, null, 2); }
  /** Replaces the books with a backup file: back to the demo data, then every change in it is made again and saved in
   * ERPNext, by the user who made it. Returns how many changes were restored and how many could not be replayed. */
  async restore(json: string): Promise<{ restored: number; failed: number }> {
    let data: any; try { data = JSON.parse(json); } catch { throw new E.ErpError('The file is not a valid backup (not JSON)'); }
    const acts: Action[] = data?.actions;
    if (!Array.isArray(acts) || acts.some((a) => !a || typeof a.type !== 'string' || !handlers[a.type] || typeof a.user !== 'string')) throw new E.ErpError('The file is not an Apexaora ERP backup');
    await this.reset();
    let restored = 0; this.replayErrors = 0;
    try {
      for (const [i, a0] of acts.entries()) {
        this.setBusy(`Restoring change ${i + 1} of ${acts.length}…`);
        const a: Action = { ...a0, p: JSON.parse(JSON.stringify(a0.p ?? {})) };
        const before = snapshot(this.s);
        try { this.apply(a); } catch { this.replayErrors++; if (changed(before, this.s)) await this.refresh(); continue; }
        if (await persist(a, before, this.s, true)) { restored++; this.log.push(a); } else { this.replayErrors++; await this.refresh(); }
      }
      this.setBusy('Loading company books…');
      await this.refresh();
    } finally { this.setBusy(null); }
    return { restored, failed: this.replayErrors };
  }
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => this.listeners.delete(fn); };
  emit() { this.listeners.forEach((f) => f()); }
}
export const store = new Store();
(window as any).ltfStore = store; // for the test harness (and the console)
export function useERP() {
  useSyncExternalStore(store.subscribe, () => store.s?.version ?? 0);
  return store.s;
}
export type { CompanyId };
