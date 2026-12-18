import React, { useState } from 'react';
import { Sun, Moon, RotateCcw, Download, Save, Info } from 'lucide-react';
import { useApp } from '../app/context';
import { store, useERP } from '../engine/store';
import { download } from '../lib/format';
import { Card, Field, PageHeader, Seg, BRAND } from '../components/ui';
import { PrintFormats, RestoreBackup } from './Extras';
import { Link } from 'react-router-dom';

export function SettingsPage() {
  const s = useERP(); const { prefs, setPrefs, can, run, confirm, toast } = useApp(); const w = can('settings', 'write');
  const [po, setPo] = useState(s.thresholds.poApprovalAED); const [pay, setPay] = useState(s.thresholds.paymentApprovalAED);
  const reset = async () => { if (await confirm({ title: 'Reset all demo data?', danger: true, confirm: 'Reset data', body: `This removes the ${store.log.length} change(s) you made in this browser and restores the original demo data. It cannot be undone.` })) { try { await store.reset(); toast('Demo data restored'); } catch (e: any) { toast(e.message, 'error'); } } };
  return (
    <div>
      <PageHeader title="Settings" crumbs={[['Settings']]} sub="Appearance, approval rules and demo data." />
      <div className="grid g2">
        <Card title="Appearance">
          <Field label="Theme"><Seg value={prefs.theme} onChange={(v) => setPrefs({ theme: v })} options={[['light', 'Light'], ['dark', 'Dark']]} /></Field>
          <div className="mt-16"><Field label="Sidebar"><label className="check"><input type="checkbox" checked={prefs.collapsed} onChange={(e) => setPrefs({ collapsed: e.target.checked })} />Collapse the sidebar to icons</label></Field></div>
          <div className="callout neutral mt-16"><Info size={16} /><div>Colours and logo follow the Lifetime Fitness brand. Printed documents use each company's print format below.</div></div>
        </Card>
        <Card title="Approval thresholds" sub="Applied to new documents">
          <div className="grid g2">
            <Field label="Purchase orders above (AED)"><input className="input num" type="number" min={1} value={po} disabled={!w} onChange={(e) => setPo(Number(e.target.value))} /></Field>
            <Field label="Payments above (AED)" hint="All manual supplier payment requests go to Finance"><input className="input num" type="number" min={1} value={pay} disabled={!w} onChange={(e) => setPay(Number(e.target.value))} /></Field>
          </div>
          <p className="small muted">Sales orders go for approval when they take a customer over the credit limit. Manual journals and stock counts go for approval when the submitter ticks the approval option.</p>
          {w && <button className="btn primary" onClick={() => run('thresholds', { poApprovalAED: po, paymentApprovalAED: pay }, 'Thresholds saved')}><Save size={14} />Save thresholds</button>}
        </Card>
        <Card title="Demo data">
          <p className="small" style={{ marginTop: 0 }}>The demo starts from two years of generated transactions (identical on every load). Your changes are stored in this browser only: <b>{store.log.length}</b> change(s) saved{store.replayErrors ? `, ${store.replayErrors} could not be replayed` : ''}.</p>
          <div className="row wrap"><button className="btn" onClick={() => download(`apexaora-demo-changes-${s.today}.json`, store.exportData(), 'application/json')}><Download size={14} />Download backup</button><RestoreBackup />{w && <button className="btn danger" onClick={reset}><RotateCcw size={14} />Reset demo data</button>}</div>
        </Card>
        <PrintFormats />
        <Card title="Data import" sub="Masters and opening balances from Excel"><p className="small" style={{ marginTop: 0 }}>Load customers, suppliers, items, opening stock and opening balances from CSV files, with every row checked before posting.</p><Link className="btn" to="/settings/import">Open data import</Link></Card>
        <Card title="About">
          <dl className="dl"><dt>Product</dt><dd>{BRAND.product}</dd><dt>Prepared for</dt><dd>{BRAND.client}</dd><dt>Demo date</dt><dd>{s.today}</dd><dt>Data</dt><dd>Fictional. Company names, tax numbers and people are for demonstration.</dd><dt>Integrations</dt><dd>E-invoicing (UAE ASP, ZATCA) is simulated and bank statements are imported from files. No external service is called.</dd></dl>
        </Card>
      </div>
    </div>
  );
}
