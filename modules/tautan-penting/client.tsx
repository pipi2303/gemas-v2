// Halaman pengurus: Tautan Penting.
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { ExternalLink, Link2, Pencil, Plus, Trash2, Users } from 'lucide-react';
import { api } from '../../src/lib/apiClient';
import { useApp } from '../../src/app/context/AppContext';
import meta from './meta';

interface Link { id: string; title: string; url: string; category: string | null; description: string | null; sortOrder: number; forJemaat: boolean }
type Draft = Omit<Link, 'id'> & { id?: string };

const BASE = `/api/m/${meta.id}`;
const EMPTY: Draft = { title: '', url: 'https://', category: '', description: '', sortOrder: 0, forJemaat: true };

export default function TautanPentingPage() {
  const { can } = useApp();
  const canEdit = can(meta.page, 'create');
  const [links, setLinks] = useState<Link[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);

  const load = () => api.get<{ data: Link[] }>(BASE).then(r => setLinks(r.data)).catch(e => toast.error(e.message));
  useEffect(() => { void load(); }, []);

  async function save() {
    if (!draft) return;
    setSaving(true);
    try {
      const body = { ...draft, category: draft.category || null, description: draft.description || null };
      if (draft.id) await api.put(`${BASE}/${draft.id}`, body);
      else await api.post(BASE, body);
      toast.success('Tautan disimpan');
      setDraft(null);
      await load();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setSaving(false);
    }
  }

  async function remove(l: Link) {
    if (!window.confirm(`Hapus tautan "${l.title}"?`)) return;
    try { await api.delete(`${BASE}/${l.id}`); toast.success('Tautan dihapus'); await load(); }
    catch (e: any) { toast.error(e.message); }
  }

  const groups = new Map<string, Link[]>();
  for (const l of links ?? []) {
    const k = l.category || 'Lainnya';
    groups.set(k, [...(groups.get(k) ?? []), l]);
  }

  return (
    <div className="space-y-6 p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-[#144f6b]"><Link2 size={24} /> Tautan Penting</h1>
          <p className="mt-1 text-sm text-gray-500">Tautan livestream, formulir, dan dokumen. Yang ditandai <b>Untuk jemaat</b> tampil di aplikasi jemaat.</p>
        </div>
        {canEdit && (
          <button onClick={() => setDraft({ ...EMPTY })} className="flex items-center gap-2 rounded-lg bg-[#144f6b] px-4 py-2 text-sm font-medium text-white hover:bg-[#0f2d41]">
            <Plus size={16} /> Tambah Tautan
          </button>
        )}
      </div>

      {draft && (
        <div className="space-y-3 rounded-xl border border-[#b8d5e8] bg-white p-5 shadow-sm">
          <h2 className="font-semibold text-[#144f6b]">{draft.id ? 'Ubah tautan' : 'Tautan baru'}</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm">Judul<input className="mt-1 w-full rounded-lg border px-3 py-2" value={draft.title} onChange={e => setDraft({ ...draft, title: e.target.value })} placeholder="mis. Livestream Ibadah Minggu" /></label>
            <label className="text-sm">Alamat (URL)<input className="mt-1 w-full rounded-lg border px-3 py-2" value={draft.url} onChange={e => setDraft({ ...draft, url: e.target.value })} /></label>
            <label className="text-sm">Kategori<input className="mt-1 w-full rounded-lg border px-3 py-2" value={draft.category ?? ''} onChange={e => setDraft({ ...draft, category: e.target.value })} placeholder="mis. Livestream, Formulir" /></label>
            <label className="text-sm">Urutan<input type="number" className="mt-1 w-full rounded-lg border px-3 py-2" value={draft.sortOrder} onChange={e => setDraft({ ...draft, sortOrder: parseInt(e.target.value, 10) || 0 })} /></label>
            <label className="text-sm sm:col-span-2">Keterangan<input className="mt-1 w-full rounded-lg border px-3 py-2" value={draft.description ?? ''} onChange={e => setDraft({ ...draft, description: e.target.value })} /></label>
          </div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.forJemaat} onChange={e => setDraft({ ...draft, forJemaat: e.target.checked })} /> Untuk jemaat (tampil di aplikasi jemaat)</label>
          <div className="flex gap-2">
            <button onClick={save} disabled={saving} className="rounded-lg bg-[#144f6b] px-4 py-2 text-sm font-medium text-white disabled:opacity-50">{saving ? 'Menyimpan…' : 'Simpan'}</button>
            <button onClick={() => setDraft(null)} className="rounded-lg border px-4 py-2 text-sm">Batal</button>
          </div>
        </div>
      )}

      {links === null ? (
        <p className="text-sm text-gray-500">Memuat…</p>
      ) : links.length === 0 ? (
        <div className="rounded-xl border border-dashed p-10 text-center text-sm text-gray-500">Belum ada tautan.</div>
      ) : (
        [...groups.entries()].map(([cat, items]) => (
          <section key={cat}>
            <h2 className="mb-2 text-xs font-bold uppercase tracking-wider text-gray-500">{cat}</h2>
            <ul className="divide-y rounded-xl border bg-white">
              {items.map(l => (
                <li key={l.id} className="flex items-center gap-4 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 font-medium text-gray-800">
                      {l.title}
                      {l.forJemaat && <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs text-emerald-700"><Users size={12} /> Untuk jemaat</span>}
                    </div>
                    <a href={l.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 truncate text-sm text-[#3a7fa0] hover:underline">{l.url} <ExternalLink size={12} /></a>
                    {l.description && <p className="text-xs text-gray-500">{l.description}</p>}
                  </div>
                  {canEdit && (
                    <div className="flex gap-1">
                      <button title="Ubah" onClick={() => setDraft({ ...l })} className="rounded p-2 text-gray-500 hover:bg-gray-100"><Pencil size={16} /></button>
                      {can(meta.page, 'delete') && <button title="Hapus" onClick={() => remove(l)} className="rounded p-2 text-red-500 hover:bg-red-50"><Trash2 size={16} /></button>}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}
