import {setTimeout as pause} from 'node:timers/promises'

export function transientRead(error){
 return ['ECONNRESET','ETIMEDOUT','ECONNREFUSED','57P03','08006'].includes(error?.code) ||
   /^(timeout exceeded when trying to connect|Connection terminated (unexpectedly|due to connection timeout))$/i.test(error?.message||'')
}

// Only for a single read-only lookup, before forwarding a request to a tenant.
export async function lookupTenant(pool,sql,params,aborted){
 for(let attempt=0;;attempt++){
  try{return (await pool.query(sql,params)).rows[0]}
  catch(error){
   if(!transientRead(error)||aborted())throw error
   if(attempt)throw Object.assign(new Error('Registry unavailable'),{registryUnavailable:true})
   await pause(100+Math.random()*150)
   if(aborted())throw error
  }
 }
}
