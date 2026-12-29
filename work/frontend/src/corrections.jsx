// Protected corrections (MD-12): proposing, reviewing and merging. The current value stays in effect until a different person approves.
import {useNavigate} from 'react-router-dom';
import {useQueryClient} from '@tanstack/react-query';
import {get,post} from './lib/api.js';
import {fmt} from './lib/format.js';
import {useMe} from './session.jsx';
import {Area,Btn,EditForm,Field,Select,useDialogs} from './ui.jsx';

const KINDS={
 email:['Customer email','Previous addresses remain in history and cannot be used for a reply.'],
 phone:['Identity phone','Use the international number with the country code. Earlier details stay in the change history.'],
 financial:['Refund identity reference','Use a demo reference only. Never enter account, card or payment details. A separate Finance verification is required. No payment will be initiated.'],
};
const Note=({children,warn})=><div className={'wide callout'+(warn?' warn':'')}>{children}</div>;

export function useCorrections(){
 const {modal,close,toast}=useDialogs();
 const client=useQueryClient(),navigate=useNavigate(),me=useMe();
 const submit=async(body,key)=>{
  const done=await post('/corrections',body,key);
  close();await client.invalidateQueries();navigate('/requests/corrections');
  toast(done.referred?'Correction requested. Current values stay in effect.':'Pending. Super Admin must assign another qualified reviewer.');
 };
 // Always start from the stored record, so the form carries its current version.
 const current=async id=>{try{return await get('/customers/'+id);}catch(e){toast(e.message);return null;}};

 const request=async(id,field='email')=>{
  const c=await current(id);if(!c)return;
  const [name,message]=KINDS[field];
  modal('Request a protected correction',<EditForm save="Submit correction" submit={(v,{key})=>submit({field,customerId:id,after:v[field],source:v.source,reason:v.reason,baseVersion:c.version},key)}>
   <Note>{c.name} · {name}<br/>{message}<br/>Another eligible person must approve this change.</Note>
   {field==='email'?<Field label="Proposed email" name="email" type="email" value={c.email} required maxLength={254}/>:field==='phone'?<Field label="Proposed international phone" name="phone" type="tel" value={c.phone} required maxLength={40}/>:<Field label="Synthetic reference e.g. REF-DEMO-1" name="financial" required maxLength={64} autoComplete="off"/>}
   <Select label="Evidence source" name="source" options={['Customer confirmation','Verified order','Case history','Finance reconciliation']}/>
   <Area label="Reason and evidence reference" name="reason" required maxLength={2000}/></EditForm>);
 };
 const merge=async(id,otherId,undo=false)=>{
  const [c,other]=await Promise.all([current(id),current(otherId)]);if(!c||!other)return;
  modal(undo?'Separate merged histories':'Propose a verified merge',<EditForm save="Request independent review" submit={(v,{key})=>submit({field:undo?'undoMerge':'merge',customerId:id,otherId,source:v.source,reason:v.reason,baseVersion:c.version,survivorConfirmed:!!v.survivorConfirmed},key)}>
   <Note>Surviving customer · {c.name} ({c.id})<br/>Other record · {other.name} ({other.id})<br/>{undo?'Restore separate history views. Preserve the original ticket, payment and order links.':'Show the two histories together under the survivor. Preserve all original IDs, payments and order links for reversal.'}</Note>
   <Select label="Evidence source" name="source" options={['Verified purchase and identity','Independent customer confirmation']}/>
   <Area label="Independent evidence and reason" name="reason" required maxLength={2000}/>
   <label className="wide check"><input type="checkbox" required name="survivorConfirmed"/>I verified the two records, survivor and transfer plan independently of the shared contact details.</label></EditForm>);
 };
 const duplicates=async id=>{
  let rows;
  try{rows=(await get(`/customers/${id}/duplicates`)).rows;}catch(e){return toast(e.message);}
  let sent=false;
  const separate=async()=>{if(sent)return;sent=true;try{await post(`/customers/${id}/keep-separate`);close();await client.invalidateQueries();toast('Review recorded. Customer records remain separate.');}catch(e){sent=false;toast(e.message);}};
  modal('Review possible duplicates',<><div className="callout warn">A shared email or phone alone cannot justify a merge. Keep different household members separate.</div>
   {rows.length?rows.map(x=><div key={x.id} className="queue-item"><h3>{x.name} · {x.id}</h3><p>{x.email}</p><Btn label="Open separate history" action="customer" arg={x.id} onClick={()=>{close();navigate('/customers/'+x.id);}}/> <Btn label="Review merge evidence" action="merge-request" arg={id+'|'+x.id} onClick={()=>merge(id,x.id)}/></div>):<p>No contact matches found for this customer.</p>}</>,
   <Btn label="Keep records separate" action="merge-separate" arg={id} cls="primary" onClick={separate}/>);
 };
 const review=async id=>{
  let r;
  try{r=await get('/corrections/'+id);}catch(e){return toast(e.message);}
  const details=<Note>{r.customer} · {r.name} · {r.status}<br/>Requested by {r.requestedBy} · {r.source}<br/>Current at submission · {r.before||'None'}<br/>Proposed · {r.after}<br/>Reason · {r.reason}{r.plan&&<><br/>Plan · {r.plan}</>}{r.needsFinance&&<><br/>Independent Finance verification required</>}</Note>;
  const history=<details className="wide"><summary>Review history</summary>{r.history.map((h,i)=><div key={i}>{h.actor} · {h.action} · {h.note} · {fmt(h.at)}</div>)}</details>;
  if(!r.waiting)return modal('Review '+id,<>{details}{history}</>);
  modal('Review '+id,<EditForm save="Record correction decision" submit={async(v,{key})=>{
    const done=await post(`/corrections/${id}/decision`,{...v,stage:r.status,reviewedById:me.id},key);
    close();await client.invalidateQueries();toast(done.status==='Finance verification'?'Awaiting a separate Finance check. No identity change yet.':'Correction decision recorded.');}}>
   {details}<Note warn={!r.mayDecide}>{r.reviewers.length?'Eligible independent reviewers · '+r.reviewers.join(', '):'Escalated. Ask Super Admin to assign a separate eligible reviewer.'}{r.own&&<><br/>You requested this change and cannot review it.</>}</Note>{history}
   <Select label="Decision" name="result" options={['Approve','Reject']}/><Area label="Decision note" name="note" required maxLength={2000}/></EditForm>);
 };
 return {request,merge,duplicates,review};
}
