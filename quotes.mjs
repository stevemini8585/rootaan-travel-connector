// No accounts, dates, previous itinerary, owned data, expenses or free text cross this boundary.
const endpoint = 'https://rootaan.com/api/esim'
const day = 86400000
const amountMB = gb => Math.round(gb*1000)
const cents = usd => Math.round(usd*100)
const isPrice = n => Number.isFinite(n) && n>0 && n<10000 && cents(n)/100===n
function group(stops) {
  const start=stops[0].start, end=stops.at(-1).end
  const countries=[...new Set(stops.map(s=>s.country))].sort()
  const days=(Date.parse(end)-Date.parse(start))/day+1
  const mb=stops.reduce((v,s)=>v+amountMB(s.gb),0)
  const peakGB=Math.max(...stops.map(s=>s.peakGB))
  return {start,end,countries,days,gb:Math.max(mb,100)/1000,peakGB}
}
// Explore contiguous groupings for up to three gaps. With four or more, cap fan-out.
export function alternatives(needs,gaps){
  const options=[{kind:'replace',parts:[group(needs)]}]
  function add(parts){
    if(JSON.stringify(parts)===JSON.stringify(options[0].parts))return
    options.push({kind:parts.length===1?'gap':'split',parts})
  }
  add([group(gaps)])
  if(gaps.length>=2)add(gaps.map(s=>group([s])))
  if(gaps.length===3){
    add([group(gaps.slice(0,2)),group(gaps.slice(2))])
    add([group(gaps.slice(0,1)),group(gaps.slice(1))])
  }
  return options
}
function validatedRow(r,q){
  if(!r||!isPrice(r.priceUSD)||!Number.isInteger(r.days)||r.days<q.days||r.days>365||
    !Number.isFinite(r.gb)||r.gb<=0||r.gb>100000||typeof r.daily!=='boolean'||
    typeof r.hotspot!=='boolean'||typeof r.unlimited!=='boolean'||(q.hotspot&&!r.hotspot)||
    typeof r.after!=='string'||!/^(stops|\d{1,8}(?:\.\d{1,6})? [kM]bps)$/.test(r.after)||
    (r.unlimited&&r.after==='stops')) throw Error('invalid row')
  const {days,gb,daily,hotspot,after,unlimited,priceUSD}=r
  if(gb*(daily?q.days:1)+1e-8<q.gb)throw Error('insufficient plan')
  return {days,gb,daily,hotspot,after,unlimited,priceUSD}
}
export async function getQuote(q,{send,now,signal,preview,via='api'}){
  const headers={'Content-Type':'application/json',Accept:'application/json'}
  if(preview)headers['X-ROOTAAN-Preview']='1'
  const res=await send(endpoint,{method:'POST',body:JSON.stringify(q),headers,credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',cache:'no-store',signal})
  if(!res.ok||res.redirected||!/^application\/json\b/i.test(res.headers.get('content-type')||''))throw Error('unavailable')
  const chunks=[]
  let size=0
  for await (const chunk of res.body){
    size+=chunk.byteLength
    if(size>49152)throw Error('oversized response')
    chunks.push(chunk)
  }
  const text=Buffer.concat(chunks).toString('utf8')
  const data=JSON.parse(text)
  const checked=Date.parse(data?.checkedAt)/1000
  if(!Array.isArray(data?.picks)||data.picks.length>10||!Number.isSafeInteger(data.expires)||
     data.expires<=now()||!Number.isFinite(checked)||checked>now()+30||data.expires>checked+600||
     data.requestedGB!==q.gb||!['matched','no_match','hotspot_or_coverage'].includes(data.reason)||
     (data.reason==='matched')!==!!data.picks.length)throw Error('unverified')
  // Only construct a ROOTAAN comparison URL. No supplier URL or unsolicited metadata is relayed.
  const url=new URL(q.lang==='ko'?'/esim':'/esim-en','https://rootaan.com')
  url.hash=new URLSearchParams({countries:q.countries.join(','),days:q.days,gb:q.gb,hotspot:q.hotspot,
    purpose:'social',unlimited:'false',budget:'',lang:q.lang,via})
  const rows=data.picks.map(p=>validatedRow(p.row,q)).sort((a,b)=>a.priceUSD-b.priceUSD)
  return {rows,expires:data.expires,checkedAt:new Date(checked*1000).toISOString(),review:url.href}
}
export async function priceRoutes(analysis,input,ctx){
  const plans=alternatives(analysis.needs,analysis.gaps)
  const queries=new Map()
  for(const p of plans)for(const part of p.parts){
    const {countries,days,gb}=part
    const q={countries,days,gb,hotspot:input.hotspot,lang:input.lang??'en'}
    part.key=JSON.stringify(q)
    queries.set(part.key,q)
  }
  const pending=[...queries.entries()], samples=new Map()
  if(pending.length>7)throw Error('too many trips')
  async function worker(){
    while(pending.length&&!ctx.signal.aborted){
      const [key,q]=pending.shift()
      try{samples.set(key,await getQuote(q,ctx))}
      catch{pending.length=0;return}
    }
  }
  await Promise.all([worker(),worker()])
  if(ctx.signal.aborted||samples.size!==queries.size||[...samples.values()].some(s=>s.expires<=ctx.now()))throw Error('incomplete quotes')
  const options=[]
  for(const p of plans){
    const parts=[]
    for(const {key,...part} of p.parts){
      const {rows,expires,checkedAt,review}=samples.get(key)
      const offer=rows.find(r=>!r.daily||r.gb+1e-8>=part.peakGB)
      if(!offer)break
      parts.push({...part,offer,expires,checkedAt,review})
    }
    if(parts.length===p.parts.length)options.push({kind:p.kind,parts,
      totalUSD:parts.reduce((v,s)=>v+cents(s.offer.priceUSD),0)/100})
  }
  options.sort((a,b)=>cents(a.totalUSD)-cents(b.totalUSD)||a.parts.length-b.parts.length||Number(a.kind==='replace')-Number(b.kind==='replace'))
  return {options,expires:Math.min(...[...samples.values()].map(s=>s.expires))}
}
