import type { ServerModulePart } from './server-types.js';
import { MODULE_METAS } from './registry.meta.js';
import tautanPenting from './tautan-penting/server.js';

const PARTS: Record<string, ServerModulePart> = {
  'tautan-penting': tautanPenting,
};

export const SERVER_MODULES = MODULE_METAS.map(meta => ({ meta, part: PARTS[meta.id] ?? {} }));
