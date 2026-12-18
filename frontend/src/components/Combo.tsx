import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Search, X } from 'lucide-react';

export interface ComboOption { value: string; label: string; sub?: string; keys?: string }

/**
 * Searchable dropdown. Type to filter by label, secondary text and extra keys (codes, barcodes);
 * arrow keys move, Enter picks, Escape closes. The list is drawn in a portal so tables that
 * scroll sideways do not clip it.
 */
export function Combo({ value, options, onChange, placeholder = 'Select…', ariaLabel, disabled, small, clearable }: {
  value: string; options: ComboOption[]; onChange: (v: string) => void; placeholder?: string; ariaLabel?: string; disabled?: boolean; small?: boolean; clearable?: boolean;
}) {
  const [open, setOpen] = useState(false); const [q, setQ] = useState(''); const [hi, setHi] = useState(0);
  const [pos, setPos] = useState<{ left: number; top: number; width: number; up: boolean }>({ left: 0, top: 0, width: 0, up: false });
  const box = useRef<HTMLDivElement>(null); const list = useRef<HTMLDivElement>(null); const input = useRef<HTMLInputElement>(null);
  const sel = options.find((o) => o.value === value);
  const shown = useMemo(() => {
    const n = q.trim().toLowerCase(); if (!n) return options;
    const words = n.split(/\s+/);
    return options.filter((o) => { const h = `${o.label} ${o.sub ?? ''} ${o.keys ?? ''}`.toLowerCase(); return words.every((w) => h.includes(w)); });
  }, [q, options]);

  const place = () => {
    const r = box.current?.getBoundingClientRect(); if (!r) return;
    const up = window.innerHeight - r.bottom < 300 && r.top > window.innerHeight - r.bottom;
    setPos({ left: r.left, top: up ? r.top - 6 : r.bottom + 6, width: Math.max(r.width, 320), up });
  };
  useLayoutEffect(() => { if (open) place(); }, [open]);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node) && !list.current?.contains(e.target as Node)) close(); };
    const move = () => place();
    document.addEventListener('mousedown', away); window.addEventListener('resize', move); window.addEventListener('scroll', move, true);
    return () => { document.removeEventListener('mousedown', away); window.removeEventListener('resize', move); window.removeEventListener('scroll', move, true); };
  }, [open]);
  useEffect(() => { list.current?.querySelector('.combo-opt.on')?.scrollIntoView({ block: 'nearest' }); }, [hi, open]);

  const openUp = () => { if (disabled) return; setQ(''); setHi(Math.max(0, options.findIndex((o) => o.value === value))); setOpen(true); };
  const close = () => { setOpen(false); setQ(''); };
  const pick = (o?: ComboOption) => { if (!o) return; onChange(o.value); close(); input.current?.blur(); };
  const key = (e: React.KeyboardEvent) => {
    if (!open && (e.key === 'ArrowDown' || e.key === 'Enter')) { e.preventDefault(); openUp(); return; }
    if (!open) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => Math.min(shown.length - 1, h + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(0, h - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); pick(shown[hi]); }
    else if (e.key === 'Escape' || e.key === 'Tab') close();
  };

  return (
    <div ref={box} className={`combo${small ? ' sm' : ''}${disabled ? ' disabled' : ''}${open ? ' open' : ''}`} onClick={() => !open && openUp()}>
      {open && <Search size={14} className="combo-ic" />}
      <input ref={input} className={`input${small ? ' sm' : ''}`} role="combobox" aria-expanded={open} aria-label={ariaLabel} disabled={disabled}
        value={open ? q : sel ? sel.label : ''} placeholder={open ? 'Type to search…' : placeholder}
        onChange={(e) => { setQ(e.target.value); setHi(0); if (!open) setOpen(true); }} onFocus={() => !open && openUp()} onKeyDown={key} />
      {clearable && value && !open && !disabled ? <button type="button" className="combo-x" aria-label="Clear" onClick={(e) => { e.stopPropagation(); onChange(''); }}><X size={13} /></button>
        : <ChevronDown size={14} className="combo-chev" />}
      {open && createPortal(
        <div ref={list} className="combo-list" role="listbox" style={{ left: pos.left, width: pos.width, ...(pos.up ? { bottom: window.innerHeight - pos.top } : { top: pos.top }) }}>
          {shown.length ? shown.map((o, i) => (
            <div key={o.value} role="option" aria-selected={o.value === value} className={`combo-opt${i === hi ? ' on' : ''}${o.value === value ? ' sel' : ''}`}
              onMouseEnter={() => setHi(i)} onMouseDown={(e) => { e.preventDefault(); pick(o); }}>
              <span className="combo-l">{o.label}</span>{o.sub && <span className="combo-s">{o.sub}</span>}
            </div>
          )) : <div className="combo-none">No match for “{q}”</div>}
        </div>, document.body)}
    </div>
  );
}
