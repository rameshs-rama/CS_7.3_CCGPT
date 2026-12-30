// Calls: the shared call history, newest first. Everyone may read it; only the mapped agent works on a call.
import {useNavigate,useSearchParams} from 'react-router-dom';
import {keepPreviousData,useQuery,useQueryClient} from '@tanstack/react-query';
import {get} from '../lib/api.js';
import {fmt} from '../lib/format.js';
import {Pilot,useCalls} from '../calls.jsx';
import {useExport} from '../exports.jsx';
import {useMe} from '../session.jsx';
import {Badge,Btn,Card,Denied,Head,Table} from '../ui.jsx';

export default function Calls(){
 return useMe().grants.includes('read')?<History/>:<Denied title="Calls"/>;
}

function History(){
 const [params,setParams]=useSearchParams(),navigate=useNavigate(),client=useQueryClient(),calls=useCalls(),save=useExport(),page=params.get('page')||'',key=['calls',page];
 const {data,error,isPlaceholderData:changing}=useQuery({queryKey:key,queryFn:()=>get('/calls',{page},!!client.getQueryData(key)),placeholderData:keepPreviousData,refetchInterval:20000});
 const turn=n=>{if(!changing)setParams({page:n},{replace:true});};
 return <><Head title="Calls" sub="Shared call history with explicit ticket links and accountable follow-ups.">{data?.mapped&&<Btn label="Try incoming call" action="ct-incoming" cls="primary" onClick={calls.incoming}/>}{data?.mayExport&&<Btn label="Export call logs" action="ct-export" onClick={()=>save('/exports/calls')}/>}{data?.mayConnect&&<Btn label="Pilot setup" action="ct-setup" onClick={calls.setup}/>}</Head>
  <Pilot/>{error&&!data&&<div className="callout error" role="alert">{error.message}</div>}
  {data?<Card title="Incoming and outbound calls">{data.rows.length?<><Table headers={['Call / market','Caller / ticket','Agent / outcome','Disposition / action']}>{data.rows.map(c=><tr key={c.id}>
    <td>{c.id}<span className="sub">{c.direction} · {c.market}</span><span className="sub">{fmt(c.createdAt)}</span></td>
    <td>{c.phone}<span className="sub">{c.caller}</span>{c.ticketId?<Btn label={c.ticketId} action="ticket" arg={c.ticketId} cls="link" onClick={()=>navigate('/tickets/'+c.ticketId)}/>:<span className="sub">Not linked — verify caller</span>}</td>
    <td>{c.agent}<span className="sub"><Badge>{c.status+' (demo)'}</Badge></span></td>
    <td>{c.disposition||'Needs wrap-up'}<span className="sub">{c.followup}</span><Btn label="Open call" action="ct-detail" arg={c.id} cls="small" onClick={()=>calls.open(c.id)}/></td></tr>)}</Table>
   {data.pages>1&&<div className="table-footer"><span role="status">{data.total} calls · Page {data.page} of {data.pages}</span><div className="actions"><button type="button" data-act="prev-page" disabled={data.page===1} onClick={()=>turn(data.page-1)}>Previous</button><button type="button" data-act="next-page" disabled={data.page>=data.pages} onClick={()=>turn(data.page+1)}>Next</button></div></div>}</>
   :<p>No calls yet. Open a USA ticket, start working, then choose Call customer; or try an incoming sample.</p>}</Card>:!error&&<p role="status">Loading…</p>}
  <div className="callout spaced">Known phone matches show customer history, not verified identity. Unknown callers need an explicit customer/ticket review. Calls never approve a return, replacement, waiver or refund.</div></>;
}
