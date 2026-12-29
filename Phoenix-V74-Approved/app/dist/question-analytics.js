import {channelIdentity,categoryExportFields,categoryFilterMatches,categoryIdentity,reportDateRange,shiftReportDate} from './category-analytics.js?v=v74-20261229-md1';
import {normalPhone,businessValueMatches} from './catalog.js?v=v74-20261229-md1';

// One explicit question = one export row. A ticket subject, primary category,
// service request or message can never stand in for an unrecorded question.
const unique=values=>[...new Set(values.filter(Boolean))];
const list=v=>Array.isArray(v)?v:[];
const text=v=>typeof v==='string'?v:'';
const validQuestions=t=>list(t.questions).filter(q=>q?.id&&!q.test);
const snapshotKeys='categoryId queryTypeId queryTypeName parentId parentName childId childName path unclassified capturedAt capturedBy relationshipEvidence'.split(' ');
const businessFields=(object,keys)=>Object.fromEntries(keys.filter(k=>['string','boolean','number'].includes(typeof object?.[k])).map(k=>[k,object[k]]));
const historyKeys='at actorId action historicalReason reason status taskId ownerId dueAt'.split(' ');
function historyEntry(entry){
 const out=businessFields(entry,historyKeys);
 for(const when of ['before','after']){
  const step=entry?.[when];
  if(!step)continue;
  out[when]=businessFields(step,['ownerId','dueAt','categoryId','category']);
  if(Array.isArray(step.productIds))out[when].productIds=step.productIds.filter(id=>typeof id==='string');
 }
 return out;
}

function questionChannel(db,q,t){
 const source=q.sourceCallId?'Call':q.sourceMessageId?'Email':'';
 if(!source){
  const channel=channelIdentity(db,t.channelId||t.channel);
  return {channel:channel?.name||t.channel||'',channel_id:t.channelId||channel?.id||''};
 }
 const channels=db.masters?.['Query Channels']||[];
 const channel=channels.find(x=>x.id===(q.sourceCallId?'QUE-3':'QUE-1'))||channelIdentity(db,source);
 return {channel:channel?.name||source,channel_id:channel?.id||''};
}

export function ticketQuestionProjection(db){
 const ids=new Map(db.tickets.map(t=>[t.id,!t.test]));
 return t=>{
 const questions=validQuestions(t);
 return {
  contact_id:t.contactId&&ids.get(t.contactId)!==false?t.contactId:t.id,
  related_ticket_ids:unique(list(t.relatedTicketIds).filter(id=>ids.get(id)&&id!==t.id)),
  question_ids:questions.map(q=>q.id),question_coverage:questions.length?'Captured':'No questions recorded',
  question_count:questions.length||null,
  immediate_answer_count:questions.length?questions.filter(q=>q.status==='Answered'&&q.immediate===true).length:null,
  open_question_count:questions.length?questions.filter(q=>q.status==='Follow-up').length:null
 };};
}

// Used by the question CSV, the complete JSON package and the Insights view.
// Do not copy arbitrary nested objects or provider data into these projections.
import {commitmentTiming} from './intake-history.js?v=v74-20261229-md1';
export function questionExportRows(db,tickets=db.tickets){
 const products=new Map((db.masters?.Products||[]).map(p=>[p.id,p.name]));
 const names=new Map((db.users||[]).map(u=>[u.id,u.name]));
 const customers=new Map((db.customers||[]).map(c=>[c.id,c]));
 const tasks=new Map((db.tasks||[]).filter(t=>!t.test).map(t=>[t.id,t]));
 const ticketLinks=ticketQuestionProjection(db);
 return tickets.filter(t=>!t.test).flatMap(t=>{
  const {contact_id,related_ticket_ids}=ticketLinks(t);
  const customer=customers.get(t.customerId)||{};
  return validQuestions(t).map(q=>{
   const info=categoryIdentity(db,q),category=categoryExportFields(db,q);
   category.category_snapshot=q.categorySnapshot?businessFields(q.categorySnapshot,snapshotKeys):null;
   const product_ids=unique(list(q.productIds).map(text));
   const recorded_product_names=product_ids.map(id=>text(q.productNames?.[q.productIds.indexOf(id)]));
   const product_names=product_ids.map((id,i)=>products.get(id)||recorded_product_names[i]||id);
   const task=tasks.get(q.taskId),linked=task?.ticketId===t.id&&task.questionId===q.id?task:null;
   const owner=linked?.ownerId||q.ownerId||'',dueAt=linked?.dueAt||q.dueAt||'';
   return {
    question_id:q.id,ticket_id:t.id,contact_id,related_ticket_ids,
    customer_id:t.customerId||'',customer:customer.name||'',email:customer.email||'',phone:customer.phone||'',
    country:t.country||'',...questionChannel(db,q,t),ticket_channel:t.channel||'',brand:t.brand||'',order_number:t.order||'',
    primary:q.primary===true,source_call_id:text(q.sourceCallId),source_message_id:text(q.sourceMessageId),
    ticket_created_at:t.created||'',ticket_status:t.status||'',question_text:text(q.text),
    type:info.queryTypeName,query_type_id:info.queryTypeId,recorded_type:text(q.type),
    category_id:info.categoryId,...category,product_ids,product_names,recorded_product_names,
    status:text(q.status),immediate:q.status==='Answered'&&q.immediate===true,
    created_at:text(q.createdAt),created_by_id:q.createdById||'',created_by:names.get(q.createdById)||'',
    answered_at:text(q.answeredAt),answered_by_id:q.answeredById||'',answered_by:names.get(q.answeredById)||'',
    owner_id:owner,owner:names.get(owner)||'',due_at:dueAt,task_id:linked?.id||'',task_status:linked?.status||'',
    task_original_due_at:linked?.originalDueAt||'',task_completed_at:linked?.completedAt||'',
    ...commitmentTiming(linked,t),first_missed_deadline:linked?.firstMissedAt||'',owner_at_first_miss_id:linked?.ownerAtFirstMiss||'',
    origin:text(q.origin),history:list(q.history).map(historyEntry)
   };
  });
 });
}

// A search in Questions must not match other questions on the same ticket.
// Index customer aliases and normalised phone alongside the projected fields.
export function exactTicket(db,query){
 const q=String(query||'').trim().toLowerCase();
 return q&&(db.tickets||[]).find(t=>!t.test&&t.id.toLowerCase()===q)||null;
}
export function questionScope(db,query,includeLinked=false){
 const t=exactTicket(db,query);
 return t?(includeLinked?'ticket_with_linked':'exact_ticket'):'search';
}
export function questionMatches(db,row,query,includeLinked=false){
 const needle=String(query||'').toLowerCase().replace(/\s/g,'');
 if(!needle)return true;
 const t=exactTicket(db,query);
 if(t){
  if(row.ticket_id===t.id)return true;
  const other=db.tickets.find(x=>!x.test&&x.id===row.ticket_id);
  return !!(includeLinked&&other&&(t.contactId||t.id)===(other.contactId||other.id));
 }
 if(/^demo-\d+$/i.test(needle)&&db.tickets?.some(t=>t.test&&t.id.toLowerCase()===needle))return false;
 // Question numbers are identifiers. An exact lookup for Q1 must not match
 // Q10 or an unrelated question whose notes happen to reference Q1.
 const id=String(row.question_id||'').toLowerCase();
 if(/^q\d+$/.test(needle))return id.endsWith('-'+needle);
 if(/^[\w-]+-q\d+$/.test(needle))return id===needle;
 const aliases=(db.customers||[]).find(c=>c.id===row.customer_id)?.aliases||[];
 const index=[...Object.values(row),aliases];
 if(businessValueMatches(index,needle))return true;
 const phone=normalPhone(needle);
 return phone.length>=5&&/^[+\d().-]+$/.test(needle)&&normalPhone(row.phone).includes(phone);
}

export const questionToday=at=>new Date(Date.parse(at)+19800000).toISOString().slice(0,10);
const inRange=(value,range)=>{const time=Date.parse(value);return time>=range.start&&time<range.end;};
const byId=key=>row=>row[key];
const distinct=(rows,key)=>new Set(rows.map(byId(key))).size;
export function questionMetrics(rows,at){
 const tickets=distinct(rows,'ticket_id'),contacts=distinct(rows,'contact_id'),answered=rows.filter(r=>r.status==='Answered').length;
 const open=rows.filter(r=>r.status==='Follow-up'),immediate=rows.filter(r=>r.immediate).length;
 const overdue=open.filter(r=>Date.parse(r.due_at)<Date.parse(at)).length;
 return {questions:rows.length,tickets,contacts,answered,immediate,answeredLater:answered-immediate,pending:open.length,overdue,
  immediateRate:rows.length?100*immediate/rows.length:null,pendingRate:rows.length?100*open.length/rows.length:null,
  perContact:contacts?rows.length/contacts:null};
}

// Ranking counts use distinct tickets per group. A ticket may legitimately
// contribute to different topics. Topic pairs are grouped by shared contact.
function groups(rows,keys,unit='ticket_id'){
 const buckets=new Map();
 for(const row of rows)for(const [id,name] of keys(row)){
  if(!buckets.has(id))buckets.set(id,{id,name,rows:[]});
  buckets.get(id).rows.push(row);
 }
 return ordered([...buckets.values()].map(g=>({...g,count:distinct(g.rows,unit)})));
}
const ordered=groups=>groups.sort((a,b)=>b.count-a.count||b.rows.length-a.rows.length||a.name.localeCompare(b.name)||a.id.localeCompare(b.id));
const topic=r=>[r.category_id,r.current_category_path];
const topicGroups=rows=>groups(rows,r=>[topic(r)]);
const asProductEntries=r=>r.product_ids.map((id,i)=>[id,r.product_names[i]]);
function pairs(entries){
 const sorted=[...entries].sort(([a],[b])=>a.localeCompare(b));
 return sorted.flatMap(([a,name],i)=>sorted.slice(i+1).map(([b,other])=>[JSON.stringify([a,b]),name+' + '+other]));
}
function together(rows){
 const byContact=new Map();
 const result=new Map();
 for(const row of rows){
  if(!byContact.has(row.contact_id))byContact.set(row.contact_id,new Map());
  const topics=byContact.get(row.contact_id);
  if(!topics.has(row.category_id))topics.set(row.category_id,[]);
  topics.get(row.category_id).push(row);
 }
 for(const topics of byContact.values()){
  for(const [id,name] of pairs([...topics.values()].map(g=>topic(g[0])))){
   const [a,b]=JSON.parse(id);
   if(!result.has(id))result.set(id,{id,name,rows:[],count:0});
   const group=result.get(id);
   group.count++;
   group.rows.push(...topics.get(a),...topics.get(b));
  }
 }
 return ordered([...result.values()]);
}
function kind(db,row,name){
 const id=db.reportingTaxonomy?.[name+'QueryTypeId']||db.masters?.['Query Types']?.find(x=>x.name.toLowerCase()===name)?.id;
 return id?row.query_type_id===id:row.type.toLowerCase()===name;
}
function matches(db,row,f){
 return (!f.queryTypeId||row.query_type_id===f.queryTypeId)&&(!f.parentId||row.parent_category_id===f.parentId)
  &&(!f.childId||row.child_category_id===f.childId)&&(!f.categoryId||row.category_id===f.categoryId)
  &&(!f.productId||row.product_ids.includes(f.productId))
  &&(!f.status||(f.status==='Immediate'?row.immediate:f.status==='Later'?row.status==='Answered'&&!row.immediate:row.status===f.status))
  &&questionMatches(db,row,f.q,f.includeLinked===true);
}

export function questionAnalytics(db,filters={},at=new Date().toISOString()){
 const today=questionToday(at),range=reportDateRange(filters.from||shiftReportDate(today,-29),filters.to||today);
 const {channel,country,brand}=filters;
 const tickets=db.tickets.filter(t=>!t.test&&categoryFilterMatches(db,t,{country,brand}));
 const created=tickets.filter(t=>inRange(t.created,range));
 const covered=created.filter(t=>validQuestions(t).length).length;
 const all=questionExportRows(db,tickets).filter(row=>
  (!channel||categoryFilterMatches(db,{channel:row.channel,channelId:row.channel_id},{channel}))&&matches(db,row,filters));
 const missingTime=all.filter(r=>!Number.isFinite(Date.parse(r.created_at))).length;
 const dated=all.filter(r=>Number.isFinite(Date.parse(r.created_at))).sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at));
 const cohort=r=>dated.filter(row=>inRange(row.created_at,r));
 const rows=cohort(range),previous=cohort(reportDateRange(range.previousFrom,range.previousTo));
 const enquiries=rows.filter(r=>kind(db,r,'enquiry'));
 const windows=[7,30,60].map(days=>{
  const from=shiftReportDate(today,1-days),windowRows=cohort(reportDateRange(from,today));
  const top=type=>topicGroups(windowRows.filter(r=>kind(db,r,type))).slice(0,10);
  return {days,from,to:today,enquiries:top('enquiry'),complaints:top('complaint')};
 });
 const createdIDs=new Set(created.map(t=>t.id));
 const samePeriod=rows.filter(r=>createdIDs.has(r.ticket_id)).length;
 return {
  ticketCohort:{questions:samePeriod,tickets:created.length,perTicket:created.length?samePeriod/created.length:null},
  range,rows,previous,metrics:questionMetrics(rows,at),previousMetrics:questionMetrics(previous,at),
  coverage:{tickets:created.length,covered,withoutQuestions:created.length-covered,missingTime},
  windows,topics:topicGroups(rows),parents:groups(rows,r=>[[r.parent_category_id==='unclassified'?'unclassified:'+r.query_type_id:r.parent_category_id,r.type+' > '+r.parent_category_name]]),
  products:groups(enquiries,asProductEntries),comparisons:groups(enquiries,r=>pairs(asProductEntries(r))),
  together:together(rows)
 };
}

// Export all matching groups, including long-tail topics outside the top 10.
// Each group is a separate view of the same period. Counts are not additive.
export function questionSummaryRows(report,at){
 const {range,rows}=report;
 const groups=[['All questions',[{id:'all',name:'All matching questions',rows}]],['Main category',report.parents],['Topic',report.topics],
  ['Product enquiries',report.products],['Product comparison',report.comparisons],['Topics together',report.together]];
 return groups.flatMap(([group,items])=>items.map(g=>summaryRow(group,g,range,at)));
}

function summaryRow(group,g,range,at){
 const m=questionMetrics(g.rows,at);
 return {from_ist:range.from,to_ist:range.to,group,group_id:g.id,name:g.name,questions:m.questions,
   tickets:m.tickets,conversations:m.contacts,answered_immediately:m.immediate,answered_later:m.answeredLater,
   pending:m.pending,overdue:m.overdue,immediate_pct:m.immediateRate?.toFixed(1)??'',pending_pct:m.pendingRate?.toFixed(1)??''};
}

export function questionRankingRows(report,at,kind){
 if(!['complaints','enquiries'].includes(kind))throw Error('Choose complaints or enquiries.');
 return report.windows.flatMap(w=>w[kind].map((g,i)=>({
  days:w.days,rank:i+1,...summaryRow(kind,g,w,at)
 })));
}
