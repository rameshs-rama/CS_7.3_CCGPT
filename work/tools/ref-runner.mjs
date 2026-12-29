// Runs steps against the untouched revision 18 modules and reports the resulting state.
// Protocol: one JSON object per line in, one per line out.
//   {"reset":true}                       rebuild the synthetic state at the anchor
//   {"at":"ISO","as":"U2","run":"js"}    evaluate js with db, flow, user, now and every module export in scope
//   {"state":true}                       return the whole state
import {createInterface} from 'node:readline';
import {readdirSync} from 'node:fs';
import {referenceState,load,ANCHOR} from './export-seed.mjs';
import {freezeClock} from './frozen-clock.mjs';
const modules={};
for(const f of readdirSync(new URL('../app/dist/',import.meta.url)))if(f.endsWith('.js')&&f!=='portal.js')Object.assign(modules,await load(f));
let db,flow,now=ANCHOR,as='U2';
async function reset(){({db}=await referenceState());as='U2';now=ANCHOR;freezeClock(now);flow=new modules.TaskBook(db,{clock:()=>now,actor:()=>as==='system'?{id:'system',name:'Workflow'}:db.users.find(u=>u.id===as)});}
await reset();
for await(const line of createInterface({input:process.stdin})){
 const step=JSON.parse(line);let out;
 try{
  if(step.reset)await reset();
  if(step.at){now=step.at;freezeClock(now);}
  if(step.as)as=step.as;
  if(step.run){
   const names=['db','flow','user','now','input',...Object.keys(modules)];
   const fn=new Function(...names,!step.run.startsWith('(')&&step.run.includes('return')?step.run:'return ('+step.run+')');
   out={value:fn(db,flow,as==='system'?{id:'system',name:'Workflow'}:db.users.find(u=>u.id===as),now,step.input,...Object.values(modules))??null};
  }else out=step.state?{value:db}:{value:true};
 }catch(error){out={error:error.message};}
 process.stdout.write(JSON.stringify(out)+'\n');
}
