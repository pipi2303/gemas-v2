import React, { useState, useEffect } from 'react';
import { useActivityLogQuery, fetchAllActivityLogsForExport, fetchActivityLogStats, purgeActivityLogs, ActivityLogStats } from '../hooks/useActivityLogQuery';
import { useApp } from '../context/AppContext';
import { Card } from './ui/card';
import { Badge } from './ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './ui/select';
import {
  Activity,
  UserPlus,
  Edit,
  Trash2,
  Users,
  Home,
  MapPin,
  Calendar,
  Heart,
  DollarSign,
  Package,
  Shield,
  Search,
  Download,
  AlertTriangle,
  FileSpreadsheet,
  FileText,
  Clock,
  User,
  Building,
  Key,
  Layers,
  ChevronDown,
  ChevronUp,
  SlidersHorizontal,
  Info,
  CheckCircle2,
  RefreshCw,
  ShieldAlert,
  ArrowRight,
  Mail
} from 'lucide-react';
import { ActivityLog as ActivityLogType, AuditDiffField } from '../types';
import { AUDIT_FIELD_LABELS } from '../lib/auditUtils';
import { AuditLog } from './AuditLog';
import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { toast } from 'sonner';
import { LVBody, LVRow, LVTable, useDismissOnOutside } from './ui/list-view';

export function ActivityLog() {
  const { currentUser, invalidateActivityLogsCache } = useApp();
  const [activeSection, setActiveSection] = useState<'all' | 'audit_log'>('all');
  const [filterDomain, setFilterDomain] = useState<string>('all');
  const [filterAction, setFilterAction] = useState<string>('all');
  const [filterSeverity, setFilterSeverity] = useState<string>('all');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [selectedUser, setSelectedUser] = useState<string>('all');
  const [expandedLogId, setExpandedLogId] = useState<string | null>(null);
  useDismissOnOutside(!!expandedLogId, `[data-lv-section="activity-${expandedLogId}"]`, () => setExpandedLogId(null));
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 20;
  const [statsData, setStatsData] = useState<ActivityLogStats | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [purgeVersion, setPurgeVersion] = useState(0);
  const [showPurgePanel, setShowPurgePanel] = useState(false);
  const [purgePreset, setPurgePreset] = useState<'365' | '730' | '1825' | 'custom'>('365');
  const [purgeCustomDate, setPurgeCustomDate] = useState('');
  const [purgePreview, setPurgePreview] = useState<{ count: number; effectiveBefore: string } | null>(null);
  const [isPreviewingPurge, setIsPreviewingPurge] = useState(false);
  const [isPurging, setIsPurging] = useState(false);

  // Perf fix (2026-09-20): angka ringkasan (badge/kartu KPI) diambil sekali
  // lewat endpoint stats khusus, bukan dihitung dari seluruh koleksi di browser.
  useEffect(() => {
    fetchActivityLogStats().then(setStatsData).catch(() => {});
  }, []);

  // Filter berubah -> selalu kembali ke halaman 1.
  useEffect(() => {
    setPage(1);
  }, [filterDomain, filterAction, filterSeverity, selectedUser, searchTerm]);

  const queryFilters = {
    domain: filterDomain,
    action: filterAction,
    severity: filterSeverity,
    userId: selectedUser,
    search: searchTerm,
  };
  const { data: filteredLogs, total: filteredTotal, totalPages, loading: logsLoading, refetch: refetchLogs } = useActivityLogQuery(queryFilters, page, PAGE_SIZE);

  // Ambang retensi minimum untuk purge (HARUS sama dengan
  // AUDIT_LOG_MIN_RETENTION_DAYS di server/routes/data.ts) -- server akan
  // selalu menolak menghapus log yang lebih baru dari ini, berapa pun
  // tanggal yang dikirim dari sini, jadi label ini murni informasi UI.
  const PURGE_MIN_RETENTION_LABEL = '1 tahun';

  const getPurgeBeforeDate = (): string | null => {
    if (purgePreset === 'custom') {
      if (!purgeCustomDate) return null;
      return new Date(purgeCustomDate).toISOString();
    }
    const days = parseInt(purgePreset, 10);
    return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  };

  const handlePurgePreview = async () => {
    const before = getPurgeBeforeDate();
    if (!before) {
      toast.error('Pilih tanggal batas terlebih dahulu');
      return;
    }
    try {
      setIsPreviewingPurge(true);
      const result = await purgeActivityLogs(before, true);
      setPurgePreview(result);
    } catch (err: any) {
      toast.error(err?.message || 'Gagal memuat pratinjau pembersihan');
    } finally {
      setIsPreviewingPurge(false);
    }
  };

  const handlePurgeExecute = async () => {
    if (!purgePreview || purgePreview.count === 0) return;
    const beforeLabel = new Date(purgePreview.effectiveBefore).toLocaleDateString('id-ID');
    const ok = window.confirm(
      `Anda akan menghapus PERMANEN ${purgePreview.count} log aktivitas sebelum ${beforeLabel}. Tindakan ini TIDAK BISA dibatalkan. Lanjutkan?`
    );
    if (!ok) return;
    try {
      setIsPurging(true);
      const result = await purgeActivityLogs(purgePreview.effectiveBefore, false);
      toast.success(`${result.count} log aktivitas berhasil dihapus`);
      setPurgePreview(null);
      setPurgeVersion(v => v + 1);
      refetchLogs();
      invalidateActivityLogsCache();
      fetchActivityLogStats().then(setStatsData).catch(() => {});
    } catch (err: any) {
      toast.error(err?.message || 'Gagal membersihkan log aktivitas');
    } finally {
      setIsPurging(false);
    }
  };

  // Extract unique users
  const uniqueUsers = statsData?.uniqueUsers || [];

  // Summary Metrics (dari endpoint stats -- lihat useEffect fetchActivityLogStats di atas)
  const stats = {
    total: statsData?.total ?? 0,
    sensitiveCount: statsData?.sensitiveCount ?? 0,
    memberOps: statsData?.memberOps ?? 0,
    financialOps: statsData?.financialOps ?? 0,
    assetOps: statsData?.assetOps ?? 0,
  };

  const criticalLogsCount = statsData?.criticalTotal ?? 0;

  const getActionIcon = (action: string) => {
    switch (action) {
      case 'Menambahkan':
        return <UserPlus className="w-4 h-4 text-emerald-600" />;
      case 'Mengubah':
        return <Edit className="w-4 h-4 text-[#144f6b]" />;
      case 'Menghapus':
        return <Trash2 className="w-4 h-4 text-rose-600" />;
      default:
        return <Activity className="w-4 h-4 text-slate-600" />;
    }
  };

  const getEntityIcon = (entityType: string, domain?: string) => {
    if (domain === 'Financial' || ['FinancialRecord', 'PettyCash', 'PcTopUp', 'Offering', 'BankAccount', 'Budget', 'Liability'].includes(entityType)) {
      return <DollarSign className="w-4 h-4 text-emerald-600" />;
    }
    if (domain === 'Asset' || ['ChurchAsset', 'AssetMaintenance', 'AssetLoan', 'RoomBooking', 'BuildingProject'].includes(entityType)) {
      return <Package className="w-4 h-4 text-amber-600" />;
    }
    if (domain === 'Correspondence' || ['OutgoingLetter', 'OutgoingLetterAttachment', 'IncomingLetter', 'IncomingLetterAttachment', 'OrgLetterhead', 'LetterTemplate', 'LetterNumberFormat', 'SignatureAsset'].includes(entityType)) {
      return <Mail className="w-4 h-4 text-cyan-600" />;
    }
    switch (entityType) {
      case 'Member':
        return <Users className="w-4 h-4 text-sky-600" />;
      case 'Family':
        return <Home className="w-4 h-4 text-blue-600" />;
      case 'Sector':
        return <MapPin className="w-4 h-4 text-teal-600" />;
      case 'User':
        return <Key className="w-4 h-4 text-purple-600" />;
      case 'Ministry':
        return <Heart className="w-4 h-4 text-pink-600" />;
      case 'Event':
        return <Calendar className="w-4 h-4 text-orange-600" />;
      default:
        return <Layers className="w-4 h-4 text-slate-600" />;
    }
  };

  const getSeverityBadge = (severity?: string) => {
    if (severity === 'critical') {
      return <Badge className="bg-rose-100 text-rose-800 border-rose-200 text-[10px] font-bold">Kritis</Badge>;
    }
    if (severity === 'sensitive') {
      return <Badge className="bg-amber-100 text-amber-800 border-amber-200 text-[10px] font-bold">Sensitif</Badge>;
    }
    return <Badge variant="outline" className="text-slate-600 text-[10px]">Standar</Badge>;
  };

  const getDomainBadge = (log: ActivityLogType) => {
    const dom = log.domain || (['Member', 'Family', 'Sector'].includes(log.entityType) ? 'Member' : ['FinancialRecord', 'PettyCash', 'Offering'].includes(log.entityType) ? 'Financial' : ['ChurchAsset'].includes(log.entityType) ? 'Asset' : 'System');
    const colorMap: Record<string, string> = {
      Member: 'bg-sky-50 text-sky-700 border-sky-200',
      Financial: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      Asset: 'bg-amber-50 text-amber-700 border-amber-200',
      System: 'bg-purple-50 text-purple-700 border-purple-200',
      Correspondence: 'bg-cyan-50 text-cyan-700 border-cyan-200',
      Service: 'bg-rose-50 text-rose-700 border-rose-200',
      Worship: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    };
    return (
      <span className={`px-2 py-0.5 rounded text-[10.5px] font-semibold border ${colorMap[dom] || 'bg-slate-50 text-slate-700 border-slate-200'}`}>
        {dom === 'Member' ? 'Sensus / Jemaat' : dom === 'Financial' ? 'Keuangan' : dom === 'Asset' ? 'Aset & Inventaris' : dom === 'Correspondence' ? 'Surat Menyurat' : dom}
      </span>
    );
  };

  const formatTimestamp = (timestamp: string) => {
    const date = new Date(timestamp);
    return date.toLocaleDateString('id-ID', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  };

  // Export to Excel
  const exportToExcel = async () => {
    let exportRows: ActivityLogType[];
    try {
      setIsExporting(true);
      exportRows = await fetchAllActivityLogsForExport(queryFilters);
    } catch (err: any) {
      toast.error(err?.message || 'Gagal mengambil data untuk diekspor');
      setIsExporting(false);
      return;
    }
    setIsExporting(false);
    const dataToExport = exportRows.map((l, i) => ({
      No: i + 1,
      Waktu: formatTimestamp(l.timestamp),
      Pengguna: l.userName,
      Peran: l.userRole || 'User',
      Aksi: l.action,
      Domain: l.domain || 'Lainnya',
      Entitas: l.entityType,
      'Nama Objek': l.entityName,
      Tingkat: l.severity || 'normal',
      Keterangan: l.details || '',
      'IP Address': l.ipAddress || '—',
    }));

    const ws = XLSX.utils.json_to_sheet(dataToExport);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Audit Trail');
    XLSX.writeFile(wb, `Audit_Trail_GPIB_${new Date().toISOString().slice(0, 10)}.xlsx`);
    toast.success('Audit trail berhasil diekspor ke Excel!');
  };

  // Export to PDF
  const exportToPDF = async () => {
    let exportRows: ActivityLogType[];
    try {
      setIsExporting(true);
      exportRows = await fetchAllActivityLogsForExport(queryFilters);
    } catch (err: any) {
      toast.error(err?.message || 'Gagal mengambil data untuk diekspor');
      setIsExporting(false);
      return;
    }
    setIsExporting(false);
    const doc = new jsPDF('landscape');
    doc.setFontSize(16);
    doc.text('GPIB Jemaat — Laporan Audit Trail & Akuntabilitas Data', 14, 15);
    doc.setFontSize(9);
    doc.text(`Dicetak pada: ${new Date().toLocaleString('id-ID')} | Total entri: ${exportRows.length}`, 14, 22);

    const rows = exportRows.map((l, idx) => [
      idx + 1,
      formatTimestamp(l.timestamp),
      `${l.userName} (${l.userRole || 'User'})`,
      l.action,
      l.domain || l.entityType,
      l.entityName,
      l.severity || 'normal',
      l.details || '—',
    ]);

    autoTable(doc, {
      startY: 26,
      head: [['No', 'Waktu', 'Pengguna / Peran', 'Aksi', 'Domain', 'Nama Objek Data', 'Tingkat', 'Detail Perubahan']],
      body: rows,
      theme: 'grid',
      headStyles: { fillColor: [15, 45, 65] },
      styles: { fontSize: 8 },
    });

    doc.save(`Laporan_Audit_Trail_${new Date().toISOString().slice(0, 10)}.pdf`);
    toast.success('Laporan audit berhasil diekspor ke PDF!');
  };

  return (
    <div className="space-y-6">
      {logsLoading && (
        <div className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-500">
          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
          Memuat log aktivitas...
        </div>
      )}

      {/* Navigation Section Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
        <button
          onClick={() => setActiveSection('all')}
          className={`flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-xl transition-all ${
            activeSection === 'all'
              ? 'bg-[#0f2d41] text-white shadow-xs'
              : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200'
          }`}
        >
          <Activity className="w-3.5 h-3.5" />
          <span>Log Aktivitas Sistem</span>
          <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${activeSection === 'all' ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'}`}>
            {stats.total}
          </span>
        </button>

        <button
          onClick={() => setActiveSection('audit_log')}
          className={`flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-xl transition-all ${
            activeSection === 'audit_log'
              ? 'bg-rose-950 text-white shadow-xs'
              : 'bg-white text-rose-800 hover:bg-rose-50 border border-rose-200'
          }`}
        >
          <ShieldAlert className="w-3.5 h-3.5 text-rose-400" />
          <span>Audit Log Perubahan Kritis</span>
          <span className={`px-2 py-0.2 rounded-full text-[10px] font-bold ${activeSection === 'audit_log' ? 'bg-rose-800 text-rose-100' : 'bg-rose-100 text-rose-800 border border-rose-200'}`}>
            {criticalLogsCount}
          </span>
        </button>
      </div>

      {currentUser?.role === 'Admin' && (
        <Card className="p-4 border-amber-200 bg-amber-50/40 shadow-sm">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2">
              <Trash2 className="w-4 h-4 text-amber-700" />
              <span className="text-sm font-bold text-amber-900">Retensi & Pembersihan Log</span>
            </div>
            <button
              onClick={() => setShowPurgePanel(v => !v)}
              className="text-xs font-semibold text-amber-800 hover:underline"
            >
              {showPurgePanel ? 'Tutup' : 'Buka'}
            </button>
          </div>
          <p className="text-xs text-amber-700/90 mt-1.5">
            Log aktivitas tidak bisa dihapus satu per satu (append-only demi integritas audit). Yang tersedia hanya pembersihan retensi: menghapus permanen log yang sudah lebih tua dari {PURGE_MIN_RETENTION_LABEL} — log yang lebih baru dari itu tidak akan pernah bisa dihapus lewat sini, berapa pun periode yang dipilih. Sebaiknya ekspor Excel/PDF dari tab ini dulu sebelum menghapus.
          </p>

          {showPurgePanel && (
            <div className="mt-3 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                {[
                  { v: '365', l: 'Lebih dari 1 tahun' },
                  { v: '730', l: 'Lebih dari 2 tahun' },
                  { v: '1825', l: 'Lebih dari 5 tahun' },
                  { v: 'custom', l: 'Tanggal khusus' },
                ].map(opt => (
                  <button
                    key={opt.v}
                    onClick={() => { setPurgePreset(opt.v as '365' | '730' | '1825' | 'custom'); setPurgePreview(null); }}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg border ${
                      purgePreset === opt.v
                        ? 'bg-amber-600 text-white border-amber-600'
                        : 'bg-white text-amber-800 border-amber-200 hover:bg-amber-50'
                    }`}
                  >
                    {opt.l}
                  </button>
                ))}
              </div>

              {purgePreset === 'custom' && (
                <input
                  type="date"
                  value={purgeCustomDate}
                  onChange={e => { setPurgeCustomDate(e.target.value); setPurgePreview(null); }}
                  className="px-3 py-1.5 text-xs border border-amber-300 rounded-lg"
                />
              )}

              <div className="flex flex-wrap items-center gap-3">
                <button
                  onClick={handlePurgePreview}
                  disabled={isPreviewingPurge || (purgePreset === 'custom' && !purgeCustomDate)}
                  className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-amber-300 bg-white text-amber-800 hover:bg-amber-50 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isPreviewingPurge ? 'Menghitung...' : 'Pratinjau'}
                </button>

                {purgePreview && (
                  <span className="text-xs text-amber-900">
                    {purgePreview.count > 0 ? (
                      <>Akan menghapus <strong>{purgePreview.count}</strong> log sebelum {new Date(purgePreview.effectiveBefore).toLocaleDateString('id-ID')}</>
                    ) : (
                      'Tidak ada log yang memenuhi kriteria (semua masih dalam masa retensi minimum)'
                    )}
                  </span>
                )}
              </div>

              {purgePreview && purgePreview.count > 0 && (
                <button
                  onClick={handlePurgeExecute}
                  disabled={isPurging}
                  className="px-3 py-1.5 text-xs font-bold rounded-lg bg-rose-700 text-white hover:bg-rose-800 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isPurging ? 'Menghapus...' : `Hapus ${purgePreview.count} Log Ini Sekarang`}
                </button>
              )}
            </div>
          )}
        </Card>
      )}

      {activeSection === 'audit_log' ? (
        <AuditLog key={purgeVersion} onViewAll={() => setActiveSection('all')} />
      ) : (
        <>
          {/* Critical Audit Notification Banner inside General Log */}
          <div className="p-4 rounded-xl bg-gradient-to-r from-rose-950 via-rose-900 to-slate-900 text-white shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-white/10 flex items-center justify-center flex-shrink-0 text-rose-300">
                <ShieldAlert className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h4 className="text-sm font-bold text-white">Bagian Audit Log Kritis Terintegrasi</h4>
                  <span className="px-2 py-0.2 rounded-full text-[10px] font-bold bg-rose-500/30 text-rose-200 border border-rose-400/30">
                    {criticalLogsCount} Peristiwa Kritis
                  </span>
                </div>
                <p className="text-xs text-rose-200/80 mt-0.5">
                  Memantau khusus perubahan peran pengguna (user role updates), hak akses modul, dan penghapusan data (data deletions).
                </p>
              </div>
            </div>
            <button
              onClick={() => setActiveSection('audit_log')}
              className="flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-bold text-rose-950 bg-white hover:bg-rose-50 rounded-xl transition-all shadow-xs flex-shrink-0"
            >
              <span>Lihat Audit Log Kritis</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Header */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl flex items-center justify-center" style={{ background: '#0f2d41' }}>
              <Shield className="w-5 h-5 text-[#f0ede5]" />
            </div>
            <div>
              <h2 className="text-xl font-bold text-slate-900">Audit Trail & Jejak Modifikasi Data</h2>
              <p className="text-xs text-slate-500">
                Pencatatan otomatis seluruh operasi sensitif (Jemaat, Keuangan, Aset) untuk transparansi dan akuntabilitas
              </p>
            </div>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex items-center gap-2">
          <button
            onClick={exportToExcel}
            disabled={isExporting}
            className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-xl transition-colors shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Ekspor Excel
          </button>
          <button
            onClick={exportToPDF}
            disabled={isExporting}
            className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#144f6b] bg-[#f0ede5] hover:bg-[#e4dfd3] border border-[#144f6b]/20 rounded-xl transition-colors shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <FileText className="w-3.5 h-3.5" />
            Ekspor PDF
          </button>
        </div>
      </div>

      {/* Metrics Card Overview */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <div className="p-4 rounded-xl bg-white border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">Total Log Tercatat</span>
            <Activity className="w-4 h-4 text-slate-400" />
          </div>
          <p className="text-2xl font-bold text-slate-900 mt-2">{stats.total}</p>
          <span className="text-[10px] text-slate-400">Seluruh modul sistem</span>
        </div>

        <div className="p-4 rounded-xl bg-sky-50/50 border border-sky-100 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-sky-800">Operasi Jemaat</span>
            <Users className="w-4 h-4 text-sky-600" />
          </div>
          <p className="text-2xl font-bold text-sky-950 mt-2">{stats.memberOps}</p>
          <span className="text-[10px] text-sky-600">Sensus, KK, Sakramen, Atestasi</span>
        </div>

        <div className="p-4 rounded-xl bg-emerald-50/50 border border-emerald-100 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-emerald-800">Operasi Keuangan</span>
            <DollarSign className="w-4 h-4 text-emerald-600" />
          </div>
          <p className="text-2xl font-bold text-emerald-950 mt-2">{stats.financialOps}</p>
          <span className="text-[10px] text-emerald-600">Kas, Persembahan, Rekening</span>
        </div>

        <div className="p-4 rounded-xl bg-amber-50/50 border border-amber-100 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-amber-800">Operasi Aset & Barang</span>
            <Package className="w-4 h-4 text-amber-600" />
          </div>
          <p className="text-2xl font-bold text-amber-950 mt-2">{stats.assetOps}</p>
          <span className="text-[10px] text-amber-600">Inventaris & Pemeliharaan</span>
        </div>

        <div className="p-4 rounded-xl bg-rose-50/50 border border-rose-100 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-rose-800">Aktivitas Sensitif</span>
            <AlertTriangle className="w-4 h-4 text-rose-600" />
          </div>
          <p className="text-2xl font-bold text-rose-950 mt-2">{stats.sensitiveCount}</p>
          <span className="text-[10px] text-rose-600">Penghapusan & Nominal Besar</span>
        </div>
      </div>

      {/* Filter Toolbar */}
      <Card className="p-4 shadow-sm border-slate-200">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {/* Keyword Search */}
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
            <input
              type="text"
              placeholder="Cari user, nama objek, detail..."
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-400 bg-white"
            />
          </div>

          {/* Domain Filter */}
          <div>
            <Select value={filterDomain} onValueChange={setFilterDomain}>
              <SelectTrigger className="text-xs h-9">
                <SelectValue placeholder="Domain Modul" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Semua Domain Modul</SelectItem>
                <SelectItem value="Member">Sensus / Database Jemaat</SelectItem>
                <SelectItem value="Financial">Keuangan & Perbendaharaan</SelectItem>
                <SelectItem value="Asset">Aset & Inventaris Gereja</SelectItem>
                <SelectItem value="Worship">Ibadah & Pelayanan</SelectItem>
                <SelectItem value="Service">Diakonia & Komunikasi</SelectItem>
                <SelectItem value="System">Pengguna & Konfigurasi</SelectItem>
                <SelectItem value="Correspondence">Surat Menyurat</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {/* Action Filter */}
          <div>
            <Select value={filterAction} onValueChange={setFilterAction}>
              <SelectTrigger className="text-xs h-9">
                <SelectValue placeholder="Jenis Aksi" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Semua Aksi</SelectItem>
                <SelectItem value="Menambahkan">Menambahkan</SelectItem>
                <SelectItem value="Mengubah">Mengubah</SelectItem>
                <SelectItem value="Menghapus">Menghapus</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {/* User Filter */}
          <div>
            <Select value={selectedUser} onValueChange={setSelectedUser}>
              <SelectTrigger className="text-xs h-9">
                <SelectValue placeholder="Filter Pengguna" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Semua Pengguna</SelectItem>
                {uniqueUsers.map(u => (
                  <SelectItem key={u.id} value={u.id}>{u.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Severity Filter */}
          <div>
            <Select value={filterSeverity} onValueChange={setFilterSeverity}>
              <SelectTrigger className="text-xs h-9">
                <SelectValue placeholder="Tingkat Sensitivitas" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Semua Tingkat Sensitivitas</SelectItem>
                <SelectItem value="normal">Standar (Operasi Biasa)</SelectItem>
                <SelectItem value="sensitive">Sensitif (Modifikasi Penting)</SelectItem>
                <SelectItem value="critical">Kritis (Hapus / Nominal Besar)</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      </Card>

      {/* Audit Log Timeline Table & Cards */}
      <Card className="p-0 overflow-hidden shadow-sm border-slate-200">
        <div className="p-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="w-4 h-4 text-slate-500" />
            <span className="text-xs font-bold text-slate-700">Daftar Rekaman Audit ({filteredTotal})</span>
          </div>
          <span className="text-[11px] text-slate-500">Klik baris entri untuk melihat rincian sebelum & sesudah</span>
        </div>

        {!logsLoading && filteredTotal === 0 ? (
          <div className="text-center py-12 px-4">
            <Info className="w-8 h-8 text-slate-300 mx-auto mb-2" />
            <p className="text-sm font-semibold text-slate-700">Tidak ada catatan audit yang cocok</p>
            <p className="text-xs text-slate-400 mt-1">Coba sesuaikan kata kunci atau filter pencarian Anda</p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredLogs.map(log => {
              const isExpanded = expandedLogId === log.id;
              const hasDiff = log.diff && log.diff.length > 0;
              const hasStates = Boolean(log.beforeState || log.afterState);

              return (
                <div
                  data-lv-section={`activity-${log.id}`}
                  data-lv-active={isExpanded ? '' : undefined}
                  key={log.id}
                  className={`transition-colors ${isExpanded ? 'bg-slate-50/80' : 'hover:bg-slate-50/40'}`}
                >
                  <div
                    onClick={() => setExpandedLogId(isExpanded ? null : log.id)}
                    className="p-4 cursor-pointer flex flex-col md:flex-row md:items-center justify-between gap-3"
                  >
                    {/* Left details */}
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <div className="w-9 h-9 rounded-xl flex items-center justify-center bg-white border border-slate-200 shadow-2xs flex-shrink-0 mt-0.5">
                        {getActionIcon(log.action)}
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2 mb-1">
                          <span className="text-xs font-bold text-slate-900">{log.userName}</span>
                          {log.userRole && (
                            <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                              {log.userRole}
                            </span>
                          )}
                          <Badge
                            className={`text-[10px] font-semibold px-2 py-0.2 ${
                              log.action === 'Menambahkan'
                                ? 'bg-emerald-100 text-emerald-800'
                                : log.action === 'Mengubah'
                                ? 'bg-[#f0ede5] text-[#144f6b]'
                                : log.action === 'Menghapus'
                                ? 'bg-rose-100 text-rose-800'
                                : 'bg-slate-100 text-slate-700'
                            }`}
                          >
                            {log.action}
                          </Badge>
                          {getDomainBadge(log)}
                          {getSeverityBadge(log.severity)}
                        </div>

                        <div className="flex items-center gap-1.5 text-xs text-slate-700 font-medium">
                          {getEntityIcon(log.entityType, log.domain)}
                          <span className="text-slate-500 font-normal">{log.entityType}:</span>
                          <span className="font-semibold text-slate-900 truncate max-w-md">{log.entityName}</span>
                        </div>

                        {log.details && (
                          <p className="text-xs text-slate-500 mt-1 line-clamp-1">{log.details}</p>
                        )}
                      </div>
                    </div>

                    {/* Right timestamp & expand indicator */}
                    <div className="flex items-center justify-between md:justify-end gap-3 flex-shrink-0 text-right">
                      <div className="flex flex-col items-start md:items-end">
                        <div className="flex items-center gap-1 text-xs font-medium text-slate-600">
                          <Clock className="w-3 h-3 text-slate-400" />
                          <span>{formatTimestamp(log.timestamp)}</span>
                        </div>
                        {log.ipAddress && (
                          <span className="text-[10px] text-slate-400">IP: {log.ipAddress}</span>
                        )}
                      </div>
                      <button className="p-1 rounded-lg hover:bg-slate-200 text-slate-400 transition-colors">
                        {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {/* Expanded Detail Panel (Deep Inspection & Diff View) */}
                  {isExpanded && (
                    <div className="px-6 pb-6 pt-2 border-t border-slate-200/60 bg-white mx-4 my-2 rounded-xl border">
                      <div className="mb-3 flex items-center justify-between">
                        <h4 className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                          <Info className="w-3.5 h-3.5 text-[#144f6b]" />
                          Rincian & Jejak Perubahan (Audit Inspection)
                        </h4>
                        <span className="text-[10px] text-slate-400">ID Entitas: {log.entityId}</span>
                      </div>

                      {/* Field Differences Table if any */}
                      {hasDiff ? (
                        <div className="space-y-2 mb-4">
                          <p className="text-[11px] font-semibold text-slate-600">Atribut yang Diubah:</p>
                          <div className="rounded-lg border border-slate-200 overflow-hidden text-xs">
                            <LVTable className="w-full text-left">
                              <thead className="bg-slate-50 border-b border-slate-200 text-[10.5px] font-semibold text-slate-600">
                                <LVRow>
                                  <th className="p-2.5">Nama Atribut</th>
                                  <th className="p-2.5 bg-rose-50/50 text-rose-800">Nilai Sebelum (Lama)</th>
                                  <th className="p-2.5 bg-emerald-50/50 text-emerald-800">Nilai Sesudah (Baru)</th>
                                </LVRow>
                              </thead>
                              <LVBody className="divide-y divide-slate-100">
                                {log.diff!.map((d, i) => (
                                  <LVRow key={i} className="hover:bg-slate-50/50">
                                    <td className="p-2.5 font-medium text-slate-800">{d.label || AUDIT_FIELD_LABELS[d.field] || d.field}</td>
                                    <td className="p-2.5 font-mono text-[11px] text-rose-700 bg-rose-50/30">
                                      {d.oldValue !== undefined && d.oldValue !== null && d.oldValue !== '' ? String(d.oldValue) : '— (Kosong)'}
                                    </td>
                                    <td className="p-2.5 font-mono text-[11px] text-emerald-700 bg-emerald-50/30">
                                      {d.newValue !== undefined && d.newValue !== null && d.newValue !== '' ? String(d.newValue) : '— (Dikosongkan)'}
                                    </td>
                                  </LVRow>
                                ))}
                              </LVBody>
                            </LVTable>
                          </div>
                        </div>
                      ) : (
                        <div className="p-3 bg-slate-50 rounded-lg text-xs text-slate-600 mb-3">
                          <p className="font-medium text-slate-800">Informasi Operasi:</p>
                          <p className="text-slate-600 mt-0.5">{log.details || 'Operasi tercatat pada database.'}</p>
                        </div>
                      )}

                      {/* Snapshot Before/After JSON inspection for Administrators */}
                      {hasStates && (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-3">
                          {log.beforeState && (
                            <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/70">
                              <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">State Sebelum Perubahan</p>
                              <pre className="text-[10.5px] font-mono text-slate-700 overflow-x-auto max-h-40 bg-white p-2 rounded border border-slate-200">
                                {JSON.stringify(log.beforeState, null, 2)}
                              </pre>
                            </div>
                          )}
                          {log.afterState && (
                            <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/70">
                              <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">State Setelah Perubahan</p>
                              <pre className="text-[10.5px] font-mono text-slate-700 overflow-x-auto max-h-40 bg-white p-2 rounded border border-slate-200">
                                {JSON.stringify(log.afterState, null, 2)}
                              </pre>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Pagination Controls */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between px-1">
          <span className="text-[11px] text-slate-500">
            Halaman {page} dari {totalPages} &middot; {filteredTotal} rekaman
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setPage(p => Math.max(1, p - 1))}
              disabled={page <= 1}
              className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 bg-white text-slate-700 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-slate-50"
            >
              Sebelumnya
            </button>
            <button
              onClick={() => setPage(p => Math.min(totalPages, p + 1))}
              disabled={page >= totalPages}
              className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 bg-white text-slate-700 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-slate-50"
            >
              Berikutnya
            </button>
          </div>
        </div>
      )}
      </>
      )}
    </div>
  );
}
