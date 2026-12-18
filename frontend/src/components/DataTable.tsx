import React, { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Download, Printer, Search } from 'lucide-react';
import { download, toCSV } from '../lib/format';
import { Empty } from './ui';

export interface Col<T> {
  key: string; label: React.ReactNode; render?: (r: T) => React.ReactNode; value?: (r: T) => string | number;
  align?: 'r' | 'c'; width?: number | string; sortable?: boolean; csv?: false; className?: string;
}
interface Props<T> {
  rows: T[]; cols: Col<T>[]; onRow?: (r: T) => void; searchKeys?: (r: T) => string; pageSize?: number;
  exportName?: string; toolbar?: React.ReactNode; empty?: React.ReactNode; initialSort?: { key: string; dir: 'asc' | 'desc' };
  footer?: React.ReactNode; rowClass?: (r: T) => string; printable?: boolean; dense?: boolean; placeholder?: string;
}

export function DataTable<T>({ rows, cols, onRow, searchKeys, pageSize = 15, exportName, toolbar, empty, initialSort, footer, rowClass, printable, placeholder }: Props<T>) {
  const [q, setQ] = useState('');
  const [sort, setSort] = useState(initialSort);
  const [page, setPage] = useState(0);
  const [size, setSize] = useState(pageSize);
  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    let r = needle && searchKeys ? rows.filter((x) => searchKeys(x).toLowerCase().includes(needle)) : rows;
    if (sort) {
      const c = cols.find((x) => x.key === sort.key);
      const get = c?.value ?? ((x: any) => x[sort.key]);
      r = [...r].sort((a, b) => { const va = get(a), vb = get(b); const cmp = typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va ?? '').localeCompare(String(vb ?? ''), undefined, { numeric: true }); return sort.dir === 'asc' ? cmp : -cmp; });
    }
    return r;
  }, [rows, q, sort, cols, searchKeys]);
  useEffect(() => setPage(0), [q, rows.length, size]);
  const pages = Math.max(1, Math.ceil(filtered.length / size));
  const view = filtered.slice(page * size, page * size + size);
  const exportCsv = () => {
    const cs = cols.filter((c) => c.csv !== false);
    const head = cs.map((c) => (typeof c.label === 'string' ? c.label : c.key));
    const body = filtered.map((r) => cs.map((c) => (c.value ? c.value(r) : (r as any)[c.key]) ?? ''));
    download(`${exportName ?? 'export'}.csv`, toCSV([head, ...body]));
  };
  return (
    <div>
      {(searchKeys || exportName || toolbar) && (
        <div className="tbl-bar">
          {searchKeys && <div className="search-in" style={{ width: 260 }}><Search size={15} /><input className="input sm" placeholder={placeholder ?? 'Search…'} value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search table" /></div>}
          {toolbar}
          <div className="grow" />
          {exportName && <button className="btn sm" onClick={exportCsv} title="Download as CSV (opens in Excel)"><Download size={14} />Excel / CSV</button>}
          {printable && <button className="btn sm" onClick={() => window.print()}><Printer size={14} />Print / PDF</button>}
        </div>
      )}
      <div className="table-wrap">
        <table className="t">
          <thead><tr>{cols.map((c) => {
            const sortable = c.sortable !== false;
            return (
              <th key={c.key} className={`${c.align ?? ''} ${sortable ? 'sortable' : ''}`} style={{ width: c.width }}
                onClick={() => sortable && setSort((s) => (s?.key === c.key ? { key: c.key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key: c.key, dir: 'desc' }))}>
                <span className="row" style={{ gap: 4, display: 'inline-flex', justifyContent: c.align === 'r' ? 'flex-end' : undefined }}>{c.label}{sort?.key === c.key && (sort.dir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}</span>
              </th>
            );
          })}</tr></thead>
          <tbody>
            {view.map((r, i) => (
              <tr key={i} className={`${onRow ? 'click' : ''} ${rowClass?.(r) ?? ''}`} onClick={() => onRow?.(r)}>
                {cols.map((c) => <td key={c.key} className={`${c.align ?? ''} ${c.className ?? ''}`}>{c.render ? c.render(r) : c.value ? c.value(r) : (r as any)[c.key]}</td>)}
              </tr>
            ))}
            {footer}
          </tbody>
        </table>
        {!view.length && (empty ?? <Empty title={q ? 'No matches' : 'Nothing here yet'} body={q ? `No rows match “${q}”.` : undefined} />)}
      </div>
      {filtered.length > size && (
        <div className="tbl-foot">
          <span>{page * size + 1}–{Math.min(filtered.length, page * size + size)} of {filtered.length.toLocaleString()}</span>
          <div className="grow" />
          <select className="select sm" style={{ width: 90 }} value={size} onChange={(e) => setSize(Number(e.target.value))} aria-label="Rows per page">{[10, 15, 25, 50, 100].map((n) => <option key={n} value={n}>{n} / page</option>)}</select>
          <button className="btn sm icon" disabled={page === 0} onClick={() => setPage(page - 1)} aria-label="Previous page"><ChevronLeft size={15} /></button>
          <span className="nowrap">Page {page + 1} of {pages}</span>
          <button className="btn sm icon" disabled={page >= pages - 1} onClick={() => setPage(page + 1)} aria-label="Next page"><ChevronRight size={15} /></button>
        </div>
      )}
      {filtered.length <= size && filtered.length > 0 && <div className="tbl-foot"><span>{filtered.length.toLocaleString()} row{filtered.length === 1 ? '' : 's'}</span></div>}
    </div>
  );
}
