import {useNavigate,useParams,useSearchParams} from 'react-router-dom';
import {keepPreviousData,useQuery} from '@tanstack/react-query';
import {get} from '../lib/api.js';
import {fmt} from '../lib/format.js';
import {useCorrections} from '../corrections.jsx';
import {Queue,Waivers} from '../queues.jsx';
import {useService} from '../requests.jsx';
import {useMe} from '../session.jsx';
import {Badge,Btn,Denied,Head,SearchBox,Table,Tabs,useKept} from '../ui.jsx';

const TABS={services:'Service approvals',waivers:'Return waivers',corrections:'Protected corrections'};

function Services({rows}){
 const {open}=useService(),navigate=useNavigate();
 return <Table headers={['Request / ticket','Action / scope','Decision state','Next owner','Review']}>{rows.map(r=><tr key={r.id}>
  <td><strong>{r.kind} approval · Revision {r.revision}</strong><span className="sub">Approval request {r.id}</span><span className="sub"><Btn label={r.ticketId} action="ticket" arg={r.ticketId} cls="link" onClick={()=>navigate('/tickets/'+r.ticketId)}/></span></td>
  <td>{r.kind}<span className="sub">{r.noReturn?'No items expected back':(r.kind==='Replacement'?'Return: ':'')+r.items}</span>{r.kind==='Replacement'&&<span className="sub">Dispatch: {r.dispatch}</span>}</td>
  <td><Badge>{r.status}</Badge><span className="sub">{r.path}</span></td><td>{r.owner}<span className="sub">{fmt(r.due)}</span></td><td><Btn label="Open request" action="approval" arg={r.id} cls="small" onClick={()=>open(r.id)}/></td></tr>)}</Table>;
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
