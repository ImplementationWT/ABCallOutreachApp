'use client';
/* The app's dropdown: the same look on every system, instead of the browser's <select>. A button opens a
 * list in front of everything (a portal, so a table or a modal never cuts it). Keyboard: arrows, Home,
 * End, Enter, Space, Escape, Tab, and typing the first letters. */
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type React from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './index';

/** off: listed but not available, with its reason in `hint`. g: the group it is under. */
export type SelectOption = { v: string; l: string; hint?: string; off?: boolean; g?: string };
type Pos = { left: number; width: number; top?: number; bottom?: number; max: number };

/** Closes a floating panel on a click outside, Escape, a scroll of the page behind, or a resize. */
export function useDismiss(open: boolean, close: () => void, inside: React.RefObject<HTMLElement | null>[]) {
  const ref = useRef({ close, inside });
  useEffect(() => { ref.current = { close, inside }; });
  useEffect(() => {
    if (!open) return;
    // A scroll closes it only when the control moved: one that was still ending as it opened does not
    const y = () => ref.current.inside[0].current?.getBoundingClientRect().top ?? 0, at = y();
    const moved = (e: Event) => { if (Math.abs(y() - at) > 1) out(e); };
    const within = (e: Event) => ref.current.inside.some(r => e.target instanceof Node && r.current?.contains(e.target));
    const out = (e: Event) => { if (!within(e)) ref.current.close(); };
    // In the capture phase: Escape closes only this panel, not the modal behind it
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); ref.current.close(); } };
    const shut = () => ref.current.close();
    addEventListener('mousedown', out, true); addEventListener('scroll', moved, true); addEventListener('keydown', esc, true); addEventListener('resize', shut);
    return () => { removeEventListener('mousedown', out, true); removeEventListener('scroll', moved, true); removeEventListener('keydown', esc, true); removeEventListener('resize', shut); };
  }, [open]);
}

export function Select({ label, value, opts, onChange, disabled, id, className = '' }: { label: string; value: string; opts: SelectOption[]; onChange: (v: string) => void; disabled?: boolean; id?: string; className?: string }) {
  const btn = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null);
  const typed = useRef({ q: '', at: 0 });
  const [pos, setPos] = useState<Pos | null>(null);
  const [hi, setHi] = useState(-1);
  const uid = useId(), open = !!pos;
  const cur = opts.find(o => o.v === value);

  const show = () => {
    const r = btn.current!.getBoundingClientRect(), below = innerHeight - r.bottom - 16, above = r.top - 16;
    const need = Math.min(320, opts.length * 38 + 48), up = below < need && above > below;
    const width = Math.min(Math.max(r.width, 200), innerWidth - 16);
    setPos({ left: Math.max(8, Math.min(r.left, innerWidth - width - 8)), width, max: Math.min(320, up ? above : below), ...(up ? { bottom: innerHeight - r.top + 6 } : { top: r.bottom + 6 }) });
    setHi(opts.findIndex(o => o.v === value && !o.off));
  };
  const hide = () => setPos(null);
  const pick = (o: SelectOption | undefined) => { if (!o || o.off) return; hide(); btn.current?.focus(); if (o.v !== value) onChange(o.v); };
  useDismiss(open, hide, [btn, menu]);
  useLayoutEffect(() => { if (open && hi >= 0) menu.current?.querySelector(`[data-i="${hi}"]`)?.scrollIntoView({ block: 'nearest' }); }, [open, hi]);

  /** The next available option from `i` in the direction `d`. */
  const step = (i: number, d: 1 | -1) => { for (let j = i + d; j >= 0 && j < opts.length; j += d) if (!opts[j].off) return j; return hi; };
  const key = (e: React.KeyboardEvent) => {
    const k = e.key;
    if (!open) { if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(k)) { e.preventDefault(); show(); } return; }
    if (k === 'Tab') { hide(); return; }
    if (k === 'ArrowDown') setHi(step(hi, 1));
    else if (k === 'ArrowUp') setHi(step(hi < 0 ? opts.length : hi, -1));
    else if (k === 'Home') setHi(step(-1, 1));
    else if (k === 'End') setHi(step(opts.length, -1));
    else if (k === 'Enter' || (k === ' ' && !typed.current.q)) pick(opts[hi]);
    else if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const t = typed.current, now = e.timeStamp;
      t.q = (now - t.at < 700 ? t.q : '') + k.toLowerCase(); t.at = now;
      const i = opts.findIndex(o => !o.off && o.l.toLowerCase().startsWith(t.q));
      if (i >= 0) setHi(i);
    } else return;
    e.preventDefault();
  };

  return <>
    <button ref={btn} id={id} type="button" role="combobox" className={`sel ${className}`} aria-label={label} aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? uid : undefined}
      aria-activedescendant={open && hi >= 0 ? `${uid}-${hi}` : undefined} data-value={value} disabled={disabled} onClick={() => { typed.current.q = ''; if (open) hide(); else show(); }} onKeyDown={key}>
      <span>{cur?.l ?? 'Select'}</span><Icon n="chd" s={16} /></button>
    {pos ? createPortal(<div ref={menu} id={uid} className="selm" role="listbox" aria-label={label} style={{ left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom, maxHeight: pos.max }} onClick={e => e.stopPropagation()} onMouseDown={e => e.preventDefault()}>
      {opts.map((o, i) => <div key={o.v} className="contents">
        {o.g && o.g !== opts[i - 1]?.g ? <div className="selg" role="presentation">{o.g}</div> : null}
        {/* The keyboard is handled by the button, which keeps the focus */}
        <div id={`${uid}-${i}`} role="option" aria-selected={o.v === value} aria-disabled={o.off || undefined} data-i={i} data-value={o.v} className={`selo ${i === hi ? 'hi' : ''}`} onMouseMove={() => { if (!o.off && hi !== i) setHi(i); }} onClick={() => pick(o)}>
          <span>{o.l}</span>{o.hint ? <small>{o.hint}</small> : null}{o.v === value ? <Icon n="check" s={16} /> : null}</div>
      </div>)}
    </div>, document.body) : null}
  </>;
}
