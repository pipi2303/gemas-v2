import { featureEnabled } from '../lib/appConfig';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, MeResponse } from './api';
import LoginScreen from './components/LoginScreen';
import HomeScreen from './components/HomeScreen';
import PrivacyNotice from './components/PrivacyNotice';
import { Spinner, OfflineBanner } from './components/ui';
import { saveCache, loadCache, clearCache } from './offlineCache';

type State =
  | { kind: 'loading' }
  | { kind: 'login' }
  | { kind: 'ready'; me: MeResponse; offlineSince?: string }
  | { kind: 'error'; message: string };

export default function App() {
  const [state, setState] = useState<State>({ kind: 'loading' });

  const load = useCallback(async () => {
    setState({ kind: 'loading' });
    try {
      const me = await api.me();
      saveCache('me', me);
      setState({ kind: 'ready', me });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        clearCache(); // sesi berakhir: salinan data di perangkat ikut dihapus
        setState({ kind: 'login' });
        return;
      }
      // Offline: tampilkan data terakhir kalau ada.
      const cached = err instanceof ApiError && err.code === 'OFFLINE' ? loadCache<MeResponse>('me') : null;
      if (cached) setState({ kind: 'ready', me: cached.data, offlineSince: cached.savedAt });
      else setState({ kind: 'error', message: (err as Error).message });
    }
  }, []);

  useEffect(() => { if (featureEnabled('portal')) void load(); }, [load]);
  if (!featureEnabled('portal')) return <p className="p-8 text-center">Portal jemaat belum tersedia. Hubungi pengurus gereja.</p>;

  return (
    <div className="mx-auto flex min-h-full max-w-md flex-col bg-cream-50">
      <OfflineBanner />
      {state.kind === 'loading' && (
        <div className="flex flex-1 items-center justify-center"><Spinner label="Memuat…" /></div>
      )}
      {state.kind === 'login' && <LoginScreen onLoggedIn={load} />}
      {state.kind === 'ready' && !state.me.hasConsented && (
        <PrivacyNotice
          forceConsent
          onConsent={async () => {
            await api.recordConsent().catch(() => {});
            const me = await api.me().catch(() => ({ ...state.me, hasConsented: true }));
            saveCache('me', me);
            setState({ kind: 'ready', me });
          }}
          onClose={() => {}}
        />
      )}
      {state.kind === 'ready' && state.me.hasConsented !== false && (
        <HomeScreen
          me={state.me}
          offlineSince={state.offlineSince}
          onRetry={load}
          onChanged={me => { saveCache('me', me); setState({ kind: 'ready', me }); }}
          onLoggedOut={() => { clearCache(); setState({ kind: 'login' }); }}
          onSessionExpired={() => { clearCache(); setState({ kind: 'login' }); }}
        />
      )}
      {state.kind === 'error' && (
        <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
          <p className="text-slate-700">{state.message}</p>
          <button onClick={load} className="rounded-xl bg-navy-600 px-5 py-3 font-medium text-white">Coba lagi</button>
        </div>
      )}
    </div>
  );
}
