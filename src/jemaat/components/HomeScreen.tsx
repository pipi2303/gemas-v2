import { tenantFetch, tenantPath } from '../../lib/tenantPath';
import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import { Bell, BellOff, Cake, ChevronDown, Download, Heart, Home, LogOut, Newspaper, Handshake, User, Users } from 'lucide-react';
import { api, ApiError, FamilyResponse, MeResponse } from '../api';

const OfferingScreen = lazy(() => import('./OfferingScreen'));
const InfoScreen = lazy(() => import('./InfoScreen'));
const ScheduleScreen = lazy(() => import('./ScheduleScreen'));
const ConfirmByToken = lazy(() => import('./ScheduleScreen').then(m => ({ default: m.ConfirmByToken })));
import { formatTanggal, hariMenujuUlangTahun, hitungUsia, labelUlangTahun } from '../lib';
import { Avatar, Badge, Card, Row, Spinner } from './ui';
import PrivacyNotice from './PrivacyNotice';
import { saveCache, loadCache, labelWaktu } from '../offlineCache';
import { CloudOff } from 'lucide-react';
import { useAppConfig, featureEnabled } from '../../lib/appConfig';
import { JEMAAT_WIDGETS } from '../../../modules/registry.jemaat';

type Tab = 'beranda' | 'keluarga' | 'profil';

interface Props {
  me: MeResponse;
  /** Diisi bila data ditampilkan dari salinan offline (waktu salinan disimpan). */
  offlineSince?: string;
  onRetry: () => void;
  onChanged: (me: MeResponse) => void;
  onLoggedOut: () => void;
  onSessionExpired: () => void;
}

export default function HomeScreen({ me, offlineSince, onRetry, onChanged, onLoggedOut, onSessionExpired }: Props) {
  const { modules } = useAppConfig();
  const [tab, setTab] = useState<Tab>('beranda');
  const [showOffering, setShowOffering] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const [showSchedule, setShowSchedule] = useState(false);
  const [confirmToken, setConfirmToken] = useState<string | null>(() => {
    const p = new URLSearchParams(window.location.search);
    return p.get('confirmToken');
  });
  const [pushState, setPushState] = useState<'unknown' | 'granted' | 'denied' | 'subscribed'>('unknown');

  useEffect(() => {
    if (!('Notification' in window) || !('serviceWorker' in navigator)) return;
    if (Notification.permission === 'denied') { setPushState('denied'); return; }
    navigator.serviceWorker.ready.then(reg => reg.pushManager.getSubscription()).then(sub => {
      setPushState(sub ? 'subscribed' : (Notification.permission === 'granted' ? 'granted' : 'unknown'));
    }).catch(() => {});
  }, []);

  const handlePushToggle = useCallback(async () => {
    if (pushState === 'subscribed') {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) { await sub.unsubscribe(); await api.pushUnsubscribe(sub.endpoint).catch(() => {}); }
      setPushState('unknown');
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { setPushState('denied'); return; }
    const cfg = await tenantFetch('/api/config').then(r => r.json()).catch(() => ({}));
    const vapidKey = cfg.vapidPublicKey as string | undefined;
    if (!vapidKey) { setPushState('granted'); return; }
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: vapidKey,
    });
    await api.pushSubscribe(sub.toJSON()).catch(() => {});
    setPushState('subscribed');
  }, [pushState]);
  const [family, setFamily] = useState<FamilyResponse | null>(null);
  const [familyError, setFamilyError] = useState<string | null>(null);
  const [switching, setSwitching] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [showPrivacy, setShowPrivacy] = useState(false);

  const handle = (err: unknown, setMsg?: (m: string) => void) => {
    if (err instanceof ApiError && err.status === 401) onSessionExpired();
    else setMsg?.((err as Error).message);
  };

  useEffect(() => {
    let alive = true;
    setFamily(null); setFamilyError(null);
    const key = `family:${me.activeMemberId}`;
    api.family()
      .then(f => { saveCache(key, f); if (alive) setFamily(f); })
      .catch(e => {
        if (!alive) return;
        const cached = e instanceof ApiError && e.code === 'OFFLINE' ? loadCache<FamilyResponse>(key) : null;
        if (cached) setFamily(cached.data);
        else handle(e, setFamilyError);
      });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me.activeMemberId]);

  async function switchTo(id: string) {
    setPickerOpen(false);
    if (id === me.activeMemberId) return;
    setSwitching(true);
    try {
      await api.switchMember(id);
      onChanged(await api.me());
      setTab('beranda');
    } catch (err) {
      handle(err);
    } finally {
      setSwitching(false);
    }
  }

  async function logout() {
    try { await api.logout(); } catch { /* sesi mungkin sudah berakhir */ }
    onLoggedOut();
  }

  const p = me.profile;
  const firstName = (p.fullName || '').split(' ')[0] || 'Saudara';
  const birthdays = useMemo(() => (family?.members ?? [])
    .map(m => ({ m, days: hariMenujuUlangTahun(m.birthDate) }))
    .filter((x): x is { m: typeof x.m; days: number } => x.days !== null)
    .sort((a, b) => a.days - b.days), [family]);

  return (
    <div className="flex flex-1 flex-col">
      <header className="bg-navy-600 px-5 pb-6 pt-6 text-white">
        <div className="safe-top" />
        <div className="flex items-center gap-3">
          <Avatar name={p.fullName} tone="dark" />
          <div className="min-w-0 flex-1">
            <p className="text-sm text-navy-200">Syalom,</p>
            <h1 className="truncate text-xl font-semibold">{firstName}</h1>
          </div>
        </div>
        {me.linkedMembers.length > 1 && (
          <div className="relative mt-4">
            <button
              onClick={() => setPickerOpen(o => !o)}
              disabled={switching}
              aria-expanded={pickerOpen}
              className="flex w-full items-center justify-between rounded-xl bg-white/10 px-4 py-2.5 text-left text-sm"
            >
              <span className="truncate">
                {switching ? 'Mengganti…' : <>Masuk sebagai <b>{p.fullName}</b></>}
              </span>
              <ChevronDown size={16} aria-hidden />
            </button>
            {pickerOpen && (
              <ul className="absolute inset-x-0 top-full z-10 mt-2 overflow-hidden rounded-xl bg-white text-slate-800 shadow-lg ring-1 ring-black/5">
                <li className="px-4 pb-1 pt-3 text-xs text-slate-500">Email ini dipakai oleh:</li>
                {me.linkedMembers.map(m => (
                  <li key={m.id}>
                    <button
                      onClick={() => switchTo(m.id)}
                      className={`flex w-full items-center gap-3 px-4 py-3 text-left text-sm ${m.id === me.activeMemberId ? 'bg-navy-50 font-semibold' : ''}`}
                    >
                      <Avatar name={m.fullName} size={32} /> {m.fullName}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </header>

      <main className="flex-1 space-y-4 px-4 pb-28 pt-4">
        {offlineSince && (
          <div className="flex items-center gap-3 rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-900 ring-1 ring-amber-200" role="status">
            <CloudOff size={18} className="shrink-0" aria-hidden />
            <span className="flex-1">Menampilkan data terakhir ({labelWaktu(offlineSince)}). Sambungkan internet untuk memperbarui.</span>
            <button onClick={onRetry} className="shrink-0 font-semibold text-amber-900 underline underline-offset-2">Coba lagi</button>
          </div>
        )}
        {tab === 'beranda' && (
          <>
            {hariMenujuUlangTahun(p.birthDate) === 0 && (
              <div className="flex items-center gap-3 rounded-2xl bg-amber-50 p-4 ring-1 ring-amber-200">
                <Cake size={28} className="shrink-0 text-amber-600" aria-hidden />
                <div>
                  <p className="font-semibold text-amber-900">Selamat ulang tahun, {firstName}!</p>
                  <p className="text-sm text-amber-800">Tuhan memberkati Anda di tahun yang baru.</p>
                </div>
              </div>
            )}
            <Card>
              <div className="space-y-1">
                <p className="text-xs uppercase tracking-wide text-slate-500">Kartu Anggota</p>
                <p className="text-lg font-semibold text-slate-800">{p.fullName}</p>
                <p className="font-mono text-sm text-slate-600">{p.memberNumber || 'No. induk belum ada'}</p>
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                {me.sector?.name && <Badge>{me.sector.name}</Badge>}
                {p.membershipStatus && <Badge tone="green">{p.membershipStatus}</Badge>}
                {p.pelkatStatus && <Badge tone="slate">Pelkat {p.pelkatStatus}</Badge>}
              </div>
            </Card>

            <Card title="Sakramen">
              <Row label="Baptis" value={sakramen(p.baptismStatus, p.baptismDate)} />
              <Row label="Sidi" value={sakramen(p.sidiStatus, p.sidiDate)} />
            </Card>

            <Card title="Ulang tahun keluarga">
              {!family && !familyError && <div className="py-4"><Spinner /></div>}
              {familyError && <p className="text-sm text-red-600">{familyError}</p>}
              {family && birthdays.length === 0 && <p className="text-sm text-slate-500">Belum ada tanggal lahir di data keluarga.</p>}
              <ul className="divide-y divide-slate-100">
                {birthdays.slice(0, 4).map(({ m, days }) => (
                  <li key={m.id} className="flex items-center gap-3 py-2.5">
                    <div className={`flex h-9 w-9 items-center justify-center rounded-full ${days <= 7 ? 'bg-amber-100 text-amber-700' : 'bg-slate-100 text-slate-500'}`}>
                      <Cake size={16} aria-hidden />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-slate-800">{m.fullName}</p>
                      <p className="text-xs text-slate-500">{formatTanggal(m.birthDate).replace(/ \d{4}$/, '')}</p>
                    </div>
                    <span className={`text-xs ${days <= 7 ? 'font-semibold text-amber-700' : 'text-slate-500'}`}>{labelUlangTahun(days)}</span>
                  </li>
                ))}
              </ul>
            </Card>

            {/* Persembahan online */}
            {featureEnabled('offerings') && <button onClick={() => setShowOffering(true)}
              className="flex w-full items-center gap-4 rounded-2xl bg-white px-4 py-4 text-left ring-1 ring-slate-200 hover:ring-navy-400 transition-all">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-navy-50">
                <Heart size={20} className="text-navy-600" />
              </div>
              <div>
                <p className="font-semibold text-slate-800">Persembahan</p>
                <p className="text-xs text-slate-500">Bayar via QRIS, upload bukti</p>
              </div>
            </button>}

            {/* Info Jemaat */}
            {['e-warta','worship-schedules','events'].some(featureEnabled) && <button onClick={() => setShowInfo(true)}
              className="flex w-full items-center gap-4 rounded-2xl bg-white px-4 py-4 text-left ring-1 ring-slate-200 hover:ring-navy-400 transition-all">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-navy-50">
                <Newspaper size={20} className="text-navy-600" />
              </div>
              <div>
                <p className="font-semibold text-slate-800">Info Jemaat</p>
                <p className="text-xs text-slate-500">Warta, jadwal ibadah, acara</p>
              </div>
            </button>}

            {/* Jadwal Pelayanan Saya */}
            {featureEnabled('worship-schedules') && <button onClick={() => setShowSchedule(true)}
              className="flex w-full items-center gap-4 rounded-2xl bg-white px-4 py-4 text-left ring-1 ring-slate-200 hover:ring-navy-400 transition-all">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-navy-50">
                <Handshake size={20} className="text-navy-600" />
              </div>
              <div>
                <p className="font-semibold text-slate-800">Jadwal Pelayanan</p>
                <p className="text-xs text-slate-500">Konfirmasi jadwal tugas ibadah</p>
              </div>
            </button>}

            {/* Kartu dari modul v2 yang menyala (modules/<id>/jemaat.tsx). */}
            {JEMAAT_WIDGETS.filter(w => modules.includes(w.meta.id)).map(({ meta, Widget }) => (
              <Suspense key={meta.id} fallback={null}><Widget /></Suspense>
            ))}
          </>
        )}

        {tab === 'keluarga' && (
          <Card title={family?.family?.familyCode ? `Keluarga · ${family.family.familyCode}` : 'Keluarga'}>
            {!family && !familyError && <div className="py-6"><Spinner /></div>}
            {familyError && <p className="text-sm text-red-600">{familyError}</p>}
            {family && !family.family && <p className="text-sm text-slate-500">Anda belum tercatat dalam satu keluarga.</p>}
            <ul className="divide-y divide-slate-100">
              {family?.members.map(m => {
                const age = hitungUsia(m.birthDate);
                return (
                  <li key={m.id} className="flex items-center gap-3 py-3">
                    <Avatar name={m.fullName} size={40} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-slate-800">
                        {m.fullName}{m.id === me.activeMemberId && <span className="ml-1 text-xs text-navy-500">(Anda)</span>}
                      </p>
                      <p className="text-xs text-slate-500">
                        {[m.familyRole, age !== null ? `${age} tahun` : null].filter(Boolean).join(' · ') || '—'}
                      </p>
                    </div>
                    {m.membershipStatus && m.membershipStatus.toLowerCase() !== 'aktif' && <Badge tone="slate">{m.membershipStatus}</Badge>}
                  </li>
                );
              })}
            </ul>
          </Card>
        )}

        {tab === 'profil' && (
          <>
            <Card title="Data diri">
              <Row label="Nama lengkap" value={p.fullName} />
              <Row label="No. induk" value={p.memberNumber} />
              <Row label="Jenis kelamin" value={p.gender} />
              <Row label="Tempat, tgl lahir" value={[p.birthPlace, p.birthDate ? formatTanggal(p.birthDate) : null].filter(Boolean).join(', ')} />
              <Row label="Hubungan keluarga" value={p.familyRole} />
              <Row label="Status nikah" value={p.maritalStatus} />
              <Row label="Pekerjaan" value={p.occupation} />
            </Card>
            <Card title="Kontak">
              <Row label="Nomor HP" value={p.phone !== undefined ? String(p.phone) : undefined} />
              <Row label="Email" value={p.email} />
              <Row label="Alamat" value={p.address} />
            </Card>
            <p className="px-2 text-xs leading-relaxed text-slate-500">
              Ada data yang keliru atau belum lengkap? Sampaikan ke sekretariat gereja atau ketua sektor Anda.{' '}
              <button onClick={() => setShowPrivacy(true)} className="font-medium text-navy-600 underline underline-offset-2">Pemberitahuan privasi</button>
            </p>

            {/* Notifikasi push */}
            {featureEnabled('push') && 'Notification' in window && pushState !== 'denied' && (
              <button onClick={handlePushToggle}
                className="flex w-full items-center gap-3 rounded-2xl bg-white px-4 py-3.5 text-sm ring-1 ring-slate-200">
                {pushState === 'subscribed'
                  ? <><BellOff size={18} className="text-slate-500" /><span className="flex-1 text-left text-slate-700">Nonaktifkan notifikasi</span></>
                  : <><Bell size={18} className="text-navy-600" /><span className="flex-1 text-left text-slate-700">Aktifkan notifikasi</span></>}
              </button>
            )}

            {/* Download data pribadi (UU PDP) */}
            <a href={tenantPath+'/api/v2/jemaat/me/export'} download="data-saya-gemas.json"
              className="flex w-full items-center gap-3 rounded-2xl bg-white px-4 py-3.5 text-sm ring-1 ring-slate-200">
              <Download size={18} className="text-slate-500" />
              <span className="flex-1 text-left text-slate-700">Unduh data saya</span>
            </a>

            <button
              onClick={async () => {
                if (!window.confirm('Apakah Anda yakin ingin mengajukan permintaan hapus akun? Tim gereja akan memprosesnya sesuai UU PDP.')) return;
                const reason = window.prompt('Alasan (opsional):') ?? undefined;
                try { await api.requestAccountDeletion(reason || undefined); window.alert('Permintaan hapus akun berhasil dikirim.'); }
                catch (e) { window.alert((e as Error).message); }
              }}
              className="text-xs text-red-500 underline underline-offset-2 w-full text-center py-1"
            >
              Minta hapus akun
            </button>

            <button
              onClick={logout}
              className="flex w-full items-center justify-center gap-2 rounded-2xl bg-white py-3.5 text-sm font-medium text-red-600 ring-1 ring-slate-200"
            >
              <LogOut size={16} aria-hidden /> Keluar
            </button>
          </>
        )}
      </main>

      <nav className="safe-bottom fixed inset-x-0 bottom-0 mx-auto max-w-md border-t border-slate-200 bg-white/95 backdrop-blur">
        <div className="grid grid-cols-3">
          {([
            ['beranda', 'Beranda', Home],
            ['keluarga', 'Keluarga', Users],
            ['profil', 'Profil', User],
          ] as const).map(([key, label, Icon]) => (
            <button
              key={key}
              onClick={() => setTab(key)}
              aria-current={tab === key ? 'page' : undefined}
              className={`flex flex-col items-center gap-1 py-3 text-xs ${tab === key ? 'font-semibold text-navy-600' : 'text-slate-500'}`}
            >
              <Icon size={22} strokeWidth={tab === key ? 2.4 : 1.8} aria-hidden />
              {label}
            </button>
          ))}
        </div>
      </nav>
      {showPrivacy && <PrivacyNotice onClose={() => setShowPrivacy(false)} />}
      {showOffering && (
        <div className="fixed inset-0 z-50 flex flex-col bg-slate-50">
          <Suspense fallback={<div className="flex flex-1 items-center justify-center"><Spinner /></div>}>
            <OfferingScreen onBack={() => setShowOffering(false)} onSessionExpired={onSessionExpired} />
          </Suspense>
        </div>
      )}
      {showInfo && (
        <div className="fixed inset-0 z-50 flex flex-col bg-slate-50">
          <Suspense fallback={<div className="flex flex-1 items-center justify-center"><Spinner /></div>}>
            <InfoScreen onBack={() => setShowInfo(false)} onSessionExpired={onSessionExpired} />
          </Suspense>
        </div>
      )}
      {showSchedule && (
        <div className="fixed inset-0 z-50 flex flex-col bg-slate-50">
          <Suspense fallback={<div className="flex flex-1 items-center justify-center"><Spinner /></div>}>
            <ScheduleScreen onBack={() => setShowSchedule(false)} onSessionExpired={onSessionExpired} />
          </Suspense>
        </div>
      )}
      {confirmToken && (
        <div className="fixed inset-0 z-50 flex flex-col bg-slate-50">
          <Suspense fallback={<div className="flex flex-1 items-center justify-center"><Spinner /></div>}>
            <ConfirmByToken token={confirmToken} onDone={() => {
              setConfirmToken(null);
              window.history.replaceState({}, '', window.location.pathname);
            }} />
          </Suspense>
        </div>
      )}
    </div>
  );
}

function sakramen(status?: string, date?: string): string | undefined {
  if (!status) return undefined;
  if (status === 'Sudah' && date) return `Sudah · ${formatTanggal(date)}`;
  return status;
}
