import { pulseMix } from './recommendations-debug-src.ts';import {canAttemptPlayback} from '../src/shuffle.ts'
const track=(i,x)=> ({...{id:`new-${i}`,title:`Песнь ${i}`,artist:`Имя ${i}`,album:'',duration:180,addedAt:1,url:'1',genre:'ambient'},...x});
const owned=track(1,{id:'local',source:'local',available:true,artist:'Лимон',title:'Окно',duration:140});
const candidates=Array.from({length:36},(_,i)=>track(i,{source:'vk',available:true,remote:{ownerId:2,audioId:i,inLibrary:false}}));const moods=new Map(candidates.map((t,i)=>[t.id,{energy:i/35,dark:.12,confidence:1,updatedAt:1}]));
for (const energy of [.1,.93]) { const x=pulseMix([owned],[],[owned.id],{preferSoundCloud:true},7,30,{energy,dark:.12,novelty:1},moods,'new',candidates); console.log('mood',energy,x.length,x.slice(0,3).map(r=>[r.track.id,r.score]),x.reduce((s,r)=>s+moods.get(r.track.id).energy,0)/x.length)}
console.log('playability',canAttemptPlayback({id:'x',source:'vk',available:false},{preferSoundCloud:true}),canAttemptPlayback(candidates[0],{preferSoundCloud:true}));
