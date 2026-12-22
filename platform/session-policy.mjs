export const absolute=120*60000
export const idle=30*60000
export const maxSessions=5
const background=new Set(['/soc','/monitor','/notifications','/resources'])
export function deadline(s){return Math.min(s.expires,s.lastActive+idle)}
export function touch(s,path,now){
  if(!s||now>=deadline(s))return false
  if(!background.has(path))s.lastActive=now
  return true
}
export function remember(sessions,key,session){
  const previous=[...sessions].filter(([,s])=>s.user===session.user)
  for(const [id] of previous.slice(0,Math.max(0,previous.length-maxSessions+1)))sessions.delete(id)
  sessions.set(key,session)
}
