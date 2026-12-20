import type { RequestHandler } from 'express'
import { COLLECTION_PAGE } from './permissionCache.js'

// This worker serves one church. Only the lab gateway supplies package settings.
export const disabledPages = new Set<string>(process.env.GEMAS_LAB_SOCKET
  ? (process.env.GEMAS_DISABLED || '').split(',').filter(Boolean) : [])
export const enabled = (page:string) => !disabledPages.has(page)

const extra:Record<string,string[]> = {
  fiscalYearSettings:['finance-master-data'], marriages:['members','sacraments'],
  notifications:['announcements'], eventRegistrations:['events'], moduleFlags:['modules']
}
export function disabledCollections() {
  return Object.entries({...COLLECTION_PAGE,...extra})
    .filter(([,pages])=>pages.some(p=>!enabled(p))).map(([collection])=>collection)
}
export function blockedCollection(name:string) {
  if (!disabledPages.size) return false
  if (name.startsWith('mod:')) return !enabled('m-tautan-penting')
  return disabledCollections().some(c=>c.toLowerCase()===name.toLowerCase())
}
export const partialFinance = [...disabledPages].some(page=>page.startsWith('finance-'))

const routes:Record<string,string> = {
  backup:'backup', modules:'modules', permissions:'roles',
  letters:'letters-outgoing', 'outgoing-letters':'letters-outgoing', 'incoming-letters':'letters-incoming',
}
const v2:Record<string,string> = {
  members:'members',families:'families',sectors:'sectors','jemaat-sessions':'jemaat-sessions',
  'smtp-test':'smtp-settings','smtp-status':'smtp-settings',offerings:'offerings','qris-config':'qris-settings',
  'service-schedules':'worship-schedules','service-confirm':'worship-schedules',push:'push'
}
const portal:Record<string,string> = {
  wartas:'e-warta',events:'events','worship-schedules':'worship-schedules',
  'my-schedules':'worship-schedules',offerings:'offerings',push:'push'
}
const finance:Record<string,string> = {
  budgets:'finance-budget',transactions:'finance-transaction',gl:'finance-ledger',
  reconciliation:'finance-reconciliation','period-closing':'finance-period-closing',
  reports:'finance-reports',dashboard:'finance-dashboard','bank-adjustment-map':'finance-reconciliation',
  'asset-accounting-map':'assets','offering-deposit-map':'offerings','qris-codes':'qris-settings'
}
export function blockedPath(path:string) {
  if (!disabledPages.size) return false
  const [area,a,b,c,d]=path.toLowerCase().split('/').filter(Boolean)
  if(area==='backup' && a==='all') return true
  if(area==='data') return !!a && blockedCollection(a)
  if(area==='admin') return !enabled('members') || (a==='sync' && !enabled('families'))
  if(area==='v2') {
    if(a==='jemaat') return !enabled('portal') || !enabled(portal[b])
    return !enabled(v2[a])
  }
  if(area==='v1' && a==='finance') {
    if (!enabled('finance-master-data')) return true
    if (b==='asset-integration') return !enabled('assets') || !enabled('finance-ledger')
    if (b==='transactions') {
      if (c==='queue' || ['verify','approve','reject','post','reverse'].includes(d)) return !enabled('finance-approval')
      if (['deposit-preview','deposit-offerings'].includes(c) && !enabled('offerings')) return true
      if (c==='auto-ledger' && (!enabled('offerings') || !enabled('aid-distribution'))) return true
    }
    return !enabled(finance[b])
  }
  return !enabled(routes[area])
}
export const enforceFeatures:RequestHandler=(req,res,next)=>{
  if (!disabledPages.size) return next()
  let path
  try { path=decodeURIComponent(req.path) } catch { res.sendStatus(400); return }
  if (!blockedPath(path)) return next()
  res.status(403).json({code:'FEATURE_DISABLED',error:'Fitur belum tersedia. Hubungi pengelola GEMAS untuk mengubah paket atau akses gereja.'})
}
