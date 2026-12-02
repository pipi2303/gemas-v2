/**
 * ListView — pengganti <table>/<tbody>/<tr> untuk SEMUA tabel di aplikasi.
 *
 * Perilaku:
 *  • Tiap baris data tampil sebagai item list (kartu), bukan grid sel.
 *  • Klik di mana saja pada baris ("click anywhere") → baris jadi aktif.
 *      - Baris yang sudah punya onClick sendiri (buka modal/halaman detail)
 *        tetap menjalankan onClick-nya; baris hanya ditandai aktif.
 *      - Baris tanpa onClick → membuka SideSheet dari kiri (LIHAT) berisi semua
 *        kolom berlabel sesuai header; tombol aksi di footer → sheet ditutup,
 *        modal EDIT muncul.
 *  • Klik di luar section aktif (baris + panel detail) atau tekan Esc → tutup.
 *    Klik di dalam modal/dropdown yang terbuka TIDAK menutup.
 *  • Klik pada elemen interaktif (tombol, link, input, checkbox, dst.) atau
 *    saat sedang memblok teks tidak men-toggle baris.
 *  • Mobile (≤640px): tabel otomatis jadi kartu bertumpuk, tiap sel diberi
 *    label kolom (data-label) dari header.
 *  • Opt-out per baris: prop `lvStatic`. Per tabel: prop `lvPlain`.
 */
import { SideSheet } from './side-sheet';
import React, {
  createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState,
} from 'react';

const INTERACTIVE =
  'button, a, input, select, textarea, label, summary, [role="button"], [role="checkbox"], ' +
  '[role="switch"], [role="menuitem"], [role="tab"], [contenteditable="true"], [data-lv-ignore]';

// Container yang dianggap "masih di dalam" walau di luar baris: modal, dropdown, popover.
const KEEP_OPEN =
  '[role="dialog"], [role="alertdialog"], [role="listbox"], [role="menu"], ' +
  '[data-radix-popper-content-wrapper], [data-lv-keep], [data-sonner-toaster]';

type ColMeta = { labels: string[]; skip: boolean[] };

type TableCtx = {
  plain: boolean;
  tableRef: React.RefObject<HTMLTableElement | null>;
  activeId: string | null;
  meta: ColMeta;
  activate: (id: string | null, meta?: ColMeta) => void;
};
const LVTableContext = createContext<TableCtx | null>(null);
const LVBodyContext = createContext(false);

// Hanya satu section aktif di seluruh aplikasi: membuka satu menutup yang lain.
let closeCurrent: (() => void) | null = null;

/** Label kolom dari baris header terakhir; colSpan diekspansi. */
function readHeaderLabels(table: HTMLTableElement): string[] {
  const head = table.tHead;
  const row = head?.rows[head.rows.length - 1];
  if (!row) return [];
  const out: string[] = [];
  for (const th of Array.from(row.cells as ArrayLike<HTMLTableCellElement>)) {
    const txt = (th.textContent || '').replace(/\s+/g, ' ').trim();
    for (let i = 0; i < (th.colSpan || 1); i++) out.push(txt);
  }
  return out;
}

function isOverlay(el: Element | null): boolean {
  // Modal custom (div fixed inset-0) — perlakukan seperti dialog.
  for (let n: Element | null = el; n && n !== document.body; n = n.parentElement) {
    const cs = window.getComputedStyle(n);
    if (cs.position === 'fixed') {
      const r = n.getBoundingClientRect();
      if (r.width >= window.innerWidth * 0.9 && r.height >= window.innerHeight * 0.9) return true;
    }
  }
  return false;
}

/**
 * Hook generik: tutup section aktif saat klik di luar `selector` atau Esc.
 * Dipakai juga oleh list berbasis <div> (AuditLog, ActivityLog, dll.).
 */
export function useDismissOnOutside(active: boolean, selector: string | (() => Element[]), onClose: () => void) {
  const cb = useRef(onClose);
  cb.current = onClose;
  useEffect(() => {
    if (!active) return;
    const getEls = () =>
      typeof selector === 'function' ? selector() : Array.from(document.querySelectorAll(selector));
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (!t || !document.contains(t)) return;
      if (getEls().some(el => el.contains(t))) return;
      if (t.closest(KEEP_OPEN) || isOverlay(t)) return;
      cb.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      cb.current();
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [active, selector]);
}

type LVTableProps = React.ComponentPropsWithoutRef<'table'> & { lvPlain?: boolean };

export const LVTable = React.forwardRef<HTMLTableElement, LVTableProps>(function LVTable(
  { className, lvPlain, children, ...rest }, fwdRef,
) {
  const tableRef = useRef<HTMLTableElement | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [meta, setMeta] = useState<ColMeta>({ labels: [], skip: [] });

  const setRefs = useCallback((el: HTMLTableElement | null) => {
    tableRef.current = el;
    if (typeof fwdRef === 'function') fwdRef(el);
    else if (fwdRef) (fwdRef as React.MutableRefObject<HTMLTableElement | null>).current = el;
  }, [fwdRef]);

  const close = useCallback(() => setActiveId(null), []);
  const activate = useCallback((id: string | null, m?: ColMeta) => {
    if (id && closeCurrent && closeCurrent !== close) closeCurrent();
    closeCurrent = id ? close : null;
    if (m) setMeta(m);
    setActiveId(id);
  }, [close]);

  useEffect(() => () => { if (closeCurrent === close) closeCurrent = null; }, [close]);

  // Section aktif = baris aktif + panel detailnya.
  const sectionEls = useCallback(() => {
    const t = tableRef.current;
    if (!t || !activeId) return [];
    return Array.from(t.querySelectorAll(`[data-lv-sec="${CSS.escape(activeId)}"]`));
  }, [activeId]);
  useDismissOnOutside(!!activeId, sectionEls, () => activate(null));

  // Label mobile: set data-label pada tiap sel body dari header.
  useLayoutEffect(() => {
    const t = tableRef.current;
    if (!t || lvPlain) return;
    const labels = readHeaderLabels(t);
    if (!labels.length) return;
    for (const tb of Array.from(t.tBodies as ArrayLike<HTMLTableSectionElement>)) {
      for (const tr of Array.from(tb.rows as ArrayLike<HTMLTableRowElement>)) {
        let col = 0;
        for (const td of Array.from(tr.cells as ArrayLike<HTMLTableCellElement>)) {
          const l = labels[col] || '';
          if (td.getAttribute('data-label') !== l) td.setAttribute('data-label', l);
          col += td.colSpan || 1;
        }
      }
    }
  });

  return (
    <LVTableContext.Provider value={{ plain: !!lvPlain, tableRef, activeId, meta, activate }}>
      <table ref={setRefs} className={[lvPlain ? '' : 'lv', className].filter(Boolean).join(' ')} {...rest}>
        {children}
      </table>
    </LVTableContext.Provider>
  );
});

export const LVBody = React.forwardRef<HTMLTableSectionElement, React.ComponentPropsWithoutRef<'tbody'>>(
  function LVBody(props, ref) {
    return (
      <LVBodyContext.Provider value={true}>
        <tbody ref={ref} {...props} />
      </LVBodyContext.Provider>
    );
  },
);

/** Ratakan fragment/array → daftar elemen sel. */
function flattenCells(children: React.ReactNode): React.ReactElement[] {
  const out: React.ReactElement[] = [];
  React.Children.forEach(children, c => {
    if (!React.isValidElement(c)) return;
    if (c.type === React.Fragment) out.push(...flattenCells((c.props as any).children));
    else out.push(c);
  });
  return out;
}

type LVRowProps = React.ComponentPropsWithoutRef<'tr'> & { lvStatic?: boolean };

export const LVRow = React.forwardRef<HTMLTableRowElement, LVRowProps>(function LVRow(
  { lvStatic, className, onClick, onKeyDown, children, ...rest }, ref,
) {
  const table = useContext(LVTableContext);
  const inBody = useContext(LVBodyContext);
  const id = useId();
  const rowRef = useRef<HTMLTableRowElement | null>(null);
  const setRefs = (el: HTMLTableRowElement | null) => {
    rowRef.current = el;
    if (typeof ref === 'function') ref(el);
    else if (ref) (ref as React.MutableRefObject<HTMLTableRowElement | null>).current = el;
  };

  const cells = flattenCells(children);
  // Baris header/footer, tabel plain, baris tunggal (empty state / judul grup) → <tr> biasa.
  const isStatic = !table || !inBody || table.plain || lvStatic || cells.length <= 1;
  if (isStatic) {
    return <tr ref={setRefs} className={className} onClick={onClick} onKeyDown={onKeyDown} {...rest}>{children}</tr>;
  }

  const active = table.activeId === id;
  // Baris ≤2 kolom (mis. baris laporan Akun | Saldo) sudah terbaca utuh → cukup sorot, tanpa panel.
  const hasOwnAction = !!onClick || cells.length <= 2;

  const computeMeta = (): ColMeta => {
    const t = table.tableRef.current;
    const labels = t ? readHeaderLabels(t) : [];
    const skip: boolean[] = [];
    const tr = rowRef.current;
    if (tr) {
      let col = 0;
      for (const td of Array.from(tr.cells as ArrayLike<HTMLTableCellElement>)) {
        const onlyCheckbox = !!td.querySelector('input[type="checkbox"]') && !(td.textContent || '').trim();
        for (let i = 0; i < (td.colSpan || 1); i++) skip[col + i] = onlyCheckbox;
        col += td.colSpan || 1;
      }
    }
    return { labels, skip };
  };

  const handleClick = (e: React.MouseEvent<HTMLTableRowElement>) => {
    const target = e.target as Element;
    // Klik dari tabel bersarang di dalam sel → biarkan baris milik tabel itu yang menangani.
    if (target.closest('tr') !== e.currentTarget && target.closest('tr[data-lv-row]') !== e.currentTarget) {
      onClick?.(e);
      return;
    }
    const onControl = !!target.closest(INTERACTIVE);
    const selecting = (window.getSelection?.()?.toString() || '').length > 0;
    onClick?.(e as any);
    if (onControl || selecting) return;
    if (hasOwnAction) table.activate(id, table.meta);
    else table.activate(active ? null : id, computeMeta());
  };

  const handleKey = (e: React.KeyboardEvent<HTMLTableRowElement>) => {
    onKeyDown?.(e);
    if (e.defaultPrevented || e.target !== e.currentTarget) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); }
  };

  const row = (
    <tr
      ref={setRefs}
      data-lv-row=""
      data-lv-sec={id}
      data-lv-active={active ? '' : undefined}
      tabIndex={0}
      aria-expanded={hasOwnAction ? undefined : active}
      className={['lv-row', className].filter(Boolean).join(' ')}
      onClick={handleClick}
      onKeyDown={handleKey}
      {...rest}
    >
      {children}
    </tr>
  );

  if (!active || hasOwnAction) return row;

  // Section aktif = SideSheet dari kiri berisi semua kolom berlabel (LIHAT).
  // Tombol aksi di footer (mis. Edit) menutup sheet lalu modalnya muncul (EDIT).
  const { labels, skip } = table.meta;
  const items: { label: string; node: React.ReactNode; action: boolean }[] = [];
  let col = 0;
  cells.forEach((c, idx) => {
    const p: any = c.props;
    const span = p.colSpan || 1;
    if (!skip[col]) {
      const label = labels[col] || '';
      const node = c.type === 'td' || c.type === 'th' ? p.children : null;
      const domCell = rowRef.current?.cells[idx];
      const fallback = domCell ? (domCell.textContent || '').trim() : '';
      const hasControl = !!domCell?.querySelector('button, a, select');
      const content = node ?? fallback;
      const empty = content == null || content === '' || (Array.isArray(content) && content.every(x => x == null || x === false || x === ''));
      const isAction = hasControl && (!label || /^(aksi|action|actions|opsi|tindakan)$/i.test(label));
      if (!empty) items.push({ label, node: content, action: isAction });
    }
    col += span;
  });
  const fields = items.filter(i => !i.action);
  const actions = items.filter(i => i.action);
  const [head, ...others] = fields;
  const close = () => table.activate(null);

  return (
    <>
      {row}
      <SideSheet
        onClose={close}
        title={head?.node}
        subtitle={head?.label}
        footer={actions.length > 0 ? (
          <div
            className="flex flex-wrap gap-2 justify-end"
            onClickCapture={e => {
              // sheet → modal: setelah handler aksi jalan, tutup sheet.
              if ((e.target as Element).closest('button, a')) setTimeout(close, 0);
            }}
          >
            {actions.map((a, i) => <div key={i} className="contents">{a.node}</div>)}
          </div>
        ) : undefined}
      >
        <div className="lv-sheet-fields" data-lv-sec={id}>
          {others.map((f, i) => (
            <div className="lv-field" key={i}>
              {f.label && <div className="lv-field-label">{f.label}</div>}
              <div className="lv-field-value">{f.node}</div>
            </div>
          ))}
          {others.length === 0 && <p className="text-sm text-slate-400">Tidak ada detail tambahan.</p>}
        </div>
      </SideSheet>
    </>
  );
});
