import {useNavigate,useParams,useSearchParams} from 'react-router-dom';
import {keepPreviousData,useQuery} from '@tanstack/react-query';
import {get} from '../lib/api.js';
import {fmt} from '../lib/format.js';
import {useCorrections} from '../corrections.jsx';
import {useService} from '../requests.jsx';
import {useMe} from '../session.jsx';
import {Badge,Btn,Denied,Head,SearchBox,Table,Tabs,useKept} from '../ui.jsx';

const TABS={services:'Service approvals',waivers:'Return waivers',corrections:'Protected corrections'};

// One search and one page of rows. A ticket's own list starts with an empty search, so an earlier one cannot hide it. The page number starts again whenever the search changes.
function Queue({name,ticket,Row}){
 const own=name+ticket,[q,setQ]=useKept(own,''),[page,setPage]=useKept(own+'-page',1);
 const {data,error,isPlaceholderData:changing}=useQuery({queryKey:[name,q,ticket,page],queryFn:()=>get('/'+name,{q,ticket,page}),placeholderData:keepPreviousData});
 return <><div className="toolbar"><SearchBox id="queue-search" aria-label="Search this section" placeholder="Search customer email, phone, ticket or any record attribute..." value={q} onChange={v=>{setPage(1);setQ(v);}}/></div>
  {error&&<div className="callout error" role="alert">{error.message}</div>}{!data&&!error&&<p role="status">Loading…</p>}
  {data&&<Row rows={data.rows}/>}
  {data?.pages>1&&<div className="table-footer"><span role="status">{data.total} matching records · Page {data.page} of {data.pages}</span><div className="actions"><button type="button" data-act="queue-prev" disabled={changing||data.page===1} onClick={()=>setPage(data.page-1)}>Previous</button><button type="button" data-act="queue-next" disabled={changing||data.page>=data.pages} onClick={()=>setPage(data.page+1)}>Next</button></div></div>}</>;
}

function Services({rows}){
 const {open}=useService(),navigate=useNavigate();
 return <Table headers={['Request / ticket','Action / scope','Decision state','Next owner','Review']}>{rows.map(r=><tr key={r.id}>
  <td><strong>{r.kind} approval · Revision {r.revision}</strong><span className="sub">Approval request {r.id}</span><span className="sub"><Btn label={r.ticketId} action="ticket" arg={r.ticketId} cls="link" onClick={()=>navigate('/tickets/'+r.ticketId)}/></span></td>
  <td>{r.kind}<span className="sub">{r.noReturn?'No items expected back':(r.kind==='Replacement'?'Return: ':'')+r.items}</span>{r.kind==='Replacement'&&<span className="sub">Dispatch: {r.dispatch}</span>}</td>
  <td><Badge>{r.status}</Badge><span className="sub">{r.path}</span></td><td>{r.owner}<span className="sub">{fmt(r.due)}</span></td><td><Btn label="Open request" action="approval" arg={r.id} cls="small" onClick={()=>open(r.id)}/></td></tr>)}</Table>;
}

function Waivers({rows}){
 const {waiver}=useService(),navigate=useNavigate();
 return <Table headers={['Waiver / RMA','Ticket / scope','State','Next owner / due','Action']}>{rows.map(w=><tr key={w.id}><td>{w.id}<span className="sub">{w.rma}</span></td>
  <td><Btn label={w.ticketId} action="ticket" arg={w.ticketId} cls="link" onClick={()=>navigate('/tickets/'+w.ticketId)}/><span className="sub">{w.items}</span></td>
  <td><Badge>{w.status}</Badge>{w.status==='Approved'&&<span className="sub">{w.notified?'Customer update recorded':'Customer update pending'}</span>}</td>
  <td>{w.open?<>{w.owner}<span className="sub">{fmt(w.due)}</span></>:'No open waiver action'}</td><td><Btn label="Review waiver" action="waiver" arg={w.id} cls="small" onClick={()=>waiver(w.id)}/></td></tr>)}</Table>;
}

function Corrections(){
 const [q,setQ]=useKept('corrections','');
 const {data,error}=useQuery({queryKey:['corrections',q],queryFn:()=>get('/corrections',{q}),placeholderData:keepPreviousData});
 const {review}=useCorrections();
 return <><div className="toolbar"><SearchBox id="queue-search" aria-label="Search this section" placeholder="Search customer email, phone, ticket or any record attribute..." value={q} onChange={setQ}/></div>
  {error&&<div className="callout error" role="alert">{error.message}</div>}
  {data&&<Table headers={['Request','Customer / reason','Status','Action']}>{data.rows.map(r=><tr key={r.id}><td>{r.id}<span className="sub">{r.name} · {r.requestedBy}</span></td><td>{r.customer}<span className="sub">{r.reason}</span></td>
   <td><Badge>{r.status}</Badge><span className="sub">{r.waiting?r.reviewers.join(', ')||'Escalated · reviewer needed':r.actor}</span></td><td><Btn label="Review correction" action="correction-review" arg={r.id} cls="small" onClick={()=>review(r.id)}/></td></tr>)}</Table>}</>;
}

export default function Requests(){
 const {tab='services'}=useParams(),[params]=useSearchParams(),navigate=useNavigate(),ticket=params.get('ticket')||'';
 const slug=TABS[tab]?tab:'services',focus=ticket&&'?ticket='+encodeURIComponent(ticket);
 if(!useMe().grants.includes('read'))return <Denied title="Ticket Requests"/>;
 return <><Head title="Ticket Requests" sub="Protected corrections and service approvals keep separate decision records.">{focus&&<Btn label="Show all requests" action="requests" onClick={()=>navigate('/requests/'+slug)}/>}</Head>
  <div className="toolbar"><Tabs items={Object.values(TABS)} current={TABS[slug]} onChange={v=>navigate('/requests/'+Object.keys(TABS).find(k=>TABS[k]===v)+focus)}/></div>
  {slug==='corrections'?<Corrections/>:slug==='waivers'?<Queue key={'waivers'+ticket} name="waivers" ticket={ticket} Row={Waivers}/>:<Queue key={'requests'+ticket} name="requests" ticket={ticket} Row={Services}/>}</>;
}
