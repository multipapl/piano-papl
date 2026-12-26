import {existsSync, readdirSync, statSync, writeFileSync, renameSync, mkdtempSync, rmSync} from 'node:fs'
import {copyFile} from 'node:fs/promises'
import {join,extname,basename} from 'node:path'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import assert from 'node:assert/strict'

const run=promisify(execFile)
const tool=join(import.meta.dirname,'piano-remover')
export const mixes=['voice','piano','rest','voice-piano','voice-rest','piano-rest']
export const validId=id=>/^[\p{L}\p{N}_-][\p{L}\p{M}\p{N} _-]*$/u.test(id)
export const types={'.mp4':'video/mp4','.mov':'video/quicktime','.mp3':'audio/mpeg','.m4a':'audio/mp4','.wav':'audio/wav','.flac':'audio/flac'}
export function folders(){
 return readdirSync('lessons',{withFileTypes:true}).filter(d=>d.isDirectory()&&validId(d.name)).map(d=>d.name)
}
async function duration(path){
 const {stdout}=await run('ffprobe',['-v','error','-show_entries','format=duration','-of','csv=p=0',path],{windowsHide:true})
 assert(+stdout>0,'Invalid media duration')
 return +stdout
}
const stamp=path=>{const s=statSync(path);return s.size+':'+s.mtimeMs}
async function prepare(dir,file,signature){
 const src=join(dir,file),ext=extname(file).toLowerCase()
 const temp=mkdtempSync(join(dir,'.prepare-'))
 try{
  console.log('Separating',src)
  const input=join(temp,'input'+ext)
  await copyFile(src,input)
  const end=await duration(input)
  await run(join(tool,'.venv','Scripts','python.exe'),['-X','utf8',join(tool,'cut.py'),input,'--mixes'],{windowsHide:true})
  const suffix=types[ext].startsWith('video')?ext:'.m4a'
  for(const mix of mixes){
   const seconds=await duration(join(temp,'mixes',mix+suffix))
   assert(Math.abs(seconds-end)<.25,'Duration mismatch: '+mix)
  }
  assert(stamp(src)===signature,'The source changed while processing')
  assert(!existsSync(join(dir,'lesson.json'))&&!existsSync(join(dir,'mixes')),'Lesson already exists')
  const lesson={title:basename(file,extname(file)),artist:'',version:'',media:file,midi:basename(dir)+'.mid',end,
   description:'Доріжки готові. Для розбору використай ізольоване піаніно.',sections:[],events:[]}
  renameSync(join(temp,'mixes'),join(dir,'mixes'))
  writeFileSync(join(dir,'lesson.json'),JSON.stringify(lesson,null,2),{flag:'wx'})
  console.log('Ready for transcription:',dir)
 }finally{rmSync(temp,{recursive:true,force:true})}
}

// Wait until the copy is stable. Only process a new folder with one source.
export async function watchLessons(){
 const seen=new Map(),failed=new Map()
 async function scan(){
  try{
   for(const id of folders()){
    const dir=join('lessons',id)
    if(existsSync(join(dir,'lesson.json'))||existsSync(join(dir,'mixes')))continue
    const files=readdirSync(dir,{withFileTypes:true}).filter(f=>f.isFile()&&types[extname(f.name).toLowerCase()])
    if(files.length!==1)continue
    const file=files[0].name,src=join(dir,file),sig=stamp(src)
    if(seen.get(src)!==sig){seen.set(src,sig);continue}
    if(failed.get(src)===sig)continue
    try{await prepare(dir,file,sig)}
    catch(e){failed.set(src,sig);console.error(src,e.message)}
   }
  }catch(e){console.error(e.message)}
  setTimeout(scan,5000).unref()
 }
 await scan()
}
