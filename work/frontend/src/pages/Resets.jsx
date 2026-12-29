import {useQuery,useQueryClient} from '@tanstack/react-query';
import {get,post,reload} from '../lib/api.js';
import {fmt} from '../lib/format.js';
import {useMe} from '../session.jsx';
import {Badge,Btn,Denied,EditForm,Field,Head,Table,useDialogs} from '../ui.jsx';

export default function Resets(){
 const me=useMe();
 const client=useQueryClient();
 const {modal,close,toast,opening}=useDialogs();
 const allowed=me.grants.includes('accounts');
 const {data,error}=useQuery({queryKey:['resets'],queryFn:()=>get('/admin/resets'),enabled:allowed});
 if(!allowed)return <Denied title="User Profile Requests"/>;
 const refresh=()=>reload(client);
 const load=async id=>{
  const r=(await get('/admin/resets')).resets.find(x=>x.id===id);
  let reason;
  if(r?.own&&!r.complete){try{await post(`/admin/resets/${id}/review`);}catch(e){reason=e.message;}refresh();} // the attempt is logged
  return {r,reason};
 };
 const open=id=>opening(()=>load(id),({r,reason})=>{
  if(!r)return;
  const facts=<><p>{r.email} · {r.status}</p>{r.origin&&<div className="callout warn spaced">Requested from the signed-out page. Anyone can enter this email there, so confirm the request with the staff member first.</div>}</>;
  if(r.complete)return modal('Decision · '+r.id,<>{facts}<div className="callout">{r.message}</div>{r.history.length>0&&<ul>{r.history.map((h,i)=><li key={i}>{fmt(h.at)} · {h.actorId} · {h.action||h.status}{h.evidence?' · '+h.evidence:''}</li>)}</ul>}</>,<Btn label="Close" action="close" onClick={close}/>);
  if(r.own)return modal('Review '+r.id,<p className="callout warn">{reason} The request remains unchanged. This attempt is logged.</p>,<Btn label="Close" action="close" onClick={close}/>);
  modal('Review '+r.id,<>{facts}<div className="callout">{r.message}</div>
   <EditForm save={r.eligible?'Record verified reset request':'Mark reviewed'} submit={async(v,{key,at})=>{const done=await post(`/admin/resets/${id}/review`,{evidence:v.evidence||''},key);at.close();await refresh();toast(done.undelivered?'Review recorded, but the reset link could not be stored. Ask the staff member to send a new request.':done.changed?'Review recorded. No reset link was sent.':'This review has already been recorded. Submit a fresh request.');}}>
    <div className="wide"><Field label="How was identity checked? (optional)" name="evidence" maxLength={500}/></div></EditForm></>);
 }).catch(e=>toast(e.message));
 return <><Head title="User Profile Requests" sub="Legacy password-reset queue · Invitation and reset results remain explicit."/>
  {error&&<div className="callout error" role="alert">{error.message}</div>}
  {data&&<Table headers={['Request','Account','State','Action']}>{data.resets.map(r=><tr key={r.id}><td>{r.id}</td><td>{r.email}</td><td><Badge>{r.status}</Badge>{r.origin&&<span className="sub">{r.origin}</span>}</td><td><Btn label={r.complete?'View decision':'Review reset'} action="reset-account" arg={r.id} cls="small" onClick={()=>open(r.id)}/></td></tr>)}</Table>}
  <div className="callout spaced">A different staff member with account review permission must check each request. Reissuing a request expires earlier pending requests. A verified reset creates a one-use link that is held locally; no email is sent and the reviewer never sees the link.</div></>;
}
