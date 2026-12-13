// Kartu aplikasi jemaat: Tautan Penting.
import { useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import meta from './meta';

interface Link { id: string; title: string; url: string; category: string | null; description: string | null }

export default function TautanPentingWidget() {
  const [links, setLinks] = useState<Link[] | null>(null);
  useEffect(() => {
    fetch(`/api/v2/jemaat/m/${meta.id}`, { credentials: 'same-origin' })
      .then(r => (r.ok ? r.json() : { data: [] }))
      .then(b => setLinks(b.data ?? []))
      .catch(() => setLinks([]));
  }, []);
  if (!links || links.length === 0) return null;
  return (
    <section className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-black/5">
      <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-500">{meta.name}</h2>
      <ul className="divide-y divide-slate-100">
        {links.map(l => (
          <li key={l.id}>
            <a href={l.url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-slate-800">{l.title}</p>
                {(l.category || l.description) && <p className="truncate text-xs text-slate-500">{[l.category, l.description].filter(Boolean).join(' · ')}</p>}
              </div>
              <ExternalLink size={16} className="shrink-0 text-navy-500" aria-hidden />
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
