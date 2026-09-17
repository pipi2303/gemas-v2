import React, { useState, useMemo, useEffect } from 'react';
import { useApp } from '../context/AppContext';
import { api } from '../../lib/apiClient';
import { toast } from 'sonner';
import { useDraggable } from '../../lib/useDraggable';
import { MasterDataCategory, MasterDataItem, MemberNumberingSettings, Member } from '../types';
import {
  Layers, Plus, Pencil, Trash2, Check, X, ToggleLeft, ToggleRight,
  Users, Church, Package, Calendar, BookOpen, Search, Mail, AlertTriangle,
  Hash, Save, Loader2,
} from 'lucide-react';

// ── Grup kategori per modul ───────────────────────────────────────────────────
const GROUPS = [
  {
    id: 'jemaat', label: 'Data Jemaat', icon: Users, color: '#144f6b',
    categories: ['jabatan_pelayanan','pelkat','pendidikan','golongan_darah','status_pernikahan','tipe_keanggotaan'],
  },
  {
    id: 'ibadah', label: 'Ibadah & Liturgi', icon: Church, color: '#7c3aed',
    categories: ['jenis_ibadah','kategori_ibadah','jenis_jadwal_ibadah','daftar_pelayan','kategori_petugas_ibadah','buku_nyanyian','tipe_nyanyian_ibadah'],
  },
  {
    id: 'sakramen', label: 'Sakramen & Mutasi', icon: BookOpen, color: '#0f766e',
    categories: ['status_sakramen','tempat_sakramen','tipe_atestasi','status_permohonan_surat'],
  },
  {
    id: 'fasilitas', label: 'Fasilitas & Layanan', icon: Package, color: '#b45309',
    categories: ['status_peminjaman_ruangan','kategori_aset','jenis_pelayanan','kategori_bantuan','status_distribusi_bantuan'],
  },
  {
    id: 'kegiatan', label: 'Kegiatan & Komunikasi', icon: Calendar, color: '#d97706',
    categories: ['jenis_kegiatan','status_event','prioritas_pengumuman'],
  },
  {
    id: 'persuratan', label: 'Surat Menyurat', icon: Mail, color: '#0369a1',
    categories: ['jenis_surat_keluar','jenis_surat_masuk'],
  },
];

// Flat map category id → group color
const CAT_META: Record<string, { label: string; description: string; color: string }> = {
  jabatan_pelayanan:         { label: 'Jabatan Pelayanan',          description: 'Posisi pelayanan jemaat (Penatua, Diaken, dst)',             color: '#144f6b' },
  pelkat:                    { label: 'Unit Kategorial (Pelkat)',   description: 'PA, PT, GP, PKB, dll',                                       color: '#7c3aed' },
  pendidikan:                { label: 'Pendidikan Terakhir',        description: 'Jenjang pendidikan anggota',                                 color: '#0f766e' },
  golongan_darah:            { label: 'Golongan Darah',             description: 'A, B, AB, O, dll',                                           color: '#dc2626' },
  status_pernikahan:         { label: 'Status Pernikahan',          description: 'Belum menikah, menikah, dll',                                color: '#be185d' },
  tipe_keanggotaan:          { label: 'Tipe Keanggotaan',           description: 'Warga Jemaat, Tamu, Simpatisan',                             color: '#6366f1' },
  jenis_ibadah:              { label: 'Jenis Ibadah',               description: 'Tipe jadwal ibadah yang diselenggarakan',                    color: '#7c3aed' },
  kategori_ibadah:           { label: 'Kategori Ibadah',            description: 'GP, PA, PKB, dll',                                           color: '#7c3aed' },
  jenis_jadwal_ibadah:       { label: 'Jenis Jadwal Pelayanan',     description: 'Tipe kegiatan jadwal unit kategorial',                       color: '#dc2626' },
  daftar_pelayan:            { label: 'Daftar Pelayan Ibadah',      description: 'Nama pastor, pendeta, liturgis, dll',                        color: '#0f766e' },
  kategori_petugas_ibadah:   { label: 'Kategori Petugas Ibadah',     description: 'Peran petugas di jadwal ibadah: Pengkhotbah, Liturgis, Multimedia, dll',   color: '#0f766e' },
  buku_nyanyian:             { label: 'Buku Nyanyian',              description: 'Kidung Jemaat, Gita Bakti, dll',                             color: '#7c3aed' },
  tipe_nyanyian_ibadah:      { label: 'Tipe Nyanyian Ibadah',       description: 'Pembukaan, persembahan, komuni, penutup',                    color: '#0891b2' },
  status_sakramen:           { label: 'Status Sakramen',            description: 'Terjadwal, selesai, ditunda, dll',                           color: '#7c3aed' },
  tempat_sakramen:           { label: 'Tempat Sakramen',            description: 'Lokasi baptis, sidi, pemberkatan',                           color: '#059669' },
  tipe_atestasi:             { label: 'Tipe Atestasi',              description: 'Pindah masuk / pindah keluar',                               color: '#0f766e' },
  status_permohonan_surat:   { label: 'Status Permohonan Surat',    description: 'Diajukan, diproses, selesai, ditolak',                       color: '#64748b' },
  status_peminjaman_ruangan: { label: 'Status Peminjaman Ruangan',  description: 'Pending, disetujui, ditolak, dll',                           color: '#6366f1' },
  kategori_aset:             { label: 'Kategori Aset',              description: 'Tanah, bangunan, kendaraan, dll',                            color: '#059669' },
  jenis_pelayanan:           { label: 'Jenis Permohonan Layanan',   description: 'Kunjungan, doa, konseling, dll',                             color: '#be185d' },
  kategori_bantuan:          { label: 'Kategori Bantuan Sosial',    description: 'Tipe bantuan diakonia',                                      color: '#b45309' },
  status_distribusi_bantuan: { label: 'Status Distribusi Bantuan',  description: 'Pengajuan, verifikasi, disalurkan, dll',                     color: '#be185d' },
  jenis_kegiatan:            { label: 'Jenis Kegiatan',             description: 'Ibadah, retreat, seminar, dll',                              color: '#0891b2' },
  status_event:              { label: 'Status Kegiatan',            description: 'Akan datang, berlangsung, selesai, dll',                     color: '#d97706' },
  prioritas_pengumuman:      { label: 'Prioritas Pengumuman',       description: 'Normal, penting, mendesak',                                  color: '#d97706' },
  jenis_surat_keluar:        { label: 'Jenis Surat Keluar',        description: 'Surat Keterangan, Pengantar, Undangan, SK, dll — admin isi sendiri', color: '#0369a1' },
  jenis_surat_masuk:         { label: 'Jenis Surat Masuk',         description: 'Kategori surat masuk (opsional, untuk pengelompokan)',      color: '#0369a1' },
};

// ── Chip komponen (satu item) ─────────────────────────────────────────────────
function ItemChip({
  item, color, onSave, onDelete, onToggle,
}: {
  item: MasterDataItem; color: string;
  onSave: (id: string, label: string) => void;
  onDelete: (id: string) => void;
  onToggle: (id: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [label, setLabel] = useState(item.label);

  const save = () => {
    if (!label.trim()) return;
    onSave(item.id, label.trim());
    setEditing(false);
  };

  if (editing) {
    return (
      <div className="flex items-center gap-1 px-2 py-1 rounded-xl border-2" style={{ borderColor: color }}>
        <input
          value={label} onChange={e => setLabel(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') save(); if (e.key === 'Escape') { setLabel(item.label); setEditing(false); } }}
          className="text-sm focus:outline-none bg-transparent w-32"
          autoFocus
        />
        <button onClick={save} className="p-0.5 rounded hover:opacity-70"><Check className="w-3.5 h-3.5" style={{ color }} /></button>
        <button onClick={() => { setLabel(item.label); setEditing(false); }} className="p-0.5 rounded hover:opacity-70"><X className="w-3.5 h-3.5 text-gray-400" /></button>
      </div>
    );
  }

  return (
    <div
      className="group flex items-center gap-1.5 px-3 py-1.5 rounded-full border transition-all"
      style={{
        background: item.isActive ? `${color}12` : '#f8fafc',
        borderColor: item.isActive ? `${color}40` : '#e2e8f0',
        opacity: item.isActive ? 1 : 0.5,
      }}
    >
      <span style={{ fontSize: '13px', fontWeight: 500, color: item.isActive ? '#1e293b' : '#94a3b8' }}>
        {item.label}
      </span>
      <div className="hidden group-hover:flex items-center gap-0.5 ml-1">
        <button onClick={() => setEditing(true)} className="p-0.5 rounded hover:bg-white/80 transition-colors" title="Edit">
          <Pencil className="w-3 h-3" style={{ color }} />
        </button>
        <button onClick={() => onToggle(item.id)} className="p-0.5 rounded hover:bg-white/80 transition-colors" title={item.isActive ? 'Nonaktifkan' : 'Aktifkan'}>
          {item.isActive
            ? <ToggleRight className="w-3.5 h-3.5" style={{ color }} />
            : <ToggleLeft className="w-3.5 h-3.5 text-gray-400" />}
        </button>
        <button onClick={() => onDelete(item.id)} className="p-0.5 rounded hover:bg-red-50 transition-colors" title="Hapus">
          <Trash2 className="w-3 h-3 text-red-400" />
        </button>
      </div>
    </div>
  );
}

// ── Kartu pengaturan: Kode Gereja untuk No. Induk Anggota & No. KK ───────────
// Record singleton terpisah dari kategori chip di atas (bentuk datanya beda:
// satu nilai teks, bukan daftar item) dan SENGAJA terpisah dari
// OrgLetterhead.churchCode yang dipakai untuk format nomor Surat Keluar/Masuk
// (lihat src/app/components/LetterSettings.tsx) -- atas keputusan eksplisit
// supaya dua penomoran ini boleh punya kode berbeda. Dipakai oleh
// src/app/lib/attestationNumbering.ts lewat AttestationDatabase.tsx.
const CHURCH_CODE_PATTERN = /^[A-Z]{2,6}$/;

function MemberNumberingSettingsCard({ canEdit }: { canEdit: boolean }) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<MemberNumberingSettings | null>(null);
  const [churchCode, setChurchCode] = useState('');
  const [editing, setEditing] = useState(false);
  // Bug fix (QA pass 2026-09-15, finding F-4): dua setting "kode gereja"
  // (ini vs OrgLetterhead.churchCode di Pengaturan Surat Menyurat) SENGAJA
  // dibuat sebagai record terpisah (lihat komentar di atas), jadi TIDAK
  // disatukan di sini. Yang ditambahkan cuma peringatan lunak kalau
  // keduanya terisi tapi nilainya beda -- supaya tidak diam-diam berbeda
  // tanpa disadari, tapi tetap boleh berbeda kalau memang disengaja.
  const [letterheadCode, setLetterheadCode] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api.get<MemberNumberingSettings[]>('/api/data/memberNumberingSettings')
      .then(rows => {
        if (cancelled) return;
        const row = rows.find(r => r.id === 'default') || null;
        setSaved(row);
        setChurchCode(row?.churchCode || '');
      })
      .catch(() => { if (!cancelled) { setSaved(null); setChurchCode(''); } })
      .finally(() => { if (!cancelled) setLoading(false); });
    api.get<{ id: string; churchCode?: string }[]>('/api/data/orgLetterhead')
      .then(rows => {
        if (cancelled) return;
        const row = rows.find(r => r.id === 'default');
        setLetterheadCode(row?.churchCode || null);
      })
      .catch(() => { if (!cancelled) setLetterheadCode(null); });
    return () => { cancelled = true; };
  }, []);

  const codesDiverge = !!(saved?.churchCode && letterheadCode && saved.churchCode !== letterheadCode);

  const handleSave = async () => {
    const code = churchCode.trim().toUpperCase();
    if (code && !CHURCH_CODE_PATTERN.test(code)) {
      toast.error('Kode gereja harus 2-6 huruf besar (A-Z), tanpa spasi/angka/simbol, mis. "BK"');
      return;
    }
    setSaving(true);
    try {
      const data: MemberNumberingSettings = { id: 'default', churchCode: code };
      await api.put('/api/data/memberNumberingSettings/default', data);
      setSaved(data);
      setChurchCode(code);
      setEditing(false);
      toast.success('Kode gereja untuk No. Induk & No. KK disimpan');
    } catch (err: any) {
      toast.error(err?.message || 'Gagal menyimpan kode gereja');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-2xl border bg-white p-5" style={{ borderColor: '#e2e8f0' }}>
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0" style={{ background: '#144f6b15' }}>
            <Hash className="w-4.5 h-4.5" style={{ color: '#144f6b' }} />
          </div>
          <div>
            <p style={{ fontSize: '15px', fontWeight: 700, color: '#0f172a' }}>Kode Gereja — No. Induk Anggota & No. KK</p>
            <p style={{ fontSize: '12px', color: '#64748b', marginTop: 2, maxWidth: 520 }}>
              Dipakai sebagai prefix format nomor, mis. kode "BK" → No. Induk <code>BK-S4-00740</code>, No. KK <code>FAM_KK_BK_S4_227</code>.
              Terpisah dari Kode Gereja di Pengaturan Surat Menyurat (itu untuk nomor Surat Keluar/Masuk).
              Ganti kode ini <strong>sebelum</strong> ada anggota yang di-input — nomor yang sudah terpakai tidak otomatis menyesuaikan kalau kode diubah belakangan.
            </p>
          </div>
        </div>

        {loading ? (
          <Loader2 className="w-4 h-4 animate-spin text-gray-400 flex-shrink-0" />
        ) : !editing ? (
          <div className="flex items-center gap-2 flex-shrink-0">
            <span
              className="px-3 py-1.5 rounded-xl text-sm font-mono font-semibold"
              style={{ background: saved?.churchCode ? '#144f6b12' : '#fffbeb', color: saved?.churchCode ? '#144f6b' : '#b45309' }}
            >
              {saved?.churchCode || 'Belum diisi (pakai fallback "TRIN")'}
            </span>
            {canEdit && (
              <button onClick={() => setEditing(true)} className="p-1.5 rounded-lg hover:bg-gray-50" title="Ubah">
                <Pencil className="w-3.5 h-3.5" style={{ color: '#144f6b' }} />
              </button>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-2 flex-shrink-0">
            <input
              value={churchCode}
              onChange={e => setChurchCode(e.target.value.toUpperCase())}
              onKeyDown={e => { if (e.key === 'Enter') handleSave(); if (e.key === 'Escape') { setChurchCode(saved?.churchCode || ''); setEditing(false); } }}
              placeholder="mis. BK"
              maxLength={6}
              autoFocus
              className="px-3 py-1.5 rounded-xl border text-sm font-mono font-semibold w-28 focus:outline-none focus:ring-2 focus:ring-[#144f6b]"
              style={{ borderColor: '#e2e8f0' }}
            />
            <button onClick={handleSave} disabled={saving} className="p-1.5 rounded-lg hover:opacity-90 disabled:opacity-50" style={{ background: '#144f6b' }} title="Simpan">
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin text-white" /> : <Save className="w-3.5 h-3.5 text-white" />}
            </button>
            <button onClick={() => { setChurchCode(saved?.churchCode || ''); setEditing(false); }} className="p-1.5 rounded-lg hover:bg-gray-50" title="Batal">
              <X className="w-3.5 h-3.5 text-gray-400" />
            </button>
          </div>
        )}
      </div>
      {codesDiverge && (
        <div
          className="mt-3 px-3 py-2 rounded-lg text-[11px] font-medium"
          style={{ background: '#fffbeb', color: '#92400e', border: '1px solid #fde68a' }}
        >
          Kode gereja untuk No. Induk/No. KK ("{saved?.churchCode}") berbeda dari kode gereja di Pengaturan Surat Menyurat ("{letterheadCode}").
          Ini memang boleh berbeda kalau disengaja — kalau tidak, samakan salah satunya.
        </div>
      )}
    </div>
  );
}

// ── Tabel Jabatan Pelayanan (poin: redesign list Jabatan Pelayanan dari chip
// ke tabel, sementara kategori Master Data lain tetap pakai ItemChip di atas
// -- lihat percabangan activeCategory === 'jabatan_pelayanan' di bawah) ──────
function JabatanPelayananRow({
  index, item, color, count, onSave, onDelete, onToggle,
}: {
  index: number; item: MasterDataItem; color: string; count: number;
  onSave: (id: string, label: string) => void;
  onDelete: () => void;
  onToggle: (id: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [label, setLabel] = useState(item.label);

  const save = () => {
    if (!label.trim()) return;
    onSave(item.id, label.trim());
    setEditing(false);
  };

  return (
    <tr style={{ borderBottom: '1px solid #f1f5f9', opacity: item.isActive ? 1 : 0.55 }}>
      <td className="py-2.5 px-3" style={{ fontSize: '12.5px', color: '#94a3b8' }}>{index}</td>
      <td className="py-2.5 px-3">
        {editing ? (
          <input
            value={label} onChange={e => setLabel(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') save(); if (e.key === 'Escape') { setLabel(item.label); setEditing(false); } }}
            className="text-sm focus:outline-none border rounded-lg px-2 py-1 w-full"
            style={{ borderColor: color }}
            autoFocus
          />
        ) : (
          <span style={{ fontSize: '13px', fontWeight: 500, color: item.isActive ? '#1e293b' : '#94a3b8' }}>{item.label}</span>
        )}
      </td>
      <td className="py-2.5 px-3" style={{ fontSize: '12.5px', color: '#475569' }}>{count}</td>
      <td className="py-2.5 px-3">
        <span className="px-2 py-0.5 rounded-full text-xs font-semibold" style={{
          background: item.isActive ? `${color}18` : '#f1f5f9',
          color: item.isActive ? color : '#94a3b8',
        }}>
          {item.isActive ? 'Aktif' : 'Nonaktif'}
        </span>
      </td>
      <td className="py-2.5 px-3">
        <div className="flex items-center gap-1">
          {editing ? (
            <>
              <button onClick={save} className="p-1 rounded hover:bg-gray-100" title="Simpan"><Check className="w-3.5 h-3.5" style={{ color }} /></button>
              <button onClick={() => { setLabel(item.label); setEditing(false); }} className="p-1 rounded hover:bg-gray-100" title="Batal"><X className="w-3.5 h-3.5 text-gray-400" /></button>
            </>
          ) : (
            <>
              <button onClick={() => setEditing(true)} className="p-1 rounded hover:bg-gray-100" title="Edit"><Pencil className="w-3.5 h-3.5" style={{ color }} /></button>
              <button onClick={() => onToggle(item.id)} className="p-1 rounded hover:bg-gray-100" title={item.isActive ? 'Nonaktifkan' : 'Aktifkan'}>
                {item.isActive ? <ToggleRight className="w-3.5 h-3.5" style={{ color }} /> : <ToggleLeft className="w-3.5 h-3.5 text-gray-400" />}
              </button>
              <button onClick={onDelete} className="p-1 rounded hover:bg-red-50" title="Hapus"><Trash2 className="w-3.5 h-3.5 text-red-400" /></button>
            </>
          )}
        </div>
      </td>
    </tr>
  );
}

function JabatanPelayananAddRow({ color, value, onChange, onSave, onCancel }: {
  color: string; value: string; onChange: (v: string) => void; onSave: () => void; onCancel: () => void;
}) {
  return (
    <tr style={{ borderBottom: '1px solid #f1f5f9', background: `${color}08` }}>
      <td className="py-2.5 px-3"></td>
      <td className="py-2.5 px-3" colSpan={2}>
        <input
          value={value} onChange={e => onChange(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') onSave(); if (e.key === 'Escape') onCancel(); }}
          placeholder="Nama jabatan baru..."
          className="text-sm focus:outline-none border-2 border-dashed rounded-lg px-2 py-1 w-full bg-transparent"
          style={{ borderColor: color, color: '#334155' }}
          autoFocus
        />
      </td>
      <td className="py-2.5 px-3"></td>
      <td className="py-2.5 px-3">
        <div className="flex items-center gap-1">
          <button onClick={onSave} className="p-1 rounded hover:bg-gray-100" title="Simpan"><Check className="w-3.5 h-3.5" style={{ color }} /></button>
          <button onClick={onCancel} className="p-1 rounded hover:bg-gray-100" title="Batal"><X className="w-3.5 h-3.5 text-gray-400" /></button>
        </div>
      </td>
    </tr>
  );
}

function JabatanPelayananTable({
  items, color, members, onSave, onDeleteRequest, onToggle,
  adding, newLabel, setNewLabel, onAdd, onCancelAdd,
}: {
  items: MasterDataItem[]; color: string; members: Member[];
  onSave: (id: string, label: string) => void;
  onDeleteRequest: (item: MasterDataItem) => void;
  onToggle: (id: string) => void;
  adding: boolean; newLabel: string; setNewLabel: (v: string) => void; onAdd: () => void; onCancelAdd: () => void;
}) {
  return (
    <div>
      <div className="overflow-x-auto rounded-xl border" style={{ borderColor: '#e2e8f0' }}>
        <table className="w-full" style={{ borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
              <th className="text-left py-2.5 px-3" style={{ fontSize: '11px', color: '#64748b', fontWeight: 700, width: 44 }}>No</th>
              <th className="text-left py-2.5 px-3" style={{ fontSize: '11px', color: '#64748b', fontWeight: 700 }}>Nama Jabatan</th>
              <th className="text-left py-2.5 px-3" style={{ fontSize: '11px', color: '#64748b', fontWeight: 700, width: 130 }}>Jumlah Jemaat</th>
              <th className="text-left py-2.5 px-3" style={{ fontSize: '11px', color: '#64748b', fontWeight: 700, width: 100 }}>Status</th>
              <th className="text-left py-2.5 px-3" style={{ fontSize: '11px', color: '#64748b', fontWeight: 700, width: 110 }}>Aksi</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item, idx) => (
              <JabatanPelayananRow
                key={item.id}
                index={idx + 1}
                item={item}
                color={color}
                count={members.filter(m => m.position === item.value).length}
                onSave={onSave}
                onDelete={() => onDeleteRequest(item)}
                onToggle={onToggle}
              />
            ))}
            {adding && (
              <JabatanPelayananAddRow color={color} value={newLabel} onChange={setNewLabel} onSave={onAdd} onCancel={onCancelAdd} />
            )}
          </tbody>
        </table>
      </div>
      {items.length === 0 && !adding && (
        <div className="w-full py-12 text-center" style={{ color: '#94a3b8', fontSize: '13px' }}>
          Belum ada data. Klik <strong>Tambah</strong> untuk memulai.
        </div>
      )}
    </div>
  );
}

// ── Komponen Utama ────────────────────────────────────────────────────────────
export function MasterData() {
  const appCtx = useApp();
  const { masterDataItems, members, addMasterDataItem, updateMasterDataItem, deleteMasterDataItem, can } = appCtx;
  const canEditNumbering = can ? can('master-data', 'edit') : true;
  const { offset, onMouseDown } = useDraggable();

  const [activeCategory, setActiveCategory] = useState<MasterDataCategory>('jabatan_pelayanan');
  const [globalSearch, setGlobalSearch] = useState('');
  const [adding, setAdding] = useState(false);
  const [newLabel, setNewLabel] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; value: string; label: string; category: string } | null>(null);

  // Audit gap fix: sebelumnya hapus item Master Data TIDAK ADA pengecekan
  // pemakaian sama sekali -- padahal item ini dirujuk dari banyak modul lain
  // (kadang lewat MasterDataItem.id, mis. OutgoingLetter.jenisSuratId; kadang
  // lewat MasterDataItem.value, mis. ChurchAsset.category -- polanya TIDAK
  // konsisten di seluruh aplikasi). Karena tidak praktis memetakan satu per
  // satu field mana yang mereferensikan kategori mana, dipakai deteksi
  // heuristik: scan semua koleksi yang sudah dimuat di AppContext untuk nilai
  // yang persis sama dengan id ATAU value item ini. Ini BUKAN pemeriksaan
  // pasti (bisa ada false-positive kalau kebetulan ada nilai lain yang sama
  // persis, terutama untuk value generik seperti "Lainnya") -- makanya hasilnya
  // ditampilkan sebagai peringatan, bukan blokir keras.
  const usageCount = useMemo(() => {
    if (!deleteTarget) return 0;
    let count = 0;
    for (const [key, val] of Object.entries(appCtx as Record<string, any>)) {
      if (key === 'masterDataItems' || !Array.isArray(val)) continue;
      for (const record of val) {
        if (!record || typeof record !== 'object') continue;
        const matched = Object.values(record).some((v: any) => {
          if (v === deleteTarget.id || (deleteTarget.value && v === deleteTarget.value)) return true;
          if (Array.isArray(v)) return v.some((x: any) => x === deleteTarget.id || (deleteTarget.value && x === deleteTarget.value));
          return false;
        });
        if (matched) count++;
      }
    }
    return count;
  }, [deleteTarget, appCtx]);

  // Audit gap fix: outgoingLetters & incomingLetters TIDAK PERNAH dimuat ke
  // AppContext (masing-masing dikelola lewat useState lokal di
  // OutgoingLetters.tsx/IncomingLetters.tsx, bukan lewat useApp()) --
  // heuristik usageCount di atas otomatis buta terhadap field
  // jenisSuratId/category yang merujuk item master data kategori
  // 'jenis_surat_keluar'/'jenis_surat_masuk', sehingga staf melihat "tidak
  // ada pemakaian" padahal ratusan surat memakainya. Ditutup dengan fetch
  // langsung kedua collection ini via API (bukan lewat AppContext), khusus
  // untuk dua kategori itu -- server juga sudah menegakkan guard yang sama
  // (blockMasterDataDeletionInUse di server/routes/data.ts) sebagai lapis
  // terakhir kalau peringatan ini diabaikan.
  const [extraUsageCount, setExtraUsageCount] = useState(0);
  useEffect(() => {
    if (!deleteTarget || (deleteTarget.category !== 'jenis_surat_keluar' && deleteTarget.category !== 'jenis_surat_masuk')) {
      setExtraUsageCount(0);
      return;
    }
    let cancelled = false;
    Promise.all([
      api.get<any[]>('/api/data/outgoingLetters').catch(() => []),
      api.get<any[]>('/api/data/incomingLetters').catch(() => []),
    ]).then(([outLetters, inLetters]) => {
      if (cancelled) return;
      const count =
        (outLetters || []).filter(l => l.jenisSuratId === deleteTarget.id).length +
        (inLetters || []).filter(l => l.category === deleteTarget.id).length;
      setExtraUsageCount(count);
    }).catch(() => { if (!cancelled) setExtraUsageCount(0); });
    return () => { cancelled = true; };
  }, [deleteTarget]);

  const totalUsageCount = usageCount + extraUsageCount;

  const activeMeta = CAT_META[activeCategory] ?? { label: activeCategory, description: '', color: '#144f6b' };

  const items = useMemo(() => {
    if (globalSearch) {
      const q = globalSearch.toLowerCase();
      return masterDataItems.filter(m => m.label.toLowerCase().includes(q) || m.value.toLowerCase().includes(q));
    }
    return masterDataItems.filter(m => m.category === activeCategory);
  }, [masterDataItems, activeCategory, globalSearch]);

  const handleAdd = () => {
    if (!newLabel.trim()) return;
    const maxOrder = masterDataItems.filter(m => m.category === activeCategory).reduce((max, m) => Math.max(max, m.order), 0);
    addMasterDataItem({ category: activeCategory, value: newLabel.trim(), label: newLabel.trim(), isActive: true, order: maxOrder + 1 });
    setNewLabel(''); setAdding(false);
  };

  const handleSave = (id: string, label: string) => {
    updateMasterDataItem(id, { label, value: label });
  };

  const handleToggle = (id: string) => {
    const item = masterDataItems.find(m => m.id === id);
    if (item) updateMasterDataItem(id, { isActive: !item.isActive });
  };

  const totalActive = masterDataItems.filter(m => m.isActive).length;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2.5" style={{ fontSize: '22px', fontWeight: 700, color: '#0f172a', fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
            <div className="w-9 h-9 rounded-xl flex items-center justify-center" style={{ background: 'linear-gradient(135deg, #384959, #144f6b)' }}>
              <Layers className="w-5 h-5 text-white" />
            </div>
            Master Data
          </h1>
          <p style={{ fontSize: '13px', color: '#64748b', marginTop: 4 }}>
            Data referensi yang dipakai di seluruh sistem — {totalActive} item aktif
          </p>
        </div>
        {/* Global search */}
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
          <input
            value={globalSearch} onChange={e => setGlobalSearch(e.target.value)}
            placeholder="Cari di semua kategori..."
            className="pl-9 pr-4 py-2 rounded-xl border text-sm focus:outline-none focus:ring-2 focus:ring-[#144f6b]"
            style={{ borderColor: '#e2e8f0', width: 220 }}
          />
          {globalSearch && (
            <button onClick={() => setGlobalSearch('')} className="absolute right-2.5 top-1/2 -translate-y-1/2">
              <X className="w-3.5 h-3.5 text-gray-400 hover:text-gray-600" />
            </button>
          )}
        </div>
      </div>

      <MemberNumberingSettingsCard canEdit={canEditNumbering} />

      {globalSearch ? (
        /* ── Mode pencarian global ── */
        <div className="rounded-2xl border bg-white p-5" style={{ borderColor: '#e2e8f0' }}>
          <p style={{ fontSize: '13px', color: '#64748b', marginBottom: 12 }}>
            Hasil pencarian "<strong>{globalSearch}</strong>" — {items.length} item ditemukan
          </p>
          <div className="flex flex-wrap gap-2">
            {items.length === 0 ? (
              <p style={{ color: '#94a3b8', fontSize: '13px' }}>Tidak ada item yang cocok</p>
            ) : items.map(item => {
              const meta = CAT_META[item.category];
              return (
                <div key={item.id} className="flex items-center gap-1.5 px-3 py-1.5 rounded-full border"
                  style={{ background: `${meta?.color ?? '#144f6b'}12`, borderColor: `${meta?.color ?? '#144f6b'}40` }}>
                  <span style={{ fontSize: '11px', color: '#94a3b8' }}>{meta?.label}</span>
                  <span style={{ fontSize: '13px', fontWeight: 500, color: '#1e293b' }}>{item.label}</span>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        /* ── Mode normal: dua panel ── */
        <div className="flex gap-4" style={{ minHeight: '540px' }}>

          {/* Kiri: daftar kategori per grup */}
          <div className="flex-shrink-0 w-60 space-y-3 overflow-y-auto" style={{ maxHeight: '80vh' }}>
            {GROUPS.map(group => {
              const Icon = group.icon;
              const groupTotal = group.categories.reduce((n, c) => n + masterDataItems.filter(m => m.category === c && m.isActive).length, 0);
              return (
                <div key={group.id}>
                  {/* Group header */}
                  <div className="flex items-center gap-2 px-2 mb-1.5">
                    <div className="w-6 h-6 rounded-lg flex items-center justify-center" style={{ background: `${group.color}18` }}>
                      <Icon className="w-3.5 h-3.5" style={{ color: group.color }} />
                    </div>
                    <span style={{ fontSize: '11px', fontWeight: 700, color: '#94a3b8', letterSpacing: '0.05em', textTransform: 'uppercase' }}>
                      {group.label}
                    </span>
                    <span style={{ fontSize: '10px', color: '#cbd5e1' }}>{groupTotal}</span>
                  </div>

                  {/* Kategori di dalam grup */}
                  <div className="space-y-0.5">
                    {group.categories.map(catId => {
                      const meta = CAT_META[catId];
                      if (!meta) return null;
                      const count = masterDataItems.filter(m => m.category === catId && m.isActive).length;
                      const active = catId === activeCategory;
                      return (
                        <button
                          key={catId}
                          onClick={() => { setActiveCategory(catId as MasterDataCategory); setAdding(false); setNewLabel(''); }}
                          className="w-full flex items-center justify-between px-3 py-2 rounded-xl text-left transition-all"
                          style={{
                            background: active ? meta.color : 'transparent',
                            color: active ? '#fff' : '#475569',
                            fontSize: '12.5px',
                            fontWeight: active ? 600 : 400,
                          }}
                          onMouseOver={e => { if (!active) e.currentTarget.style.background = '#f1f5f9'; }}
                          onMouseOut={e => { if (!active) e.currentTarget.style.background = 'transparent'; }}
                        >
                          <span className="truncate">{meta.label}</span>
                          <span className="ml-2 flex-shrink-0 text-xs px-1.5 py-0.5 rounded-full font-semibold"
                            style={{ background: active ? 'rgba(255,255,255,0.25)' : '#f1f5f9', color: active ? '#fff' : '#64748b', minWidth: 20, textAlign: 'center' }}>
                            {count}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Kanan: konten kategori aktif */}
          <div className="flex-1 rounded-2xl border bg-white flex flex-col overflow-hidden" style={{ borderColor: '#e2e8f0' }}>
            {/* Header kategori */}
            <div className="px-5 py-4 border-b flex items-center justify-between" style={{ borderColor: '#f1f5f9' }}>
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl flex items-center justify-center" style={{ background: `${activeMeta.color}15` }}>
                  <Layers className="w-4.5 h-4.5" style={{ color: activeMeta.color }} />
                </div>
                <div>
                  <p style={{ fontSize: '15px', fontWeight: 700, color: '#0f172a' }}>{activeMeta.label}</p>
                  <p style={{ fontSize: '12px', color: '#94a3b8', marginTop: 1 }}>{activeMeta.description}</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span style={{ fontSize: '12px', color: '#64748b' }}>
                  {masterDataItems.filter(m => m.category === activeCategory && m.isActive).length} aktif &nbsp;/&nbsp;
                  {masterDataItems.filter(m => m.category === activeCategory).length} total
                </span>
                <button
                  onClick={() => { setAdding(true); setNewLabel(''); }}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-white text-sm font-semibold hover:opacity-90 transition-all"
                  style={{ background: activeMeta.color }}
                >
                  <Plus className="w-4 h-4" /> Tambah
                </button>
              </div>
            </div>

            {/* Konten kategori aktif -- Jabatan Pelayanan pakai tabel, kategori lain tetap chip */}
            <div className="flex-1 p-5 overflow-y-auto">
              {activeCategory === 'jabatan_pelayanan' ? (
                <JabatanPelayananTable
                  items={items}
                  color={activeMeta.color}
                  members={members}
                  onSave={handleSave}
                  onDeleteRequest={item => setDeleteTarget({ id: item.id, value: item.value, label: item.label, category: item.category })}
                  onToggle={handleToggle}
                  adding={adding}
                  newLabel={newLabel}
                  setNewLabel={setNewLabel}
                  onAdd={handleAdd}
                  onCancelAdd={() => setAdding(false)}
                />
              ) : (
                <>
                  <div className="flex flex-wrap gap-2">
                    {items.map(item => (
                      <ItemChip
                        key={item.id}
                        item={item}
                        color={activeMeta.color}
                        onSave={handleSave}
                        onDelete={id => setDeleteTarget({ id, value: item.value, label: item.label, category: item.category })}
                        onToggle={handleToggle}
                      />
                    ))}

                    {/* Input tambah baru */}
                    {adding && (
                      <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-full border-2 border-dashed" style={{ borderColor: activeMeta.color }}>
                        <input
                          value={newLabel} onChange={e => setNewLabel(e.target.value)}
                          onKeyDown={e => { if (e.key === 'Enter') handleAdd(); if (e.key === 'Escape') setAdding(false); }}
                          placeholder="Nama item baru..."
                          className="text-sm focus:outline-none bg-transparent w-36"
                          autoFocus
                          style={{ color: '#334155' }}
                        />
                        <button onClick={handleAdd} className="p-0.5 rounded hover:opacity-70">
                          <Check className="w-3.5 h-3.5" style={{ color: activeMeta.color }} />
                        </button>
                        <button onClick={() => setAdding(false)} className="p-0.5 rounded hover:opacity-70">
                          <X className="w-3.5 h-3.5 text-gray-400" />
                        </button>
                      </div>
                    )}

                    {items.length === 0 && !adding && (
                      <div className="w-full py-12 text-center" style={{ color: '#94a3b8', fontSize: '13px' }}>
                        Belum ada data. Klik <strong>Tambah</strong> untuk memulai.
                      </div>
                    )}
                  </div>

                  {/* Hint */}
                  {items.length > 0 && (
                    <p style={{ fontSize: '11px', color: '#cbd5e1', marginTop: 16 }}>
                      Arahkan kursor ke chip untuk edit, aktifkan/nonaktifkan, atau hapus item
                    </p>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Konfirmasi hapus */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.5)' }} onClick={() => setDeleteTarget(null)}>
          <div className="w-full max-w-sm rounded-2xl bg-white shadow-2xl p-6 text-center" onClick={e => e.stopPropagation()} style={{ transform: `translate(${offset.x}px, ${offset.y}px)` }}>
            <div className="w-12 h-12 rounded-2xl flex items-center justify-center mx-auto mb-4" style={{ background: '#fef2f2', cursor: 'move' }} onMouseDown={onMouseDown}>
              <Trash2 className="w-6 h-6 text-red-500" />
            </div>
            <h3 style={{ fontSize: '16px', fontWeight: 700, color: '#0f172a', marginBottom: 8 }}>Hapus Item?</h3>
            <p style={{ fontSize: '13px', color: '#64748b', marginBottom: totalUsageCount > 0 ? 10 : 20 }}>
              "<strong>{deleteTarget.label}</strong>" akan dihapus permanen.
            </p>
            {totalUsageCount > 0 && (
              <div className="flex items-start gap-2 text-left rounded-lg p-2.5 mb-4" style={{ background: '#fffbeb', border: '1px solid #fde68a' }}>
                <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" style={{ color: '#b45309' }} />
                <p style={{ fontSize: '11.5px', color: '#92400e', lineHeight: 1.4 }}>
                  Terdeteksi kemungkinan dipakai di <strong>{totalUsageCount}</strong> data lain (deteksi otomatis berdasarkan kecocokan nilai — bisa termasuk kecocokan kebetulan, bukan jaminan pasti). Pastikan item ini sudah tidak dipakai sebelum menghapus.
                </p>
              </div>
            )}
            <div className="flex gap-3">
              <button onClick={() => setDeleteTarget(null)} className="flex-1 py-2.5 rounded-xl border font-medium text-gray-600 hover:bg-gray-50 text-sm" style={{ borderColor: '#e2e8f0' }}>Batal</button>
              <button onClick={() => { deleteMasterDataItem(deleteTarget.id); setDeleteTarget(null); }} className="flex-1 py-2.5 rounded-xl text-white font-semibold text-sm hover:opacity-90" style={{ background: '#ef4444' }}>Hapus</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
