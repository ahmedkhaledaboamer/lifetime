import React from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Info } from 'lucide-react';
import { useApp } from '../app/context';
import { useERP } from '../engine/store';
import * as R from '../engine/reports';
import { COMPANIES, CUSTOMER, FX_TO_AED, WAREHOUSES, eurToAedOn } from '../data/masters';
import { fmtDate, fmtMoney, fmtNum } from '../lib/format';
import { DataTable } from '../components/DataTable';
import { Badge, Card, CoTag, PageHeader } from '../components/ui';

export function CompaniesPage() {
  const s = useERP(); const { allowed } = useApp(); const nav = useNavigate();
  return (
    <div>
      <PageHeader title="Companies" crumbs={[['Company Management'], ['Companies']]} sub="Three legal entities share masters (items, chart of accounts, suppliers) and keep separate books, currencies, tax settings and numbering." />
      <div className="grid g3">{allowed.map((c) => { const co = COMPANIES[c]; const bs = R.balanceSheet(s, c, s.today, `${s.today.slice(0, 4)}-01-01`); return (
        <Card key={c} style={{ borderTop: `3px solid ${co.color}` }}>
          <div className="row"><CoTag c={c} /><b className="grow">{co.name}</b></div>
          <div className="small muted mt-8" style={{ direction: 'rtl', textAlign: 'right' }}>{co.nameAr}</div>
          <dl className="dl mt-16">
            <dt>Country</dt><dd>{co.country}</dd><dt>Currency</dt><dd>{co.currency}</dd><dt>VAT</dt><dd>{co.vatRate ? `${co.vatRate}%` : 'Not applicable'}</dd>
            <dt>{co.taxIdLabel}</dt><dd className="mono small">{co.taxId}</dd><dt>Registration</dt><dd className="small">{co.regNo}</dd><dt>Address</dt><dd className="small">{co.address}</dd>
            <dt>Bank</dt><dd>{co.bank}</dd><dt>Fiscal year</dt><dd>January – December</dd><dt>Warehouses</dt><dd>{WAREHOUSES[c].length}</dd><dt>Numbering</dt><dd className="mono small">SINV-{c}-26-00001</dd>
            <dt>Total assets</dt><dd className="num">{fmtMoney(bs.totalAssets, co.currency, 0)}</dd>
          </dl>
          <button className="btn sm mt-16" onClick={() => nav('/reports/balance-sheet')}>Balance sheet<ArrowRight size={13} /></button>
        </Card>); })}</div>
    </div>
  );
}

export function InterCompanyPage() {
  const s = useERP(); const { allowed } = useApp(); const nav = useNavigate();
  const docs = s.docs.filter((d) => d.internal && allowed.includes(d.c)).slice().reverse();
  const y = s.today.slice(0, 4); const bal = R.interCompanyBalances(s, s.today, allowed);
  const ytd = R.interCompanySales(s, `${y}-01-01`, s.today, allowed);
  return (
    <div>
      <PageHeader title="Inter-company" crumbs={[['Company Management'], ['Inter-company']]} sub="LTF UAE supplies stock to LTF KSA and LTF Qatar at cost plus 8%, billed in AED. Each side posts normally; consolidation removes the internal sale and balances." />
      <div className="grid g3 mb-16">
        <Card><div className="xs muted">Inter-company sales {y}</div><div style={{ fontSize: 20, fontWeight: 700 }}>{fmtMoney(ytd, 'AED', 0)}</div><div className="xs muted">Eliminated in consolidated P&L</div></Card>
        <Card><div className="xs muted">UAE receivable from group</div><div style={{ fontSize: 20, fontWeight: 700 }}>{fmtMoney(bal.ar, 'AED', 0)}</div></Card>
        <Card><div className="xs muted">KSA + Qatar payable to UAE (in AED)</div><div style={{ fontSize: 20, fontWeight: 700 }}>{fmtMoney(bal.ap, 'AED', 0)}</div><div className="xs muted">{Math.abs(bal.ar - bal.ap) < 1 ? <Badge t="success">Matched</Badge> : `Difference ${fmtNum(bal.ar - bal.ap)}: goods in transit and FX on translation`}</div></Card>
      </div>
      <Card flush title="Inter-company documents"><DataTable rows={docs} onRow={(d) => nav(`/doc/${d.no}`)} exportName="inter-company" searchKeys={(d) => `${d.no} ${d.type}`}
        cols={[{ key: 'no', label: 'Number', render: (d) => <span className="mono">{d.no}</span> }, { key: 'c', label: 'Co.', render: (d) => <CoTag c={d.c} /> }, { key: 'type', label: 'Type' }, { key: 'd', label: 'Date', render: (d) => fmtDate(d.d) }, { key: 'party', label: 'Counterparty', value: (d) => (d.pt === 'Customer' ? CUSTOMER[d.party!]?.name : 'LTF UAE') ?? '' }, { key: 'grand', label: 'Amount', align: 'r', render: (d) => fmtMoney(d.grand, d.cur) }, { key: 'status', label: 'Status', render: (d) => <Badge>{d.status}</Badge> }]} /></Card>
    </div>
  );
}

export function ExchangeRatesPage() {
  const s = useERP();
  return (
    <div>
      <PageHeader title="Exchange rates" crumbs={[['Company Management'], ['Exchange Rates']]} sub="Rates used to consolidate the group in AED and to book foreign currency purchases." />
      <div className="callout warning mb-16"><Info size={16} />These are fixed demonstration rates, not live market data. A live deployment pulls daily rates from the central bank or a rate provider.</div>
      <Card flush><table className="t"><thead><tr><th>Currency</th><th className="r">1 unit in AED</th><th className="r">1 AED in currency</th><th>Used for</th></tr></thead><tbody>
        {[['AED', FX_TO_AED.AED, 'Group reporting currency, LTF UAE'], ['SAR', FX_TO_AED.SAR, 'LTF KSA books; consolidation'], ['QAR', FX_TO_AED.QAR, 'LTF Qatar books; consolidation'], ['USD', FX_TO_AED.USD, 'Imports from Asia'], ['EUR', eurToAedOn(s.today), `Imports from Germany (rate for ${fmtDate(s.today)})`]].map(([c, r, u]) => <tr key={c as string}><td><b>{c}</b></td><td className="r num">{(r as number).toFixed(4)}</td><td className="r num">{(1 / (r as number)).toFixed(4)}</td><td className="small muted">{u}</td></tr>)}
      </tbody></table></Card>
    </div>
  );
}
