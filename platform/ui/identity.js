// A single-label *.localhost belongs exclusively to canonical tenant addresses.
export function validHostname(host){
  return host.length<=253 && /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(host) &&
    host.split('.').every(label=>label.length<=63 && !label.startsWith('-') && !label.endsWith('-')) &&
    /^[a-z]{2,63}$/.test(host.split('.').at(-1)) && !/^[^.]+\.localhost$/.test(host)
}
export function localAlias(host){
  return validHostname(host) && (host.endsWith('.localhost')||host.endsWith('.test'))
}
export function darkColor(color){
  if(!/^#[0-9a-f]{6}$/i.test(color))return false
  const [r,g,b]=color.slice(1).match(/../g).map(x=>{
    const v=parseInt(x,16)/255
    return v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4
  })
  return 1.05/(0.2126*r+0.7152*g+0.0722*b+0.05)>=4.5
}
