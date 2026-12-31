import { tenantFetch, storagePrefix, tenantPath } from '../../lib/tenantPath';
import React, { useState } from 'react';
import { useApp, type LoginPrompt } from '../context/AppContext';
import { useAppConfig } from '../../lib/appConfig';
import { Eye, EyeOff, Lock, User, ShieldCheck, Sparkles } from 'lucide-react';

const GOLD = '#dfb774';

export function LoginPage() {
  const { login } = useApp();
  const { church,plan } = useAppConfig();
  const brand = church.brandName || 'GEMAS';
  const [username, setUsername] = useState('');
  const [pending,setPending] = useState<LoginPrompt>();
  const [elapsed,setElapsed]=useState(0);
  const remaining=Math.max(0,(pending?.wait||0)-elapsed);
  const retry=Math.max(0,(pending?.retry||0)-elapsed);
  const expired=!!pending?.wait&&!remaining&&!pending.mandatory;
  const clock=(seconds:number)=>[Math.floor(seconds/60),seconds%60].map(v=>String(v).padStart(2,'0')).join(':');
  React.useEffect(()=>{
    if(!pending)return;
    const start=Date.now();
    const timer=setInterval(()=>{
      const age=Math.floor((Date.now()-start)/1000);
      setElapsed(age);
      if(age>=Math.max(pending.retry||0,pending.wait||0))clearInterval(timer);
    },1000);
    return ()=>clearInterval(timer);
  },[pending]);
  const [code,setCode] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const [sso,setSSO]=useState<{providers:string[];required:boolean}>({providers:[],required:false});
  const started=React.useRef(false);
  React.useEffect(()=>{
    if(!plan||started.current)return;
    started.current=true;
    void tenantFetch('/api/auth/sso/providers',{cache:'no-store'}).then(r=>r.ok?r.json():null)
      .then(v=>{if(Array.isArray(v?.providers))setSSO(v)}).catch(()=>{});
    const state=window.location.hash;
    if(!state.startsWith('#sso='))return;
    const back=sessionStorage.getItem(storagePrefix + 'gemas-sso-return')||'';
    sessionStorage.removeItem(storagePrefix + 'gemas-sso-return');
    history.replaceState(null,'',window.location.pathname+(/^#oauth=[a-f0-9-]{36}$/.test(back)?back:''));
    if(state==='#sso=finish'){
      setLoading(true);
      void login('','',true).catch(e=>setError(e.message||'Silakan ulangi login SSO.')).finally(()=>setLoading(false));
    }else setError(/^#sso=pending-[a-f0-9]{12}$/.test(state)?'Kode pencocokan '+state.slice(-12)+'. Berikan hanya kepada Owner melalui jalur tepercaya. Masuk kembali setelah disetujui.':'SSO gagal atau kedaluwarsa. Silakan ulangi.');
  },[plan,login]);

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError('');
    if (!username.trim() || !password) {
      setError('Username dan password wajib diisi.');
      return;
    }
    setLoading(true);
    try {
      const next=await login(username.trim(),password,false,e&&pending?.challenge&&!expired?{challenge:pending.challenge,code}:undefined);
      setCode('');
      if(next){setElapsed(0);setPending(next);return;}
      setPending(undefined);
      setPassword('');
    } catch (err: any) {
      // Security fix (QA pass 2026-09-15): login() sekarang melempar error
      // asli dari server (mis. "Username atau password salah" vs "Gagal
      // terhubung ke server") daripada diam-diam fallback ke kredensial
      // hardcoded di client -- lihat perbaikan di AppContext.tsx.
      setError(err?.message || 'Username atau password tidak valid.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <style>{`
        @keyframes floatY {
          0%   { transform: translateY(0px); }
          50%  { transform: translateY(-10px); }
          100% { transform: translateY(0px); }
        }
        @keyframes pulseRing {
          0%   { transform: scale(1);   opacity: 0.6; }
          70%  { transform: scale(1.5); opacity: 0; }
          100% { transform: scale(1.5); opacity: 0; }
        }
        @keyframes fadeSlideUp {
          from { opacity: 0; transform: translateY(18px); }
          to   { opacity: 1; transform: translateY(0); }
        }
        @keyframes shimmer {
          0%   { background-position: -200% center; }
          100% { background-position: 200% center; }
        }
        .feature-card { animation: floatY 4s ease-in-out infinite; }
        .pulse-ring {
          position: absolute; inset: -4px;
          border-radius: 9999px;
          border: 2px solid rgba(223,183,116,0.5);
          animation: pulseRing 2.5s cubic-bezier(0.215,0.61,0.355,1) infinite;
        }
        .pulse-ring-2 {
          position: absolute; inset: -4px;
          border-radius: 9999px;
          border: 2px solid rgba(223,183,116,0.3);
          animation: pulseRing 2.5s cubic-bezier(0.215,0.61,0.355,1) 1.2s infinite;
        }
        .fade-up { animation: fadeSlideUp 0.55s ease both; }
        .fade-up-1 { animation: fadeSlideUp 0.55s 0.07s ease both; }
        .fade-up-2 { animation: fadeSlideUp 0.55s 0.14s ease both; }
        .fade-up-3 { animation: fadeSlideUp 0.55s 0.21s ease both; }
        .fade-up-4 { animation: fadeSlideUp 0.55s 0.28s ease both; }
        .fade-up-5 { animation: fadeSlideUp 0.55s 0.35s ease both; }
        .dot-grid {
          background-image: radial-gradient(rgba(255,255,255,0.08) 1px, transparent 1px);
          background-size: 22px 22px;
        }
        .login-btn {
          position: relative;
          overflow: hidden;
          background: linear-gradient(135deg, var(--church-color, #144f6b) 0%, var(--church-color, #144f6b) 100%);
          background-size: 200% auto;
          transition: box-shadow 0.2s, background-position 0.4s;
        }
        .login-btn:hover:not(:disabled) {
          background-position: right center;
          box-shadow: 0 10px 28px rgba(20,79,107,0.5) !important;
        }
        .login-btn::after {
          content: '';
          position: absolute; inset: 0;
          background: linear-gradient(110deg, transparent 40%, rgba(255,255,255,0.28) 50%, transparent 60%);
          background-size: 200% 100%;
          animation: shimmer 3.2s ease-in-out infinite;
        }
        .gold-divider {
          height: 1px;
          background: linear-gradient(90deg, transparent, rgba(223,183,116,0.5), transparent);
        }
      `}</style>

      <div className="min-h-screen flex" style={{ background: '#0a1e2c' }}>

        {/* ===== LEFT PANEL ===== */}
        <div
          className="hidden lg:flex flex-col flex-1 relative overflow-hidden"
          style={{ background: church.color ? `linear-gradient(145deg, #0a1e2c, ${church.color}, #0a1e2c)` : 'linear-gradient(145deg, #0a1e2c 0%, #0f2d41 55%, #0a1e2c 100%)' }}
        >
          {/* Decorative radial glows + texture */}
          <div className="absolute inset-0 overflow-hidden pointer-events-none">
            <div className="absolute inset-0 dot-grid opacity-40" />
            <div className="absolute -top-24 -left-24 w-80 h-80 rounded-full opacity-[0.12]"
              style={{ background: `radial-gradient(circle, ${GOLD}, transparent)` }} />
            <div className="absolute -bottom-32 -right-16 w-[480px] h-[480px] rounded-full opacity-10"
              style={{ background: 'radial-gradient(circle, var(--church-color, #144f6b), transparent)' }} />
            <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[620px] h-[620px] rounded-full opacity-[0.05]"
              style={{ background: `radial-gradient(circle, ${GOLD}, transparent 70%)` }} />
          </div>

          <div className="relative flex flex-col justify-between h-full p-12">

            {/* Brand + pulse logo */}
            <div className="fade-up flex items-center gap-3.5">
              <div className="relative flex-shrink-0">
                <div className="pulse-ring" />
                <div className="pulse-ring-2" />
                <div className="w-12 h-12 flex items-center justify-center relative z-10">
                  <img
                    src={church.logoUrl?.endsWith('/api/lab-logo') ? church.logoUrl : '/logo-gemas-outline.png'}
                    alt={brand}
                    className="w-full h-full object-contain drop-shadow-[0_2px_6px_rgba(0,0,0,0.45)]"
                  />
                </div>
              </div>
              <div>
                <p className="font-serif-church text-white font-bold" style={{ fontSize: '15px', letterSpacing: '0.14em' }}>
                  {church.brandName || 'G E M A S'}
                </p>
                <div className="mt-1 h-px w-8" style={{ background: GOLD, opacity: 0.6 }} />
                <p className="mt-1" style={{ fontSize: '11px', color: 'rgba(255,255,255,0.4)', letterSpacing: '0.02em' }}>
                  {church.brandName ? church.name : 'Gereja Management System'}
                </p>
              </div>
            </div>

            {/* Center: hero + feature list */}
            <div>
              {/* Badge */}
              <div className="fade-up-1 inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full mb-7"
                style={{ background: 'rgba(223,183,116,0.1)', border: '1px solid rgba(223,183,116,0.28)' }}>
                <Sparkles className="w-3 h-3" style={{ color: GOLD }} />
                <span style={{ fontSize: '11.5px', color: GOLD, fontWeight: 600, letterSpacing: '0.03em' }}>
                  Melayani dengan Data Bertumbuh dengan Iman
                </span>
              </div>

              {/* Hero text */}
              <h1 className="fade-up-2 mb-4 font-serif-church" style={{
                fontSize: '44px', fontWeight: 700, color: 'white', lineHeight: 1.18, letterSpacing: '-0.01em',
              }}>
                Kelola Jemaat<br />
                <span style={{ color: GOLD, fontStyle: 'italic' }}>Lebih Efisien</span>
              </h1>
              <p className="fade-up-3" style={{ fontSize: '14.5px', color: 'rgba(255,255,255,0.5)', lineHeight: 1.75, maxWidth: '380px' }}>
                Sistem informasi lengkap untuk administrasi, peribadahan, dan keuangan jemaat secara terintegrasi, aman, dan profesional.
              </p>

            </div>

            {/* Bottom: trust row + copyright */}
            <div className="fade-up-5">
              <div className="gold-divider mb-5" />
              <p style={{ fontSize: '11.5px', color: 'rgba(255,255,255,0.2)' }}>
                © {new Date().getFullYear()} {church.brandName || 'GEMAS — Gereja Management System'}. Hak cipta dilindungi undang-undang.
              </p>
            </div>
          </div>
        </div>

        {/* ===== RIGHT PANEL ===== */}
        <div className="flex-1 lg:max-w-[480px] flex flex-col justify-center relative dot-grid"
          style={{ background: '#fbfaf8', backgroundImage: 'radial-gradient(rgba(15,23,42,0.035) 1px, transparent 1px)', backgroundSize: '22px 22px' }}>

          {/* Top decorative bar */}
          <div className="absolute top-0 left-0 right-0 h-[3px]"
            style={{ background: `linear-gradient(90deg, var(--church-color, #144f6b), ${GOLD}, var(--church-color, #144f6b))` }} />

          {/* Badge logo gereja (dari identitas deployment, CHURCH_NAME/CHURCH_LOGO_URL) -- mengambang di pojok kanan atas panel, di luar kartu login.
              Ukuran logo & teks disamakan dengan logo GEMAS di panel kiri (w-12 h-12, 15px/700/0.14em). */}
          <div className="fade-up absolute top-6 right-6 sm:top-8 sm:right-10 flex items-center gap-3 z-10">
            <span
              className="font-serif-church"
              style={{ fontSize: '15px', fontWeight: 700, color: 'var(--church-color, #144f6b)', letterSpacing: '0.14em' }}
            >
              {church.name}
            </span>
            <img
              src={church.logoUrl}
              alt={`Logo ${church.name}`}
              className="w-12 h-12 object-contain flex-shrink-0"
            />
          </div>

          <div className="px-10 py-12 w-full max-w-md mx-auto">

            {/* Card wrapper */}
            <div className="rounded-3xl bg-white p-8" style={{ border: '1px solid #ececec', boxShadow: '0 20px 50px -12px rgba(15,23,42,0.12)' }}>

            {/* Mobile logo */}
            <div className="flex lg:hidden items-center gap-3 mb-8">
              <div className="w-10 h-10 rounded-xl flex items-center justify-center bg-white p-1.5 shadow-sm" style={{ border: '1px solid #ececec' }}>
                <img
                  src={church.logoUrl}
                  alt={brand}
                  className="w-full h-full object-contain"
                />
              </div>
              <div>
                <h2 className="text-gray-900 mb-0" style={{ fontSize: '18px', fontWeight: 800 }}>
                  {church.welcome || 'Selamat Datang'}
                </h2>
                <p style={{ fontSize: '13px', color: '#64748b' }}>
                  Silakan Login ke Aplikasi <span style={{ color: 'var(--church-color, #144f6b)', fontWeight: 600 }}>{brand}</span>
                </p>
              </div>
            </div>

            {/* Heading with church icon badge */}
            <div className="fade-up mb-8 hidden lg:block">
              <div className="inline-flex items-center justify-center w-12 h-12 rounded-2xl mb-4 shadow-md"
                style={{ background: 'linear-gradient(135deg, var(--church-color, #144f6b), var(--church-color, #144f6b))' }}>
                <Lock className="w-5 h-5 text-white" />
              </div>
              <h2 className="text-gray-900 mb-1" style={{ fontSize: '26px', fontWeight: 800 }}>
                {church.welcome || 'Selamat Datang'}
              </h2>
              <p style={{ fontSize: '14px', color: '#64748b' }}>
                Silakan Login ke Aplikasi <span style={{ color: 'var(--church-color, #144f6b)', fontWeight: 600 }}>{brand}</span>
              </p>
            </div>

            {/* Form */}
            <form onSubmit={handleSubmit} className="space-y-4">
              {/* Username */}
              <div className="fade-up-1">
                <label className="block mb-1.5" style={{ fontSize: '12.5px', fontWeight: 600, color: '#374151', letterSpacing: '0.02em' }}>
                  USERNAME
                </label>
                <div className="relative">
                  <div className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 flex items-center justify-center" style={{ color: '#94a3b8' }}>
                    <User className="w-4 h-4" />
                  </div>
                  <input
                    type="text"
                    readOnly={!!pending} value={username}
                    onChange={e => setUsername(e.target.value)}
                    placeholder="Masukkan username Anda"
                    className="w-full pl-10 pr-4 py-3 rounded-xl outline-none transition-all"
                    style={{ border: '1.5px solid #e2e8f0', fontSize: '14px', color: '#0f172a', background: '#f8fafc' }}
                    onFocus={e => { e.currentTarget.style.border = '1.5px solid var(--church-color, #144f6b)'; e.currentTarget.style.boxShadow = '0 0 0 3px rgba(20,79,107,0.1)'; e.currentTarget.style.background = '#fff'; }}
                    onBlur={e => { e.currentTarget.style.border = '1.5px solid #e2e8f0'; e.currentTarget.style.boxShadow = 'none'; e.currentTarget.style.background = '#f8fafc'; }}
                  />
                </div>
              </div>

              {/* Password */}
              <div className="fade-up-2">
                <label className="block mb-1.5" style={{ fontSize: '12.5px', fontWeight: 600, color: '#374151', letterSpacing: '0.02em' }}>
                  PASSWORD
                </label>
                <div className="relative">
                  <div className="absolute left-3.5 top-1/2 -translate-y-1/2" style={{ color: '#94a3b8' }}>
                    <Lock className="w-4 h-4" />
                  </div>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    readOnly={!!pending} value={password}
                    onChange={e => setPassword(e.target.value)}
                    placeholder="Masukkan password Anda"
                    className="w-full pl-10 pr-12 py-3 rounded-xl outline-none transition-all"
                    style={{ border: '1.5px solid #e2e8f0', fontSize: '14px', color: '#0f172a', background: '#f8fafc' }}
                    onFocus={e => { e.currentTarget.style.border = '1.5px solid var(--church-color, #144f6b)'; e.currentTarget.style.boxShadow = '0 0 0 3px rgba(20,79,107,0.1)'; e.currentTarget.style.background = '#fff'; }}
                    onBlur={e => { e.currentTarget.style.border = '1.5px solid #e2e8f0'; e.currentTarget.style.boxShadow = 'none'; e.currentTarget.style.background = '#f8fafc'; }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 transition-colors"
                    style={{ color: '#94a3b8' }}
                    onMouseOver={e => (e.currentTarget.style.color = 'var(--church-color, #144f6b)')}
                    onMouseOut={e => (e.currentTarget.style.color = '#94a3b8')}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>


              {/* Error */}
              {error && (
                <div className="flex items-center gap-2.5 px-4 py-3 rounded-xl"
                  style={{ background: '#fef2f2', border: '1px solid #fecaca' }}>
                  <div className="w-5 h-5 rounded-full bg-red-500 flex items-center justify-center flex-shrink-0">
                    <span className="text-white text-xs font-bold">!</span>
                  </div>
                  <p style={{ fontSize: '13px', color: '#dc2626' }}>{error}</p>
                </div>
              )}

               {pending && <div className="space-y-2 text-sm">
                {!!pending.wait && <p className="font-semibold">{remaining?'Akses dibatasi · '+clock(remaining):'Masa tunggu selesai.'} {pending.mandatory?'OTP wajib tetap berlaku.':remaining?'Tunggu atau gunakan email terverifikasi.':'Masuk kembali dengan kata sandi.'}</p>}
                {pending.notice&&!expired&&<p role="status">{pending.notice}</p>}
                {pending.challenge&&!expired&&<label>Kode email untuk {pending.masked} · berlaku 5 menit
                  <input autoFocus className="w-full border rounded-lg p-3" value={code} onChange={e=>setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" required maxLength={6}/>
                </label>}
                {!!pending.retry&&!expired&&<button type="button" disabled={loading||retry>0} className="block underline" onClick={()=>void handleSubmit()}>{retry?'Kirim ulang dalam '+retry+' detik':'Kirim ulang kode'}</button>}
                <button type="button" disabled={loading} onClick={()=>{setPending(undefined);setCode('');setError('');}}>Ganti akun</button>
              </div>}
              <div className="fade-up-3 pt-1">
                <button
                  type="submit"
                  disabled={loading}
                  className="login-btn w-full flex items-center justify-center gap-2.5 rounded-xl font-semibold"
                  style={{
                    height: '50px',
                    color: 'white',
                    fontSize: '14px',
                    boxShadow: loading ? 'none' : '0 4px 16px rgba(20,79,107,0.38)',
                    cursor: loading ? 'not-allowed' : 'pointer',
                    opacity: loading ? 0.7 : 1,
                  }}
                >
                  {loading ? (
                    <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  ) : (
                    <>
                      <Lock className="w-4 h-4" />
                      {pending?.challenge&&!expired?'Verifikasi kode':'Masuk ke '+brand}
                    </>
                  )}
                </button>
              </div>
            </form>
            {sso.required&&<p className="mt-3 text-sm">Login lokal hanya untuk Admin. Staf lain wajib menggunakan SSO.</p>}
            {sso.providers.map(provider=><button type="button" key={provider} disabled={loading}
              className="mt-3 w-full border border-slate-300 rounded-xl p-3 font-semibold text-slate-700 bg-white"
              onClick={()=>{
                sessionStorage.setItem(storagePrefix + 'gemas-sso-return',window.location.hash);
                window.location.assign(tenantPath+'/api/auth/sso/start?provider='+encodeURIComponent(provider));
              }}>Masuk dengan {provider==='google'?'Google':'Microsoft'}</button>)}
            </div>

            <div className="fade-up-5 flex items-center justify-center gap-2 mt-6">
              <ShieldCheck className="w-3.5 h-3.5" style={{ color: '#94a3b8' }} />
              <p style={{ fontSize: '11px', color: '#94a3b8' }}>
                Sistem Internal · Hanya untuk Pengurus &amp; Majelis
              </p>
            </div>
            {!church.brandName && (
              <p className="mt-2 text-center text-xs text-slate-600">powered by <span className="font-medium">Pinus Technology</span></p>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
