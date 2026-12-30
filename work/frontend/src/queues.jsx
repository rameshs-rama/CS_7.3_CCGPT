// The searchable, paged list that Ticket Requests and Logistics share, and the waiver rows both of them show.
import {useNavigate} from 'react-router-dom';
import {keepPreviousData,useQuery} from '@tanstack/react-query';
import {get} from './lib/api.js';
import {fmt} from './lib/format.js';
import {useService} from './requests.jsx';
import {Badge,Btn,SearchBox,Table,useKept} from './ui.jsx';

// One search and one page of rows. A ticket's own list starts with an empty search, so an earlier one cannot hide it. The page number starts again whenever the search changes.
export function Queue({name,ticket='',Row,above}){
 const own=name+ticket,[q,setQ]=useKept(own,''),[page,setPage]=useKept(own+'-page',1);
 const {data,error}=useQuery({queryKey:[name,q,ticket,page],queryFn:()=>get('/'+name,{q,ticket,page}),placeholderData:keepPreviousData});
 return <><div className="toolbar"><SearchBox id="queue-search" aria-label="Search this section" placeholder="Search customer email, phone, ticket or any record attribute..." value={q} onChange={v=>{setPage(1);setQ(v);}}/></div>
  {above?.(q)}
  {error&&<div className="callout error" role="alert">{error.message}</div>}{!data&&!error&&<p role="status">Loading…</p>}
  {data&&<Row rows={data.rows}/>}
  {data?.pages>1&&<div className="table-footer"><span role="status">{data.total} matching records · Page {data.page} of {data.pages}</span><div className="actions"><button type="button" data-act="queue-prev" disabled={data.page===1} onClick={()=>setPage(data.page-1)}>Previous</button><button type="button" data-act="queue-next" disabled={data.page>=data.pages} onClick={()=>setPage(data.page+1)}>Next</button></div></div>}</>;
}

export function Waivers({rows}){
 const {waiver}=useService(),navigate=useNavigate();
 return <Table headers={['Waiver / RMA','Ticket / scope','State','Next owner / due','Action']}>{rows.map(w=><tr key={w.id}><td>{w.id}<span className="sub">{w.rma}</span></td>
  <td><Btn label={w.ticketId} action="ticket" arg={w.ticketId} cls="link" onClick={()=>navigate('/tickets/'+w.ticketId)}/><span className="sub">{w.items}</span></td>
  <td><Badge>{w.status}</Badge>{w.status==='Approved'&&<span className="sub">{w.notified?'Customer update recorded':'Customer update pending'}</span>}</td>
  <td>{w.open?<>{w.owner}<span className="sub">{fmt(w.due)}</span></>:'No open waiver action'}</td><td><Btn label="Review waiver" action="waiver" arg={w.id} cls="small" onClick={()=>waiver(w.id)}/></td></tr>)}</Table>;
}
