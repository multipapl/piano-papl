import {existsSync, readdirSync, statSync, writeFileSync, renameSync, mkdtempSync, rmSync} from 'node:fs'
import {copyFile} from 'node:fs/promises'
import {join,extname,basename,parse} from 'node:path'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {BlockList} from 'node:net'
import assert from 'node:assert/strict'

const run=promisify(execFile)
const tool=join(import.meta.dirname,'piano-remover')
export const mixes=['voice','piano','rest','voice-piano','voice-rest','piano-rest']
export const validId=id=>/^[\p{L}\p{N}_-][\p{L}\p{M}\p{N} _-]*$/u.test(id)
export const types={'.mp4':'video/mp4','.mov':'video/quicktime','.mp3':'audio/mpeg','.m4a':'audio/mp4','.wav':'audio/wav','.flac':'audio/flac'}
// Songs for the guitar mixer live in guitar/<name>: one recording and its tracks, no lesson.json.
export const tracks=['vocals','guitar-sides','guitar-centre','bass','drums','other']
const allFolders=root=>readdirSync(root,{withFileTypes:true}).filter(d=>d.isDirectory()).map(d=>d.name)
export const folders=()=>allFolders('lessons').filter(validId)
export const guitarSongs=()=>allFolders('guitar').filter(id=>validId(id)&&existsSync(join('guitar',id,'tracks'))&&recordings(join('guitar',id)).length===1)
export const recordings=dir=>readdirSync(dir,{withFileTypes:true}).filter(f=>f.isFile()&&types[extname(f.name).toLowerCase()]).map(f=>f.name)
// cut.py writes video or .m4a depending on what is inside the source, so look at the real files.
export function mixFile(dir,mix){
 const path=join(dir,'mixes')
 return existsSync(path)?readdirSync(path).find(f=>parse(f).name===mix):undefined
}
// Private IPv4 networks of this computer, from os.networkInterfaces().
export const privateNetworks=interfaces=>Object.values(interfaces).flat().filter(net=>net.family==='IPv4'&&net.cidr&&/^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(net.address))
export function allowed(address,networks){
 if(!address)return false // the other side has already hung up
 const list=new BlockList()
 for(const net of networks)list.addSubnet(net.address,Number(net.cidr.split('/')[1]),'ipv4')
 return list.check(address)
}
// First and last byte for a Range header, or null when the file has no such part.
export function byteRange(range,size){
 const match=/^bytes=(\d*)-(\d*)$/.exec(range)
 const start=!range?0:match?.[1]?+match[1]:Math.max(0,size-Number(match?.[2]))
 const end=match?.[1]&&match[2]?Math.min(size-1,+match[2]):size-1
 return start<=end?[start,end]:null
}
export function check({events,sections,end,pedal,countIn,pairs,map}){
 assert(Array.isArray(events)&&Array.isArray(sections),'events and sections must be lists')
 if(!events.length)return
 assert(events[0][1]&&events[0][3]?.length,'The first event needs notes in both hands')
 assert(sections[0]?.[0]===0,'The first section must start at event 0')
 assert(pedal==null||Array.isArray(pedal)&&pedal.every((p,i)=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&p[0]<p[1]&&p[0]>=(pedal[i-1]?.[1]??0)),
  'pedal must be a list of [down, up] in seconds, in order and without overlaps')
 assert(countIn==null||Array.isArray(countIn)&&countIn.length&&countIn.every((c,i)=>Number.isFinite(c)&&c>(countIn[i-1]??-Infinity)&&c<events[0][0]),
  'countIn must be a list of increasing seconds before the first event')
 assert(pairs==null||Array.isArray(pairs)&&pairs.length===2&&sections.length>1&&pairs.every(p=>Array.isArray(p)&&Number.isInteger(p[0])&&Number.isFinite(p[1])&&p[1]>events[p[0]]?.[0]),
  'pairs must be two [event index, end in seconds] with existing events and later ends, and needs two sections')
 const within=(list,min,max)=>list.every(n=>Number.isInteger(n)&&n>=min&&n<=max)
 events.forEach(([t,b,chord,r,loud],i)=>{
  const at='Event '+i+' at '+t+' s: '
  assert(t>(events[i-1]?.[0]??-1)&&t<end,at+'times must increase and stay below end')
  assert(typeof chord==='string',at+'the chord must be text')
  assert(!Array.isArray(b)||b.length,at+'the left hand is 0 to keep the previous notes, not an empty list')
  assert(Array.isArray(r),at+'the right hand must be a list')
  const hands=[b?[b].flat():[],r]
  assert(within(hands.flat(),21,108),at+'notes must be whole numbers from 21 to 108')
  assert(!loud||hands.every((notes,k)=>loud[k]?.length===notes.length&&within(loud[k],1,127)),at+'loudness needs one whole number from 1 to 127 for each note')
 })
 sections.forEach(([start],i)=>assert(Number.isInteger(start)&&start<events.length&&start>(sections[i-1]?.[0]??-1),
  'Section '+i+' starts at event '+start+': indexes must increase and stay below '+events.length))
 if(map==null)return
 assert(typeof map.tip==='string'&&Array.isArray(map.chords)&&map.chords[0]?.[0]===0,'map needs a tip and chords, the first one at event 0')
 map.chords.forEach(([start,name,left,right],i)=>assert(Number.isInteger(start)&&start<events.length&&start>(map.chords[i-1]?.[0]??-1)&&typeof name==='string'
  &&[left,right].every(hand=>Array.isArray(hand)&&hand.length&&within(hand,21,108)),
  'Map chord '+i+' at event '+start+': it needs an increasing event index, a name and notes from 21 to 108 for both hands'))
}
// With sound the result is where the sound ends, because the picture can be longer.
export async function duration(path,sound){
 // For MP3 without a length header ffprobe only guesses, so decode the file.
 if(extname(path)==='.mp3'){
  const {stdout}=await run('ffmpeg',['-v','error','-i',path,'-vn','-progress','pipe:1','-f','null','-'],{windowsHide:true})
  const seconds=+[...stdout.matchAll(/^out_time_us=(\d+)/gm)].at(-1)?.[1]/1e6
  assert(seconds>0,'Invalid media duration')
  return seconds
 }
 const {stdout}=await run('ffprobe',['-v','error','-select_streams','a:0','-show_entries','stream=start_time,duration:format=duration','-of','json',path],{windowsHide:true})
 const {streams:[audio],format}=JSON.parse(stdout)
 const seconds=sound&&+audio?.duration?(+audio.start_time||0)+ +audio.duration:+format.duration
 assert(seconds>0,'Invalid media duration')
 return seconds
}
const stamp=path=>{const s=statSync(path);return s.size+':'+s.mtimeMs}
async function prepare(dir,file,signature,made,names){
 const src=join(dir,file),ext=extname(file).toLowerCase()
 // Left over when the server was closed in the middle of the work.
 for(const old of readdirSync(dir).filter(f=>f.startsWith('.prepare-')))rmSync(join(dir,old),{recursive:true,force:true})
 const temp=mkdtempSync(join(dir,'.prepare-'))
 try{
  console.log('Separating',src)
  const input=join(temp,'input'+ext)
  await copyFile(src,input)
  const end=await duration(input,made==='tracks')
  await run(join(tool,'.venv','Scripts','python.exe'),['-X','utf8',join(tool,'cut.py'),input,'--'+made],{windowsHide:true})
  for(const name of names){
   const track=readdirSync(join(temp,made)).find(f=>parse(f).name===name)
   assert(track,'Missing track: '+name)
   const seconds=await duration(join(temp,made,track))
   assert(Math.abs(seconds-end)<.25,'Duration mismatch: '+name)
  }
  assert(stamp(src)===signature,'The source changed while processing')
  assert(!existsSync(join(dir,'lesson.json'))&&!existsSync(join(dir,made)),'Lesson already exists')
  if(made==='tracks'){
   renameSync(join(temp,made),join(dir,made))
   console.log('Ready to play:',dir)
   return
  }
  const lesson={title:basename(file,extname(file)),artist:'',version:'',media:file,midi:basename(dir)+'.mid',end,
   description:'Доріжки готові. Для розбору використай ізольоване піаніно.',sections:[],events:[]}
  renameSync(join(temp,'mixes'),join(dir,'mixes'))
  writeFileSync(join(dir,'lesson.json'),JSON.stringify(lesson,null,2),{flag:'wx'})
  console.log('Ready for transcription:',dir)
 }finally{rmSync(temp,{recursive:true,force:true})}
}

// Wait until the copy is stable. Only process a new folder with one source.
export async function watchLessons(){
 const seen=new Map(),failed=new Map(),told=new Set()
 function skip(id,why){
  const text='Skipped '+id+': '+why
  if(!told.has(text))console.warn(text)
  told.add(text)
 }
 async function scan(){
  try{
   for(const [root,id] of ['lessons','guitar'].flatMap(root=>allFolders(root).map(id=>[root,id]))){
    const dir=join(root,id),guitar=root==='guitar'
    if(!validId(id)){skip(dir,'use only letters, digits, spaces, hyphens and underscores in the folder name');continue}
    if(existsSync(join(dir,guitar?'tracks':'lesson.json')))continue
    if(!guitar&&existsSync(join(dir,'mixes'))){skip(dir,'mixes exists without lesson.json, delete mixes to prepare it again');continue}
    const files=recordings(dir)
    if(files.length!==1){
     if(readdirSync(dir,{withFileTypes:true}).some(f=>f.isFile()))skip(dir,'it needs exactly one recording ('+Object.keys(types).join(' ')+'), found '+files.length)
     continue
    }
    const file=files[0],src=join(dir,file),sig=stamp(src)
    if(seen.get(src)!==sig){seen.set(src,sig);continue}
    if(failed.get(src)===sig)continue
    try{await prepare(dir,file,sig,...guitar?['tracks',tracks]:['mixes',mixes])}
    catch(e){failed.set(src,sig);console.error(src,e.message)}
   }
  }catch(e){console.error(e.message)}
  setTimeout(scan,5000).unref()
 }
 await scan()
}
