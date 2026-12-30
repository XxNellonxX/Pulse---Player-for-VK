// Isolated fixture server: holds one audio request open, serves the next file normally.
import { createServer } from 'node:http';
const sample=Buffer.alloc(44+16000*2);sample.write('RIFF');sample.writeUInt32LE(16000*2+36,4);sample.write('WAVE',8);sample.write('fmt ',12);sample.writeUInt32LE(16,16);sample.writeUInt16LE(1,20);sample.writeUInt16LE(1,22);sample.writeUInt32LE(16000,24);sample.writeUInt32LE(32000,28);sample.writeUInt16LE(2,32);sample.writeUInt16LE(16,34);sample.write('data',36);sample.writeUInt32LE(16000*2,40);
let state='pending';const server=createServer((req,res)=>{if(req.url==='/status'){res.end(state);return}if(req.url==='/audio'){if(state==='pending')return;state='served';res.writeHead(200,{'Content-Type':'audio/wav','Access-Control-Allow-Origin':'*','Content-Length':sample.length});res.end(sample);return}res.statusCode=404;res.end()});
server.listen(5194,'127.0.0.1',()=>console.log('READY'));
