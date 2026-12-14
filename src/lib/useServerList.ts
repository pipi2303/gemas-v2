// Daftar berhalaman dari API v2 (/api/v2/members, /api/v2/families).
//
// Pencarian, filter, urutan dan halaman dikerjakan database, jadi layar daftar
// tetap ringan walau jemaat ribuan. Kalau API v2 tidak tersedia (mis. server
// mode in-memory tanpa PostgreSQL), `failed` = true dan layar memakai cara lama
// (filter di browser) sebagai cadangan.
import { useEffect, useRef, useState } from 'react';
import { api } from './apiClient';

export interface Page<T> { data: T[]; meta: { total: number; page: number; pageSize: number; totalPages: number } }

export type ListParams = Record<string, string | number | undefined | null | false>;

export function toQuery(params: ListParams): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === false || v === '' || v === 'all') continue;
    qs.set(k, String(v));
  }
  return qs.toString();
}

/** Ambil SEMUA baris yang cocok (untuk ekspor), halaman demi halaman. */
export async function fetchAllPages<T>(path: string, params: ListParams, pageSize = 1000): Promise<T[]> {
  const out: T[] = [];
  for (let page = 1; page <= 100; page++) {
    const r = await api.get<Page<T>>(`${path}?${toQuery({ ...params, page, pageSize })}`);
    out.push(...r.data);
    if (page >= r.meta.totalPages) break;
  }
  return out;
}

export function useServerList<T>(path: string, params: ListParams, opts: { debounceMs?: number; reloadKey?: unknown } = {}) {
  const [state, setState] = useState<{ rows: T[]; total: number; loading: boolean; failed: boolean; loaded: boolean }>(
    { rows: [], total: 0, loading: true, failed: false, loaded: false },
  );
  const query = toQuery(params);
  const seq = useRef(0);

  useEffect(() => {
    if (state.failed) return;
    const my = ++seq.current;
    setState(s => ({ ...s, loading: true }));
    const t = setTimeout(() => {
      api.get<Page<T>>(`${path}?${query}`)
        .then(r => { if (my === seq.current) setState({ rows: r.data, total: r.meta.total, loading: false, failed: false, loaded: true }); })
        .catch(() => { if (my === seq.current) setState(s => ({ ...s, loading: false, failed: true })); });
    }, opts.debounceMs ?? 250);
    return () => clearTimeout(t);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, query, opts.reloadKey, state.failed]);

  return state;
}
