export const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

const pad = (n: number) => String(n).padStart(2, '0');
const toISO = (dt: Date) => `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
const parse = (d: string) => new Date(d + 'T00:00:00Z');

export const addDays = (d: string, n: number) => { const x = parse(d); x.setUTCDate(x.getUTCDate() + n); return toISO(x); };
export const addMonths = (d: string, n: number) => { const x = parse(d); x.setUTCMonth(x.getUTCMonth() + n); return toISO(x); };
export const diffDays = (a: string, b: string) => Math.round((parse(a).getTime() - parse(b).getTime()) / 864e5);
export const dow = (d: string) => parse(d).getUTCDay();
export const monthEnd = (d: string) => { const x = parse(d.slice(0, 7) + '-01'); x.setUTCMonth(x.getUTCMonth() + 1); x.setUTCDate(0); return toISO(x); };
export const daysInMonth = (ym: string) => Number(monthEnd(ym + '-01').slice(8));

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const fmtDate = (d?: string) => (d ? `${d.slice(8, 10)} ${MON[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}` : '');
export const fmtMonth = (ym: string) => `${MON[Number(ym.slice(5, 7)) - 1]} ${ym.slice(2, 4)}`;
export const monthName = (m: number) => MON[m];

export const fmtNum = (n: number, d = 2) => (Number.isFinite(n) ? n : 0).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
export const fmtMoney = (n: number, cur?: string, d = 2) => `${cur ? cur + ' ' : ''}${n < 0 ? '-' : ''}${fmtNum(Math.abs(n), d)}`;
export const fmtCompact = (n: number, cur?: string) => {
  const a = Math.abs(n); const s = n < 0 ? '-' : '';
  const v = a >= 1e6 ? fmtNum(a / 1e6, 2) + 'M' : a >= 1e3 ? fmtNum(a / 1e3, 1) + 'K' : fmtNum(a, 0);
  return `${cur ? cur + ' ' : ''}${s}${v}`;
};
export const fmtPct = (n: number, d = 1) => `${Number.isFinite(n) ? fmtNum(n, d) : '0.0'}%`;

/** Deterministic pseudo-random generator so the demo data is identical on every load. */
export function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return {
    next, int: (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1)),
    pick: <T,>(arr: T[]) => arr[Math.floor(next() * arr.length)],
    weighted: <T,>(arr: T[], w: (x: T) => number) => { const tot = arr.reduce((s, x) => s + w(x), 0); let r = next() * tot; for (const x of arr) { r -= w(x); if (r <= 0) return x; } return arr[arr.length - 1]; },
    chance: (p: number) => next() < p,
  };
}

export function toCSV(rows: (string | number)[][]) {
  return '﻿' + rows.map((r) => r.map((v) => { const s = typeof v === 'number' && !Number.isInteger(v) ? String(Math.round(v * 100) / 100) : String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(',')).join('\r\n');
}
export function download(name: string, content: string, type = 'text/csv;charset=utf-8') {
  const blob = new Blob([content], { type }); const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
