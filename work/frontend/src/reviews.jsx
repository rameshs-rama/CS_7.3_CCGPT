// Optional review requests: prepare one, record what the provider said, keep the customer's own wishes. Nothing is sent from here.
import {useRef,useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {useQueryClient} from '@tanstack/react-query';
import {get,idIn,post,reload} from './lib/api.js';
import {fmt} from './lib/format.js';
import {Area,Badge,Btn,EditForm,Select,useDialogs,useLive} from './ui.jsx';

const Box=({tone='',children})=><div className={('callout spaced '+tone).trim()}>{children}</div>;
const NO='Do not request reviews',YES='Customer permits review requests';
const waiting='Queued locally',unknown='Submission outcome unknown';

export function useReviews(){
 const {modal,close,toast,opening,start,once}=useDialogs(),client=useQueryClient(),navigate=useNavigate();
 const load=async(ask,show)=>{try{await opening(ask,show);}catch(e){toast(e.message);reload(client);}};
 const path=(id,form)=>`/tickets/${idIn(id)}/review-${form}`;
 // A refusal keeps the form and refreshes what is behind it. After a save the next dialog follows, unless the person has moved on.
 const save=(to,body,next)=>async(v,{key,at})=>{
  let done;
  try{done=await post(to,body(v),key);}catch(e){reload(client);throw e;}
  const here=at.here();at.close();const still=start();await reload(client);if(here&&still.here())await next(done);
 };
 const ask=id=>load(()=>get(path(id,'request')),f=>modal('Optional review request · '+id,<Prepare first={f} read={(type,language)=>get(path(id,'request'),{type,language})} preference={()=>preference(id)} open={open}
  submit={f=>save(path(id,'request'),v=>({version:f.version,storeId:f.storeId,type:v.type,language:v.language}),done=>open(done.id))}/>));
 const preference=id=>load(()=>get(path(id,'preference')),f=>modal('Customer review preference',<EditForm save="Save review preference" submit={save(path(id,'preference'),v=>({version:f.version,customerVersion:f.customerVersion,storeId:v.storeId,optOut:v.preference===NO,reason:v.reason}),()=>ask(id))}>
  <div className="wide callout"><strong>{f.customer}</strong> · {f.email||'No email'}<br/>Record the customer’s instruction. This changes optional review requests only; it does not affect support or remedies.</div>
  <Select label="Review requests" name="preference" options={[NO,YES]} value={f.optedOut?NO:YES}/>
  <Select label="Customer instruction applies to" name="storeId" id="preference-scope" options={[['all','All Phoenix stores'],...(f.store?[[f.store.id,f.store.name+' only']]:[])]} value={f.storeOnly?f.store.id:'all'}/>
  <Area label="Customer instruction / consent evidence" name="reason" required maxLength={2000}/>
  <div className="wide"><p>Existing email opt-outs, unsubscribe flags and provider blocks are retained. Restoring permission here never clears those restrictions.</p>
   {f.history.map((h,i)=><p key={h.at+i} className="field-hint">{fmt(h.at)} · {h.actor} · {h.scope} · {h.optedOut?NO:'Review permission recorded'} · {h.reason}</p>)}</div></EditForm>));
 const open=(id,time='')=>load(()=>get('/reviews/'+idIn(id)),r=>modal('Review request · '+id,<Record r={r} time={time}/>,<Actions r={r} act={act} stop={stop} preference={preference} ticket={()=>{close();navigate('/tickets/'+r.ticketId);}} close={close}/>));
 // One press, one change. A refusal can itself have changed the record, for example an invitation that is now on hold.
 const act=(r,step,body,done)=>once('review-'+r.id,async()=>{
  const at=start();
  let refused='';
  try{await post(`/reviews/${r.id}/${step}`,{status:r.status,...body});}catch(e){refused=e.message;}
  const here=at.here();if(!refused&&done)at.close();
  const still=start();await reload(client);
  if((refused||!done)&&here&&still.here())await open(r.id,refused?body.occurredAt:'');  // what was typed stays after a refusal
  if(refused||done)toast(refused||done);
 });
 const stop=id=>load(()=>get(`/reviews/${idIn(id)}/stop-check`),f=>modal('Confirm review opt-out · '+id,<EditForm save="Record check (demo)" submit={save(`/reviews/${id}/stop-check`,v=>({taskId:f.taskId,ownerId:f.ownerId,outcome:v.outcome,evidence:v.evidence,confirmed:!!v.confirmed}),()=>open(id))}>
  <div className="wide callout"><strong>{f.email}</strong> · {f.store} · {f.type}<br/>Check the provider queue for the invitation and any reminders. This records demo evidence only.</div>
  <div className="wide"><label htmlFor="stop-outcome">Provider result</label><select id="stop-outcome" name="outcome" required defaultValue=""><option value="">Select result…</option>{f.outcomes.map(o=><option key={o}>{o}</option>)}</select></div>
  <Area label="Evidence or escalation reference" name="evidence" required maxLength={2000}/>
  <div className="wide"><label className="check"><input type="checkbox" name="confirmed"/>I checked the provider and confirmed future invitations and reminders are stopped.</label><p className="field-hint">If still uncertain, choose Escalate to review lead. The follow-up will stay open with the original deadline.</p></div></EditForm>));
 return {ask,open};
}

// The target and language decide both the wording and whether the customer may be asked, so the server is asked again for each choice.
function Prepare({first,read,preference,open,submit}){
 const {toast}=useDialogs(),live=useLive(),turn=useRef(0),[f,setF]=useState(first),[wanted,setWanted]=useState({type:first.type,language:first.wording.language}),[busy,setBusy]=useState(false);
 const choose=async more=>{
  const next={...wanted,...more},mine=++turn.current;
  setWanted(next);setBusy(true);
  try{const found=await read(next.type,next.language);if(live.current&&mine===turn.current)setF(found);}
  catch(e){if(live.current&&mine===turn.current){setWanted({type:f.type,language:f.wording.language});toast(e.message);}}
  finally{if(live.current&&mine===turn.current)setBusy(false);}
 };
 // A refusal means the facts changed, so the form shows the present ones.
 const queue=async(...given)=>{try{await submit(f)(...given);}catch(e){if(live.current)choose({});throw e;}};
 const w=f.wording,ready=f.eligible&&!busy;
 return <EditForm save="Queue request locally (demo)" blocked={!ready} submit={queue}>
  <div className="wide callout"><strong>{f.customer}</strong> · {f.store||'Source store not confirmed'}<br/>{f.email||'No email'}<br/>Ticket: {f.status} · No rating or sentiment screening.</div>
  <div className="wide"><strong>Customer review preference:</strong> {f.optedOut?NO:'No review opt-out recorded'} {f.mayEdit&&<Btn label="Review contact preference" action="v7-review-preference" arg={f.id} cls="small" onClick={preference}/>}
   <p className="field-hint">Other email restrictions and provider suppression remain separate checks. {f.checks.map(id=><Btn key={id} label={'Open opt-out check · '+id} action="v7-review-record" arg={id} cls="small" onClick={()=>open(id)}/>)}</p></div>
  <div><label htmlFor="v7-review-type">Review target</label><select id="v7-review-type" name="type" value={wanted.type} onChange={e=>choose({type:e.target.value})}><option value="store">Store experience review</option><option value="product">Purchased product review</option></select><p className="field-hint">Store: experience with Phoenix/support. Product: the genuine linked purchased item.</p></div>
  <div><label htmlFor="v7-review-language">Invitation language</label><select id="v7-review-language" name="language" value={wanted.language} onChange={e=>choose({language:e.target.value})}>{f.languages.map(l=><option key={l}>{l}</option>)}</select></div>
  <div className={'wide callout '+(f.eligible?'good':'warn')} id="review-eligibility" role="status">{f.eligible?'Eligible to prepare a local demo request.':f.reason}{f.existingId&&<> <Btn label={'Open '+f.existingId} action="v7-review-record" arg={f.existingId} cls="small" onClick={()=>open(f.existingId)}/></>}</div>
  <div className="wide" id="review-preview" aria-busy={busy}><h3>Invitation preview</h3><p><strong>{w.subject}</strong><br/>{w.body}</p><p className="field-hint">{w.language} · {w.templateId} v{w.templateVersion} · Intended sender: {w.sender}</p></div>
  {f.type==='store'?<div className="wide"><p className="field-hint">Judge.me store-review link: setup required. This demo records an invitation only; it cannot send or open a real review link.</p></div>
   :<div className="wide"><h3>Product request</h3><p>Store: {f.store}. Source order: {f.order||'Not linked'}. Product: {f.product||'Not linked'}. Judge.me determines purchase verification.</p>
    <p className="field-hint">The same purchase is rechecked before dispatch. Local product requests expire in 24 hours in this demo. Unverified orders keep their service history. Do not substitute a store invitation.</p></div>}
  <div className="wide"><p>Recorded local opt-outs and demo request history are checked. Judge.me eligibility is not connected. Requesting a review is optional and never a condition of refund or closure.</p></div></EditForm>;
}

function StopPanel({check}){
 const done=check.status==='Confirmed';
 return <Box tone={done?'good':'warn'}><strong>Review opt-out · {check.status}</strong><br/>{check.again&&<>Later acceptance needs a fresh provider check. Prior stop evidence retained in history.<br/></>}{check.taskId} · {check.owner} · {done?'Checked '+fmt(check.closedAt):'Due '+fmt(check.dueAt)}<br/>
  {done?check.outcome:'Verify pending requests and reminders separately. Provider acceptance does not confirm that requests stopped.'}{check.evidence&&<><br/>{check.evidence}</>}</Box>;
}

const asksTime=r=>r.may.result&&r.status===unknown&&r.check?.status==='Confirmed';

function Record({r,time}){
 return <><dl className="fact-list"><dt>Ticket / store</dt><dd>{r.ticketId} · {r.store}</dd><dt>Target</dt><dd>{r.type==='store'?'Store experience invitation':'Purchased product request'}</dd><dt>State</dt><dd><Badge>{r.status}</Badge></dd><dt>Recipient</dt><dd>{r.email}</dd>
   <dt>Invitation evidence</dt><dd>{r.language||'Not recorded'} · {r.templateId||'Legacy record'} {r.templateVersion&&'v'+r.templateVersion}<br/>Intended sender: {r.sender||'Not recorded'}<br/>{r.subject}<br/>{r.body}</dd><dt>Delivery</dt><dd>Not confirmed. This prototype sends nothing.</dd></dl>
  {r.check&&<StopPanel check={r.check}/>}
  {asksTime(r)&&<Box><label htmlFor="review-result-time">Provider acceptance time (IST, if known)</label><input id="review-result-time" type="datetime-local" defaultValue={time}/>Leave blank to reopen the provider check. The opt-out remains active.</Box>}
  {r.providerResultAt&&<Box>Verified provider event · {fmt(r.providerResultAt)}</Box>}
  {(r.sendBy||r.hold)&&<Box tone={r.hold?'warn':''}>{r.sendBy&&'Demo cutoff · '+fmt(r.sendBy)}{r.sendBy&&r.hold&&<br/>}{r.hold}</Box>}
  {r.linkSetup&&<Box tone="warn">A real Judge.me store-review link needs configuration. No store-only Judge.me API is assumed.</Box>}
  {r.vendorCheck&&!r.check&&<Box tone="warn">Check the provider. The ticket changed or submission is uncertain. No cancellation or recall is confirmed.</Box>}
  {r.check?.status==='Confirmed'&&r.status===unknown&&<Box tone="warn">Future invitations stopped. The original submission outcome is still unknown.</Box>}
  <div className="timeline spaced">{r.history.map((h,i)=><div key={h.at+i} className="event"><strong>{h.status}</strong><p>{h.text}</p><span className="meta">{h.actor} · {fmt(h.at)}</span></div>)}</div></>;
}

function Actions({r,act,stop,preference,ticket,close}){
 const {toast}=useDialogs();
 // A half-typed time reads as empty, and empty reopens the provider check. So the person finishes or clears it first.
 const record=result=>{const time=result==='submitted'?document.querySelector('#review-result-time'):null;if(time?.validity.badInput){toast('Complete the provider acceptance date and time, or clear it.');time.focus();return;}act(r,'result',{result,occurredAt:time?.value||''});};
 const outcome=(label,result,cls='')=><Btn label={label} action="v7-review-outcome" arg={r.id+'|'+result} cls={cls} onClick={()=>record(result)}/>;
 return <>{r.may.stop&&<Btn label="Check opt-out" action="v7-review-stop" arg={r.id} cls="primary" onClick={()=>stop(r.id)}/>}
  {r.may.skip&&<Btn label="Skip held invitation" action="v7-review-skip" arg={r.id} onClick={()=>act(r,'skip',{},'Unverified review request skipped.')}/>}
  {r.may.preference&&<Btn label="Review contact preference" action="v7-review-preference" arg={r.ticketId} onClick={()=>preference(r.ticketId)}/>}
  {r.may.result&&<>{outcome(r.status===unknown?'Record checked acceptance (demo)':r.type==='store'?'Record demo invitation':'Provider accepted (demo)','submitted','primary')}{outcome('Outcome unknown','unknown')}{outcome('Failed (demo)','failed')}</>}
  {r.may.cancel&&<Btn label="Cancel local request" action="v7-review-cancel" arg={r.id} onClick={()=>act(r,'cancel',{},'Only the local unsent request was cancelled.')}/>}
  <Btn label="Open ticket" action="ticket" arg={r.ticketId} onClick={ticket}/><Btn label="Close" action="close" onClick={close}/></>;
}

export const stateOf=r=>r.hold&&r.status===waiting?'On hold':r.status;
