import {useState} from 'react';
import {useNavigate,useParams} from 'react-router-dom';
import {keepPreviousData,useQuery} from '@tanstack/react-query';
import {get} from '../lib/api.js';
import {useCorrections} from '../corrections.jsx';
import {Badge,Btn,Head,SearchBox,Table,Tabs} from '../ui.jsx';

const TABS={services:'Service approvals',waivers:'Return waivers',corrections:'Protected corrections'};

function Corrections(){
 const [q,setQ]=useState('');
 const {data,error}=useQuery({queryKey:['corrections',q],queryFn:()=>get('/corrections',{q}),placeholderData:keepPreviousData});
 const {review}=useCorrections();
 return <><div className="toolbar"><SearchBox id="queue-search" aria-label="Search this section" placeholder="Search customer email, phone, ticket or any record attribute..." value={q} onChange={setQ}/></div>
  {error&&<div className="callout error" role="alert">{error.message}</div>}
  {data&&<Table headers={['Request','Customer / reason','Status','Action']}>{data.rows.map(r=><tr key={r.id}><td>{r.id}<span className="sub">{r.name} · {r.requestedBy}</span></td><td>{r.customer}<span className="sub">{r.reason}</span></td>
   <td><Badge>{r.status}</Badge><span className="sub">{r.waiting?r.reviewers.join(', ')||'Escalated · reviewer needed':r.actor}</span></td><td><Btn label="Review correction" action="correction-review" arg={r.id} cls="small" onClick={()=>review(r.id)}/></td></tr>)}</Table>}</>;
}

export default function Requests(){
 const {tab='services'}=useParams(),navigate=useNavigate();
 const slug=TABS[tab]?tab:'services';
 return <><Head title="Ticket Requests" sub="Protected corrections and service approvals keep separate decision records."/>
  <div className="toolbar"><Tabs items={Object.values(TABS)} current={TABS[slug]} onChange={v=>navigate('/requests/'+Object.keys(TABS).find(k=>TABS[k]===v))}/></div>
  {slug==='corrections'?<Corrections/>:<div className="callout">{TABS[slug]} are not in the local build yet. Their approved behaviour is available in the reference demo.</div>}</>;
}
