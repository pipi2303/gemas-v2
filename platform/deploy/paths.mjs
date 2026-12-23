// The public edge is the only source of the authority. Never infer a tenant
// from a client header, query parameter or shared "last tenant" cookie.
export function resolvePath(url){
 const path=url.split('?')[0]
 if(!path.startsWith('/')||path.includes('//')||/[\\\x00-\x1f]/.test(path)||/(?:^|\/)\.{1,2}(?:\/|$)/.test(path)||/%(?:2f|5c|2e|00)/i.test(path))return null
 if(!/^\/g(?:\/|$)/i.test(path))return {slug:'admin',url}
 const match=/^\/g\/([a-z][a-z0-9-]{0,30}[a-z0-9])(?:\/|$)/.exec(path)
 if(!match||match[1]==='admin')return null
 const slug=match[1],prefix='/g/'+slug
 return {slug,prefix,url:(path===prefix?'/':'')+url.slice(prefix.length)}
}
export function tenantCookies(cookies,prefix){
 return cookies.map(cookie=>{
  const [pair,...attrs]=cookie.split(/;\s*/)
  const path=attrs.find(a=>/^path=/i.test(a))?.slice(5)||'/'
  // writeHead may pass upstream cookies through the setHeader hook again.
  const scoped=path===prefix||path.startsWith(prefix+'/')?path:prefix+path
  return [pair.replace(/^__Host-/,'__Secure-'),...attrs.filter(a=>!/^(domain|path|samesite)=/i.test(a)),
    'Path='+scoped,'SameSite=Lax'].join('; ')
 })
}
