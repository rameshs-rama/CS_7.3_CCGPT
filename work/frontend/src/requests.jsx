// Service requests and return waivers: asking, deciding in three steps, answering, and the return they concern.
import {useEffect,useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {useQueryClient} from '@tanstack/react-query';
import {ApiError,get,idIn,newKey,post,reload} from './lib/api.js';
import {fmt} from './lib/format.js';
import {Area,Badge,Btn,EditForm,Field,Note,Select,Table,people,useDialogs,useLive} from './ui.jsx';

const NO_RETURN='Replace without a return',ADVANCE='Replace now, return later',OTHER_UNIT='Different purchased unit';
// The form opened with a deadline a day ahead of the desk's own clock, so "now" was a day earlier.
const inFuture=(due,offered)=>Date.parse(due+'+05:30')>Date.parse(offered+'+05:30')-864e5;
const PAST='Choose a future deadline in IST.';
export const quantities=lines=>lines.map(i=>`${i.expected} × ${i.name} (${i.sku})`).join(' + ');
const Lines=({title,rows})=><><h3 className="spaced">{title}</h3><Table headers={['Product','SKU','Quantity']}>{rows.map(i=><tr key={i.lineId}><td>{i.name}</td><td>{i.sku||'Unmapped legacy item'}</td><td>{i.expected}</td></tr>)}</Table></>;
const Balance=({rows})=><Table headers={['Product / SKU','Expected','Received','Waived now','Still due back']}>{rows.map(i=><tr key={i.lineId}><td>{i.name}<span className="sub">{i.sku}</span></td><td>{i.expected}</td><td>{i.received}</td><td>{i.waived}</td><td><strong>{i.remaining}</strong></td></tr>)}</Table>;

function Replacement({r,openTicket}){
 const h=r.history;
 return <div className="callout spaced"><strong>Requested by {h.requestedBy}</strong>
  {h.allocation.map(x=><div key={x.productId}>{x.productId} · unit {x.units.join(', ')}{x.purchased&&' of '+x.purchased}</div>)}
  {h.others.length>0&&<div>Other work on this order{h.others.map(q=><div key={q.id}>{q.id} · {q.status} · {q.reference}</div>)}</div>}
  {h.repeat&&<div><strong>{h.repeat.reason}</strong> · {h.repeat.priorShipment||'Separate unit'}<br/>{h.repeat.proof}</div>}
  {h.linked.length>0&&<div>Linked contacts · {h.linked.map(id=><Btn key={id} label={id} action="ticket" arg={id} cls="link" onClick={()=>openTicket(id)}/>)}</div>}
  {h.escalated&&<div>Escalated · independent manager required. Original deadline kept.</div>}
  {h.trail.length>0&&<details><summary>Review and dispatch history</summary>{h.trail.map((x,i)=><div key={i}>{x.action} · {x.actor} · {fmt(x.at)} · {x.detail}</div>)}</details>}</div>;
}
const Scope=({r,openTicket})=><>
 {r.noReturn?<div className={'callout spaced '+(r.exempted?'good':'warn')}><strong>{r.exempted?'No-return exception approved':'No-return exception requested'}</strong><br/>No items expected back for this request. Other return obligations stay open.<br/>Reason: {r.exceptionReason}
   {r.exempted&&<><br/>Approved by {r.exempted.by} · {fmt(r.exempted.at)} · {r.id} revision {r.revision}</>}</div>:<Lines title={r.kind==='Cancellation'?'Items to cancel':'Items expected back'} rows={r.itemLines}/>}
 {r.kind==='Replacement'&&<><Lines title="Replacement items to send" rows={r.replacementLines}/><Replacement r={r} openTicket={openTicket}/></>}</>;
const Summary=({r,openTicket})=><><dl className="fact-list"><dt>Approval request / ticket</dt><dd>{r.id} · Revision {r.revision} · {r.ticketId} · {r.order}</dd><dt>Requested action</dt><dd>{r.kind} · {r.path}</dd><dt>Reason</dt><dd>{r.reason}</dd><dt>Next owner / deadline</dt><dd>{r.owner} · {fmt(r.due)}</dd></dl><Scope r={r} openTicket={openTicket}/></>;
const Steps=({at})=><div className="stepper">{['Review','Decision','Confirm'].map((x,i)=><div key={x} className={'step '+(at===i+1?'active':'')}><b>{i+1}</b>{x}</div>)}</div>;

function DecisionForm({r,f,draft,back,next}){
 const [result,setResult]=useState(draft.result),[error,setError]=useState(''),[changed,setChanged]=useState(false),approve=result==='Approve';
 const kept=result===draft.result,owner=kept&&draft.ownerId!==undefined?draft.ownerId:approve?f.logisticsOwner:f.workOwner;
 const submit=e=>{e.preventDefault();const v=Object.fromEntries(new FormData(e.currentTarget));
  if(!v.reason.trim())return setError('Record the decision note.');
  if(!inFuture(v.due,f.due))return setError(PAST);
  next({...v,waiverConfirmed:!!v.waiverConfirmed,repeatConfirmed:!!v.repeatConfirmed});};
 return <form id="decision-form" onSubmit={submit}><div className="form-grid">
  <div><label htmlFor="result">Decision</label><select id="result" name="result" value={result} onChange={e=>{setChanged(true);setResult(e.target.value);}}>{['Approve','Need information','Reject'].map(x=><option key={x}>{x}</option>)}</select></div>
  <Select key={result} label="Next task owner" name="ownerId" id="decision-owner" options={people(approve?f.logistics:f.work)} value={owner}/>
  <Field label="Next task due (IST)" name="due" type="datetime-local" value={draft.due||f.due} required/><Area label="Decision note or question" name="reason" value={draft.reason} required maxLength={4000}/>
  {r.history?.repeat&&approve&&<label id="repeat-confirmation" className="wide check"><input id="repeatConfirmed" name="repeatConfirmed" type="checkbox" required defaultChecked={!changed&&draft.repeatConfirmed}/>I verified {r.history.repeat.priorShipment||'the previous replacement'}, the requested units and the new evidence. I approve this additional replacement.</label>}
  {r.noReturn&&approve&&<label id="waiver-confirmation" className="wide check"><input id="waiverConfirmed" name="waiverConfirmed" type="checkbox" required defaultChecked={!changed&&draft.waiverConfirmed}/>I approve replacement without a return for {r.id}, revision {r.revision}. No items will be collected for this request.</label>}</div>
  <div className="form-footer"><Btn label="Back" action="approval" arg={r.id} onClick={back}/><button type="submit" className="primary">Review decision</button></div><div id="decision-error" className="form-error" role="alert">{error}</div></form>;
}
// A final confirmation without a form. A refusal stays in the dialog and a retry can never save twice. The button waits
// half a second, because it may appear under the second click of a double click.
function Confirm({children,back,label,action,arg,id,save}){
 const {missed}=useDialogs(),live=useLive(),[error,setError]=useState(''),[busy,setBusy]=useState(false),[ready,setReady]=useState(false),[key]=useState(newKey);
 useEffect(()=>{const t=setTimeout(()=>setReady(true),500);return()=>clearTimeout(t);},[]);
 const run=async()=>{if(busy||!ready)return;setBusy(true);setError('');try{await save(key);}catch(e){if(live.current)setError(e.message);else missed(e);}finally{setBusy(false);}};
 return <>{children}<div className="form-error" role="alert">{error}</div><div className="form-footer"><Btn label="Back" action={back.action} arg={arg} aria-disabled={busy} onClick={()=>busy||back.go()}/><button type="button" id={id} className="primary" data-act={action} data-arg={arg} aria-disabled={busy||!ready} onClick={run}>{busy?'Saving…':label}</button></div></>;
}

let lines=0;
const line=(productId='',expected=1,lineId='')=>({key:++lines,lineId,productId,expected});
function LineGroup({name,title,rows,products,change}){
 const [q,setQ]=useState(''),words=q.toLowerCase(),set=(i,x)=>change(rows.map((r,n)=>n===i?{...r,...x}:r));
 return <div className="service-group"><h3>{title}</h3><label className="spaced" htmlFor={'search-'+name}>Search approved product / SKU</label><input id={'search-'+name} placeholder="Type to narrow the dropdown choices" value={q} onChange={e=>setQ(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')e.preventDefault();}}/>
  <div id={'rows-'+name}>{rows.map((r,i)=><div key={r.key} className="service-line">
   <div><label htmlFor={`${name}-product-${i}`}>Product / SKU · line {i+1}</label><select id={`${name}-product-${i}`} data-line-product={`${name}:${i}`} required value={r.productId} onChange={e=>set(i,{productId:e.target.value,lineId:e.target.value===r.productId?r.lineId:''})}><option value="">Select product...</option>{products.filter(p=>p.id===r.productId||p.label.toLowerCase().includes(words)).map(p=><option key={p.id} value={p.id}>{p.label}</option>)}</select></div>
   <div><label htmlFor={`${name}-qty-${i}`}>Quantity</label><input id={`${name}-qty-${i}`} data-line-qty={`${name}:${i}`} type="number" min="1" max="999" step="1" required value={r.expected} onChange={e=>set(i,{expected:e.target.value})}/></div>
   <button type="button" data-remove-line={`${name}:${i}`} aria-label={`Remove ${name} line ${i+1}`} onClick={e=>{e.currentTarget.closest('.service-group').querySelector('[data-add-line]').focus();change(rows.filter((_,n)=>n!==i));}}>Remove</button></div>)}</div>
  <button className="spaced" type="button" data-add-line={name} onClick={()=>change([...rows,line()])}>+ Add product</button></div>;
}

function RequestForm({id,f,submit,join}){
 const old=f.previous,start=key=>old?.[key].length?old[key].map(i=>line(i.productId,i.expected,i.lineId)):[line(f.productId)];
 const [kind,setKind]=useState(old?.kind||'Return'),[condition,setCondition]=useState(old?.condition||''),[items,setItems]=useState(()=>start('itemLines')),[out,setOut]=useState(()=>start('replacementLines'));
 const [owner,setOwner]=useState(old?.approverId||''),[repeat,setRepeat]=useState(f.repeatReasons.includes(old?.repeat?.reason)?old.repeat.reason:'');
 const [exception,setException]=useState(old?.exceptionReason||''),[proof,setProof]=useState(old?.repeat?.proof||''),[earlier,setEarlier]=useState(old?.repeat?.priorRequestId||''),[linking,setLinking]=useState(''),[problem,setProblem]=useState(''),{missed}=useDialogs(),live=useLive();
 const link=async to=>{if(linking)return;setLinking(to);setProblem('');try{await join(to);}catch(e){if(live.current)setProblem(e.message);else missed(e);}finally{setLinking('');}};
 const choices=f.conditions[kind],chosen=choices.includes(condition)?condition:choices[0],replace=kind==='Replacement',exempt=replace&&chosen===NO_RETURN;
 const pool=exempt?f.independent:f.managers,manager=pool.some(u=>u.id===owner)?owner:exempt?f.independentId:f.managerId,shipped=f.prior.filter(q=>q.reference),before=shipped.some(q=>q.id===earlier)?earlier:shipped[0]?.id||'';
 const help=!replace?'One eligible manager decides before fulfilment.':exempt?pool.length?'No RMA will be created. A different eligible manager must approve this exception. Other returns remain due.':'No independent manager is available. Submit to escalate and retain the deadline. Dispatch stays blocked.'
  :chosen===ADVANCE?'Dispatch after approval and RMA registration. The listed items must still be returned; delivery alone cannot close this ticket.':'Dispatch only after approval, complete warehouse receipt and an acceptable inspection.';
 const plain=rows=>rows.map(r=>({lineId:r.lineId,productId:r.productId,expected:Number(r.expected)}));
 return <EditForm save={old?'Submit new revision':'Submit for decision'} submit={(v,on)=>submit({version:f.version,kind,condition:chosen,ownerId:manager,due:v.due,reason:v.reason,exceptionReason:exempt?exception:'',orderVerified:!!v.orderVerified,items:exempt?[]:plain(items),out:replace?plain(out):[],
   repeatReason:replace?repeat:'',repeatEvidence:replace&&repeat?proof:'',priorRequestId:replace&&repeat&&repeat!==OTHER_UNIT?before:'',previousId:old?.id||''},on)}>
  <Note>{id} · {f.customer} · Order {f.order}<br/>Select approved products from the list. Names and SKUs are filled automatically.
   {f.existing.length>0&&<><br/><strong>Existing requests</strong>{f.existing.map(r=><div key={r.id}>{r.id} · {r.kind} · {r.status} · revision {r.revision}</div>)}</>}{f.message&&<details><summary>Latest customer message</summary>{f.message}</details>}</Note>
  <div><label htmlFor="kind">Action</label><select id="kind" name="kind" value={kind} onChange={e=>setKind(e.target.value)}>{(old?[old.kind]:['Return','Replacement','Cancellation']).map(x=><option key={x}>{x}</option>)}</select></div>
  <div><label htmlFor="owner">Decision owner</label><select id="owner" name="owner" value={manager} onChange={e=>setOwner(e.target.value)}>{pool.length?pool.map(u=><option key={u.id} value={u.id}>{u.label}</option>):<option value="">Escalate to independent manager queue</option>}</select></div>
  <div><label htmlFor="condition">Replacement arrangement / release condition</label><select id="condition" name="condition" value={chosen} onChange={e=>setCondition(e.target.value)}>{choices.map(x=><option key={x}>{x}</option>)}</select></div>
  <Note id="path-help" role="status">{help}</Note>
  {exempt&&<div className="wide" id="waiver-reason-box"><label htmlFor="exceptionReason">Why is no return required?</label><textarea id="exceptionReason" name="exceptionReason" required maxLength={4000} value={exception} onChange={e=>setException(e.target.value)}/></div>}
  {replace&&f.prior.length>0&&<Note warn id="prior-replacements"><strong>Existing replacements on this order</strong>{f.prior.map(q=><p key={q.id}>{q.ticketId} · {q.id} · {q.status} · {q.items}<br/>{q.reference||'Not dispatched'} <Btn label={linking===q.id?'Saving…':'Link duplicate contact'} action="duplicate-replacement" arg={q.id} cls="small" aria-disabled={!!linking} onClick={()=>link(q.id)}/></p>)}<div className="form-error" role="alert"><span>{problem}</span></div>
   <label htmlFor="repeatReason">Additional replacement on the same line?</label><select id="repeatReason" name="repeatReason" value={repeat} onChange={e=>setRepeat(e.target.value)}><option value="">Different line or first request</option>{f.repeatReasons.map(x=><option key={x}>{x}</option>)}</select>
   {repeat&&<div id="repeat-details">{repeat!==OTHER_UNIT&&shipped.length>0&&<div id="earlier-shipment"><label htmlFor="priorRequestId">Earlier shipment</label><select id="priorRequestId" name="priorRequestId" value={before} onChange={e=>setEarlier(e.target.value)}>{shipped.map(x=><option key={x.id} value={x.id}>{x.reference+' · '+x.id}</option>)}</select></div>}<label htmlFor="repeatEvidence">Evidence reference or unit identifier</label><input id="repeatEvidence" name="repeatEvidence" value={proof} onChange={e=>setProof(e.target.value)} required maxLength={1000}/></div>}</Note>}
  <div className="wide" id="service-line-editor">{exempt?<div className="callout"><strong>No items expected back</strong><br/>Affected ticket product: {f.product} · {f.sku}. Ticket history is retained.</div>:<LineGroup name="items" title={kind==='Cancellation'?'Items to cancel':'Items expected back'} rows={items} products={f.products} change={setItems}/>}
   {replace&&<LineGroup name="out" title="Replacement items to send" rows={out} products={f.products} change={setOut}/>}</div>
  <Field label="Decision due (IST)" name="due" type="datetime-local" value={f.due} required/><Area label="Reason for this request" name="reason" value={old?.reason} required maxLength={20000}/>
  <label className="wide check"><input type="checkbox" name="orderVerified" required/>I checked the latest instructions, existing requests and order quantities</label>
  <Note warn>Verified demo Shopify context is shown where available. Confirm the items and quantities; no live order data is accessed. One eligible Country Manager, Head of CS or Super Admin decides.</Note></EditForm>;
}

function WaiverSummary({w}){
 const last=w.history.at(-1);
 return <><Badge>{w.status}</Badge>{last?.note&&<div className={'callout spaced'+(w.status==='Need information'?' warn':'')}><strong>{last.action}</strong><br/>{last.note}</div>}
  <dl className="fact-list spaced"><dt>RMA / ticket</dt><dd>{w.rma} · {w.ticketId}</dd><dt>Approved service scope</dt><dd>{w.requestId} · Revision {w.revision}</dd><dt>Requested by</dt><dd>{w.requestedBy} · {fmt(w.requestedAt)}</dd><dt>Reason</dt><dd>{w.reason}</dd><dt>Evidence</dt><dd>{w.evidence}</dd></dl>
  <h3 className="spaced">Requested waiver · original snapshot</h3><Table headers={['Item','Expected','Received then','Requested waiver']}>{w.lines.map(i=><tr key={i.lineId}><td>{i.name} · {i.sku}</td><td>{i.expected}</td><td>{i.received}</td><td>{i.quantity}</td></tr>)}</Table>
  <h3 className="spaced">Current return balance</h3><Balance rows={w.balance}/><div className="callout spaced">Only collection is waived. Physical receipts, inspection, shipment, refunds and customer confirmation remain separate.</div></>;
}
const WaiverHistory=({w})=><details className="spaced"><summary>Waiver audit trail · {w.history.length} events</summary><div className="timeline spaced">{[...w.history].reverse().map((h,i)=><div key={i} className="event"><strong>{h.action}</strong><p>{h.text}</p><span className="meta">{h.actor} · {fmt(h.at)}</span></div>)}</div></details>;
function WaiverForm({w,draft,next,withdraw}){
 const [result,setResult]=useState(draft.result||'Approve'),[changed,setChanged]=useState(false),info=result==='Need information',f=w.form;
 return <EditForm save="Review waiver decision" submit={async v=>{if(!inFuture(v.due,f.due))throw new Error(PAST);next({...v,confirmed:!!v.confirmed});}}>
  <div className="wide"><WaiverSummary w={w}/><WaiverHistory w={w}/><div className="actions spaced"><Btn label="Withdraw undecided waiver" action="waiver-withdraw" arg={w.id} onClick={withdraw}/></div></div>
  <div><label htmlFor="result">Decision</label><select id="result" name="result" value={result} onChange={e=>{setChanged(true);setResult(e.target.value);}}>{['Approve','Need information','Reject'].map(x=><option key={x}>{x}</option>)}</select></div>
  <Area label="Decision note or question" name="note" value={draft.note} required maxLength={4000}/><Select key={result} label="Next task owner" name="ownerId" id="waiver-next-owner" options={people(info?f.any:f.work)} value={result===draft.result?draft.ownerId:info?f.anyOwner:f.workOwner}/>
  <Field label="Next task due (IST)" name="due" type="datetime-local" value={draft.due||f.due} required/>
  {result==='Approve'&&<label id="collection-assent" className="wide check"><input id="collection-confirmed" name="confirmed" type="checkbox" required defaultChecked={!changed&&draft.confirmed}/>I approve waiving collection of the quantities shown for this RMA.</label>}</EditForm>;
}

export function useService(){
 const {modal,close,toast,start,opening}=useDialogs(),client=useQueryClient(),navigate=useNavigate();
 const load=async(path,show)=>{try{await opening(()=>get(path),show);}catch(e){toast(e.message);if(e instanceof ApiError&&[409,422].includes(e.status))reload(client);}};
 const save=async(path,body,key)=>{try{return await post(path,body,key);}catch(e){if(e.status===409)reload(client);throw e;}};
 const ticket=(id,open)=>{close();navigate('/tickets/'+id,open?{state:{open}}:{});};
 const toTicket=id=><Btn label="Open ticket" action="ticket" arg={id} onClick={()=>ticket(id)}/>;

 const ask=(id,previous)=>load(`/tickets/${idIn(id)}/service-form${previous?'?previous='+encodeURIComponent(previous):''}`,f=>{
  if(!f.mine)return ticket(id,'takeover');
  const submit=async(body,{key,at})=>{
   const done=await save(`/tickets/${id}/requests`,body,key),here=at.here();at.close();const still=start();await reload(client);
   if(here&&still.here())navigate('/requests/services?ticket='+id);
   toast(done.escalated?'Pending and escalated. No independent manager is currently available.':'Request submitted with selected SKUs. No external action performed.');
  };
  const join=async requestId=>{const at=start();await save(`/tickets/${id}/linked-requests`,{version:f.version,requestId});await reload(client);if(at.here())await open(requestId);toast('Linked to the existing replacement. No extra shipment requested.');};
  modal(f.previous?`Revise ${f.previous.kind.toLowerCase()} approval · Revision ${f.previous.revision}`:'Request cancellation, return or replacement',<RequestForm id={id} f={f} submit={submit} join={join}/>);
 });

 const open=(id,earlier)=>load('/requests/'+idIn(id),r=>{
  const summary=<Summary r={r} openTicket={ticket}/>,to=(label,next)=><Btn label={label} action="approval" arg={next} onClick={()=>open(next)}/>;
  if(r.state==='restored')return modal('Amendment rejected',<>{summary}<div className="callout spaced">The previous approved request remains in effect. {r.decision?.reason}</div></>,to('Open effective request',r.restoredRequestId));
  if(r.state==='superseded')return modal('Previous approval revision',<>{summary}<div className="callout warn spaced">Replaced by {r.supersededBy}. This scope cannot be executed.</div></>,to('Open current revision',r.supersededBy));
  if(r.state==='changed')return modal('Review changed order',<>{summary}<div className="callout warn spaced">{r.issue}<br/>Current order: {r.currentOrder}</div></>,r.may.work?<Btn label="Verify and revise" action="revise" arg={id} cls="primary" onClick={()=>ask(r.ticketId,id)}/>:toTicket(r.ticketId));
  if(r.state==='final')return modal(r.kind+' approval · Revision '+r.revision,<><Badge>{r.status}</Badge>{summary}<div className="callout spaced">Decision by {r.decision.by} · {r.decision.role}<br/>{r.decision.reason}<br/>Approval and actual fulfilment are recorded separately.</div></>,
   <>{r.may.work&&(r.fixed?<Btn label="Request additional items" action="service" arg={r.ticketId} onClick={()=>ask(r.ticketId)}/>:<Btn label="Revise scope" action="revise" arg={id} onClick={()=>ask(r.ticketId,id)}/>)}{r.returnId&&<Btn label="Open return" action="return" arg={r.returnId} onClick={()=>openReturn(r.returnId)}/>}</>);
  if(r.state==='information')return modal(r.kind+' approval · Information needed',<>{summary}<div className="callout warn spaced">{r.decision.reason}<br/>This request stays at revision {r.revision}.</div></>,r.may.work&&<Btn label="Provide information" action="answer-request" arg={id} cls="primary" onClick={()=>answer(id)}/>);
  if(r.state==='own'){
   post(`/requests/${id}/self-review`).catch(()=>{}); // always refused; the attempt is kept on the request
   return modal('Independent approval required',<>{summary}<div className="callout warn spaced">You requested this no-return exception. Another eligible manager must decide it. Changing roles cannot approve your own request.</div></>,toTicket(r.ticketId));
  }
  if(r.state==='waiting')return modal(r.kind+' approval · Awaiting decision',<>{summary}<div className="callout spaced">A Country Manager for {r.country}, Head of CS or Super Admin can decide. All CS agents can follow progress.</div></>);
  review(r,summary,earlier);
 });

 // Three steps over one reading of the request. Its token names what step 1 showed, so a later change is refused.
 // Going back to step 1 reads the request again. Entries are kept only while it is still the same.
 const CHANGED='This request changed. Review it again before deciding.';
 const review=(r,summary,earlier)=>{
  let f,draft=earlier?.token===r.token?earlier.draft:{result:'Approve'},stale=false;
  const again=()=>open(r.id,{token:r.token,draft});
  const first=()=>modal(`Review ${r.kind.toLowerCase()} approval`,<><Steps at={1}/>{summary}</>,<Btn label="Continue to decision" action="approval-next" arg={r.id} cls="primary" onClick={()=>load(`/requests/${r.id}/forms/decision`,x=>{if(x.token!==r.token){toast(CHANGED);return again();}f=x;second();})}/>);
  const second=()=>modal('Choose the next step',<><Steps at={2}/><DecisionForm r={r} f={f} draft={draft} back={again} next={v=>{draft=v;third();}}/></>);
  const third=()=>modal('Confirm '+draft.result.toLowerCase(),<Confirm label="Confirm decision" action="decision-save" arg={r.id} back={{action:'approval-back',go:()=>stale?again():second()}} save={async key=>{
    const at=start();try{await save(`/requests/${r.id}/decision`,{...draft,token:r.token},key);}catch(e){stale=e.status===409;throw e;}at.close();await reload(client);toast('Decision and next action recorded together.');}}>
   <Steps at={3}/><div className="callout">{draft.result==='Need information'?'The request stays pending at the same revision.':'This records the decision for this scope only.'}</div><Scope r={r} openTicket={ticket}/>
   {r.noReturn&&draft.result==='Approve'&&<div className="callout warn spaced"><strong>You are approving a no-return exception for this exact revision.</strong> Dispatch and customer delivery confirmation are still required.</div>}
   <p><strong>{draft.reason}</strong></p><p>Next owner: {[...f.logistics,...f.work].find(u=>u.id===draft.ownerId)?.name}<br/>Due: {fmt(draft.due)}</p></Confirm>);
  first();
 };

 const answer=id=>load(`/requests/${id}/forms/answer`,f=>modal('Provide information · Revision '+f.revision,<EditForm save="Resubmit same revision" submit={async(v,{key,at})=>{await save(`/requests/${id}/answer`,{version:f.version,answer:v.answer,ownerId:v.ownerId||'',due:v.due},key);at.close();await reload(client);toast('Information recorded. The request is waiting for a decision again.');}}>
  <Area label="Answer and evidence" name="answer" required maxLength={4000}/><Select label="Return to decision owner" name="ownerId" id="review-owner" options={f.owners.length?people(f.owners):[['','Escalate to independent manager queue']]} value={f.ownerId}/><Field label="Decision due (IST)" name="due" type="datetime-local" value={f.due} required/></EditForm>));

 const waiver=(id,earlier)=>load('/waivers/'+idIn(id),w=>{
  const withdraw=()=>modal('Withdraw undecided waiver',<EditForm save="Withdraw request" submit={async(v,{key,at})=>{const done=await save(`/waivers/${id}/withdrawal`,{token:w.token,note:v.note},key);await reload(client);if(at.here())openReturn(done.returnId);}}><Area label="Reason for withdrawal" name="note" required maxLength={4000}/></EditForm>);
  if(w.may.decide){
   let draft=earlier?.token===w.token?earlier.draft:{};
   const first=()=>modal('Decide return waiver · '+id,<WaiverForm w={w} draft={draft} withdraw={withdraw} next={v=>{draft=v;second();}}/>);
   const second=()=>modal('Confirm return waiver decision',<Confirm label="Confirm waiver decision" action="waiver-save" arg={id} id="waiver-save" back={{action:'waiver',go:()=>waiver(id,{token:w.token,draft})}} save={async key=>{const at=start();await save(`/waivers/${id}/decision`,{...draft,token:w.token},key);await reload(client);if(at.here())waiver(id);toast('Waiver decision and next action recorded together.');}}>
    <WaiverSummary w={w}/><p><strong>{draft.result}: {draft.note}</strong></p><p>Next owner: {[...w.form.any,...w.form.work].find(u=>u.id===draft.ownerId)?.name} · {fmt(draft.due)}</p></Confirm>);
   return first();
  }
  modal('Return waiver · '+id,<><WaiverSummary w={w}/>{w.status==='Approved'&&<div className="callout good spaced">Approved by {w.actor} · {fmt(w.decidedAt)}<br/>{w.decisionNote}<br/>{w.notified?'Customer update recorded.':'Customer update still required. Open the ticket and record Customer update sent against this waiver follow-up.'}</div>}<WaiverHistory w={w}/></>,
   <><Btn label="Open return" action="return" arg={w.returnId} onClick={()=>openReturn(w.returnId)}/>{toTicket(w.ticketId)}
    {w.may.answer&&<Btn label="Provide waiver information" action="waiver-answer" arg={id} cls="primary" onClick={()=>modal('Provide waiver information',<EditForm save="Return to manager" submit={async(v,{key,at})=>{await save(`/waivers/${id}/answer`,{token:w.token,...v},key);await reload(client);if(at.here())waiver(id);}}>
     <Area label="Requested information / evidence" name="note" required maxLength={4000}/><Select label="Decision owner" name="ownerId" id="waiver-answer-owner" options={people(w.form.owners)} value={w.form.ownerId}/><Field label="Decision due (IST)" name="due" type="datetime-local" value={w.form.due} required/></EditForm>)}/>}
    {w.may.withdraw&&<Btn label="Withdraw undecided waiver" action="waiver-withdraw" arg={id} onClick={withdraw}/>}</>);
 });

 const askWaiver=r=>modal('Request remaining return waiver',<EditForm save="Submit waiver request" submit={async(v,{key,at})=>{
   const done=await save(`/returns/${r.id}/waivers`,{version:r.form.version,lines:r.balance.map((i,n)=>({lineId:i.lineId,quantity:Number(v['waive'+n])})),reason:v.reason,evidence:v.evidence,ownerId:v.ownerId||'',due:v.due},key);await reload(client);if(at.here())waiver(done.id);}}>
  <div className="wide"><strong>{r.rma} · {r.ticketId}</strong><Balance rows={r.balance}/><div className="callout warn spaced">This requests permission to stop collecting the selected quantities. It does not mark them received, approve a refund, or confirm replacement delivery.</div></div>
  {r.balance.map((i,n)=><Field key={i.lineId} label={`Waive ${i.name} · ${i.sku} (up to ${i.remaining})`} name={'waive'+n} type="number" min="0" max={i.remaining} step="1" required readOnly={!i.remaining} value={i.remaining}/>)}
  <Area label="Reason for waiving collection" name="reason" required maxLength={4000}/><Area label="Supporting evidence" name="evidence" required maxLength={4000}/>
  <Select label="Decision owner" name="ownerId" id="waiver-owner" options={people(r.form.owners)} value={r.form.ownerId}/><Field label="Decision due (IST)" name="due" type="datetime-local" value={r.form.due} required/></EditForm>);

 const openReturn=id=>load('/returns/'+idIn(id),r=>modal(r.rma+' · '+r.stage,<>{r.hold&&<div className="callout error">{r.hold}</div>}<h3>Return balance · {r.ticketId}</h3><Balance rows={r.balance}/>
  <div className="callout spaced">{!r.received?'No physical items received. Inspection is not required for waived items.':r.inspected?'Received items have an acceptable inspection.':'The physically received items still need an acceptable inspection.'}</div>
  <details className="spaced"><summary>RMA details, owner and tracking</summary><dl className="fact-list spaced"><dt>Ticket / warehouse</dt><dd>{r.ticketId} · {r.warehouse}</dd><dt>Tracking</dt><dd>{r.tracking||'No first scan'}</dd><dt>Instructions</dt><dd>{r.sent?'Confirmed sent outside portal':'Not confirmed sent'}</dd>
   <dt>Owner / next check</dt><dd>{r.task?r.task.owner+' · '+fmt(r.task.due):'No open return task — see the ticket for other actions'}</dd><dt>Release condition</dt><dd>{r.release}</dd><dt>Physical inspection</dt><dd>{!r.received?'No physical items received':r.condition||'Not recorded — inspection required'}</dd></dl></details>
  <div className="callout spaced">Received means physically at the warehouse. Waived means a manager approved stopping collection. Earlier receipt and waiver records stay in the history below.</div>
  {r.outgoing.length>0&&<><h3 className="spaced">Replacement items to dispatch</h3><Table headers={['Product / SKU','Quantity']}>{r.outgoing.map(i=><tr key={i.lineId}><td>{i.name} · {i.sku}</td><td>{i.expected}</td></tr>)}</Table></>}
  {r.dispatch&&<p>Shipment recorded: {r.dispatch}. {r.confirmed?'Customer delivery is confirmed for this request.':'Customer delivery still needs confirmation.'}</p>}
  <h3 className="spaced">Collection waiver history</h3>{r.waivers.length?<Table headers={['Waiver','Requested quantities','Decision','Action']}>{r.waivers.map(w=><tr key={w.id}><td>{w.id}</td><td>{w.items}</td><td><Badge>{w.status}</Badge></td><td><Btn label="Review waiver" action="waiver" arg={w.id} cls="small" onClick={()=>waiver(w.id)}/></td></tr>)}</Table>:<p>No collection waivers requested.</p>}
  <details className="spaced"><summary>Receipt history · {r.receipts.length} records</summary><div className="timeline spaced">{[...r.receipts].reverse().map((h,i)=><div key={i} className="event"><strong>{h.type}</strong><p>{h.items.map((x,n)=><span key={n}>{x.sku}: {x.before!==null&&x.before+' → '}{x.received} received of {x.expected}<br/></span>)}{h.condition}<br/>Evidence: {h.proof||'Not recorded'}</p>
   <span className="meta">{h.actor||'Original actor unavailable'} · Recorded: {fmt(h.at)}{h.receivedAt&&' · Occurred: '+fmt(h.receivedAt)}{h.note&&' · '+h.note}</span></div>)}</div></details></>,
  r.may.waive&&<Btn label="Request remaining return waiver" action="waiver-request" arg={id} onClick={()=>askWaiver(r)}/>));
 return {ask,open,waiver,openReturn};
}
