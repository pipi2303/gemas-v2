import React, { useState, useEffect, useCallback } from 'react';
import { toast } from 'sonner';
import { Loader2, BookOpen, Unplug } from 'lucide-react';
import { api } from '../../../lib/apiClient';

// Mode integrasi Manajemen Aset -> Finance Add-on (server/lib/financeAssetIntegration.ts).
//   JOURNALED = kapitalisasi + penyusutan bulanan dijurnal otomatis ke buku besar.
//   SEPARATE  = Manajemen Aset berdiri sendiri, tidak ada jurnal baru.
type Mode = 'JOURNALED' | 'SEPARATE';

interface Status {
  mode: Mode;
  totalAssets: number;
  capitalizedCount: number;
  uncapitalizedCount: number;
}

const BASE = '/api/v1/finance/asset-integration';

export function AssetAccountingModeCard({ canEdit }: { canEdit: boolean }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get<{ success: boolean; data?: Status }>(`${BASE}/settings`);
      setStatus(res.data ?? null);
    } catch {
      setStatus(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const changeMode = async (mode: Mode) => {
    if (!status || status.mode === mode || busy) return;
    const msg = mode === 'SEPARATE'
      ? 'Ubah ke mode Dipisah? Aset baru tidak lagi dijurnal dan penyusutan bulanan berhenti. Jurnal yang sudah terposting tetap ada.'
      : 'Ubah ke mode Dijurnal? Aset baru dan penyusutan bulanan akan dijurnal otomatis ke Finance lagi.';
    if (!window.confirm(msg)) return;
    setBusy(true);
    try {
      const res = await api.put<{ success: boolean; data?: Status }>(`${BASE}/settings`, { mode });
      if (res.data) setStatus(res.data);
      toast.success(mode === 'SEPARATE' ? 'Mode integrasi aset: Dipisah' : 'Mode integrasi aset: Dijurnal');
    } catch (err: any) {
      toast.error(err?.message || 'Gagal menyimpan mode integrasi aset');
    } finally {
      setBusy(false);
    }
  };

  const backfill = async () => {
    if (busy) return;
    if (!window.confirm(`Kapitalisasi ${status?.uncapitalizedCount ?? 0} aset yang belum tercatat di Finance? Jurnal dibuat sekarang (tanggal hari ini) dan penyusutan bulan-bulan sebelumnya ikut disusul pada run berikutnya.`)) return;
    setBusy(true);
    try {
      const res = await api.post<{ success: boolean; data?: { capitalized: number; skipped: number; errors: number; reasons: string[] } }>(`${BASE}/backfill-capitalization`, {});
      const d = res.data;
      if (d) {
        toast[d.errors > 0 ? 'warning' : 'success'](
          `${d.capitalized} aset dikapitalisasi, ${d.skipped} dilewati, ${d.errors} error${d.reasons?.length ? ` — ${d.reasons[0]}` : ''}`
        );
      }
      await load();
    } catch (err: any) {
      toast.error(err?.message || 'Gagal mengkapitalisasi aset');
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="rounded-2xl border p-4 mb-4 flex items-center gap-2" style={{ borderColor: '#e2e8f0', background: '#f8fafc' }}>
        <Loader2 className="w-4 h-4 animate-spin" style={{ color: '#64748b' }} />
        <span style={{ fontSize: 12, color: '#64748b' }}>Memuat pengaturan integrasi aset…</span>
      </div>
    );
  }
  if (!status) {
    return (
      <div className="rounded-2xl border p-4 mb-4" style={{ borderColor: '#fecaca', background: '#fef2f2' }}>
        <p style={{ fontSize: 12, color: '#b91c1c' }}>Pengaturan integrasi aset tidak dapat dimuat (server belum terhubung ke database Finance).</p>
      </div>
    );
  }

  const options: { value: Mode; title: string; desc: string; Icon: typeof BookOpen }[] = [
    {
      value: 'JOURNALED', title: 'Dijurnal ke Finance', Icon: BookOpen,
      desc: 'Aset baru dikapitalisasi (Debit Aset Tetap, Kredit Investasi dalam Aset Tetap) dan disusutkan tiap bulan otomatis. Masuk buku besar dan neraca.',
    },
    {
      value: 'SEPARATE', title: 'Dipisah', Icon: Unplug,
      desc: 'Manajemen Aset berdiri sendiri. Tidak ada jurnal baru dan penyusutan bulanan berhenti. Nilai buku hanya ada di modul Aset.',
    },
  ];

  return (
    <div className="rounded-2xl border p-4 mb-5" style={{ borderColor: '#bfdbfe', background: '#eff6ff' }}>
      <p style={{ fontSize: 13, fontWeight: 700, color: '#1d4ed8', marginBottom: 2 }}>Mode Integrasi Manajemen Aset</p>
      <p style={{ fontSize: 11.5, color: '#1e40af', marginBottom: 12 }}>
        Mengganti mode tidak menghapus atau membalik jurnal yang sudah terposting. Aset terkapitalisasi: {status.capitalizedCount} dari {status.capitalizedCount + status.uncapitalizedCount} aset layak.
      </p>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {options.map(o => {
          const active = status.mode === o.value;
          return (
            <button
              key={o.value}
              type="button"
              disabled={!canEdit || busy}
              onClick={() => changeMode(o.value)}
              className="text-left rounded-xl border p-3 transition-colors"
              style={{
                borderColor: active ? '#2563eb' : '#cbd5e1',
                background: active ? '#ffffff' : '#f8fafc',
                boxShadow: active ? '0 0 0 2px #bfdbfe' : 'none',
                cursor: !canEdit || busy ? 'not-allowed' : 'pointer',
                opacity: !canEdit && !active ? 0.6 : 1,
              }}
            >
              <div className="flex items-center gap-2 mb-1">
                <o.Icon className="w-4 h-4" style={{ color: active ? '#2563eb' : '#64748b' }} />
                <span style={{ fontSize: 12.5, fontWeight: 700, color: '#0f172a' }}>{o.title}</span>
                {active && <span style={{ fontSize: 10.5, fontWeight: 700, color: '#2563eb' }}>• Aktif</span>}
              </div>
              <p style={{ fontSize: 11.5, color: '#475569' }}>{o.desc}</p>
            </button>
          );
        })}
      </div>
      {status.mode === 'JOURNALED' && status.uncapitalizedCount > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <p style={{ fontSize: 11.5, color: '#92400e' }}>
            {status.uncapitalizedCount} aset belum dikapitalisasi ke Finance (penyusutannya dilewati sampai dikapitalisasi).
          </p>
          {canEdit && (
            <button
              type="button"
              onClick={backfill}
              disabled={busy}
              className="px-3 py-1.5 rounded-lg text-white"
              style={{ fontSize: 12, fontWeight: 600, background: busy ? '#94a3b8' : '#2563eb' }}
            >
              {busy ? 'Memproses…' : 'Kapitalisasi aset yang belum tercatat'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
