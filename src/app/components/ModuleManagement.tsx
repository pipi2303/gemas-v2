// Admin Sistem -> Modul & Fitur: menyalakan/mematikan modul v2 per gereja.
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { AlertTriangle, Blocks, Lock, Smartphone } from 'lucide-react';
import { api } from '../../lib/apiClient';
import { loadAppConfig, useAppConfig } from '../../lib/appConfig';

interface ModuleStatus {
  id: string; name: string; description: string; version: string;
  group: 'A' | 'B' | 'C';
  menu: { section: string; label: string };
  jemaatWidget?: boolean;
  enabled: boolean; chosen: boolean; forcedOff: boolean; unmet: string[];
  updatedAt: string | null; updatedBy: string | null;
  schemaVersion?: number; latestSchemaVersion?: number;
}

const GROUP_LABEL: Record<string, string> = {
  A: 'Mandiri',
  B: 'Butuh data jemaat relasional',
  C: 'Butuh portal jemaat (OTP)',
};

export default function ModuleManagement() {
  const { plan, disabledPages } = useAppConfig();
  const [mods, setMods] = useState<ModuleStatus[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = () => api.get<{ data: ModuleStatus[] }>('/api/modules').then(r => setMods(r.data)).catch(e => toast.error(e.message));
  useEffect(() => { void load(); }, []);

  async function toggle(m: ModuleStatus) {
    const next = !m.enabled;
    if (!next && !window.confirm(`Matikan modul "${m.name}"? Menunya hilang untuk semua pengguna. Datanya tetap tersimpan dan kembali saat modul dinyalakan lagi.`)) return;
    setBusy(m.id);
    try {
      await api.put(`/api/modules/${m.id}`, { enabled: next });
      toast.success(`Modul "${m.name}" ${next ? 'dinyalakan' : 'dimatikan'}`);
      await Promise.all([load(), loadAppConfig()]); // menu samping ikut diperbarui
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-6 p-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-[#144f6b]"><Blocks size={24} /> Modul &amp; Fitur</h1>
        <p className="mt-1 max-w-3xl text-sm text-gray-500">
          Fitur baru GEMAS hadir sebagai modul yang mati secara bawaan. Nyalakan bila gereja ini sudah siap memakainya.
          Mematikan modul hanya menyembunyikan menunya; data tidak dihapus. Setiap perubahan tercatat di Log Aktivitas.
        </p>
      </div>

      {plan && <div className="rounded-xl border border-slate-200 bg-white p-4">
        <b>Paket {plan}</b>
        {!!disabledPages?.length && <p className="mt-1 text-sm">Sebagian fitur dibatasi. Hubungi pengelola GEMAS untuk meningkatkan paket atau meminta akses khusus.</p>}
      </div>}
      {mods === null && <p className="text-sm text-gray-500">Memuat…</p>}
      {mods?.length === 0 && <p className="text-sm text-gray-500">Belum ada modul terpasang.</p>}

      <div className="grid gap-4 lg:grid-cols-2">
        {mods?.map(m => {
          const blocked = m.forcedOff || (!m.enabled && m.unmet.length > 0);
          return (
            <div key={m.id} className={`rounded-xl border bg-white p-5 shadow-sm ${m.enabled ? 'border-emerald-300' : 'border-gray-200'}`}>
              <div className="flex items-start gap-4">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-semibold text-gray-800">{m.name}</h2>
                    <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-600">v{m.version}</span>
                    <span className="rounded-full bg-[#e8ecf0] px-2 py-0.5 text-xs text-[#144f6b]">Kelompok {m.group} · {GROUP_LABEL[m.group]}</span>
                    {m.jemaatWidget && <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs text-emerald-700"><Smartphone size={12} /> Aplikasi jemaat</span>}
                  </div>
                  <p className="mt-1 text-sm text-gray-600">{m.description}</p>
                  <p className="mt-2 text-xs text-gray-400">
                    Menu: {m.menu.label}
                    {!!m.latestSchemaVersion && <> · database v{m.schemaVersion ?? 0}/{m.latestSchemaVersion}</>}
                    {m.updatedAt && <> · terakhir diubah {new Date(m.updatedAt).toLocaleString('id-ID')} oleh {m.updatedBy}</>}
                  </p>
                </div>
                <button
                  role="switch"
                  aria-checked={m.enabled}
                  aria-label={`${m.enabled ? 'Matikan' : 'Nyalakan'} ${m.name}`}
                  disabled={busy === m.id || (blocked && !m.enabled)}
                  onClick={() => toggle(m)}
                  className={`relative h-7 w-12 shrink-0 rounded-full transition ${m.enabled ? 'bg-emerald-500' : 'bg-gray-300'} disabled:opacity-50`}
                >
                  <span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all ${m.enabled ? 'left-6' : 'left-1'}`} />
                </button>
              </div>
              {m.forcedOff && (
                <p className="mt-3 flex items-start gap-2 rounded-lg bg-red-50 p-3 text-xs text-red-700">
                  <Lock size={14} className="mt-0.5 shrink-0" /> Dimatikan paksa oleh server (MODULES_FORCE_OFF). Hubungi pengelola server.
                </p>
              )}
              {!m.forcedOff && m.unmet.length > 0 && (
                <div className="mt-3 flex items-start gap-2 rounded-lg bg-amber-50 p-3 text-xs text-amber-800">
                  <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                  <div>{m.unmet.map(u => <p key={u}>{u}</p>)}</div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
