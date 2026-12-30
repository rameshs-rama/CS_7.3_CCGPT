// Refund allocations, payment evidence, disputes and Finance's check of a reported dispute. Nothing here sends money.
import {useState} from 'react';
import {keepPreviousData,useQuery} from '@tanstack/react-query';
import {get,idIn} from './lib/api.js';
import {fmt} from './lib/format.js';
import {useDesk} from './scope.jsx';
import {Area,Badge,Btn,EditForm,Field,Note,SearchBox,Select,Stats,Table,people} from './ui.jsx';

const STANDARD='Standard',INSPECTED='Inspected items only',ENTITLED='Earlier entitlement',CLOSED='Provider confirmed closed',SUBMITTED='Evidence actually submitted',DRAFT='Evidence pack draft',CREDITED='Customer credited';
const amount={type:'number',step:'0.01',required:true};

function Panel({r}){
 const {panel:p}=r,{release:x,source:s}=p;
 return <div className="wide callout spaced">Requested by {p.requestedBy} · {x.type} · {p.country}{x.quantity&&' · '+x.quantity+' × '+x.item}
  {p.lines.map((i,n)=><div key={n}>{i.title} · {i.quantity} of {i.bought} · {r.currency} {i.ceiling.toFixed(2)} item ceiling</div>)}
  {x.routeProof&&<div>{x.basis||'Early payment'} · {x.routeProof}</div>}{x.dueBy&&<div>Customer deadline {fmt(x.dueBy)} · escalate before expiry</div>}
  {s?<div>{s.source} · {r.currency} {s.remaining} after prior credits and reservations · {s.others} committed to other allocations.<br/>Eligible goods {s.goods} · delivery {s.shipping}{s.proof&&<><br/>{s.actor}: {s.proof}</>}</div>:<div>Finance must verify the original payment amount and earlier credits before approval.</div>}
  {p.hold&&<strong>{p.hold}</strong>}</div>;
}

// Typing narrows the list. The ticket already chosen stays in it.
function TicketChoice({path,name,label,find,id,value,onChange}){
 const [q,setQ]=useState('');
 const {data,error}=useQuery({queryKey:[path,q],queryFn:()=>get(path,{q}),placeholderData:keepPreviousData});
 const rows=data?.rows||[],shown=value&&!rows.some(t=>t.id===value.id)?[value,...rows]:rows;
 return <><div className="wide" onKeyDown={e=>{if(e.key==='Enter')e.preventDefault();}}><label htmlFor={id+'-find'}>{find}</label><SearchBox id={id+'-find'} autoComplete="off" value={q} onChange={setQ}/></div>
  <div className="wide"><label htmlFor={id}>{label}</label><select id={id} name={name} required value={value?.id||''} onChange={e=>onChange(shown.find(t=>t.id===e.target.value)||null)}><option value="">Select a ticket...</option>{shown.map(t=><option key={t.id} value={t.id}>{t.label}</option>)}</select>
   <div className="field-hint" role="status">{error?error.message:!data?'Loading…':!rows.length?'No open ticket matches.':data.more?`The newest ${rows.length} are listed. Type to find another.`:''}</div></div></>;
}

function ChooseRefund({next}){
 const [chosen,setChosen]=useState(null);
 return <EditForm save="Continue" submit={async()=>next(chosen.id)}><TicketChoice path="/refund-tickets" id="refund-ticket" name="ticketId" find="Find ticket, email, mobile or order" label="Customer ticket and order" value={chosen} onChange={setChosen}/></EditForm>;
}

function Route({q,f}){
 const [route,setRoute]=useState(f.previous?.requestId===q.id&&q.routes.includes(f.previous.route)?f.previous.route:STANDARD);
 return <div id="finance-route" className="wide form-grid"><div className="wide"><label htmlFor="route">{q.kind} payment route</label><select id="route" name="route" value={route} onChange={e=>setRoute(e.target.value)}>{q.routes.map(x=><option key={x}>{x}</option>)}</select></div>
  <div id="finance-conditions" className="wide form-grid">{route===STANDARD?<Note>{q.kind==='Cancellation'?'Confirm warehouse stop and order cancellation before payment. For an order already dispatched, use the alternative return.':'Wait for acceptable inspection of all items. A return waiver alone cannot release payment.'}</Note>
   :route===INSPECTED?<><Note>Only approved quantities qualify. Keep outstanding goods open.</Note><Select label="Inspected item" name="lineId" required options={[['','Select received goods'],...q.received.map(i=>[i.lineId,`${i.name} · ${i.received} received`])]}/><Field label="Quantity" name="quantity" type="number" min="1" step="1" required value={1}/></>
   :<>{route===ENTITLED&&<><Note>Check the market, reason and collection terms. A label alone is insufficient. Escalate approaching deadlines immediately.</Note><Select label="Verified basis" name="basis" required options={[['','Select verified basis'],...f.bases]}/><Field label="Applicable customer deadline (IST)" name="dueBy" type="datetime-local" required/></>}
    <Area label="Eligible items, quantities, early release proof and reason" name="routeProof" required maxLength={4000}/></>}</div></div>;
}

function RefundForm({id,f,submit}){
 const old=f.previous,[scope,setScope]=useState(old?.requestId&&f.requests.some(q=>q.id===old.requestId)?old.requestId:''),q=f.requests.find(x=>x.id===scope),l=f.ledger;
 return <EditForm save="Submit for manager decision" submit={(v,on)=>submit({ticketVersion:f.ticketVersion,checkedOrder:!!v.checkedOrder,requestId:scope,goods:Number(v.goods),shipping:Number(v.shipping),reason:v.reason,evidence:v.evidence,approverId:v.approverId||'',route:v.route||STANDARD,lineId:v.lineId||'',quantity:v.quantity?Number(v.quantity):null,basis:v.basis||'',dueBy:v.dueBy||'',routeProof:v.routeProof||'',
   ...(old?{version:old.version}:{currency:f.currencyFixed?f.currency:v.currency,ledgerId:l?.id||'',ledgerVersion:l?.version??null})},on)}>
  <Note>{id} · {f.customer} · {f.brand} · Order {f.order}<br/>Enter only this allocation’s total, including any amount already paid on this allocation. For a return or cancellation, select its approved request. A manager reviews the amount and shared order cap. No money is sent.</Note>
  {l&&<Note>Shared ledger {l.id} · {f.currency} {l.total} currently authorised across {l.allocations} ticket allocation(s); {l.paid} paid; {l.reserved} pending/unknown. {old?`Current allocation: ${old.total}. A payment can follow an approved service revision only. Use Request refund authorisation for a separate promise.`:'Use a separate allocation for each refund promise. An earlier payment cannot settle this request.'}</Note>}
  <div><label htmlFor="refund-scope">Linked approved service request</label><select id="refund-scope" name="requestId" required={f.linkRequired} value={scope} onChange={e=>setScope(e.target.value)}><option value="">{f.linkRequired?'Select the current approved request':'Ticket / order only'}</option>{f.requests.map(x=><option key={x.id} value={x.id}>{x.label}</option>)}</select></div>
  {q?.routes.length>0&&<Route key={q.id} q={q} f={f}/>}
  {f.currencyFixed?<div className="wide">Currency: {f.currency} · {f.verified?'verified Shopify order currency':'retained from the order ledger'}</div>:<Select label="Order currency" name="currency" options={f.currencies} value={f.currency}/>}
  <Field label="Goods for this allocation" name="goods" min="0" value={old?.goods??''} {...amount}/><Field label="Shipping for this allocation" name="shipping" min="0" value={old?.shipping??0} {...amount}/>
  <Area label="Reason for amount / linked scope" name="reason" required maxLength={4000}/><Area label="Order amount and eligibility evidence" name="evidence" required maxLength={4000}/>
  {f.managers.length?<Select label="Decision owner" name="approverId" id="refund-manager" options={people(f.managers)} value={f.managerId}/>:<Note warn>No other manager can decide this refund. Ask Super Admin to restore coverage before asking.</Note>}
  <label className="wide check"><input type="checkbox" name="checkedOrder" required/>I checked the requested items and reason. A missing payment balance must be verified by Finance.</label></EditForm>;
}

function CreditForm({f,submit}){
 const [chosen,setChosen]=useState(f.credits[0].id),c=f.credits.find(x=>x.id===chosen),name=x=>`${x.reference||x.id} · ${f.currency} ${x.available}`;
 return <EditForm save="Apply existing credit" submit={submit}><Note>Record only customer credit already issued by the payment provider. No funds are sent. Check the original amount, currency and payment reference.</Note>
  <div className="wide"><label htmlFor="disputeId">Confirmed dispute</label><select id="disputeId" name="disputeId" value={chosen} onChange={e=>setChosen(e.target.value)}>{f.credits.map(x=><option key={x.id} value={x.id}>{name(x)}</option>)}</select></div>
  <Field key={chosen} label="Apply to this allocation" name="amount" min="0.01" value={Math.min(c.available,f.balance.available)} {...amount}/><Area label="Evidence of bank credit and matching payment" name="proof" required maxLength={4000}/></EditForm>;
}

function NewDisputeForm({f,submit}){
 const [ticket,setTicket]=useState(null);
 const {data:who,error,isFetching,refetch}=useQuery({queryKey:['dispute-owners',ticket?.id],queryFn:()=>get(`/tickets/${ticket.id}/dispute-owners`),enabled:!!ticket});
 return <EditForm save="Register dispute" submit={(v,on)=>submit(ticket.id,v,on)}>
  <TicketChoice path="/dispute-tickets" id="dispute-ticket" name="ticketId" find="Find ticket, email, mobile or order" label="Linked ticket" value={ticket} onChange={setTicket}/>
  <Select label="Provider" name="provider" options={f.providers}/><Select label="Payment status" name="kind" options={f.kinds}/>
  <Field label="External dispute reference" name="externalReference" required maxLength={200}/><Field label="Provider submission deadline (IST)" name="providerDeadline" type="datetime-local" required/>
  <Select key={ticket?.id+(who?'':'-')} label="Responsible finance person" name="ownerId" id="dispute-owner" required options={who&&ticket?people(who.owners):[['',!ticket?'Select a ticket first':error&&!isFetching?'Not loaded':'Loading…']]} value={who?.ownerId}/>
  {ticket&&!who&&error&&!isFetching&&<div className="wide callout error" role="alert">The finance owners could not be loaded. {error.message} <Btn label="Try again" action="owners-again" cls="small" onClick={()=>refetch()}/></div>}
  <Field label="Next internal check (IST)" name="nextCheck" type="datetime-local" value={f.nextCheck} required/><Field label="Provider notification / evidence reference" name="proof" required maxLength={1000}/><Area label="Customer issue and case notes" name="notes" required maxLength={4000}/>
  <Note>The provider deadline remains fixed. Creating this record does not submit evidence or move any money.</Note></EditForm>;
}

function DisputeFacts({d}){
 return <div className="wide callout">{d.ticketId} · {d.status}<br/>{d.provider||'External provider'} · {d.externalReference||'Imported reference'}<br/>Provider submission deadline: {fmt(d.providerDeadline)}<br/>
  {d.kind||'Dispute'}{d.amount?` · ${d.paymentReference?d.paymentReference+' · ':''}${d.currency} ${d.amount}`:''} · {d.settlement||'Refund hold until verified outcome'}{d.bankCredit?` · ${d.currency} ${d.bankCredit}`:''} · Order {d.orderReference||'Not linked'}<br/>
  First confirmation: {d.submittedAt?fmt(d.submittedAt):'Pending'} · Latest provider update: {d.lastProviderUpdate?fmt(d.lastProviderUpdate):'Pending'}<br/>Owner {d.owner} · Next internal check {fmt(d.nextCheck)}. The provider deadline stays fixed.</div>;
}
const DisputeHistory=({d})=><details className="wide spaced"><summary>Evidence and decision history · {d.history.length} records</summary><div className="timeline">{[...d.history].reverse().map((h,i)=><div key={i} className="event"><strong>{h.action}</strong><p>{h.notes}<br/>Evidence: {h.proof||'Not recorded'}</p><span className="meta">{h.actor} · {fmt(h.recordedAt)} · occurred {fmt(h.occurredAt)}</span></div>)}</div></details>;
function DisputeForm({d,submit}){
 const f=d.form,[result,setResult]=useState(f.updates[0]),[settlement,setSettlement]=useState('');
 return <EditForm save="Record dispute update" submit={submit}><DisputeFacts d={d}/>
  <div><label htmlFor="result">Record type</label><select id="result" name="result" value={result} onChange={e=>setResult(e.target.value)}>{f.updates.map(x=><option key={x}>{x}</option>)}</select></div>
  <div className="wide form-grid" id="provider-checks">
   {result===CLOSED&&<><div><label htmlFor="settlement">Payment outcome</label><select id="settlement" name="settlement" required value={settlement} onChange={e=>setSettlement(e.target.value)}><option value="">Select outcome</option>{f.settlements.map(x=><option key={x}>{x}</option>)}</select></div>
    {settlement===CREDITED&&<div id="bank-evidence" className="wide form-grid"><Field label="Bank credit in order currency" name="bankCredit" min="0.01" {...amount}/>{!d.externalReference&&<Field label="Original dispute reference" name="externalReference" required maxLength={200}/>}
     <Select label="Credit currency" name="currency" options={f.currencies} value={f.currency}/><Field label="Original captured amount" name="capturedAmount" min="0.01" value={f.capturedAmount??''} readOnly={!!f.capturedAmount} {...amount}/><Note>Verify the original payment, currency and earlier credits against the provider evidence.</Note></div>}</>}
   {result===SUBMITTED&&<><Field label="Provider event ID (defaults to evidence reference)" name="eventId" maxLength={200}/>{d.submitted&&(/shopify/i.test(d.provider||'')?<Note>Shopify evidence is locked. Duplicate receipt only.</Note>:<label className="wide check"><input type="checkbox" name="allowRevision"/>Provider explicitly accepted a new revision with a new event ID</label>)}</>}
   {result!==DRAFT&&<Field label="Actual provider event (IST, blank for now)" name="occurredAt" type="datetime-local"/>}</div>
  <Field label="Submission receipt / provider evidence" name="proof" value={f.proof} required maxLength={1000}/><Field label="Next internal check (IST)" name="nextCheck" type="datetime-local" value={f.nextCheck} required/><Area label="Evidence notes" name="notes" value={f.notes} required maxLength={4000}/><DisputeHistory d={d}/></EditForm>;
}

function VerifyForm({f,submit}){
 const [result,setResult]=useState(''),link=result==='Link existing dispute',create=result==='Register confirmed dispute';
 return <EditForm save="Save verification" submit={submit}>
  <Note>{f.ticketId} · {f.country} · {f.order?'Order '+f.order:'No order linked. Ask CS to verify an order on the ticket before confirming a dispute.'}<br/>Payment hold · Internal check {fmt(f.nextCheck)} · Bank deadline unverified. No funds will move.</Note>
  <div><label htmlFor="result">Provider check</label><select id="result" name="result" required value={result} onChange={e=>setResult(e.target.value)}><option value="">Select outcome</option>{f.results.map(x=><option key={x}>{x}</option>)}</select></div><Field label="Provider check reference" name="proof" required maxLength={250}/>
  <div id="payment-check" className="wide">{(link||create)&&<div className="form-grid"><Field label="Original payment reference" name="paymentReference" required maxLength={150}/><Field label="Disputed amount" name="amount" min="0.01" {...amount}/><Select label="Currency" name="currency" options={f.currencies} value={f.currency}/>
   {link?<Select label="Existing provider record" name="disputeId" required options={f.disputes.map(d=>[d.id,d.label+' · '+fmt(d.providerDeadline)])}/>
    :<><Select label="Provider" name="provider" options={f.providers}/><Field label="Dispute reference" name="externalReference" required maxLength={200}/><Field label="Actual provider deadline (IST)" name="providerDeadline" type="datetime-local" required/><Field label="Next internal check (IST)" name="nextCheck" type="datetime-local" value={f.check} required/></>}</div>}</div>
  <label className="check wide"><input type="checkbox" name="confirmed" required/> I verified the provider record and checked the original payment. This is a demo.</label></EditForm>;
}

export function useFinance(){
 const {modal,toast,load,save,refresh,navigate,ticket,toTicket}=useDesk();
 // The result of a save is shown on the refund itself, unless the person has already moved on.
 const after=async(id,{at},message)=>{await refresh();const here=at.here();if(here)await refund(id);if(message||!here)toast(message||'Saved. The refund list is up to date.');};
 const step=(id,form,title,Body)=>load(`/refunds/${idIn(id)}/forms/${form}`,f=>modal(title,Body(f)));
 const link=(r,label=r)=><Btn label={label} action="ticket" arg={r} cls="link" onClick={()=>ticket(r)}/>;

 const refund=id=>load('/refunds/'+idIn(id),r=>{
  const {balance:b,ledger:o,may}=r;
  modal('Refund allocation · '+id,<><Badge>{r.status}</Badge><Panel r={r}/>{r.closed&&<div className="callout warn spaced">Reopen the ticket before recording a new finance action.</div>}
   <div className="spaced"><Stats items={[['Allocation total',r.currency+' '+b.total,`Goods ${r.goods} + shipping ${r.shipping}`],['Allocation paid',r.currency+' '+b.paid,'Verified successful results'],['Shared order cap',r.currency+' '+o.total,`${o.allocations} allocations; ${o.paid} paid`],['Shared reserved',r.currency+' '+o.reserved,'Unknown / pending block fresh attempts']]}/></div>
   <dl className="fact-list spaced"><dt>Ticket / order</dt><dd>{r.ticketId} · {r.order} · {r.brand}</dd><dt>Shared ledger</dt><dd>{r.ledgerId} · Version {o.version}</dd><dt>Linked service approval</dt><dd>{r.requestId?r.requestId+' · Revision '+r.requestRevision:'Ticket / order only'}</dd><dt>Reason / evidence</dt><dd>{r.reason}<br/>{r.evidence}</dd><dt>Latest decision</dt><dd>{r.decision}</dd></dl>
   {r.issue&&<div className="callout warn spaced">{r.issue}<br/>Reconcile any existing unknown attempt first, then choose Review amount / service link and submit the current approved service revision for manager review.</div>}
   {r.differs.length>0&&<div className="callout warn spaced" id="payment-differs"><strong>The original payment is recorded differently on this order.</strong><br/>Compare with {r.differs.map((x,n)=><span key={x.id}>{n>0&&', '}<Btn label={x.id} action="refund" arg={x.id} cls="link" onClick={()=>refund(x.id)}/> · {x.ticketId}</span>)}. Finance checks the provider and corrects the wrong amount.
    <br/>If this one is wrong: {r.status==='Pending decision'?'choose Verify payment balance and enter the right amount.':'choose Review amount / service link, keep the refund amount and submit. Finance then verifies the payment balance again and a different manager confirms it.'}</div>}
   <div className="callout spaced">Each payment belongs to exactly one ticket allocation. Approval does not transfer money. Another ticket on this order can use Request refund authorisation to propose its own allocation and a revised shared cap. Already paid amounts are never moved between tickets.</div>
   <h3 className="spaced">Order allocations</h3><Table headers={['Ticket / allocation','Scope','Status / total / paid']}>{r.allocations.map(x=><tr key={x.id}><td><Btn label={x.id} action="refund" arg={x.id} cls="link" onClick={()=>refund(x.id)}/> · {link(x.ticketId)}</td><td>{x.requestId||'Ticket / order'} · Revision {x.requestRevision||'—'}</td><td>{x.status} · {x.currency} {x.total} / {x.paid} paid</td></tr>)}</Table>
   <h3 className="spaced">External attempts for this ticket</h3><Table headers={['Attempt / reference','Amount','Verified outcome','Evidence / action']}>{r.attempts.map(a=><tr key={a.id}><td>{a.id}<span className="sub">{a.creditDisputeId?'Bank credit · '+a.creditDisputeId:a.reference||'Reference unavailable'}</span></td><td>{r.currency} {a.amount}</td><td><Badge>{a.result}</Badge></td>
    <td>{a.proof||'Earlier evidence unavailable'}{a.occurredAt&&<><br/>Provider event {fmt(a.occurredAt)} · Entered {fmt(a.recordedAt)}</>}{a.waiting&&<><br/><strong>Evidence received - awaiting verification</strong></>}{a.evidence.map((e,i)=><span key={i}><br/>{fmt(e.occurredAt)} · {e.actor} · {e.reportedResult} · {e.proof}</span>)}
     {may.result&&a.open&&<div className="spaced"><Btn label="Record provider result" action="refund-attempt-result" arg={r.id+'|'+a.id} cls="small" onClick={()=>attempt(id,a.id)}/></div>}</td></tr>)}</Table>
   <details className="spaced"><summary>Allocation and order-cap history</summary>{r.history.map((h,i)=><p key={i}><strong>{h.action}</strong> · {h.actor} · {fmt(h.at)}<br/>{h.note} {h.outcome}{h.proposal&&<><br/>Rejected revision {h.proposal.revision} · {h.proposal.reason} · {h.proposal.evidence}</>}{h.cap&&<><br/>Shared cap: {h.cap.before??'—'} → {h.cap.after}</>}{h.scope&&<><br/>Approved/requested scope: {h.scope}</>}</p>)}</details></>,
   <>{toTicket(r.ticketId)}{may.source&&<Btn label="Verify payment balance" action="refund-source" arg={id} onClick={()=>source(id)}/>}{may.decide&&<Btn label="Review refund decision" action="refund-decide" arg={id} cls="primary" onClick={()=>decide(id)}/>}{may.answer&&<Btn label="Provide refund information" action="refund-answer" arg={id} onClick={()=>answer(id)}/>}
    {may.credit&&<Btn label="Apply existing bank credit" action="refund-credit" arg={id} cls="primary" onClick={()=>credit(id)}/>}{may.attempt&&<Btn label="Record external attempt" action="refund-attempt-new" arg={id} cls="primary" onClick={()=>attempt(id)}/>}
    {may.revise&&<Btn label={r.reverify?'Reverify original refund':'Review amount / service link'} action="refund-revise" arg={id} onClick={()=>ask(r.ticketId,id)}/>}</>);
 });

 const newRefund=()=>modal('Choose ticket for refund',<ChooseRefund next={ask}/>);
 const ask=(id,previous)=>load(`/tickets/${idIn(id)}/refund-form${previous?'?previous='+encodeURIComponent(previous):''}`,f=>{
  if(f.open)return refund(f.open);
  if(!f.mine)return ticket(id,'takeover');
  modal(previous?'Review refund amount / service link':f.ledger?'Add ticket allocation to this order':'Request refund authorisation',<RefundForm id={id} f={f} submit={async(body,on)=>{const done=await save(previous?`/refunds/${previous}/revisions`:`/tickets/${id}/refunds`,body,on.key);await after(done.id,on,'Submitted for a manager decision. No money was sent.');}}/>);
 });

 const source=id=>step(id,'source','Verify payment balance · '+id,f=><EditForm save="Send verified balance to manager" submit={async(v,on)=>{await save(`/refunds/${id}/payment-source`,{version:f.version,goods:Number(v.goods),shipping:Number(v.shipping),proof:v.proof},on.key);await after(id,on);}}>
  <Note>{f.order} · {f.currency}. Verify the captured amount after tax, discounts and all prior external credits. Do not deduct refunds already tracked in this ledger twice. Enter the maximum for this ledger, including its existing payments. A different manager must check the evidence.</Note>
  <Field label="Eligible goods and tax" name="goods" min="0" {...amount}/><Field label="Eligible shipping" name="shipping" min="0" value={0} {...amount}/><Area label="Payment reference and prior refund evidence" name="proof" required maxLength={4000}/></EditForm>);

 const decide=id=>step(id,'decide','Decide refund allocation · '+id,f=><EditForm save="Record manager decision" submit={async(v,on)=>{await save(`/refunds/${id}/decision`,{token:f.token,decision:v.decision,note:v.note,checkedBalance:!!v.checkedBalance,earlyApproved:!!v.earlyApproved},on.key);await after(id,on);}}>
  <Panel r={f}/><Note>{f.ticketId} · {f.order} · {f.currency} {f.balance.total} for this ticket<br/>Goods {f.goods} + shipping {f.shipping}. {f.reason}<br/>Linked service: {f.requestId||'Ticket / order only'} · revision {f.requestRevision||'—'}<br/>Current shared order cap: {f.ledger.total}. Proposed shared cap after approval: <strong>{f.proposedOrderCap}</strong>.<br/>
   Already paid across this order: {f.ledger.paid}; reserved: {f.ledger.reserved}.<br/>Evidence: {f.evidence}<br/>Approve this exact ticket allocation, service scope and shared cap. No payment will be sent.</Note>
  <Select label="Decision" name="decision" options={['Approve','Reject','Need information']}/><Area label="Decision note or question" name="note" required maxLength={4000}/>
  {f.checksBalance&&<label className="wide check"><input name="checkedBalance" type="checkbox"/>I independently checked the payment, currency, prior refunds and ceiling.</label>}{f.early&&<label className="wide check"><input name="earlyApproved" type="checkbox"/>I independently approve early payment for the stated items, quantities, reason and amount.</label>}</EditForm>);

 const answer=id=>step(id,'answer','Provide refund information',f=><EditForm save="Resubmit unchanged amount" submit={async(v,on)=>{await save(`/refunds/${id}/answer`,{version:f.version,note:v.note},on.key);await after(id,on);}}><Note>{f.decisionNote}</Note><Area label="Answer and evidence" name="note" required maxLength={4000}/></EditForm>);

 const credit=id=>step(id,'credit','Apply an existing bank credit',f=><CreditForm f={f} submit={async(v,on)=>{await save(`/refunds/${id}/bank-credits`,{version:f.version,disputeId:v.disputeId,amount:Number(v.amount),proof:v.proof},on.key);await after(id,on,'Existing bank credit recorded. No money was transferred.');}}/>);

 const attempt=(id,aid)=>step(id,aid?'result':'attempt',aid?'Record provider result · '+aid:'Record a distinct external attempt',f=>{
  const a=aid&&f.attempts.find(x=>x.id===aid);
  if(aid&&!a)return <p>This attempt already has a final provider result. Open the refund again to review it.</p>;
  return <EditForm save="Record provider result" submit={async(v,on)=>{
    const body={version:f.version,result:v.result,reference:v.reference,proof:v.proof,occurredAt:v.occurredAt||'',ownerId:v.ownerId||'',due:v.due};
    const done=await save(`/refunds/${id}/attempts${a?`/${aid}/result`:''}`,a?{...body,conflictChecked:!!v.conflictChecked}:{...body,amount:Number(v.amount)},on.key);await after(id,on,done.waiting?'Evidence received. Amount remains reserved.':'External result recorded. No money was transferred.');}}>
   <Note warn>{f.id} · {f.order} · {f.currency}. Allocation available: {f.balance.available}; shared order available: {f.ledger.available}; shared reserved: {f.ledger.reserved}. {a&&f.issue?'Source unavailable or changed. Store evidence against this reference. The amount remains reserved during an outage.':a?'Reconcile this same attempt and its original amount; do not create another payment. This remains available if the service request changed.':'Record only a payment attempted externally after approval. Refer older evidence to Finance for reconciliation. This form does not send money.'}</Note>
   {a?<div className="wide">Attempt {a.id} · {f.currency} {a.amount} · Current result {a.result}</div>:<Field label="External attempt amount for this ticket" name="amount" min="0.01" value={Math.min(f.balance.available,f.ledger.available)} {...amount}/>}
   <Select label="Verified provider outcome" name="result" options={f.outcomes} value={a?.result||'Outcome unknown'}/><Field label={a?'Provider reference (optional if unavailable)':'External attempt reference'} name="reference" value={a?.reference} required={!a} maxLength={200}/><Field label="Provider event time (IST, blank for now)" name="occurredAt" type="datetime-local" step="any"/>
   <Area label="Evidence / verification note" name="proof" required maxLength={4000}/>{a?.waiting&&<label className="wide check"><input name="conflictChecked" type="checkbox"/>Where results differ, I investigated and confirmed the final provider outcome.</label>}
   <Select label="Reconciliation owner" name="ownerId" id="refund-result-owner" options={people(f.owners)} value={f.ownerId}/><Field label="Next reconciliation (IST)" name="due" type="datetime-local" value={f.due} required/></EditForm>;
 });

 const dispute=id=>load('/disputes/'+idIn(id),d=>{
  if(d.may.update)return modal('Dispute evidence · '+id,<DisputeForm d={d} submit={async(v,{key,at})=>{
    const n=x=>x?Number(x):null;await save(`/disputes/${id}/updates`,{version:d.form.version,...v,allowRevision:!!v.allowRevision,bankCredit:n(v.bankCredit),capturedAmount:n(v.capturedAmount)},key);at.close();await refresh();toast('External evidence recorded. No bank submission was made here.');}}/>);
  modal(d.closed?'Dispute outcome · '+id:'Dispute · '+id,<><DisputeFacts d={d}/>{d.closed&&<p>{d.notice?'Customer update recorded: '+d.notice:'Customer update still required. Open the ticket and record Customer update sent against this dispute follow-up.'}</p>}{!d.closed&&d.ticketClosed&&<div className="callout warn spaced">Reopen the ticket before recording provider evidence.</div>}<DisputeHistory d={d}/></>,toTicket(d.ticketId,'primary'));
 });
 const newDispute=()=>load('/dispute-tickets',f=>f.rows.length?modal('Register a customer dispute',<NewDisputeForm f={f} submit={async(id,v,{key,at})=>{
   const d=await save(`/tickets/${id}/disputes`,v,key),here=at.here();at.close();await refresh();if(here){navigate('/logistics/disputes');await dispute(d.id);}else toast('Dispute registered · '+d.id);}}/>):toast('No eligible active ticket. Ask CS to create or reopen the customer ticket first.'));

 const verify=id=>load('/payment-checks/'+idIn(id),f=>modal('Verify payment · '+id,<VerifyForm f={f} submit={async(v,{key,at})=>{
   const done=await save(`/payment-checks/${id}/verification`,{version:f.version,ticketVersion:f.ticketVersion,...v,confirmed:!!v.confirmed,amount:v.amount?Number(v.amount):null},key),here=at.here();at.close();await refresh();
   if(done.disputeId&&here)await dispute(done.disputeId);else toast(done.disputeId?'Payment verified · '+done.disputeId:'No dispute recorded. The verification hold is cleared. Other approvals remain in place.');}}/>));
 return {refund,newRefund,dispute,newDispute,verify};
}
