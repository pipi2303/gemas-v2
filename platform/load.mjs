import http from 'node:http'
const agent=new http.Agent({keepAlive:true,maxSockets:6})
function read(){
  const start=performance.now()
  return new Promise((resolve,reject)=>{
    const req=http.get({host:'127.0.0.1',port:3195,agent,path:'/api/identity',headers:{host:'admin.localhost:3195'},
      signal:AbortSignal.timeout(5000)},res=>{
      res.on('error',reject)
      res.resume()
      res.once('end',()=>res.statusCode===200?resolve(performance.now()-start):reject(Error('HTTP '+res.statusCode)))
    })
    req.on('error',reject)
  })
}
try{
  await read()
  for(const concurrency of [1,3,6]){
    const times=[]
    const start=performance.now()
    await Promise.all(Array.from({length:concurrency},async()=>{
      for(let i=0;i<60/concurrency;i++)times.push(await read())
    }))
    times.sort((a,b)=>a-b)
    console.log(JSON.stringify({concurrency,requests:times.length,p50ms:+times[29].toFixed(2),
      p95ms:+times[56].toFixed(2),rps:Math.round(times.length*1000/(performance.now()-start))}))
  }
}finally{agent.destroy()}
