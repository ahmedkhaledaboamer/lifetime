import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDownRight, ArrowUpRight, Minus, X, Inbox, FlaskConical } from 'lucide-react';
import { COMPANIES, CompanyId } from '../data/masters';
import { fmtMoney, fmtCompact } from '../lib/format';

export const BRAND = { name: 'Apexaora Innovations', product: 'Apexaora ERP', logo: import.meta.env.BASE_URL + 'brand/apexaora-logo.jpg', logoAlt: 'Apexaora Innovations', client: 'Life Time Fitness Trading' };
export const CLIENT_BRAND = { logo: import.meta.env.BASE_URL + 'brand/lifetime-fitness-logo.png', mark: import.meta.env.BASE_URL + 'brand/lifetime-fitness-mark.png', alt: 'Lifetime Fitness' };

/** Client logo, used as supplied (carousel arrows removed). Its light grey background is kept by a matching plate. */
export function ClientLogo() {
  return (
    <span className="client-logo">
      <img className="cl-full" src={CLIENT_BRAND.logo} alt={CLIENT_BRAND.alt} />
      <img className="cl-mark" src={CLIENT_BRAND.mark} alt={CLIENT_BRAND.alt} />
    </span>
  );
}

/**
 * Official Apexaora Innovations logo (public/brand/apexaora-logo.jpg), used as supplied.
 * The artwork has black lettering on white, so on dark surfaces it sits on a white plate
 * instead of being recoloured. Height is fixed and width follows the original aspect ratio.
 */
export function Logo({ compact, dark, height }: { compact?: boolean; dark?: boolean; height?: number }) {
  const [ok, setOk] = useState(true);
  const h = height ?? (compact ? 40 : 84);
  if (ok) return (
    <span className={`logo-plate${dark ? ' on-light' : ''}`} style={{ height: h + (dark ? 0 : 8) }}>
      <img src={BRAND.logo} alt={BRAND.logoAlt} style={{ height: h, width: 'auto', display: 'block' }} onError={() => setOk(false)} />
    </span>
  );
  return (
    <span style={{ display: 'inline-flex', alignItems: 'baseline', gap: 6, color: dark ? 'var(--text)' : '#fff', whiteSpace: 'nowrap' }}>
      <span style={{ fontWeight: 800, letterSpacing: '.08em', fontSize: compact ? 13 : 15 }}>{compact ? 'AA' : 'APEXAORA'}</span>
      {!compact && <span style={{ fontWeight: 500, fontSize: 11, opacity: 0.65, letterSpacing: '.12em' }}>ERP</span>}
    </span>
  );
}

const TONES: [RegExp, string][] = [
  [/^(Paid|Completed|Submitted|Approved|Cleared|Accepted|Reported|Ordered|In Stock|Active|Delivered|Posted|Profitable|Open period|Quotes Received)$/i, 'success'],
  [/(Overdue|Rejected|Bounced|Cancelled|Lost|Expired|loss|Inactive|Closed)/i, 'danger'],
  [/(Pending|Unpaid|Draft|Returned|Partly|To Bill|In Hand|Awaiting|Near|Break-even|Due|Issued|RFQ Sent)/i, 'warning'],
  [/(To Deliver|To Receive|Open|Deposited|Return|In Transit)/i, 'info'],
];
export const tone = (s: string) => TONES.find(([re]) => re.test(s))?.[1] ?? '';
export function Badge({ children, t, plain }: { children: React.ReactNode; t?: string; plain?: boolean }) {
  return <span className={`badge ${t ?? tone(String(children))} ${plain ? 'plain' : ''}`}>{children}</span>;
}
export function CoTag({ c }: { c: CompanyId }) { return <span className="co-tag" style={{ background: COMPANIES[c].color }} title={COMPANIES[c].name}>{c}</span>; }
export function Sim({ label = 'Simulated' }: { label?: string }) { return <span className="sim" title="Demonstration only. Not connected to a live regulatory service."><FlaskConical size={12} />{label}</span>; }
export const Money = ({ v, cur, compact, className }: { v: number; cur?: string; compact?: boolean; className?: string }) => <span className={`num ${className ?? ''}`}>{compact ? fmtCompact(v, cur) : fmtMoney(v, cur)}</span>;

export function Delta({ cur, prev, invert }: { cur: number; prev: number; invert?: boolean }) {
  if (!prev) return <span className="delta flat"><Minus size={11} />n/a</span>;
  const pct = ((cur - prev) / Math.abs(prev)) * 100; const up = pct > 0.05, down = pct < -0.05;
  const good = invert ? down : up; const bad = invert ? up : down;
  return <span className={`delta ${good ? 'up' : bad ? 'down' : 'flat'}`}>{up ? <ArrowUpRight size={12} /> : down ? <ArrowDownRight size={12} /> : <Minus size={11} />}{Math.abs(pct).toFixed(1)}%</span>;
}

export function PageHeader({ title, sub, crumbs, actions, hero, eyebrow }: { title: React.ReactNode; sub?: React.ReactNode; crumbs?: [string, string?][]; actions?: React.ReactNode; hero?: boolean; eyebrow?: React.ReactNode }) {
  return (
    <div className={`page-head${hero ? ' hero' : ''}`}>
      <div className="grow">
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        {crumbs && <div className="crumbs">{crumbs.map(([l, to], i) => <React.Fragment key={i}>{i > 0 && ' / '}{to ? <Link to={to}>{l}</Link> : l}</React.Fragment>)}</div>}
        <h1>{title}</h1>{sub && <div className="sub">{sub}</div>}
      </div>
      {actions && <div className="row wrap no-print">{actions}</div>}
    </div>
  );
}
export function Card({ title, sub, actions, children, flush, className, style }: { title?: React.ReactNode; sub?: React.ReactNode; actions?: React.ReactNode; children?: React.ReactNode; flush?: boolean; className?: string; style?: React.CSSProperties }) {
  return (
    <section className={`card ${className ?? ''}`} style={style}>
      {(title || actions) && <div className="card-h"><div className="grow"><h3>{title}</h3>{sub && <div className="sub">{sub}</div>}</div>{actions}</div>}
      <div className={`card-b ${flush ? 'flush' : ''}`}>{children}</div>
    </section>
  );
}
export function Modal({ title, onClose, children, footer, size }: { title: React.ReactNode; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode; size?: 'wide' | 'mid' }) {
  useEffect(() => { const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h); }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${size ?? ''}`} role="dialog" aria-modal="true">
        <div className="modal-h"><h3>{title}</h3><button className="btn ghost icon sm no-print" aria-label="Close" onClick={onClose}><X size={16} /></button></div>
        <div className="modal-b">{children}</div>
        {footer && <div className="modal-f no-print">{footer}</div>}
      </div>
    </div>
  );
}
export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: [T, string][]; value: T; onChange: (v: any) => void }) {
  return <div className="tabs no-print" role="tablist">{tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={value === k} className={value === k ? 'on' : ''} onClick={() => onChange(k)}>{l}</button>)}</div>;
}
export function Seg<T extends string>({ options, value, onChange }: { options: [T, string][]; value: T; onChange: (v: any) => void }) {
  return <div className="seg">{options.map(([k, l]) => <button key={k} className={value === k ? 'on' : ''} onClick={() => onChange(k)}>{l}</button>)}</div>;
}
export function Field({ label, children, hint, error }: { label: string; children: React.ReactNode; hint?: string; error?: string }) {
  return <div className="field"><label>{label}</label>{children}{error ? <div className="err">{error}</div> : hint && <div className="hint">{hint}</div>}</div>;
}
export function Empty({ title, body, action, icon }: { title: string; body?: React.ReactNode; action?: React.ReactNode; icon?: React.ReactNode }) {
  return <div className="empty"><div className="e-ic">{icon ?? <Inbox size={20} />}</div><div style={{ fontWeight: 650, color: 'var(--text)' }}>{title}</div>{body && <div className="small" style={{ maxWidth: 380 }}>{body}</div>}{action}</div>;
}
export function Progress({ pct, tone: t }: { pct: number; tone?: string }) { return <div className={`progress ${t ?? (pct > 90 ? 'bad' : pct > 75 ? 'warn' : '')}`}><i style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} /></div>; }
export function Steps({ steps, current }: { steps: [string, string?][]; current: number }) {
  return <div className="steps">{steps.map(([l, sub], i) => <div key={i} className={`st ${i < current ? 'done' : i === current ? 'cur' : ''}`}><span className="k">{i < current ? '✓' : i + 1}</span><span>{l}{sub && <div className="xs mono faint">{sub}</div>}</span></div>)}</div>;
}
export function Loading({ label = 'Loading company books…' }: { label?: string }) {
  return (
    <div style={{ height: '100vh', display: 'grid', placeItems: 'center', background: 'var(--bg)' }}>
      <div className="col" style={{ alignItems: 'center', gap: 14 }}>
        <span className="client-logo" style={{ width: 320, padding: '18px 20px', borderRadius: 16, boxShadow: '0 12px 32px rgba(0,0,0,.18), 0 0 0 1px rgba(250,78,29,.25)' }}>
          <img className="cl-full" src={CLIENT_BRAND.logo} alt={CLIENT_BRAND.alt} />
        </span>
        <div className="skeleton" style={{ width: 220, height: 6 }} />
        <div className="small muted">{label}</div>
      </div>
    </div>
  );
}
