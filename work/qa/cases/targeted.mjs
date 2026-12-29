import {boot} from '../replay/evidence/desk-fixture.mjs';
import assert from 'node:assert/strict';
import {writeFileSync,mkdirSync} from 'node:fs';
import {cohortMetrics} from '../../app/dist/category-analytics.js';
import {recordMatches} from '../../app/dist/cs-records.js';
import {contactMatches} from '../../app/dist/catalog.js';
const results=[];
function snapshot(f,key){
 f.role('U1');f.nav('exports');f.act('export-demo-package');const a=f.get('dialog[open] a[download]');
 const raw=decodeURIComponent(a.getAttribute('href').split(',').slice(1).join(','));
 const data=JSON.parse(raw);assert.equal(data.manifest.length,33);assert(data.metadata.simulation&&!data.metadata.liveConnections);
 for(const m of data.manifest)assert.equal(data.datasets[m.dataset].length,m.rows);
 writeFileSync(dir+key+'.json',raw);f.dlg('close');return data.datasets;
}
const RealDate=Date;
let at=Date.parse('2026-12-24T08:04:00.000Z');
globalThis.Date=class extends RealDate{constructor(...vs){super(...vs.length?vs:[at])}static now(){return at}};
const dir='evidence/targeted/';
mkdirSync(dir,{recursive:true});
const save=(f,key)=>{
 const link=f.get('dialog[open] a[download]');
 const file=decodeURIComponent(link.getAttribute('href').split(',').slice(1).join(','));
 assert(file.startsWith('\ufeff'));writeFileSync(dir+key+'.csv',file);f.dlg('close');return file;
};
async function run(id,title,fn){
 const f=await boot();
 try{const details=await fn(f);f.check();results.push({id,title,status:'pass',details});console.log('PASS',id)}
 catch(e){results.push({id,title,status:'FAIL',message:e.message.slice(0,200)});console.log('FAIL',id,e.stack.slice(0,450));process.exitCode=1}
 f.w.close();
}
await run('T1','Review interception on Open, Missed, History and CSV',f=>{
 f.role('U2');f.nav('reviews');f.act('ticket','V7-RESOLVED');f.act('v7-review','V7-RESOLVED');f.submit({});f.dlg('v7-review-outcome','REVIEW-V7-1|unknown');f.dlg('v7-review-preference','V7-RESOLVED');f.submit({preference:'Do not request reviews',reason:'No more reminders'});f.dlg('close');
 const ds=f.data(),task=ds.followups.find(t=>t.sourceType==='review');assert(task&&task.status==='open');
 const exportReview=(key,act='tasks-export')=>{f.act(act);const file=save(f,key);assert(file.includes(task.id)&&file.includes('"review"'));return file};
 f.nav('tasks');f.input('#task-source','review');assert(exportReview('review-open').includes('"open"'));
 at+=86400000;
 f.nav('insights');f.act('date-range');f.submit({from:'2026-12-23',to:'2026-12-24'});f.input('#report-source','review');assert(exportReview('review-missed','report-export').includes(task.dueAt));
 f.role('U2');f.nav('reviews');f.act('v7-review-record','REVIEW-V7-1');f.dlg('v7-review-stop','REVIEW-V7-1');
 f.submit({outcome:'Stopped or nothing pending',evidence:'Verified queue record DEMO-88',confirmed:true});f.dlg('close');
 f.role('U1');f.nav('tasks');f.act('task-view','History');f.input('#task-source','review');const final=exportReview('review-history');
 const updated=f.data().followups.find(t=>t.id===task.id);assert(updated.firstMissedAt&&updated.completedAt&&updated.status!=='open');assert(final.includes(updated.completedAt));
 return {id:task.id,dueAt:task.dueAt,missed:updated.firstMissedAt,completed:updated.completedAt};
});
await run('T2','Same contact across valid international spellings and search by linked reference',f=>{
 const db=f.data();db.tickets=db.tickets.map(t=>({...t,id:t.ticket_id,customerId:t.customer_id}));
 const uk=['+44 (0) 7700-900001','447700900001','00447700900001','+44 7700 900001'];const keys=uk.map(s=>contactMatches(db,s).matches.map(c=>c.id));assert(keys.every(a=>a.length===1&&a[0]===keys[0][0]));
 for(const x of ['+44+7700900001','++447700900001','+00447700900001'])assert(!contactMatches(db,x).valid);
 const id=keys[0][0],c=db.customers.find(c=>c.id===id);
 for(const q of [...uk,c.email,'DEMO-104'])assert(recordMatches(db,c,q));
 assert(!recordMatches(db,c,'resolutionDue'));assert(!recordMatches(db,c,'absent@not-a-demo.invalid'));
 const france={customers:[{id:'fr',phone:'+33612345678'}]};assert.equal(contactMatches(france,'+33 (0)6 12 34 56 78').matches[0].id,'fr');
 return {uk,id,checkedFrance:true}
});
await run('T3','Customer wait, imported records and separate ticket-entry metrics',f=>{
 const db={masters:{'Query Types':[]},categoryNodes:[]},row=(lag,elapsed)=>({received:new Date(at-(elapsed+lag)*3600000).toISOString(),created:new Date(at-elapsed*3600000).toISOString(),resolvedAt:new Date(at).toISOString(),status:'Closed',resolutionDue:new Date(at+(72-lag-elapsed)*3600000).toISOString(),slaBasis:'Customer receipt · 72 hours'});
 const old={...row(50,2),slaBasis:undefined},unverified={...row(8,3),slaBasis:'Receipt unavailable'};
 const m=cohortMetrics(db,[row(240,1),row(1,2),old,unverified],new Date(at).toISOString());
 assert.deepEqual([m.receiptWaitHours,m.receiptCount,m.entryLagMinutes,m.lagCount,m.medianHours,m.onTimeRate],[122,2,7230,2,2,75]);return m;
});
await run('T4','Custom dates and country carry to Questions and back',f=>{
 f.role('U1');f.nav('insights');f.act('date-range');f.submit({from:'2026-12-16',to:'2026-12-23'});f.input('#category-insight-country','United Kingdom');f.input('#category-insight-channel','Chat');f.click('[data-insight-view=questions]');
 assert.deepEqual(['from','to','country','channel'].map(k=>f.get('#voc-'+k).value),['2026-12-16','2026-12-23','United Kingdom','Chat']);
 f.input('#voc-country','France');f.click('[data-insight-view=tickets]');assert.equal(f.get('#category-insight-country').value,'France');assert(f.content().includes('2026-12-16'));return {from:'2026-12-16',to:'2026-12-23',channel:'Chat',finalMarket:'France'}
});
await run('T5','French knowledge version retained for authorised reviewer only',f=>{
 f.role('U2');f.nav('inbox');f.act('v7-sample');f.submit({scenario:'8 L filter dimensions',mailboxId:'fr'});const id=f.content('h1').split(' ')[0];f.act('claim');f.act('questions-open');f.submit();f.act('v7-conversation',id);f.dlg('v7-email-reviewed');if(f.all('dialog[open]').length)f.dlg('close');
 f.act('ai-draft',id);f.submit();f.click('#ai-approve');f.click('#ai-use');f.input('#v7-final-confirm',true);f.submit({},'#v7-reply-form');f.click('dialog[open] [data-act=v7-reply-outcome][data-arg$="|accepted"]');if(f.all('dialog[open]').length)f.dlg('close');
 const make=(u,name)=>{f.role(u);f.nav('exports');if(u==='U4')assert.equal(f.all('main a[download]').length,0);f.submit({dataset:'Communications',q:id},'#export-form');if(u==='U4'){assert.equal(f.all('dialog[open] a[download]').length,0);assert.match(f.content('#toast'),/No matching rows in your download scope/);return '';}return save(f,name)};
 const global=make('U1','fr-authorised'),limited=make('U4','fr-redacted');
 assert(global.includes('hauteur disponible'));assert(!limited.includes('hauteur disponible'));assert(global.includes(id)&&!limited.includes(id));
 f.role('U1');f.nav('ai-insights');f.act('ai-report-export');const data=save(f,'ai-staff');assert(data.includes('actor_id')&&data.includes('sent_by_id')&&data.includes('U2'));
 const detail=snapshot(f,'ai-proof');assert(detail.aiDrafts.length&&detail.aiEvents.length);
 return {id,globalBytes:global.length,limitedBytes:limited.length}
});
await run('T6','Import and parcel history and retained Gmail and AI test records',f=>{
 f.role('U1');f.nav('customers');f.act('import');f.dlg('import-publish');if(f.all('dialog[open]').length)f.dlg('close');
 f.role('U6');f.nav('logistics');f.act('unmatched');f.submit({reference:'TEST-UK-73',warehouse:'United Kingdom',proof:'Training parcel label'});f.dlg('close');
 f.role('U1');f.nav('connections');f.act('setup-gmail','uk');f.dlg('setup-gmail-auth','uk');f.submit({confirmed:true});f.dlg('setup-gmail-route','uk');f.submit();f.dlg('setup-gmail-test','uk');f.submit({result:'Google access rejected'});f.dlg('close');
 f.nav('connections');f.act('setup-ai');f.submit({provider:'Anthropic',monthlyBudgetUSD:'7.25'});f.act('setup-ai-test');f.submit({result:'Budget limit reached'});
 const data=snapshot(f,'operations');
 assert.equal(data.importBatches.length,1);assert.equal(data.unmatchedParcels[0].reference,'TEST-UK-73');
 const ticket=data.tickets.find(t=>t.ticket_id==='LEGACY-901');assert.equal(ticket.sla_basis,'Existing target retained');
 const gmail=data.gmailSetup.find(g=>g.id==='uk'),ai=data.aiSetup[0];
 assert.equal(gmail.test.result,'rejected');assert.equal(data.gmailSetup.length,3);assert.equal(ai.test.result,'budget');assert(ai.history.length&&gmail.history.length);
 return {imported:ticket.ticket_id,parcel:data.unmatchedParcels[0].id,gmail:gmail.test,ai:ai.test}
});
await run('T7','Same display name, separate staff IDs across AI events and CSV',f=>{
 f.role('U1');f.nav('users');f.act('user-edit','U3');f.submit({name:'Rithika'});assert(!f.d.querySelector('dialog[open]'));
 for(const [u,m] of [['U2','uk'],['U3','us']]){
  f.role(u);f.nav('inbox');f.act('v7-sample');f.submit({scenario:'8 L filter dimensions',mailboxId:m});const id=f.content('h1').split(' ')[0];
  f.act('claim');f.act('questions-open');f.submit();f.act('v7-conversation',id);f.dlg('v7-email-reviewed');if(f.all('dialog[open]').length)f.dlg('close');
  f.act('ai-draft',id);f.submit();f.dlg('close');
 }
 f.role('U1');f.nav('ai-insights');f.act('ai-report-export');const raw=save(f,'ai-namesakes');
 const data=snapshot(f,'ai-namesakes');const people=data.aiEvents.filter(e=>e.type==='Draft generated').map(e=>[e.actor,e.actorId]);
 assert.deepEqual(people,[['Rithika','U2'],['Rithika','U3']]);assert(raw.includes('"Rithika","U2"')&&raw.includes('"Rithika","U3"'));
 return people;
});
writeFileSync('evidence/targeted.json',JSON.stringify(results,null,2));process.exit(process.exitCode||0);
