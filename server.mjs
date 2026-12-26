import {watchLessons,validId,folders,types,mixes,mixFile,check} from './prepare.mjs'
import {createServer} from 'node:http'
import {networkInterfaces} from 'node:os'
import {existsSync,readFileSync,readdirSync,writeFileSync,createReadStream,statSync} from 'node:fs'
import {pipeline} from 'node:stream'
import {extname} from 'node:path'
import {BlockList} from 'node:net'
import {constants} from 'node:buffer'
import assert from 'node:assert/strict'

const id=process.argv[2] || 'my-song'
assert(validId(id))
function load(id,mix){
  const dir='lessons/'+id+'/'
  const lesson=JSON.parse(readFileSync(dir+'lesson.json'))
  check(lesson)
  assert(/^[^\\/:]+$/.test(lesson.media),'media must be a file name in the lesson folder')
  const hasMixes=mixes.every(key=>mixFile(dir,key))
  if(mix)assert(hasMixes&&mixes.includes(mix),'No such mix: '+mix)
  const media=dir+(mix?'mixes/'+mixFile(dir,mix):lesson.media)
  const mime=types[extname(media).toLowerCase()]
  assert(mime,'Unsupported media format: '+media)
  const size=statSync(media).size
  return {lesson,mime,size,media,hasMixes}
}
// The offline page is one string, and its length has a hard limit. 8 MB are left for the piano sound and the page.
const fits=(id,keys)=>keys.reduce((sum,key)=>sum+load(id,key).size,0)*4/3<constants.MAX_STRING_LENGTH-2**23
function page(current,library){
  let {lesson,mime,hasMixes}=load(current)
  if(!library){
    assert(fits(current,['']),'The recording is too large for an offline file')
    if(hasMixes&&!fits(current,['',...mixes])){
      hasMixes=false
      console.warn('The separated tracks do not fit into one file. The offline version has only the original recording.')
    }
  }
  const source=key=>{
    if(library)return '/recording/'+encodeURIComponent(current)+(key?'/'+key:'')
    const file=load(current,key)
    return 'data:'+file.mime+';base64,'+readFileSync(file.media).toString('base64')
  }
  const tracks=hasMixes?Object.fromEntries(mixes.map(key=>[key,source(key)])):null
  const piano=Object.fromEntries(readdirSync('piano-samples').filter(f=>f.endsWith('.mp3')).map(f=>[f.slice(0,-4),'data:audio/mpeg;base64,'+readFileSync('piano-samples/'+f).toString('base64')]))
  const data={...lesson,piano,src:source(),tracks,audio:mime.startsWith('audio'),current,library}
  return readFileSync('player.html','utf8').replace('LESSON_DATA',()=>JSON.stringify(data).replaceAll('<','\\u003c'))
}
if(process.argv.includes('--offline')){
  writeFileSync('lessons/'+id+'/'+id+'-offline.html',page(id))
  process.exit()
}
function catalog(){
  const items=[]
  for(const key of folders()){
    if(!existsSync('lessons/'+key+'/lesson.json'))continue
    try{
      const {artist,title,version,verified,events}=load(key).lesson
      items.push({key,artist,title,version,verified,pending:!events.length})
    }catch(error){
      console.warn(key,error.message)
      items.push({key,title:key,error:error.message})
    }
  }
  return items
}
// Read on every request, because the computer can join another network while the server runs.
const networks=()=>Object.values(networkInterfaces()).flat().filter(net=>net.family==='IPv4'&&net.cidr&&/^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(net.address))
function allowed(address){
  const list=new BlockList()
  for(const net of networks())list.addSubnet(net.address,Number(net.cidr.split('/')[1]),'ipv4')
  return list.check(address)
}
for(const net of networks())console.log('http://'+net.address+':8787/')
createServer((req,res)=>{
  const fail=status=>res.writeHead(status).end()
  if(!allowed(req.socket.remoteAddress)||!['GET','HEAD'].includes(req.method))return fail(403)
  res.setHeader('Cache-Control','no-store')
  const route=/^\/(lesson|recording)\/([^/]+)(?:\/([a-z-]+))?$/.exec(req.url)
  if(!route && !['/','/recording'].includes(req.url))return fail(404)
  let current=id
  try{if(route)current=decodeURIComponent(route[2])}catch{return fail(400)}
  if(!validId(current)||route?.[1]==='lesson'&&route[3])return fail(404)
  let media,size,mime
  try{
    if(req.url==='/'||route?.[1]==='lesson'){
      const library=catalog()
      if(!library.length)return res.writeHead(404,{'Content-Type':'text/plain; charset=utf-8'}).end('No lessons yet. Put a recording into its own folder in lessons, see README.md.')
      if(!route&&!library.some(item=>item.key===current&&!item.error))current=(library.find(item=>!item.error)??library[0]).key
      const item=library.find(item=>item.key===current)
      if(!item)return fail(404)
      if(item.error)return res.writeHead(500,{'Content-Type':'text/plain; charset=utf-8'}).end('Lesson '+current+' is broken. '+item.error)
      const html=page(current,library)
      return res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(html)
    }
    ;({media,size,mime}=load(current,route?.[3]))
  }catch(error){
    console.warn(error.message)
    return fail(404)
  }
  const range=req.headers.range
  const match=/^bytes=(\d*)-(\d*)$/.exec(range)
  const start=!range?0:match?.[1]?+match[1]:Math.max(0,size-Number(match?.[2]))
  const end=match?.[1]&&match[2]?Math.min(size-1,+match[2]):size-1
  if(!(start<=end)){
    res.setHeader('Content-Range','bytes */'+size)
    return fail(416)
  }
  if(range)res.setHeader('Content-Range',`bytes ${start}-${end}/${size}`)
  res.writeHead(range?206:200,{'Accept-Ranges':'bytes','Content-Type':mime,'Content-Length':end-start+1})
  if(req.method==='HEAD')return res.end()
  pipeline(createReadStream(media,{start,end}),res,err=>{if(err&&!req.destroyed)console.error(err.message)})
}).listen(8787,'0.0.0.0',watchLessons)
