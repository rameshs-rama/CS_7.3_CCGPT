// Contacts of an archived market: the notice above every page and the referral shown with a case.
import {useEffect,useRef} from 'react';
import {useNavigate} from 'react-router-dom';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {get,post,reload} from './lib/api.js';
import {fmt} from './lib/format.js';
import {Btn,useDialogs} from './ui.jsx';
import {ARCHIVED} from './conversation.jsx';

export function Referral({t}){
 const {toast,once}=useDialogs(),client=useQueryClient(),{archived,items,mayAcknowledge}=t.referral;
 if(!archived)return null;
 if(!items.length)return <div className="callout warn spaced">Archived market · Use a human reply. Review invitations are paused.</div>;
 const acknowledge=()=>once('referral-'+t.id,async()=>{
  try{await post(`/tickets/${t.id}/referral`,{version:t.version});await reload(client);toast('Referral acknowledged. Review the conversation and next actions.');}
  catch(e){toast(e.message);reload(client);}
 });
 return <div className="callout warn spaced"><strong>{ARCHIVED}</strong><br/>{items.map((i,n)=><div key={n}>{n>0&&<hr/>}{i.status} · {i.source} · {i.subject}<br/>Received {fmt(i.receivedAt)} · Due {fmt(i.dueAt)}<br/>Lead: {i.lead} · Backup: {i.backup}</div>)}
  {mayAcknowledge&&<div className="actions spaced"><Btn label="Acknowledge referral" action="v7-ref-ack" arg={t.id} cls="small" onClick={acknowledge}/></div>}
  <div className="meta">Acknowledgement keeps ticket work, ownership and deadlines intact.</div></div>;
}

export function MarketAlert(){
 const navigate=useNavigate(),{announce}=useDialogs(),known=useRef(null);
 const {data}=useQuery({queryKey:['referrals'],queryFn:()=>get('/inbox/referrals',undefined,true),refetchInterval:20000});
 useEffect(()=>{
  if(!data)return;
  if(known.current!==null&&data.escalated>known.current)announce('Archived contact past due. Backup alerted in the referral queue.',()=>{});
  known.current=data.escalated;
 },[data,announce]);
 if(!data?.pending)return null;
 return <div id="market-alert" className="callout warn spaced" role="status"><strong>{ARCHIVED} · {data.pending} pending{data.escalated>0&&` · ${data.escalated} escalated`}</strong> <Btn label="View referrals" action="v7-referrals" cls="small" onClick={()=>navigate('/inbox?view='+encodeURIComponent(ARCHIVED))}/></div>;
}
