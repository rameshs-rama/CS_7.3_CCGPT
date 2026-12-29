// My work: the start of a shift. Every count opens the full list behind it; looking never takes work over.
import {useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {get} from '../lib/api.js';
import {fmt} from '../lib/format.js';
import {useFollowups} from '../followups.jsx';
import {useMe} from '../session.jsx';
import {TicketRows} from '../tickets.jsx';
import {Badge,Btn,Card,Denied,Head,Tabs} from '../ui.jsx';

const TEAM='All team tickets',OWN='Tickets assigned to me',DAY=new Intl.DateTimeFormat('en-IN',{dateStyle:'full',timeZone:'Asia/Kolkata'});

export default function MyWork(){
 return useMe().grants.includes('read')?<Work/>:<Denied title="Shared workspace"/>;
}

function Work(){
 const me=useMe(),client=useQueryClient(),navigate=useNavigate(),follow=useFollowups(),[tab,setTab]=useState(TEAM),mine=tab===OWN;
 // Both tabs arrive together: changing tab asks the server nothing, and a failed refresh leaves the page as it was.
 const {data,error,refetch,isFetching}=useQuery({queryKey:['work'],queryFn:()=>get('/work',undefined,!!client.getQueryData(['work'])),refetchInterval:30000}),list=data&&(mine?data.own:data.team);
 const tasks=view=>navigate('/tasks?view='+view);
 const tile=(label,count,action,arg,help,onClick)=><button type="button" className="stat" data-act={action} data-arg={arg} onClick={onClick}><span>{label}</span><strong>{count}</strong><span className="meta">{help} →</span></button>;
 return <><Head title="My work today" sub={(data?DAY.format(new Date(data.now))+' · ':'')+'Shared team workspace'}><Btn label="Email inbox" action="v7-go" arg="inbox" cls="primary" onClick={()=>navigate('/inbox')}/>{me.grants.includes('work')&&<Btn label="+ New query" action="new" onClick={()=>navigate('/new?apart=1')}/>}</Head>
  {error&&<div className="callout error" role="alert">{error.message} <Btn label="Try again" action="work-retry" cls="small" aria-disabled={isFetching} onClick={()=>refetch()}/></div>}
  {data?<>
   {data.notices.length>0&&<div className="callout spaced"><strong>Work handovers</strong>{data.notices.map(n=><div key={n.ticketId}><Btn label={n.ticketId} action="ticket" arg={n.ticketId} cls="link" onClick={()=>navigate('/tickets/'+n.ticketId)}/> · {n.text} · {n.worker||'No active worker'}</div>)}</div>}
   <div className="grid stats work-stats">
    {tile('Open team tickets',data.team.total,'open-team','','All executives can see the queue',()=>navigate('/tickets?open=1'))}
    {tile('My next actions',data.counts.Mine,'task-view','Mine','Across all ticket owners',()=>tasks('Mine'))}
    {tile('Overdue follow-ups',data.counts.Overdue,'task-view','Overdue','Open tasks past their deadline',()=>tasks('Overdue'))}
    {tile('Pending decisions',data.counts.Decisions,'task-view','Decisions','Awaiting an eligible approver',()=>tasks('Decisions'))}
    {tile('Rejected — action needed',data.counts.Rejected,'task-view','Rejected','Customer update still outstanding',()=>tasks('Rejected'))}</div>
   <div className="toolbar"><Tabs items={[TEAM,OWN]} current={tab} action="work-tab" onChange={setTab}/><Btn label="All follow-ups" action="task-view" arg="Open" onClick={()=>tasks('Open')}/></div>
   <div className="columns"><section className="card"><div className="card-head"><h2>Continue the conversation</h2><Btn label="View matching tickets →" action="dashboard-all" cls="quiet small" onClick={()=>navigate('/tickets?open=1'+(mine?'&owner='+me.id:''))}/></div>
     <TicketRows rows={list.rows}/><div className="table-footer"><span role="status">{list.total} matching tickets · Showing up to 6</span></div></section>
    <Card title="My upcoming actions">{data.tasks.length?data.tasks.map(t=><div key={t.id} className="queue-item"><strong>{t.title}</strong><p>{t.ticketId||'Unmatched parcel'} · {fmt(t.dueAt)}</p><Badge>{t.overdue?'Overdue':'Upcoming'}</Badge> <Btn label="Open action" action="task-open" arg={t.id} cls="small" onClick={()=>follow.open(t.id)}/></div>):<p>No open actions assigned to you.</p>}</Card></div>
  </>:!error&&<p role="status">Loading…</p>}</>;
}
