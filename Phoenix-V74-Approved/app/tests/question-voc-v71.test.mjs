import assert from 'node:assert/strict';
import test from 'node:test';
import {seed} from '../dist/data.js';
import {initialiseCatalog} from '../dist/catalog.js';
import {prepareV7} from '../dist/v7-bootstrap.js';
import {initialiseOperations,TaskBook} from '../dist/operations.js';
import {initialiseQuestions,prepareQuestions,recordQuestions,linkTickets,updatePrimaryQuestion} from '../dist/questions.js';
import {categoryAnalytics,initialiseCategorySnapshots} from '../dist/category-analytics.js';
import {renderCategoryInsights} from '../dist/category-analytics-ui.js';
import {csvText,demoDataExport,ticketExportRows,recordMatches,classifyTicketRecord,classificationCompletionIssue} from '../dist/cs-records.js';
import {initEmail,classifyEmailTicket} from '../dist/email-v7.js';
import {questionAnalytics,questionExportRows,questionMetrics,questionSummaryRows} from '../dist/question-analytics.js';

const at='2026-12-11T12:00:00Z',today='2026-12-11',period={from:today,to:today};
const ask=(category='QCAT-1',productIds=['SKU-1'],opts={})=>({
 queryTypeId:'QUE-2',mainCategoryId:'MAIN-7',childCategoryId:category,productIds,status:'Answered',...opts
});
const complaint=()=>ask('CAT-1',['SKU-4'],{queryTypeId:'QUE-1',mainCategoryId:'MAIN-1'});
const pending=()=>ask('QCAT-4',[],{status:'Follow-up',ownerId:'U2',dueAt:'2026-12-11T18:00'});
function fixture(){
 const db=seed();initialiseCatalog(db);initialiseOperations(db,at);prepareV7(db,at);initialiseQuestions(db);initialiseCategorySnapshots(db,at);
 const admin=db.users.find(u=>u.id==='U1'),agent=db.users.find(u=>u.id==='U2');
 let clock=at;
 const flow=new TaskBook(db,{clock:()=>clock,actor:()=>agent});flow.seed();
 const base=db.tickets[0];
 const fresh=(id,options={})=>{
  const t={...structuredClone(base),id,channel:'Call',channelId:'QUE-3',created:at,workerId:agent.id,ownerId:agent.id,status:'Open',test:false,...options};
  db.tickets.push(t);return t;
 };
 const t=fresh('VOC-001');
 const add=(rows,ticket=t,opts={})=>{
  const qs=prepareQuestions(db,ticket,agent,rows,clock,{initial:!ticket.questions,...opts});
  recordQuestions(ticket,qs,flow);return qs;
 };
 return {db,admin,agent,flow,fresh,t,add,tick:value=>clock=value};
}
const snapshot=({db},filters={},stamp=at)=>questionAnalytics(db,filters,stamp);

test('follow-up and task CSV searches isolate the linked question even for Q1 and Q10, keeping customer and order lookups',()=>{
 const {db,t,add,flow,agent}=fixture();
 const qs=add(Array.from({length:10},(_,i)=>({...pending(),text:i===0?'Only the first question':'Question '+(i+1)})));
 const generic=flow.create({ticketId:t.id,title:'Other task',ownerId:agent.id,dueAt:qs[0].dueAt});
 t.events.push({type:'Questions recorded',text:qs.map(q=>q.id+' '+q.taskId+' '+q.text).join(' | ')});
 const tasks=db.tasks.filter(x=>x.ticketId===t.id);
 const exported=tasks.map(x=>({ticket_id:t.id,task_id:x.id,question_id:x.questionId||'',source_type:x.sourceType,source_id:x.sourceId,stage:x.step}));
 const customer=db.customers.find(c=>c.id===t.customerId);
 for(const rows of [tasks,exported]){
  const matches=query=>rows.filter(r=>recordMatches(db,r,query)).map(r=>r.task_id||r.id);
  for(const query of [qs[0].id.toLowerCase(),qs[0].taskId,qs[0].text])assert.deepEqual(matches(query),[qs[0].taskId]);
  assert.deepEqual(matches(qs.at(-1).id),[qs.at(-1).taskId]);
  assert.deepEqual(matches(generic.id),[generic.id]);
  for(const query of [t.order,customer.email,customer.phone,t.id])assert.equal(matches(query).length,11);
 }
 assert(recordMatches(db,t,qs[0].text));
});

test('Questions dataset and Insights distinguish Q1 from Q10, including cross-references and mixed case',()=>{
 const f=fixture(),qs=f.add(Array.from({length:10},()=>ask()));
 qs.at(-1).text='See also '+qs[0].id;
 const other=f.add([ask()],f.fresh('VOC-002'))[0];
 const rows=questionExportRows(f.db);
 for(const [query,expected] of [[qs[0].id.toLowerCase(),[qs[0].id]],[qs[9].id,[qs[9].id]],[' Q1 ',[qs[0].id,other.id]],['q10',[qs[9].id]],['q11',[]]]){
  assert.deepEqual(rows.filter(row=>recordMatches(f.db,row,query)).map(r=>r.question_id),expected);
  assert.deepEqual(snapshot(f,{q:query}).rows.map(r=>r.question_id),expected);
 }
});

test('initial email review cannot be bypassed by a manager correction or generic completion, later corrections remain available',()=>{
 const {db,admin}=fixture();initEmail(db,at);
 const t=db.tickets.find(x=>x.email?.initialClassification),task=db.tasks.find(x=>x.ticketId===t.id&&x.step==='email-initial-classification');
 t.workerId=admin.id;
 const form={...ask('CAT-12'),baseVersion:t.version,reason:'Checked initial classification'};
 const before=structuredClone(t);
 assert.match(classificationCompletionIssue(task,t),/Review email questions/);
 assert.throws(()=>classifyTicketRecord(db,t,admin,form,at),/Review email questions/);
 assert.deepEqual(t,before);assert.equal(task.status,'open');
 classifyEmailTicket(db,t.id,admin,form,at);
 assert.equal(task.status,'completed');assert.equal(classificationCompletionIssue(task,t),null);
 assert.doesNotThrow(()=>classifyTicketRecord(db,t,admin,{...form,baseVersion:t.version,childCategoryId:'CAT-11'},at));
});

test('one call with four topics and a repeated size question retains five questions, one ticket, one conversation and unchanged SLA measures',()=>{
 const f=fixture(),{db,add}=f;
 const before=categoryAnalytics(db,period,at);
 add([ask(),ask('QCAT-2'),ask('QCAT-3'),pending(),ask()]);
 const r=snapshot(f);
 assert.deepEqual({...r.metrics},{questions:5,tickets:1,contacts:1,answered:4,immediate:4,answeredLater:0,pending:1,overdue:0,immediateRate:80,pendingRate:20,perContact:5});
 assert.equal(r.parents.length,1);assert.equal(r.parents[0].count,1);
 assert.equal(r.topics.length,4);assert.equal(r.topics[0].rows.length,2);
 assert.equal(r.together.length,6);assert(r.together.every(g=>g.count===1));
 assert.deepEqual(categoryAnalytics(db,period,at).metrics,before.metrics);
});
test('legacy and test tickets do not supply imaginary questions, links or denominators',()=>{
 const f=fixture(),{db,t,admin,add,fresh}=f,before=snapshot(f);
 assert.equal(before.metrics.questions,0);assert.equal(before.metrics.immediateRate,null);
 assert(before.coverage.withoutQuestions>0);
 const old=ticketExportRows(db,[t])[0];
 assert.equal(old.question_count,null);assert.equal(old.open_question_count,null);
 const hidden=fresh('TEST-ONLY',{test:true});add([ask()],hidden);t.relatedTicketIds=[hidden.id];t.contactId=hidden.id;
 add([pending()]);const r=snapshot(f);
 assert.equal(r.metrics.questions,1);assert.equal(r.coverage.covered,1);
 assert.equal(r.rows[0].contact_id,t.id);assert.deepEqual(r.rows[0].related_ticket_ids,[]);
 assert(!JSON.stringify(demoDataExport(db,admin,at).datasets.questions).includes('TEST-ONLY'));
});
test('question creation date, previous period, inclusive IST millisecond and rolling 7/30/60 days use their own cohort',()=>{
 const f=fixture();f.t.created='2025-01-01T00:00:00Z';
 const dates=['2026-12-11T00:00:00+05:30','2026-12-11T23:59:59.999+05:30','2026-12-12T00:00:00+05:30','2026-12-10T11:00:00+05:30','2026-12-05T00:00:00+05:30','2026-12-04T23:59:59.999+05:30','2026-11-12T00:00:00+05:30','2026-11-11T23:59:59.999+05:30','2026-10-13T00:00:00+05:30','2026-10-12T23:59:59.999+05:30','bad'];
 f.add(dates.map(()=>ask())).forEach((q,i)=>q.createdAt=dates[i]);
 const r=snapshot(f,period);
 assert.equal(r.metrics.questions,2);assert.equal(r.previousMetrics.questions,1);
 assert.equal(r.coverage.missingTime,1);assert.equal(r.coverage.covered,0);
 assert.deepEqual(r.windows.map(w=>w.enquiries[0].rows.length),[4,6,8]);
 assert(r.windows.every(w=>w.enquiries[0].count===1&&w.to===today));
 assert.throws(()=>snapshot(f,{from:'2026-12-12',to:today}),/To date/);
});
test('mixed enquiry and complaint tickets rank in both windows once per ticket per topic, after query type rename',()=>{
 const f=fixture();f.add([ask(),ask(),complaint(),complaint()]);
 f.add([complaint()],f.fresh('VOC-002'));
 f.db.masters['Query Types'][0].name='Quality complaint';
 const r=snapshot(f);
 assert.equal(r.metrics.questions,5);assert.equal(r.metrics.tickets,2);
 for(const w of r.windows){
  assert.equal(w.complaints[0].count,2);assert.equal(w.complaints[0].rows.length,3);
  assert.equal(w.enquiries[0].count,1);assert.equal(w.enquiries[0].rows.length,2);
 }
 assert.equal(snapshot(f,{queryTypeId:'QUE-2'}).windows[0].complaints.length,0);
});
test('rankings limit to ten topics and selected period summary retains all tails',()=>{
 const f=fixture();
 f.db.categoryNodes.push({...f.db.categoryNodes.find(n=>n.id==='CAT-1'),id:'CAT-ADDITIONAL',name:'Additional complaint'});
 const nodes=f.db.categoryNodes.filter(n=>n.queryTypeId==='QUE-1'&&n.parentId);
 assert(nodes.length>10);
 f.add(nodes.map(n=>ask(n.id,[],{mainCategoryId:n.parentId,queryTypeId:n.queryTypeId})));
 const r=snapshot(f);assert.equal(r.windows[0].complaints.length,10);
 assert.equal(questionSummaryRows(r,at).filter(x=>x.group==='Topic').length,nodes.length);
});
test('comparison is per enquiry, products are unique, unordered pairs count once per ticket, unrelated questions never imply a comparison',()=>{
 const f=fixture();f.add([ask('QCAT-1',['SKU-1','SKU-3','SKU-1']),ask('QCAT-2',['SKU-3','SKU-1']),ask('QCAT-3',['SKU-2']),complaint()]);
 f.add([ask('QCAT-2',['SKU-1','SKU-3'])],f.fresh('VOC-002'));
 const r=snapshot(f);
 assert.equal(r.products.length,3);assert.equal(r.comparisons.length,1);
 assert.equal(r.comparisons[0].count,2);assert.equal(r.comparisons[0].rows.length,3);
 assert.equal(snapshot(f,{productId:'SKU-3'}).rows.length,3);
 assert.equal(snapshot(f,{parentId:'MAIN-7',childId:'QCAT-3'}).rows.length,1);
 assert.equal(snapshot(f,{country:'France'}).rows.length,0);
});
test('linked tickets contribute separately to tickets and once to conversations and co-occurrence pairs',()=>{
 const f=fixture(),second=f.fresh('VOC-002');
 f.add([ask(),ask()]);f.add([ask('QCAT-2'),ask()],second);linkTickets(f.t,second);
 const r=snapshot(f);
 assert.equal(r.metrics.contacts,1);assert.equal(r.metrics.tickets,2);assert.equal(r.together.length,1);
 assert.equal(r.together[0].count,1);assert.equal(r.together[0].rows.length,4);
 assert.deepEqual(r.rows[0].related_ticket_ids,[second.id]);
 assert.equal(r.topics[0].count,2);
 assert.equal(questionSummaryRows(r,at).find(x=>x.group==='Topics together').conversations,1);
});
test('email-origin ticket with CloudTalk questions follows the source channel even after channel rename',()=>{
 const f=fixture();f.t.channel='Email';f.t.channelId='QUE-1';
 f.db.v7.cloudtalk={calls:[{id:'CALL-1',agentUserId:f.agent.id,ticketId:f.t.id}]};
 f.add([ask()],f.t,{sourceMessageId:'MAIL-1'});f.add([pending()],f.t,{sourceCallId:'CALL-1'});
 const calls=snapshot(f,{channel:'Call'});
 assert.deepEqual(calls.rows.map(r=>[r.source_call_id,r.channel,r.ticket_channel]),[['CALL-1','Call','Email']]);
 assert.equal(snapshot(f,{channel:'Email'}).rows[0].source_message_id,'MAIL-1');
 Object.assign(f.db.masters['Query Channels'][2],{name:'Voice',aliases:['Call']});
 assert.equal(snapshot(f,{channel:'Voice'}).rows.length,1);
});
test('late question reschedule and completion maintain actor, original deadline and current outcome without changing approval state',()=>{
 const f=fixture(),before=structuredClone(f.db.requests),[q]=f.add([pending()]);
 const task=f.db.tasks.find(x=>x.id===q.taskId);
 const later='2026-12-11T13:00:00Z';f.tick(later);
 assert.equal(snapshot(f,period,later).metrics.overdue,1);
 f.flow.revise(task,{ownerId:f.agent.id,dueAt:'2026-12-11T19:00+05:30',reason:'Customer requested call back'});
 const pendingRow=snapshot(f,{status:'Follow-up'},later).rows[0];
 assert.equal(pendingRow.due_at,task.dueAt);assert.equal(pendingRow.task_original_due_at,task.originalDueAt);
 f.flow.finish(task,'Discussed post-treatment');
 const r=snapshot(f,period,later);
 assert.equal(r.metrics.pending,0);assert.equal(r.metrics.answeredLater,1);assert.equal(r.metrics.immediateRate,0);
 assert.equal(r.rows[0].answered_by_id,f.agent.id);assert.equal(r.rows[0].task_status,'completed');
 assert.deepEqual(r.rows[0].history,q.history);assert.deepEqual(f.db.requests,before);
 assert.equal(snapshot(f,{status:'Immediate'}).rows.length,0);assert.equal(snapshot(f,{status:'Later'}).rows.length,1);
});
test('current topic correction preserves recorded path and allowed history in CSV and JSON',()=>{
 const f=fixture(),[q]=f.add([ask()]);
 const prior=q.category;
 Object.assign(f.t,{category:'Enquiry > Product > Available models',categoryId:'QCAT-2',type:q.type,queryTypeId:q.queryTypeId,productId:'SKU-3',product:'Gravity unit / 6 litres'});
 updatePrimaryQuestion(f.db,f.t,{before:{productId:'SKU-1'},reason:'Customer asked about models'},f.agent.id,at);
 q.history.at(-1).before.apiKey='OMIT-ME';
 const [row]=questionExportRows(f.db),out=demoDataExport(f.db,f.admin,at);
 assert.equal(row.recorded_category_path,prior);assert.equal(row.current_category_path,f.t.category);assert.equal(row.primary,true);
 assert.deepEqual(row.history.at(-1).before.productIds,['SKU-1']);
 assert.deepEqual(row.history.at(-1).after.productIds,['SKU-3']);
 assert(!JSON.stringify(row).includes('OMIT-ME'));assert.deepEqual(out.datasets.questions[0],row);
});
test('question search retains customer, ticket, product, order, alias and task matching without leaking unrelated siblings',()=>{
 const f=fixture();f.add([ask('QCAT-1',['SKU-1'],{text:'Unique volume question'}),pending()]);
 f.db.customers.find(c=>c.id===f.t.customerId).aliases=['former@example.test'];
 const rows=questionExportRows(f.db),first=rows[0],second=rows[1];
 for(const key of [first.ticket_id,first.email,first.phone.replace(/\s/g,''),first.order_number,'former@example.test']){
  assert.equal(rows.filter(r=>recordMatches(f.db,r,key)).length,2,key);
 }
 for(const key of [first.question_id,first.question_text,'SKU-1',second.task_id,'QCAT-4']){
  assert.equal(rows.filter(r=>recordMatches(f.db,r,key)).length,1,key);
  assert.equal(snapshot(f,{q:key}).rows.length,1,key);
 }
 assert(recordMatches(f.db,f.t,second.task_id));
});

test('CSV formula protection and complete demo JSON preserve row equality, all references and no privileged nested configuration',()=>{
 const f=fixture(),{db,admin,agent}=f;
 const [q]=f.add([ask('QCAT-1',['SKU-1','SKU-2'],{text:'=SUM(1,2)\n"मॉडल"'}),pending()]);
 q.rawPayload='EXCLUDED';q.categorySnapshot.secret='EXCLUDED';q.history[0].password='EXCLUDED';
 const before=JSON.stringify(db),rows=questionExportRows(db);
 const csv=csvText(rows),json=JSON.parse(JSON.stringify(demoDataExport(db,admin,at)));
 assert(csv.includes('"\'=SUM(1,2)\n""मॉडल"""'));assert(!csv.includes('EXCLUDED'));assert(!JSON.stringify(json).includes('EXCLUDED'));
 assert.deepEqual(json.datasets.questions,rows);
 assert.equal(json.manifest.find(x=>x.dataset==='questions').rows,2);
 const ticket=json.datasets.tickets.find(x=>x.ticket_id===f.t.id);
 assert.deepEqual(ticket.question_ids,rows.map(x=>x.question_id));assert.equal(ticket.question_count,2);
 assert.equal(ticket.immediate_answer_count,1);assert.equal(ticket.open_question_count,1);
 assert.equal(json.datasets.followups.find(x=>x.id===rows[1].task_id).questionId,rows[1].question_id);
 assert.throws(()=>demoDataExport(db,agent,at),/Super Admin/);
 assert.equal(JSON.stringify(db),before);
});
function ui(f,grants=['read','insights','export']){
 const state={view:'questions',...period},downloads=[],permissions=new Set(grants);
 let html='',report,denied=false,ticket,controls={};
 const root={
  querySelector(s){const key={'#voc-search':'q','#voc-from':'from','#voc-to':'to'}[s];return controls[s]??={value:state.questionReport?.[key]||''};},
  querySelectorAll(s){
   const attr=s.slice(1,-1),key=attr.slice(5).replace(/-([a-z])/g,(_,c)=>c.toUpperCase());
   return controls[s]=[...html.matchAll(new RegExp(attr+'="([^"]*)"','g'))].map(m=>({dataset:{[key]:m[1]}}));
  }
 };
 const render=()=>report=renderCategoryInsights({
  db:f.db,state,can:g=>permissions.has(g),shell:value=>{html=value;controls={};},deniedPage:()=>denied=true,
  head:(title,sub,actions)=>title+sub+actions,card:(title,body,actions='')=>title+actions+body,stats:values=>JSON.stringify(values),
  esc:value=>String(value??'').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;'),root,now:()=>at,render,
  onTicket:id=>ticket=id,downloadRows:(name,rows)=>downloads.push({name,rows}),btn:label=>label,followupInsights:()=>'',bindFollowupInsights:()=>{}
 });
 render();
 return {state,permissions,downloads,render,get html(){return html;},get report(){return report;},get denied(){return denied;},get ticket(){return ticket;},
  all:key=>controls['[data-'+key+']'],find:(key,value)=>controls['[data-'+key+']'].find(el=>Object.values(el.dataset)[0]===value)};
}
test('Insights hides restricted exports and rejects stale clicks after read/export/insights revocation',()=>{
 const f=fixture();f.add([ask()]);
 assert(ui(f,['read','export']).denied);assert(ui(f,['insights','export']).denied);
 assert(!ui(f,['read','insights']).html.includes('Questions CSV'));
 for(const grant of ['export','read','insights']){
  const u=ui(f);u.permissions.delete(grant);u.find('voc-export','questions').onclick();
  assert(u.denied);assert.equal(u.downloads.length,0);
 }
});
test('Insights switches views, applies filters, escapes text, links tickets and downloads precisely the displayed groups',()=>{
 const f=fixture();f.add([ask('QCAT-1',['SKU-1','SKU-2'],{text:'<script>alert()</script>'}),ask(),complaint(),pending()]);
 const u=ui(f);assert(!u.html.includes('<script>'));assert(u.html.includes('&lt;script&gt;'));
 u.find('voc-export','questions').onclick();assert.deepEqual(u.downloads.at(-1).rows,questionExportRows(f.db));
 u.find('voc-export','summary').onclick();assert.deepEqual(u.downloads.at(-1).rows,questionSummaryRows(u.report,at));
 u.find('voc-mode','Products').onclick();u.all('voc-group').at(-1).onclick();u.find('voc-export','selection').onclick();
 assert.deepEqual(u.downloads.at(-1).rows,u.report.comparisons[0].rows);
 u.find('voc-mode','7 / 30 / 60 days').onclick();u.find('voc-kind','complaints').onclick();u.all('voc-group')[0].onclick();
 u.find('voc-export','selection').onclick();assert.deepEqual(u.downloads.at(-1).rows,u.report.windows[0].complaints[0].rows);
 assert.equal(u.downloads.at(-1).name,'voc-selection-2026-12-05-2026-12-11');
 u.all('voc-ticket')[0].onclick();assert.equal(u.ticket,f.t.id);
 const el=u.find('voc-filter','status');el.value='Follow-up';el.onchange();
 assert.equal(u.report.rows.length,1);assert(!u.html.includes('Selection CSV'));
 u.find('insight-view','tickets').onclick();assert(u.html.includes('Export this cohort'));
 u.find('insight-view','questions').onclick();assert.equal(u.report.rows.length,1);
});
test('pagination never truncates a CSV, empty cohorts have accurate zeroes, and summary percentages are computed on matching questions',()=>{
 const f=fixture();const empty=ui(f);
 assert(empty.html.includes('No recorded questions match'));assert.equal(empty.report.metrics.questions,0);
 f.add([...Array.from({length:11},()=>ask()),pending()]);const u=ui(f);
 assert.equal(u.all('voc-ticket').length,10);u.find('voc-page','2').onclick();
 assert.equal(u.all('voc-ticket').length,2);u.find('voc-export','questions').onclick();
 assert.equal(u.downloads[0].rows.length,12);
 const [summary]=questionSummaryRows(u.report,at);
 assert.equal(summary.immediate_pct,'91.7');assert.equal(summary.pending_pct,'8.3');
 assert.deepEqual(questionMetrics(u.downloads[0].rows,at),u.report.metrics);
});

test('ranking download contains the exact displayed type across all three windows with one rank per topic and window',()=>{
 const f=fixture();f.add([ask(),complaint(),complaint()]);
 const u=ui(f);u.find('voc-mode','7 / 30 / 60 days').onclick();
 for(const kind of ['enquiries','complaints']){
  u.find('voc-kind',kind).onclick();u.find('voc-export','rankings').onclick();
  const {rows,name}=u.downloads.at(-1);
  assert.equal(name,'voc-top-'+kind+'-through-'+today);
  assert.deepEqual(rows.map(r=>r.days),[7,30,60]);
  assert(rows.every(r=>r.rank===1&&r.tickets===1&&r.conversations===1&&r.questions===(kind==='complaints'?2:1)));
 }
});

test('one question has singular labels and a selected drilldown survives reordering after ticket activity',()=>{
 const f=fixture();f.add([ask(),ask('QCAT-2')]);const u=ui(f);
 const node=u.report.topics.find(x=>x.id==='QCAT-1');
 const index=u.report.parents.length+u.report.topics.indexOf(node);
 u.all('voc-group')[index].onclick();
 assert.match(u.html,/1 question · 1 distinct ticket · 1 conversation</);
 assert.doesNotMatch(u.html,/\b1 (?:questions|distinct tickets|tickets|conversations)\b/);
 f.add([ask('QCAT-1')],f.fresh('VOC-002'));u.render();
 u.find('voc-export','selection').onclick();const rows=u.downloads.at(-1).rows;
 assert.equal(rows.length,2);assert(rows.every(x=>x.category_id===node.id));
});
