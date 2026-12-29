// The Reminders button and its panel. One alert is announced once per person, however many tabs are open.
import {useCallback,useEffect,useRef} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {api,get} from './lib/api.js';
import {fmt} from './lib/format.js';
import {Note,useFollowups} from './followups.jsx';
import {useSession} from './session.jsx';
import {Badge,Btn,EditForm,Field,useDialogs,useVisible} from './ui.jsx';

const UNREAD='phoenix-alerts-',waiting=id=>+sessionStorage.getItem(UNREAD+id)||0;

export function Reminders({me}){
 const client=useQueryClient(),seen=useVisible(),{locked}=useSession();
 const {modal,toast,announce,opening}=useDialogs(),follow=useFollowups(),asking=useRef(false);
 const {data,dataUpdatedAt,refetch}=useQuery({queryKey:['reminders',me.id],queryFn:()=>get('/reminders',undefined,true),refetchInterval:30000,refetchOnWindowFocus:true});
 const due=data?.alerts||0;
 const tell=useCallback(n=>{
  sessionStorage.setItem(UNREAD+me.id,n);
  announce(n+' follow-up alert'+(n===1?'':'s')+' due. Open Reminders to review.',()=>sessionStorage.removeItem(UNREAD+me.id));
 },[announce,me.id]);
 useEffect(()=>{
  if(!due||!seen||locked||asking.current)return;
  asking.current=true;
  api('POST','/reminders/alerts',{},{background:true}).then(({alerts:n})=>{
   client.setQueryData(['reminders',me.id],d=>d&&{...d,alerts:0});
   if(n)tell(waiting(me.id)+n);
  }).catch(()=>{}).finally(()=>{asking.current=false;}); // a failed request is made again after the next check
 },[dataUpdatedAt,due,seen,locked,tell,client,me.id]);
 // An alert claimed but not read yet (a save message, a hidden tab, a reload, signing out) is told again to the same person only.
 useEffect(()=>{const n=locked?0:waiting(me.id);if(n)tell(n);return()=>announce(null);},[me.id,locked,tell,announce]);
 const later=t=>modal('Choose reminder time',<EditForm save="Snooze reminder" submit={(v,{key,at})=>follow.remind(t,v.at,{key,at})}>
  <Field label="Remind me at (IST)" name="at" type="datetime-local" value={t.remindDefault} required/><Note>Task due stays {fmt(t.dueAt)}. Overdue work remains visible.</Note></EditForm>);
 const show=()=>opening(refetch,({data:r,error})=>{
  if(error)return toast(error.message);
  modal('My reminders · '+r.rows.length,<>
   {r.team.length>0&&<div className="callout warn"><strong>Manager attention · {r.team.length} overdue follow-ups</strong><p>Automatically raised for your operational scope. Review or hand over the task; agent snoozing does not hide these items.</p>
    {r.team.map(t=><div key={t.id} className="queue-item"><strong>{t.title}</strong><p>{t.ticketId||'Unmatched parcel'} · {fmt(t.dueAt)}</p><Badge>{t.overdue?'Overdue':'Upcoming'}</Badge> <Btn label="Open action" action="task-open" arg={t.id} cls="small" onClick={()=>follow.open(t.id)}/></div>)}</div>}
   <p>One hour before the task deadline, unless snoozed. Snooze does not change the deadline.</p>
   <div className="callout">Reminders are checked every 30 seconds while the desk is open. Background tabs may show them late.</div>
   {r.rows.length?r.rows.map(t=><div key={t.id} className="queue-item"><h3>{t.title}</h3><p>{t.ticketId||t.sourceId} · Task due {fmt(t.dueAt)}</p><Badge>{t.overdue?'Overdue':'Due soon'}</Badge>
    <div className="actions spaced"><Btn label="Open task" action="task-open" arg={t.id} onClick={()=>follow.open(t.id)}/>{t.maySnooze&&<><Btn label="Remind in 15 minutes" action="task-snooze" arg={t.id} onClick={()=>follow.snooze(t)}/><Btn label="Choose reminder time" action="task-snooze-custom" arg={t.id} onClick={()=>later({...t,remindDefault:r.remindDefault})}/></>}</div></div>):<p className="spaced">No reminders are due for you.</p>}</>);
 });
 const team=data?.team.length;
 return <Btn label={`Reminders (${data?data.rows.length:'…'})`+(team?` · Team overdue (${team})`:'')} action="reminders" cls="reminder-button" onClick={show}/>;
}
