import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Send, Printer, CheckCircle2, Loader2, Info, FileCode2 } from 'lucide-react';
import { useApp } from '../app/context';
import { useERP } from '../engine/store';
import * as R from '../engine/reports';
import { Doc, State, companyCur } from '../engine/core';
import { fakeId } from '../engine/seed';
import { COMPANIES, CompanyId, CUSTOMER } from '../data/masters';
import { fmtDate, fmtMoney, fmtNum } from '../lib/format';
import { DataTable } from '../components/DataTable';
import { Badge, Card, Empty, Modal, PageHeader, Sim, Tabs, Progress, CoTag } from '../components/ui';
import { PrintDoc, partyName } from './Docs';

const QUARTERS = (y: string) => [1, 2, 3, 4].map((q) => ({ id: `${y}-Q${q}`, from: `${y}-${String(q * 3 - 2).padStart(2, '0')}-01`, to: `${y}-${String(q * 3).padStart(2, '0')}-${q === 1 || q === 4 ? '31' : '30'}` }));
export function vatReturn(s: State, c: CompanyId, from: string, to: string) {
  let sales = 0, outVat = 0, zero = 0, ret = 0, retVat = 0, purch = 0, inVat = 0, imports = 0, rcBase = 0, rcVat = 0, impBase = 0, impVat = 0;
  for (const d of s.docs) {
    if (d.c !== c || d.d < from || d.d > to) continue;
    if (d.type === 'Sales Invoice') {
      // advances already declared on their advance invoice are not declared again on the final invoice
      const an = (d.adv ?? []).reduce((a, x) => a + x.net, 0), at = (d.adv ?? []).reduce((a, x) => a + x.tax, 0);
      if (d.isReturn) { ret += d.net; retVat += d.tax; } else if (d.tax) { sales += d.net - an; outVat += d.tax - at; } else zero += d.net - an;
    }
    if (d.type === 'Advance Invoice') { if (d.tax) { sales += d.net; outVat += d.tax; } else zero += d.net; }
    if (d.type === 'Rebate Note') { ret += d.net; retVat += d.tax; }
    if (d.type === 'Expense Voucher' || d.type === 'Prepaid Expense') { if (d.tax) { purch += d.net; inVat += d.tax; } }
    if (d.type === 'Purchase Return') {
      if (d.impVat) { if (d.impVat.mode === 'Reverse charge') { rcBase -= d.impVat.base; rcVat -= d.impVat.vat; } else { impBase -= d.impVat.base; impVat -= d.impVat.vat; } }
      else if (d.cur === companyCur(c) && d.tax) { purch -= d.net; inVat -= d.tax; } else imports -= d.net * d.ex;
    }
    if (d.type === 'Purchase Invoice') {
      if (d.impVat) { if (d.impVat.mode === 'Reverse charge') { rcBase += d.impVat.base; rcVat += d.impVat.vat; } else { impBase += d.impVat.base; impVat += d.impVat.vat; } }
      else if (d.cur === companyCur(c) && d.tax) { purch += d.net; inVat += d.tax; } else imports += d.net * d.ex;
    }
  }
  // reverse-charge VAT is declared as output and recovered as input in the same return, so it nets to nil
  return { sales, outVat, zero, ret, retVat, purch, inVat, imports, rcBase, rcVat, impBase, impVat, inputTotal: inVat + rcVat + impVat, net: outVat + rcVat - retVat - inVat - rcVat - impVat };
}

function VatCard({ c }: { c: CompanyId }) {
  const s = useERP(); const year = s.today.slice(0, 4); const qs = QUARTERS(year).filter((q) => q.from <= s.today);
  const [q, setQ] = useState(qs[qs.length - 1].id); const sel = qs.find((x) => x.id === q)!; const r = vatReturn(s, c, sel.from, sel.to < s.today ? sel.to : s.today); const cur = companyCur(c);
  const row = (box: string, l: string, a: number, v?: number) => <tr><td className="mono xs">{box}</td><td>{l}</td><td className="r num">{fmtNum(a)}</td><td className="r num">{v != null ? fmtNum(v) : ''}</td></tr>;
  return (
    <Card title={`VAT return · ${COMPANIES[c].vatRate}%`} sub={`${COMPANIES[c].taxIdLabel} ${COMPANIES[c].taxId} · quarterly`} flush actions={<select className="select sm" style={{ width: 120 }} value={q} onChange={(e) => setQ(e.target.value)} aria-label="Quarter">{qs.map((x) => <option key={x.id}>{x.id}</option>)}</select>}>
      <table className="t"><thead><tr><th>Box</th><th>Description</th><th className="r">Amount ({cur})</th><th className="r">VAT ({cur})</th></tr></thead><tbody>
        {row('1', 'Standard-rated supplies', r.sales, r.outVat)}{row('2', 'Zero-rated / inter-company supplies', r.zero, 0)}{row('3', 'Credit notes issued', -r.ret, -r.retVat)}
        {c === 'AE' && row('4', 'Imports of goods under reverse charge (VAT due)', r.rcBase, r.rcVat)}
        <tr className="sub"><td /><td><b>Total output VAT</b></td><td /><td className="r num"><b>{fmtNum(r.outVat - r.retVat + r.rcVat)}</b></td></tr>
        {row(c === 'AE' ? '5' : '4', 'Standard-rated domestic expenses and purchases', r.purch, r.inVat)}
        {c === 'AE' ? row('6', 'Reverse-charge VAT on imports recovered', r.rcBase, r.rcVat) : row('5', 'Imports: VAT paid to customs, recovered', r.impBase, r.impVat)}
        <tr className="sub"><td /><td><b>Total recoverable input VAT</b></td><td /><td className="r num"><b>{fmtNum(r.inputTotal)}</b></td></tr>
        <tr className="total"><td /><td>Net VAT {r.net >= 0 ? 'payable' : 'refundable'}</td><td /><td className="r num">{fmtNum(r.net)}</td></tr></tbody></table>
      <div className="card-b small muted">Figures come from posted invoices in {sel.id}. A live system files the return on the authority’s portal; this demo prepares the figures only. {c === 'AE' ? 'Imports from outside the UAE are self-assessed under the reverse charge: the VAT is declared and recovered in the same return, so it costs nothing in cash.' : 'VAT on imports is paid to customs at clearance and then recovered as input VAT.'}</div>
    </Card>
  );
}

function EinvSim({ d, onClose }: { d: Doc; onClose: () => void }) {
  const { run } = useApp(); const ksa = d.c === 'SA'; const b2c = CUSTOMER[d.party!]?.group === 'Walk-in';
  const steps = ksa ? ['Build UBL 2.1 XML with invoice hash and counter', 'Sign with the EGS unit stamp', b2c ? 'Report to ZATCA (simplified invoice)' : 'Send to ZATCA for clearance', 'Embed QR code in the PDF/A-3'] : ['Validate against the UAE PINT AE data model', 'Send to the Accredited Service Provider', 'Deliver to the buyer’s service provider', 'Report tax data to the FTA'];
  const [i, setI] = useState(0); const [done, setDone] = useState(false);
  useEffect(() => { if (i < steps.length) { const t = setTimeout(() => setI(i + 1), 650); return () => clearTimeout(t); } if (!done) { if (run('einvoice', { no: d.no, id: fakeId(d.no) }, `${d.no} ${ksa ? (b2c ? 'reported' : 'cleared') : 'accepted'} (simulated)`)) setDone(true); else onClose(); } }, [i]);
  return (
    <Modal title={<span className="row">E-invoice submission · {d.no} <Sim /></span>} onClose={onClose} footer={<button className="btn primary" disabled={!done} onClick={onClose}>Close</button>}>
      <div className="callout warning mb-16"><Info size={16} /><div>Demonstration only. No data leaves your browser and no tax authority or service provider is contacted. A live rollout connects through an accredited provider{ksa ? ' and ZATCA-onboarded EGS units' : ''}.</div></div>
      <div className="col" style={{ gap: 10 }}>{steps.map((x, j) => <div key={x} className="row">{j < i ? <CheckCircle2 size={18} style={{ color: 'var(--success)' }} /> : j === i ? <Loader2 size={18} className="spin" /> : <span style={{ width: 18, height: 18, borderRadius: 9, border: '2px solid var(--border-strong)' }} />}<span style={{ color: j <= i ? 'var(--text)' : 'var(--text-3)' }}>{x}</span></div>)}</div>
      {done && <div className="callout success mt-16"><CheckCircle2 size={16} /><div><b>{ksa ? (b2c ? 'Reported' : 'Cleared') : 'Accepted'} (simulated)</b><div className="xs mono">UUID {fakeId(d.no)}</div></div></div>}
    </Modal>
  );
}

function EinvTable({ c }: { c: CompanyId }) {
  const s = useERP(); const { can } = useApp(); const nav = useNavigate(); const [qs] = useSearchParams();
  const [st, setSt] = useState<'Pending' | 'Done' | ''>('Pending'); const [sim, setSim] = useState<Doc | null>(null); const [print, setPrint] = useState<Doc | null>(null);
  useEffect(() => { const n = qs.get('inv'); const d = n ? s.idx.get(n) : undefined; if (d?.einv?.status === 'Pending' && can('tax', 'write')) setSim(d); }, []);
  const rows = useMemo(() => s.docs.filter((d) => d.c === c && d.einv && (st === '' || (st === 'Pending' ? d.einv.status === 'Pending' : d.einv.status !== 'Pending'))).slice().reverse(), [s, s.version, c, st]);
  return (
    <Card title="E-invoices" flush actions={<div className="seg">{([['Pending', 'Pending'], ['Done', 'Submitted'], ['', 'All']] as const).map(([k, l]) => <button key={l} className={st === k ? 'on' : ''} onClick={() => setSt(k)}>{l}</button>)}</div>}>
      <DataTable rows={rows} exportName={`einvoices-${c}`} searchKeys={(d) => `${d.no} ${partyName(d)} ${d.einv!.status}`} onRow={(d) => nav(`/doc/${d.no}`)}
        cols={[{ key: 'no', label: 'Invoice', render: (d) => <span className="mono">{d.no}</span> }, { key: 'd', label: 'Date', render: (d) => fmtDate(d.d) }, { key: 'party', label: 'Customer', value: (d) => partyName(d) }, { key: 'kind', label: 'Type', value: (d) => d.einv!.kind ?? '' }, { key: 'grand', label: 'Total', align: 'r', render: (d) => fmtMoney(d.grand, d.cur) }, { key: 'st', label: 'Status', render: (d) => <Badge>{d.einv!.status}</Badge>, value: (d) => d.einv!.status },
          { key: 'act', label: '', sortable: false, csv: false, render: (d) => <span className="row" style={{ gap: 4 }} onClick={(e) => e.stopPropagation()}>{d.einv!.status === 'Pending' && can('tax', 'write') && <button className="btn sm primary" onClick={() => setSim(d)}><Send size={13} />Submit</button>}<button className="btn sm" onClick={() => setPrint(d)}><Printer size={13} />Print</button></span> }]} />
      {sim && <EinvSim d={sim} onClose={() => setSim(null)} />}
      {print && <PrintDoc d={print} onClose={() => setPrint(null)} />}
    </Card>
  );
}

export function TaxUAE() {
  const s = useERP(); const { allowed } = useApp(); if (!allowed.includes('AE')) return <Card><Empty title="No access to LTF UAE" /></Card>;
  const used = s.docs.filter((d) => d.c === 'AE' && d.einv && d.einv.status !== 'Pending' && d.einv.at?.startsWith(s.today.slice(0, 4))).length;
  return (
    <div>
      <PageHeader title={<span className="row">UAE VAT & e-invoicing <Sim label="E-invoicing simulated" /></span>} crumbs={[['Tax & E-Invoicing'], ['UAE']]} sub="VAT at 5% on standard-rated supplies. E-invoices go through an Accredited Service Provider in the PINT AE format; this demo simulates that exchange." />
      <div className="grid g3 mb-16">
        <Card><div className="xs muted">E-invoices submitted this year</div><div style={{ fontSize: 20, fontWeight: 700 }}>{used.toLocaleString()} <span className="small muted">of 10,000 allowance</span></div><Progress pct={(used / 10000) * 100} /><div className="xs muted mt-8">Allowance based on one TRN and 10,000 invoices a year</div></Card>
        <Card><div className="xs muted">Waiting for submission</div><div style={{ fontSize: 20, fontWeight: 700 }}>{s.docs.filter((d) => d.c === 'AE' && d.einv?.status === 'Pending').length}</div><div className="xs muted">Inter-company invoices are out of scope</div></Card>
        <Card><div className="xs muted">Format</div><b>PINT AE (Peppol)</b><div className="xs muted">Five-corner model: supplier → ASP → buyer’s ASP → buyer, with tax data to the FTA</div></Card>
      </div>
      <EinvTable c="AE" /><div className="mt-16"><VatCard c="AE" /></div>
    </div>
  );
}
export function TaxKSA() {
  const s = useERP(); const { allowed } = useApp(); if (!allowed.includes('SA')) return <Card><Empty title="No access to LTF KSA" /></Card>;
  return (
    <div>
      <PageHeader title={<span className="row">KSA VAT & ZATCA <Sim label="ZATCA simulated" /></span>} crumbs={[['Tax & E-Invoicing'], ['KSA']]} sub="VAT at 15%. Phase 2 e-invoicing: standard (B2B) invoices are cleared before they reach the buyer; simplified (B2C) invoices are reported within 24 hours. Invoices print in Arabic and English with a QR code." />
      <div className="grid g3 mb-16">
        <Card><div className="xs muted">Cleared / reported</div><div style={{ fontSize: 20, fontWeight: 700 }}>{s.docs.filter((d) => d.c === 'SA' && d.einv && d.einv.status !== 'Pending').length.toLocaleString()}</div></Card>
        <Card><div className="xs muted">Waiting</div><div style={{ fontSize: 20, fontWeight: 700 }}>{s.docs.filter((d) => d.c === 'SA' && d.einv?.status === 'Pending').length}</div></Card>
        <Card><div className="row"><FileCode2 size={16} /><b>QR code</b></div><div className="xs muted">The printed QR encodes seller name, VAT number, timestamp, total and VAT in TLV format, and scans with any QR reader. A live system adds ZATCA’s cryptographic stamp.</div></Card>
      </div>
      <EinvTable c="SA" /><div className="mt-16"><VatCard c="SA" /></div>
    </div>
  );
}
export function TaxQatar() {
  const s = useERP(); const { allowed } = useApp(); const y = s.today.slice(0, 4); if (!allowed.includes('QA')) return <Card><Empty title="No access to LTF Qatar" /></Card>;
  const sales = s.docs.filter((d) => d.c === 'QA' && d.type === 'Sales Invoice' && d.d.startsWith(y)).reduce((a, d) => a + (d.isReturn ? -d.net : d.net), 0);
  return (
    <div>
      <PageHeader title="Qatar tax" crumbs={[['Tax & E-Invoicing'], ['Qatar']]} sub="Qatar has not introduced VAT. LTF Qatar invoices at 0% today, with a VAT template ready to switch on when the law takes effect." />
      <div className="grid g3 mb-16">
        <Card><div className="xs muted">Sales this year</div><div style={{ fontSize: 20, fontWeight: 700 }}>{fmtMoney(sales, 'QAR', 0)}</div><div className="xs muted">No VAT charged</div></Card>
        <Card><div className="xs muted">VAT template</div><b>Qatar VAT (inactive)</b><div className="xs muted">Prepared, rate to be confirmed when the law is published</div></Card>
        <Card><div className="xs muted">Readiness</div><b>Invoice layout and tax fields in place</b><div className="xs muted">Company CR number already printed on every invoice</div></Card>
      </div>
      <div className="callout neutral"><Info size={16} />When Qatar announces VAT, enabling it means setting the rate on the template and the effective date. Historic invoices are not affected.</div>
    </div>
  );
}
export function TaxTemplates() {
  const rows = [
    { c: 'AE' as CompanyId, name: 'UAE VAT 5%', rate: 5, acc: '2200 VAT Output / 1400 VAT Input', applies: 'Local sales and purchases', active: true },
    { c: 'AE' as CompanyId, name: 'UAE Zero-rated / out of scope', rate: 0, acc: '—', applies: 'Inter-company supplies to KSA and Qatar, exports', active: true },
    { c: 'AE' as CompanyId, name: 'UAE Reverse charge (imports)', rate: 5, acc: '2200 VAT Output and 1400 VAT Input, same amount', applies: 'Goods bought from suppliers outside the UAE', active: true },
    { c: 'SA' as CompanyId, name: 'KSA VAT 15%', rate: 15, acc: '2200 VAT Output / 1400 VAT Input', applies: 'Local sales and purchases', active: true },
    { c: 'SA' as CompanyId, name: 'KSA Import VAT 15% (customs)', rate: 15, acc: '1400 VAT Input / 2300 Freight & Customs Payable', applies: 'Goods imported into KSA, including inter-company stock from UAE', active: true },
    { c: 'QA' as CompanyId, name: 'Qatar No VAT', rate: 0, acc: '—', applies: 'All transactions today', active: true },
    { c: 'QA' as CompanyId, name: 'Qatar VAT (future)', rate: 0, acc: '2200 / 1400', applies: 'Ready for when VAT is introduced', active: false },
  ];
  return (
    <div>
      <PageHeader title="Tax templates" crumbs={[['Tax & E-Invoicing'], ['Tax Templates']]} sub="Templates pick the rate and ledger accounts automatically from the company and the party." />
      <Card flush><table className="t"><thead><tr><th>Co.</th><th>Template</th><th className="r">Rate</th><th>Accounts</th><th>Applies to</th><th>Status</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.name}><td><CoTag c={r.c} /></td><td><b style={{ fontWeight: 600 }}>{r.name}</b></td><td className="r num">{r.rate}%</td><td className="small">{r.acc}</td><td className="small muted">{r.applies}</td><td><Badge t={r.active ? 'success' : ''}>{r.active ? 'Active' : 'Inactive'}</Badge></td></tr>)}</tbody></table></Card>
    </div>
  );
}

// ---------------- corporate tax, Zakat and income tax ----------------
const TAX_INFO: Record<CompanyId, { title: string; sub: string; due: string }> = {
  AE: { title: 'UAE corporate tax', sub: '9% on taxable income above AED 375,000 (Federal Tax Authority)', due: 'Return and payment due within 9 months of the financial year end' },
  SA: { title: 'KSA Zakat and income tax', sub: 'Zakat on the Saudi / GCC-owned share, 20% income tax on the foreign-owned share (ZATCA)', due: 'Return and payment due within 120 days of the financial year end' },
  QA: { title: 'Qatar income tax', sub: '10% on profits attributable to foreign (non-GCC) ownership (General Tax Authority)', due: 'Return due within 4 months of the financial year end' },
};

export function TaxProfit() {
  const s = useERP(); const { allowed, can, run } = useApp(); const year = s.today.slice(0, 4);
  const [gcc, setGcc] = useState<Record<CompanyId, number>>({ AE: 100, SA: 100, QA: 51 });
  const write = can('tax', 'write');
  const post = (c: CompanyId, r: ReturnType<typeof R.profitTax>) => {
    const x = Math.abs(r.diff); const up = r.diff > 0;
    run('journal', {
      c, d: s.today, title: `${TAX_INFO[c].title} provision · FY ${year} year to date`,
      remarks: c === 'AE' ? 'Estimate on accounting profit, no tax adjustments.' : `Estimate. Ownership assumed: ${gcc[c]}% Saudi / Qatari or GCC, ${100 - gcc[c]}% foreign.`,
      lines: [{ a: '7100', dr: up ? x : 0, cr: up ? 0 : x }, { a: '2500', dr: up ? 0 : x, cr: up ? x : 0 }],
    }, (je: Doc) => `${je.no} posted: provision ${up ? 'increased' : 'reduced'} by ${fmtMoney(x, companyCur(c), 2)}`);
  };
  return (
    <div>
      <PageHeader title="Corporate tax & Zakat" crumbs={[['Tax & E-Invoicing'], ['Corporate Tax & Zakat']]}
        sub={`Year-to-date estimate of the tax on profit for each company, FY ${year}. Posting books the provision: Dr 7100 Corporate tax / Zakat expense, Cr 2500 Corporate tax & Zakat payable.`} />
      <div className="callout warning mb-16"><Info size={16} /><div>Estimates for the demo. They start from accounting profit and apply no tax adjustments (non-deductible costs, exempt income, losses brought forward). The real figures come from the client’s tax adviser and the filed returns.</div></div>
      <div className="grid g3 mb-16">
        {allowed.map((c) => {
          const r = R.profitTax(s, c, year, gcc[c]); const cur = companyCur(c);
          return (
            <Card key={c} title={<span className="row"><CoTag c={c} /> {TAX_INFO[c].title}</span>} sub={TAX_INFO[c].sub} flush>
              {c !== 'AE' && <div className="card-b row" style={{ gap: 8 }}><label className="small" htmlFor={`own-${c}`}>{c === 'SA' ? 'Saudi / GCC ownership' : 'Qatari / GCC ownership'}</label>
                <input id={`own-${c}`} className="input sm num" style={{ width: 80 }} type="number" min={0} max={100} value={gcc[c]} onChange={(e) => setGcc({ ...gcc, [c]: Math.min(100, Math.max(0, Number(e.target.value) || 0)) })} /><span className="small muted">% (demo assumption)</span></div>}
              <table className="t"><tbody>{r.lines.map((l) => <tr key={l.label} className={l.kind === 'note' ? '' : l.kind}><td className={l.kind === 'note' ? 'small muted' : 'small'}>{l.label}</td><td className={`r num ${l.kind === 'note' ? 'muted' : ''}`}>{fmtNum(l.amount, 0)}</td></tr>)}
                <tr><td className="small">Provision already booked this year</td><td className="r num">{fmtNum(r.booked, 0)}</td></tr>
                <tr className="sub"><td className="small">{r.diff >= 0 ? 'Still to provide' : 'Over-provided'}</td><td className="r num">{fmtNum(r.diff, 0)}</td></tr></tbody></table>
              <div className="card-b col" style={{ gap: 8 }}>
                <div className="xs muted">{TAX_INFO[c].due}. Amounts in {cur}.</div>
                <button className="btn primary sm" disabled={!write || Math.abs(r.diff) < 0.01} title={!write ? 'Needs tax write access' : undefined} onClick={() => post(c, r)}>
                  {Math.abs(r.diff) < 0.01 ? 'Provision up to date' : `Post provision ${r.diff > 0 ? '' : 'release '}${fmtMoney(Math.abs(r.diff), cur, 0)}`}</button>
              </div>
            </Card>
          );
        })}
      </div>
      <Card title="Not modelled in this demo">
        <ul className="small" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7 }}>
          <li>Tax adjustments to accounting profit, tax losses carried forward and deferred tax.</li>
          <li>UAE small business relief, which only applies to revenue up to AED 3 million; LTF UAE is above it.</li>
          <li>Global minimum tax (Pillar Two, 15%), which applies to groups with revenue of €750 million or more.</li>
          <li>Withholding tax on payments to non-residents (KSA 5–20%, Qatar 5–7%).</li>
        </ul>
      </Card>
    </div>
  );
}
