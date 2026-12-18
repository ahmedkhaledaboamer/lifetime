import React, { useState } from 'react';
import { Eye, EyeOff, LogIn, Info } from 'lucide-react';
import { Logo, Modal, Field, BRAND, ClientLogo } from '../components/ui';

/** A "Demo: sign in as" account (lifetime_fitness.ltf_api.login_users). */
export interface LoginUser { id: string; name: string; email: string; role: string; companies: string[]; active: boolean }

/** Where to go once signed in: the page that sent the visitor here (a path of this site), else the dashboard. */
function target() {
  const to = new URLSearchParams(window.location.search).get('redirect-to') || '';
  return to.startsWith('/') && !to.startsWith('//') && !to.startsWith('/ltf/login') ? to : '/ltf/dashboard';
}

/** The demo's sign-in page. Signing in is Frappe's (/api/method/login): the session it opens is the user's ERP session. */
export function Login({ users }: { users: LoginUser[] }) {
  const [email, setEmail] = useState(''); const [pw, setPw] = useState(''); const [show, setShow] = useState(false);
  const [remember, setRemember] = useState(true); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const [forgot, setForgot] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr('');
    const id = email.trim();
    // the demo's checks for an email address; Frappe's own accounts (Administrator) sign in by name
    if (id.includes('@') || !id) {
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(id)) return setErr('Enter a valid email address.');
      if (pw.length < 8) return setErr('Password must be at least 8 characters.');
    } else if (!pw) return setErr('Email or password is incorrect.');
    setBusy(true);
    try {
      const r = await fetch('/api/method/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ usr: id, pwd: pw }) });
      if (r.ok) { window.location.replace(target()); return; }
      const body = await r.json().catch(() => ({}));
      const msg = String(body.message || body.exc_type || '');
      if (/disabled/i.test(msg)) setErr('This user is deactivated. Ask a Super Admin to reactivate it.');
      else if (r.status === 417 || /too many|blocked|locked/i.test(msg)) setErr(msg.replace(/<[^>]+>/g, '') || 'Too many failed attempts. Try again later.');
      else setErr('Email or password is incorrect.');
    } catch { setErr('The server could not be reached. Try again.'); }
    finally { setBusy(false); }
  };
  void remember;
  return (
    <div className="login">
      <div className="l-brand">
        <div className="lb-top">
          <ClientLogo />
          <div className="lb-rule"><i />ERP<i /></div>
        </div>
        <div className="lb-mid">
          <div className="lb-welcome">Welcome</div>
          <h1>One ERP for UAE, Saudi Arabia and Qatar.</h1>
          <p>An ERP by {BRAND.name}, set up for <b>Lifetime Fitness Store</b>.</p>
        </div>
        <div className="lb-foot">
          <Skyline />
          <div className="lb-place"><span>Dubai · Riyadh · Doha</span><i /><span className="ar" lang="ar">دبي · الرياض · الدوحة</span></div>
          <div className="lb-powered"><Logo height={18} />Powered by <b>{BRAND.product}</b></div>
          <div className="lb-copy">© {new Date().getFullYear()} {BRAND.name}. Demonstration environment with fictional data.</div>
        </div>
      </div>
      <div className="l-form">
        <div className="l-card">
          <div className="show-sm" style={{ marginBottom: 18 }}><ClientLogo /></div>
          <div className="lc-eyebrow"><span className="ar" lang="ar">مرحباً بك</span><i />Welcome</div>
          <h2>Sign in</h2>
          <p className="muted" style={{ marginTop: 6 }}>Use your {BRAND.product} account.</p>
          <form onSubmit={submit} className="col" style={{ gap: 14, marginTop: 20 }} noValidate>
            <Field label="Email"><input className="input lg" type="email" aria-label="Email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@company.com" autoFocus /></Field>
            <Field label="Password">
              <div style={{ position: 'relative' }}>
                <input className="input lg" style={{ paddingRight: 44 }} type={show ? 'text' : 'password'} aria-label="Password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} />
                <button type="button" className="btn ghost sm icon" style={{ position: 'absolute', right: 8, top: 8 }} onClick={() => setShow(!show)} aria-label={show ? 'Hide password' : 'Show password'}>{show ? <EyeOff size={16} /> : <Eye size={16} />}</button>
              </div>
            </Field>
            <div className="row between">
              <label className="check"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />Remember me</label>
              <button type="button" className="btn ghost sm" onClick={() => setForgot(true)}>Forgot password?</button>
            </div>
            {err && <div className="callout danger" role="alert">{err}</div>}
            <button className="btn primary lc-submit" disabled={busy}><LogIn size={16} />{busy ? 'Signing in…' : 'Sign in'}</button>
          </form>
          <div className="lc-demo">
            <div className="lc-demo-h">Demo: sign in as</div>
            <div className="lc-demo-note"><Info size={14} />Use the demo password you were given. Pick a role to see how access changes.</div>
            <div className="lc-grid">
              {users.filter((u) => u.active).slice(0, 8).map((u) => (
                <button type="button" key={u.id} className={`demo-acc${email === u.email ? ' on' : ''}`} aria-label={`Use the ${u.role} demo account, ${u.name}`} onClick={() => setEmail(u.email)}>
                  <span className="avatar" style={{ width: 30, height: 30, fontSize: 11 }}>{u.name.split(' ').map((x) => x[0]).slice(0, 2).join('')}</span>
                  <span className="col grow" style={{ gap: 1, minWidth: 0 }}><b className="da-name">{u.name}</b><span className="da-role">{u.role} · {u.companies.join(', ')}</span></span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
      {forgot && (
        <Modal title="Reset your password" onClose={() => setForgot(false)} footer={<button className="btn primary" onClick={() => setForgot(false)}>Close</button>}>
          <p style={{ marginTop: 0 }}>In a live deployment, a reset link is emailed to the address on your account and expires after 30 minutes.</p>
          <p className="muted">This demonstration has no mail server, so no email is sent. Ask your system administrator for the demo password.</p>
        </Modal>
      )}
    </div>
  );
}

/** Line-art skyline drawn for this page (generic towers, not a specific building set). */
function Skyline() {
  const b: [number, number, number][] = [[0, 70, 40], [44, 46, 30], [78, 96, 34], [116, 60, 26], [146, 120, 22], [172, 84, 36], [212, 52, 28], [244, 150, 18], [266, 100, 30], [300, 64, 40], [344, 132, 24], [372, 78, 34], [410, 56, 30], [444, 108, 26], [474, 72, 38], [516, 48, 34], [554, 90, 28], [586, 62, 34]];
  return (
    <svg className="lb-sky" viewBox="0 0 620 190" preserveAspectRatio="xMidYMax meet" aria-hidden="true">
      {b.map(([x, h, w], i) => <rect key={i} x={x} y={190 - h} width={w} height={h} rx="1" />)}
      <path d="M253 40 L253 20 M249 40 L257 40" />
      <path d="M157 70 L157 54" />
      <path d="M356 58 L356 44" />
    </svg>
  );
}
