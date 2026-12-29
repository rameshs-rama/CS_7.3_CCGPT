import {boot} from '../replay/evidence/desk-fixture.mjs';
import {writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const f=await boot(), files=new Map(),results=[];
const w=f.w;
let sequence=0;w.URL.revokeObjectURL=url=>files.delete(url);w.URL.createObjectURL=b=>{const id='blob:https://desk.demo.invalid/'+ ++sequence;files.set(id,b);return id;};
const read=b=>new Promise((resolve,reject)=>{const r=new w.FileReader();r.onload=()=>resolve(Buffer.from(r.result));r.onerror=reject;r.readAsArrayBuffer(b)});
const history=()=>f.all('main a[download]');
f.role('U1');f.nav('exports');
const links=[];
for (const format of ['csv','json']){
 if(format==='csv')f.submit({dataset:'Tickets'},'#export-form');else f.act('export-demo-package');
 const a=f.get('dialog[open] a[download]'),name=a.download,href=a.getAttribute('href'),b=files.get(href);
 assert(b);assert.equal(b.type,(format==='csv'?'text/csv':'application/json')+';charset=utf-8');
 const raw=await read(b);
 if(format==='csv'){
   assert(raw.subarray(0,3).equals(Buffer.from([239,187,191])));
   assert(raw.toString().includes('\r\n'));assert.equal(raw.toString().replaceAll('\r\n','\n'),f.get('#export-csv').value);
 }else{
   const data=JSON.parse(raw.toString());assert.equal(data.manifest.length,33);assert.equal(data.metadata.liveConnections,false);
   assert.equal(data.metadata.exportedBy.id,'U1');assert.equal(raw.toString(),f.get('#demo-data-json').value);
 }
 f.dlg('close');
 const current=history().find(x=>x.download===name);
 assert.equal(current?.getAttribute('href'),href);
 assert(raw.equals(await read(files.get(current.getAttribute('href')))));
 links.unshift(href);
 assert.deepEqual(history().map(x=>x.getAttribute('href')),links);
 results.push({name,bytes:raw.length,immediateHistory:true,repeatMatches:true});
}
for(const actor of ['U4','U5','U7']){f.role(actor);f.nav('exports');assert.equal(history().length,0);assert.equal(f.all('main [data-act="export-demo-package"]').length,0)}
assert.equal(files.size,0,'Actor switch must revoke raw file links');f.role('U1');f.nav('exports');assert.equal(history().length,2);for(const a of history()){assert(!links.includes(a.href));assert.equal((await read(files.get(a.href))).length,results.find(x=>x.name===a.download).bytes);}
f.submit({dataset:'Tickets',q:'NO-SUCH-TICKET-7822'},'#export-form');
assert.equal(files.size,2);assert.equal(history().length,2);assert(!f.d.querySelector('dialog[open]'));
f.check();writeFileSync('evidence/download-history.json',JSON.stringify({result:'PASS',results,restricted:['U4','U5','U7'],ownerRestore:true,emptyNoFile:true},null,2));console.log('PASS',results);
