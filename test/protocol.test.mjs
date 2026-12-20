import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

const trip=JSON.parse(readFileSync(new URL('../examples/trip.json',import.meta.url)))
const request=(id,method,params)=>({jsonrpc:'2.0',id,method,params})
const hello=[
  request(1,'initialize',{clientInfo:{name:'travel-test',version:'1'},capabilities:{},protocolVersion:'2025-11-25'}),
  request(undefined,'notifications/initialized')
]
const call=(id,args)=>request(id,'tools/call',{name:'budget_trip_data',arguments:args})
function talk(messages){
  const input=messages.map(m=>typeof m==='string'?m:JSON.stringify(m)).join('\n')+'\n'
  const p=spawnSync(process.execPath,[fileURLToPath(new URL('../server.mjs',import.meta.url))],{input,encoding:'utf8',timeout:5000})
  assert.equal(p.status,0,p.stderr)
  return p.stdout.trim().split('\n').map(l=>JSON.parse(l))
}
test('stdio handshake, notification silence, advertised input, structured and text results',()=>{
  const [a,b,c,d,e]=talk([...hello,request(2,'tools/list'),call(3,{...trip,quote:true}),
    call(4,{...trip,legs:trip.previous}),request(5,'ping')])
  assert.equal(a.result.protocolVersion,'2025-11-25')
  assert.equal(b.result.tools.length,1)
  const t=b.result.tools[0]
  assert.equal(t.name,'budget_trip_data')
  assert.equal(t.inputSchema.additionalProperties,false)
  assert(t.annotations.readOnlyHint&&!t.annotations.destructiveHint)
  assert.deepEqual(JSON.parse(c.result.content[0].text),c.result.structuredContent)
  assert.equal(c.result.structuredContent.status,'local_only')
  assert.equal(d.result.structuredContent.status,'covered')
  assert.deepEqual(e.result,{})
})
test('reject unauthored fields, oversized lines, unknown tools and early calls; recover for next input',()=>{
  const out=talk([request(0,'tools/list'),...hello,'{','x'.repeat(40000),
    request(2,'tools/call',{name:'purchase',arguments:{}}),call(3,{...trip,bookingNumber:'omitted'}),
    request(4,'tools/run'),request(5,'ping')])
  assert.deepEqual(out.map(m=>m.error?.code??0),[-32002,0,-32700,-32600,-32602,-32602,-32601,0])
  assert.equal(out.at(-1).id,5)
  assert(!JSON.stringify(out).includes('omitted'))
})
