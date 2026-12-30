// Review requests: every invitation, what holds it, and the closed tickets one could be prepared for.
import {useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {keepPreviousData,useQuery} from '@tanstack/react-query';
import {get} from '../lib/api.js';
import {fmt} from '../lib/format.js';
import {stateOf,useReviews} from '../reviews.jsx';
import {useMe} from '../session.jsx';
import {Badge,Btn,Card,Denied,Head,SearchBox,Table,useKept} from '../ui.jsx';

export default function Reviews(){
 return useMe().grants.includes('read')?<List/>:<Denied title="Review requests"/>;
}

function Summary({s}){
 return s.checks||s.holds||s.skipped?<div className={'callout spaced'+(s.checks?' warn':'')} id="review-summary" style={{marginBottom:20}}><strong>{s.checks} opt-out checks · {s.holds} on hold · {s.skipped} skipped</strong>{s.reasons.map(x=><span key={x.reason}><br/>{x.count} · {x.reason}</span>)}<br/>Optional review work never prevents service closure.</div>:null;
}

function List(){
 const navigate=useNavigate(),reviews=useReviews(),[q,setQ]=useKept('review-search',''),[page,setPage]=useState(1);
 const {data,error,isPlaceholderData:changing}=useQuery({queryKey:['reviews',q,page],queryFn:()=>get('/reviews',{q,page}),placeholderData:keepPreviousData});
 const ticket=id=>navigate('/tickets/'+id);
 return <><Head title="Review requests" sub="Optional feedback after resolution. Store experience and product reviews have different routes.">{data?.sample&&<Btn label="Try resolved enquiry" action="ticket" arg={data.sample} cls="primary" onClick={()=>ticket(data.sample)}/>}</Head>
  <div className="v7-scope"><strong>Phoenix Gravity</strong><span>USA · UK · France</span><span>RAMA domestic excluded</span><span className="badge amber">Demonstration · no live connections</span></div>
  <div className="toolbar"><SearchBox id="v7-review-search" aria-label="Search resolved tickets" placeholder="Search ticket, customer email or issue..." maxLength={200} value={q} onChange={setQ}/></div>
  {error&&<div className="callout error" role="alert">{error.message}</div>}{!data&&!error&&<p role="status">Loading…</p>}
  {data&&<><Summary s={data.summary}/>
   <Card title="Request activity"><Table headers={['Ticket / store','Type / channel','State','Action']}>{data.rows.map(r=><tr key={r.id} data-review={r.id}><td><Btn label={r.ticketId} action="ticket" arg={r.ticketId} cls="link" onClick={()=>ticket(r.ticketId)}/><span className="sub">{r.store}</span></td><td>{r.type}<span className="sub">{r.channel}</span></td>
     <td><Badge>{stateOf(r)}</Badge>{r.hold&&<span className="sub">{r.hold}</span>}{r.check?<span className="sub">Opt-out check · {r.check.owner} · {fmt(r.check.dueAt)}</span>:r.vendorCheck&&<span className="sub">Provider check required</span>}</td>
     <td><Btn label="View request" action="v7-review-record" arg={r.id} cls="small" onClick={()=>reviews.open(r.id)}/></td></tr>)}</Table>
    {data.pages>1&&<div className="table-footer"><span role="status">{data.total} requests, newest first · Page {data.page} of {data.pages}</span><div className="actions"><button type="button" data-act="review-prev" disabled={changing||data.page===1} onClick={()=>setPage(data.page-1)}>Previous</button><button type="button" data-act="review-next" disabled={changing||data.page>=data.pages} onClick={()=>setPage(data.page+1)}>Next</button></div></div>}</Card>
   <div className="spaced"><Card title="Resolved and closed tickets"><Table headers={['Ticket / customer','Issue','Review eligibility','Action']}>{data.tickets.map(t=><tr key={t.id} data-ticket={t.id}><td><Btn label={t.id} action="ticket" arg={t.id} cls="link" onClick={()=>ticket(t.id)}/><span className="sub">{t.customer}</span></td><td>{t.subject}<span className="sub"><Badge>{t.status}</Badge></span></td>
     <td>{t.eligible?'Can prepare invitation':t.reason}</td><td><Btn label="Prepare request" action="v7-review" arg={t.id} cls="small" onClick={()=>reviews.ask(t.id)}/></td></tr>)}</Table></Card></div>
   <div className="callout spaced">An agent never selects only “happy” customers. The invitation asks for honest feedback. If a ticket reopens or has an unreviewed customer reply, unsent local requests pause; submitted requests need a separate provider check.</div></>}</>;
}
