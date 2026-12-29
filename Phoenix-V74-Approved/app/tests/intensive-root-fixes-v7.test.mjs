import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed} from '../dist/data.js';
import {initialiseCatalog,validEmail,normalEmail,normalPhone,contactMatches,usableCategory,syncCategories} from '../dist/catalog.js';
import {renameMaster,capacityChoices} from '../dist/admin.js';
import {categoryFilterMatches} from '../dist/category-analytics.js';
import {customerName,correctionEmail,excludeTestTicketRows,communicationExportRows} from '../dist/cs-records.js';
import * as protection from '../dist/protected-changes.js';
import {requireAction} from '../dist/workflow-access.js';
const source=fs.readFileSync(new URL('../dist/portal.js',import.meta.url),'utf8');
const original=(name,scope)=>{const start=source.indexOf('function '+name+'(');assert(start>=0);const line=source.slice(start).split('\n')[0],next=source.indexOf(name==='completeFollowup'?'\nconst questionUI=':'\nfunction ',start+1),body=line.trimEnd().endsWith('}')?line:source.slice(start,next<0?source.length:next);return new Function(...Object.keys(scope),body+';return '+name)(...Object.values(scope));};
const fixture=()=>{const db=seed();initialiseCatalog(db);return db;};
const noop=()=>{};
function formScope(db){let submit,html='';return {get submit(){return submit;},get html(){return html;},scope:{db,can:()=>true,denied:noop,formModal:(title,body,label,fn)=>{submit=fn;html=body;},field:()=>'',sel:(label,name,arr,v)=>`<select name="${name}">${arr.map(x=>`<option ${x===v?'selected':''}>${x}</option>`).join('')}</select>`,area:()=>'',esc:String,required:(v,m)=>{if(!String(v||'').trim())throw Error(m);return v.trim();},adminLog:noop,close:noop,render:noop,toast:noop,navigate:noop,person:()=> 'Rithika',actor:'U2',now:()=> '2026-12-12T10:00:00Z'}};}

test('IC01 customer create and lookup agree on email validity; invalid record is never saved',()=>{
 const db=fixture(),h=formScope(db);Object.assign(h.scope,{customerName,validEmail,normalEmail,normalPhone,contactMatches,writable:noop});original('addCustomer',h.scope)();const before=db.customers.length;
 assert.throws(()=>h.submit({name:'Test',email:'test@localhost',country:'United Kingdom',phone:''}),/complete email/);assert.equal(db.customers.length,before);assert.equal(contactMatches(db,'test@localhost').valid,false);
 h.submit({name:'Test',email:' TEST.NEW@EXAMPLE.COM ',country:'United Kingdom',phone:''});assert.equal(contactMatches(db,'test.new@example.com').matches.at(-1).id,db.customers.at(-1).id);
});
test('IC04 malformed combined international phone prefix is rejected without rejecting supported formats',()=>{
 const db=fixture();assert.equal(contactMatches(db,'+00447700900001').valid,false);for(const v of ['+44 7700 900001','0044 7700 900001'])assert.equal(contactMatches(db,v).matches[0].id,'CUS-104');
});
test('MC01 archived capacity stays selected during name-only product edit',()=>{
 const db=fixture(),p=db.masters.Products[0];db.masters['Query Filters'].find(x=>x.name===p.capacity).active=false;
 const h=formScope(db);Object.assign(h.scope,{capacityChoices,BRAND:'Phoenix Gravity Water Filters'});original('productEditor',h.scope)(p.id);assert.match(h.html,/<option selected>8 litres/);h.submit({name:'Renamed unit',sku:p.sku,brand:'Phoenix Gravity Water Filters',capacity:'8 litres'});assert.equal(p.capacity,'8 litres');assert.equal(p.name,'Renamed unit');
});
test('MC01 capacity rename updates current product choice but retains historical ticket snapshot',()=>{
 const db=fixture(),r=db.masters['Query Filters'].find(x=>x.name==='8 litres'),t=db.tickets.find(t=>t.capacity==='8 litres');renameMaster(db,'Query Filters',r,'8 litre capacity');assert.equal(db.masters.Products[0].capacity,'8 litre capacity');assert.equal(t.capacity,'8 litres');
});
test('MC02 referenced country rename is blocked before routing or permission values can diverge',()=>{
 const db=fixture(),r=db.masters.Countries.find(x=>x.name==='United Kingdom'),before=JSON.stringify(db);assert.throws(()=>renameMaster(db,'Countries',r,'Great Britain'),/controlled migration/);assert.equal(JSON.stringify(db),before);
 const unused={id:'UNUSED',name:'Unused',active:true};db.masters.Countries.push(unused);renameMaster(db,'Countries',unused,'Unused renamed');assert.equal(unused.name,'Unused renamed');
});
test('MC03 historical channel cohorts stay reachable after repeated rename without rewriting recorded wording',()=>{
 const db=fixture(),r=db.masters['Query Channels'].find(x=>x.name==='Email'),tickets=db.tickets.filter(t=>t.channel==='Email');renameMaster(db,'Query Channels',r,'Gmail');renameMaster(db,'Query Channels',r,'Support email');for(const t of tickets){assert.equal(t.channel,'Email');assert.equal(t.channelId,r.id);assert(categoryFilterMatches(db,t,{channel:'Support email'}));}
});
test('MC04 archived query types disable child category availability and restore it consistently',()=>{
 const db=fixture(),n=db.categoryNodes.find(x=>x.parentId),q=db.masters['Query Types'].find(x=>x.id===n.queryTypeId);assert(usableCategory(db,n));q.active=false;syncCategories(db);assert(!usableCategory(db,n));assert.equal(db.masters.Categories.find(x=>x.id===n.id).active,false);q.active=true;assert(usableCategory(db,n));
});
test('IC02 personal ticket filtering uses staff ID when names collide',()=>{
 const db=fixture();db.users[2].name=db.users[1].name;db.tickets=[{id:'ONE',ownerId:'U2',owner:'Rithika'},{id:'TWO',ownerId:'U3',owner:'Rithika'}];const filter={ownerId:'U2'};const rows=original('filtered',{db,filter,categoryFilterMatches:()=>true,active:()=>true,matches:()=>true})();assert.deepEqual(rows.map(t=>t.id),['ONE']);
});
test('UR03/04 current permission, country scope and trimmed evidence precede customer correction writes',()=>{
 const db=fixture(),u=db.users.find(x=>x.id==='U4'),c=db.customers.find(x=>x.country==='United States');u.roles.push('steward');const h=formScope(db);Object.assign(h.scope,{...protection,openProtectedQueue:noop,user:()=>u,actor:u.id,customer:()=>c,correctionEmail,normalEmail,writable:(grant,t,opt)=>requireAction(db,u,grant,t,opt)});original('correction',h.scope)(c.id);let n=db.corrections.length;assert.throws(()=>h.submit({email:'test.corrected@example.com',reason:'Confirmed identity'}),/country scope/);assert.equal(db.corrections.length,n);
 u.scope='All markets';assert.throws(()=>h.submit({email:'test.corrected@example.com',reason:'   '}),/reason/);assert.equal(db.corrections.length,n);
 h.submit({email:'test.corrected@example.com',reason:'Confirmed identity'});const r=db.corrections.at(-1);Object.assign(h.scope,{ticket:()=>null,log:noop});original('reviewCorrection',h.scope)(r.id);assert.throws(()=>h.submit({result:'Approve',note:'  '}),/meaningful/);assert.equal(r.status,'Pending review');u.scope='United Kingdom';assert.throws(()=>h.submit({result:'Approve',note:'Checked'}),/country scope/);u.scope='All markets';assert.throws(()=>h.submit({result:'Approve',note:'Checked'}),/different authorised reviewer/);
 Object.assign(h.scope,{actor:'U1',user:()=>db.users[0]});original('reviewCorrection',h.scope)(r.id);h.submit({result:'Approve',note:'Checked'});assert.equal(c.email,'test.corrected@example.com');assert(c.aliases.length);assert.equal(r.status,'Approved');
});
test('IC03 whitespace completion evidence cannot settle a customer follow-up',()=>{
 const db=fixture(),t=db.tickets[0],task={id:'TASK-X',ticketId:t.id,sourceType:'ticket',status:'open'};let finished=false;const h=formScope(db);Object.assign(h.scope,{flow:{get:()=>task,finish:()=>finished=true},ticket:()=>t,classificationCompletionIssue:()=>null,writable:noop,ownsWork:()=>true,log:noop,modal:noop,btn:()=>''});original('completeFollowup',h.scope)(task.id);assert.throws(()=>h.submit({outcome:'Customer contacted',note:'   '}),/meaningful/);assert.equal(finished,false);h.submit({outcome:'Customer contacted',note:'Customer confirmed by email'});assert.equal(finished,true);
});
test('AN01 reporting scope excludes test-ticket tasks while keeping unlinked operational tasks',()=>{
 const t={id:'TEST',test:true},scope={ticket:id=>id==='TEST'?t:null,insights:{},reportOwner:'All',reportSource:'All'};const fn=original('reportScope',scope);assert.equal(fn({ticketId:'TEST'}),false);assert.equal(fn({sourceType:'parcel'}),true);
});
test('AN02/04 exports exclude every supported test-ticket reference spelling and related-thread exceptions',()=>{
 const db=fixture();db.tickets[0].test=true;const id=db.tickets[0].id;
 for(const key of ['ticketId','ticket_id','ticket','relatedTicketId','related_ticket_id','id'])assert.equal(excludeTestTicketRows(db,[{[key]:id}]).length,0,key);
 db.v7={messages:[{id:'EX',relatedTicketId:id,ticketId:null,direction:'inbound',text:'test exception'}],outbox:[]};assert.equal(communicationExportRows(db).length,0);
});

