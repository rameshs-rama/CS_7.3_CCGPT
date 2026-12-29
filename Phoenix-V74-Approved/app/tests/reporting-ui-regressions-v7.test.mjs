import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {assertCommitmentEditor} from '../dist/workflow-access.js';
import {seed} from '../dist/data.js';
import {TaskBook} from '../dist/operations.js';
import {assertRoleAccessChange,assertDelegation,roleChangeLog} from '../dist/admin.js';
import {categoryCohort,categoryFilterMatches} from '../dist/category-analytics.js';
// Exercise the actual unmodified UI callback with inert rendering helpers.
// This proves state/guard behaviour, not browser clickability or live concurrency.
const text=fs.readFileSync(new URL('../dist/portal.js',import.meta.url),'utf8');
function original(name,scope){const line=text.split(/\r?\n/).find(l=>l.startsWith('function '+name+'('));assert(line,name+' exists');return new Function(...Object.keys(scope),line+';return '+name+';')(...Object.values(scope));}

test('D10 assignment form retains immutable owner ID when two staff have identical names and roles',()=>{
 const db=seed(),first=db.users.find(u=>u.id==='U2'),second={...first,id:'U-DUPLICATE',email:'other.rithika@example.com'};db.users.push(second);const t={id:'TEST',owner:second.name,ownerId:second.id};let selected,save;const scope={db,assertCommitmentEditor,user:()=>first,active:()=>true,can:()=>true,ticket:()=>t,inScope:()=>true,denied:()=>assert.fail('unexpected denial'),eligibleUsers:()=>[first,second],formModal:(title,html,button,fn)=>save=fn,ownerOptions:(users,id)=>{selected=id;return '';},flow:new TaskBook(db),esc:x=>x,writable:()=>{},log:()=>{},close:()=>{},render:()=>{}};
 original('assignTicket',scope)(t.id);assert.equal(selected,second.id);save({ownerId:selected});assert.equal(t.ownerId,second.id);
});
test('D10 duplicate-name assignment options show distinguishing email while preserving selected ID',()=>{
 const db=seed(),first=db.users.find(u=>u.id==='U2'),second={...first,id:'U-DUPLICATE',email:'other.rithika@example.com'};db.users.push(second);const html=original('ownerOptions',{db,esc:x=>x,roleNames:()=> 'CS Executive'})([first,second],second.id);assert(html.includes(first.email));assert(html.includes(second.email));assert(html.includes('value="U-DUPLICATE" selected'));assert(!html.includes('value="U2" selected'));
});
test('role save rejects revoked authority and blank or normalized duplicate names before mutation',()=>{
 const db=seed();let allowed=true,save;const scope={db,assertDelegation,roleChangeLog,user:()=>db.users[0],now:()=>new Date().toISOString(),can:()=>allowed,denied:()=>{},formModal:(title,html,button,fn)=>save=fn,field:()=>'',esc:x=>x,GRANTS:{read:'Read'},assertRoleAccessChange,adminLog:()=>{},close:()=>{},render:()=>{},toast:()=>{}};original('editRole',scope)();const form={elements:{'grant-read':{checked:true}}},before=JSON.stringify(db.roles);allowed=false;assert.throws(()=>save({name:'New role'},form),/permission/);assert.equal(JSON.stringify(db.roles),before);allowed=true;for(const name of ['   ',' ＣＳ Executive '])assert.throws(()=>save({name},form));assert.equal(JSON.stringify(db.roles),before);save({name:' New reporting role '},form);assert.equal(db.roles.at(-1).name,'New reporting role');
});
test('D14 VOC and drill-down include last IST millisecond and exclude next-day midnight',()=>{
 const db={tickets:[{id:'first',created:'2026-12-10T00:00:00.000+05:30'},{id:'last',created:'2026-12-10T23:59:59.999+05:30'},{id:'next',created:'2026-12-11T00:00:00.000+05:30'}]},filter={from:'2026-12-10',to:'2026-12-10'},insights={brand:'All brands',country:'All countries'};
 const cohort=original('cohort',{db,insights,categoryCohort})(filter.from,filter.to),drilldown=original('filtered',{db,filter,categoryFilterMatches,active:()=>true,matches:()=>true})();assert.deepEqual(cohort.map(t=>t.id),['first','last']);assert.deepEqual(drilldown.map(t=>t.id),['first','last']);
});
