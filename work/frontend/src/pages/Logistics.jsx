// Logistics: returns, waivers, replacement shipments, refunds and disputes. Every permission shown here is checked again by the server.
import {useNavigate,useParams} from 'react-router-dom';
import {useQuery} from '@tanstack/react-query';
import {get} from '../lib/api.js';
import {fmt} from '../lib/format.js';
import {useFinance} from '../finance.jsx';
import {useFollowups} from '../followups.jsx';
import {Queue,Waivers} from '../queues.jsx';
import {useService} from '../requests.jsx';
import {useMe} from '../session.jsx';
import {Badge,Btn,Card,Denied,Head,Table,Tabs} from '../ui.jsx';

const TABS={returns:'Returns',waivers:'Return waivers',replacements:'Replacements',refunds:'Refunds',disputes:'Disputes'};
function TicketLink({id}){const navigate=useNavigate();return <Btn label={id} action="ticket" arg={id} cls="link" onClick={()=>navigate('/tickets/'+id)}/>;}

function Returns({rows}){
 const {openReturn}=useService();
 return <Table headers={['Return / ticket','Warehouse / tracking','Receipt','Owner / due','Action']}>{rows.map(r=><tr key={r.id}><td>{r.rma}<span className="sub"><TicketLink id={r.ticketId}/></span></td><td>{r.warehouse}<span className="sub">{r.tracking||'No first scan'}</span></td>
  <td><Badge>{r.stage}</Badge><span className="sub">{r.received} of {r.expected} physically received · {r.waived} waived · {r.remaining} still due{r.hold&&' · HOLD'}</span></td><td>{r.task?<>{r.task.owner}<span className="sub">{fmt(r.task.due)}</span></>:'No open return task — see the ticket for other actions'}</td>
  <td><Btn label="Open return" action="return" arg={r.id} cls="small" onClick={()=>openReturn(r.id)}/></td></tr>)}</Table>;
}
function Replacements({rows}){
 const {open,dispatch}=useService();
 return <Table headers={['Request / ticket','Arrangement / approved items','Progress','Action']}>{rows.map(r=><tr key={r.id}><td>{r.id} · Revision {r.revision}<span className="sub"><TicketLink id={r.ticketId}/></span></td><td>{r.path}<span className="sub">{r.items}</span></td><td><Badge>{r.status}</Badge><span className="sub">{r.progress}</span></td>
  <td><Btn label="Open request" action="approval" arg={r.id} cls="small" onClick={()=>open(r.id)}/>{r.mayDispatch&&<Btn label={r.shipped?'Review shipment':'Record dispatch'} action="dispatch" arg={r.id} cls="small" onClick={()=>dispatch(r.id)}/>}</td></tr>)}</Table>;
}
function Refunds({rows}){
 const {refund}=useFinance();
 return <Table headers={['Refund / ticket','Authorisation','Paid / reserved / available','Action']}>{rows.map(r=><tr key={r.id}><td>{r.id}<span className="sub"><TicketLink id={r.ticketId}/> · {r.order}</span></td><td><Badge>{r.status}</Badge>{r.note&&<span className="sub">{r.note}</span>}<span className="sub">{r.currency} {r.total} · Revision {r.revision}</span></td>
  <td>{r.currency} {r.paid} paid · {r.reserved} reserved · {r.available} available</td><td><Btn label="Review refund" action="refund" arg={r.id} cls="small" onClick={()=>refund(r.id)}/></td></tr>)}</Table>;
}
function Disputes({rows}){
 const {dispute}=useFinance();
 return <Table headers={['Dispute / ticket','Provider state','Owner / next check','Action']}>{rows.map(r=><tr key={r.id}><td>{r.id}<span className="sub"><TicketLink id={r.ticketId}/></span></td><td><Badge>{r.status}</Badge></td><td>{r.owner}<span className="sub">{fmt(r.due)}<br/>Provider deadline: {fmt(r.providerDeadline)}</span></td>
  <td><Btn label="Open dispute" action="dispute" arg={r.id} cls="small" onClick={()=>dispute(r.id)}/></td></tr>)}</Table>;
}
// Reported by a customer, not yet confirmed by Finance.
function Checks({q}){
 const {data}=useQuery({queryKey:['payment-checks',q],queryFn:()=>get('/payment-checks',{q})}),{verify}=useFinance(),follow=useFollowups();
 if(!data?.rows.length)return null;
 return <div className="spaced"><Card title="Finance checks · reported disputes"><p>Verify the payment before recording a provider case. These are internal check times. The bank deadline is still unknown.</p>
  <Table headers={['Review / ticket','Finance owner','Internal check','Action']}>{data.rows.map(x=><tr key={x.id}><td>{x.id} <TicketLink id={x.ticketId}/></td><td>{x.owner}</td><td>{fmt(x.dueAt)}{x.escalated&&' · Escalated'}</td>
   <td>{x.mayVerify?<Btn label="Verify payment" action="verify-payment" arg={x.id} cls="small primary" onClick={()=>verify(x.id)}/>:<Btn label="View task" action="task-open" arg={x.id} cls="small" onClick={()=>follow.open(x.id)}/>}</td></tr>)}</Table></Card></div>;
}
const ROWS={returns:Returns,waivers:Waivers,replacements:Replacements,refunds:Refunds,disputes:Disputes};

function Parcels(){
 const {parcels,addParcel}=useService(),{data}=useQuery({queryKey:['parcels'],queryFn:()=>get('/parcels')});
 return <><Btn label={`Unmatched parcels (${data?.waiting??'…'})`} action="unmatched-list" onClick={parcels}/><Btn label="Record unmatched parcel" action="unmatched" onClick={addParcel}/></>;
}

export default function Logistics(){
 const {tab}=useParams(),navigate=useNavigate(),{grants}=useMe(),{newRefund,newDispute}=useFinance(),slug=TABS[tab]?tab:'returns',may=g=>grants.includes(g);
 if(!may('read'))return <Denied title="Logistics"/>;
 return <><Head title="Logistics" sub="RMA available at every warehouse · External actions are recorded manually."/>
  <div className="toolbar"><Tabs items={Object.values(TABS)} current={TABS[slug]} onChange={v=>navigate('/logistics/'+Object.keys(TABS).find(k=>TABS[k]===v))}/>{may('logistics')&&<Parcels/>}</div>
  {slug==='refunds'&&(may('work')||may('finance'))&&<Btn label="Request refund authorisation" action="refund-new" cls="primary" onClick={newRefund}/>}{slug==='disputes'&&may('dispute')&&<Btn label="+ Register dispute" action="dispute-new" cls="primary" onClick={newDispute}/>}
  <Queue key={slug} name={slug} Row={ROWS[slug]} above={slug==='disputes'?q=><Checks q={q}/>:undefined}/></>;
}
