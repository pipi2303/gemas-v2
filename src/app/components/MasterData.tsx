import React, { useState, useMemo, useEffect } from 'react';
import { useApp } from '../context/AppContext';
import { api } from '../../lib/apiClient';
import { toast } from 'sonner';
import { useDraggable } from '../../lib/useDraggable';
import { MasterDataCategory, MasterDataItem, MemberNumberingSettings, Member, ChurchAsset } from '../types';
import { DEFAULT_ORG_CODE, FAMILY_ROLE_LABEL } from '../lib/attestationNumbering';
import { suggestAssetOrgCode } from '../lib/assetNumbering';
import {
  Layers, Plus, Pencil, Trash2, Check, X, ToggleLeft, ToggleRight,
  Users, Church, Package, Calendar, BookOpen, Search, AlertTriangle,
  Hash, Loader2,
} from 'lucide-react';
import { LVBody, LVRow, LVTable } from './ui/list-view';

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
    id: 'sistem', label: 'Sistem & Penomoran', icon: Hash, color: '#334155',
    categories: ['kode_gereja_penomoran', 'kode_aset_penomoran'],
  },
];

// Pseudo-kategori di grup 'sistem' -- bukan masterDataItems sungguhan,
// masing-masing render kartu setelan sendiri (lihat pemakaian di bawah).
// Ditaruh di satu tempat supaya nambah pseudo-kategori baru cuma perlu ubah
// SATU baris ini, bukan tiap kondisi `!== 'kode_gereja_penomoran'` satu-satu
// (itu sendiri kelas bug yang sudah pernah ditemukan & diperbaiki di
// attestationNumbering.ts -- lihat catatan di file itu).
const PSEUDO_CATEGORIES = ['kode_gereja_penomoran', 'kode_aset_penomoran'] as const;
type PseudoCategory = typeof PSEUDO_CATEGORIES[number];
function isPseudoCategory(id: string): id is PseudoCategory {
  return (PSEUDO_CATEGORIES as readonly string[]).includes(id);
}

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
  // Bukan kategori masterDataItems sungguhan (lihat komentar di
  // MemberNumberingSettingsCard) -- cuma dipakai supaya setelan penomoran ini
  // punya "tempat" di daftar kategori sidebar, sesuai permintaan eksplisit.
  // activeCategory di-broaden ke union MasterDataCategory | PseudoCategory
  // di bawah untuk menampung ini & 'kode_aset_penomoran'.
  //
  // Sept 2026: label & isi kartu diganti total (id-nya TETAP
  // 'kode_gereja_penomoran' supaya tidak ada referensi yang jadi dangling) --
  // dari sekadar "Kode Gereja" (satu field alfabet) menjadi panel lengkap
  // "No. Induk & No. Kartu Keluarga": kode organisasi numerik + referensi
  // kode peran, sesuai skema resmi 13.02-SS-FFFF-RR yang dikonfirmasi dari
  // audit data jemaat (lihat attestationNumbering.ts).
  kode_gereja_penomoran:     { label: 'No. Induk & No. Kartu Keluarga', description: 'Kode organisasi & referensi kode peran untuk format No. Induk Anggota & No. Kartu Keluarga', color: '#334155' },
  // Sept 2026: pseudo-kategori baru, dibuat setelah audit menemukan
  // AssetManagement.tsx punya generator No. Aset (nextCode()) yang lepas dari
  // format asli data ("AST-GPIB-KRG-BKS-NNNNNN") -- lihat catatan lengkap di
  // assetNumbering.ts. Sama seperti kode_gereja_penomoran: bukan
  // masterDataItems sungguhan, render AssetNumberingSettingsCard.
  kode_aset_penomoran:       { label: 'No. Aset', description: 'Kode organisasi & nomor urut untuk format No. Aset', color: '#334155' },
};

// ── Kartu pengaturan: No. Induk Anggota & No. Kartu Keluarga ─────────────────
// Record singleton terpisah dari kategori chip di atas (bentuk datanya beda:
// satu nilai teks, bukan daftar item) dan SENGAJA terpisah dari
// OrgLetterhead.churchCode yang dipakai untuk format nomor Surat Keluar/Masuk
// (lihat src/app/components/LetterSettings.tsx) -- atas keputusan eksplisit
// supaya dua penomoran ini boleh punya kode berbeda. Dipakai oleh
// src/app/lib/attestationNumbering.ts lewat MemberDatabase.tsx &
// AttestationDatabase.tsx.
//
// Sept 2026: pola validasi diganti dari huruf (kode gereja singkat, mis.
// "BK") menjadi angka klasis-jemaat GPIB (mis. "13.02"), sesuai keputusan
// mempertahankan skema penomoran lama yang sudah dipakai di data existing --
// lihat catatan panjang di attestationNumbering.ts & types/index.ts.
const ORG_CODE_PATTERN = /^\d{1,4}(\.\d{1,4})?$/;

function MemberNumberingSettingsCard({ canEdit, members, color }: { canEdit: boolean; members: Member[]; color: string }) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<MemberNumberingSettings | null>(null);
  const [orgCode, setOrgCode] = useState('');
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api.get<MemberNumberingSettings[]>('/api/data/memberNumberingSettings')
      .then(rows => {
        if (cancelled) return;
        const row = rows.find(r => r.id === 'default') || null;
        setSaved(row);
        setOrgCode(row?.orgCode || '');
      })
      .catch(() => { if (!cancelled) { setSaved(null); setOrgCode(''); } })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  const handleSave = async () => {
    const code = orgCode.trim();
    if (code && !ORG_CODE_PATTERN.test(code)) {
      toast.error('Kode organisasi harus angka, mis. "13.02" atau "13" (opsional 1 titik, maks 4 digit tiap sisi)');
      return;
    }
    setSaving(true);
    try {
      // Sept 2026: SELALU merge dari `saved`, jangan kirim objek parsial --
      // record ini sekarang berbagi field dgn setelan No. Aset (assetOrgCode,
      // lihat AssetNumberingSettingsCard di bawah); PUT parsial akan diam-diam
      // menghapus assetOrgCode yang sudah tersimpan tiap kali kartu ini disimpan.
      const data: MemberNumberingSettings = { ...saved, id: 'default', orgCode: code };
      await api.put('/api/data/memberNumberingSettings/default', data);
      setSaved(data);
      setOrgCode(code);
      setEditing(false);
      toast.success('Kode organisasi untuk No. Induk & No. Kartu Keluarga disimpan');
    } catch (err: any) {
      toast.error(err?.message || 'Gagal menyimpan kode organisasi');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <div className="overflow-x-auto rounded-xl border" style={{ borderColor: '#e2e8f0' }}>
        <LVTable className="w-full" style={{ borderCollapse: 'collapse' }}>
          <thead>
            <LVRow style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
              <th className="text-left py-2.5 px-3" style={{ fontSize: '11px', color: '#64748b', fontWeight: 700, width: 44 }}>No</th>
              <th className="text-left py-2.5 px-3" style={{ fontSize: '11px', color: '#64748b', fontWeight: 700 }}>Kode Organisasi</th>
              <th className="text-left py-2.5 px-3" style={{ fontSize: '11px', color: '#64748b', fontWeight: 700, width: 140 }}>Jumlah Anggota</th>
              <th className="text-left py-2.5 px-3" style={{ fontSize: '11px', color: '#64748b', fontWeight: 700, width: 100 }}>Status</th>
              <th className="text-left py-2.5 px-3" style={{ fontSize: '11px', color: '#64748b', fontWeight: 700, width: 110 }}>Aksi</th>
            </LVRow>
          </thead>
          <LVBody>
            <LVRow style={{ borderBottom: '1px solid #f1f5f9' }}>
              <td className="py-2.5 px-3" style={{ fontSize: '12.5px', color: '#94a3b8' }}>1</td>
              <td className="py-2.5 px-3">
                {loading ? (
                  <Loader2 className="w-4 h-4 animate-spin text-gray-400" />
                ) : editing ? (
                  <input
                    value={orgCode}
                    onChange={e => setOrgCode(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter') handleSave(); if (e.key === 'Escape') { setOrgCode(saved?.orgCode || ''); setEditing(false); } }}
                    placeholder={`mis. ${DEFAULT_ORG_CODE}`}
                    maxLength={10}
                    autoFocus
                    className="text-sm font-mono font-semibold focus:outline-none border rounded-lg px-2 py-1 w-28"
                    style={{ borderColor: color }}
                  />
                ) : (
                  <span
                    className="px-2 py-0.5 rounded-lg text-sm font-mono font-semibold"
                    style={{ color: saved?.orgCode ? '#1e293b' : '#b45309', background: saved?.orgCode ? 'transparent' : '#fffbeb' }}
                  >
                    {saved?.orgCode || `Belum diisi (pakai fallback "${DEFAULT_ORG_CODE}")`}
                  </span>
                )}
              </td>
              <td className="py-2.5 px-3" style={{ fontSize: '12.5px', color: '#475569' }}>{members.length}</td>
              <td className="py-2.5 px-3">
                <span className="px-2 py-0.5 rounded-full text-xs font-semibold" style={{ background: `${color}18`, color }}>
                  Aktif
                </span>
              </td>
              <td className="py-2.5 px-3">
                <div className="flex items-center gap-1">
                  {editing ? (
                    <>
                      <button onClick={handleSave} disabled={saving} className="p-1 rounded hover:bg-gray-100" title="Simpan">
                        {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" style={{ color }} /> : <Check className="w-3.5 h-3.5" style={{ color }} />}
                      </button>
                      <button onClick={() => { setOrgCode(saved?.orgCode || ''); setEditing(false); }} className="p-1 rounded hover:bg-gray-100" title="Batal">
                        <X className="w-3.5 h-3.5 text-gray-400" />
                      </button>
                    </>
                  ) : (
                    canEdit && (
                      <button onClick={() => setEditing(true)} className="p-1 rounded hover:bg-gray-100" title="Edit">
                        <Pencil className="w-3.5 h-3.5" style={{ color }} />
                      </button>
                    )
                  )}
                </div>
              </td>
            </LVRow>
          </LVBody>
        </LVTable>
      </div>

      <p className="mt-3" style={{ fontSize: '11.5px', color: '#94a3b8', maxWidth: 640 }}>
        Dipakai sebagai prefix format nomor, mis. kode "13.02" → No. Kartu Keluarga <code>13.02-04-0114</code>, No. Induk anggota <code>13.02-04-0114-301</code>.
        Terpisah dari Kode Gereja di Pengaturan Surat Menyurat (itu untuk nomor Surat Keluar/Masuk).
        Ganti kode ini <strong>sebelum</strong> ada anggota yang di-input — nomor yang sudah terpakai tidak otomatis menyesuaikan kalau kode diubah belakangan.
      </p>

      <div className="mt-4 rounded-xl border p-3.5" style={{ borderColor: '#e2e8f0', background: '#f8fafc' }}>
        <p style={{ fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: 8 }}>Cara baca No. Induk</p>
        <p style={{ fontSize: '11.5px', color: '#64748b', marginBottom: 10 }}>
          <code>{'{Kode Organisasi}'}-{'{Sektor 2 digit}'}-{'{No. Urut Keluarga 4 digit}'}-{'{Kode Peran}{Urutan 2 digit}'}</code>
        </p>
        <div className="grid grid-cols-5 gap-2">
          {Object.entries(FAMILY_ROLE_LABEL).map(([code, label]) => (
            <div key={code} className="rounded-lg px-2.5 py-2 text-center" style={{ background: '#fff', border: '1px solid #e2e8f0' }}>
              <p style={{ fontSize: '15px', fontWeight: 700, color }}>{code}</p>
              <p style={{ fontSize: '10.5px', color: '#64748b', marginTop: 2 }}>{label}</p>
            </div>
          ))}
        </div>
        <p style={{ fontSize: '11px', color: '#94a3b8', marginTop: 10 }}>
          No. Induk &amp; No. Kartu Keluarga selalu di-generate otomatis lewat kode di atas saat menambah anggota (form Data Jemaat / Atestasi) —
          tidak bisa lagi diketik atau ditimpa manual, supaya tidak terulang kasus penomoran yang bentrok atau tidak sinkron dengan peran keluarga.
        </p>
      </div>
    </div>
  );
}

// Pola validasi kode organisasi No. Aset: huruf/angka per segmen, dipisah "-"
// (mis. "AST-GPIB-KRG-BKS") -- beda dari ORG_CODE_PATTERN No. Induk/No. KK yg
// murni numerik, karena kode aset yang SUDAH dipakai di data (dari migrasi
// Excel Sept 2026) memang campuran huruf & angka per segmen.
const ASSET_ORG_CODE_PATTERN = /^[A-Za-z0-9]+(-[A-Za-z0-9]+)*$/;

/** Setelan No. Aset -- lihat catatan lengkap di assetNumbering.ts &
 *  MemberNumberingSettings.assetOrgCode (types/index.ts). Menulis ke record
 *  'default' YANG SAMA dgn MemberNumberingSettingsCard di atas, jadi handleSave
 *  di sini juga WAJIB merge dari `saved`, bukan kirim objek parsial. */
function AssetNumberingSettingsCard({ canEdit, assets, color }: { canEdit: boolean; assets: ChurchAsset[]; color: string }) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<MemberNumberingSettings | null>(null);
  const [assetOrgCode, setAssetOrgCode] = useState('');
  const [editing, setEditing] = useState(false);

  const detected = useMemo(() => suggestAssetOrgCode(assets), [assets]);
  const effectiveCode = saved?.assetOrgCode || detected;

  useEffect(() => {
    let cancelled = false;
    api.get<MemberNumberingSettings[]>('/api/data/memberNumberingSettings')
      .then(rows => {
        if (cancelled) return;
        const row = rows.find(r => r.id === 'default') || null;
        setSaved(row);
        setAssetOrgCode(row?.assetOrgCode || '');
      })
      .catch(() => { if (!cancelled) { setSaved(null); setAssetOrgCode(''); } })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  const handleSave = async () => {
    const code = assetOrgCode.trim();
    if (code && !ASSET_ORG_CODE_PATTERN.test(code)) {
      toast.error('Kode organisasi harus huruf/angka per segmen dipisah "-", mis. "AST-GPIB-KRG-BKS"');
      return;
    }
    setSaving(true);
    try {
      const data: MemberNumberingSettings = { ...saved, id: 'default', assetOrgCode: code };
      await api.put('/api/data/memberNumberingSettings/default', data);
      setSaved(data);
      setAssetOrgCode(code);
      setEditing(false);
      toast.success('Kode organisasi untuk No. Aset disimpan');
    } catch (err: any) {
      toast.error(err?.message || 'Gagal menyimpan kode organisasi');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <div className="overflow-x-auto rounded-xl border" style={{ borderColor: '#e2e8f0' }}>
        <LVTable className="w-full" style={{ borderCollapse: 'collapse' }}>
          <thead>
            <LVRow style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
              <th className="text-left py-2.5 px-3" style={{ fontSize: '11px', color: '#64748b', fontWeight: 700, width: 44 }}>No</th>
              <th className="text-left py-2.5 px-3" style={{ fontSize: '11px', color: '#64748b', fontWeight: 700 }}>Kode Organisasi</th>
              <th className="text-left py-2.5 px-3" style={{ fontSize: '11px', color: '#64748b', fontWeight: 700, width: 150 }}>Jumlah Aset</th>
              <th className="text-left py-2.5 px-3" style={{ fontSize: '11px', color: '#64748b', fontWeight: 700, width: 100 }}>Status</th>
              <th className="text-left py-2.5 px-3" style={{ fontSize: '11px', color: '#64748b', fontWeight: 700, width: 110 }}>Aksi</th>
            </LVRow>
          </thead>
          <LVBody>
            <LVRow style={{ borderBottom: '1px solid #f1f5f9' }}>
              <td className="py-2.5 px-3" style={{ fontSize: '12.5px', color: '#94a3b8' }}>1</td>
              <td className="py-2.5 px-3">
                {loading ? (
                  <Loader2 className="w-4 h-4 animate-spin text-gray-400" />
                ) : editing ? (
                  <input
                    value={assetOrgCode}
                    onChange={e => setAssetOrgCode(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter') handleSave(); if (e.key === 'Escape') { setAssetOrgCode(saved?.assetOrgCode || ''); setEditing(false); } }}
                    placeholder={`mis. ${detected}`}
                    maxLength={40}
                    autoFocus
                    className="text-sm font-mono font-semibold focus:outline-none border rounded-lg px-2 py-1 w-56"
                    style={{ borderColor: color }}
                  />
                ) : (
                  <span
                    className="px-2 py-0.5 rounded-lg text-sm font-mono font-semibold"
                    style={{ color: saved?.assetOrgCode ? '#1e293b' : '#b45309', background: saved?.assetOrgCode ? 'transparent' : '#fffbeb' }}
                  >
                    {saved?.assetOrgCode || `Belum diisi (dideteksi otomatis: "${detected}")`}
                  </span>
                )}
              </td>
              <td className="py-2.5 px-3" style={{ fontSize: '12.5px', color: '#475569' }}>{assets.length}</td>
              <td className="py-2.5 px-3">
                <span className="px-2 py-0.5 rounded-full text-xs font-semibold" style={{ background: `${color}18`, color }}>
                  Aktif
                </span>
              </td>
              <td className="py-2.5 px-3">
                <div className="flex items-center gap-1">
                  {editing ? (
                    <>
                      <button onClick={handleSave} disabled={saving} className="p-1 rounded hover:bg-gray-100" title="Simpan">
                        {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" style={{ color }} /> : <Check className="w-3.5 h-3.5" style={{ color }} />}
                      </button>
                      <button onClick={() => { setAssetOrgCode(saved?.assetOrgCode || ''); setEditing(false); }} className="p-1 rounded hover:bg-gray-100" title="Batal">
                        <X className="w-3.5 h-3.5 text-gray-400" />
                      </button>
                    </>
                  ) : (
                    canEdit && (
                      <button onClick={() => setEditing(true)} className="p-1 rounded hover:bg-gray-100" title="Edit">
                        <Pencil className="w-3.5 h-3.5" style={{ color }} />
                      </button>
                    )
                  )}
                </div>
              </td>
            </LVRow>
          </LVBody>
        </LVTable>
      </div>

      <p className="mt-3" style={{ fontSize: '11.5px', color: '#94a3b8', maxWidth: 640 }}>
        Dipakai sebagai prefix format No. Aset, mis. kode "{detected}" → aset berikutnya <code>{detected}-{String((assets.length || 0) + 1).padStart(6, '0')}</code>.
        Kalau kolom ini dikosongkan, sistem otomatis menebak dari kode yang paling banyak dipakai di data aset yang sudah ada -- jadi aset baru tetap
        konsisten dengan format lama walau kolom ini belum pernah diisi. Isi manual di sini kalau mau memaksa format tertentu (mis. sesudah pindah ke
        kode organisasi baru).
      </p>

      <div className="mt-4 rounded-xl border p-3.5" style={{ borderColor: '#e2e8f0', background: '#f8fafc' }}>
        <p style={{ fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: 8 }}>Cara baca No. Aset</p>
        <p style={{ fontSize: '11.5px', color: '#64748b' }}>
          <code>{'{Kode Organisasi}'}-{'{Nomor Urut 6 digit}'}</code>
        </p>
        <p style={{ fontSize: '11px', color: '#94a3b8', marginTop: 10 }}>
          No. Aset selalu di-generate otomatis lewat kode di atas saat menambah aset baru (tab Daftar Aset) -- tidak bisa diketik manual, supaya tidak
          terulang kasus format nomor yang lepas dari data lama (dulu generator men-generate "AST-001" dst, lepas sepenuhnya dari format asli
          "{detected}-NNNNNN" yang sudah dipakai di 478 aset hasil migrasi Excel -- lihat assetNumbering.ts untuk detail bug lamanya).
        </p>
      </div>
    </div>
  );
}

// ── Tabel Master Data (poin: SEMUA kategori pakai tabel, bukan cuma Jabatan
// Pelayanan -- chip (ItemChip) sudah dihapus karena tidak dipakai lagi). Kolom
// "Jumlah Jemaat/Pemakaian" disesuaikan per kategori: kategori yang punya
// pemetaan 1:1 ke satu field Member (lihat MEMBER_FIELD_CATEGORIES) dapat
// hitungan PASTI dari Member; kategori lain (ibadah, sakramen, fasilitas,
// kegiatan, surat -- yg sumbernya lintas-koleksi atau tidak seragam) pakai
// heuristik umum yang sama dengan yang dipakai di konfirmasi hapus (scan semua
// koleksi yg dimuat AppContext, BUKAN pemeriksaan pasti -- lihat
// getGenericUsageCount). jenis_surat_keluar/jenis_surat_masuk jadi kekecualian:
// outgoingLetters/incomingLetters TIDAK dimuat ke AppContext (dikelola state
// lokal di OutgoingLetters.tsx/IncomingLetters.tsx), jadi heuristik ini bisa
// under-count utk dua kategori itu -- sama seperti keterbatasan yang sudah
// didokumentasikan di usageCount/extraUsageCount di bawah.
const MEMBER_FIELD_CATEGORIES: Partial<Record<MasterDataCategory, keyof Member>> = {
  jabatan_pelayanan: 'position',
  pelkat: 'pelkatStatus',
  pendidikan: 'education',
  golongan_darah: 'bloodType',
  status_pernikahan: 'maritalStatus',
  tipe_keanggotaan: 'membershipType',
};

function getGenericUsageCount(item: MasterDataItem, appCtx: Record<string, any>): number {
  let count = 0;
  for (const [key, val] of Object.entries(appCtx)) {
    if (key === 'masterDataItems' || !Array.isArray(val)) continue;
    for (const record of val) {
      if (!record || typeof record !== 'object') continue;
      const matched = Object.values(record).some((v: any) => {
        if (v === item.id || (item.value && v === item.value)) return true;
        if (Array.isArray(v)) return v.some((x: any) => x === item.id || (item.value && x === item.value));
        return false;
      });
      if (matched) count++;
    }
  }
  return count;
}

function getItemUsageCount(item: MasterDataItem, members: Member[], appCtx: Record<string, any>): number {
  const field = MEMBER_FIELD_CATEGORIES[item.category];
  if (field) return members.filter(m => (m as any)[field] === item.value).length;
  return getGenericUsageCount(item, appCtx);
}

function MasterDataRow({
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
    <LVRow style={{ borderBottom: '1px solid #f1f5f9', opacity: item.isActive ? 1 : 0.55 }}>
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
    </LVRow>
  );
}

function MasterDataAddRow({ color, value, onChange, onSave, onCancel }: {
  color: string; value: string; onChange: (v: string) => void; onSave: () => void; onCancel: () => void;
}) {
  return (
    <LVRow style={{ borderBottom: '1px solid #f1f5f9', background: `${color}08` }}>
      <td className="py-2.5 px-3"></td>
      <td className="py-2.5 px-3" colSpan={2}>
        <input
          value={value} onChange={e => onChange(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') onSave(); if (e.key === 'Escape') onCancel(); }}
          placeholder="Nama item baru..."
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
    </LVRow>
  );
}

function MasterDataTable({
  items, color, countLabel, getCount, onSave, onDeleteRequest, onToggle,
  adding, newLabel, setNewLabel, onAdd, onCancelAdd,
}: {
  items: MasterDataItem[]; color: string; countLabel: string; getCount: (item: MasterDataItem) => number;
  onSave: (id: string, label: string) => void;
  onDeleteRequest: (item: MasterDataItem) => void;
  onToggle: (id: string) => void;
  adding: boolean; newLabel: string; setNewLabel: (v: string) => void; onAdd: () => void; onCancelAdd: () => void;
}) {
  return (
    <div>
      <div className="overflow-x-auto rounded-xl border" style={{ borderColor: '#e2e8f0' }}>
        <LVTable className="w-full" style={{ borderCollapse: 'collapse' }}>
          <thead>
            <LVRow style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
              <th className="text-left py-2.5 px-3" style={{ fontSize: '11px', color: '#64748b', fontWeight: 700, width: 44 }}>No</th>
              <th className="text-left py-2.5 px-3" style={{ fontSize: '11px', color: '#64748b', fontWeight: 700 }}>Nama</th>
              <th className="text-left py-2.5 px-3" style={{ fontSize: '11px', color: '#64748b', fontWeight: 700, width: 140 }}>{countLabel}</th>
              <th className="text-left py-2.5 px-3" style={{ fontSize: '11px', color: '#64748b', fontWeight: 700, width: 100 }}>Status</th>
              <th className="text-left py-2.5 px-3" style={{ fontSize: '11px', color: '#64748b', fontWeight: 700, width: 110 }}>Aksi</th>
            </LVRow>
          </thead>
          <LVBody>
            {items.map((item, idx) => (
              <MasterDataRow
                key={item.id}
                index={idx + 1}
                item={item}
                color={color}
                count={getCount(item)}
                onSave={onSave}
                onDelete={() => onDeleteRequest(item)}
                onToggle={onToggle}
              />
            ))}
            {adding && (
              <MasterDataAddRow color={color} value={newLabel} onChange={setNewLabel} onSave={onAdd} onCancel={onCancelAdd} />
            )}
          </LVBody>
        </LVTable>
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
  const { masterDataItems, members, churchAssets: assets, addMasterDataItem, updateMasterDataItem, deleteMasterDataItem, can } = appCtx;
  const canEditNumbering = can ? can('master-data', 'edit') : true;
  const { offset, onMouseDown } = useDraggable();

  const [activeCategory, setActiveCategory] = useState<MasterDataCategory | PseudoCategory>('jabatan_pelayanan');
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
                    {group.id !== 'sistem' && (
                      <span style={{ fontSize: '10px', color: '#cbd5e1' }}>{groupTotal}</span>
                    )}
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
                          onClick={() => { setActiveCategory(catId as MasterDataCategory | PseudoCategory); setAdding(false); setNewLabel(''); }}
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
                          {!isPseudoCategory(catId) && (
                            <span className="ml-2 flex-shrink-0 text-xs px-1.5 py-0.5 rounded-full font-semibold"
                              style={{ background: active ? 'rgba(255,255,255,0.25)' : '#f1f5f9', color: active ? '#fff' : '#64748b', minWidth: 20, textAlign: 'center' }}>
                              {count}
                            </span>
                          )}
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
                {!isPseudoCategory(activeCategory) && (
                  <>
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
                  </>
                )}
              </div>
            </div>

            {/* Konten kategori aktif -- kategori biasa pakai tabel (ItemChip sudah
                dihapus); kode_gereja_penomoran & kode_aset_penomoran adalah
                pseudo-kategori (bukan masterDataItems sungguhan) jadi masing-
                masing pakai kartu setelan sendiri. */}
            <div className="flex-1 p-5 overflow-y-auto">
              {activeCategory === 'kode_gereja_penomoran' ? (
                <MemberNumberingSettingsCard canEdit={canEditNumbering} members={members} color={activeMeta.color} />
              ) : activeCategory === 'kode_aset_penomoran' ? (
                <AssetNumberingSettingsCard canEdit={canEditNumbering} assets={assets} color={activeMeta.color} />
              ) : (
                <MasterDataTable
                  items={items}
                  color={activeMeta.color}
                  countLabel={MEMBER_FIELD_CATEGORIES[activeCategory] ? 'Jumlah Jemaat' : 'Jumlah Pemakaian'}
                  getCount={item => getItemUsageCount(item, members, appCtx as Record<string, any>)}
                  onSave={handleSave}
                  onDeleteRequest={item => setDeleteTarget({ id: item.id, value: item.value, label: item.label, category: item.category })}
                  onToggle={handleToggle}
                  adding={adding}
                  newLabel={newLabel}
                  setNewLabel={setNewLabel}
                  onAdd={handleAdd}
                  onCancelAdd={() => setAdding(false)}
                />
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
              <button onClick={async () => { try { await deleteMasterDataItem(deleteTarget.id); toast.success('Item berhasil dihapus'); setDeleteTarget(null); } catch (err: any) { toast.error(err?.message || 'Gagal menghapus item'); } }} className="flex-1 py-2.5 rounded-xl text-white font-semibold text-sm hover:opacity-90" style={{ background: '#ef4444' }}>Hapus</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
