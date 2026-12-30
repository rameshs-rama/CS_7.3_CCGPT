// The shared email conversation: what each message still needs, and one checked reply at a time. The server decides every rule again.
import {useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {useQueryClient} from '@tanstack/react-query';
import {get,idIn,post,reload} from './lib/api.js';
import {useDraft} from './lib/draft.js';
import {fmt} from './lib/format.js';
import {useAiDrafts} from './aidraft.jsx';
import {useCapture} from './capture.jsx';
import {EarlierTime,Note,useFollowups} from './followups.jsx';
import {QuestionReview} from './questions.jsx';
import {useMe} from './session.jsx';
import {useShopify} from './shopify.jsx';
import {Area,Badge,Btn,DraftUnread,EditForm,Field,Saving,Select,useDialogs,useLive} from './ui.jsx';

export const ARCHIVED='Archived market - review';

export function useConversation(){
 const {modal,close,toast,start,once,opening}=useDialogs(),client=useQueryClient(),navigate=useNavigate(),me=useMe(),follow=useFollowups();
 const open=async id=>{try{await opening(()=>get(`/tickets/${idIn(id)}/conversation`),c=>modal('Email conversation · '+id,<Conversation c={c} me={me.id} open={open} result={result} follow={follow} ai={ai}/>,<Actions c={c} go={go} review={review} close={close}/>));}catch(e){toast(e.message);}};
 const ai=useAiDrafts(open);
 const go=id=>{close();navigate('/tickets/'+id);};
 const review=c=>once('mail-review-'+c.id,async()=>{
  const at=start();
  try{await post(`/tickets/${c.id}/conversation/review`,{version:c.version});at.close();await reload(client);toast('Conversation marked reviewed. Classification remains separate.');}
  catch(e){toast(e.message);reload(client);}
 });
 // The demo outcome of one attempt. No provider is connected, so a person records what happened.
 const result=async id=>{try{await opening(()=>get('/replies/'+idIn(id)),m=>modal('Simulate email provider outcome',<>
   <p>Reply from <strong>{m.from}</strong> to <strong>{m.to}</strong>.</p>{m.cc.length>0&&<p>CC {m.cc.join(', ')}</p>}<p className="q-email">{m.text}</p>{m.acknowledgementOnly&&<div className="callout spaced">Acknowledgement only · The customer still needs an answer.</div>}
   <div className="callout warn spaced">This tests the interface only. No email is sent. An unknown outcome must be checked before retrying.</div></>,
  <>{m.mayRecord&&[['Accepted by provider (demo)','accepted','primary'],['Failed (demo)','failed',''],['Outcome unknown','unknown','']].map(([label,value,cls])=><Btn key={value} label={label} action="v7-reply-outcome" arg={id+'|'+value} cls={cls} onClick={()=>record(id,value)}/>)}<Btn label={m.open?'Leave '+(m.status==='Queued'?'queued':'unchanged'):'Close'} action="close" onClick={close}/></>));}catch(e){toast(e.message);}};
 const record=(id,value)=>once('mail-result-'+id,async()=>{
  const at=start();
  try{await post(`/replies/${idIn(id)}/result`,{result:value});at.close();await reload(client);toast('Demo provider outcome recorded. No actual email sent.');}
  catch(e){toast(e.message);reload(client);}
 });
 const sample=async()=>{try{await opening(()=>get('/inbox/sample-choices'),f=>modal('Try incoming email',<EditForm save="Receive sample email" submit={async(v,{key,at})=>{
   const r=await post('/inbox/samples',{scenario:v.scenario,mailboxId:v.mailboxId},key),here=at.here();
   at.close();const still=start();await reload(client);
   if(here&&still.here()){if(r.route)navigate('/inbox?view='+encodeURIComponent(ARCHIVED));else if(r.ticketId&&!r.duplicate)navigate('/tickets/'+r.ticketId);}
   toast(r.duplicate?'Duplicate ignored; no second ticket.':r.exception?'Message held in Exceptions.':r.route?'Archived market - sent to the monitored queue.':r.created?'One email ticket created.':'Message appended to the existing conversation.');}}>
  <Select label="Scenario" name="scenario" options={f.scenarios}/><Select label="Country inbox" name="mailboxId" options={f.stores.map(s=>[s.id,s.name])}/>
  <Note>A new email creates one demo ticket. To test a later question, first capture the original questions and leave the ticket open in the same country inbox.</Note></EditForm>));}catch(e){toast(e.message);}};
 return {open,result,sample};
}

const Actions=({c,go,review,close})=><><Btn label="Open ticket workspace" action="ticket" arg={c.id} cls="primary" onClick={()=>go(c.id)}/>
 {c.may.read&&c.messages.length>0&&<Btn label="Mark conversation reviewed" action="v7-email-reviewed" arg={c.id+'|'+c.version} onClick={()=>review(c)}/>}<Btn label="Close" action="close" onClick={close}/></>;

function Conversation({c,me,open,result,follow,ai}){
 const navigate=useNavigate(),{close}=useDialogs(),history=()=>{close();navigate('/customers/'+c.customer.id);};
 const forms=useForms(c,open),capture=useCapture(),shop=useShopify(),{may}=c;
 return <><div className="v7-modal-context"><Badge>{c.status}</Badge> <Badge>{c.inbox||'No country mailbox'}</Badge><p><strong>{c.subject}</strong></p><p>Assigned to {c.owner} · Working now: {c.worker||'Nobody'}</p></div>
  {!c.active&&c.messages.length>0&&<div className="callout warn spaced">A reply to a {c.status.toLowerCase()} ticket needs review. Reopen through the existing ticket controls before sending a response.</div>}
  <div className="v7-thread">{c.messages.length?c.messages.map(m=><Message key={m.direction+m.id} m={m} forms={forms} follow={follow} capture={()=>capture(c.id,m.id)}/>):<p>No imported email is attached to this sample ticket. Use the original ticket update controls.</p>}</div>
  {c.messages.length>0&&<div className="callout spaced">Customer history: {c.customer.others} other tickets. <Btn label="View history" action="customer" arg={c.customer.id} cls="small" onClick={history}/> <Btn label="Check Shopify order" action="v7-shopify" arg={c.id} cls="small" onClick={()=>shop.open(c.id)}/></div>}
  {c.topics>0&&<div className="callout warn spaced">Check topic · {c.topics} customer message(s). Above, record each new question or link it to an existing question before closing.</div>}
  <QuestionReview rows={c.questions}/>
  {c.attempt&&<div className="callout warn spaced">{c.attempt.issue} {may.capture&&<Btn label="Record alternative contact" action="v7-alternative" arg={c.id+'|'+c.attempt.id+'|'+c.version} cls="small" onClick={forms.alternative}/>}</div>}
  {may.capture&&<div className="actions spaced"><Btn label={c.type==='Unclassified'?'Classify and capture questions':'Add questions'} action="v7-classify" arg={c.id} cls="small" onClick={()=>capture(c.id)}/><span className="field-hint">Include any new questions from the latest email.</span></div>}
  {may.send?<Composer c={c} me={me} open={open} result={result} ai={ai}/>:c.messages.length>0&&<p className="field-hint">This role can read the shared conversation. Sending needs the separate email permission.</p>}</>;
}

function Message({m,forms,follow,capture}){
 const {risk,topic,outcome,needs}=m,act=(label,action,run)=><Btn label={label} action={action} arg={m.id} cls="small" onClick={run}/>;
 return <article className="v7-message" data-message={m.id}><Badge>{m.label}</Badge>{m.direction==='outbound'&&<> <Badge>{m.state||'Stored outbound'}</Badge><span className="sub">{m.sentBy?'Queued by '+m.sentBy:'Staff author not verified'}{m.checkedBy&&' · Reviewed by '+m.checkedBy}</span></>}
  {m.ai&&<details><summary>AI draft and human review evidence</summary><p>{m.ai.draftId} · version {m.ai.draftVersion}<br/>Requested by {m.ai.generatedBy} · reviewed by {m.ai.reviewedBy} · placed in reply by {m.ai.usedBy}<br/>{m.ai.providerPreference} preference · {m.ai.sourceLabel}<br/>{m.ai.editedBeforeApproval?'Human edited before approval. ':'Approved text matched the original demo draft. '}{m.ai.editedAfterApproval?'Final reply was edited after approval and confirmed by the sender.':'Final reply matched the approved draft.'}</p><p>Knowledge versions: {m.ai.sources.join(', ')||'None'}</p></details>}
  {m.firstRead&&<span className="sub">First reviewed by {m.firstRead.by} · {fmt(m.firstRead.at)}</span>}
  <strong>{m.fromName||m.from}</strong><span className="sub">{m.from} · {fmt(m.at)}</span><p className="q-email">{m.text}</p>{m.attachments.map((f,i)=><span key={i} className="badge amber">{f.name} · {f.status}</span>)}
  {risk&&(risk.reviewedBy?<div className="callout spaced"><strong>{risk.kind} reviewed · {risk.reviewedBy}</strong><br/>{risk.decision} · {risk.reason}</div>
   :<div className="callout warn spaced"><strong>{risk.kind} escalation · {risk.owner}</strong>{risk.backup&&' · Backup '+risk.backup}{risk.signal&&<><br/>{risk.signal} · {risk.language}</>}<br/>A manager must review this message before a reply or closure. {risk.mayReview&&act('Review escalation','v7-review-concern',()=>forms.escalation(m))} {risk.taskId&&act('View follow-up','task-open',()=>follow.open(risk.taskId))}</div>)}
  {topic?<div className="actions spaced"><Badge>Check topic</Badge>{topic.mayAdd&&act('New question','v7-email-topic',capture)}{topic.mayLink&&act('Existing question','v7-continue-topic',()=>forms.topic(m))}</div>:m.continues&&<span className="sub">Continues {m.continues}</span>}
  {outcome&&<span className="sub">{outcome.kind} · {outcome.channel} · {outcome.reference} · {fmt(outcome.at)} · {outcome.by}</span>}
  {needs&&<div className="actions spaced"><Badge>{needs.label}</Badge>{needs.mayFlag&&act('Flag concern','v7-flag-concern',()=>forms.flag(m))}{needs.mayRecord&&act('Record outside reply','v7-outside-answer',()=>forms.outside(m))}{needs.mayAcknowledge&&act('Courtesy only','v7-courtesy',()=>forms.courtesy(m))}</div>}</article>;
}

// Each form returns to the conversation, so the next step is already on screen.
function useForms(c,open){
 const {modal,toast,start}=useDialogs(),client=useQueryClient();
 const save=(path,body,message)=>async(v,{key,at})=>{
  await post(`/tickets/${c.id}/${path}`,{version:c.version,...body,...v,confirmed:!!v.confirmed},key);
  const here=at.here();at.close();const still=start();await reload(client);
  if(here&&still.here())await open(c.id);
  if(message)toast(message);
 };
 const about=m=><Note><strong>{c.id} · {fmt(m.at)}</strong><p className="q-email">{m.text}</p></Note>;
 const decide=(m,action)=>save('message-decisions',{action,messageId:m.id});
 const sure=text=><label className="wide check"><input name="confirmed" type="checkbox" required/>{text}</label>;
 return {
  flag:m=>modal('Flag a concern',<EditForm save="Send for review" submit={decide(m,'flag')}>{about(m)}<Select label="Review needed" name="kind" options={['Safety','Service']}/><p className="field-hint">A manager will receive a follow-up. This keeps the customer message open.</p></EditForm>),
  escalation:m=>modal('Review escalation',<EditForm save="Save decision" submit={decide(m,'escalation')}>{about(m)}<Select label="Decision" name="decision" options={c.decisions}/><Area label="Action taken or reason for clearance" name="reason" required maxLength={2000}/>{sure('I reviewed this report and recorded the outcome. Service approvals stay separate.')}</EditForm>),
  courtesy:m=>modal('Record acknowledgement',<EditForm save="Record reason" submit={decide(m,'courtesy')}>{about(m)}<Select label="Reason" name="reason" options={['Customer thanked us without raising a new point','Customer confirmed receipt only']}/></EditForm>),
  outside:m=>modal('Record outside reply',<EditForm save="Record contact" submit={decide(m,'outside')}>{about(m)}<Select label="Actual channel" name="channel" options={['Email','Phone','Chat','In person']}/><EarlierTime label="Contact time (IST)" name="contactAt" created={c.created} reasons={c.historyReasons} initial={c.now}/>
   <Field label="Message, call or case reference" name="reference" required maxLength={250}/>{sure('I provided the answer outside the portal and checked this reference.')}</EditForm>),
  topic:m=>m.unread?toast('Mark the conversation reviewed before linking an existing question.'):modal('Continue an existing question',<EditForm save="Link question" submit={save('topics',{messageId:m.id})}><Note><p className="q-email">{m.text}</p></Note>
   <div className="wide"><label htmlFor="email-topic-id">Question this message continues</label><select required name="questionId" id="email-topic-id">{c.questions.map((q,i)=><option key={q.id} value={q.id}>Q{i+1} · {q.category} · {q.text||q.products.join(', ')||q.id}</option>)}</select></div>{sure('The customer has not raised another question in this message.')}</EditForm>),
  alternative:()=>modal('Record alternative contact',<EditForm save="Record contact" submit={save('alternative-contact',{attemptId:c.attempt.id},'Alternative contact recorded. Complete any remaining questions.')}><Note>Use this only if the customer received the answer another way. Email status and open questions stay unchanged.</Note>
   <Select label="Contact channel" name="channel" options={['Phone','Chat','In person']}/><Area label="Answer or contact evidence" name="evidence" required maxLength={2000}/>{sure('I confirmed the answer with the customer')}</EditForm>)};
}

// The same test the server applies: a holding message stays one with a signature or a new layout.
const compact=v=>String(v||'').normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
const isHolding=(text,phrases)=>phrases.some(p=>compact(text).includes(compact(p)));

function Composer({c,me,open,result,ai}){
 const {toast,missed,start}=useDialogs(),client=useQueryClient(),live=useLive(),{draft,unread,replaced,edit,clear,ready}=useDraft('/drafts/reply/'+c.id,me);
 const [cc,setCc]=useState(''),[answers,setAnswers]=useState([]),[sure,setSure]=useState(false),[checked,setChecked]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const mine=c.may.write,text=mine?draft?.text||'':'',language=mine&&draft?.language||c.language,locked=isHolding(text,c.holding),only=locked||!!draft?.ack,several=c.waiting.length>1;
 // Any change to the words, the recipients or what they answer needs a fresh confirmation.
 const again=()=>{setSure(false);setChecked(false);};
 const words=(value,more)=>{edit(value,more);again();};
 const submit=async e=>{
  e.preventDefault();
  if(busy||!mine||!draft)return;
  setBusy(true);setError('');
  const at=start();
  try{
   await ready();
   const saved=await post(`/tickets/${c.id}/replies`,{version:c.version,text,cc,language,respondsTo:several&&!only?answers:null,acknowledgement:only,finalConfirmed:sure,escalationReview:checked?c.review:'',composer:c.composer},draft.key);
   clear(text);const here=at.here();at.close();const still=start();await reload(client);
   if(here&&still.here())await result(saved.replyId);
  }catch(problem){
   if(!live.current)return missed(problem);
   if(problem.code==='idempotency_mismatch'&&problem.details?.entry){clear(problem.details.entry.text);await reload(client);await open(c.id);return toast('Your earlier reply was already queued. Check the outbox before writing another.');}
   setError(problem.message+(problem.status===409&&!replaced?' Your words are kept. Open the conversation again to continue.':''));
  }finally{setBusy(false);}
 };
 // An empty reply of one's own. The draft that was here, and any words added to it, stay on file.
 const human=async()=>{
  if(busy||!draft)return;
  setBusy(true);setError('');
  const at=start();
  try{await ready();await post(`/tickets/${c.id}/human-reply`,{version:c.version,text},draft.key);clear(text);const here=at.here();at.close();const still=start();await reload(client);if(here&&still.here())await open(c.id);toast('Started an empty human reply. Earlier draft evidence is retained.');}
  catch(problem){if(live.current)setError(problem.message);else missed(problem);}
  finally{setBusy(false);}
 };
 return <form id="v7-reply-form" className="spaced" onSubmit={submit}><div className="form-grid"><Field label="From · country mailbox" name="v7-from" value={c.from} type="email" readOnly/><Field label="To · original customer" name="v7-to" value={c.to} type="email" readOnly/>
   <div><label htmlFor="v7-cc">CC (optional)</label><input id="v7-cc" name="v7-cc" type="email" multiple placeholder="first@example.com, second@example.com" value={cc} onChange={e=>{setCc(e.target.value);again();}}/></div>
   <div><label htmlFor="v7-language">Reply language</label><select id="v7-language" value={language} disabled={!mine||!draft} onChange={e=>words(text,{language:e.target.value})}>{c.languages.map(x=><option key={x}>{x}</option>)}</select></div></div>
  <p className="spaced"><Badge>{c.composer?'AI-assisted demo · linked draft '+c.composer.draftId:'Human-composed reply'}</Badge></p><label className="spaced" htmlFor="v7-reply">Reply to customer</label><textarea id="v7-reply" readOnly={!mine||!draft} required maxLength={20000} placeholder="Write the customer reply. Internal notes remain in the ticket workspace." value={text} onChange={e=>words(e.target.value)}/>
  {mine&&unread&&<DraftUnread/>}{mine&&replaced&&<p className="callout warn" role="status" data-draft="replaced">{replaced}</p>}
  {!mine?<div className="callout spaced">{c.active?'Start working on this ticket to prepare a private reply.':'Reopen this ticket before preparing a reply.'}</div>:c.waiting.length>0&&<>
   {several&&!only&&<><p className="field-hint">Select only the messages answered in this reply.</p>{c.waiting.map(m=><label key={m.id} className="check"><input type="checkbox" name="respondsTo" value={m.id} checked={answers.includes(m.id)} onChange={e=>{setAnswers(a=>e.target.checked?[...a,m.id]:a.filter(x=>x!==m.id));again();}}/>{m.text.slice(0,90)} · {fmt(m.at)}</label>)}</>}
   <label className="check"><input type="checkbox" id="v7-ack-only" checked={only} disabled={locked||!draft} onChange={e=>words(text,{ack:e.target.checked})}/>Acknowledgement only · still needs an answer</label><p className="field-hint">A holding message, even with a signature, leaves the question open. To answer it, replace the holding text with the solution.</p></>}
  {c.review&&<div className="callout warn spaced"><label className="check"><input id="v7-escalation-reviewed" type="checkbox" required checked={checked} onChange={e=>setChecked(e.target.checked)}/>{c.review} · I have checked the latest message and followed the escalation process.</label></div>}
  <label className="check spaced"><input id="v7-final-confirm" type="checkbox" required checked={sure} onChange={e=>setSure(e.target.checked)}/>I reviewed this final reply{c.questions.length?', the questions above and its recipients':' and its recipients'}. Queue this exact text.</label>
  <div className="actions spaced"><Btn label="Insert acknowledgement" action="v7-reply-template" arg={c.id} cls="small" onClick={()=>mine&&draft?words(c.templates[language]||c.templates.English):toast(c.active?'Start work before editing this reply.':'Reopen this ticket before preparing a reply.')}/>
   {c.aiDraft&&<Btn label="AI reply draft" action="ai-draft" arg={c.id} onClick={()=>ai.list(c.id)}/>}{c.composer&&<Btn label="Start new human reply" action="v7-human-reply" arg={c.id+'|'+c.version} cls="small" aria-disabled={busy} onClick={human}/>}
   <Saving type="submit" disabled={!mine} busy={busy} label="Queue reply (demo)"/></div>
  <p className="field-hint">Claim this ticket first. Editing the reply or recipients clears the confirmation. AI drafts and their sources are checked again when queued. Nothing leaves this prototype.</p><div id="v7-reply-error" role="alert" className="form-error">{error}</div></form>;
}
