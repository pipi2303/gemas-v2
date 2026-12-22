import { FormEvent, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Mail, MailCheck } from 'lucide-react';
import { api, ApiError } from '../api';
import { emailTerlihatValid } from '../lib';
import { useAppConfig, jemaatNameOf } from '../../lib/appConfig';
import PrivacyNotice from './PrivacyNotice';

type Step = { kind: 'email' } | { kind: 'code'; masked: string; minutes: number };

export default function LoginScreen({ onLoggedIn }: { onLoggedIn: () => void }) {
  const { church } = useAppConfig();
  const [step, setStep] = useState<Step>({ kind: 'email' });
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resendIn, setResendIn] = useState(0);
  const codeRef = useRef<HTMLInputElement>(null);
  const [showPrivacy, setShowPrivacy] = useState(false);

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn(s => s - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  useEffect(() => {
    if (step.kind === 'code') codeRef.current?.focus();
  }, [step.kind]);

  async function sendCode(e?: FormEvent) {
    e?.preventDefault();
    if (!emailTerlihatValid(email)) { setError('Masukkan alamat email yang terdaftar di gereja, contoh nama@gmail.com.'); return; }
    setBusy(true); setError(null);
    try {
      const r = await api.requestOtp(email.trim());
      setStep({ kind: 'code', masked: r.email, minutes: r.expiresInMinutes });
      setResendIn(r.resendAfterSeconds);
      setCode('');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function verify(value: string) {
    if (value.length !== 6 || busy) return;
    setBusy(true); setError(null);
    try {
      await api.verifyOtp(email.trim(), value);
      onLoggedIn();
    } catch (err) {
      setError(err instanceof ApiError && err.code === 'OTP_LOCKED'
        ? 'Terlalu banyak percobaan. Silakan minta kode baru.'
        : (err as Error).message);
      setCode('');
      codeRef.current?.focus();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-1 flex-col">
      <header className="bg-navy-600 px-6 pb-10 pt-12 text-white">
        <div className="safe-top" />
        <img src={church.logoUrl} alt="" className="mb-5 h-14 w-14 rounded-2xl bg-white object-contain p-1" />
        <h1 className="text-2xl font-semibold leading-tight">{church.welcome || 'Selamat datang,'}<br />Jemaat {jemaatNameOf(church.name)}</h1>
        <p className="mt-2 text-sm text-navy-200">Masuk dengan alamat email yang terdaftar di sekretariat gereja.</p>
      </header>

      <main className="-mt-5 flex-1 rounded-t-3xl bg-cream-50 px-6 pt-8">
        {step.kind === 'email' ? (
          <form onSubmit={sendCode} noValidate>
            <label htmlFor="email" className="mb-2 block text-sm font-medium text-slate-700">Email</label>
            <div className="flex items-center gap-3 rounded-2xl bg-white px-4 ring-1 ring-slate-200 focus-within:ring-2 focus-within:ring-navy-500">
              <Mail size={18} className="text-slate-400" aria-hidden />
              <input
                id="email"
                type="email"
                inputMode="email"
                autoComplete="email"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="nama@gmail.com"
                value={email}
                onChange={e => { setEmail(e.target.value); setError(null); }}
                className="w-full bg-transparent py-4 text-lg outline-none placeholder:text-slate-300"
              />
            </div>
            {error && <p className="mt-3 text-sm text-red-600" role="alert">{error}</p>}
            <button
              type="submit"
              disabled={busy || !email.trim()}
              className="mt-6 w-full rounded-2xl bg-navy-600 py-4 text-base font-semibold text-white transition active:scale-[0.99] disabled:opacity-50"
            >
              {busy ? 'Mengirim…' : 'Kirim kode masuk'}
            </button>
            <p className="mt-6 flex items-start gap-2 text-xs leading-relaxed text-slate-500">
              <MailCheck size={16} className="mt-0.5 shrink-0" aria-hidden />
              Kode 6 digit dikirim ke email ini. Tidak masuk? Periksa folder Spam/Promosi. Email belum terdaftar atau
              sudah berganti? Hubungi sekretariat atau ketua sektor Anda.
            </p>
            <button type="button" onClick={() => setShowPrivacy(true)} className="mt-3 text-xs font-medium text-navy-600 underline underline-offset-2">
              Pemberitahuan privasi
            </button>
          </form>
        ) : (
          <div>
            <button
              onClick={() => { setStep({ kind: 'email' }); setError(null); }}
              className="-ml-1 mb-4 flex items-center gap-1 text-sm text-navy-600"
            >
              <ArrowLeft size={16} aria-hidden /> Ganti email
            </button>
            <h2 className="text-lg font-semibold text-slate-800">Masukkan kode</h2>
            <p className="mt-1 text-sm text-slate-500">
              Jika <span className="font-medium text-slate-700">{step.masked}</span> terdaftar sebagai anggota aktif,
              kode sudah dikirim. Berlaku {step.minutes} menit.
            </p>
            <input
              ref={codeRef}
              aria-label="Kode 6 digit"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="\d*"
              maxLength={6}
              value={code}
              disabled={busy}
              onChange={e => {
                const v = e.target.value.replace(/\D/g, '').slice(0, 6);
                setCode(v); setError(null);
                if (v.length === 6) void verify(v);
              }}
              className="mt-6 w-full rounded-2xl bg-white py-4 text-center font-mono text-3xl tracking-[0.5em] ring-1 ring-slate-200 outline-none focus:ring-2 focus:ring-navy-500"
              placeholder="••••••"
            />
            {error && <p className="mt-3 text-sm text-red-600" role="alert">{error}</p>}
            {busy && <p className="mt-3 text-sm text-slate-500">Memeriksa kode…</p>}
            <div className="mt-6 text-center text-sm">
              {resendIn > 0 ? (
                <span className="text-slate-400">Kirim ulang kode dalam {resendIn} detik</span>
              ) : (
                <button onClick={() => sendCode()} disabled={busy} className="font-medium text-navy-600">Kirim ulang kode</button>
              )}
            </div>
          </div>
        )}
      </main>
      {showPrivacy && <PrivacyNotice onClose={() => setShowPrivacy(false)} />}
    </div>
  );
}
