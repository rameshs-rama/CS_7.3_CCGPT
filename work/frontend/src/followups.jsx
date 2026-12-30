// Follow-ups: one table and one set of dialogs wherever a commitment appears (ticket page, follow-up list, reminders).
import {useRef,useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {useQueryClient} from '@tanstack/react-query';
import {get,post,reload} from './lib/api.js';
import {fmt,local} from './lib/format.js';
import {useCalls} from './calls.jsx';
import {useFinance} from './finance.jsx';
import {useService} from './requests.jsx';
import {useReviews} from './reviews.jsx';
import {Area,Badge,Btn,EditForm,Field,Note,Select,Table,people,useDialogs} from './ui.jsx';

export {Note,people};

export function TaskRows({rows}){
 const {open}=useFollowups(),navigate=useNavigate();
 return <Table headers={['Ticket / task','Next action','Current owner / missed owner','Deadline (IST)','State / action']}>{rows.map(t=><tr key={t.id}>
  <td>{t.ticketId?<Btn label={t.ticketId} action="ticket" arg={t.ticketId} cls="link" onClick={()=>navigate('/tickets/'+t.ticketId)}/>:t.sourceId}<span className="sub">{t.id} · {t.sourceType}</span></td>
  <td>{t.title}<span className="sub">{t.sourceId}{t.firstMissedAt&&' · Missed: '+fmt(t.firstMissedAt)}</span></td>
  <td>{t.owner}{t.missedBy&&<span className="sub">At missed deadline: {t.missedBy}</span>}</td>
  <td>{fmt(t.dueAt)}{t.recoveryDueAt&&<span className="sub">Recovery · {fmt(t.recoveryDueAt)}</span>}{t.overdue&&<span className="sub danger">{t.minutesLate} minutes overdue</span>}</td>
  <td><Badge>{t.status==='open'?t.overdue?'Overdue':'Open':t.status==='completed'?'Completed':'Cancelled'}</Badge><div className="spaced"><Btn label="View task" action="task-open" arg={t.id} cls="small" onClick={()=>open(t.id)}/></div></td></tr>)}</Table>;
}

// A reply typed as earlier than the ticket needs a reason. Correcting the date is offered first.
export function EarlierTime({label,name,created,reasons,initial,required=true}){
 const [value,setValue]=useState(initial),[keep,setKeep]=useState(false),input=useRef();
 const earlier=!!value&&value<local(created),set=v=>{setValue(v);if(v>=local(created))setKeep(false);};
 return <><div><label htmlFor={name}>{label}</label><input id={name} name={name} type="datetime-local" required={required} ref={input} value={value} onChange={e=>set(e.target.value)}/></div>
  {earlier&&<div className="wide callout warn" role="status"><strong>Reply time is earlier than this ticket.</strong> Check the date and use the actual reply reference.
   <div className="actions"><button type="button" onClick={()=>{set(initial);input.current.focus();}}>Correct date</button><button type="button" onClick={()=>setKeep(true)}>Record earlier contact</button></div>
   {keep&&<label>Reason for earlier reply<select name="historicalReason" autoFocus><option value="">Select reason</option>{reasons.map(r=><option key={r}>{r}</option>)}</select></label>}</div>}</>;
}

export function useFollowups(){
 const {modal,close,toast,start,once,opening}=useDialogs(),client=useQueryClient(),navigate=useNavigate(),calls=useCalls(),service=useService(),money=useFinance(),reviews=useReviews();
 const load=async(path,show)=>{try{await opening(()=>get(path),show);}catch(e){toast(e.message);}};
 const saved=async(at,message)=>{at.close();await reload(client);if(message)toast(message);};
 const related={call:calls.open,request:service.open,waiver:service.waiver,return:service.openReturn,parcel:()=>service.parcels(),refund:money.refund,dispute:money.dispute,payment:money.verify,review:reviews.open}; // these open their own dialog; anything else is on the ticket
 const go=(id,open)=>{close();navigate('/tickets/'+id,open?{state:{open}}:{});};

 const open=id=>load('/tasks/'+id,t=>modal('Follow-up · '+t.id,<>
  <Badge>{t.overdue?'Overdue':t.status}</Badge><h3 className="spaced">{t.title}</h3>
  <dl className="fact-list spaced"><dt>Ticket / source</dt><dd>{t.ticketId||'Not yet matched'} · {t.sourceId}</dd><dt>Responsible person</dt><dd>{t.owner}</dd><dt>Task due</dt><dd>{fmt(t.dueAt)}</dd><dt>Original deadline</dt><dd>{fmt(t.originalDueAt)}</dd>
   {t.questionId&&<><dt>Case due</dt><dd>{fmt(t.caseDueAt)}</dd><dt>Question due</dt><dd>{fmt(t.questionDueAt)}</dd></>}{t.recoveryDueAt&&<><dt>Recovery agreed</dt><dd>{fmt(t.recoveryDueAt)}</dd></>}
   <dt>First missed deadline</dt><dd>{fmt(t.firstMissedAt)}{t.missedBy&&' · '+t.missedBy}</dd><dt>Reminder time</dt><dd>{fmt(t.remindAt)}</dd><dt>Completed</dt><dd>{fmt(t.completedAt)} · {t.outcome||'—'}</dd></dl>
  <div className="callout spaced">{t.coverage==='complete'?'Task history is recorded below.':'Migrated sample: earlier task history is unavailable. Excluded from historical missed-follow-up totals.'}</div>
  <div className="timeline spaced">{t.history.map((h,i)=><div key={i} className="event"><strong>{h.action}</strong><p>{h.reason}{h.before&&<><br/>Was: {h.before.owner} · {fmt(h.before.dueAt)}<br/>Now: {h.after.owner} · {fmt(h.after.dueAt)}</>}</p><span className="meta">{h.actor} · {fmt(h.at)}</span></div>)}</div></>,
  <>{(t.ticketId||t.status==='open'&&related[t.opens])&&<Btn label={t.status==='open'?'Open related action':'View ticket'} action={t.status==='open'?'task-source':'ticket'} arg={t.status==='open'?t.id:t.ticketId} cls={t.status==='open'?'primary':''} onClick={()=>t.status==='open'&&related[t.opens]?related[t.opens](t.opens==='payment'?t.id:t.sourceId):go(t.ticketId,t.status==='open'&&t.opens)}/>}
   {t.mayComplete&&<Btn label={t.questionId?'Record answer':'Complete follow-up'} action="task-complete" arg={t.id} onClick={()=>complete(t.id)}/>}
   {t.mayEdit&&<Btn label="Change owner / deadline" action="task-edit" arg={t.id} onClick={()=>edit(t.id)}/>}
   {t.maySnooze&&<Btn label="Remind in 15 minutes" action="task-snooze" arg={t.id} onClick={()=>snooze(t)}/>}</>));

 const edit=id=>load('/tasks/'+id,t=>{
  if(!t.mayEdit)return toast('Your current role cannot manage this task.');
  modal('Change follow-up owner / deadline',<EditForm save="Save task change" submit={async(v,{key,at})=>{await post(`/tasks/${id}/changes`,{version:t.version,ownerId:v.ownerId,dueAt:v.dueAt,reason:v.reason},key);await saved(at,'Task updated everywhere; previous deadline retained.');}}>
   <Select label="Responsible person" name="ownerId" id="task-new-owner" options={people(t.people)} value={t.ownerId}/>
   <Field label={t.caseDueAt&&t.firstMissedAt?'Recovery time (IST) · keep shown time for an owner-only change':'Task due (IST)'} name="dueAt" type="datetime-local" value={local(t.recoveryDueAt||t.dueAt)} required/>
   <Area label="Reason for changing this commitment" name="reason" required maxLength={2000}/>
   <Note>Only active people with the required permissions and country scope are listed. Take over ticket work before changing a colleague’s commitment. The original deadline and any missed commitment remain in history.</Note></EditForm>);
 });

 const complete=id=>load('/tasks/'+id,t=>{
  if(!t.mayComplete)return toast(t.step==='email-escalation'?'Open the ticket or its email conversation for manager review.':t.step==='email-initial-classification'?'Review the email questions on the ticket first.':'Complete follow-up is not allowed for your current role.');
  if(t.question?.unclassified)return toast('Ask a manager to classify this question first.');
  if(t.needsClassification)return modal('Classification is required',<p>A manager must choose the ticket’s query type, main category and child category before this action can finish.</p>,<Btn label="Open ticket" action="ticket" arg={t.ticketId} cls="primary" onClick={()=>go(t.ticketId)}/>);
  modal(t.questionId?'Record answer · '+t.questionId:'Complete customer follow-up',<Completion t={t} saved={saved}/>);
 });

 const snooze=t=>once('snooze-'+t.id,async()=>{const at=start();try{await post(`/tasks/${t.id}/reminder`,{version:t.version});await saved(at,'Reminder moved by 15 minutes. Task deadline is unchanged.');}catch(e){toast(e.message);}});

 const remind=async(t,time,{key,at})=>{await post(`/tasks/${t.id}/reminder`,{version:t.version,at:time},key);await saved(at,'Reminder changed; deadline retained.');};

 const add=ticketId=>load(`/tickets/${ticketId}/forms/followup`,f=>modal('Add a customer follow-up',<EditForm save="Add follow-up" submit={async(v,{key,at})=>{await post(`/tickets/${ticketId}/follow-ups`,{version:f.version,title:v.title,ownerId:v.ownerId,dueAt:v.dueAt},key);await saved(at,'Follow-up added with an automatic reminder.');}}>
  <Select label="Next action" name="title" options={f.titles}/><Select label="Responsible person" name="ownerId" id="follow-owner" options={people(f.people)} value={f.me}/><Field label="Due at (IST)" name="dueAt" type="datetime-local" value={f.dueAt} required/></EditForm>));
 return {open,edit,complete,snooze,remind,add};
}

const BY_CHANNEL={Email:'Answered by email',Phone:'Answered by phone',Chat:'Answered in chat','In person':'Answer shared with customer'};
function Completion({t,saved}){
 const q=t.question,[outcome,setOutcome]=useState(BY_CHANNEL[q?.evidence?.channel]||(q?.manualEmail?'Answered by email':t.outcomes[0]));
 const proof=q?.offerProof&&(q.manualEmail||outcome==='Answered by email');
 return <EditForm save="Record completed action" submit={async(v,{key,at})=>{
   await post(`/tasks/${t.id}/completion`,{version:t.version,outcome:v.outcome,note:v.note,confirmed:!!v.actual,...(proof?{contactAt:v.contactAt,reference:v.reference}:{})},key);await saved(at);}}>
  {q&&<Note><strong>{q.category}</strong><br/>{q.text}</Note>}
  <div><label htmlFor="outcome">Outcome</label><select id="outcome" name="outcome" value={outcome} onChange={e=>setOutcome(e.target.value)}>{t.outcomes.map(o=><option key={o}>{o}</option>)}</select></div>
  {proof&&<div className="wide" id="outside-email-proof"><p className="field-hint">This ticket has no portal email. Record the original evidence for an outside reply.</p>
   <Field label="Reply time (IST)" name="contactAt" type="datetime-local" value={t.now}/><Field label="Message, call or chat reference" name="reference" maxLength={250}/></div>}
  {q?.fromEmail&&<div className="wide field-hint">{q.evidence?`Linked evidence · ${q.evidence.channel} · ${q.evidence.reference} · ${fmt(q.evidence.at)}`:'Use Email conversation to send a reply or record outside evidence before completing this question.'}</div>}
  <Area label="Brief evidence / outcome" name="note" required maxLength={4000}/>
  <label className="wide check"><input name="actual" type="checkbox" required/>I confirm this action has been completed</label></EditForm>;
}
