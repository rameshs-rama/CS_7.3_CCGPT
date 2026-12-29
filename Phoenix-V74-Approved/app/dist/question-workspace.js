import {requireAnswerEvidence} from './email-resolution.js?v=v74-20261229-md1';
import {createQuestionEditor} from './question-editor.js?v=v74-20261229-md1';
import {checkQuestionAccess,prepareQuestions,recordQuestions} from './questions.js?v=v74-20261229-md1';
import {classifyEmailTicket,latestInboundMessage} from './email-v7.js?v=v74-20261229-md1';
import {suggestQuestions} from './question-suggestions.js?v=v74-20261229-md1';
import {eligibleUser} from './workflow-access.js?v=v74-20261229-md1';
import {future} from './operations.js?v=v74-20261229-md1';

import {emailIntake,proofPanel,showProof,attachProof,holdSafety,manualProof} from './manual-intake.js?v=v74-20261229-md1';
import {bindEarlierProof,checkAnswerTime} from './intake-history.js?v=v74-20261229-md1';
export function questionWorkspace(ctx){
 const {db,flow,can,user,local,now,fmt,active,ownsWork,esc,btn,card,formModal,close,render,log,toast,ticket}=ctx;
 const element=id=>document.getElementById(id);
 const options=t=>({db,owners:db.users.filter(u=>eligibleUser(db,u,'work',t)),defaultOwnerId:user().id,defaultDue:local(future(24)),channel:t.channel});
 function intake(d,c,save,onPrimaryTopic){
  const stored=d.questions||[],first=stored[0]||{};
  const productIds=[...new Set([d.productId,...(first.productIds||[]).filter(id=>id!==d.previousPrimary)].filter(Boolean))];
  const rows=[{...first,queryTypeId:d.queryTypeId,mainCategoryId:d.mainCategoryId,childCategoryId:d.childCategoryId,productIds},...stored.slice(1)];
  const editor=createQuestionEditor({...options(c),host:element('query-questions'),channel:d.channel||'Email',lockFirst:true,primaryProductId:d.productId||'',rows,onChange:save,onPrimaryTopic});
  save(editor.read());
  return editor;
 }
 function summary(t){
  const qs=t.questions||[],open=qs.filter(q=>q.status!=='Answered').length;
  return qs.length?qs.length+(qs.length===1?' question':' questions')+' · '+(open?open+' pending':'all answered'):'';
 }
 function logged(t,qs){
  log(t,'Questions recorded',qs.map(q=>q.id+' · '+q.category+' · '+(q.immediate?'Answered immediately':'Follow-up '+q.taskId)).join(' | '));
 }
 function panel(t){
  const qs=t.questions||[],pending=qs.filter(q=>q.status==='Follow-up'&&q.categoryId!=='CAT-15'&&flow.get(q.taskId)?.status==='open');
  const allow=active(t)&&eligibleUser(db,user(),'work',t),edit=allow&&ownsWork(t);
  const initial=t.email?.initialClassification,able=!initial||can('emailSend');
  const actions=edit?(able?btn(initial?'Review email questions':qs.length?'+ Add another question':'+ Add questions','questions-open',t.id,'small primary'):'')+
    (pending.length>1?btn('Answer several','questions-answer',t.id,'small'):'')+(!t.test&&!initial?btn('New linked ticket','questions-link',t.id,'small quiet'):''):'';
  const rows=qs.map((q,i)=>{
   const done=q.status==='Answered',task=q.taskId&&flow.get(q.taskId);
   const by=done?flow.owner(q.answeredById):flow.owner(q.ownerId);
   const details=q.history.filter(h=>h.action!=='Follow-up requested'&&h.action!=='Answered immediately');
   const more=details.length?'<details class="q-history"><summary>Question history</summary>'+details.map(h=>'<p>'+esc(h.action)+' · '+esc(flow.owner(h.actorId))+' · '+fmt(h.at)+'<br>'+esc(h.reason)+'</p>').join('')+'</details>':'';
   return `<div class="question-line"><strong>Q${i+1}</strong><div><strong>${esc(q.category)}</strong>${q.text?'<p>'+esc(q.text)+'</p>':''}<span class="sub">${esc(q.productNames.join(' · '))}${q.sourceCallId?' · Call '+esc(q.sourceCallId):''}</span>${more}</div><div><span class="badge ${done?'green':'amber'}">${q.immediate?'Answered immediately':done?'Answered':'Follow-up'}</span><span class="sub">${esc(by)} · ${fmt(done?q.answeredAt:q.dueAt)}</span>${!done&&task?.firstMissedAt?'<span class="sub danger">Overdue · owner alerted</span>':''}${!done&&q.recoveryDueAt?'<span class="sub">Recovery · '+fmt(q.recoveryDueAt)+'</span>':''}</div><div class="actions">${!done&&edit&&task?.status==='open'&&q.categoryId!=='CAT-15'?btn('Record answer','task-complete',task.id,'small'):''}${task?btn(esc(task.id),'task-open',task.id,'small link'):''}</div></div>`;
  }).join('');
  const linked=(t.relatedTicketIds||[]).map(id=>btn(esc(id),'ticket',id,'small link')).join('');
  const help=t.email?.unread&&qs.length?'Review the latest email for new questions. Open Email conversation to mark it reviewed.':allow&&!edit?'Select Start working above to capture or answer questions.':initial?'Review the first topic for ticket classification. Check every suggested question before saving.':qs.length?'Keep related topics together. Use a linked ticket for a different order or independent service request.':'No individual questions recorded. Add only the questions the customer actually asked.';
  return card(qs.length?summary(t):'Questions',rows+'<div class="field-hint">'+help+'</div>'+(linked?'<div class="actions">Linked tickets '+linked+'</div>':''),actions);
 }
 function openQuestions(id,sourceCallId='',messageId=''){
  const t=ticket(id),version=t.version;
  try{checkQuestionAccess(db,t,user(),version);}catch(error){return toast(error.message);}
  const initial=!!t.email?.initialClassification;
  if(initial&&(!can('emailSend')||sourceCallId))return toast('Complete the incoming email classification with an authorised agent first.');
  const inbound=sourceCallId||!t.email?null:messageId?db.v7.messages.find(m=>m.id===messageId&&m.ticketId===t.id&&m.direction==='inbound'&&m.state!=='Exception'):latestInboundMessage(db,t.id);
  if(messageId&&(!inbound||!can('emailSend')))return toast('Review the selected email before capturing questions.');
  const sourceMessageId=inbound?.id||'';
  const suggested=inbound&&can('aiDraft')&&can('kbRead')&&!t.questions?.some(q=>q.sourceMessageId===sourceMessageId)?suggestQuestions(db,t,sourceMessageId):[];
  const hint=suggested.length?'Suggested from this email. Check, change or remove each suggestion before saving.':'Choose an approved topic for each question, including those answered straight away.';
  let editor;
  const manual=!sourceCallId&&!inbound&&emailIntake(t);
  const context=sourceCallId?'Linked call '+esc(sourceCallId):inbound?'<details><summary>Customer email · '+fmt(inbound.receivedAt||inbound.recordedAt)+'</summary><p class="q-email">'+esc(inbound.text||inbound.body||t.description)+'</p></details>':'';
  formModal(initial?'Review questions & classify email':'Add questions · '+esc(t.id),
   '<div class="wide callout">'+hint+(initial?' The first question sets the ticket category.':' The original ticket category stays unchanged.')+context+'</div><div id="q-editor" class="wide"></div>'+(manual?proofPanel(ctx):''),
   initial?'Save questions and classify':'Save questions',()=>{
    checkQuestionAccess(db,t,user(),version);
    const at=now(),values=editor.forSave();
    const prepared=prepareQuestions(db,t,user(),values,at,{initial,sourceMessageId,sourceCallId});
    if(manual)attachProof(t,prepared,element('edit-form'),user(),at);
    if(initial)classifyEmailTicket(db,t.id,user(),{...values[0],productId:values[0].productIds[0]||'',baseVersion:version},at);
    recordQuestions(t,prepared,flow);logged(t,prepared);
    const reported=prepared.map(q=>q.text).filter(Boolean).join(' ').trim();
    const alreadyFlagged=reported&&((inbound?.escalation&&inbound.text.includes(reported))||t.pendingContacts?.some(m=>m.escalation&&m.text.includes(reported)));
    if(reported&&!alreadyFlagged)holdSafety(db,t,user(),reported,at,at);
    close();render();toast(summary(t)+'. Ticket status unchanged.');
   });
  editor=createQuestionEditor({...options(t),channel:sourceCallId?'Call':t.channel,rows:suggested,existingCount:t.questions?.length||0,host:element('q-editor'),onChange:rows=>{if(manual)showProof(element('manual-proof'),t,rows)}});
  if(manual){showProof(element('manual-proof'),t,editor.read());bindEarlierProof(t,element('edit-form'),'answerTime',now);}
 }
 function answerSeveral(id){
  const t=ticket(id),version=t.version;
  try{checkQuestionAccess(db,t,user(),version);}catch(error){return toast(error.message);}
  const items=t.questions.map((q,i)=>({q,i})).filter(({q})=>q.status==='Follow-up'&&q.categoryId!=='CAT-15'&&flow.get(q.taskId)?.status==='open');
  const manual=emailIntake(t)&&!t.email;
  formModal('Record a shared answer',`<div class="wide">Select only questions already answered in the same reply or call. Each selected follow-up will be completed.</div>`+
    items.map(({q,i})=>`<label class="wide check"><input type="checkbox" name="question" value="${esc(q.id)}">Q${i+1} · ${esc(q.category)} ${esc(q.text)}</label>`).join('')+
    (manual?proofPanel(ctx).replace(' hidden>','>').replace('immediate answers','selected answers'):'')+
    ctx.area('Answer or evidence shared with the customer','answer','','required')+
    '<label class="wide check"><input name="confirmed" required type="checkbox">I confirmed these answers with the customer</label>','Record selected answers',(v,form)=>{
     checkQuestionAccess(db,t,user(),version);
     const ids=new FormData(form).getAll('question'),note=v.answer?.trim();
     if(!ids.length||!note||!v.confirmed)throw Error('Select answered questions and record the outcome.');
     const selected=items.filter(({q})=>ids.includes(q.id));
     if(selected.length!==ids.length||selected.some(({q})=>{const task=flow.get(q.taskId);return task?.status!=='open'||task.questionId!==q.id||task.ticketId!==t.id||q.status!=='Follow-up'||q.categoryId==='CAT-15';}))throw Error('Review the latest question statuses.');
     const at=now();
     for(const {q} of selected)requireAnswerEvidence(db,t.id,'',q);
     const proof=manual?checkAnswerTime(manualProof(t,form,at),selected.map(s=>s.q)):null;
     const detail=proof?[note,proof.channel,proof.at,proof.reference].join(' · '):note;
     for(const {q} of selected)flow.finish(flow.get(q.taskId),detail,'completed',proof?.at||at);
     log(t,'Questions answered',ids.join(', ')+' · '+detail);close();render();toast(summary(t));
   });
 }
 return {panel,openQuestions,answerSeveral,summary,intake,logged};
}
