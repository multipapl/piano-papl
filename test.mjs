// Run: node --test test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,existsSync,mkdtempSync,rmSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {check,validId,privateNetworks,allowed,byteRange,duration} from './prepare.mjs'

const lesson=()=>({end:3,sections:[[0,'Verse',''],[2,'Chorus','']],
 events:[[1,[36,48],'C',[60],[[70,66],[72]]],[1.02,0,'C',[60,64],[[],[80,81]]],[2,[41],'F',[65]]]})

test('lesson rules',()=>{
 check(lesson())
 check({events:[],sections:[]})
 check({...lesson(),pedal:[[.5,1],[1,2.5]]})
 check({...lesson(),countIn:[-.5,.5]})
 check({...lesson(),map:{tip:'',chords:[[0,'C',[36],[60,64]],[2,'F',[41],[65]]]}})
 check({...lesson(),pairs:[[0,1.5],[2,2.5]]})
 const broken=[
  [l=>l.events[1][0]=.5,/Event 1 at 0.5 s: times/],
  [l=>l.end=2,/Event 2 at 2 s: times/],
  [l=>l.events[2][3]=[109],/Event 2 at 2 s: notes/],
  [l=>l.events[0][1]=0,/both hands/],
  [l=>l.events[0][4]=[[70],[72]],/Event 0 at 1 s: loudness/],
  [l=>l.events[0][4]=[[70,128],[72]],/Event 0 at 1 s: loudness/],
  [l=>l.events[1][2]=null,/Event 1 at 1.02 s: the chord/],
  [l=>l.events[1][1]=[],/Event 1 at 1.02 s: the left hand/],
  [l=>l.pedal=[1.3,5.6],/pedal must/],
  [l=>l.pedal=[[1,2],[1.5,3]],/pedal must/],
  [l=>l.countIn=[.5,.5],/countIn must/],
  [l=>l.countIn=[.5,1],/countIn must/],
  [l=>l.pairs=[[0,1.5],[3,4]],/pairs must/],
  [l=>l.pairs=[[0,1.5],[2,2]],/pairs must/],
  [l=>l.pairs=[[0,1.5]],/pairs must/],
  [l=>{l.pairs=[[0,1.5],[2,2.5]];l.sections.pop()},/pairs must/],
  [l=>l.sections[1][0]=3,/Section 1 starts at event 3/],
  [l=>l.sections[1][0]=0,/Section 1 starts at event 0/],
  [l=>l.map={tip:'',chords:[[1,'C',[36],[60]]]},/map needs/],
  [l=>l.map={tip:'',chords:[[0,'C',[36],[60]],[3,'F',[41],[65]]]},/Map chord 1 at event 3/],
  [l=>l.map={tip:'',chords:[[0,'C',[36],[]]]},/Map chord 0/],
 ]
 for(const [spoil,message] of broken){
  const l=lesson()
  spoil(l)
  assert.throws(()=>check(l),message)
 }
})

test('MIDI: every note starts, then ends',()=>{
 const html=readFileSync(new URL('player.html',import.meta.url),'utf8')
 const code=html.slice(html.indexOf('function track(hand)'),html.indexOf('const midi=new Uint8Array'))
 const l=lesson(),track=new Function('D','lesson','pedal',code+';return track')(l.events,l,[[1.5,2.5]])
 for(const hand of [0,1]){
  const bytes=track(hand),on=new Set(),started=[]
  let i=21,time=0 // after the track header, its name and the tempo
  for(;;){
   let delta=0,byte
   do{byte=bytes[i++];delta=delta*128+(byte&127)}while(byte&128)
   time+=delta
   const [status,note,velocity]=bytes.slice(i,i+=3)
   if(status===255)break
   if(status>>4!==9)continue
   if(velocity){assert(!on.has(note));on.add(note);started.push([time,note])}
   else assert(on.delete(note),'note '+note+' ends before it starts')
  }
  assert.equal(on.size,0,'a note never ends')
  assert.deepEqual(started,hand?[[0,60],[19,60],[19,64],[960,65]]:[[0,36],[0,48],[960,41]])
 }
})

test('only private networks of this computer get an answer',()=>{
 const net=(address,bits,family='IPv4')=>({address,family,cidr:address+'/'+bits})
 const networks=privateNetworks({lo:[net('127.0.0.1',8),net('::1',128,'IPv6')],wifi:[net('192.168.0.5',24)],public:[net('8.8.4.4',24)]})
 for(const [address,yes] of [['127.0.0.1',true],['192.168.0.77',true],['192.168.1.77',false],['8.8.4.5',false],[undefined,false]])assert.equal(allowed(address,networks),yes,address)
})

test('a lesson name cannot lead out of its folder',()=>{
 for(const id of ['my-song','ol-55','Гітара 1'])assert(validId(id),id)
 for(const id of ['','..','.git','a/b','a\\b','../a','C:','a\0'])assert(!validId(id),id)
})

test('parts of a file for seeking',()=>{
 for(const [range,part] of [[undefined,[0,99]],['bytes=0-',[0,99]],['bytes=10-19',[10,19]],['bytes=90-500',[90,99]],['bytes=-5',[95,99]],['bytes=-500',[0,99]],['bytes=100-',null],['bytes=9-3',null],['bytes=-',null],['nonsense',null]])
  assert.deepEqual(byteRange(range,100),part,range)
})

test('Transcription: a hand that is off stays silent',()=>{
 const html=readFileSync(new URL('player.html',import.meta.url),'utf8')
 const code=html.slice(html.indexOf('function schedule()'),html.indexOf('// Play through:'))
 const played=(left,right)=>{
  const notes=[],on={left:{checked:left},right:{checked:right}}
  new Function('D','lesson','$','strike',`let cue=0,loop=false,hi=0
   const heard=()=>true,piano=[],v={currentTime:1,playbackRate:1},ctx={currentTime:0,baseLatency:0},pedalAt=()=>null
   ${code};schedule()`)(lesson().events,lesson(),id=>on[id],(m,when,until,loudness,hand)=>notes.push([m,hand]))
  return notes
 }
 assert.deepEqual(played(true,true),[[36,0],[48,0],[60,1],[60,1],[64,1]])
 assert.deepEqual(played(true,false),[[36,0],[48,0]])
 assert.deepEqual(played(false,true),[[60,1],[60,1],[64,1]])
 assert.deepEqual(played(false,false),[])
})

test('Chord map: only notes outside the plain chord are added',()=>{
 const html=readFileSync(new URL('player.html',import.meta.url),'utf8')
 const code=html.slice(html.indexOf('function addedNotes'),html.indexOf('const leftHand='))
 const added=new Function(code+';return addedNotes')()
 // C with F and D on top, an octave E and a passing B in the left hand. 0 keeps the left hand.
 assert.deepEqual(added([0,'C',[36,43],[60,64,67]],[[1,[36],'C',[60,65]],[2,0,'C',[62,76]],[3,47,'C',[]]]),[[47],[65,62]])
})

const python='piano-remover/.venv/Scripts/python.exe'
test('guitar: the solo goes to the centre, the sides stay apart',{skip:!existsSync(python)},()=>{
 execFileSync(python,['-c',`
import sys; sys.path.insert(0, 'piano-remover')
import numpy as np
from cut import centre
t = np.arange(4 * 44100) / 44100
left, right, solo = (np.sin(2 * np.pi * f * t).astype('float32') for f in (220, 330, 880))
middle = centre(np.stack([left + solo, right + solo], 1))[:, 0]
assert len(middle) == len(t)
assert np.sqrt(((middle - solo)[8192:-8192] ** 2).mean()) < .1, 'the solo is not in the centre'
`],{stdio:['ignore','ignore','pipe']})
})

test('transcriber: the vote and the octave check',{skip:!existsSync(python)},()=>{
 execFileSync(python,['piano-transcriber/transcribe.py','--test'],{stdio:['ignore','ignore','pipe']})
})

test('the sound can end before the picture',{skip:!existsSync(python)},async()=>{
 const dir=mkdtempSync(join(tmpdir(),'piano-papl-')),file=join(dir,'short.mp4')
 try{
  execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=d=4:s=64x64','-f','lavfi','-i','sine=d=2','-c:a','aac',file])
  assert(Math.abs(await duration(file)-4)<.25)
  assert(Math.abs(await duration(file,true)-2)<.25)
 }finally{rmSync(dir,{recursive:true,force:true})}
})
