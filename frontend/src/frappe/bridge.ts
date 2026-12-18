// The link between the engine in the browser and ERPNext.
// - api(): calls a whitelisted Frappe method with the session's CSRF token.
// - applyMasters(): fills the master data modules (companies, customers, items, accounts...) from ERPNext.
// - snapshot()/persist(): after an action ran in the engine, sends what it created or changed to
//   lifetime_fitness.ltf_api.apply, which records it in ERPNext. When ERPNext refuses, the books are
//   loaded again so the screens never show something ERPNext does not hold.
import * as M from '../data/masters';
import * as HRM from '../data/hr';
import type { State, Doc } from '../engine/core';

declare global { interface Window { csrf_token?: string } }

export async function api<T = any>(method: string, args?: Record<string, any>): Promise<T> {
  const res = await fetch(`/api/method/${method}`, {
    method: args ? 'POST' : 'GET', credentials: 'same-origin',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-Frappe-CSRF-Token': window.csrf_token || '' },
    body: args ? JSON.stringify(args) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(serverMessage(data) || `${res.status} ${res.statusText}`);
  return data.message as T;
}

export function serverMessage(data: any): string {
  try {
    if (data?._server_messages) {
      const msgs = JSON.parse(data._server_messages).map((m: string) => { try { return JSON.parse(m).message; } catch { return m; } });
      return msgs.map((m: string) => String(m).replace(/<[^>]+>/g, '')).join(' ');
    }
  } catch { /* fall through */ }
  return data?.exception ? String(data.exception).split(':').slice(1).join(':').trim() : '';
}

/** Replaces the content of a master list or map in place, so every module that imported it sees the new data. */
function fill(target: any, src: any) {
  // plain values (HR_GO_LIVE...) are module constants that cannot be replaced; only lists and maps are filled
  if (src === undefined || target === null || typeof target !== 'object') return;
  if (Array.isArray(target)) { target.length = 0; target.push(...src); return; }
  for (const k of Object.keys(target)) delete target[k];
  Object.assign(target, src);
}
const MASTER_KEYS = ['COMPANIES', 'WAREHOUSES', 'ITEMS', 'ITEM', 'SERVICE_ITEMS', 'SUPPLIERS', 'SUPPLIER', 'CUSTOMERS', 'CUSTOMER',
  'SALES_PERSONS', 'COA', 'ACCOUNT', 'COST_CENTRES', 'COST_CENTRE', 'DEFAULT_ROLES', 'DEFAULT_USERS', 'FX_TO_AED'];
export function applyMasters(m: any) {
  if (!m) return;
  for (const k of MASTER_KEYS) if (m[k] !== undefined) fill((M as any)[k], m[k]);
  const hr = m.hr || {};
  for (const k of Object.keys(hr)) if ((HRM as any)[k] !== undefined) fill((HRM as any)[k], hr[k]);
}

// ---------------------------------------------------------------------------------------------
// what an action changed

/** The parts of a document an action can change after it was created. */
const sig = (d: Doc) => `${d.status}|${d.outstanding ?? ''}|${d.links?.length ?? 0}|${d.einv?.status ?? ''}|${d.approval ?? ''}|${d.posted ?? ''}|${d.schedule?.filter((x) => x.je).length ?? ''}|${d.due ?? ''}|${d.remarks ?? ''}|${d.grand ?? ''}|${d.lines?.length ?? ''}`;
const SMALL = ['approvals', 'audit', 'cheques', 'closedPeriods', 'bankCleared', 'roles', 'users', 'creditLimits', 'thresholds', 'printFormats', 'targets',
  'rebateSchemes', 'pricingRules', 'customFields', 'userDefaults', 'dataFilters', 'attachments', 'einvUsed', 'notes'] as const;

export interface Snap { docs: number; gl: number; sle: number; sigs: Map<string, string>; small: Record<string, string>; hr: Record<string, string> }
export function snapshot(s: State): Snap {
  const small: Record<string, string> = {}; for (const k of SMALL) small[k] = JSON.stringify((s as any)[k]);
  const hr: Record<string, string> = {}; for (const k of Object.keys(s.hr || {})) hr[k] = JSON.stringify((s.hr as any)[k]);
  return { docs: s.docs.length, gl: s.gl.length, sle: s.sle.length, sigs: new Map(s.docs.map((d) => [d.no, sig(d)])), small, hr };
}
export const changed = (b: Snap, s: State) => b.docs !== s.docs.length || b.gl !== s.gl.length || b.sle !== s.sle.length;

/** What changed in a list or map between a JSON snapshot and now: the entries added or changed, and the keys removed. */
const keyOf = (x: any, i: number) => String(x?.id ?? x?.no ?? x?.key ?? (x?.d && x?.c ? `${x.c}|${x.d}` : undefined) ?? x?.name ?? i);
function delta(before: string, now: any): { changed: any; removed: string[] } | any {
  const prev = JSON.parse(before);
  if (Array.isArray(now)) {
    const old = new Map(((prev as any[]) || []).map((x, i) => [keyOf(x, i), JSON.stringify(x)]));
    const keys = new Set(now.map((x, i) => keyOf(x, i)));
    return { changed: now.filter((x, i) => old.get(keyOf(x, i)) !== JSON.stringify(x)), removed: [...old.keys()].filter((k) => !keys.has(k)) };
  }
  if (now && typeof now === 'object') {
    const changed: Record<string, any> = {};
    const removed: string[] = [];
    for (const k of new Set([...Object.keys(prev || {}), ...Object.keys(now)])) {
      if (!(k in now)) removed.push(k);
      else if (JSON.stringify(prev?.[k]) !== JSON.stringify(now[k])) changed[k] = now[k];
    }
    return { changed, removed };
  }
  return now;
}

let refreshTimer: any = null;
export async function persist(a: { type: string; p: any; user: string; ref?: string }, b: Snap, s: State, replay = false): Promise<boolean> {
  const created = s.docs.slice(b.docs);
  const updated = s.docs.slice(0, b.docs).filter((d) => b.sigs.get(d.no) !== sig(d) || (a.p && d.no === a.p.no));
  // the screens' registers and settings are small: sent whole
  const small: Record<string, any> = {};
  for (const k of SMALL) { const now = (s as any)[k]; if (b.small[k] !== JSON.stringify(now)) small[k] = now; }
  const hr: Record<string, any> = {};
  for (const k of Object.keys(s.hr || {})) { const now = (s.hr as any)[k]; if (b.hr[k] !== JSON.stringify(now)) hr[k] = delta(b.hr[k] ?? 'null', now); }
  try {
    await api('lifetime_fitness.ltf_api.apply', { action: a, created, updated, changes: small, hr, gl: s.gl.slice(b.gl), sle: s.sle.slice(b.sle), ...(replay ? { replay: 1 } : {}) });
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => document.dispatchEvent(new CustomEvent('ltf:refresh')), 1500);
    return true;
  } catch (e: any) {
    // a backup being restored counts what could not be replayed instead
    if (!replay) document.dispatchEvent(new CustomEvent('ltf:save-error', { detail: e?.message || String(e) }));
    return false;
  }
}
