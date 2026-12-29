// Explicit questions only. Legacy ticket counts are never used as a proxy for question volume.
import {categoryPath,usableCategory,syncCategories} from './catalog.js?v=v74-20261229-md1';
import {captureCategorySnapshot} from './category-analytics.js?v=v74-20261229-md1';
import {eligibleUser,requireAction} from './workflow-access.js?v=v74-20261229-md1';

export function initialiseQuestions(db){
 const parent=db.categoryNodes.find(n=>!n.parentId&&n.queryTypeId==='QUE-2'&&n.name==='Product');
 if(!parent)return;
 for(const [i,name] of ['Available sizes','Available models','Cartridge compatibility','Post-treatment options'].entries()){
  const id='QCAT-'+(i+1);
  if(!db.categoryNodes.some(n=>n.id===id||n.parentId===parent.id&&n.name===name))
   db.categoryNodes.push({id,name,parentId:parent.id,queryTypeId:parent.queryTypeId,active:true,deleted:false});
 }
 syncCategories(db);
}
const validDue=(value,at)=>{
 const iso=value+'+05:30',ms=Date.parse(iso);
 if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value)||!Number.isFinite(ms)||new Date(ms+19800000).toISOString().slice(0,16)!==value||ms<=Date.parse(at))throw Error('Select a future follow-up time (IST).');
 return iso;
};
export function checkQuestionAccess(db,t,user,version){
 const u=requireAction(db,user,'work',t);
 if(t.workerId!==u.id)throw Error('Select Start working on this ticket first.');
 if(t.version!==version)throw Error('The ticket changed. Review the latest questions before saving.');
 return u;
}
export function prepareQuestions(db,t,u,rows,at,{allowReview=false,initial=false,sourceCallId='',sourceMessageId=''}={}){
 const actor=requireAction(db,u,'work',t);
 if(!Array.isArray(rows)||!rows.length)throw Error('Add at least one question.');
 if(sourceCallId&&!db.v7?.cloudtalk?.calls.some(c=>c.id===sourceCallId&&c.ticketId===t.id&&c.agentUserId===actor.id))throw Error('Check the linked call before continuing.');
 return rows.map((row,index)=>{
  try {
   const type=db.masters['Query Types'].find(x=>x.id===row.queryTypeId&&x.active&&!x.deleted);
   if(!type)throw Error('Select an active query type.');
   const main=db.categoryNodes.find(n=>n.id===row.mainCategoryId);
   const review=initial&&index===0&&allowReview&&row.mainCategoryId==='__review';
   if(!review&&(!main||main.parentId||main.queryTypeId!==type.id||!usableCategory(db,main)))throw Error('Choose a main category under this query type.');
   const kids=review?[]:db.categoryNodes.filter(n=>n.parentId===main.id&&usableCategory(db,n));
   const node=kids.length?kids.find(n=>n.id===row.childCategoryId):main;
   if(!review&&(!node||!kids.length&&row.childCategoryId))throw Error('Choose a valid child category.');
   const ids=[...new Set(row.productIds||[])];
   const products=ids.map(id=>db.masters.Products.find(p=>p.id===id&&p.active&&!p.deleted&&[t.brand,'Both brands'].includes(p.brand)));
   if(products.some(p=>!p))throw Error('Choose active products for this brand.');
   const text=String(row.text||'').trim();
   if(text.length>500)throw Error('Keep the optional question under 501 characters.');
   if(!['Follow-up','Answered'].includes(row.status))throw Error('Choose a valid outcome.');
   const immediate=row.status==='Answered',ownerId=immediate?actor.id:row.ownerId;
   if(!eligibleUser(db,db.users.find(x=>x.id===ownerId),'work',t))throw Error('Choose an eligible agent for this market.');
   const dueAt=immediate?'':validDue(row.dueAt,at);
   const message=sourceMessageId||'';
   const q={id:t.id+'-Q'+((t.questions?.length||0)+index+1),type:type.name,queryTypeId:type.id,categoryId:review?'CAT-15':node.id,category:review?'Needs classification':categoryPath(db,node),
    primary:initial&&index===0,productIds:ids,productNames:products.map(p=>p.name),text,status:row.status,ownerId,dueAt,taskId:'',
    createdAt:at,createdById:actor.id,answeredAt:immediate?at:'',answeredById:immediate?actor.id:'',immediate,
    origin:message&&row.origin==='Email suggestion'?'Email suggestion':sourceCallId?'CloudTalk':'Manual',sourceMessageId:message,sourceCallId,
    history:[{at,actorId:actor.id,action:immediate?'Answered immediately':'Follow-up requested',reason:text||''}]};
   captureCategorySnapshot(db,q,at);
   return q;
  }catch(error){throw Error('Question '+((t.questions?.length||0)+index+1)+' · '+error.message);}
 });
}
export function recordQuestions(t,prepared,flow){
 t.contactId ||= t.id;
 t.questions ||= [];
 for(const q of prepared){
  t.questions.push(q);
  if(q.status==='Answered')continue;
   // Keep the earlier deadline even when a late ticket arrives with a future recovery promise.
   q.questionDueAt=q.dueAt;
   if(Number.isFinite(Date.parse(t.resolutionDue))){
    q.caseDueAt=t.resolutionDue;
    if(Date.parse(q.caseDueAt)<Date.parse(q.dueAt))q.dueAt=q.caseDueAt;
    if(Date.parse(q.dueAt)<Date.parse(q.createdAt)&&Date.parse(q.questionDueAt)>Date.parse(q.createdAt))q.recoveryDueAt=q.questionDueAt;
   }
   const task=flow.create({ticketId:t.id,sourceId:q.id,step:'followup',title:'Answer Q'+t.questions.length+' · '+q.category.split(' > ').at(-1),ownerId:q.ownerId,dueAt:q.dueAt,createdAt:q.createdAt});
   Object.assign(task,{questionId:q.id,questionDueAt:q.questionDueAt,caseDueAt:q.caseDueAt||'',recoveryDueAt:q.recoveryDueAt||''});
   q.taskId=task.id;
   if(task.firstMissedAt){
    task.remindAt=q.createdAt;
    flow.event(task,'Overdue on entry · owner alerted',{ownerId:q.ownerId,deadline:task.firstMissedAt,questionDueAt:q.questionDueAt,recoveryDueAt:q.recoveryDueAt||''});
   }
 }
 flow.sync();
}
export function updatePrimaryQuestion(db,t,change,actorId,at){
 const q=t.questions?.find(x=>x.primary);
 if(!q)return;
 const prior={categoryId:q.categoryId,productIds:[...q.productIds],category:q.category};
 const others=q.productIds.filter(id=>id!==change.before.productId&&id!==t.productId);
 const names=others.map(id=>q.productNames[q.productIds.indexOf(id)]);
 Object.assign(q,{category:t.category,categoryId:t.categoryId,type:t.type,queryTypeId:t.queryTypeId,productIds:t.productId?[t.productId,...others]:others,productNames:t.productId?[t.product,...names]:names});
 q.history.push({at,actorId,action:'Primary classification corrected',reason:change.reason,before:prior,after:{categoryId:q.categoryId,category:q.category,productIds:[...q.productIds]}});
 const task=db.tasks.find(x=>x.id===q.taskId&&x.status==='open');
 if(task)task.title='Answer Q1 · '+q.category.split(' > ').at(-1);
}
export function checkLink(db,t,u,relatedId,version){
 if(!relatedId)return;
 const parent=db.tickets.find(x=>x.id===relatedId);
 if(!parent||parent.customerId!==t.customerId||parent.country!==t.country||parent.test)throw Error('Linked tickets must be for the same customer and market. Return to the original ticket.');
 checkQuestionAccess(db,parent,u,version);
 return parent;
}
export function linkTickets(parent,t){
 const group=parent.contactId||parent.id;
 t.contactId=parent.contactId=group;
 parent.relatedTicketIds=[...new Set([...(parent.relatedTicketIds||[]),t.id])];
 t.relatedTicketIds=[parent.id];
}
export function checkPendingQuestion(db,task){
 if(!task.questionId)return;
 const t=db.tickets.find(x=>x.id===task.ticketId),q=t?.questions?.find(q=>q.id===task.questionId);
 if(!q||q.taskId!==task.id||q.status!=='Follow-up')throw Error('Check the question and linked follow-up before continuing.');
 return {t,q};
}
export function questionAnswered(db,task,actor,reason,status,at){
 const pair=checkPendingQuestion(db,task);if(!pair)return;
 const {t,q}=pair;checkQuestionAccess(db,t,actor,t.version);
 if(q.categoryId==='CAT-15')throw Error('Ask a manager to classify this question first.');
 if(status!=='completed'||!reason?.trim())throw Error('Record the answer before finishing this question.');
 Object.assign(q,{status:'Answered',answeredAt:at,answeredById:actor.id});
 q.history.push({at,actorId:actor.id,action:'Answered',reason});
}
export function questionRevised(db,task,actor,ownerId,dueAt,reason,at){
 const pair=checkPendingQuestion(db,task);if(!pair)return;
 const {t,q}=pair;
 requireAction(db,actor,'work',t);
 if(!eligibleUser(db,db.users.find(x=>x.id===ownerId),'work',t))throw Error('Choose an eligible agent for this market.');
 q.history.push({at,actorId:actor.id,action:'Follow-up changed',reason,before:{ownerId:q.ownerId,dueAt:q.dueAt},after:{ownerId,dueAt}});
 Object.assign(q,{ownerId,dueAt});
}
