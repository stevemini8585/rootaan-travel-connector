// Travel-planner connector. All amounts are USD. Network access is opt-in.
import {analyzeItinerary} from './itinerary.mjs'
import {territories} from './territories.mjs'
import {priceRoutes} from './quotes.mjs'
import {tool} from './contract.mjs'
export {tool}
const cents = n=>Math.round(n*100)
const validMoney = n=>Number.isFinite(n)&&n>=0&&n<=1000000&&cents(n)/100===n
const invalid = ()=>{throw new TypeError('Check trip dates, supported territories, plan and USD amounts. No personal fields.')}
function review(input){
  if(!input||typeof input!=='object'||Array.isArray(input)||
    Object.keys(input).some(k=>!Object.hasOwn(tool.inputSchema.properties,k)))invalid()
  for(const k of ['hotspot','needsVoice','quote'])if(input[k]!==undefined&&typeof input[k]!=='boolean')invalid()
  for(const k of ['expensesUSD','budgetUSD'])if(input[k]!==undefined&&!validMoney(input[k]))invalid()
  if(![undefined,'en','ko'].includes(input.lang)||
     ![undefined,'unknown','unsupported','ready'].includes(input.device))invalid()
  const {legs,previous,owned}=input
  const analysis=analyzeItinerary({legs,previous,owned:owned===undefined?[]:owned})
  const codes=[...legs,...(previous??[])].map(s=>s.country).concat(owned?.[0]?.countries??[])
  if(!codes.every(c=>territories.includes(c)))invalid()
  if(owned===undefined){
    analysis.allocation=null
    analysis.unusedGB=null
    analysis.gaps=null
  }
  return analysis
}
function budget(input,amount){
  const total=amount===null||input.expensesUSD===undefined?null:cents(input.expensesUSD)+cents(amount)
  const left=total===null||input.budgetUSD===undefined?null:cents(input.budgetUSD)-total
  return {currency:'USD',otherExpenses:input.expensesUSD??null,limit:input.budgetUSD??null,
          additionalData:amount,total:total===null?null:total/100,remaining:left===null?null:left/100}
}
export async function plan(input,{allowQuotes=false,send=globalThis.fetch,
  now=()=>Math.floor(Date.now()/1000),signal,preview=false,channel="api"}={}){
  const a=review(input)
  const ko=input.lang==='ko'
  const base={...a,options:[],savingUSD:null,expires:null,cost:budget(input,null),
    disclosure:ko?'광고 · Yoho Mobile 데이터 전용. 구매 시 루트안이 수수료를 받을 수 있습니다. 이동과 구매는 여행자가 선택합니다.':
      'Ad · Yoho Mobile data-only. ROOTAAN may earn a commission. Let the traveller decide whether to visit or buy.',
    assumptions:ko?'날짜별 균등 사용, 기존 잔량 공동 차감, 매몰 비용 환불 없음. 세금·개통일·요금제 전환·속도 제한은 확인이 필요합니다.':
      'Even use per stop. Shared balance, no refund assumed. Verify activation, switching, speed limits and taxes. Not a market-wide comparison.'}
  if(input.needsVoice===true)return {...base,status:'incompatible',action:'do_not_buy',scope:'data_only',reason:'voice_required'}
  if(!a.gaps)return {...base,status:'confirm',ask:['owned']}
  if(!a.gaps.length)return {...base,status:'covered',cost:budget(input,0),action:'do_not_buy',scope:'data_only'}
  if(input.device==='unsupported')return {...base,status:'incompatible',action:'do_not_buy'}
  const ask=[]
  if(input.device!=='ready')ask.push('device')
  if(input.needsVoice===undefined)ask.push('needsVoice')
  if(input.hotspot===undefined)ask.push('hotspot')
  if(input.budgetUSD!==undefined&&input.expensesUSD===undefined)ask.push('expensesUSD')
  if(ask.length)return {...base,status:'confirm',ask}
  if(input.budgetUSD!==undefined&&input.expensesUSD>=input.budgetUSD)
    return {...base,status:'no_budget',action:'do_not_buy'}
  if(!input.quote||allowQuotes!==true)return {...base,status:'local_only',action:'no_price_requested'}
  try{
    const timeout=AbortSignal.timeout(22000)
    const abort=signal?AbortSignal.any([signal,timeout]):timeout
    const {options,expires}=await priceRoutes(a,input,{send,now,signal:abort,preview:preview===true,via:channel==='mcp'?'mcp':'api'})
    if(!options.length)return {...base,status:'no_match'}
    const best=options[0],cost=budget(input,best.totalUSD)
    if(cost.remaining!==null&&cost.remaining<0)
      return {...base,status:'over_budget',cost,expires,action:'do_not_buy'}
    const replace=options.find(o=>o.kind==='replace')
    const savingUSD=replace&&replace.totalUSD>best.totalUSD?
      (cents(replace.totalUSD)-cents(best.totalUSD))/100:null
    return {...base,status:'matched',action:'optional_review',cost,savingUSD,expires,
      comparison:'lowest returned eligible quotes; up to 10 provider results per query',
      replacementUSD:replace?.totalUSD??null,
      options:options.filter(o=>(budget(input,o.totalUSD).remaining??0)>=0)}
  }catch{
    return {...base,status:'unavailable',action:'retry_later'}
  }
}

// One subscription per trip. Each callback supplies a complete, normalized snapshot.
// Never attach to a mailbox. The host must enable quotes and authorize each changed trip.
export function attachPlanner(subscribe,onResult,{onError=()=>{},...settings}={}){
  if(typeof subscribe!=='function'||typeof onResult!=='function')invalid()
  let revision=0,previous,active,stopped=false,cache,priorCost
  const clock=settings.now??(()=>Math.floor(Date.now()/1000))
  async function update(event){
    if(stopped)return
    const ticket=++revision
    active?.abort()
    active=new AbortController()
    try{
      review(event)
      const next=structuredClone(event)
      const key=JSON.stringify(next)
      if(cache&&cache.key===key&&cache.value.expires>clock()){
        return onResult(structuredClone(cache.value))
      }
      cache=undefined
      const result=await plan({...next,previous:next.previous??previous},{...settings,signal:active.signal})
      if(stopped||ticket!==revision)return
      // Keep only a recent cost for the immediately preceding flight revision.
      // Compare only when the caller did not override our earlier itinerary.
      result.revisionDeltaUSD=null
      if(result.changes.changed&&next.previous===undefined&&priorCost&&
         (priorCost.expires===null||priorCost.expires>clock())&&result.cost.additionalData!==null)
         result.revisionDeltaUSD=(cents(result.cost.additionalData)-cents(priorCost.usd))/100
      priorCost=result.cost.additionalData===null?undefined:{usd:result.cost.additionalData,expires:result.expires}
      previous=next.legs
      if(result.expires)cache={key,value:structuredClone(result)}
      return onResult(result)
    }catch{
      if(!stopped&&ticket===revision)onError('invalid_or_unavailable')
    }
  }
  const off=subscribe(update)
  return ()=>{
    if(stopped)return
    stopped=true;revision++;active?.abort();cache=previous=priorCost=undefined
    if(typeof off==='function')off()
  }
}
