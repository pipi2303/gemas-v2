// Registri kartu modul untuk aplikasi jemaat (/jemaat/).
import { lazy, type ComponentType, type LazyExoticComponent } from 'react';
import { MODULE_METAS } from './registry.meta';

const JEMAAT_PARTS: Record<string, LazyExoticComponent<ComponentType>> = {
  'tautan-penting': lazy(() => import('./tautan-penting/jemaat')),
};

export const JEMAAT_WIDGETS = MODULE_METAS
  .filter(meta => meta.jemaatWidget && JEMAAT_PARTS[meta.id])
  .map(meta => ({ meta, Widget: JEMAAT_PARTS[meta.id] }));
