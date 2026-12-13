// Registri modul untuk aplikasi pengurus. Menambah modul: satu baris di CLIENT_PARTS.
import { lazy, type ComponentType, type LazyExoticComponent } from 'react';
import { Link2, type LucideIcon } from 'lucide-react';
import { MODULE_METAS } from './registry.meta';
import type { ModuleMeta } from './types';
import { PAGE_MODULE, PAGE_LABEL } from '../src/lib/permissions';

interface ClientPart { Page: LazyExoticComponent<ComponentType>; icon: LucideIcon }

const CLIENT_PARTS: Record<string, ClientPart> = {
  'tautan-penting': { Page: lazy(() => import('./tautan-penting/client')), icon: Link2 },
};

export interface ClientModule extends ClientPart { meta: ModuleMeta }

export const CLIENT_MODULES: ClientModule[] = MODULE_METAS
  .filter(meta => CLIENT_PARTS[meta.id])
  .map(meta => ({ meta, ...CLIENT_PARTS[meta.id] }));

export function findClientModuleByPage(page: string): ClientModule | undefined {
  return CLIENT_MODULES.find(m => m.meta.page === page);
}

// Hak akses: halaman modul menumpang modul kasar yang sudah ada, dan punya
// label sendiri di editor Custom Role (Manajemen Hak Akses).
for (const { meta } of CLIENT_MODULES) {
  PAGE_MODULE[meta.page] = meta.permissionModule;
  PAGE_LABEL[meta.page] = meta.menu.label;
}
