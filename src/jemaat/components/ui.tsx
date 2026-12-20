import { useEffect, useState, type Attributes, ReactNode } from 'react';
import { WifiOff } from 'lucide-react';
import { inisial } from '../lib';

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="flex flex-col items-center gap-3 text-navy-600" role="status">
      <div className="h-8 w-8 animate-spin rounded-full border-[3px] border-navy-200 border-t-navy-600" />
      {label && <span className="text-sm text-slate-500">{label}</span>}
    </div>
  );
}

export function OfflineBanner() {
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);
  if (online) return null;
  return (
    <div className="safe-top flex items-center justify-center gap-2 bg-amber-100 px-4 py-2 text-sm text-amber-900">
      <WifiOff size={16} aria-hidden /> Anda sedang offline
    </div>
  );
}

export function Avatar({ name, size = 48, tone = 'light' }: { name?: string | null; size?: number; tone?: 'light' | 'dark' }) {
  const cls = tone === 'dark' ? 'bg-white/15 text-white' : 'bg-navy-100 text-navy-700';
  return (
    <div
      className={`flex shrink-0 items-center justify-center rounded-full font-semibold ${cls}`}
      style={{ width: size, height: size, fontSize: size * 0.36 }}
      aria-hidden
    >
      {inisial(name)}
    </div>
  );
}

export function Card({ title, children, action, className = '' }: Attributes & { title?: string; children: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <section className={`rounded-2xl bg-white p-4 shadow-sm ring-1 ring-black/5 ${className}`}>
      {(title || action) && (
        <div className="mb-3 flex items-center justify-between">
          {title && <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">{title}</h2>}
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function Row({ label, value }: { label: string; value?: ReactNode }) {
  const empty = value === undefined || value === null || value === '' || value === '-';
  return (
    <div className="flex items-start justify-between gap-4 border-b border-slate-100 py-2.5 last:border-0">
      <span className="text-sm text-slate-500">{label}</span>
      <span className={`text-right text-sm ${empty ? 'text-slate-400' : 'font-medium text-slate-800'}`}>
        {empty ? 'Belum diisi' : value}
      </span>
    </div>
  );
}

export function Badge({ children, tone = 'navy' }: { children: ReactNode; tone?: 'navy' | 'green' | 'slate' | 'amber' }) {
  const tones = {
    navy: 'bg-navy-100 text-navy-700',
    green: 'bg-emerald-100 text-emerald-800',
    slate: 'bg-slate-100 text-slate-600',
    amber: 'bg-amber-100 text-amber-800',
  };
  return <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${tones[tone]}`}>{children}</span>;
}
