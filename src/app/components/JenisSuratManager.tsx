import React, { useState, useMemo, useEffect } from 'react';
import { useApp } from '../context/AppContext';
import { api } from '../../lib/apiClient';
import { toast } from 'sonner';
import { MasterDataItem } from '../types';
import {
  ChevronDown, ChevronRight, Plus, Pencil, Trash2, Check, X,
  ToggleLeft, ToggleRight, AlertTriangle,
} from 'lucide-react';
import { LVBody, LVRow, LVTable } from './ui/list-view';

// ============================================================
// JenisSuratManager — dipakai di Template Surat (jenis_surat_keluar)
// & Surat Masuk (jenis_surat_masuk).
// ============================================================
// Sebelumnya kedua kategori ini dikelola lewat grup "Surat Menyurat" di
// Master Data. Grup itu dibongkar & masing-masing kategori dipindah ke
// tempat dia sebenarnya dipakai, supaya staf tidak perlu pindah halaman
// cuma untuk menambah satu jenis surat baru. Logika keamanan hapus
// (usageCount generik + extraUsageCount khusus outgoing/incomingLetters)
// SENGAJA disalin persis dari MasterData.tsx -- lihat komentar di sana --
// supaya audit-gap fix yang sudah dibuat sebelumnya tidak regresi.

function JenisSuratRow({
  index, item, color, onSave, onDelete, onToggle,
}: {
  index: number; item: MasterDataItem; color: string;
  onSave: (id: string, label: string) => void;
  onDelete: () => void;
  onToggle: (id: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [label, setLabel] = useState(item.label);

  const save = () => {
    if (!label.trim()) return;
    onSave(item.id, label.trim());
    setEditing(false);
  };

  return (
    <LVRow style={{ borderBottom: '1px solid #f1f5f9', opacity: item.isActive ? 1 : 0.55 }}>
      <td className="py-2 px-3" style={{ fontSize: '12px', color: '#94a3b8', width: 36 }}>{index}</td>
      <td className="py-2 px-3">
        {editing ? (
          <input
            value={label} onChange={e => setLabel(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') save(); if (e.key === 'Escape') { setLabel(item.label); setEditing(false); } }}
            className="text-sm focus:outline-none border rounded-lg px-2 py-1 w-full"
            style={{ borderColor: color }}
            autoFocus
          />
        ) : (
          <span style={{ fontSize: '13px', fontWeight: 500, color: item.isActive ? '#1e293b' : '#94a3b8' }}>
            {item.label}
            {!item.isActive && <span style={{ fontSize: '11px', color: '#94a3b8', fontWeight: 400 }}> (nonaktif)</span>}
          </span>
        )}
      </td>
      <td className="py-2 px-3" style={{ width: 110 }}>
        <div className="flex items-center gap-1">
          {editing ? (
            <>
              <button onClick={save} className="p-1 rounded hover:bg-gray-100" title="Simpan"><Check className="w-3.5 h-3.5" style={{ color }} /></button>
              <button onClick={() => { setLabel(item.label); setEditing(false); }} className="p-1 rounded hover:bg-gray-100" title="Batal"><X className="w-3.5 h-3.5 text-gray-400" /></button>
            </>
          ) : (
            <>
              <button onClick={() => setEditing(true)} className="p-1 rounded hover:bg-gray-100" title="Edit"><Pencil className="w-3.5 h-3.5" style={{ color }} /></button>
              <button onClick={() => onToggle(item.id)} className="p-1 rounded hover:bg-gray-100" title={item.isActive ? 'Nonaktifkan' : 'Aktifkan'}>
                {item.isActive ? <ToggleRight className="w-3.5 h-3.5" style={{ color }} /> : <ToggleLeft className="w-3.5 h-3.5 text-gray-400" />}
              </button>
              <button onClick={onDelete} className="p-1 rounded hover:bg-red-50" title="Hapus"><Trash2 className="w-3.5 h-3.5 text-red-400" /></button>
            </>
          )}
        </div>
      </td>
    </LVRow>
  );
}

export function JenisSuratManager({
  category, label, color = '#0369a1',
}: {
  category: 'jenis_surat_keluar' | 'jenis_surat_masuk';
  label: string;
  color?: string;
}) {
  const appCtx = useApp();
  const { masterDataItems, addMasterDataItem, updateMasterDataItem, deleteMasterDataItem, can } = appCtx;
  const canEdit = can ? can('master-data', 'edit') : true;

  const [expanded, setExpanded] = useState(false);
  const [adding, setAdding] = useState(false);
  const [newLabel, setNewLabel] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; value: string; label: string } | null>(null);

  const items = useMemo(
    () => masterDataItems.filter(m => m.category === category).sort((a, b) => a.order - b.order),
    [masterDataItems, category]
  );
  const activeCount = items.filter(i => i.isActive).length;

  // Sama persis dengan heuristik audit di MasterData.tsx.
  const usageCount = useMemo(() => {
    if (!deleteTarget) return 0;
    let count = 0;
    for (const [key, val] of Object.entries(appCtx as Record<string, any>)) {
      if (key === 'masterDataItems' || !Array.isArray(val)) continue;
      for (const record of val) {
        if (!record || typeof record !== 'object') continue;
        const matched = Object.values(record).some((v: any) => {
          if (v === deleteTarget.id || (deleteTarget.value && v === deleteTarget.value)) return true;
          if (Array.isArray(v)) return v.some((x: any) => x === deleteTarget.id || (deleteTarget.value && x === deleteTarget.value));
          return false;
        });
        if (matched) count++;
      }
    }
    return count;
  }, [deleteTarget, appCtx]);

  // Sama persis dengan fetch outgoingLetters/incomingLetters khusus di
  // MasterData.tsx -- kedua koleksi ini tidak pernah dimuat ke AppContext,
  // jadi usageCount generik di atas buta terhadap pemakaian jenisSuratId/
  // category. Di sini semua item yang dikelola SELALU salah satu dari dua
  // kategori itu, jadi tidak perlu pengecekan kategori seperti di MasterData.tsx.
  const [extraUsageCount, setExtraUsageCount] = useState(0);
  useEffect(() => {
    if (!deleteTarget) { setExtraUsageCount(0); return; }
    let cancelled = false;
    Promise.all([
      api.get<any[]>('/api/data/outgoingLetters').catch(() => []),
      api.get<any[]>('/api/data/incomingLetters').catch(() => []),
    ]).then(([outLetters, inLetters]) => {
      if (cancelled) return;
      const count =
        (outLetters || []).filter((l: any) => l.jenisSuratId === deleteTarget.id).length +
        (inLetters || []).filter((l: any) => l.category === deleteTarget.id).length;
      setExtraUsageCount(count);
    }).catch(() => { if (!cancelled) setExtraUsageCount(0); });
    return () => { cancelled = true; };
  }, [deleteTarget]);

  const totalUsageCount = usageCount + extraUsageCount;

  const handleAdd = () => {
    if (!newLabel.trim()) return;
    const maxOrder = items.reduce((max, m) => Math.max(max, m.order), 0);
    addMasterDataItem({ category, value: newLabel.trim(), label: newLabel.trim(), isActive: true, order: maxOrder + 1 });
    setNewLabel(''); setAdding(false);
  };

  const handleSave = (id: string, lbl: string) => {
    updateMasterDataItem(id, { label: lbl, value: lbl });
  };

  const handleToggle = (id: string) => {
    const item = items.find(m => m.id === id);
    if (item) updateMasterDataItem(id, { isActive: !item.isActive });
  };

  return (
    <div className="rounded-xl border overflow-hidden" style={{ borderColor: '#e2e8f0' }}>
      <button
        onClick={() => setExpanded(v => !v)}
        className="w-full flex items-center justify-between px-4 py-3"
        style={{ background: `${color}08` }}
      >
        <div className="flex items-center gap-2">
          {expanded ? <ChevronDown className="w-4 h-4" style={{ color }} /> : <ChevronRight className="w-4 h-4" style={{ color }} />}
          <span style={{ fontSize: '13px', fontWeight: 700, color: '#1e293b' }}>Kelola {label}</span>
          <span className="px-1.5 py-0.5 rounded-full" style={{ fontSize: '10.5px', fontWeight: 600, background: `${color}18`, color }}>
            {activeCount} aktif
          </span>
        </div>
        {canEdit && (
          <span
            onClick={(e) => { e.stopPropagation(); setExpanded(true); setAdding(true); setNewLabel(''); }}
            className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-white"
            style={{ fontSize: '11.5px', fontWeight: 600, background: color }}
          >
            <Plus className="w-3 h-3" /> Tambah
          </span>
        )}
      </button>

      {expanded && (
        <div className="overflow-x-auto border-t" style={{ borderColor: '#e2e8f0' }}>
          <LVTable className="w-full" style={{ borderCollapse: 'collapse' }}>
            <thead>
              <LVRow style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                <th className="text-left py-2 px-3" style={{ fontSize: '11px', color: '#64748b', fontWeight: 700, width: 36 }}>No</th>
                <th className="text-left py-2 px-3" style={{ fontSize: '11px', color: '#64748b', fontWeight: 700 }}>Nama</th>
                <th className="text-left py-2 px-3" style={{ fontSize: '11px', color: '#64748b', fontWeight: 700, width: 110 }}>Aksi</th>
              </LVRow>
            </thead>
            <LVBody>
              {items.map((item, idx) => (
                <JenisSuratRow
                  key={item.id}
                  index={idx + 1}
                  item={item}
                  color={color}
                  onSave={handleSave}
                  onDelete={() => setDeleteTarget({ id: item.id, value: item.value, label: item.label })}
                  onToggle={handleToggle}
                />
              ))}
              {adding && (
                <LVRow style={{ borderBottom: '1px solid #f1f5f9', background: `${color}08` }}>
                  <td className="py-2 px-3"></td>
                  <td className="py-2 px-3">
                    <input
                      value={newLabel} onChange={e => setNewLabel(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter') handleAdd(); if (e.key === 'Escape') { setAdding(false); setNewLabel(''); } }}
                      placeholder="Nama jenis surat baru..."
                      className="text-sm focus:outline-none border-2 border-dashed rounded-lg px-2 py-1 w-full bg-transparent"
                      style={{ borderColor: color, color: '#334155' }}
                      autoFocus
                    />
                  </td>
                  <td className="py-2 px-3">
                    <div className="flex items-center gap-1">
                      <button onClick={handleAdd} className="p-1 rounded hover:bg-gray-100" title="Simpan"><Check className="w-3.5 h-3.5" style={{ color }} /></button>
                      <button onClick={() => { setAdding(false); setNewLabel(''); }} className="p-1 rounded hover:bg-gray-100" title="Batal"><X className="w-3.5 h-3.5 text-gray-400" /></button>
                    </div>
                  </td>
                </LVRow>
              )}
            </LVBody>
          </LVTable>
          {items.length === 0 && !adding && (
            <div className="w-full py-6 text-center" style={{ color: '#94a3b8', fontSize: '12.5px' }}>
              Belum ada data.{canEdit ? ' Klik "Tambah" untuk memulai.' : ''}
            </div>
          )}
        </div>
      )}

      {/* Konfirmasi hapus — replikasi persis dari MasterData.tsx */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.5)' }} onClick={() => setDeleteTarget(null)}>
          <div className="w-full max-w-sm rounded-2xl bg-white shadow-2xl p-6 text-center" onClick={e => e.stopPropagation()}>
            <div className="w-12 h-12 rounded-2xl flex items-center justify-center mx-auto mb-4" style={{ background: '#fef2f2' }}>
              <Trash2 className="w-6 h-6 text-red-500" />
            </div>
            <h3 style={{ fontSize: '16px', fontWeight: 700, color: '#0f172a', marginBottom: 8 }}>Hapus Item?</h3>
            <p style={{ fontSize: '13px', color: '#64748b', marginBottom: totalUsageCount > 0 ? 10 : 20 }}>
              "<strong>{deleteTarget.label}</strong>" akan dihapus permanen.
            </p>
            {totalUsageCount > 0 && (
              <div className="flex items-start gap-2 text-left rounded-lg p-2.5 mb-4" style={{ background: '#fffbeb', border: '1px solid #fde68a' }}>
                <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" style={{ color: '#b45309' }} />
                <p style={{ fontSize: '11.5px', color: '#92400e', lineHeight: 1.4 }}>
                  Terdeteksi kemungkinan dipakai di <strong>{totalUsageCount}</strong> data lain (deteksi otomatis berdasarkan kecocokan nilai — bisa termasuk kecocokan kebetulan, bukan jaminan pasti). Pastikan item ini sudah tidak dipakai sebelum menghapus.
                </p>
              </div>
            )}
            <div className="flex gap-3">
              <button onClick={() => setDeleteTarget(null)} className="flex-1 py-2.5 rounded-xl border font-medium text-gray-600 hover:bg-gray-50 text-sm" style={{ borderColor: '#e2e8f0' }}>Batal</button>
              <button onClick={async () => { try { await deleteMasterDataItem(deleteTarget.id); toast.success('Item berhasil dihapus'); setDeleteTarget(null); } catch (err: any) { toast.error(err?.message || 'Gagal menghapus item'); } }} className="flex-1 py-2.5 rounded-xl text-white font-semibold text-sm hover:opacity-90" style={{ background: '#ef4444' }}>Hapus</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
