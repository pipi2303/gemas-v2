import { useEffect, useRef, useState } from 'react';
import { api } from '../../lib/apiClient';
import { ActivityLog as ActivityLogType } from '../types';

// Perbaikan performa (QA pass 2026-09-20): ActivityLog.tsx & AuditLog.tsx
// dulu sama-sama memanggil ensureActivityLogsLoaded() yang mengunduh
// SELURUH histori activityLogs (koleksi append-only yang tumbuh tanpa
// batas -- logActivity() dipanggil di hampir setiap operasi tulis di
// seluruh aplikasi, dan tidak pernah dibersihkan karena diblokir permanen
// oleh blockAuditLogTamper) ke state React, lalu memfilternya sendiri di
// browser setiap kali kata kunci/filter berubah. Hook ini menggantikan pola
// itu: filter, pencarian, dan pemotongan halaman sekarang dilakukan di
// server (lihat endpoint GET /api/data/activityLogs/query di
// server/routes/data.ts) sehingga browser hanya pernah menyimpan SATU
// halaman hasil filter saat ini, bukan seluruh riwayat.

export interface ActivityLogFilters {
  critical?: boolean;
  category?: string;
  domain?: string;
  entityType?: string;
  action?: string;
  severity?: string;
  userId?: string;
  timeframe?: string;
  search?: string;
  sort?: 'asc' | 'desc';
}

export interface ActivityLogStats {
  total: number;
  sensitiveCount: number;
  memberOps: number;
  financialOps: number;
  assetOps: number;
  criticalTotal: number;
  roleCount: number;
  deletionCount: number;
  financialCriticalCount: number;
  distinctCriticalUsers: number;
  uniqueUsers: { id: string; name: string }[];
  uniqueCriticalEntities: string[];
}

function buildActivityLogQueryString(filters: ActivityLogFilters, page?: number, pageSize?: number): string {
  const params = new URLSearchParams();
  if (filters.critical) params.set('critical', 'true');
  if (filters.category && filters.category !== 'all') params.set('category', filters.category);
  if (filters.domain && filters.domain !== 'all') params.set('domain', filters.domain);
  if (filters.entityType && filters.entityType !== 'all') params.set('entityType', filters.entityType);
  if (filters.action && filters.action !== 'all') params.set('action', filters.action);
  if (filters.severity && filters.severity !== 'all') params.set('severity', filters.severity);
  if (filters.userId && filters.userId !== 'all') params.set('userId', filters.userId);
  if (filters.timeframe && filters.timeframe !== 'all') params.set('timeframe', filters.timeframe);
  if (filters.search && filters.search.trim()) params.set('search', filters.search.trim());
  if (filters.sort) params.set('sort', filters.sort);
  if (page !== undefined) params.set('page', String(page));
  if (pageSize !== undefined) params.set('pageSize', String(pageSize));
  return params.toString();
}

/**
 * Ambil satu halaman activityLogs yang sudah difilter & dipotong di server.
 * Otomatis mengambil ulang (dengan debounce ringan 300ms) setiap kali
 * `filters`, `page`, atau `pageSize` berubah. Respons yang sudah usang
 * (misalnya karena pengguna mengetik cepat di kotak pencarian) diabaikan.
 */
export function useActivityLogQuery(filters: ActivityLogFilters, page: number, pageSize: number) {
  const [data, setData] = useState<ActivityLogType[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestIdRef = useRef(0);
  const filterKey = JSON.stringify(filters);
  // Dipakai untuk memaksa fetch ulang tanpa perlu filter/halaman berubah
  // (misalnya setelah purge retensi menghapus sejumlah log).
  const [refreshTick, setRefreshTick] = useState(0);
  const refetch = () => setRefreshTick(t => t + 1);

  useEffect(() => {
    const currentRequestId = ++requestIdRef.current;
    const handle = setTimeout(() => {
      setLoading(true);
      setError(null);
      const qs = buildActivityLogQueryString(JSON.parse(filterKey), page, pageSize);
      api.get<{ data: ActivityLogType[]; meta: { total: number; totalPages: number } }>(
        `/api/data/activityLogs/query?${qs}`
      ).then(res => {
        if (requestIdRef.current !== currentRequestId) return; // respons usang, diabaikan
        setData(res.data || []);
        setTotal(res.meta?.total ?? (res.data || []).length);
        setTotalPages(res.meta?.totalPages ?? 1);
      }).catch((err: any) => {
        if (requestIdRef.current !== currentRequestId) return;
        setError(err?.message || 'Gagal memuat log aktivitas');
      }).finally(() => {
        if (requestIdRef.current === currentRequestId) setLoading(false);
      });
    }, 300);

    return () => clearTimeout(handle);
  }, [filterKey, page, pageSize, refreshTick]);

  return { data, total, totalPages, loading, error, refetch };
}

/** Ambil SEMUA baris yang cocok dengan filter (tanpa page/pageSize) -- khusus untuk ekspor Excel/PDF. */
export async function fetchAllActivityLogsForExport(filters: ActivityLogFilters): Promise<ActivityLogType[]> {
  const qs = buildActivityLogQueryString(filters);
  const res = await api.get<{ data: ActivityLogType[] }>(`/api/data/activityLogs/query?${qs}`);
  return res.data || [];
}

/** Angka ringkasan (total, per-kategori, daftar user/entity unik) tanpa mengunduh seluruh koleksi. */
export async function fetchActivityLogStats(): Promise<ActivityLogStats> {
  return api.get<ActivityLogStats>('/api/data/activityLogs/stats');
}

export interface ActivityLogPurgeResult {
  count: number;
  effectiveBefore: string;
  metaLog?: ActivityLogType;
}

/**
 * Satu-satunya cara sah menghapus activityLogs -- endpoint
 * POST /api/data/activityLogs/purge di server tetap memaksa ambang retensi
 * minimum (lihat AUDIT_LOG_MIN_RETENTION_DAYS di server/routes/data.ts)
 * berapa pun `before` yang dikirim di sini. dryRun:true hanya menghitung.
 */
export async function purgeActivityLogs(before: string, dryRun: boolean): Promise<ActivityLogPurgeResult> {
  return api.post<ActivityLogPurgeResult>('/api/data/activityLogs/purge', { before, dryRun });
}
