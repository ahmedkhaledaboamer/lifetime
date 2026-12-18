import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, AlertTriangle, Info, X } from 'lucide-react';
import { ApprovalKind, COMPANY_IDS, CompanyId, CUSTOMER, Level, ModuleKey, Role, User } from '../data/masters';
import { store, useERP } from '../engine/store';
import { ErpError, UserDefaults, DataFilter } from '../engine/core';
import type { Scope } from '../engine/reports';

export interface Prefs { scope: Scope; fy: string; theme: 'light' | 'dark'; collapsed: boolean }
const PREFS_KEY = 'apexaora.ltf-erp.prefs';
const SESSION_KEY = 'apexaora.ltf-erp.session';

interface Toast { id: number; kind: 'success' | 'error' | 'info'; text: string }
interface ConfirmOpts { title: string; body: React.ReactNode; confirm?: string; danger?: boolean }

interface Ctx {
  user: User | null; role: Role | null;
  login: (email: string, remember: boolean) => void; logout: () => void;
  prefs: Prefs; setPrefs: (p: Partial<Prefs>) => void;
  allowed: CompanyId[]; scope: Scope; range: { from: string; to: string };
  can: (m: ModuleKey, level?: Level) => boolean; canApprove: (k: ApprovalKind) => boolean;
  toast: (text: string, kind?: Toast['kind']) => void;
  confirm: (o: ConfirmOpts) => Promise<boolean>;
  run: <T = any>(type: string, p: any, ok?: string | ((r: T) => string)) => T | undefined;
  /** The signed-in user's data filter: customers of one salesperson, and chosen warehouses. */
  filter?: DataFilter; custOk: (id?: string) => boolean; whOk: (wh?: string) => boolean; defaults: UserDefaults;
}
const AppCtx = createContext<Ctx>(null as any);
export const useApp = () => useContext(AppCtx);

function loadPrefs(): Prefs {
  const def: Prefs = { scope: 'ALL', fy: '2026', theme: window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light', collapsed: false };
  try { return { ...def, ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') }; } catch { return def; }
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const s = useERP();
  const [prefs, setP] = useState<Prefs>(loadPrefs);
  // the Frappe session decides who is signed in
  const [email, setEmail] = useState<string | null>(() => store.me?.email ?? null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [dlg, setDlg] = useState<(ConfirmOpts & { resolve: (v: boolean) => void }) | null>(null);
  const tid = useRef(0);

  // Frappe's Administrator is not one of the screens' users: it works as a Super Admin of every company
  const user = useMemo(() => s.users.find((u) => u.email.toLowerCase() === email?.toLowerCase() && u.active)
    ?? (email === 'Administrator' ? { id: 'U-00', name: 'Administrator', email, role: 'Super Admin', companies: [...COMPANY_IDS], department: 'Management', title: 'System Administrator', active: true } as User : null),
  [s, s.version, email]);
  const role = useMemo(() => (user ? s.roles.find((r) => r.name === user.role) ?? null : null), [s, s.version, user]);
  const allowed = user?.companies.length ? COMPANY_IDS.filter((c) => user.companies.includes(c)) : COMPANY_IDS;
  const scope: Scope = prefs.scope === 'ALL' ? (allowed.length > 1 ? 'ALL' : allowed[0]) : allowed.includes(prefs.scope) ? prefs.scope : allowed.length > 1 ? 'ALL' : allowed[0];
  const range = useMemo(() => ({ from: `${prefs.fy}-01-01`, to: `${prefs.fy}-12-31` < s.today ? `${prefs.fy}-12-31` : s.today }), [prefs.fy, s.today]);

  useEffect(() => { document.documentElement.dataset.theme = prefs.theme; localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); }, [prefs]);

  const setPrefs = useCallback((p: Partial<Prefs>) => setP((x) => ({ ...x, ...p })), []);
  const toast = useCallback((text: string, kind: Toast['kind'] = 'success') => {
    const id = ++tid.current; setToasts((t) => [...t, { id, kind, text }]); setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 6000 : 3800);
  }, []);
  const confirm = useCallback((o: ConfirmOpts) => new Promise<boolean>((resolve) => setDlg({ ...o, resolve })), []);
  const login = (e: string, _remember: boolean) => { setEmail(e); };
  const logout = () => { fetch('/api/method/logout', { method: 'POST', credentials: 'same-origin', headers: { 'X-Frappe-CSRF-Token': window.csrf_token || '' } }).finally(() => { window.location.href = '/login'; }); };
  useEffect(() => {
    const onErr = (e: Event) => toast(`Not saved in ERPNext: ${(e as CustomEvent).detail}`, 'error');
    document.addEventListener('ltf:save-error', onErr); return () => document.removeEventListener('ltf:save-error', onErr);
  }, [toast]);
  const lv = (l: Level) => (l === 'write' ? 2 : l === 'read' ? 1 : 0);
  const can = (m: ModuleKey, level: Level = 'read') => !!role && lv(role.perms[m]) >= lv(level);
  const canApprove = (k: ApprovalKind) => !!role && role.approve.includes(k);
  const run = <T,>(type: string, p: any, ok?: string | ((r: T) => string)) => {
    try { const r = store.dispatch<T>(type, p, user?.name ?? 'System'); if (ok) toast(typeof ok === 'function' ? ok(r) : ok); return r; }
    catch (e: any) { toast(e instanceof ErpError ? e.message : `Something went wrong: ${e?.message ?? e}`, 'error'); if (!(e instanceof ErpError)) console.error(e); return undefined; }
  };

  const filter = user ? s.dataFilters[user.id] : undefined;
  const custOk = (id?: string) => !id || !filter?.sp || !CUSTOMER[id] || CUSTOMER[id].salesPerson === filter.sp;
  const whOk = (wh?: string) => !wh || !filter?.whs?.length || filter.whs.includes(wh);
  const defaults: UserDefaults = (user && s.userDefaults[user.name]) || {};
  const value: Ctx = { user, role, login, logout, prefs, setPrefs, allowed, scope, range, can, canApprove, toast, confirm, run, filter, custOk, whOk, defaults };
  return (
    <AppCtx.Provider value={value}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            {t.kind === 'success' ? <CheckCircle2 size={18} /> : t.kind === 'error' ? <AlertTriangle size={18} /> : <Info size={18} />}
            <div className="grow">{t.text}</div>
            <button className="btn ghost sm icon" aria-label="Dismiss" onClick={() => setToasts((x) => x.filter((y) => y.id !== t.id))}><X size={14} /></button>
          </div>
        ))}
      </div>
      {dlg && (
        <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) { dlg.resolve(false); setDlg(null); } }}>
          <div className="modal" role="dialog" aria-modal="true">
            <div className="modal-h"><h3>{dlg.title}</h3></div>
            <div className="modal-b">{dlg.body}</div>
            <div className="modal-f">
              <button className="btn" onClick={() => { dlg.resolve(false); setDlg(null); }}>Cancel</button>
              <button className={`btn ${dlg.danger ? 'danger solid' : 'primary'}`} autoFocus onClick={() => { dlg.resolve(true); setDlg(null); }}>{dlg.confirm ?? 'Confirm'}</button>
            </div>
          </div>
        </div>
      )}
    </AppCtx.Provider>
  );
}
