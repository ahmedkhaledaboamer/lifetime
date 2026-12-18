import React, { useState } from 'react';
import { Plus, Pencil, Save, Lock } from 'lucide-react';
import { useApp } from '../app/context';
import { useERP } from '../engine/store';
import { APPROVAL_KINDS, ApprovalKind, COMPANIES, COMPANY_IDS, CompanyId, Level, MODULES, ModuleKey, User } from '../data/masters';
import { DataTable } from '../components/DataTable';
import { Badge, Card, CoTag, Field, Modal, PageHeader } from '../components/ui';

export function UsersPage() {
  const s = useERP(); const { can, run, user: me } = useApp(); const [edit, setEdit] = useState<User | null>(null);
  const w = can('users', 'write');
  return (
    <div>
      <PageHeader title="Users" crumbs={[['User Management'], ['Users']]} sub="Each user has one role and access to one or more companies. Changes apply immediately, including to users who are signed in."
        actions={w && <button className="btn primary" onClick={() => setEdit({ id: '', name: '', email: '', role: 'Accountant', companies: ['AE'], department: '', title: '', active: true })}><Plus size={15} />Add user</button>} />
      <Card flush><DataTable rows={s.users} exportName="users" searchKeys={(u) => `${u.name} ${u.email} ${u.role} ${u.department}`} onRow={(u) => w && setEdit(u)}
        cols={[{ key: 'name', label: 'Name', render: (u) => <span className="row"><span className="avatar" style={{ width: 28, height: 28, fontSize: 11 }}>{u.name.split(' ').map((x) => x[0]).slice(0, 2).join('')}</span><span className="col" style={{ gap: 0 }}><b style={{ fontWeight: 600 }}>{u.name}{u.id === me?.id && <span className="xs muted"> (you)</span>}</b><span className="xs muted">{u.title}</span></span></span> },
          { key: 'email', label: 'Email' }, { key: 'role', label: 'Role', render: (u) => <Badge t="brand" plain>{u.role}</Badge> }, { key: 'department', label: 'Department' },
          { key: 'companies', label: 'Companies', render: (u) => <span className="row" style={{ gap: 3 }}>{u.companies.map((c) => <CoTag key={c} c={c} />)}</span>, value: (u) => u.companies.join(' ') },
          { key: 'active', label: 'Status', render: (u) => <Badge>{u.active ? 'Active' : 'Inactive'}</Badge>, value: (u) => (u.active ? 1 : 0) },
          { key: 'e', label: '', sortable: false, csv: false, render: (u) => w && <button className="btn ghost sm icon" aria-label={`Edit ${u.name}`}><Pencil size={14} /></button> }]} /></Card>
      {edit && <UserModal u={edit} onClose={() => setEdit(null)} onSave={(u) => { if (run('upsertUser', u, u.id ? 'User updated' : 'User added')) setEdit(null); }} />}
    </div>
  );
}
function UserModal({ u, onClose, onSave }: { u: User; onClose: () => void; onSave: (u: User) => void }) {
  const s = useERP(); const [x, setX] = useState<User>(u); const { user: me } = useApp();
  const selfLock = u.id === me?.id;
  return (
    <Modal title={u.id ? `Edit ${u.name}` : 'Add user'} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={() => onSave(x)}><Save size={14} />Save</button></>}>
      <div className="grid g2">
        <Field label="Full name"><input className="input" value={x.name} onChange={(e) => setX({ ...x, name: e.target.value })} /></Field>
        <Field label="Email"><input className="input" type="email" value={x.email} onChange={(e) => setX({ ...x, email: e.target.value })} /></Field>
        <Field label="Job title"><input className="input" value={x.title} onChange={(e) => setX({ ...x, title: e.target.value })} /></Field>
        <Field label="Department"><input className="input" value={x.department} onChange={(e) => setX({ ...x, department: e.target.value })} /></Field>
        <Field label="Role" hint={selfLock ? 'You cannot change your own role' : undefined}><select className="select" value={x.role} disabled={selfLock} onChange={(e) => setX({ ...x, role: e.target.value })}>{s.roles.map((r) => <option key={r.name}>{r.name}</option>)}</select></Field>
        <Field label="Status" hint={selfLock ? 'You cannot deactivate yourself' : undefined}><label className="check" style={{ height: 34 }}><input type="checkbox" disabled={selfLock} checked={x.active} onChange={(e) => setX({ ...x, active: e.target.checked })} />Active</label></Field>
      </div>
      <div className="field mt-16"><label>Company access</label><div className="row wrap">{COMPANY_IDS.map((c) => <label key={c} className="check"><input type="checkbox" checked={x.companies.includes(c)} onChange={(e) => setX({ ...x, companies: e.target.checked ? COMPANY_IDS.filter((y) => y === c || x.companies.includes(y)) : x.companies.filter((y) => y !== c) })} />{COMPANIES[c].short}</label>)}</div></div>
      <p className="small muted">Passwords are not managed in this demo. A live deployment uses single sign-on or an identity provider with multi-factor authentication.</p>
    </Modal>
  );
}

export function RolesPage() {
  const s = useERP(); const { can, run } = useApp(); const w = can('users', 'write');
  const [sel, setSel] = useState(s.roles[1].name); const role = s.roles.find((r) => r.name === sel)!;
  const [perms, setPerms] = useState<Record<ModuleKey, Level>>(role.perms); const [appr, setAppr] = useState<ApprovalKind[]>(role.approve);
  const pick = (n: string) => { const r = s.roles.find((x) => x.name === n)!; setSel(n); setPerms(r.perms); setAppr(r.approve); };
  const locked = sel === 'Super Admin' || !w; const dirty = JSON.stringify(perms) !== JSON.stringify(role.perms) || JSON.stringify(appr) !== JSON.stringify(role.approve);
  return (
    <div>
      <PageHeader title="Roles & permissions" crumbs={[['User Management'], ['Roles & Permissions']]} sub="Permissions are enforced across the app: menus, pages, buttons and approvals follow the role." />
      <div className="grid" style={{ gridTemplateColumns: 'minmax(0,1fr) minmax(0,2.4fr)' }}>
        <Card flush>{s.roles.map((r) => <div key={r.name} className="list-row click" style={r.name === sel ? { background: 'var(--primary-soft)' } : undefined} onClick={() => pick(r.name)}><div className="col grow" style={{ gap: 1 }}><b style={{ fontWeight: 600 }}>{r.name}</b><span className="xs muted">{r.description}</span></div><span className="xs muted">{s.users.filter((u) => u.role === r.name).length} users</span></div>)}</Card>
        <Card title={role.name} sub={role.description} actions={locked ? <Badge t="neutral"><Lock size={11} />{sel === 'Super Admin' ? 'Full access, locked' : 'Read only'}</Badge> : <button className="btn primary sm" disabled={!dirty} onClick={() => run('rolePerms', { role: sel, perms, approve: appr }, `${sel} permissions saved`)}><Save size={14} />Save changes</button>}>
          <table className="t"><thead><tr><th>Module</th>{(['none', 'read', 'write'] as Level[]).map((l) => <th key={l} className="c">{l === 'none' ? 'No access' : l === 'read' ? 'View' : 'Create & edit'}</th>)}</tr></thead>
            <tbody>{MODULES.map((m) => <tr key={m.key}><td>{m.label}</td>{(['none', 'read', 'write'] as Level[]).map((l) => <td key={l} className="c"><input type="radio" name={m.key} aria-label={`${m.label} ${l}`} disabled={locked} checked={perms[m.key] === l} onChange={() => setPerms({ ...perms, [m.key]: l })} /></td>)}</tr>)}</tbody></table>
          <div className="field mt-16"><label>Can approve</label><div className="row wrap">{APPROVAL_KINDS.map((k) => <label key={k} className="check"><input type="checkbox" disabled={locked} checked={appr.includes(k)} onChange={(e) => setAppr(e.target.checked ? [...appr, k] : appr.filter((x) => x !== k))} />{k}</label>)}</div></div>
        </Card>
      </div>
    </div>
  );
}
