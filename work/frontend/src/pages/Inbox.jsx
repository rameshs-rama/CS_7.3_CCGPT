// Email inbox: customer conversations of every market, held messages and the reply outbox.
import {useState} from 'react';
import {useLocation,useNavigate} from 'react-router-dom';
import {keepPreviousData,useQuery,useQueryClient} from '@tanstack/react-query';
import {get} from '../lib/api.js';
import {fmt} from '../lib/format.js';
import {ARCHIVED,useConversation} from '../conversation.jsx';
import {Referral} from '../referral.jsx';
import {useMe} from '../session.jsx';
import {Badge,Btn,Card,Denied,Head,SearchBox,Stats,Table,useKept} from '../ui.jsx';

const ALL='All email tickets';

export default function Inbox(){
 return useMe().grants.includes('read')?<Mail/>:<Denied title="Email inbox"/>;
}

function Mail(){
 const here=useLocation(),[kept,setKept]=useKept('inbox',''),navigate=useNavigate(),client=useQueryClient(),mail=useConversation();
 // The address holds the filters. The plain menu link returns to the ones last used.
 const [read,setRead]=useState('');
 if(here.search!==read){setRead(here.search);if(here.search)setKept(here.search);}
 const params=new URLSearchParams(here.search||kept),at=k=>params.get(k)||'',filter={q:at('q'),market:at('market'),view:at('view')||ALL,page:at('page')},key=['inbox',filter];
 const {data,error,isPlaceholderData:changing}=useQuery({queryKey:key,queryFn:()=>get('/inbox',filter,!!client.getQueryData(key)),placeholderData:keepPreviousData,refetchInterval:20000});
 const set=v=>{const next=new URLSearchParams(window.location.search||kept);if(v.page&&changing)return;next.delete('page');for(const [k,x] of Object.entries(v))if(x)next.set(k,x);else next.delete(k);setKept('?'+next);navigate('/inbox?'+next,{replace:true});};
 const ticket=id=><Btn label={id} action="ticket" arg={id} cls="link" onClick={()=>navigate('/tickets/'+id)}/>;
 return <><Head title="Email inbox" sub="Customer emails become tickets here. Country mailboxes keep the reply address correct.">{data?.mayReceive&&<Btn label="Try incoming email" action="v7-sample" cls="primary" onClick={mail.sample}/>}{data?.mayConnect&&<Btn label="Connections" action="v7-go" arg="connections" onClick={()=>navigate('/connections')}/>}</Head>
  <div className="v7-scope"><strong>Phoenix Gravity</strong><span>USA · UK · France</span><span>RAMA domestic excluded</span><span className="badge amber">Demonstration · no live connections</span></div>
  {data&&<Stats items={[['Email tickets',data.counts.tickets,'Shared team visibility'],['Need classification',data.counts.unclassified,'Select approved choices'],['Replies queued',data.counts.queued,'Demo outbox only'],['Send exceptions',data.counts.problems,'Check outcome before retrying']]}/>}
  <div className="toolbar"><SearchBox id="v7-inbox-search" aria-label="Search email tickets" placeholder="Search email, phone, ticket, order or message..." value={filter.q} onChange={q=>set({q})}/>
   <select id="v7-inbox-market" aria-label="Country inbox" value={filter.market} onChange={e=>set({market:e.target.value})}><option value="">All three stores</option>{(data?.stores||[]).map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select>
   <select id="v7-inbox-view" aria-label="Email ticket view" value={filter.view} onChange={e=>set({view:e.target.value===ALL?'':e.target.value})}>{(data?.views||[filter.view]).map(v=><option key={v}>{v}</option>)}</select></div>
  {error&&!data&&<div className="callout error" role="alert">{error.message}</div>}
  {data?<>{data.view==='Exceptions'?<Held data={data} set={set} ticket={ticket}/>:data.view===ARCHIVED?<Archived data={data} set={set} ticket={ticket}/>:<Conversations data={data} set={set} ticket={ticket} open={mail.open}/>}
   <div className="callout spaced">A mailbox identifies the source route. It does not prove customer identity, order ownership or shipping country. Automatic replies and duplicate notifications are handled separately.</div>
   <Outbox data={data} ticket={ticket} result={mail.result}/></>:!error&&<p role="status">Loading…</p>}</>;
}

const Pages=({of:p,set})=><div className="table-footer"><span role="status">{p.total} matching · Page {p.page} of {p.pages}</span>{p.pages>1&&<div className="actions"><button type="button" data-act="prev-page" disabled={p.page===1} onClick={()=>set({page:p.page-1})}>Previous</button><button type="button" data-act="next-page" disabled={p.page>=p.pages} onClick={()=>set({page:p.page+1})}>Next</button></div>}</div>;

const Conversations=({data,set,ticket,open})=><Card title="All team conversations"><Table headers={['Ticket / customer','Email / country inbox','Classification','Owner / working now','Status / action']}>{data.rows.map(t=><tr key={t.id}>
 <td>{ticket(t.id)}<span className="sub">{t.customer}</span><span className="sub">{t.customerEmail}</span></td><td>{t.subject}<span className="sub">{t.inbox} · {t.inboxEmail}</span></td>
 <td><Badge>{t.type==='Unclassified'?'Needs classification':t.type}</Badge><span className="sub">{t.category}</span>{t.questions&&<span className="sub">Questions · {t.questions.total} total · {t.questions.waiting} need follow-up</span>}</td>
 <td>{t.owner}<span className="sub">{t.worker||'Nobody working'}</span></td>
 <td><Badge>{t.status}</Badge>{t.note&&<span className="sub">{t.note}</span>}<div className="spaced"><Btn label={t.mayReply?'Read and reply':'Read conversation'} action="v7-conversation" arg={t.id} cls="small" onClick={()=>open(t.id)}/></div></td></tr>)}</Table><Pages of={data.paging} set={set}/></Card>;

const Held=({data,set,ticket})=><Card title={'Messages held for review · '+data.paging.total}>{data.held.length?<Table headers={['Message','Reason','Received']}>{data.held.map(m=><tr key={m.key}>
 <td>{m.subject||m.id}<span className="sub">{m.from} · {m.inbox}</span></td><td>{m.reason||'Outside ordinary customer intake'}{m.relatedTicketId&&<span className="sub">Known conversation {ticket(m.relatedTicketId)}</span>}</td><td>{fmt(m.receivedAt)}</td></tr>)}</Table>:<p>No held messages match the current search and country.</p>}<Pages of={data.paging} set={set}/></Card>;

const Archived=({data,set,ticket})=><Card title={ARCHIVED}><Table headers={['Original case','Current referral','Action']}>{data.rows.map(t=><tr key={t.id}><td>{ticket(t.id)}<span className="sub">{t.country} · {t.customer}</span></td><td><Referral t={t}/></td><td><ViewTicket id={t.id}/></td></tr>)}</Table><Pages of={data.paging} set={set}/></Card>;
function ViewTicket({id}){const navigate=useNavigate();return <Btn label="View ticket" action="ticket" arg={id} cls="small" onClick={()=>navigate('/tickets/'+id)}/>;}

const Outbox=({data,ticket,result})=><Card title="Reply outbox"><Table headers={['Ticket / recipient','From','Status','Demo action']}>{data.outbox.map(m=><tr key={m.id}><td>{ticket(m.ticketId)}<span className="sub">{m.to}</span></td><td>{m.from}</td>
 <td><Badge>{m.status}</Badge><span className="sub">{m.acknowledgementOnly&&'Acknowledgement only · '}Provider acceptance does not confirm delivery.</span></td>
 <td>{m.mayRecord?<Btn label={m.status==='Queued'?'Test provider outcome':'Record checked outcome (demo)'} action="v7-reply-result" arg={m.id} cls="small" onClick={()=>result(m.id)}/>:m.status==='Queued'?'Waiting for the sender · '+m.sender:m.open?'Reconcile in provider before another attempt':'Recorded in ticket activity'}</td></tr>)}</Table>
 {data.outboxTotal>data.outbox.length&&<p className="field-hint">The latest {data.outbox.length} of {data.outboxTotal} attempts are listed. Every attempt stays in its ticket activity.</p>}</Card>;
