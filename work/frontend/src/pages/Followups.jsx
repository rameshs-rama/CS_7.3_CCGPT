// Follow-ups: every promise in one shared list. Each row is one task with its own owner and deadline.
import {useState} from 'react';
import {useLocation,useNavigate} from 'react-router-dom';
import {keepPreviousData,useQuery} from '@tanstack/react-query';
import {get} from '../lib/api.js';
import {TaskRows,people} from '../followups.jsx';
import {useExport} from '../exports.jsx';
import {useMe} from '../session.jsx';
import {Btn,Denied,Head,SearchBox,Tabs,useKept} from '../ui.jsx';

const VIEWS=['Open','Mine','Overdue','Decisions','Rejected','History'],MISSED='Missed in period',SCOPE=['queryTypeId','parentId','childId','productId','channel','country']; // a report's own filters stay on the list opened from it

export default function Followups(){
 return useMe().grants.includes('read')?<List/>:<Denied title="Follow-ups"/>;
}

function List(){
 const here=useLocation(),navigate=useNavigate(),save=useExport(),[kept,setKept]=useKept('tasks','');
 // The address holds the filters. The plain menu link returns to the ones last used.
 const [read,setRead]=useState('');
 if(here.search!==read){setRead(here.search);if(here.search)setKept(here.search);}
 const params=new URLSearchParams(here.search||kept),view=params.get('view')||'Open';
 const [box,setBox]=useState({at:here.key,n:0});
 if(here.key!==box.at)setBox({at:here.key,n:box.n+(here.state?.typed?0:1)});
 const chosen=from=>{const at=k=>from.get(k)||'';return {view:at('view')||'Open',q:at('q'),owner:at('owner'),source:at('source'),page:at('page'),start:at('from'),end:at('to'),missed_owner:at('by'),missed_source:at('kind'),...Object.fromEntries(SCOPE.map(k=>[k,at(k)]))};},filter=chosen(params);
 const {data,error,isPlaceholderData:changing}=useQuery({queryKey:['tasks',filter],queryFn:()=>get('/tasks',filter),placeholderData:keepPreviousData});
 // Kept at once: a tap on a ticket straight after typing leaves before this page is drawn again.
 const to=(next,typed)=>{setKept('?'+next);navigate('/tasks?'+next,{replace:true,state:{typed}});};
 const set=(v,typed)=>{const next=new URLSearchParams(window.location.search||kept);if(v.page&&(changing||(next.get('q')||'')!==filter.q))return;next.set('view',view);next.delete('page');for(const [k,x] of Object.entries(v))if(x)next.set(k,x);else next.delete(k);to(next,typed);};
 // The file follows the address, which already holds a search typed a moment ago, also before the list has caught up.
 return <><Head title="Follow-ups" sub="One task record connects the ticket, service action, reminders and reporting.">{data?.mayExport&&<Btn label="Export matching tasks" action="tasks-export" onClick={()=>save('/exports/follow-ups',{params:{...chosen(new URLSearchParams(window.location.search||kept)),page:''}})}/>}</Head>
  <div className="toolbar"><Tabs items={VIEWS} current={view} action="task-view" onChange={v=>to(new URLSearchParams({view:v}))}/></div>
  <div className="toolbar"><SearchBox key={box.n} id="task-search" aria-label="Search follow-ups" placeholder="Search ticket, email, phone, task, action or reference..." value={filter.q} onChange={q=>set({q},true)}/>
   <select id="task-owner" aria-label="Filter task owner" value={filter.owner} onChange={e=>set({owner:e.target.value})}><option value="">All responsible people</option>{people(data?.people||[]).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select>
   <select id="task-source" aria-label="Filter task type" value={filter.source} onChange={e=>set({source:e.target.value})}><option value="">All</option>{(data?.sources||[filter.source].filter(Boolean)).map(s=><option key={s}>{s}</option>)}</select></div>
  {view===MISSED&&data?.period&&<div className="callout">First missed deadline: {data.period.from} to {data.period.to} · {data.period.owner}{data.period.scope&&' · '+data.period.scope} · Task dates, independent of ticket creation date.</div>}
  {error&&<div className="callout error" role="alert">{error.message}</div>}
  {data?<section className="card spaced"><TaskRows rows={data.rows}/><div className="table-footer"><span role="status">{data.total} matching tasks · Page {data.page} of {data.pages}</span>
   <div className="actions"><button type="button" data-act="task-prev" disabled={data.page===1} onClick={()=>set({page:data.page-1})}>Previous</button><button type="button" data-act="task-next" disabled={data.page>=data.pages} onClick={()=>set({page:data.page+1})}>Next</button></div></div></section>:!error&&<p role="status">Loading…</p>}
  <p className="field-hint">Reminders are checked every 30 seconds while the desk is open. Background tabs may show them late.</p></>;
}
