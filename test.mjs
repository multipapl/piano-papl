// Run: node --test test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,existsSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {check} from './prepare.mjs'

const lesson=()=>({end:3,sections:[[0,'Verse',''],[2,'Chorus','']],
 events:[[1,[36,48],'C',[60],[[70,66],[72]]],[1.02,0,'C',[60,64],[[],[80,81]]],[2,[41],'F',[65]]]})

test('lesson rules',()=>{
 check(lesson())
 check({events:[],sections:[]})
 check({...lesson(),pedal:[[.5,1],[1,2.5]]})
 check({...lesson(),countIn:[-.5,.5]})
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
  [l=>l.sections[1][0]=3,/Section 1 starts at event 3/],
  [l=>l.sections[1][0]=0,/Section 1 starts at event 0/],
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
