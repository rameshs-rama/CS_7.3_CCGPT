// Calls: the shared detail and every step of one simulated call. Nothing here rings; the server decides each rule again.
import {useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {useQueryClient} from '@tanstack/react-query';
import {get,idIn,post,reload} from './lib/api.js';
import {useDraft} from './lib/draft.js';
import {fmt} from './lib/format.js';
import {useMe} from './session.jsx';
import {Area,Badge,Btn,Card,DraftUnread,EditForm,Field,Note,Select,useDialogs} from './ui.jsx';

export const Pilot=()=><div className="callout spaced"><strong>CloudTalk Essential · simulation only.</strong> One mapped agent · USA pilot · planning volume about 50 calls/day (not a plan limit). No real calls, telephone links, recordings or provider credentials. UK and France require separate opt-in.</div>;
const Box=({children})=><div className="callout spaced">{children}</div>;
const RINGING=['Agent ringing','Customer ringing','Incoming ringing'];
const STOP='Wrong number';

export function useCalls(){
 const {modal,close,toast,start,once,opening}=useDialogs(),client=useQueryClient(),navigate=useNavigate(),{id:me}=useMe();
 const load=async(path,show)=>{try{await opening(()=>get(path),show);}catch(e){toast(e.message);}};
 const go=(path,state)=>{close();navigate(path,state&&{state});};
 const open=id=>load('/calls/'+idIn(id),c=>modal('Call · '+c.id,<Detail c={c} go={go}/>,<Controls c={c} act={act}/>));
 // After a step the call is shown again, unless the person has moved on by then.
 const step=async(at,id)=>{const here=at.here();at.close();const still=start();await reload(client);if(here&&still.here())await open(id);};
 const save=(c,path,body={})=>async(v,{key,at})=>{
  try{await post(`/calls/${c.id}/${path}`,{version:c.version,...body,...v},key);}catch(e){if(e.status===409)reload(client);throw e;}
  await step(at,c.id);
 };
 const event=(c,outcome)=>once('call-'+c.id,async()=>{
  const at=start();
  try{await post(`/calls/${c.id}/events`,{version:c.version,outcome});}
  catch(e){toast(e.message);if(e.status!==409)return;} // someone or something else moved this call on: show where it is now
  await step(at,c.id);
 });
 const act={event,
  cancel:c=>modal('Cancel simulated call',<EditForm save="Record cancellation" submit={save(c,'events',{outcome:'Cancelled'})}><Area label="Reason for cancelling" name="note" required maxLength={2000}/><Box>Available only before connection. Record the cancelled outcome honestly. Cancellation after the customer leg starts keeps a follow-up obligation; no real call is affected.</Box></EditForm>),
  reconcile:c=>modal('Reconcile unknown result (demo)',<EditForm save="Record simulated result" submit={save(c,'events')}><Select label="Confirmed simulated result" name="outcome" options={['Completed','No answer','Busy','Failed']}/><Area label="Reconciliation note" name="note" required maxLength={2000}/><Box>No provider was contacted. This records a hypothetical verified result; it does not redial.</Box></EditForm>),
  correct:c=>modal('Correct wrong number',<EditForm save="Save correction" submit={save(c,'correction')}><Box>The original reason and history stay visible. Restore the earlier callback only if contact is allowed and no callback is open.</Box><Field label="Reason for correction" name="correctionReason" required maxLength={250}/></EditForm>),
  link:c=>load(`/calls/${c.id}/tickets`,f=>modal('Link verified caller to ticket',<EditForm save="Link call" submit={(v,x)=>save({...c,version:f.version},'link',{ticketVersion:f.tickets.find(t=>t.id===v.ticketId)?.version})({...v,identityConfirmed:!!v.identityConfirmed},x)}>
   <div className="wide"><label htmlFor="ticketId">Existing ticket in this call market</label><select name="ticketId" id="ticketId" required><option value="">Select ticket</option>{f.tickets.map(t=><option key={t.id} value={t.id}>{t.label}</option>)}</select></div>
   <label className="wide check"><input type="checkbox" name="identityConfirmed" required/>I verified the caller and selected the correct ticket.</label><Area label="Identity evidence for unknown or shared phone" name="identityEvidence" maxLength={2000}/>
   <Box>{f.pending?`This call is awaiting review on ${f.pending}. Start working on that ticket and verify the caller. If unrelated, record Different conversation there first.`:'Start working on the selected ticket first. Closed tickets need explicit reopening. A phone match alone is not identity proof.'}</Box></EditForm>)),
  dispose:c=>modal('Record call disposition',<Disposition c={c} me={me} save={save(c,'disposition')}/>),
  follow:c=>modal('Account for call follow-up',<EditForm save="Confirm follow-up" submit={(v,x)=>save(c,'follow-up',{continuedTaskState:c.tasks.find(t=>t.id===v.continuedTaskId)?.state})({...v,continuedTaskAccepted:!!v.continuedTaskAccepted},x)}>
   <Select label="Completed callback" name="callbackCallId" options={[['','None selected'],...c.callbacks.map(x=>[x.id,x.label])]}/><Select label="Or continue in an open ticket follow-up" name="continuedTaskId" options={[['','None selected'],...c.tasks.map(t=>[t.id,t.label])]}/>
   <Area label="How the selected task continues this call (for task handover)" name="continuationNote" maxLength={2000}/><label className="wide check"><input type="checkbox" name="continuedTaskAccepted"/>I confirm the selected task and owner will handle this call follow-up.</label>
   <Box>For a task handover, confirm its relevance and record a short note. The call context is added to that task, and the earlier call deadline is retained. A completed callback does not require these fields.</Box></EditForm>),
  questions:c=>go('/tickets/'+c.ticketId,{open:'questions',call:c.id}),close};

 const incoming=()=>modal('Try incoming call',<EditForm save="Receive sample call" submit={async(v,{key,at})=>{const c=await post('/calls/samples',v,key);await step(at,c.id);}}>
  <Select label="Caller sample" name="sample" options={['Known USA customer','Unknown USA caller','Ambiguous UK household']}/><Select label="Sample result" name="outcome" options={['Incoming ringing','Missed']}/>
  <Box>Known: Zara’s USA number. Unknown: synthetic unrecognised USA number. Ambiguous: Emma/Noah UK household; enable UK first. Samples never create a ticket automatically.</Box></EditForm>);
 const setup=()=>load('/calls/setup',f=>modal('Call pilot setup',<EditForm save="Save demo setup" submit={async(v,{key,at})=>{
   await post('/calls/setup',{version:f.version,agentUserId:v.agentUserId,uk:!!v.uk,fr:!!v.fr,handoverOutstanding:!!v.handoverOutstanding,reason:v.reason},key);at.close();await reload(client);toast('Demo call setup saved. No account connected.');}}>
  <Box>Demonstration only. One mapped agent, USA enabled. About 50 calls/day is a planning assumption. Nothing connects to CloudTalk.</Box>
  <Select label="Mapped portal agent" name="agentUserId" value={f.agentUserId} options={f.agents.map(a=>[a.id,a.name])}/>
  <div className="wide"><label className="check"><input type="checkbox" name="uk" defaultChecked={f.markets.includes('uk')}/>Enable United Kingdom calls</label><label className="check"><input type="checkbox" name="fr" defaultChecked={f.markets.includes('fr')}/>Enable France calls</label></div>
  <p>No other European market is implied. The agent needs permission for every selected market.</p><label className="wide check"><input type="checkbox" name="handoverOutstanding"/>Hand outstanding call work to the new agent</label>
  <Area label="Handover reason (required only for outstanding work)" name="reason" maxLength={2000}/><Box>Handover preserves task deadlines and original attribution. Any active call becomes Outcome unknown and needs reconciliation. The new agent must explicitly start working on linked tickets.</Box></EditForm>));
 const dial=t=>modal('Call customer · simulation',<EditForm save="Start simulated call" submit={async(v,{key,at})=>{const c=await post(`/tickets/${t.id}/calls`,{version:t.version,phone:v.phone},key);await step(at,c.id);}}>
  <Box><strong>{t.customer.name||'Customer'}</strong><br/>{t.customer.phone||'No phone recorded'} · {t.country}<br/>First the mapped agent rings. The customer stage starts only after the agent answers. No real call will be placed.</Box>
  <Field label="Recorded customer phone" name="phone" type="tel" value={t.customer.phone||''} readOnly/><Box>Use Start working on this ticket first. Correct a missing or incorrect phone through the customer record. Resolved/closed tickets must be explicitly reopened.</Box></EditForm>);
 return {open,incoming,setup,dial};
}

function Controls({c,act}){
 const ringing=RINGING.includes(c.status),say=(label,outcome,cls)=><Btn key={outcome} label={label} action="ct-event" arg={`${c.id}|${outcome}|${c.version}`} cls={cls} onClick={()=>act.event(c,outcome)}/>;
 const step=(label,action,name,cls='small')=><Btn label={label} action={action} arg={c.id} cls={cls} onClick={()=>act[name](c)}/>;
 return <>{c.may.act&&<>{c.status==='Agent ringing'&&say('Simulate agent answers','Agent answered','primary')}{['Customer ringing','Incoming ringing'].includes(c.status)&&say('Simulate customer answers','Customer answered','primary')}
   {c.status==='In progress'&&say('Simulate call ends','Completed','primary')}{ringing&&['No answer','Busy','Failed'].map(x=>say('Simulate '+x.toLowerCase(),x,'small'))}{ringing&&step('Cancel simulated call','ct-cancel','cancel')}
   {(ringing||c.status==='In progress')&&say('Simulate unknown outcome','Outcome unknown','small')}{c.status==='Outcome unknown'&&step('Reconcile demo result','ct-reconcile','reconcile','primary')}
   {c.may.ask&&step('Capture call questions','ct-questions','questions')}{!c.ticketId&&step('Link verified ticket','ct-link','link')}{c.dispositions&&step('Record disposition','ct-disposition','dispose','primary')}{c.tasks&&step('Account for follow-up','ct-followup','follow','primary')}</>}
  {c.may.correct&&step('Correct wrong number','ct-correct-number','correct')}<Btn label="Close" action="close" onClick={act.close}/></>;
}

function Detail({c,go}){
 const ticket=(id,cls='link')=><Btn key={id} label={id} action="ticket" arg={id} cls={cls} onClick={()=>go('/tickets/'+id)}/>;
 return <><Pilot/>{c.safetyReviewTaskId&&<Box>Safety review · {c.safetyReviewTaskId} · Open the linked ticket to check the decision and customer response.</Box>}
  <dl className="fact-list"><dt>Direction / route</dt><dd>{c.direction} · {c.market}</dd><dt>Caller</dt><dd>{c.phone} · {c.identityState}</dd><dt>State</dt><dd><Badge>{c.status+' (demo)'}</Badge></dd><dt>Ticket</dt><dd>{c.ticketId?ticket(c.ticketId):'Not linked'}</dd><dt>Disposition</dt><dd>{c.disposition||'Not recorded'}</dd>
   {c.wrongNumber&&<><dt>Reason recorded</dt><dd>{c.wrongNumber.reason} · {c.wrongNumber.actor} · {fmt(c.wrongNumber.at)}</dd></>}<dt>Optional note</dt><dd>{c.note||'—'}</dd><dt>Follow-up</dt><dd>{c.followupOutcome||(c.required?'Outstanding':'No callback promised')}</dd></dl>
  <Card title="Customer matches and history">{c.matches.length?c.matches.map(m=><div key={m.customerId} className="spaced"><Btn label={m.name} action="customer" arg={m.customerId} cls="link" onClick={()=>go('/customers/'+m.customerId)}/> · {m.email}<div className="actions">{m.ticketIds.length?m.ticketIds.map(id=>ticket(id,'small')):'No previous tickets'}</div></div>):<p>No exact phone match. Verify the caller, then use New Query to create/review their contact and ticket.</p>}</Card>
  {!c.ticketId&&<Btn label={c.pendingTicket?'Review pending ticket '+c.pendingTicket:'Open New Query'} action="ct-new" arg={c.id} cls="small" onClick={()=>go(c.may.act?'/new?call='+c.id:c.pendingTicket?'/tickets/'+c.pendingTicket:'/new')}/>}
  <Card title="Call activity">{c.history.map((h,i)=><p key={i}><strong>{h.action}</strong> · {fmt(h.at)}<br/>{h.actor} {[h.wrongNumberReason,h.note||h.reason].filter(Boolean).join(' · ')}</p>)}</Card>
  <Box>Changing a call result does not send customer notice or change ticket status. Reconcile unknown outcomes before another attempt.</Box></>;
}

// The note is kept while it is typed: a safety report must first be linked to a ticket, and its words come back afterwards.
function Disposition({c,me,save}){
 const {draft,unread,edit,clear,ready}=useDraft('/drafts/call/'+c.id,me),[choice,setChoice]=useState(c.dispositions[0]);
 if(!draft)return unread?<DraftUnread/>:<p role="status">Loading…</p>;
 return <EditForm save="Save disposition" submit={async(v,x)=>{await ready();await save({...v,confirmWrongNumber:!!v.confirmWrongNumber},{...x,at:{here:x.at.here,close:()=>{clear(draft.text);x.at.close();}}});}}>
  <div><label htmlFor="disposition">Disposition</label><select id="disposition" name="disposition" value={choice} onChange={e=>setChoice(e.target.value)}>{c.dispositions.map(d=><option key={d}>{d}</option>)}</select></div>
  {choice===STOP&&<div className="wide callout warn" id="ct-stop-fields"><label htmlFor="wrongNumberReason">Why stop this callback?</label><select id="wrongNumberReason" name="wrongNumberReason" required><option value="">Select a verified reason</option>{c.reasons.map(r=><option key={r}>{r}</option>)}</select>
   <label className="check spaced"><input type="checkbox" name="confirmWrongNumber" required/>I verified the reason. Stop this callback and block further calls to this number.</label></div>}
  <div className="wide"><label htmlFor="note">Note or no-contact evidence</label><textarea id="note" name="note" maxLength={2000} value={draft.text} onChange={e=>edit(e.target.value)}/></div>
  <Note>A safety report in this note requires a verified ticket and manager review. To stop contact, enter the customer’s request or a reference. A missed call alone keeps the callback open. Use Wrong number only for a confirmed incorrect number.</Note></EditForm>;
}
