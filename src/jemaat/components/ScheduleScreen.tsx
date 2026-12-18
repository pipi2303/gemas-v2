import { useEffect, useState } from 'react';
import { ChevronLeft, CheckCircle2, XCircle, Clock, Calendar, User } from 'lucide-react';
import { api, ApiError, ServiceConfirmation } from '../api';
import { Card, Spinner } from './ui';

const STATUS_LABEL: Record<string, string> = {
  pending: 'Belum dikonfirmasi',
  confirmed: 'Hadir',
  declined: 'Tidak hadir',
};
const STATUS_ICON = {
  pending: <Clock size={16} className="text-amber-500" />,
  confirmed: <CheckCircle2 size={16} className="text-green-500" />,
  declined: <XCircle size={16} className="text-red-400" />,
};

function formatTgl(d?: string | null) {
  if (!d) return '';
  const dt = new Date(d);
  if (isNaN(dt.getTime())) return d;
  return dt.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}

// ── Konfirmasi via token (dari email link) ────────────────────────────────────
export function ConfirmByToken({ token, onDone }: { token: string; onDone: () => void }) {
  const [info, setInfo] = useState<ServiceConfirmation | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState<'confirmed' | 'declined' | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.getConfirmInfo(token)
      .then(setInfo)
      .catch(() => setError('Link konfirmasi tidak ditemukan atau sudah kedaluwarsa.'))
      .finally(() => setLoading(false));
  }, [token]);

  async function respond(action: 'confirmed' | 'declined') {
    setSubmitting(true);
    try {
      await api.confirmSchedule(token, action);
      setDone(action);
    } catch {
      setError('Gagal menyimpan konfirmasi. Coba lagi.');
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) return <div className="flex flex-1 items-center justify-center"><Spinner /></div>;

  return (
    <div className="flex flex-1 flex-col bg-slate-50">
      <header className="bg-navy-600 px-4 py-4 text-white flex items-center gap-3">
        <div className="safe-top" />
        <button onClick={onDone} className="rounded-full p-1 hover:bg-white/10"><ChevronLeft size={22} /></button>
        <h2 className="text-lg font-semibold">Konfirmasi Jadwal</h2>
      </header>
      <main className="flex-1 px-4 py-6 space-y-4">
        {error && <p className="text-red-600 text-sm text-center">{error}</p>}
        {info && !done && (
          <Card className="space-y-4 p-5">
            <div className="space-y-2">
              <p className="text-xs text-slate-500 uppercase tracking-wide">Jadwal Ibadah</p>
              <p className="font-semibold text-slate-800 text-lg">{info.schedule_title}</p>
              <p className="text-slate-600 text-sm">{formatTgl(info.schedule_date)}{info.schedule_time ? ` · ${info.schedule_time} WIB` : ''}</p>
            </div>
            <div className="rounded-xl bg-slate-50 px-4 py-3 space-y-1">
              <p className="text-xs text-slate-500">Peran Anda</p>
              <p className="font-medium text-slate-800">{info.officer_category}</p>
            </div>
            {info.status !== 'pending' && (
              <div className="flex items-center gap-2 text-sm">
                {STATUS_ICON[info.status]}
                <span>Sudah dikonfirmasi: <b>{STATUS_LABEL[info.status]}</b></span>
              </div>
            )}
            {info.status === 'pending' && (
              <div className="grid grid-cols-2 gap-3">
                <button disabled={submitting} onClick={() => respond('confirmed')}
                  className="flex items-center justify-center gap-2 rounded-xl bg-green-600 py-3 font-semibold text-white disabled:opacity-40">
                  <CheckCircle2 size={18} /> Hadir
                </button>
                <button disabled={submitting} onClick={() => respond('declined')}
                  className="flex items-center justify-center gap-2 rounded-xl bg-red-600 py-3 font-semibold text-white disabled:opacity-40">
                  <XCircle size={18} /> Tidak Hadir
                </button>
              </div>
            )}
          </Card>
        )}
        {done && (
          <Card className="flex flex-col items-center gap-4 py-10 text-center">
            {done === 'confirmed'
              ? <CheckCircle2 size={56} className="text-green-500" />
              : <XCircle size={56} className="text-red-400" />}
            <div>
              <p className="font-semibold text-slate-800 text-lg">
                {done === 'confirmed' ? 'Konfirmasi diterima!' : 'Konfirmasi diterima'}
              </p>
              <p className="text-sm text-slate-500 mt-1">
                {done === 'confirmed' ? 'Terima kasih. Sampai jumpa di ibadah!' : 'Terima kasih. Admin sudah diberitahu.'}
              </p>
            </div>
            <button onClick={onDone} className="rounded-xl border border-navy-600 px-6 py-2.5 text-sm font-semibold text-navy-600">
              Kembali
            </button>
          </Card>
        )}
      </main>
    </div>
  );
}

// ── Jadwal Saya (logged-in) ───────────────────────────────────────────────────
interface Props {
  onBack: () => void;
  onSessionExpired: () => void;
}

export default function ScheduleScreen({ onBack, onSessionExpired }: Props) {
  const [schedules, setSchedules] = useState<ServiceConfirmation[] | null>(null);
  const [error, setError] = useState('');
  const [responding, setResponding] = useState<string | null>(null);

  useEffect(() => {
    api.mySchedules()
      .then(setSchedules)
      .catch(e => {
        if (e instanceof ApiError && e.status === 401) onSessionExpired();
        else setError(e.message);
      });
  }, []);

  async function respond(token: string, action: 'confirmed' | 'declined') {
    setResponding(token);
    try {
      await api.confirmSchedule(token, action);
      setSchedules(s => s ? s.map(c => c.token === token ? { ...c, status: action, responded_at: new Date().toISOString() } : c) : s);
    } catch {
      setError('Gagal menyimpan konfirmasi');
    } finally {
      setResponding(null);
    }
  }

  return (
    <div className="flex flex-1 flex-col bg-slate-50">
      <header className="bg-navy-600 px-4 py-4 text-white flex items-center gap-3">
        <div className="safe-top" />
        <button onClick={onBack} className="rounded-full p-1 hover:bg-white/10"><ChevronLeft size={22} /></button>
        <h2 className="text-lg font-semibold">Jadwal Pelayanan Saya</h2>
      </header>
      <main className="flex-1 px-4 py-4 space-y-3 overflow-auto pb-8">
        {!schedules && !error && <div className="flex justify-center py-10"><Spinner /></div>}
        {error && <p className="text-center text-sm text-red-600">{error}</p>}
        {schedules?.length === 0 && (
          <div className="flex flex-col items-center gap-3 py-16 text-slate-400">
            <Calendar size={40} />
            <p className="text-sm">Tidak ada jadwal pelayanan mendatang</p>
          </div>
        )}
        {schedules?.map(c => (
          <Card key={c.id || c.token} className="p-4 space-y-3">
            <div>
              <p className="font-semibold text-slate-800">{c.schedule_title}</p>
              <p className="text-xs text-slate-500">{formatTgl(c.schedule_date)}{c.schedule_time ? ` · ${c.schedule_time} WIB` : ''}</p>
            </div>
            <div className="flex items-center gap-2">
              <User size={14} className="text-slate-400" />
              <span className="text-sm text-slate-600">{c.officer_category}</span>
            </div>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-sm">
                {STATUS_ICON[c.status]}
                <span className="text-slate-600">{STATUS_LABEL[c.status]}</span>
              </div>
              {c.status === 'pending' && c.token && (
                <div className="flex gap-2">
                  <button disabled={!!responding} onClick={() => respond(c.token!, 'confirmed')}
                    className="rounded-lg bg-green-50 px-3 py-1.5 text-xs font-semibold text-green-700 hover:bg-green-100 disabled:opacity-40">
                    Hadir
                  </button>
                  <button disabled={!!responding} onClick={() => respond(c.token!, 'declined')}
                    className="rounded-lg bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-100 disabled:opacity-40">
                    Tidak
                  </button>
                </div>
              )}
            </div>
          </Card>
        ))}
      </main>
    </div>
  );
}
