// Offline. No real price, visit, checkout or event subscription.
import {readFile} from 'node:fs/promises'
import {plan,attachPlanner} from '../index.mjs'
const sample=JSON.parse(await readFile(new URL('./trip.json',import.meta.url)))
const {previous,...trip}=sample
let changed
const detach=attachPlanner(fn=>{changed=fn;return ()=>{changed=null}},r=>{
  console.log(JSON.stringify({status:r.status,changes:r.changes,missing:r.gaps,cost:r.cost},null,2))
})
await changed({...trip,legs:previous})
await changed(trip)
detach()
console.log('Full request status:',(await plan(sample)).status)
