import {WebStandardStreamableHTTPServerTransport} from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import {createNearbyServer} from '../lib/nearbyMcp.mjs'

const official='https://nearby-routing-ttndwd.vercel.app'
const origins=new Set([official,'https://ttnb-wd.github.io'])
const maxBody=16384
const clients=new Map()
function admit(headers){
  const now=Date.now()
  const key=String(headers['x-real-ip']||headers['x-forwarded-for']||'unknown').split(',')[0].slice(0,64)
  for(const [k,v] of clients)if(v.until<=now)clients.delete(k)
  const state=clients.get(key)||{count:0,until:now+60000}
  if(state.count>=60||clients.size>3000)return false
  state.count++
  clients.set(key,state)
  return true
}
function send(res,status,code,message){
  res.setHeader('Content-Type','application/json; charset=utf-8')
  res.statusCode=status
  res.end(JSON.stringify({jsonrpc:'2.0',error:{code,message},id:null}))
}

export default function handler(req,res){return serve(req,res,createNearbyServer)}

// One transport per request. No history, session IDs, GPS, user accounts or
// provider credentials are shared between callers.
export async function serve(req,res,create){
  const origin=req.headers.origin
  res.setHeader('Vary','Origin')
  res.setHeader('Cache-Control','private, no-store, max-age=0')
  res.setHeader('X-Content-Type-Options','nosniff')
  if(origin!==undefined&&!origins.has(origin))return send(res,403,-32000,'Origin not allowed')
  if(origin)res.setHeader('Access-Control-Allow-Origin',origin)
  res.setHeader('Access-Control-Allow-Methods','POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers','Content-Type, Accept, MCP-Protocol-Version, MCP-Session-Id')
  res.setHeader('Allow','POST, OPTIONS')
  if(req.method==='OPTIONS'){res.statusCode=204;res.end();return}
  if(req.method!=='POST')return send(res,405,-32000,'Use MCP Streamable HTTP POST. Open /#guide for the interactive guide.')
  if(!admit(req.headers)){
    res.setHeader('Retry-After','60')
    return send(res,429,-32000,'Too many requests. Try again in one minute.')
  }
  if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']||''))return send(res,415,-32000,'JSON required')
  if(Number(req.headers['content-length'])>maxBody)return send(res,413,-32600,'Message too large')
  let body
  try{
    body=req.body
    if(body===undefined){
      const chunks=[]
      let size=0
      for await(const chunk of req){
        size+=chunk.length
        if(size>maxBody)return send(res,413,-32600,'Message too large')
        chunks.push(chunk)
      }
      body=Buffer.concat(chunks).toString('utf8')
    }
    if(Buffer.isBuffer(body))body=body.toString('utf8')
    if(typeof body==='string')body=JSON.parse(body)
    if(Buffer.byteLength(JSON.stringify(body))>maxBody)return send(res,413,-32600,'Message too large')
  }catch{return send(res,400,-32700,'Invalid JSON')}
  if(!body||typeof body!=='object'||Array.isArray(body)||!Object.hasOwn(body,'method'))return send(res,400,-32600,'Expected a single MCP request or notification')
  if(body.method==='tools/call'&&!Object.hasOwn(body,'id'))return send(res,400,-32600,'Tool calls require a request ID')
  const headers=new Headers()
  for(const key of ['accept','content-type','mcp-protocol-version'])if(req.headers[key])headers.set(key,req.headers[key])
  const transport=new WebStandardStreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true})
  const server=create()
  try{
    await server.connect(transport)
    const request=new Request(official+'/api/mcp',{method:'POST',headers})
    const result=await transport.handleRequest(request,{parsedBody:body})
    const text=await result.text()
    res.statusCode=result.status
    if(result.headers.get('content-type'))res.setHeader('Content-Type',result.headers.get('content-type'))
    res.end(text)
  }catch{
    if(!res.headersSent)send(res,500,-32603,'Service unavailable')
  }finally{await server.close().catch(()=>{})}
}
