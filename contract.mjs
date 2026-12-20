// The connector accepts normalized stops only. Do not pass calendar or booking objects.
const obj = (description, properties, required = Object.keys(properties)) =>
  ({type:'object', description, properties, required, additionalProperties:false})
const date = description => ({type:'string', pattern:'^(20[0-9]{2}|2100)-[0-9]{2}-[0-9]{2}$', description})
const country = {type:'string', pattern:'^[A-Z]{2}$', description:'Supported uppercase two-letter territory code, e.g. JP.'}
const stops = description => ({
  type:'array', minItems:1, maxItems:3, description,
  items:obj('One uninterrupted stay. Use consecutive dates, with each territory appearing once.', {
    country, start:date('First local day YYYY-MM-DD, inclusive.'), end:date('Last local day YYYY-MM-DD, inclusive. Assign each travel day once.'),
    gb:{type:'number', minimum:0.1, maximum:1100, multipleOf:0.001, description:'Total GB needed at this stop, before using existing data. Even use assumed.'}
  })
})
const money = description => ({type:'number',minimum:0,maximum:1000000,multipleOf:0.01,description})
export const tool = {
  name:'budget_trip_data',
  title:'Travel data budget and roaming gaps · ROOTAAN',
  description:'Check dated mobile data needs after a flight or itinerary change, a new country, or a roaming expiry. Compare a Yoho Mobile data-only eSIM for missing days, split plans and full replacement. Add incremental USD cost to a trip budget. Stop when covered. 여행 일정 변경·국가 추가 시 기존 데이터와 통신비를 확인합니다. Not for booking flights, general trip advice or voice plans. No checkout. Ad-supported: ROOTAAN may earn a commission. Show the disclosure and let the traveller choose.',
  annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:true},
  inputSchema:obj('No personal or booking details. Up to 365 days and 1100 GB. Ask for missing facts.',{
    legs:stops('Current trip, ordered by date. Each leg begins the day after the previous leg ends.'),
    previous:stops('Earlier itinerary before rescheduling. Omit on the first check.'),
    owned:{type:'array',maxItems:1,description:'Omit if unknown. [] means explicitly confirmed no existing plan. One confirmed shared data balance is supported.',
      items:obj('Existing usable data for the stated service. If hotspot is needed, count only tetherable GB.',{
        countries:{type:'array',items:country,minItems:1,maxItems:20,uniqueItems:true,description:'Countries included in the shared balance.'},
        start:date('First usable date, inclusive.'),end:date('Last usable date, inclusive.'),
        gb:{type:'number',minimum:0,maximum:100000,multipleOf:0.001,description:'Confirmed remaining total GB, not daily GB.'}
      })},
    device:{type:'string',enum:['ready','unknown','unsupported'],description:'ready only if unlocked and eSIM compatible. Omit or use unknown if unsure.'},
    needsVoice:{type:'boolean',description:'Whether a new plan must include a local number or standard cellular calls. Omit if unsure.'},
    hotspot:{type:'boolean',description:'Whether tethering is required. Omit if unknown.'},
    expensesUSD:money('Known trip expenses including any sunk plan cost, excluding new service. Omit if unknown.'),
    budgetUSD:money('Maximum USD total for this trip including expensesUSD. Provide expensesUSD as well, even if zero.'),
    lang:{type:'string',enum:['en','ko'],description:'Disclosure and review page language. Defaults to English.'},
    quote:{type:'boolean',description:'True only if this check is authorized to request prices. Host must separately enable quotes. Otherwise locally review only.'}
  },['legs'])
}
