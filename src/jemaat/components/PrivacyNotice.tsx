// Pemberitahuan privasi aplikasi jemaat.
//
// Isinya menggambarkan apa yang BENAR-BENAR dilakukan sistem -- kalau perilaku
// berubah, ubah juga teks ini:
//   - field yang ditampilkan: PROFILE_FIELDS & FAMILY_MEMBER_FIELDS di
//     server/routes/v2Portal.ts
//   - masa simpan data login: OTP_RETENTION_HOURS & ENDED_SESSION_RETENTION_DAYS
//     di server/lib/jemaatAuth.ts, SESSION_DAYS (lama sesi)
//   - salinan offline di perangkat: src/jemaat/offlineCache.ts
// Teks ini sebaiknya ditinjau majelis/sekretariat gereja sebelum dipakai jemaat.
import { useEffect, type ReactNode } from 'react';
import { ShieldCheck, X } from 'lucide-react';
import { useAppConfig } from '../../lib/appConfig';

const VERSI = 'Desember 2026';

export default function PrivacyNotice({ onClose, forceConsent, onConsent }: {
  onClose: () => void;
  forceConsent?: boolean;
  onConsent?: () => void;
}) {
  const { church } = useAppConfig();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex justify-center bg-black/40" role="dialog" aria-modal="true" aria-labelledby="privasi-judul">
      <div className="safe-top flex h-full w-full max-w-md flex-col bg-cream-50">
        <header className="flex items-center gap-3 border-b border-slate-200 bg-white px-5 py-4">
          <ShieldCheck className="text-navy-600" size={22} aria-hidden />
          <h1 id="privasi-judul" className="flex-1 text-lg font-semibold text-slate-800">Pemberitahuan Privasi</h1>
          {!forceConsent && <button onClick={onClose} aria-label="Tutup" className="rounded-full p-2 text-slate-500 hover:bg-slate-100"><X size={20} /></button>}
        </header>
        <div className="safe-bottom flex-1 space-y-5 overflow-y-auto px-5 py-5 text-sm leading-relaxed text-slate-700">
          <Section title="Siapa yang mengelola data Anda">
            Data keanggotaan Anda dikelola oleh <b>{church.name}</b> melalui sekretariat gereja. Aplikasi ini hanya
            menampilkan data yang sudah tercatat di gereja.
          </Section>

          <Section title="Data yang Anda lihat di aplikasi ini">
            <ul className="list-disc space-y-1 pl-5">
              <li><b>Data Anda:</b> nama, nomor induk, jenis kelamin, hubungan keluarga, tempat & tanggal lahir, baptis,
                sidi, status nikah, alamat, nomor HP, email, pekerjaan, pendidikan, status keanggotaan, sektor, dan Pelkat.</li>
              <li><b>Anggota keluarga Anda:</b> nama, hubungan keluarga, jenis kelamin, tanggal lahir, dan status keanggotaan.</li>
            </ul>
            Aplikasi ini <b>tidak</b> menampilkan daftar jemaat lain maupun catatan internal pengurus.
          </Section>

          <Section title="Data yang dicatat saat Anda masuk">
            <ul className="list-disc space-y-1 pl-5">
              <li><b>Alamat email</b> dipakai untuk mencocokkan Anda dengan data keanggotaan dan mengirim kode masuk ke
                kotak masuk Anda.</li>
              <li><b>Alamat IP dan jenis perangkat</b> dicatat untuk keamanan, misalnya untuk menghentikan percobaan masuk
                yang mencurigakan.</li>
              <li>Catatan permintaan kode <b>dihapus otomatis setelah 24 jam</b>. Sesi masuk berlaku hingga 30 hari; catatan
                sesi yang sudah berakhir <b>dihapus otomatis 30 hari kemudian</b>.</li>
            </ul>
          </Section>

          <Section title="Data yang disimpan di HP ini">
            Supaya tetap bisa dibuka saat sinyal lemah, aplikasi menyimpan salinan data terakhir yang Anda lihat di HP ini.
            Salinan itu <b>dihapus saat Anda menekan Keluar</b>. Jika HP ini dipakai bersama, selalu tekan Keluar setelah selesai.
          </Section>

          <Section title="Untuk apa data dipakai">
            Untuk pelayanan dan administrasi gereja, dan supaya Anda dapat melihat serta memeriksa data Anda sendiri.
          </Section>

          <Section title="Hak Anda">
            Anda dapat meminta untuk melihat, memperbaiki, atau menghapus data Anda, atau menanyakan cara data Anda
            digunakan. Sampaikan ke sekretariat gereja atau ketua sektor Anda. Jika HP Anda hilang, minta sekretariat
            menghentikan semua sesi masuk untuk email Anda.
          </Section>

          <p className="text-xs text-slate-400">Versi {VERSI}</p>

          {forceConsent && (
            <button
              onClick={onConsent}
              className="w-full rounded-xl bg-navy-600 py-3 font-semibold text-white"
            >
              Saya Setuju & Lanjutkan
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-1.5 font-semibold text-slate-800">{title}</h2>
      <div className="space-y-2">{children}</div>
    </section>
  );
}
