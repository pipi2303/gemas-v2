// Admin Sistem -> Login Jemaat: sesi aktif aplikasi jemaat (/jemaat/) dan
// kesiapan data email jemaat. Hanya Admin (lihat /api/v2/jemaat-sessions).
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { LogOut, MailWarning, Search, Smartphone, Users } from 'lucide-react';
import { api } from '../../lib/apiClient';

interface SessionRow {
  id: string;
  email: string | null;
  activeMember: string | null;
  linkedMembers: string[];
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  userAgent: string | null;
}
interface Stats {
  active_sessions: number;
  emails_logged_in: number;
  emails_eligible: number;
  active_members: number;
  active_members_with_email: number;
}
interface Resp { data: SessionRow[]; meta: { total: number; page: number; pageSize: number; totalPages: number }; stats: Stats }

/** "Mozilla/5.0 (iPhone; ...) ... Safari" -> "iPhone · Safari" (cukup untuk mengenali perangkat). */
export function ringkasPerangkat(ua: string | null): string {
  if (!ua) return 'Perangkat tidak dikenal';
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android'
    : /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Lainnya';
  const browser = /Edg\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Chrome\//.test(ua) ? 'Chrome'
    : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser lain';
  return `${os} · ${browser}`;
}

function waktu(iso: string) {
  return new Date(iso).toLocaleString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function persen(a: number, b: number) {
  return b > 0 ? `${Math.round((a / b) * 100)}%` : '–';
}

export default function JemaatSessions() {
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [resp, setResp] = useState<Resp | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    const params = new URLSearchParams({ page: String(page), pageSize: '25' });
    if (query) params.set('q', query);
    api.get<Resp>(`/api/v2/jemaat-sessions?${params}`).then(setResp).catch(e => toast.error(e.message));
  }, [page, query]);
  useEffect(() => { load(); }, [load]);

  async function revoke(s: SessionRow) {
    const who = s.activeMember || s.email || 'jemaat ini';
    if (!window.confirm(`Cabut sesi login ${who} (${s.email})? Jemaat harus masuk ulang dengan kode baru.`)) return;
    setBusy(s.id);
    try {
      await api.post(`/api/v2/jemaat-sessions/${s.id}/revoke`, {});
      toast.success('Sesi dicabut');
      load();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setBusy(null);
    }
  }

  const st = resp?.stats;
  return (
    <div className="space-y-6 p-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-[#144f6b]"><Smartphone size={24} /> Login Jemaat</h1>
        <p className="mt-1 max-w-3xl text-sm text-gray-500">
          Jemaat masuk ke aplikasi jemaat dengan kode yang dikirim ke <b>email yang tercatat di Database Warga</b>.
          Cabut sesi bila HP atau akun email jemaat hilang. Setiap pencabutan tercatat di Log Aktivitas.
        </p>
      </div>

      {st && (
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="rounded-xl border bg-white p-4">
            <p className="text-xs uppercase tracking-wide text-gray-500">Anggota aktif dengan email valid</p>
            <p className="mt-1 text-2xl font-bold text-gray-800">{st.active_members_with_email} <span className="text-base font-normal text-gray-500">/ {st.active_members}</span></p>
            <p className="text-xs text-gray-500">{persen(st.active_members_with_email, st.active_members)} anggota aktif bisa masuk</p>
          </div>
          <div className="rounded-xl border bg-white p-4">
            <p className="text-xs uppercase tracking-wide text-gray-500">Email yang sudah pernah masuk</p>
            <p className="mt-1 text-2xl font-bold text-gray-800">{st.emails_logged_in} <span className="text-base font-normal text-gray-500">/ {st.emails_eligible}</span></p>
            <p className="text-xs text-gray-500">{persen(st.emails_logged_in, st.emails_eligible)} dari email yang terdaftar</p>
          </div>
          <div className="rounded-xl border bg-white p-4">
            <p className="text-xs uppercase tracking-wide text-gray-500">Sesi aktif</p>
            <p className="mt-1 text-2xl font-bold text-gray-800">{st.active_sessions}</p>
            <p className="text-xs text-gray-500">perangkat yang sedang masuk</p>
          </div>
        </div>
      )}

      {st && st.active_members > 0 && st.active_members_with_email / st.active_members < 0.5 && (
        <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <MailWarning size={18} className="mt-0.5 shrink-0" />
          <p>
            Baru {persen(st.active_members_with_email, st.active_members)} anggota aktif yang punya email valid. Jemaat tanpa email
            belum bisa masuk ke aplikasi jemaat. Lengkapi kolom Email di Database Warga (misalnya lewat pendataan per sektor)
            sebelum aplikasi diumumkan.
          </p>
        </div>
      )}

      <div className="flex max-w-md items-center gap-2 rounded-lg border bg-white px-3">
        <Search size={16} className="text-gray-400" />
        <input
          value={q}
          onChange={e => setQ(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') { setPage(1); setQuery(q.trim()); } }}
          placeholder="Cari nama atau email, lalu Enter"
          className="w-full py-2 text-sm outline-none"
        />
      </div>

      {!resp ? (
        <p className="text-sm text-gray-500">Memuat…</p>
      ) : resp.data.length === 0 ? (
        <div className="rounded-xl border border-dashed p-10 text-center text-sm text-gray-500">
          {query ? 'Tidak ada sesi yang cocok.' : 'Belum ada jemaat yang sedang masuk.'}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-white">
          <table className="w-full text-sm">
            <thead className="bg-[#f5f7f9] text-left text-xs uppercase tracking-wide text-gray-500">
              <tr>
                <th className="px-4 py-3">Jemaat</th>
                <th className="px-4 py-3">Email</th>
                <th className="px-4 py-3">Perangkat</th>
                <th className="px-4 py-3">Masuk</th>
                <th className="px-4 py-3">Terakhir aktif</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y">
              {resp.data.map(s => (
                <tr key={s.id}>
                  <td className="px-4 py-3">
                    <p className="font-medium text-gray-800">{s.activeMember ?? '—'}</p>
                    {s.linkedMembers.length > 1 && (
                      <p className="flex items-center gap-1 text-xs text-gray-500"><Users size={12} /> {s.linkedMembers.length} anggota memakai email ini</p>
                    )}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-gray-600">{s.email}</td>
                  <td className="px-4 py-3 text-gray-600">{ringkasPerangkat(s.userAgent)}</td>
                  <td className="px-4 py-3 text-gray-600">{waktu(s.createdAt)}</td>
                  <td className="px-4 py-3 text-gray-600">{waktu(s.lastSeenAt)}</td>
                  <td className="px-4 py-3 text-right">
                    <button
                      onClick={() => revoke(s)}
                      disabled={busy === s.id}
                      className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-50"
                    >
                      <LogOut size={14} /> Cabut
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {resp.meta.totalPages > 1 && (
            <div className="flex items-center justify-between border-t px-4 py-3 text-sm text-gray-600">
              <span>{resp.meta.total} sesi</span>
              <div className="flex gap-2">
                <button disabled={page <= 1} onClick={() => setPage(p => p - 1)} className="rounded border px-3 py-1 disabled:opacity-40">Sebelumnya</button>
                <span className="px-2 py-1">{page} / {resp.meta.totalPages}</span>
                <button disabled={page >= resp.meta.totalPages} onClick={() => setPage(p => p + 1)} className="rounded border px-3 py-1 disabled:opacity-40">Berikutnya</button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
