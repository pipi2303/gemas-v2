/**
 * SideSheet — panel "lihat detail" yang muncul dari KIRI area konten.
 *
 * Pola aplikasi (berlaku untuk semua modul):
 *   • LIHAT  → SideSheet (dari kiri, daftar di belakang tetap terlihat)
 *   • EDIT   → Modal (sheet ditutup dulu, lalu modal form dibuka)
 *
 * Gunakan `useSheetToModal` atau panggil onClose() sebelum membuka modal edit
 * supaya transisinya "sheet berubah menjadi modal", bukan bertumpuk.
 *
 * Tiga cara memakai pola sheet:
 *   1. <SideSheet> — komponen baru (ListView, halaman detail Finance/Surat).
 *   2. Atribut `data-sheet` pada overlay modal custom lama
 *      (<div className="fixed inset-0 ..."> ) → CSS mengubahnya jadi sheet kiri.
 *   3. <DialogContent variant="sheet"> untuk Radix Dialog.
 */
import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

type Width = 'sm' | 'md' | 'lg' | 'xl';

export type SideSheetProps = {
  open?: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  icon?: React.ReactNode;
  /** sm 420px · md 560px (default) · lg 760px · xl 960px */
  width?: Width;
  footer?: React.ReactNode;
  /** Tanpa header bawaan (konten sudah punya header sendiri). */
  bare?: boolean;
  children: React.ReactNode;
  className?: string;
};

export function SideSheet({
  open = true, onClose, title, subtitle, icon, width = 'md', footer, bare, children, className,
}: SideSheetProps) {
  const panelRef = useRef<HTMLElement | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Jika ada modal/dialog lain di atas sheet, biarkan modal itu yang menangani Esc.
      const others = Array.from(document.querySelectorAll('[role="dialog"], [role="alertdialog"]'))
        .filter(el => el !== panelRef.current && !panelRef.current?.contains(el));
      if (others.length) return;
      closeRef.current();
    };
    document.addEventListener('keydown', onKey);
    const prevFocus = document.activeElement as HTMLElement | null;
    panelRef.current?.focus({ preventScroll: true });
    return () => { document.removeEventListener('keydown', onKey); prevFocus?.focus?.({ preventScroll: true }); };
  }, [open]);

  if (!open) return null;
  return createPortal(
    <div className="gs-sheet-root" data-sheet-root="">
      <div className="gs-sheet-backdrop" onClick={() => closeRef.current()} />
      <aside
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        tabIndex={-1}
        className={['gs-sheet', `gs-sheet--${width}`, className].filter(Boolean).join(' ')}
      >
        {!bare && (title || icon) && (
          <header className="gs-sheet-header">
            {icon && <div className="gs-sheet-icon">{icon}</div>}
            <div className="min-w-0 flex-1">
              {title && <h2 className="gs-sheet-title">{title}</h2>}
              {subtitle && <p className="gs-sheet-subtitle">{subtitle}</p>}
            </div>
            <button type="button" className="gs-sheet-close" onClick={() => closeRef.current()} aria-label="Tutup">
              <X className="w-4 h-4" />
            </button>
          </header>
        )}
        <div className="gs-sheet-body">{children}</div>
        {footer && <footer className="gs-sheet-footer">{footer}</footer>}
      </aside>
    </div>,
    document.body,
  );
}

/**
 * Transisi "sheet → modal": tutup sheet, lalu buka modal edit pada frame
 * berikutnya (supaya tidak ada dua overlay bertumpuk sesaat).
 */
export function sheetToModal(closeSheet: () => void, openModal: () => void) {
  closeSheet();
  requestAnimationFrame(() => openModal());
}
