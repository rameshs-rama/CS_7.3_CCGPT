// Warehouse work: registering an RMA, receipts, early arrivals, parcels nobody recognised, replacement shipments and cancellation checks.
import {useState} from 'react';
import {idIn} from './lib/api.js';
import {fmt} from './lib/format.js';
import {Scope} from './scope.jsx';
import {Area,Badge,Btn,EditForm,Field,Note,Select,Table,people} from './ui.jsx';

const zoned=/(Z|[+-]\d{2}:\d{2})$/,instant=v=>Date.parse(v&&!zoned.test(v)?v+'+05:30':v);
export const clock=(value,zone)=>Number.isFinite(instant(value))?new Intl.DateTimeFormat('en-GB',{dateStyle:'medium',timeStyle:'short',timeZone:zone}).format(new Date(instant(value)))+' · '+zone:'';
const counted=items=>items.map(i=>i.quantity+' × '+i.sku).join(', ');

export function DateChecks({r,review}){
 if(!r.dateChecks.length)return null;
 return <div className="callout spaced"><strong>Receipt date checks</strong>{r.dateChecks.map((e,i)=><div key={i} className="event"><strong>{e.status} · {e.reference}</strong><p>{e.actor} · {fmt(e.receivedAt)} · {clock(e.receivedAt,e.zone)}<br/>{e.proof} · {e.condition}<br/>{counted(e.items)}<br/>Recorded {fmt(e.at)}
   {e.decidedBy?<><br/>{e.decidedBy} · {fmt(e.decidedAt)} · {e.note}</>:<> · Review by {e.owner} · Due {fmt(e.due)}</>}</p></div>)}
  {r.matching&&<>Pause missing-item reminders until the parcel is matched. {r.may.review&&<Btn label="Review receipt date" action="date-check" arg={r.id} cls="primary" onClick={review}/>}</>}</div>;
}

function ReceiptForm({f,submit}){
 const [at,setAt]=useState(f.receivedAt),early=Math.floor(instant(at)/6e4)<Math.floor(instant(f.registeredAt)/6e4);
 return <EditForm save={early?'Check early receipt':'Save matched receipt'} submit={(v,on)=>submit({baseline:f.baseline,scope:f.scope,quantities:f.items.map((_,n)=>Number(v['qty'+n])),receivedAt:v.receivedAt,condition:v.condition,proof:v.proof,due:v.due,...(early?{review:!!v.reviewEarly,reference:v.reference,ownerId:v.ownerId||''}:{})},on)}>
  <Note>Record cumulative physical receipts, including any late arrival after a waiver. Earlier entries remain unchanged. Inspect all items received so far.</Note>
  {f.items.map((i,n)=><Field key={i.lineId} label={`${i.name} · ${i.sku} · expected ${i.expected}`} name={'qty'+n} type="number" value={i.received} min={i.received} max={i.expected} step="1" required/>)}
  <div><label htmlFor="receivedAt">Receipt occurred at (IST)</label><input id="receivedAt" name="receivedAt" type="datetime-local" required value={at} onChange={e=>setAt(e.target.value)}/></div><Select label="Inspection" name="condition" options={f.conditions}/>
  <div className="wide field-hint" id="warehouse-clock">Warehouse time · {clock(at,f.zone)} · Entry time is saved automatically</div>
  <Field label="Receipt evidence / photo reference" name="proof" required maxLength={1000}/><Field label="Next check (IST)" name="due" type="datetime-local" value={f.due} required/>
  <div className="wide callout warn" id="early-check" hidden={!early}>Arrival predates registration. Correct the date or request a supervisor check. Quantities stay unchanged until matching.<Field label="Parcel / carrier reference" name="reference" value={f.reference} maxLength={200}/>
   {f.managers.length?<Select label="Review owner" name="ownerId" id="date-supervisor" options={people(f.managers)} value={f.managerId}/>:<p>No other supervisor covers this market and warehouse. Ask Super Admin to restore coverage.</p>}
   <label className="check spaced"><input type="checkbox" name="reviewEarly"/>I verified the physical scan. Send for supervisor matching.</label></div></EditForm>;
}

const NONE='Select refund treatment';
export function logistics({modal,toast,load,save,refresh,navigate,ticket,toTicket},openReturn){
 const finish=async(at,message)=>{at.close();await refresh();if(message)toast(message);};

 const rma=id=>load(`/requests/${idIn(id)}/forms/rma`,f=>f.returnId?openReturn(f.returnId):modal('Register externally created RMA',<EditForm save="Register return" submit={async(v,{key,at})=>{
   await save(`/requests/${id}/returns`,v,key);const here=at.here();await finish(at,'RMA recorded. No instructions were sent by this portal.');if(here&&!/^\/logistics(\/returns)?\/?$/.test(window.location.pathname))navigate('/logistics');}}>
  <div className="wide"><Scope r={f.request} openTicket={ticket}/></div><Field label="RMA reference" name="rma" required maxLength={120}/><Select label="Warehouse" name="warehouse" options={f.warehouse?f.warehouses:[['','Select a warehouse'],...f.warehouses]} value={f.warehouse}/>
  <Field label="Carrier tracking (optional)" name="tracking" maxLength={200}/><Select label="Instructions sent to customer" name="sent" options={f.sent}/><Field label="Next check (IST)" name="due" type="datetime-local" value={f.due} required/><Field label="Label / evidence reference" name="proof" required maxLength={1000}/></EditForm>));

 const receipt=id=>load(`/returns/${idIn(id)}/forms/receipt`,f=>modal('Match warehouse receipt',<ReceiptForm f={f} submit={async(body,{key,at})=>{
   const {matching}=await save(`/returns/${id}/receipts`,body,key);await finish(at,matching?'Sent for supervisor matching. Physical quantities are unchanged.':'Receipt history appended. Waiver approvals and earlier evidence retained.');}}/>));

 const reviewDate=id=>load(`/returns/${idIn(id)}/forms/date-check`,f=>modal('Review historical receipt · '+f.rma,<EditForm save="Record supervisor decision" submit={async(v,{key,at})=>{
   const {status}=await save(`/returns/${id}/date-checks/decision`,{token:f.token,result:v.result,note:v.note,orderDate:v.orderDate||''},key);await finish(at,status==='Matched'?'Receipt history appended. Waiver approvals and earlier evidence retained.':'Receipt rejected. Existing quantities and original deadlines retained.');}}>
  <Note>{f.actor} · {f.reference} · {f.proof}<br/>{fmt(f.receivedAt)} · {clock(f.receivedAt,f.zone)}<br/>{f.condition}<br/>{counted(f.items)}<br/>Check the original order, carrier reference and physical items. Reject any impossible date. Receipt matching never approves a refund.</Note>
  <Select label="Decision" name="result" options={['Match','Reject']}/>{f.orderDate?<div>Purchase · {fmt(f.orderDate)}</div>:<Field label="Original purchase time (IST) for match" name="orderDate" type="datetime-local"/>}<Area label="Match evidence or rejection reason" name="note" required maxLength={4000}/></EditForm>));

 const follow=id=>load(`/returns/${idIn(id)}/forms/follow-up`,f=>f.matching?modal('Parcel matching in progress',<p>Avoid missing-item reminders until a supervisor matches this parcel. Continue necessary customer updates from the ticket.</p>)
  :modal('Record return follow-up',<EditForm save="Save follow-up" submit={async(v,{key,at})=>{await save(`/returns/${id}/follow-ups`,{revision:f.revision,...v},key);await finish(at,'Follow-up recorded on the return and its ticket.');}}>
   <Field label="Carrier tracking" name="tracking" value={f.tracking} maxLength={200}/><Select label="Follow-up result" name="result" options={f.results}/><Select label="Next logistics task owner" name="ownerId" id="return-owner" options={people(f.owners)} value={f.ownerId}/>
   <Field label="Next check (IST)" name="due" type="datetime-local" value={f.due} required/><Area label="Evidence / customer update" name="note" required maxLength={4000}/></EditForm>));

 const dispatch=id=>load(`/requests/${idIn(id)}/forms/dispatch`,f=>{
  const scope=<Scope r={f.request} openTicket={ticket}/>,sh=f.shipment;
  if(sh)return modal('Replacement shipment recorded',<>{scope}<dl className="fact-list spaced"><dt>Shipment</dt><dd>{sh.reference}</dd><dt>Recorded by</dt><dd>{sh.actor} · {fmt(sh.at)}</dd><dt>Dispatch evidence</dt><dd>{sh.proof}</dd><dt>Delivery confirmation</dt><dd>{sh.confirmed?'Confirmed for this request and revision':'Pending CS confirmation'}</dd></dl></>,toTicket(f.request.ticketId,'primary'));
  modal('Record replacement dispatch',<EditForm save="Record dispatch" submit={async(v,{key,at})=>{const done=await save(`/requests/${id}/dispatch`,{reference:v.shipment,proof:v.proof,due:v.due,destination:!!v.destination},key);await finish(at,done.already?'Already recorded · '+done.reference:'Shipment recorded; customer delivery follow-up remains open.');}}>
   <div className="wide">{scope}<div className={'callout '+(f.issue?'warn':'good')}>{f.issue||'Approved release condition is satisfied.'}</div></div>
   <Field label="External shipment / tracking reference" name="shipment" required maxLength={200}/><Field label="Dispatch evidence" name="proof" required maxLength={1000}/><Field label="Customer delivery follow-up due (IST)" name="due" type="datetime-local" value={f.due} required/>
   <label className="wide check"><input name="destination" type="checkbox" required/>I confirmed the delivery destination and the replacement SKUs above</label></EditForm>);
 });

 const cancellation=id=>load(`/requests/${idIn(id)}/forms/cancellation`,f=>modal('Record cancellation outcome',<EditForm save="Save checks" submit={async(v,{key,at})=>{
   if(v.refundTreatment===NONE)throw new Error('Review refund eligibility and select a refund treatment.');
   const {done}=await save(`/requests/${id}/cancellation-checks`,{token:f.token,...v},key);await finish(at,done?'Cancellation outcome settled; customer update remains.':'Checks saved. The outstanding obligation remains until the linked remedy is complete.');}}>
  <Note>{id} · Revision {f.revision}. Record actual external outcomes. Refund checks remain separate.<br/>If already dispatched, create a separate return request on this ticket, link it here, and complete its approved remedy. Revisit these checks after that return is complete to retire the old cancellation task.</Note>
  <Select label="Warehouse stop" name="stop" options={f.stops} value={f.stop}/><Select label="External cancellation" name="cancel" options={f.cancels} value={f.cancel}/>
  <Select label="Alternative return when cancellation is not possible" name="alternativeRequestId" id="alternative-return" options={[['','Not linked yet'],...f.alternatives.map(q=>[q.id,`${q.id} · Revision ${q.revision} · ${q.status}`])]} value={f.alternativeRequestId}/>
  <Select label="Refund eligibility after these checks" name="refundTreatment" options={[NONE,...f.treatments]} value={f.refundTreatment||NONE}/><Area label="External evidence / reference" name="proof" value={f.proof} required maxLength={4000}/><Field label="Next check (IST)" name="due" type="datetime-local" value={f.due} required/></EditForm>));

 const parcels=()=>load('/parcels',f=>modal('Unmatched parcel queue',<Table headers={['Parcel','Owner / due','State','Action']}>{f.rows.map(p=><tr key={p.id}><td>{p.id}<span className="sub">{p.reference} · {p.warehouse}</span></td><td>{p.owner}<span className="sub">{fmt(p.due)}</span></td><td><Badge>{p.status}</Badge></td>
  <td>{p.mayMatch?<Btn label="Review match" action="parcel-match" arg={p.id} cls="small" onClick={()=>match(p.id)}/>:p.rma||'Another warehouse'}</td></tr>)}</Table>));
 const match=id=>load(`/parcels/${idIn(id)}/forms/match`,f=>modal('Review parcel match',<EditForm save="Link parcel to RMA" submit={async(v,{key,at})=>{await save(`/parcels/${id}/match`,{token:f.token,...v},key);await finish(at,'Parcel linked. Warehouse quantities remain unconfirmed.');}}>
  <Note>{f.reference} · {f.proof} · {fmt(f.receivedAt)}. Match identity first; received quantities are recorded separately.</Note>
  {f.returns.length?<Select label="Verified RMA" name="returnId" id="rma" options={f.returns.map(r=>[r.id,r.label])}/>:<Note warn>No open RMA at {f.warehouse} can take this parcel. Register the RMA first, or keep the parcel here.</Note>}<Area label="Identity match evidence" name="evidence" required maxLength={4000}/></EditForm>));
 const addParcel=()=>load('/parcels',f=>modal('Record an unmatched parcel',<EditForm save="Save exception" submit={async(v,{key,at})=>{const p=await save('/parcels',v,key),here=at.here();await refresh();if(here)modal('Unmatched parcel recorded',<div className="callout warn">{p.id} · Owner: {p.owner}<br/>Next check: {fmt(p.due)}<br/>Awaiting identity and approved-ticket matching. No customer receipt or refund has been confirmed.</div>);}}>
  <Field label="Parcel / carrier reference" name="reference" required maxLength={200}/><Field label="Actual arrival (IST)" name="receivedAt" type="datetime-local" value={f.receivedAt} required/><Select label="Warehouse" name="warehouse" options={f.warehouses}/><Field label="Follow-up due (IST)" name="due" type="datetime-local" value={f.due} required/><Area label="Receipt evidence" name="proof" required maxLength={4000}/></EditForm>));

 return {rma,receipt,reviewDate,follow,dispatch,cancellation,parcels,addParcel};
}
