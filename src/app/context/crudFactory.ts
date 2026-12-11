// Pabrik CRUD generik untuk koleksi di AppContext. Satu implementasi menggantikan
// trio add/update/delete yang dulu ditulis ulang per entitas (state lokal + simpan
// ke /api/data/<koleksi> + catatan audit). Perbedaan antar entitas dinyatakan lewat
// opsi, bukan salinan kode.
import type { Dispatch, SetStateAction } from 'react';
import { toast } from 'sonner';
import { api, apiSave, apiRemove } from '../../lib/apiClient';
import type { ActivityLog } from '../types';

type LogFn = (log: Omit<ActivityLog, 'id' | 'timestamp'>) => void;

export interface CrudOptions<T extends { id: string }> {
  collection: string;               // nama koleksi di /api/data/<collection>
  idPrefix: string;                 // id baru = `${idPrefix}${Date.now()}`
  /** 'created' = cap createdAt saat tambah; 'both' = createdAt+updatedAt saat tambah, updatedAt saat ubah. */
  stamps?: 'created' | 'both';
  prepend?: boolean;                // item baru di depan daftar (default: di belakang)
  fireAndForgetDelete?: boolean;    // hapus via apiRemove tanpa menunggu server (default: await api.delete)
  /** Tanpa `audit` = tidak mencatat aktivitas. */
  audit?: {
    entityType: string;
    nameOf: (x: T) => string;
    amountOf?: (x: T) => number | undefined;
    add: (x: T) => string;
    update: (before: T, patch: Partial<T>) => string;
    remove: (x: T) => string;
  };
  afterAdd?: (x: T) => void;
  /** Tunggu jawaban server lalu pakai data yang dikembalikannya (field yang diisi server,
   *  mis. tautan Buku Besar). Kalau server menolak, perubahan di layar dikembalikan dan
   *  pesan error ditampilkan. Dipakai koleksi yang disinkronkan ke Finance Add-on. */
  serverSync?: boolean;
}

type SyncResponse<T> = { ok?: boolean; data?: T; ledgerError?: string };

export function createCrud<T extends { id: string }>(
  items: T[],
  setItems: Dispatch<SetStateAction<T[]>>,
  user: { id: string; name: string } | null | undefined,
  logActivity: LogFn,
  o: CrudOptions<T>,
) {
  const record = (action: string, x: T, entityId: string, details: string, amountFrom: T = x) => {
    const a = o.audit;
    if (!user || !a) return;
    logActivity({
      userId: user.id, userName: user.name, action, entityType: a.entityType,
      entityId, entityName: a.nameOf(x), details,
      ...(a.amountOf ? { amount: a.amountOf(amountFrom) } : {}),
    });
  };

  const syncToServer = (id: string, payload: T, before: T | null) => {
    api.put<SyncResponse<T>>(`/api/data/${o.collection}/${id}`, payload)
      .then(res => {
        if (res?.data) setItems(prev => prev.map(x => (x.id === id ? (res.data as T) : x)));
        if (res?.ledgerError) toast.warning(`Tersimpan, tetapi belum masuk Buku Besar: ${res.ledgerError}`);
      })
      .catch(err => {
        setItems(prev => (before
          ? prev.map(x => (x.id === id ? before : x))
          : prev.filter(x => x.id !== id)));
        toast.error(err?.message || 'Gagal menyimpan data');
      });
  };

  const add = (data: Omit<T, 'id' | 'createdAt' | 'updatedAt'>): T => {
    const now = new Date().toISOString();
    const stamp = o.stamps === 'both' ? { createdAt: now, updatedAt: now } : o.stamps === 'created' ? { createdAt: now } : {};
    const item = { ...data, id: `${o.idPrefix}${Date.now()}`, ...stamp } as unknown as T;
    setItems(prev => (o.prepend ? [item, ...prev] : [...prev, item]));
    if (o.serverSync) syncToServer(item.id, item, null);
    else apiSave(o.collection, item.id, item);
    if (o.audit) record('Menambahkan', item, item.id, o.audit.add(item));
    o.afterAdd?.(item);
    return item;
  };

  const update = (id: string, patch: Partial<T>) => {
    const before = items.find(x => x.id === id);
    const extra = o.stamps === 'both' ? { updatedAt: new Date().toISOString() } : {};
    setItems(prev => prev.map(x => (x.id === id ? { ...x, ...patch, ...extra } : x)));
    if (!before) return;
    const merged = { ...before, ...patch, ...extra } as T;
    if (o.serverSync) syncToServer(id, merged, before);
    else apiSave(o.collection, id, merged);
    if (o.audit) record('Mengubah', before, id, o.audit.update(before, patch), merged);
  };

  const remove = async (id: string) => {
    const before = items.find(x => x.id === id);
    if (o.fireAndForgetDelete) apiRemove(o.collection, id);
    else await api.delete(`/api/data/${o.collection}/${id}`);
    setItems(prev => prev.filter(x => x.id !== id));
    if (before && o.audit) record('Menghapus', before, id, o.audit.remove(before));
  };

  return { add, update, remove };
}
