const $=id=>document.getElementById(id)
const node=(tag,cls,text='')=>Object.assign(document.createElement(tag),{className:cls,textContent:text})
const svgNS='http://www.w3.org/2000/svg'
function svg(tag,attrs) {
  const el=document.createElementNS(svgNS,tag)
  for(const [key,value] of Object.entries(attrs)) el.setAttribute(key,value)
  return el
}
export function icon(id) {
  const el=svg('svg',{class:'icon','aria-hidden':true,viewBox:'0 0 24 24'})
  el.append(svg('use',{href:'/icons.svg#'+id}))
  return el
}
const date=(value,options)=>new Date(value).toLocaleString('id-ID',{timeZone:'Asia/Jakarta',...options})
const rupiah=n=>'Rp'+n.toLocaleString('id-ID')
let source,selected,keepPeriod
function points(){
  const {tenants,months,now}=source
  if($('cash').getAttribute('aria-pressed')==='true') return months.map(({month,revenue})=>{
    const time=month+'-01T00:00:00Z'
    return {label:date(time,{month:'short'}),full:date(time,{month:'long',year:'numeric'}),value:revenue}
  })
  const period=Number($('period').value)
  const stamps=tenants.map(t=>Date.parse(t.created_at)).sort((a,b)=>a-b)
  const count=period===2?13:period===180?6:period
  let total=0
  const wib=new Date(now+7*3600000)
  return Array.from({length:count},(_,i)=>{
    const offset=i-count+1
    const time=period===2?now+offset*600000:period===180?
      Date.UTC(wib.getUTCFullYear(),wib.getUTCMonth()+offset+1,1)-7*3600000-1:
      Date.UTC(wib.getUTCFullYear(),wib.getUTCMonth(),wib.getUTCDate()+offset+1)-7*3600000-1
    while(total<stamps.length && stamps[total]<=time) total++
    const label=date(time,period===2?{hour:'2-digit',minute:'2-digit'}:period===180?{month:'short'}:{day:'numeric',month:'short'})
    return {label,full:period===2?label+' WIB':period===180?date(time,{month:'long',year:'numeric'}):label,value:total}
  })
}
function draw(){
  if(!source) return
  const cash=$('cash').getAttribute('aria-pressed')==='true'
  const plot=$('trend')
  const data=points()
  const n=data.length
  const max=Math.max(...data.map(d=>d.value))
  const step=10**Math.floor(Math.log10(Math.max(1,max/4)))
  const top=Math.max(4,Math.ceil(max/(4*step))*4*step)
  const line=svg('svg',{viewBox:'0 0 600 180',preserveAspectRatio:'none','aria-hidden':true})
  const grad=svg('linearGradient',{id:'fade',x1:'0',x2:'0',y1:'0',y2:'1'})
  for(const [offset,opacity] of [[0,.24],[1,.01]])grad.append(svg('stop',{offset,'stop-color':'#0fa594','stop-opacity':opacity}))
  line.append(grad)
  const stage=node('div',n>15?'stage dense':'stage')
  stage.append(line)
  const compact=new Intl.NumberFormat('id-ID',{notation:'compact',maximumFractionDigits:1})
  for(let i=0;i<=4;i++) {
    const tick=node('span','tick',compact.format(top*i/4))
    tick.style.bottom=i*25+'%'
    stage.append(tick)
    line.append(svg('path',{d:'M0 '+(180-i*45)+' H600',stroke:'#dde5ec','stroke-dasharray':i?'4 4':'none','vector-effect':'non-scaling-stroke'}))
  }
  const coords=data.map(({value},i)=>[600*i/(n-1),180*(1-value/top)])
  const path='M'+coords.map(d=>d.join(' ')).join(' L')
  line.append(svg('path',{d:path+' L600 180 H0Z',fill:'url(#fade)'}),svg('path',{d:path,stroke:'#079585','stroke-width':3,'stroke-linejoin':'round','vector-effect':'non-scaling-stroke',fill:'none'}))
  const tip=node('div','readout')
  const labels=Math.max(3,Math.floor((plot.clientWidth-45)/64))
  const stride=Math.ceil((n-1)/(labels-1))
  data.forEach((d,i)=>{
    const left=i/(n-1)*100+'%'
    if(i===n-1 || (i%stride===0 && n-1-i>=stride*.65)) {
      const mark=node('span','xlabel',d.label)
      mark.style.left=left
      stage.append(mark)
    }
    const point=node('button','point')
    const value=cash?rupiah(d.value):d.value+' gereja'
    point.setAttribute('aria-label',d.full+', '+value)
    point.style.left=left
    point.style.width=100/(n-1)+'%'
    point.style.setProperty('--y',100*(1-d.value/top)+'%')
    point.tabIndex=i===n-1?0:-1
    const show=()=>{
      selected?.classList.remove('selected')
      selected=point
      point.classList.add('selected')
      tip.replaceChildren(node('span','',d.full),node('b','',value))
      tip.style.left='clamp(52px,'+left+',100% - 51px)'
      tip.style.top=d.value/top>.7?'46%':'3%'
      tip.hidden=false
    }
    point.onpointermove=point.onclick=point.onfocus=show
    point.onkeydown=e=>{
      if(!['ArrowLeft','ArrowRight'].includes(e.key))return
      e.preventDefault()
      const next=stage.querySelectorAll('.point')[i+(e.key==='ArrowRight'?1:-1)]
      if(next){point.tabIndex=-1;next.tabIndex=0;next.focus()}
    }
    stage.append(point)
  })
  tip.hidden=true
  stage.append(tip)
  stage.onpointerleave=stage.onfocusout=()=>{tip.hidden=true;selected?.classList.remove('selected')}
  plot.replaceChildren(stage)
  $('trendTitle').textContent=cash?'Penerimaan bulanan':'Pertumbuhan gereja'
  plot.setAttribute('aria-label',$('trendTitle').textContent+' · Gunakan panah kiri dan kanan untuk melihat nilai')
  $('trendNote').textContent=cash?'Pembayaran tercatat selama enam bulan terakhir, dalam rupiah.':'Total pendaftaran hingga tiap waktu, termasuk gereja nonaktif dan simulasi.'
}

export function updateCharts(tenants,months,filter){
  const now=Date.now()
  const first=!source
  source={tenants,months,now}
  if(first) $('period').value=tenants.some(t=>Date.parse(t.created_at)>now-7200000)?'2':'30'
  const groups=[
    ['Aktif','active','#0c9b87'],['Nonaktif','suspended','#6378cd'],
    ['Kedaluwarsa','expired','#e49a39'],['Lainnya','other','#9aaabd']
  ]
  const total=tenants.length
  let angle=0
  const stops=[]
  $('legend').replaceChildren()
  for(const [label,key,color] of groups){
    const count=tenants.filter(t=>(t.expired?'expired':t.status==='active'&&t.online?'active':t.status==='suspended'?'suspended':'other')===key).length
    const end=angle+360*count/(total||1)
    if(count)stops.push(color+' '+angle+'deg '+end+'deg')
    angle=end
    const btn=node('button','legendBtn')
    const dot=node('span','swatch')
    dot.style.background=color
    btn.append(dot,node('span','',label),node('b','',count))
    btn.onclick=()=>filter(key)
    $('legend').append(btn)
  }
  $('ring').style.background=total?'conic-gradient('+stops.join(',')+')':'#dee7ed'
  const middle=node('div','ringInside')
  middle.append(node('b','',total),node('span','','Gereja'))
  $('ring').replaceChildren(middle)
  draw()
}
$('period').onchange=draw
for(const id of ['cash','growth']) $(id).onclick=()=>{
  if($(id).getAttribute('aria-pressed')==='true') return
  const cash=id==='cash'
  if(cash)keepPeriod=$('period').value
  $('period').value=cash?'180':keepPeriod
  $('period').disabled=cash
  $('cash').setAttribute('aria-pressed',String(cash))
  $('growth').setAttribute('aria-pressed',String(!cash))
  draw()
}
new ResizeObserver(()=>{if($('trend').clientWidth)draw()}).observe($('trend'))
