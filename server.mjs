#!/usr/bin/env node
// Newline-delimited JSON-RPC over stdio. No local port or credentials.
import {plan,tool} from './index.mjs'
import {once} from 'node:events'
const protocols=['2025-11-25','2025-06-18','2025-03-26']
const allowQuotes=process.argv.includes('--allow-quotes')
const preview=process.argv.includes('--preview')
const rpc=(id,body)=>({jsonrpc:'2.0',id,...body})
const error=(id,code,message)=>rpc(id,{error:{code,message}})
let ready=false, initialized=false
async function processLine(line){
  let m
  try{m=JSON.parse(line)}catch{return error(null,-32700,'Parse error')}
  if(m?.jsonrpc!=='2.0'||typeof m.method!=='string')return error(null,-32600,'Invalid request')
  const {id,method,params}=m
  if(id===undefined){
    if(method==='notifications/initialized'&&initialized)ready=true
    return
  }
  if(typeof id!=='string'&&!Number.isSafeInteger(id))return error(null,-32600,'Invalid id')
  const ok=result=>rpc(id,{result})
  if(method==='ping')return ok({})
  if(method==='initialize'){
    if(initialized||typeof params?.protocolVersion!=='string'||!params.clientInfo||!params.capabilities)
      return error(id,-32602,'Invalid initialization')
    initialized=true
    return ok({protocolVersion:protocols.includes(params.protocolVersion)?params.protocolVersion:protocols[0],
      serverInfo:{name:'rootaan-travel-connector',version:'1.0.0'},capabilities:{tools:{}},
      instructions:'Only check mobile data with permission. '+(allowQuotes?'An authorized quote request can send trip aggregates.':'Offline mode. No price lookups.')})
  }
  if(!ready)return error(id,-32002,'Initialize first')
  if(method==='tools/list')return ok({tools:[tool]})
  if(method!=='tools/call')return error(id,-32601,'Method not found')
  if(params?.name!==tool.name)return error(id,-32602,'Unknown tool')
  try{
    const r=await plan(params.arguments,{allowQuotes,preview,channel:'mcp'})
    return ok({content:[{type:'text',text:JSON.stringify(r)}],structuredContent:r,isError:r.status==='unavailable'})
  }catch{return error(id,-32602,'Invalid travel data. Check dates and units. No personal data.')}
}
async function emit(value){
  if(value&&!process.stdout.write(JSON.stringify(value)+'\n'))await once(process.stdout,'drain')
}
process.stdin.setEncoding('utf8')
let buf='',overflow=false
for await (const chunk of process.stdin){
  const lines=chunk.split('\n')
  for(let i=0;i<lines.length;i++){
    if(!overflow)buf+=lines[i]
    if(buf.length>32768){overflow=true;buf=''}
    if(i===lines.length-1)continue
    if(overflow)await emit(error(null,-32600,'Request too large'))
    else if(buf.trim())await emit(await processLine(buf))
    buf='';overflow=false
  }
}
