// Admin Sistem → Pengaturan Email (SMTP): lihat & uji konfigurasi SMTP saat ini.
// Nilai sensitif (password) tidak pernah dikirim ke klien.
import { useEffect, useState } from 'react';
import { Mail, CheckCircle2, XCircle, Loader2, Send } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../../lib/apiClient';

interface SmtpStatus {
  provider: 'disabled' | 'smtp' | 'console';
  configured: boolean;
  reason: string | null;
  host: string | null;
  port: number | null;
  user: string | null;
  from: string | null;
}

export default function SmtpSettings() {
  const [status, setStatus] = useState<SmtpStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [testEmail, setTestEmail] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    api.get<SmtpStatus>('/api/v2/smtp-status')
      .then(r => setStatus((r as any).data ?? r))
      .catch(() => setStatus(null))
      .finally(() => setLoading(false));
  }, []);

  async function sendTest() {
    if (!testEmail.trim()) { toast.error('Isi alamat email tujuan'); return; }
    setSending(true);
    try {
      const r: any = await api.post('/api/v2/smtp-test', { to: testEmail.trim() });
      if ((r.data ?? r).ok) toast.success('Email tes berhasil dikirim');
      else toast.error((r.data ?? r).error || 'Gagal mengirim');
    } catch (e: any) {
      toast.error(e?.message || 'Gagal mengirim email tes');
    } finally {
      setSending(false);
    }
  }

  const isOk = status?.configured && !status.reason;

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h2 className="text-xl font-bold text-gray-900">Pengaturan Email (SMTP)</h2>
        <p className="mt-1 text-sm text-gray-500">
          SMTP dipakai untuk OTP login jemaat dan undangan konfirmasi jadwal pelayan.
          Konfigurasi diatur lewat environment variable di stack Portainer, bukan dari UI ini.
        </p>
      </div>

      {loading && <div className="flex items-center gap-2 text-sm text-gray-400"><Loader2 className="w-4 h-4 animate-spin" /> Memuat status…</div>}

      {!loading && status && (
        <div className="rounded-2xl border border-gray-200 bg-white overflow-hidden">
          {/* Status bar */}
          <div className={`flex items-center gap-3 px-5 py-4 ${isOk ? 'bg-green-50 border-b border-green-100' : 'bg-amber-50 border-b border-amber-100'}`}>
            {isOk
              ? <CheckCircle2 className="w-5 h-5 text-green-600 shrink-0" />
              : <XCircle className="w-5 h-5 text-amber-600 shrink-0" />}
            <div>
              <p className={`text-sm font-semibold ${isOk ? 'text-green-800' : 'text-amber-800'}`}>
                {isOk ? 'SMTP aktif dan terkonfigurasi' : 'SMTP belum aktif atau belum lengkap'}
              </p>
              {status.reason && <p className="text-xs text-amber-700 mt-0.5">{status.reason}</p>}
            </div>
          </div>

          {/* Detail konfigurasi */}
          <div className="divide-y divide-gray-100">
            <Row label="Provider" value={status.provider} />
            <Row label="SMTP Host" value={status.host ?? '—'} />
            <Row label="SMTP Port" value={status.port ? String(status.port) : '—'} />
            <Row label="SMTP User (pengirim)" value={status.user ?? '—'} />
            <Row label="From (nama & alamat)" value={status.from ?? '(sama dengan SMTP_USER)'} />
            <Row label="Password" value="••••••••••••••• (tidak ditampilkan)" muted />
          </div>
        </div>
      )}

      {!loading && !status && (
        <p className="text-sm text-red-600">Gagal memuat status SMTP. Pastikan server berjalan.</p>
      )}

      {/* Panduan env vars */}
      <div className="rounded-2xl border border-gray-200 bg-gray-50 p-5 space-y-3">
        <h3 className="text-sm font-semibold text-gray-700 flex items-center gap-2">
          <Mail className="w-4 h-4 text-gray-500" /> Cara mengaktifkan SMTP Gmail
        </h3>
        <p className="text-xs text-gray-600">Set variabel berikut di <b>.env</b> stack Portainer lalu restart container:</p>
        <pre className="bg-white rounded-xl border border-gray-200 p-4 text-xs text-gray-800 overflow-x-auto leading-relaxed">{`OTP_PROVIDER=smtp
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=akunanda@gmail.com
SMTP_PASS=xxxx xxxx xxxx xxxx   # App Password Gmail (16 karakter)
OTP_EMAIL_FROM=GEMAS Bahtera Kasih <akunanda@gmail.com>`}</pre>
        <p className="text-xs text-gray-500">
          App Password dibuat di{' '}
          <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noopener noreferrer"
            className="text-blue-600 underline">myaccount.google.com/apppasswords</a>
          {' '}(butuh 2FA aktif di akun Google).
        </p>
      </div>

      {/* Kirim email tes */}
      {isOk && (
        <div className="rounded-2xl border border-gray-200 bg-white p-5 space-y-3">
          <h3 className="text-sm font-semibold text-gray-700">Uji Kirim Email</h3>
          <div className="flex gap-2">
            <input
              type="email"
              value={testEmail}
              onChange={e => setTestEmail(e.target.value)}
              placeholder="email@tujuan.com"
              className="flex-1 rounded-xl border border-gray-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#144f6b]"
            />
            <button
              onClick={sendTest}
              disabled={sending}
              className="flex items-center gap-2 px-4 py-2 rounded-xl bg-[#144f6b] text-white text-sm font-semibold hover:bg-[#0f3a52] disabled:opacity-40 transition-colors"
            >
              {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              Kirim Tes
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function Row({ label, value, muted }: { label: string; value: string; muted?: boolean }) {
  return (
    <div className="flex items-center px-5 py-3 gap-4">
      <span className="w-44 shrink-0 text-xs text-gray-500">{label}</span>
      <span className={`text-sm font-mono ${muted ? 'text-gray-400' : 'text-gray-800'}`}>{value}</span>
    </div>
  );
}
