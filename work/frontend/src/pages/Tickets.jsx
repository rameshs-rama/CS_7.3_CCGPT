// All Tickets: the shared list and the ticket page. Every permission shown here is checked again by the server.
import {Fragment,useEffect,useRef,useState} from 'react';
import {useLocation,useNavigate,useParams,useSearchParams} from 'react-router-dom';
import {keepPreviousData,useQuery,useQueryClient} from '@tanstack/react-query';
import {get,idIn,post,reload} from '../lib/api.js';
import {useDraft} from '../lib/draft.js';
import {fmt,local} from '../lib/format.js';
import {EarlierTime,Note,TaskRows,people,useFollowups} from '../followups.jsx';
import {useCalls} from '../calls.jsx';
import {useAiDrafts} from '../aidraft.jsx';
import {useCapture} from '../capture.jsx';
import {useConversation} from '../conversation.jsx';
import {useExport} from '../exports.jsx';
import {useFinance} from '../finance.jsx';
import {ProofPanel,blankProof,proofForServer} from '../questions.jsx';
import {Referral} from '../referral.jsx';
import {useService} from '../requests.jsx';
import {useMe} from '../session.jsx';
import {useReviews} from '../reviews.jsx';
import {useShopify} from '../shopify.jsx';
import {TicketRows} from '../tickets.jsx';
import {Area,Badge,Btn,Card,Denied,DraftUnread,EditForm,Field,Head,SearchBox,Select,useDialogs,useLive} from '../ui.jsx';

export default function Tickets(){
 const {id}=useParams();
 if(!useMe().grants.includes('read'))return <Denied title="All Tickets"/>;
 return id?<Ticket key={id} id={id}/>:<List/>;
}

const REPORT=['queryTypeId','parentId','childId','categoryId','productId','channel','country']; // set by a report's drill-down

function List(){
 const [params,setParams]=useSearchParams(),navigate=useNavigate(),here=useLocation(),save=useExport();
 // Clear, Back or the menu start the search box afresh, whatever was half typed in it. Its own searches leave it alone.
 const [box,setBox]=useState({at:here.key,n:0});
 if(here.key!==box.at)setBox({at:here.key,n:box.n+(here.state?.typed?0:1)});
 const chosen=from=>{const at=k=>from.get(k)||'';return {q:at('q'),status:at('status'),open_only:at('open')?'true':'',owner:at('owner'),page:at('page'),start:at('from'),end:at('to'),...Object.fromEntries(REPORT.map(k=>[k,at(k)]))};},filter=chosen(params);
 const {data,error,isPlaceholderData:changing}=useQuery({queryKey:['tickets',filter],queryFn:()=>get('/tickets',filter),placeholderData:keepPreviousData});
 const set=(v,typed)=>{const next=new URLSearchParams(window.location.search);if(v.page&&(changing||(next.get('q')||'')!==filter.q))return;next.delete('page');for(const [k,x] of Object.entries(v))if(x)next.set(k,x);else next.delete(k);setParams(next,{replace:true,state:{typed}});};
 const pick=status=>set({status,...(!status||['Resolved','Closed'].includes(status)?{open:''}:{})});
 const clear=()=>setParams({},{replace:true});
 // The file follows the address, which already holds a search typed a moment ago, also before the list has caught up.
 return <><Head title="All Tickets" sub="Search across every team member, customer and linked reference.">{data?.mayWork&&<Btn label="+ New query" action="new" cls="primary" onClick={()=>navigate('/new?apart=1')}/>}</Head>
  <div className="toolbar"><SearchBox key={box.n} id="ticket-search" placeholder="Search any ticket attribute..." aria-label="Search tickets" style={{maxWidth:400}} value={filter.q} onChange={q=>set({q},true)}/>
   <select id="ticket-status" className="date-filter" aria-label="Filter by status" value={filter.status} onChange={e=>pick(e.target.value)}><option value="">All statuses</option>{(data?.statuses||[filter.status].filter(Boolean)).map(s=><option key={s}>{s}</option>)}</select>
   <Btn label="Clear filters" action="clear-filters" onClick={clear}/>{data?.mayExport&&<Btn label="Export all matches" action="export-filter" onClick={()=>save('/exports/tickets',{params:{...chosen(new URLSearchParams(window.location.search)),page:''}})}/>}</div>
  {(filter.owner||filter.open_only)&&data&&<div className="callout spaced">Showing {filter.open_only?'open tickets':'tickets'}{filter.owner&&' assigned to '+data.ownerName}. <Btn label="Show all tickets" action="clear-filters" onClick={clear}/></div>}
  {data?.report&&<div className="callout spaced">{data.report} · Ticket creation date</div>}
  {error&&<div className="callout error" role="alert">{error.message}</div>}
  {data?<section className="card spaced"><TicketRows rows={data.rows}/><div className="table-footer"><span role="status">{data.total} matching tickets · Page {data.page} of {data.pages}</span>
   <div className="actions"><button type="button" data-act="prev-page" disabled={data.page===1} onClick={()=>set({page:data.page-1})}>Previous</button><button type="button" data-act="next-page" disabled={data.page>=data.pages} onClick={()=>set({page:data.page+1})}>Next</button></div></div></section>:!error&&<p role="status">Loading…</p>}</>;
}

// A colleague may ask for this ticket or add to it while the page is open, so it is read again quietly.
function Ticket({id}){
 const client=useQueryClient();
 const {data:t,error}=useQuery({queryKey:['ticket',id],queryFn:()=>get('/tickets/'+idIn(id),undefined,!!client.getQueryData(['ticket',id])),refetchInterval:20000});
 if(error&&!t)return <><Head title={id} sub="All Tickets"/><div className="callout error" role="alert">{error.message}</div></>;
 if(!t)return <p role="status">Loading…</p>;
 return <Page t={t}/>;
}

function useActions(t){
 const {modal,close,toast,missed,start,opening}=useDialogs(),client=useQueryClient(),base='/tickets/'+t.id;
 const refresh=()=>reload(client);
 const send=async(path,body,message,key)=>{const at=start(),reply=await post(base+path,{version:t.version,...body},key);at.close();await refresh();if(message)toast(typeof message==='function'?message(reply):message);return reply;};
 // A button press has no form to hold the message, so a refusal is announced and the page is read again.
 const busy=useRef(false);
 const press=async(path,body,message)=>{if(busy.current)return toast('Still saving. Your first press counts.');busy.current=true;const at=start();try{await send(path,body,message);}catch(e){at.close();toast(e.message);refresh();}finally{busy.current=false;}};
 const form=async(name,show)=>{try{await opening(()=>get(base+'/forms/'+name),show);}catch(e){toast(e.message);refresh();}};
 return {modal,close,toast,missed,start,send,press,form,refresh};
}
const HANDED='Handover recorded. Assigned owner and deadlines unchanged.';

function Page({t}){
 const navigate=useNavigate(),[params]=useSearchParams(),here=useLocation(),follow=useFollowups(),mail=useConversation(),ai=useAiDrafts(mail.open),shop=useShopify(),reviews=useReviews(),calls=useCalls(),capture=useCapture(),service=useService(),a=useActions(t),{may}=t;
 const handover=useHandover(t,a);
 // "Open related action" on an email task, or "Capture call questions" on a call, leads straight to its dialog, once. So does a request for a ticket a colleague is working on.
 const wanted=here.state?.open,from=here.state?.call;
 useEffect(()=>{if(wanted){navigate(here.pathname+here.search,{replace:true,state:null});if(wanted==='conversation')mail.open(t.id);else if(wanted==='questions')capture(t.id,'',from);else if(wanted==='takeover'&&t.worker&&!t.mine)handover.ask();}},[wanted]); // eslint-disable-line react-hooks/exhaustive-deps
 const work=()=>t.mine||!t.worker?a.press('/work',{start:!t.mine}):handover.ask();
 const assign=()=>a.form('assign',f=>a.modal('Assign ticket '+t.id,<EditForm save="Save ticket owner" submit={(v,{key})=>a.send('/assignment',{version:f.version,ownerId:v.ownerId},'',key)}>
  <Select label="Ticket owner" name="ownerId" id="ticket-owner" options={people(f.people)} value={f.ownerId}/><Note>Each follow-up has its own responsible person. Change those in Follow-ups when a task also needs handover.</Note></EditForm>));
 return <>{params.get('from')==='new'&&<Btn label="← Back to new query" action="intake-resume" cls="back-link" onClick={()=>navigate('/new')}/>}
  <Head title={t.id+' · '+t.subject} sub={[t.customer.name,t.brand,t.orderName||'No order linked'].join(' · ')}><Btn label="Email conversation" action="v7-conversation" arg={t.id} onClick={()=>mail.open(t.id)}/>{may.aiDraft&&<Btn label="AI reply draft" action="ai-draft" arg={t.id} onClick={()=>ai.list(t.id)}/>}<Btn label="Shopify order" action="v7-shopify" arg={t.id} onClick={()=>shop.open(t.id)}/><Btn label="Review request" action="v7-review" arg={t.id} onClick={()=>reviews.ask(t.id)}/><Btn label="Call customer" action="ct-outbound" arg={t.id} onClick={()=>calls.dial(t)}/><Btn label="Customer history" action="customer" arg={t.customerId} onClick={()=>navigate('/customers/'+t.customerId)}/>{may.record&&<Btn label="Request service action" action="service" arg={t.id} cls="primary" onClick={()=>t.active&&t.worker&&!t.mine?handover.ask():service.ask(t.id)}/>}</Head>
  {!t.active&&<div className="callout warn spaced">Reopen this ticket using Change status before adding a follow-up or requesting a service action.</div>}
  <Referral t={t}/>
  <div className="v7-context">{t.context.map(([label,strong,detail])=><div key={label}><span className="meta">{label}</span><strong>{strong}</strong><span>{detail}</span></div>)}</div>
  {t.type==='Unclassified'&&<div className="callout warn spaced">{t.mine?'Capture all questions, including those you answered straight away.':'The agent working on this ticket can classify the email and capture every question.'} {t.initialClassification&&may.capture&&<Btn label="Classify incoming email" action="v7-classify" arg={t.id} cls="small" onClick={()=>capture(t.id)}/>}</div>}
  <Triage t={t} follow={follow}/>
  {t.linkedServices.map(s=><div key={s.id} className="callout spaced">This contact is linked to <Btn label={'Replacement '+s.id} action="approval" arg={s.id} cls="link" onClick={()=>service.open(s.id)}/> · {s.status} · {s.reference}</div>)}
  <div className="welcome-note"><span className="avatar">{(t.worker||'—').slice(0,2).toUpperCase()}</span><p><strong>Working now: {t.worker||'Nobody'}</strong><br/>Assigned to: {t.owner} · Last change: {t.lastEditor} · Ticket revision {t.version}</p>
   <div className="actions" style={{marginLeft:'auto'}}>{may.work&&t.active&&!t.handover&&<Btn label={t.mine?'Stop working':t.worker?'Request takeover':'Start working'} action="claim" arg={t.id} onClick={work}/>}{may.assign&&<Btn label="Assign ticket" action="assign" arg={t.id} onClick={assign}/>}</div></div>
  {t.notice&&<div className="callout spaced">{t.notice} · Now working: {t.worker}</div>}
  <Contacts t={t} a={a}/>{handover.panel}
  {t.call&&<div className="callout spaced">Verify the caller and link {t.call} after you start working. <Btn label="Review call" action="ct-detail" arg={t.call} cls="small" onClick={()=>calls.open(t.call)}/> {t.mine&&<Btn label="Different conversation" action="call-unrelated" arg={t.id} cls="small quiet" onClick={()=>a.modal('Different conversation',<EditForm save="Keep separate" submit={(v,{key})=>a.send('/separate-conversation',{reason:v.reason},'',key)}><Area label="Why is this ticket unrelated to the call?" name="reason" required maxLength={2000}/><Note>The call and its open actions will remain in Calls.</Note></EditForm>)}/>}</div>}
  <Questions t={t} a={a} follow={follow}/>
  <div className="details-grid spaced">
   <Card title="Conversation & activity">{t.description&&<div className="callout"><strong>Customer message</strong><p>{t.description}</p></div>}
    <div className="timeline spaced">{t.events.length?t.events.map((e,i)=><div key={t.events.length-i} className="event"><div className="event-title">{e.actor} · {e.type}</div><p>{e.text}</p>
     {e.historicalReason&&<span className="sub">Earlier contact · {e.historicalReason} · {e.historicalReference}</span>}{e.correctedFrom&&<span className="sub">Corrected before saving · originally entered {fmt(e.correctedFrom)}</span>}
     <span className="meta">Occurred: {fmt(e.at)}{e.recordedAt&&e.recordedAt!==e.at&&<><br/>Recorded: {fmt(e.recordedAt)}</>}</span></div>):<p>No activity recorded yet.</p>}</div></Card>
   <Card title="Add an update">{may.record?<Update t={t} a={a} takeover={handover.ask}/>:<p>You can view all activity. Your role controls which operational actions you may record.</p>}</Card>
   <Details t={t} a={a}/></div>
  <section className="card spaced"><div className="card-head"><h2>Follow-ups for this ticket</h2>{may.record&&<Btn label="+ Add follow-up" action="task-add" arg={t.id} onClick={()=>follow.add(t.id)}/>}</div><TaskRows rows={t.tasks}/></section></>;
}

function Triage({t,follow}){
 const money=useFinance();
 if(!t.triage.length)return null;
 return <div className={'callout spaced '+(t.triage.some(x=>x.pending)?'warn':'')}>{t.triage.map(x=><div key={x.taskId}><strong>{x.kind} · {x.status}</strong> · {x.kind==='Safety'
   ?<>{x.signal} · {x.language} · {x.owner}{x.backup?' · Backup '+x.backup:' · Backup unavailable. Ask Super Admin to restore coverage.'}{x.updatedAt&&' · Customer updated '+fmt(x.updatedAt)} <Btn label="View review" action="task-open" arg={x.taskId} cls="small" onClick={()=>follow.open(x.taskId)}/></>
   :<>{x.owner} · {x.taskId}{x.pending?' · Hold related refunds. Check by '+fmt(x.dueAt)+' · Provider deadline unverified'+(x.escalated?' · Escalated':''):[' · '+fmt(x.checkedAt),...x.progress].join(' · ')} {x.mayVerify?<Btn label="Verify payment" action="verify-payment" arg={x.taskId} cls="small primary" onClick={()=>money.verify(x.taskId)}/>:x.disputeId?<Btn label="View dispute" action="dispute" arg={x.disputeId} cls="small" onClick={()=>money.dispute(x.disputeId)}/>
     :<Btn label={x.pending?'View task':'Review history'} action="task-open" arg={x.taskId} cls="small" onClick={()=>follow.open(x.taskId)}/>}</>}</div>)}</div>;
}

// Someone else is working: ask them to release it, or let a manager move the work.
function useHandover(t,a){
 const move=(action,extra)=>a.press('/handovers',{action,...extra},HANDED);
 const supervise=()=>a.form('handover',f=>a.modal('Supervisor transfer',<EditForm save="Transfer work" submit={(v,{key})=>a.send('/handovers',{version:f.version,action:'Supervisor transfer',successorId:v.successorId,reason:v.reason},HANDED,key)}>
  <Note>Urgent deadline or absent colleague? The active worker will change. The original assignment and all follow-up deadlines will stay in place.</Note><Select label="New active worker" name="successorId" options={people(f.people)} value={f.successorId}/><Select label="Reason" name="reason" options={f.reasons}/></EditForm>));
 const h=t.handover,transfer=t.may.supervise&&<Btn label="Supervisor transfer" action="handover-override" arg={t.id} cls={h?'small':''} onClick={supervise}/>;
 const panel=h&&<div className="callout warn spaced">{h.to} has requested takeover. Assigned owner and deadlines stay the same. <div className="actions">
  {t.mine&&<><Btn label={'Release to '+h.to} action="handover-accept" arg={t.id} cls="small primary" onClick={()=>move('Accept')}/><Btn label="Keep working" action="handover-decline" arg={t.id} cls="small" onClick={()=>move('Decline')}/></>}
  {h.own&&<Btn label="Withdraw request" action="handover-withdraw" arg={t.id} cls="small" onClick={()=>move('Withdraw')}/>}{transfer}</div></div>;
 const ask=()=>a.modal('Take over from '+t.worker+'?',<><p>Request release from the current worker. You can still read the ticket and record incoming replies. Your draft stays private.</p>{h&&<p>{h.to} has requested takeover. Assigned owner and deadlines stay the same.</p>}</>,
  <><Btn label="Keep reading" action="close" onClick={a.close}/>{!h&&<><Btn label="Request takeover" action="claim-confirm" arg={t.id} cls="primary" onClick={()=>move('Request')}/>{transfer}</>}</>);
 return {panel,ask};
}

function Contacts({t,a}){
 const text=m=><Note>{m.text}</Note>,save=(m,action)=>(v,{key})=>a.send('/contact-decisions',{action,messageId:m.id,...v,confirmed:!!v.confirmed},'',key);
 const review=m=>a.modal('Review escalation',<EditForm save="Save decision" submit={save(m,'escalation')}>{text(m)}<Select label="Decision" name="decision" options={['Escalation action completed','Reviewed and cleared']}/><Area label="Action or clearance reason" name="reason" required maxLength={2000}/>
  <label className="wide check"><input type="checkbox" required name="confirmed"/>I reviewed this escalation. Any service approvals remain separate.</label></EditForm>);
 const outcome=m=>a.modal('Record customer outcome',<EditForm save="Record answer" submit={save(m,'outcome')}>{text(m)}<Select label="Contact channel" name="channel" options={['Email','Phone','Chat','In person']}/>
  <EarlierTime label="Contact time (IST)" name="contactAt" created={t.created} reasons={t.historyReasons} initial={t.now}/><Field label="Message, call or case reference" name="reference" required maxLength={250}/>
  <label className="wide check"><input type="checkbox" required name="confirmed"/>I checked that the answer was shared with the customer.</label></EditForm>);
 const courtesy=m=>a.modal('Record acknowledgement',<EditForm save="Confirm" submit={save(m,'courtesy')}>{text(m)}<Select label="Reason" name="reason" options={['Customer thanked us without raising a new point']}/></EditForm>);
 const flag=m=>a.modal('Flag a concern',<EditForm save="Send for review" submit={save(m,'flag')}>{text(m)}<Select label="Review needed" name="kind" options={['Safety','Service']}/></EditForm>);
 return t.contacts.map(m=><div key={m.id} className="callout warn spaced">New customer update · {m.text}<div className="actions spaced">
  {m.waiting?<><p>{m.kind} escalation · {m.owner}{m.backup&&' · Backup '+m.backup}</p>{m.mayReview&&<Btn label="Review escalation" action="contact-escalation" arg={m.id} cls="small primary" onClick={()=>review(m)}/>}</>
   :m.mayAnswer?<>{m.kind&&<p>{m.decision} · {m.reason}</p>}<Btn label="Record outcome" action="contact-reviewed" arg={t.id} cls="small" onClick={()=>outcome(m)}/>{m.mayAcknowledge&&<Btn label="Courtesy only" action="contact-courtesy" arg={m.id} cls="small" onClick={()=>courtesy(m)}/>}{m.mayFlag&&<Btn label="Flag concern" action="contact-flag" arg={m.id} cls="small" onClick={()=>flag(m)}/>}</>
   :'Current worker to review'}</div></div>);
}

function Questions({t,a,follow}){
 const navigate=useNavigate(),rows=t.questions,waiting=rows.filter(q=>q.waiting),{ask}=t.may,offer=t.active&&t.may.work;
 const capture=useCapture(),add=()=>capture(t.id);
 const several=()=>a.form('questions',f=>a.modal('Record a shared answer',<AnswerSeveral t={t} a={a} f={f}/>));
 const help=t.unread&&rows.length?'Review the latest email for new questions. Open Email conversation to mark it reviewed.':offer&&!t.mine?'Select Start working above to capture or answer questions.':t.initialClassification?'Review the first topic for ticket classification. Check every suggested question before saving.'
  :rows.length?'Keep related topics together. Use a linked ticket for a different order or independent service request.':'No individual questions recorded. Add only the questions the customer actually asked.';
 return <Card title={t.questionSummary||'Questions'} actions={ask&&<><Btn label={t.initialClassification?'Review email questions':rows.length?'+ Add another question':'+ Add questions'} action="questions-open" arg={t.id} cls="small primary" onClick={add}/>
   {waiting.length>1&&<Btn label="Answer several" action="questions-answer" arg={t.id} cls="small" onClick={several}/>}{!t.initialClassification&&<Btn label="New linked ticket" action="questions-link" arg={t.id} cls="small quiet" onClick={()=>navigate(`/new?customer=${t.customerId}&linked=${t.id}`)}/>}</>}>
  {rows.map((q,i)=><div key={q.id} className="question-line"><strong>Q{i+1}</strong><div><strong>{q.category}</strong>{q.text&&<p>{q.text}</p>}<span className="sub">{q.productNames.join(' · ')}{q.sourceCallId&&' · Call '+q.sourceCallId}</span>
    {q.history.length>0&&<details className="q-history"><summary>Question history</summary>{q.history.map((h,n)=><p key={n}>{h.action} · {h.by} · {fmt(h.at)}<br/>{h.reason}</p>)}</details>}</div>
   <div><span className={'badge '+(q.done?'green':'amber')}>{q.immediate?'Answered immediately':q.done?'Answered':'Follow-up'}</span><span className="sub">{q.by} · {fmt(q.at)}</span>{q.missed&&<span className="sub danger">Overdue · owner alerted</span>}{!q.done&&q.recoveryDueAt&&<span className="sub">Recovery · {fmt(q.recoveryDueAt)}</span>}</div>
   <div className="actions">{q.waiting&&t.mine&&offer&&<Btn label="Record answer" action="task-complete" arg={q.taskId} cls="small" onClick={()=>follow.complete(q.taskId)}/>}{q.taskId&&<Btn label={q.taskId} action="task-open" arg={q.taskId} cls="small link" onClick={()=>follow.open(q.taskId)}/>}</div></div>)}
  <div className="field-hint">{help}</div>{t.related.length>0&&<div className="actions">Linked tickets {t.related.map(x=><Btn key={x} label={x} action="ticket" arg={x} cls="small link" onClick={()=>navigate('/tickets/'+x)}/>)}</div>}</Card>;
}

function AnswerSeveral({t,a,f}){
 const [proof,setProof]=useState(blankProof),items=t.questions.map((q,i)=>({q,i})).filter(({q})=>f.waiting.includes(q.id));
 return <EditForm save="Record selected answers" submit={(v,{form,key})=>a.send('/answers',{version:f.version,questionIds:new FormData(form).getAll('question'),answer:v.answer,confirmed:!!v.confirmed,proof:f.manualAnswer?proofForServer(proof):null},r=>r.summary,key)}>
  <div className="wide">Select only questions already answered in the same reply or call. Each selected follow-up will be completed.</div>
  {items.map(({q,i})=><label key={q.id} className="wide check"><input type="checkbox" name="question" value={q.id}/>Q{i+1} · {q.category} {q.text}</label>)}
  {f.manualAnswer&&<ProofPanel proof={proof} onChange={setProof} choices={f.choices} created={f.created} note="selected"/>}
  <Area label="Answer or evidence shared with the customer" name="answer" required maxLength={4000}/><label className="wide check"><input name="confirmed" required type="checkbox"/>I confirmed these answers with the customer</label></EditForm>;
}

const REPLY='Customer reply received',SENT='Customer update sent',REMEDY='Remedy outcome confirmed';
function Update({t,a,takeover}){
 const me=useMe(),live=useLive(),{draft,unread,edit,clear,again,ready}=useDraft('/drafts/ticket/'+t.id,me.id);
 const [kind,setKind]=useState('Internal note'),[at,setAt]=useState(null),[from,setFrom]=useState(''),[earlier,setEarlier]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false),[round,setRound]=useState(0);
 const [seen,setSeen]=useState({version:t.version,others:t.othersChanges}),time=useRef();
 // The version this update was written against. Someone else's change must be read before it is saved.
 const moved=!!draft?.text&&t.othersChanges>seen.others,read=()=>setSeen({version:t.version,others:t.othersChanges});
 if(t.version!==seen.version&&!moved)read();
 const value=at??t.now,floor=local(t.created),early=!!value&&value<floor;
 const when=v=>{setAt(v);if(v&&v<floor)setFrom(v);else setEarlier(false);};
 const label=kind===REPLY?'Record incoming reply':t.mine?'Record update':t.worker?'Request takeover':'Start work and save';
 const done=more=>{if(!more)setKind('Internal note');setAt(null);setFrom('');setEarlier(false);setRound(n=>n+1);};
 // The answer to an earlier press was lost, but that entry was saved. Nothing is dropped without saying so.
 const already=(saved,text)=>{
  const same=saved.kind===kind&&(at===null||saved.at===value),was=saved.kind+' · '+fmt(saved.at);
  if(!same&&saved.text.trim()===text.trim()){again();return setError(`These words were already saved as ${was}. Save again only if you need a second entry.`);}
  const more=clear(saved.text);
  if(!more){done(more);return a.toast('This update was already saved. Nothing was recorded twice.');}
  setError(more===text?`An earlier version of this entry was already saved as ${was}. Check the activity, and save again only if you need a second entry.`:'The first part of this entry was already saved. Check the activity before saving the remaining words.');
 };
 const submit=async e=>{
  e.preventDefault();
  if(busy||!draft)return;
  const v=Object.fromEntries(new FormData(e.currentTarget)),text=draft.text;
  setError('');
  if(kind!==REPLY&&t.worker&&!t.mine)return takeover();
  setBusy(true);
  try{
   await ready();
   await a.send('/activity',{version:seen.version,kind,text,at:value,taskId:v.taskId||'',requestId:v.requestId||'',refundTreatment:v.refundTreatment||'',confirmed:!!v.sent,earlier:early&&earlier,historicalReason:v.historicalReason||'',historicalReference:v.historicalReference||'',correctedFrom:from},
    kind===REPLY?'Reply recorded. Confirm the outcome before committing or closing.':'Update recorded. No message was sent by this portal.',draft.key);
   done(clear(text));
  }catch(problem){
   if(!live.current)return a.missed(problem);
   if(problem.code==='idempotency_mismatch'&&problem.details?.entry)already(problem.details.entry,text);
   else{setError(problem.message);if(problem.code==='takeover')takeover();}
   if(problem.status===409)await a.refresh(); // stays busy, so the next press carries what is on the page
  }
  finally{setBusy(false);}
 };
 const copy=()=>{
  const words=`Update on ${t.id}: ${t.nextAction}. Our next check is due ${fmt(t.due)}.`,by=()=>a.modal('Copy this status update',<Area label="Status update" name="copy-text" value={words}/>);
  navigator.clipboard?navigator.clipboard.writeText(words).then(()=>a.toast('Status update copied. It has not been marked as sent.')).catch(by):by();
 };
 const flag=()=>a.modal('Flag a safety concern',<EditForm save="Send for review" submit={(v,{key})=>a.send('/safety',{report:v.report},'Safety review requested.',key)}><Area label="What did the customer report?" name="report" required maxLength={2000}/><Note>A manager must assess this report. The portal will not contact the customer.</Note></EditForm>);
 return <form id="note-form" onSubmit={submit}>{t.active&&t.may.work&&<div className="actions"><Btn label="Flag safety concern" action="flag-safety" arg={t.id} cls="small" onClick={flag}/></div>}
  <label htmlFor="note-kind">Update type</label><select id="note-kind" value={kind} onChange={e=>setKind(e.target.value)}>{['Internal note',REPLY,SENT,REMEDY].map(k=><option key={k}>{k}</option>)}</select>
  <label className="spaced" htmlFor="note-text">Update</label><textarea id="note-text" required maxLength={10000} disabled={!draft} placeholder="Add the useful detail. Your name and recorded time are automatic." value={draft?.text||''} onChange={e=>edit(e.target.value)}/>{unread&&<DraftUnread/>}
  <div className="spaced"><div><label htmlFor="note-time">Occurred at (IST)</label><input id="note-time" type="datetime-local" required ref={time} value={value} onChange={e=>when(e.target.value)}/></div></div>
  <div className="callout warn spaced" id="earlier-warning" role="status" hidden={!early}>{early&&<><strong>This time is before the ticket was created.</strong><p>Check the date or record a genuine earlier contact. The case deadline stays unchanged.</p>
   <div className="actions"><button type="button" id="fix-activity-time" onClick={()=>{setAt(null);setEarlier(false);time.current.focus();}}>Correct date</button><button type="button" id="keep-activity-time" onClick={()=>setEarlier(true)}>Record earlier contact</button></div>
   {earlier&&<div id="history-fields"><label htmlFor="earlier-reason">Reason for earlier activity</label><select id="earlier-reason" name="historicalReason" autoFocus><option value="">Select reason</option>{t.historyReasons.map(r=><option key={r}>{r}</option>)}</select>
    <label htmlFor="earlier-reference">Message, call or evidence reference</label><input id="earlier-reference" name="historicalReference" maxLength={250}/></div>}</>}</div>
  <div id="note-conditional" className="spaced" key={kind+round}>
   {kind===SENT&&<><label htmlFor="linked-task">Complete a related customer follow-up (optional)</label><select id="linked-task" name="taskId"><option value="">No task — record communication only</option>{t.noticeTasks.map(x=><option key={x.id} value={x.id}>{x.label}</option>)}</select>
    <label className="check spaced"><input id="sent-confirm" name="sent" type="checkbox"/>I confirm this update was sent to the customer outside the portal</label></>}
   {kind===REMEDY&&<><label htmlFor="remedy-request">Approved service request</label><select id="remedy-request" name="requestId" required><option value="">Select the exact request and revision</option>{t.remedies.map(r=><option key={r.id} value={r.id}>{r.label}</option>)}</select>
    <label className="spaced" htmlFor="remedy-refund">Refund treatment (required for a return)</label><select id="remedy-refund" name="refundTreatment"><option value="">Select after checking the agreed remedy</option><option>No refund due</option><option>Refund required</option></select>
    <label className="check spaced"><input id="sent-confirm" name="sent" type="checkbox"/>I verified the actual remedy for this approved scope</label></>}</div>
  {moved&&<div className="callout warn" role="status" id="note-moved">{t.lastEditor} changed this ticket while you were writing. Review the latest activity before saving. <Btn label="I reviewed it" action="note-reviewed" cls="small" onClick={()=>{read();setError('');}}/></div>}
  <div id="note-error" className="form-error" role="alert">{error}</div>
  <div className="actions"><Btn label="Copy status update" action="copy-update" arg={t.id} onClick={copy}/><button className="primary" type="submit" aria-disabled={busy}>{busy?'Saving…':label}</button></div>
  <p className="field-hint">Your update is recorded here. Copying a message does not mark it sent.</p></form>;
}

function Details({t,a}){
 const {customer:c,may}=t,me=useMe(),navigate=useNavigate();
 const copy=value=>{const by=()=>a.modal('Copy this value',<Field label="Value" name="copy-value" value={value}/>);navigator.clipboard?navigator.clipboard.writeText(value).then(()=>a.toast('Copied.')).catch(by):by();};
 const Copy=value=>value&&<Btn label="Copy" action="copy-value" arg={value} cls="small quiet" aria-label={'Copy '+value} onClick={()=>copy(value)}/>;
 const status=()=>a.modal('Change ticket status',<EditForm save="Save status" submit={(v,{key})=>a.send('/state',{status:v.status,note:v.note,confirmed:!!v.confirmed,takeClosure:!!v.takeClosure},'Ticket status updated; activity history retained.',key)}>
  {t.prior&&<Note>Prior resolution: {t.prior}<label className="check spaced"><input type="checkbox" name="takeClosure"/>I reviewed the resolution and claim closure as {me.name}</label></Note>}
  <Select label="New status" name="status" options={t.statuses} value={t.statuses.includes(t.status)?t.status:t.statuses[0]}/><Area label="Reason / resolution note" name="note" required maxLength={4000}/>
  <div className="wide"><label className="check"><input type="checkbox" name="confirmed"/>Customer confirmation or reviewed closure is recorded</label></div></EditForm>);
 const classify=()=>a.form('classification',f=>a.modal('Edit classification · '+t.id,<Classification a={a} f={f}/>));
 const order=()=>a.form('order',f=>a.modal('Request an order-link correction',<EditForm save="Submit correction" submit={async(v,{key,at})=>{
   if(v.changeLine&&v.order.trim()!==f.order)throw Error('Choose either a new number or another item on this order.');
   await post('/corrections',{field:v.changeLine?'orderItem':'order',customerId:f.customerId,ticketId:t.id,after:v.changeLine||v.order,source:'Customer confirmation',reason:v.reason,baseVersion:f.version},key);
   const here=at.here();at.close();const still=a.start();await a.refresh();if(here&&still.here())navigate('/requests/corrections');a.toast('Correction requested. Current values stay in effect.');}}>
  <Field label="Proposed order number" name="order" value={f.order} required maxLength={120}/>{f.lines.length>0&&<Select label="Or change the item on this order" name="changeLine" id="change-line" options={[['','Order number only'],...f.lines.map(x=>[x.id,x.title+' · '+x.id])]}/>}
  <Area label="Reason and customer confirmation" name="reason" required maxLength={2000}/><Note>Independent approval is required. Verify the corrected order again before using it.</Note></EditForm>));
 const rows=[['Customer',c.name],['Email ID',<>{c.email||'Not recorded'} {Copy(c.email)}</>],['Mobile number',<>{c.phone||'Not recorded'} {Copy(c.phone)}</>],['Order number',<>{t.orderName||'No order linked'} {Copy(t.order)}</>],['Category',t.category],['Product / SKU',(t.product||'Not recorded')+' · '+(t.sku||'—')],['Next action',t.nextAction],
  ['Task owner / due',<>{t.taskOwner}<br/>{fmt(t.due)}</>],['Received · entry lag',t.lag===null?'Time unverified':fmt(t.received)+' · '+t.lag+' min'],['Resolution target',<>{fmt(t.resolutionDue)}<span className="sub">{t.slaBasis||'Existing target retained'}</span></>],['Evidence',t.evidence.join(', ')||'None recorded']];
 return <Card title="Ticket details"><Badge>{t.status}</Badge>{t.decisions.map((d,i)=><span key={i} className="decision-line"><Badge>{d.kind+': '+d.status}</Badge>{d.reason&&<span className="sub">{d.reason}</span>}</span>)}
  <dl className="fact-list spaced">{rows.map(([k,v])=><Fragment key={k}><dt>{k}</dt><dd>{v}</dd></Fragment>)}</dl>
  <div className="actions spaced">{may.record&&<Btn label="Change status" action="status" arg={t.id} onClick={status}/>}<Btn label="Linked service requests" action="requests-ticket" arg={t.id} onClick={()=>navigate('/requests/services?ticket='+t.id)}/>{may.record&&<Btn label="Correct order link" action="ticket-correction" arg={t.id} onClick={order}/>}{may.classify&&<Btn label="Edit classification" action="classify-ticket" arg={t.id} onClick={classify}/>}</div></Card>;
}

function Classification({a,f}){
 const [v,setV]=useState(f.current),roots=f.categories.filter(n=>!n.parentId&&n.queryTypeId===v.queryTypeId),root=roots.find(n=>n.id===v.mainCategoryId),children=root?f.categories.filter(n=>n.parentId===root.id):[];
 const has=(rows,id)=>rows.some(x=>x.id===id)?id:'',set=x=>setV({...v,...x});
 const pick=(label,name,id,rows,empty,change,rest)=><div><label htmlFor={id}>{label}</label><select id={id} name={name} value={has(rows,v[name])} onChange={e=>change(e.target.value)} {...rest}><option value="">{empty}</option>{rows.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></div>;
 return <EditForm save="Save classification" submit={(x,{key})=>a.send('/classification',{version:f.version,queryTypeId:x.queryTypeId,mainCategoryId:x.mainCategoryId,childCategoryId:x.childCategoryId||'',productId:x.productId,reason:x.reason},'Classification saved with history. The issue stays available for follow-up.',key)}>
  <Note>Select approved values. Previous values, your name and the reason remain in the activity history. Brand and customer identity stay linked to this ticket.</Note>
  {pick('Query type','queryTypeId','class-query',f.queryTypes,'Select query type...',queryTypeId=>set({queryTypeId,mainCategoryId:'',childCategoryId:''}),{required:true})}{pick('Main category','mainCategoryId','class-main',roots,'Select main category...',mainCategoryId=>set({mainCategoryId,childCategoryId:''}),{required:true})}
  {pick('Child category','childCategoryId','class-child',children,children.length?'Select child category...':root?'No child category needed':'Choose a main category first',childCategoryId=>set({childCategoryId}),children.length?{required:true}:{disabled:true})}{pick('Product / SKU','productId','class-product',f.products,'Not known / not applicable',productId=>set({productId}))}
  <Area label="Reason for classification change" name="reason" required maxLength={2000}/></EditForm>;
}
