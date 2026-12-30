import {pulseMix} from './recommendations-debug-src.ts'; import {isOwnLibraryTrack,canAttemptPlayback} from '../src/shuffle.ts'
const track = (i, extra={}) => ({ id:`t-${i}`, title:`Track${i}`, artist:`Artist${i%5}`, album:'', duration:130+i, addedAt:1, source:'local', available:true,url:'https://invalid',...extra})
const owned=track(1,{artist:'Лимон', title:'Окно',duration:140}); const external=Array.from({length:40},(_,i)=>track(i+1,{id:`new-${i}`,title:`Song${i}`,artist:`Name${i}`,duration:180,available:true,remote:{ownerId:2,audioId:i,inLibrary:false}}));
console.log(external[0],canAttemptPlayback(external[0], {preferSoundCloud:true}),isOwnLibraryTrack(external[0]))
console.log(pulseMix([owned],external,[],{preferSoundCloud:true},5,40,{energy:.85,dark:.24,novelty:.6},undefined,'new',external).length)
console.log(pulseMix([owned],[],[],{preferSoundCloud:true},5,40,{energy:.85,dark:.24,novelty:.6},undefined,'new',external).length)


