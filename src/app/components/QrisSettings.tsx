// Admin Sistem → Pengaturan QRIS: upload gambar QRIS per jenis persembahan.
import { type ChangeEvent, useEffect, useRef, useState } from 'react';
import { QrCode, Upload, X, CheckCircle2, Loader2, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../../lib/apiClient';

const JENIS = ['Mingguan', 'Syukur', 'Persepuluhan', 'Pembangunan', 'Diakonia', 'Lainnya'] as const;

export default function QrisSettings() {
  const [qrisMap, setQrisMap] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const fileRefs = useRef<Record<string, HTMLInputElement | null>>({});

  useEffect(() => {
    api.get<{ qrisMap: Record<string, string> }>('/api/v2/qris-config')
      .then(r => setQrisMap((r as any).data?.qrisMap ?? (r as any).qrisMap ?? {}))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  function handleFile(jenis: string, e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 500 * 1024) { toast.error(`Ukuran gambar maks 500 KB`); return; }
    const reader = new FileReader();
    reader.onload = () => setQrisMap(m => ({ ...m, [jenis]: reader.result as string }));
    reader.readAsDataURL(file);
  }

  async function save() {
    setSaving(true);
    try {
      await api.put('/api/v2/qris-config', { qrisMap });
      toast.success('Konfigurasi QRIS disimpan');
    } catch (e: any) {
      toast.error(e?.message || 'Gagal menyimpan');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h2 className="text-xl font-bold text-gray-900">Pengaturan QRIS Persembahan</h2>
        <p className="mt-1 text-sm text-gray-500">
          Upload gambar QRIS untuk setiap jenis persembahan. Jemaat akan melihat QRIS yang sesuai
          dengan jenis yang dipilih saat bayar lewat aplikasi jemaat.
        </p>
      </div>

      {loading && <div className="flex items-center gap-2 text-sm text-gray-400"><Loader2 className="w-4 h-4 animate-spin" /> Memuat…</div>}

      {!loading && (
        <div className="space-y-3">
          {JENIS.map(jenis => {
            const img = qrisMap[jenis];
            return (
              <div key={jenis} className="flex items-center gap-4 rounded-2xl border border-gray-200 bg-white p-4">
                {/* Preview */}
                <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-xl border border-dashed border-gray-300 bg-gray-50 overflow-hidden">
                  {img
                    ? <img src={img} alt={`QRIS ${jenis}`} className="h-full w-full object-contain" />
                    : <QrCode className="w-8 h-8 text-gray-300" />}
                </div>

                <div className="flex-1 min-w-0">
                  <p className="font-semibold text-slate-800">{jenis}</p>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {img ? 'Gambar ter-upload' : 'Belum ada gambar QRIS'}
                  </p>
                </div>

                <div className="flex gap-2 shrink-0">
                  <input
                    ref={el => { fileRefs.current[jenis] = el; }}
                    type="file" accept="image/*" className="hidden"
                    onChange={e => handleFile(jenis, e)}
                  />
                  <button
                    onClick={() => fileRefs.current[jenis]?.click()}
                    className="flex items-center gap-1.5 rounded-xl border border-[#144f6b] px-3 py-2 text-xs font-semibold text-[#144f6b] hover:bg-[#f0f7fb] transition-colors"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    {img ? 'Ganti' : 'Upload'}
                  </button>
                  {img && (
                    <button
                      onClick={() => setQrisMap(m => { const n = { ...m }; delete n[jenis]; return n; })}
                      className="flex items-center gap-1 rounded-xl border border-red-200 px-2 py-2 text-xs text-red-500 hover:bg-red-50 transition-colors"
                      title="Hapus"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {!loading && (
        <button
          onClick={save}
          disabled={saving}
          className="flex items-center gap-2 rounded-xl bg-[#144f6b] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#0f3a52] disabled:opacity-40 transition-colors"
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
          Simpan Konfigurasi QRIS
        </button>
      )}
    </div>
  );
}
