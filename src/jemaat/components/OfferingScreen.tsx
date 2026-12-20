import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, CheckCircle2, Upload, X, Clock, XCircle } from 'lucide-react';
import { api, ApiError, JemaatOffering, OfferingConfig } from '../api';
import { Card, Spinner } from './ui';

const formatRp = (n: number) =>
  new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', minimumFractionDigits: 0 }).format(n);

type Step = 'form' | 'qris' | 'done';

interface Props {
  onBack: () => void;
  onSessionExpired: () => void;
}

export default function OfferingScreen({ onBack, onSessionExpired }: Props) {
  const [config, setConfig] = useState<OfferingConfig | null>(null);
  const [history, setHistory] = useState<JemaatOffering[]>([]);
  const [step, setStep] = useState<Step>('form');
  const [jenis, setJenis] = useState('Mingguan');
  const [nominal, setNominal] = useState('');
  const [catatan, setCatatan] = useState('');
  const [bukti, setBukti] = useState<string | null>(null);
  const [buktiName, setBuktiName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api.offeringConfig().then(setConfig).catch(e => {
      if (e instanceof ApiError && e.status === 401) onSessionExpired();
    });
    api.offeringHistory().then(setHistory).catch(() => {});
  }, []);

  function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 3 * 1024 * 1024) { setError('Ukuran file maks 3 MB'); return; }
    const reader = new FileReader();
    reader.onload = () => { setBukti(reader.result as string); setBuktiName(file.name); setError(''); };
    reader.readAsDataURL(file);
  }

  async function submit() {
    setError('');
    setSubmitting(true);
    try {
      const row = await api.submitOffering({
        jenis, nominal: Number(nominal.replace(/\D/g, '')),
        catatan: catatan.trim() || undefined,
        bukti: bukti || undefined,
      });
      setHistory(h => [row, ...h]);
      setStep('done');
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) { onSessionExpired(); return; }
      setError((e as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  function resetForm() {
    setStep('form'); setNominal(''); setCatatan(''); setBukti(null); setBuktiName(''); setError('');
  }

  const nomVal = Number(nominal.replace(/\D/g, ''));
  const nomValid = nomVal >= 1000;
  // QRIS per jenis: pakai qrisMap[jenis] kalau ada, fallback ke qrisUrl lama
  const qrisUrl = config?.qrisMap?.[jenis] || config?.qrisUrl || null;

  return (
    <div className="flex flex-1 flex-col bg-slate-50">
      <header className="flex items-center gap-3 bg-navy-600 px-4 py-4 text-white">
        <div className="safe-top" />
        <button onClick={onBack} className="rounded-full p-1 hover:bg-white/10">
          <ChevronLeft size={22} />
        </button>
        <h2 className="text-lg font-semibold">Persembahan Online</h2>
      </header>

      <main className="flex-1 space-y-4 px-4 pb-8 pt-4 overflow-auto">

        {/* ── Step: form ── */}
        {step === 'form' && (
          <Card className="space-y-4 p-5">
            <p className="text-sm text-slate-500">Isi form lalu scan QRIS gereja untuk membayar.</p>

            <div>
              <label className="mb-1 block text-sm font-medium text-slate-700">Jenis Persembahan</label>
              <div className="grid grid-cols-3 gap-2">
                {(config?.jenis ?? ['Mingguan','Syukur','Persepuluhan','Pembangunan','Diakonia','Lainnya']).map(j => (
                  <button key={j} onClick={() => setJenis(j)}
                    className={`rounded-xl border py-2 text-sm font-medium transition-all ${jenis === j ? 'border-navy-600 bg-navy-50 text-navy-700' : 'border-slate-200 bg-white text-slate-600'}`}>
                    {j}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="mb-1 block text-sm font-medium text-slate-700">Nominal (Rp)</label>
              <input
                type="text" inputMode="numeric" placeholder="Contoh: 50000"
                value={nominal}
                onChange={e => setNominal(e.target.value.replace(/\D/g, ''))}
                className="w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-navy-400"
              />
              {nomValid && <p className="mt-1 text-xs text-slate-500">{formatRp(nomVal)}</p>}
            </div>

            <div>
              <label className="mb-1 block text-sm font-medium text-slate-700">Catatan (opsional)</label>
              <textarea rows={2} placeholder="Ucapan syukur, nama, dll."
                value={catatan} onChange={e => setCatatan(e.target.value)}
                className="w-full resize-none rounded-xl border border-slate-200 px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-navy-400" />
            </div>

            {error && <p className="text-sm text-red-600">{error}</p>}

            <button disabled={!nomValid || !config}
              onClick={() => { setError(''); setStep('qris'); }}
              className="w-full rounded-xl bg-navy-600 py-3 font-semibold text-white disabled:opacity-40">
              Lanjut ke Pembayaran
            </button>
          </Card>
        )}

        {/* ── Step: tampil QRIS + upload bukti ── */}
        {step === 'qris' && (
          <Card className="space-y-4 p-5">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-slate-800">Scan & Bayar</h3>
              <button onClick={() => setStep('form')} className="text-slate-400 hover:text-slate-600"><X size={18}/></button>
            </div>

            <div className="rounded-2xl bg-slate-50 p-3 text-sm text-slate-600 space-y-1">
              <div className="flex justify-between"><span>Jenis</span><span className="font-medium">{jenis}</span></div>
              <div className="flex justify-between"><span>Nominal</span><span className="font-semibold text-navy-700">{formatRp(nomVal)}</span></div>
              {catatan && <div className="flex justify-between"><span>Catatan</span><span className="font-medium max-w-[60%] text-right">{catatan}</span></div>}
            </div>

            {qrisUrl ? (
              <div className="flex flex-col items-center gap-3">
                <img src={qrisUrl} alt="QRIS Gereja" className="w-56 h-56 object-contain rounded-2xl border border-slate-200" />
                <p className="text-xs text-center text-slate-500">Scan dengan aplikasi e-wallet atau m-banking Anda</p>
              </div>
            ) : (
              <p className="text-center text-sm text-slate-400 py-4">QRIS belum dikonfigurasi. Hubungi pengurus.</p>
            )}

            <div>
              <label className="mb-1 block text-sm font-medium text-slate-700">Upload Bukti Pembayaran</label>
              <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={handleFile} />
              {bukti ? (
                <div className="relative">
                  <img src={bukti} alt="Bukti" className="w-full max-h-48 object-contain rounded-xl border border-slate-200" />
                  <button onClick={() => { setBukti(null); setBuktiName(''); if (fileRef.current) fileRef.current.value = ''; }}
                    className="absolute top-2 right-2 rounded-full bg-white/90 p-1 shadow">
                    <X size={14} className="text-slate-600" />
                  </button>
                  <p className="mt-1 text-xs text-slate-500 truncate">{buktiName}</p>
                </div>
              ) : (
                <button onClick={() => fileRef.current?.click()}
                  className="flex w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-300 py-4 text-sm text-slate-500 hover:border-navy-400 hover:text-navy-600">
                  <Upload size={16} /> Pilih foto bukti
                </button>
              )}
            </div>

            {error && <p className="text-sm text-red-600">{error}</p>}

            <button onClick={submit} disabled={submitting}
              className="w-full rounded-xl bg-navy-600 py-3 font-semibold text-white disabled:opacity-40 flex items-center justify-center gap-2">
              {submitting ? <Spinner size={16} /> : null}
              {submitting ? 'Mengirim…' : 'Kirim Persembahan'}
            </button>
          </Card>
        )}

        {/* ── Step: sukses ── */}
        {step === 'done' && (
          <Card className="flex flex-col items-center gap-4 p-8 text-center">
            <CheckCircle2 size={56} className="text-green-500" />
            <div>
              <h3 className="text-lg font-semibold text-slate-800">Persembahan Dikirim</h3>
              <p className="mt-1 text-sm text-slate-500">Pengurus akan memverifikasi bukti pembayaran Anda.</p>
            </div>
            <button onClick={resetForm}
              className="rounded-xl border border-navy-600 px-6 py-2.5 text-sm font-semibold text-navy-600">
              Tambah Persembahan Lain
            </button>
          </Card>
        )}

        {/* ── Riwayat ── */}
        {history.length > 0 && step === 'form' && (
          <div className="space-y-2">
            <h3 className="text-sm font-semibold text-slate-600">Riwayat Persembahan</h3>
            {history.map(o => (
              <Card key={o.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-800">{o.jenis} · {formatRp(o.nominal)}</p>
                  <p className="text-xs text-slate-400">{new Date(o.created_at).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })}</p>
                  {o.note_admin && o.status === 'rejected' && <p className="text-xs text-red-500 mt-0.5">{o.note_admin}</p>}
                </div>
                {o.status === 'pending'   && <Clock    size={18} className="shrink-0 text-amber-500" />}
                {o.status === 'verified'  && <CheckCircle2 size={18} className="shrink-0 text-green-500" />}
                {o.status === 'rejected'  && <XCircle  size={18} className="shrink-0 text-red-400" />}
              </Card>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
