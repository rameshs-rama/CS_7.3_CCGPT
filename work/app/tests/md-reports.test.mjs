import {initAI} from '../dist/ai-assist-v7.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {seed} from '../dist/data.js';
import {initialiseCatalog} from '../dist/catalog.js';
import {initialiseOperations} from '../dist/operations.js';
import {prepareV7} from '../dist/v7-bootstrap.js';
import {initAIAccess} from '../dist/access-v7.js';
import {createAIUI} from '../dist/ai-ui-v7.js';
import {questionAnalytics,questionMatches,questionMetrics,questionScope,questionExportRows,questionSummaryRows} from '../dist/question-analytics.js';
import {reportDateRange} from '../dist/category-analytics.js';
import {bindInsightViews,refreshCategoryScope} from '../dist/question-insights.js';
import {searchLabel,canRetrieve,scopeOf,projectDownload,downloadAllowed,setExtraMarkets,exportView,auditDownload} from '../dist/approved-exports.js';
import {exportHistoryVisible} from '../dist/export-access-v7.js';
import {demoDataExport} from '../dist/cs-records.js';
const at='2026-12-24T10:00:00Z',dates={from:'2026-12-17',to:'2026-12-23'};
function base(){
 const db=seed();initialiseCatalog(db);initialiseOperations(db,at);prepareV7(db,at);initAIAccess(db,at);initAI(db,at);
 return {db,admin:db.users[0],uk:db.users.find(x=>x.id==='U4'),head:db.users.find(x=>x.id==='U5')};
}
function activity(){
 const {db,admin}=base(),rows=[],status=[],els={};
 const reset=()=>{for(const s of ['#ai-report-form','#ai-from','#ai-to','#ai-store','#activity-status','[data-act="ai-report-export"]'])els[s]={value:''}};
 const ticketID=db.tickets.find(t=>!t.test&&t.country==='United Kingdom').id;
 db.v7.ai.events=[{ticketId:ticketID,at,storeId:'uk',actorId:admin.id,actor:admin.name,type:'Draft used in reply'}];
 globalThis.document={querySelector:s=>els[s]};
 const echo=(...x)=>x.join(' ');
 const ui=createAIUI({db,user:()=>admin,can:()=>true,now:()=>at,head:echo,card:echo,table:echo,stats:echo,esc:echo,fmt:echo,field:echo,btn:echo,toast:s=>status.push(s),render:()=>ui.insights(),shell:s=>{reset();status.push(s);els['#ai-store'].value=s.includes('Phoenix France · Recorded')?'fr':s.includes('Phoenix UK · Recorded')?'uk':'all'},downloadRows:(n,r,criteria)=>rows.push({n,r,criteria})});
 ui.insights();
 return {db,admin,rows,els,status,select:m=>{els['#ai-store'].value=m;els['#ai-store'].onchange()},download:()=>ui.action('ai-report-export',''),ui};
}
test('MD-08-T01 Immediate market change cannot release UK rows as France',async()=>{
 const a=activity();a.select('fr');a.download();assert.equal(a.rows.length,0);await Promise.resolve();a.download();assert.deepEqual(a.rows[0].r,[]);assert.match(a.rows[0].criteria,/France/);
});
test('MD-08-T02 Superseded France selection never replaces final UK result',async()=>{
 const a=activity();a.select('fr');a.select('uk');await Promise.resolve();a.download();assert.match(a.rows[0].criteria,/UK/);assert.equal(a.rows[0].r[0].store,'uk');
});
test('MD-08-T03 Pending or reversed dates block the download',()=>{
 const a=activity();a.els['#ai-from'].value='2026-12-21';a.els['#ai-from'].oninput();a.download();assert.equal(a.rows.length,0);
 a.els['#ai-to'].value='2026-12-20';a.els['#ai-report-form'].onsubmit({preventDefault(){}});a.download();assert.equal(a.rows.length,0);assert.equal(a.els['[data-act="ai-report-export"]'].disabled,true);
});
test('MD-08-T04 Failed refresh clears the prior snapshot and empty results show explicitly',async()=>{
 const a=activity();a.select('fr');await Promise.resolve();assert.match(a.els['#activity-status'].textContent,/No activity/);
 a.db.v7.ai=null;a.ui.insights();a.download();assert.equal(a.rows.length,0);assert(a.status.some(s=>s.includes('Initialize AI demonstration settings')));
});
test('MD-08-T05 A composer use is attributed to activity, with no send',()=>{
 const a=activity();a.download();assert.equal(a.rows[0].r.length,1);assert.equal(a.rows[0].r[0].action,'Draft used in reply');assert.equal(a.rows[0].r[0].sent_by_id,'');
});
function switchTo(state,view){
 const el={dataset:{insightView:view}};
 bindInsightViews({state,root:{querySelectorAll:()=>[el],querySelector:()=>null},now:()=>at,render(){}});
 el.onclick();
}
test('MD-09-T01 Seven-day ticket drill carries an explicit interval into Questions',()=>{
 const a={...dates,appliedPeriod:true};switchTo(a,'questions');assert.equal(a.questionReport.from,dates.from);assert.equal(a.questionReport.to,dates.to);
});
test('MD-09-T02 Compatible filters travel both ways and orphaned children cause a warning',()=>{
 const filters={country:'France',productId:'SKU-1',channel:'Email',queryTypeId:'QUE-2',childId:'removed',parentId:'P1'};
 const s={...dates,...filters,customDates:true};switchTo(s,'questions');switchTo(s,'tickets');for(const [k,v] of Object.entries(filters))assert.equal(s[k],v);
 assert.match(refreshCategoryScope({categoryNodes:[{id:'P1',queryTypeId:'QUE-2'}]},s),/cleared/);assert.equal(s.childId,'');
});
test('MD-09-T03 Direct entry defaults and reset keep their distinct period boundaries',()=>{
 const {db}=base();const r=questionAnalytics(db,{},at);assert.equal(r.range.to,'2026-12-24');assert.equal(r.range.days,30);
 const a={view:'questions',questionReport:{},customDates:true,...dates};switchTo(a,'tickets');assert.equal(a.to,'2026-12-23');assert.equal(a.from,'2026-11-24');
 const linked={...dates,appliedPeriod:true};switchTo(linked,'questions');linked.questionReport={};switchTo(linked,'tickets');switchTo(linked,'questions');assert(!linked.questionReport.appliedPeriod);assert.notEqual(linked.questionReport.from,dates.from);
});
const inside='2026-12-23T18:29:59.999Z';
function paired(){
 const {db,uk}=base();
 const make=(n,q,country='United Kingdom')=>({id:'DEMO-'+n,contactId:'DEMO-1001',customerId:'CUS-104',country,created:inside,questions:Array.from({length:q},(_,i)=>({id:'DEMO-'+n+'-Q'+(i+1),text:'filter sizes',createdAt:inside,categoryId:'QCAT-1',queryTypeId:'QUE-2',status:'Answered',immediate:true}))});
 db.tickets=[make(1001,1),make(1002,1)];db.tickets[0].relatedTicketIds=['DEMO-1002'];db.tickets[1].relatedTicketIds=['DEMO-1001'];
 return {db,uk,make};
}
test('MD-09-T04 Only 180 same-cohort questions on 100 tickets contribute to 1.8',()=>{
 const {db,make}=paired();
 db.tickets=Array.from({length:100},(_,i)=>make(1001+i,i<80?2:1));
 const extra=make(2000,750);extra.created='2026-10-10T10:00:00Z';db.tickets.push(extra);
 const r=questionAnalytics(db,dates,at);assert.equal(r.metrics.questions,930);assert.deepEqual(r.ticketCohort,{tickets:100,questions:180,perTicket:1.8});
});
test('MD-09-T05 IST midnight end is exclusive, equal preceding period and matching CSV totals',()=>{
 const {db}=paired(),range=reportDateRange(dates.from,dates.to);
 assert.equal(range.previousFrom,'2026-12-10');assert.equal(range.previousTo,'2026-12-16');
 db.tickets[1].questions[0].createdAt='2026-12-23T18:30:00Z';const r=questionAnalytics(db,dates,at);
 const total=questionSummaryRows(r,at)[0];assert.equal(total.questions,1);assert.equal(total.to_ist,dates.to);assert.equal(total.from_ist,dates.from);
});
test('MD-10-T01 Exact ticket is isolated even when it forms the shared contact ID',()=>{
 const {db}=paired();const row=questionAnalytics(db,{...dates,q:'demo-1001'},at).rows;assert.deepEqual(row.map(x=>x.ticket_id),['DEMO-1001']);assert.equal(questionScope(db,'DEMO-1001'),'exact_ticket');
});
test('MD-10-T02 Explicitly include related questions and count contact once',()=>{
 const {db}=paired();const rows=questionAnalytics(db,{...dates,q:'DEMO-1002',includeLinked:true},at).rows,m=questionMetrics(rows,at);
 assert.deepEqual([m.questions,m.tickets,m.contacts],[2,2,1]);assert.equal(questionScope(db,'DEMO-1002',true),'ticket_with_linked');
});
test('MD-10-T03 An earlier expanded query cannot widen a later exact match',()=>{
 const {db}=paired();const row=questionExportRows(db)[1];assert(questionMatches(db,row,'DEMO-1001',true));assert(!questionMatches(db,row,'DEMO-1001'));
});
test('MD-10-T04 Partial and ordinary search still find both questions',()=>{
 const {db}=paired();for(const q of ['filter sizes','DEMO-10','maya.demo@example.com'])assert.equal(questionAnalytics(db,{...dates,q},at).rows.length,2);
});
test('MD-10-T05 Hidden sibling and its identifiers are absent from permitted fields',()=>{
 const {db,uk}=paired();db.tickets[0].country='United States';
 const rows=projectDownload(db,uk,'support-questions',questionExportRows(db)).rows;
 assert.equal(rows.length,1);assert(!JSON.stringify(rows).includes('DEMO-1001'));assert.equal(rows[0].email,undefined);assert.equal(exportView(db,uk).tickets.length,1);
 db.tickets.push({...db.tickets[1],id:'DEMO-1003',questions:[{...db.tickets[1].questions[0],id:'DEMO-1003-Q1'}]});
 const siblings=projectDownload(db,uk,'support-questions',questionExportRows(db)).rows;
 assert.equal(siblings.length,2);assert.equal(new Set(siblings.map(r=>r.contact_id)).size,1);assert(!JSON.stringify(siblings).includes('DEMO-1001'));
});
test('MD-11-T01 Both shared ticket paths restrict downloads, without changing shared records',()=>{
 const {db,uk}=base();const t=db.tickets.find(x=>x.id==='DEMO-309');assert.equal(t.country,'United States');
 for(const path of ['support-tickets','filtered-tickets','insights-created-cohort'])assert.equal(projectDownload(db,uk,path,[{ticket_id:t.id}]).rows.length,0);
 assert.equal(db.tickets.find(x=>x.id===t.id),t);
 for(const q of ['maya.demo@example.com','+44 7700 900001','DEMO-309'])assert.equal(searchLabel(db,uk,q),'Search applied');
 assert.equal(searchLabel(db,uk,'DEMO-104'),'Search DEMO-104');
 const task={source_type:'call',source_id:'CALL-T',task_id:'TASK-X'};db.v7.cloudtalk={calls:[{id:'CALL-T',marketId:'us'}]};
 assert.equal(projectDownload(db,uk,'follow-ups',[task]).rows.length,0);
 assert.equal(projectDownload(db,db.users.find(x=>x.id==='U5'),'follow-ups',[task]).rows.length,1);
});
test('MD-11-T02 CS and developer have no operational CSV or JSON rights',()=>{
 const {db}=base();for(const id of ['U2','U-DEVELOPER']){
  const u=db.users.find(x=>x.id===id);assert(u);
  for(const key of ['support-tickets','support-v7-complete-demo-data','voc-questions-2026'])assert(!downloadAllowed(db,u,key));assert.throws(()=>demoDataExport(db,u,at));
 }
});
test('MD-11-T03 Mixed markets, role-specific projections and full-scope administrator JSON',()=>{
 const {db,uk,admin,head}=base(),rows=[{ticket_id:'DEMO-309',country:'United States',secretNote:'forbidden'},{country:'United Kingdom',status:'Open'}];
 assert.equal(projectDownload(db,uk,'support-tickets',rows).rows.length,1);
 const out=projectDownload(db,head,'support-tickets',rows).rows;assert.equal(out.length,2);assert.equal(out[0].secretNote,undefined);
 assert(!downloadAllowed(db,head,'support-v7-complete-demo-data'));assert(downloadAllowed(db,admin,'support-v7-complete-demo-data'));
 admin.scope='France';assert(!downloadAllowed(db,admin,'support-v7-complete-demo-data'));assert.throws(()=>demoDataExport(db,admin,at));
});
test('MD-11-T04 Wider permission is explicit, logged, creator-only and revoked even on regrant',()=>{
 const {db,uk,admin,head}=base();assert.throws(()=>setExtraMarkets(db,head,uk.id,['United States'],at));
 setExtraMarkets(db,admin,uk.id,['United States'],at);
 const row={name:'support-tickets',fileId:'F1',actorId:uk.id,grantStamp:scopeOf(db,uk).stamp};
 assert(canRetrieve(db,uk,row));assert(!canRetrieve(db,head,row));assert(exportHistoryVisible(db,uk,row));
 setExtraMarkets(db,admin,uk.id,[],at);assert(!exportHistoryVisible(db,uk,row));setExtraMarkets(db,admin,uk.id,['United States'],at);assert(!canRetrieve(db,uk,row));
 auditDownload(db,uk,row.name,'Denied','Filter',0,[],at);assert.match(db.adminLog[0].text,/Denied/);assert.equal(db.adminLog.length,4);
});
test('MD-11-T05 Purpose-specific files deny unrelated datasets and nested or sensitive details',()=>{
 const {db}=base();for(const [id,name] of [['finance','support-refunds'],['logistics','support-returns'],['steward','support-customers']]){
  const role=db.roles.find(r=>r.id===id),u={id:'TEST-'+id,roles:[id],scope:'All markets',status:'Active'};db.users.push(u);
  if(!role.grants.includes('export')){assert(!downloadAllowed(db,u,name));role.grants.push('export')}
  const r=projectDownload(db,u,name,[{id:'R',country:'France',reason:{internal:'blocked'},financialReference:'secret',history:['sensitive']}]).rows;
  assert.equal(r[0].id,'R');assert(!JSON.stringify(r).match(/blocked|secret|sensitive/));assert(!downloadAllowed(db,u,'support-questions'));
 }
});
