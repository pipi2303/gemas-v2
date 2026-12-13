import { defineModuleMeta } from '../types';

/** Modul contoh (kelompok A): daftar tautan penting gereja -- livestream,
 *  formulir, dokumen -- dikelola pengurus, tampil juga di aplikasi jemaat. */
export default defineModuleMeta({
  id: 'tautan-penting',
  name: 'Tautan Penting',
  description: 'Daftar tautan livestream, formulir, dan dokumen untuk jemaat. Tampil juga di aplikasi jemaat.',
  version: '1.0.0',
  group: 'A',
  requires: ['postgres'],
  defaultEnabled: false,
  page: 'm-tautan-penting',
  menu: { section: 'peribadahan', label: 'Tautan Penting' },
  permissionModule: 'Peribadahan & Kegiatan',
  permissionKey: 'mod:tautan-penting',
  jemaatWidget: true,
});
