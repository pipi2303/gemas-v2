// Koleksi modul keuangan KLASIK ("Keuangan & Persembahan" / ChurchFinanceHub) yang
// sudah dipensiunkan. UI-nya sudah dihapus, server menolak tulis, dan datanya
// diarsipkan lalu dihapus lewat scripts/archive-legacy-finance.mjs. Seluruh
// pembukuan sekarang lewat Finance Add-on (skema relasional `finance`).
//
// Konstanta ini dipakai bersama oleh:
//  - server/routes/data.ts   -> tolak POST/PUT/DELETE ke koleksi ini
//  - server/routes/backup.ts -> lewati koleksi ini saat restore backup lama,
//                               supaya data yang sudah dipensiunkan tidak hidup lagi
export const LEGACY_FINANCE_COLLECTIONS = [
  'financialRecords', 'bankAccounts', 'budgets', 'pettyCash', 'liabilities',
  'financialCategories', 'pettyCashTopUps', 'buildingProjects', 'financeDocuments',
  // Dua nama lama yang masih tercatat di peta hak akses lama, ikut dipensiunkan.
  'financialTransactions', 'pettyAccounts',
] as const;

const LEGACY_SET = new Set<string>(LEGACY_FINANCE_COLLECTIONS);

export function isLegacyFinanceCollection(collection: string): boolean {
  return LEGACY_SET.has(collection);
}
