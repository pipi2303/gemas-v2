import { featureEnabled } from '../../lib/appConfig';
import { useCallback, useEffect, useState } from 'react';
import { ChevronLeft } from 'lucide-react';
import { api, ApiError, EventItem, WartaItem, WorshipScheduleItem } from '../api';
import { Card, Spinner } from './ui';
import { saveCache, loadCache } from '../offlineCache';

type SubTab = 'warta' | 'jadwal' | 'acara';

interface Props {
  onBack: () => void;
  onSessionExpired: () => void;
}

function formatTgl(d?: string) {
  if (!d) return '';
  const dt = new Date(d);
  if (isNaN(dt.getTime())) return d;
  return dt.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
}

export default function InfoScreen({ onBack, onSessionExpired }: Props) {
  const available = (['warta','jadwal','acara'] as SubTab[]).filter(k => featureEnabled(({warta:'e-warta',jadwal:'worship-schedules',acara:'events'})[k]));
  const [subTab, setSubTab] = useState<SubTab>(available[0]);
  const [wartas, setWartas] = useState<WartaItem[] | null>(null);
  const [schedules, setSchedules] = useState<WorshipScheduleItem[] | null>(null);
  const [events, setEvents] = useState<EventItem[] | null>(null);
  const [myRegs, setMyRegs] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [regLoading, setRegLoading] = useState<string | null>(null);

  const handleErr = useCallback((err: unknown) => {
    if (err instanceof ApiError && err.status === 401) onSessionExpired();
    else setError((err as Error).message);
  }, [onSessionExpired]);

  useEffect(() => {
    if (!featureEnabled('e-warta') || wartas !== null) return;
    api.wartas()
      .then(d => { saveCache('wartas', d); setWartas(d); })
      .catch(e => {
        const c = e instanceof ApiError && e.code === 'OFFLINE' ? loadCache<WartaItem[]>('wartas') : null;
        if (c) setWartas(c.data); else handleErr(e);
      });
  }, [wartas, handleErr]);

  useEffect(() => {
    if (!featureEnabled('worship-schedules') || schedules !== null) return;
    api.worshipSchedules()
      .then(d => { saveCache('worship-schedules', d); setSchedules(d); })
      .catch(e => {
        const c = e instanceof ApiError && e.code === 'OFFLINE' ? loadCache<WorshipScheduleItem[]>('worship-schedules') : null;
        if (c) setSchedules(c.data); else handleErr(e);
      });
  }, [schedules, handleErr]);

  useEffect(() => {
    if (!featureEnabled('events') || events !== null) return;
    Promise.all([api.events(), api.myRegistrations()])
      .then(([evts, regs]) => { saveCache('events', evts); setEvents(evts); setMyRegs(regs); })
      .catch(e => {
        const c = e instanceof ApiError && e.code === 'OFFLINE' ? loadCache<EventItem[]>('events') : null;
        if (c) setEvents(c.data); else handleErr(e);
      });
  }, [events, handleErr]);

  async function toggleReg(eventId: string, registered: boolean) {
    setRegLoading(eventId);
    try {
      if (registered) {
        await api.cancelEventRegistration(eventId);
        setMyRegs(r => r.filter(id => id !== eventId));
      } else {
        await api.registerEvent(eventId);
        setMyRegs(r => [...r, eventId]);
      }
    } catch (e) { handleErr(e); } finally { setRegLoading(null); }
  }

  return (
    <div className="flex flex-1 flex-col bg-slate-50">
      <header className="bg-navy-600 px-5 pb-4 pt-6 text-white">
        <div className="safe-top" />
        <div className="flex items-center gap-3">
          <button onClick={onBack} className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10" aria-label="Kembali">
            <ChevronLeft size={20} aria-hidden />
          </button>
          <h1 className="text-lg font-semibold">Info Jemaat</h1>
        </div>
        <div className="mt-4 flex gap-2">
          {available.map(t => (
            <button
              key={t}
              onClick={() => setSubTab(t)}
              className={`rounded-full px-4 py-1.5 text-sm font-medium transition-colors ${subTab === t ? 'bg-white text-navy-700' : 'bg-white/15 text-white'}`}
            >
              {t === 'warta' ? 'Warta' : t === 'jadwal' ? 'Jadwal' : 'Acara'}
            </button>
          ))}
        </div>
      </header>

      <main className="flex-1 space-y-3 overflow-y-auto px-4 pb-8 pt-4">
        {error && <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-600">{error}</p>}

        {subTab === 'warta' && (
          wartas === null
            ? <div className="flex justify-center py-12"><Spinner /></div>
            : wartas.length === 0
              ? <p className="text-center text-sm text-slate-500 py-12">Belum ada warta tersedia.</p>
              : wartas.map(w => (
                <div key={w.id}><Card>
                  <p className="text-xs text-slate-500">{formatTgl(w.date)}</p>
                  <p className="mt-0.5 font-semibold text-slate-800">{w.title}</p>
                  {w.sections && w.sections.length > 0 && (
                    <p className="mt-1.5 line-clamp-2 text-sm text-slate-600">{w.sections[0].content}</p>
                  )}
                </Card></div>
              ))
        )}

        {subTab === 'jadwal' && (
          schedules === null
            ? <div className="flex justify-center py-12"><Spinner /></div>
            : schedules.length === 0
              ? <p className="text-center text-sm text-slate-500 py-12">Tidak ada jadwal ibadah mendatang.</p>
              : schedules.map(s => (
                <div key={s.id}><Card>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium uppercase tracking-wide text-navy-500">{s.type}</p>
                      <p className="mt-0.5 font-semibold text-slate-800">{s.title}</p>
                      <p className="text-sm text-slate-500">{formatTgl(s.date)} · {s.time}</p>
                      {s.location && <p className="text-xs text-slate-400">{s.location}</p>}
                    </div>
                  </div>
                  {s.sermon_theme && (
                    <p className="mt-2 text-sm text-slate-600">
                      <span className="font-medium">Tema:</span> {s.sermon_theme}
                      {s.bible_verse && <span className="ml-1 text-slate-400">({s.bible_verse})</span>}
                    </p>
                  )}
                </Card></div>
              ))
        )}

        {subTab === 'acara' && (
          events === null
            ? <div className="flex justify-center py-12"><Spinner /></div>
            : events.length === 0
              ? <p className="text-center text-sm text-slate-500 py-12">Tidak ada acara mendatang.</p>
              : events.map(e => {
                const registered = myRegs.includes(e.id);
                const loading = regLoading === e.id;
                return (
                  <div key={e.id}><Card>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-medium uppercase tracking-wide text-navy-500">{e.type}</p>
                        <p className="mt-0.5 font-semibold text-slate-800">{e.title}</p>
                        <p className="text-sm text-slate-500">{formatTgl(e.date)} · {e.time}</p>
                        {e.location && <p className="text-xs text-slate-400">{e.location}</p>}
                      </div>
                      <button
                        onClick={() => toggleReg(e.id, registered)}
                        disabled={loading}
                        className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${registered ? 'bg-slate-100 text-slate-600' : 'bg-navy-600 text-white'}`}
                      >
                        {loading ? '…' : registered ? 'Batalkan' : 'Daftar'}
                      </button>
                    </div>
                  </Card></div>
                );
              })
        )}
      </main>
    </div>
  );
}
