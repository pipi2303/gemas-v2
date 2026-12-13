import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, MeResponse } from './api';
import LoginScreen from './components/LoginScreen';
import HomeScreen from './components/HomeScreen';
import { Spinner, OfflineBanner } from './components/ui';

type State =
  | { kind: 'loading' }
  | { kind: 'login' }
  | { kind: 'ready'; me: MeResponse }
  | { kind: 'error'; message: string };

export default function App() {
  const [state, setState] = useState<State>({ kind: 'loading' });

  const load = useCallback(async () => {
    setState({ kind: 'loading' });
    try {
      setState({ kind: 'ready', me: await api.me() });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) setState({ kind: 'login' });
      else setState({ kind: 'error', message: (err as Error).message });
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  return (
    <div className="mx-auto flex min-h-full max-w-md flex-col bg-cream-50">
      <OfflineBanner />
      {state.kind === 'loading' && (
        <div className="flex flex-1 items-center justify-center"><Spinner label="Memuat…" /></div>
      )}
      {state.kind === 'login' && <LoginScreen onLoggedIn={load} />}
      {state.kind === 'ready' && (
        <HomeScreen
          me={state.me}
          onChanged={me => setState({ kind: 'ready', me })}
          onLoggedOut={() => setState({ kind: 'login' })}
          onSessionExpired={() => setState({ kind: 'login' })}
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
