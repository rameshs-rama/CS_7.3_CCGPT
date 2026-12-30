// AI insights: recorded draft activity for one authorised store and period. Old figures never stand beside a new choice (MD-08).
import {useRef,useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {keepPreviousData,useQuery,useQueryClient} from '@tanstack/react-query';
import {get} from '../lib/api.js';
import {useAddress} from '../lib/address.js';
import {fmt} from '../lib/format.js';
import {useExport} from '../exports.jsx';
import {useMe} from '../session.jsx';
import {Btn,Card,Denied,Figures,Head,Note,Stats,Table} from '../ui.jsx';

export default function AiInsights(){
 return useMe().grants.includes('aiInsights')?<Report/>:<Denied title="AI insights"/>;
}

function Report(){
 const [at,lay]=useAddress('/ai-insights','ai-insights'),navigate=useNavigate(),client=useQueryClient(),save=useExport();
 const chosen={from:at('from'),to:at('to'),store:at('store')||'all'},page=/^[1-9]\d{0,5}$/.test(at('page'))?at('page'):'',mark=chosen.from+'|'+chosen.to;
 const {data,error,refetch,isPlaceholderData:changing,isFetching:busy}=useQuery({queryKey:['ai-insights',chosen,page],queryFn:()=>get('/ai-insights',{...chosen,page}),placeholderData:keepPreviousData});
 // Dates wait for Apply; the store is applied at once.
 const [draft,setDraft]=useState({mark,from:chosen.from,to:chosen.to}),[wrong,setWrong]=useState('');
 if(draft.mark!==mark){setDraft({mark,from:chosen.from,to:chosen.to});setWrong('');}
 const go=changes=>lay({page:'',...changes});
 // A date typed halfway has no value yet, so the browser is asked. `fresh` draws the two boxes anew on Clear.
 const form=useRef(),[half,setHalf]=useState(false),[fresh,setFresh]=useState(0),look=()=>setHalf([...form.current.querySelectorAll('[type=date]')].some(x=>x.validity.badInput));
 const type=(k,v)=>{setDraft({...draft,[k]:v});setWrong('');};
 const edited=half||draft.from!==chosen.from||draft.to!==chosen.to,broken=!!error,clean=!edited&&!busy&&!broken&&!!data;
 const apply=e=>{e.preventDefault();if(draft.from&&draft.to&&draft.from>draft.to)return setWrong('Choose an end date on or after the start date.');go({from:draft.from,to:draft.to});};
 const reset=()=>{setDraft({mark:'|',from:'',to:''});setWrong('');setHalf(false);setFresh(fresh+1);lay({},true);};
 const stores=data?.stores||[],several=stores.length>1,shown=changing&&stores.find(s=>s.id===chosen.store)?.name||(changing&&several?'All three stores':data?.scope||'');
 const status=wrong||(busy&&data?'Refreshing the selection…':edited||error?.status===422?'Apply valid dates before downloading.':broken?'':!data?'':data.total?'Results ready':'No activity for this selection.');
 const file=()=>save('/exports/ai-activity',{body:{start:data.from||'',end:data.to||'',store:data.storeId,snapshot:data.snapshot},failed:e=>e.status===409&&client.invalidateQueries({queryKey:['ai-insights']})});
 const m=data?.metrics;
 return <><Head title="AI insights" sub={(shown&&shown+' · ')+'Recorded draft activity. Customer resolution is tracked separately.'}>{data?.mayExport&&<><span className="meta" id="activity-scope">{shown} · {chosen.from||'First record'} – {chosen.to||'today'} IST</span> <Btn label="Export AI activity" action="ai-report-export" disabled={!clean} onClick={file}/></>}</Head>
  <div className="v7-scope"><strong>AI assistance · review only</strong><span>Gmail confirmed · not connected</span><span className="badge amber">Synthetic knowledge · no model calls</span></div>
  <form id="ai-report-form" className="toolbar ai-report-controls" ref={form} onSubmit={apply} onKeyUp={look} onBlur={look} onInput={look}><div key={'from'+fresh}><label htmlFor="ai-from">From date (IST)</label><input id="ai-from" name="ai-from" type="date" value={draft.from} onChange={e=>type('from',e.target.value)}/></div><div key={'to'+fresh}><label htmlFor="ai-to">To date (IST)</label><input id="ai-to" name="ai-to" type="date" value={draft.to} onChange={e=>type('to',e.target.value)}/></div>
   <div><label htmlFor="ai-store">Store</label><select id="ai-store" value={changing?chosen.store:data?.storeId||chosen.store} onChange={e=>go({store:e.target.value==='all'?'':e.target.value})}>{(several||!data)&&<option value="all">All three stores</option>}{stores.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
   <button className="primary" type="submit">Apply dates</button><Btn label="Clear" action="ai-report-reset" onClick={reset}/></form><p className="meta" role="status" id="activity-status">{status}</p>
  {broken?<div className="callout error" role="alert">{error.message}{(!error.status||error.status>=500)&&<> <Btn label="Try again" action="ai-again" cls="small" onClick={()=>refetch()}/></>}</div>:!data?<p role="status">Loading…</p>:<Figures changing={changing}>
   <Stats items={[['Drafts generated',m.generated,'Includes handoff suggestions'],['Approved by a person',m.approved,'Draft approval only'],['Used in reply box',m.usedInReply,'Does not mean sent'],['Human handling needed',m.handedOff,'Guidance or service checks']]}/>
   <div className="two-col spaced"><Card title="Review decisions"><Table headers={['Measure','Count']}>{[['Drafts rejected',m.rejected],['Settings changes visible in this scope',m.settingsChanges],['Replies queued with an AI draft',data.outbound.queued],['Of these, accepted by Gmail (demo)',data.outbound.accepted]].map(([name,n])=><tr key={name}><td>{name}</td><td>{n}</td></tr>)}</Table></Card>
    <Card title="Production measures still to validate"><p>Answer accuracy, customer-confirmed resolution, reopened cases, missed escalations, time saved and cost per resolved case need real evaluated data. This mockup does not invent these measures.</p></Card></div>
   <Card title="Recorded AI activity"><Table headers={['Time / actor','Ticket / draft','Action','Detail']}>{data.rows.map(e=><tr key={e.id}><td>{fmt(e.at)}<span className="sub">{e.actor}</span></td><td>{e.ticketId?<Btn label={e.ticketId} action="ticket" arg={e.ticketId} cls="link" onClick={()=>navigate('/tickets/'+e.ticketId)}/>:'Settings'}<span className="sub">{e.draftId}</span></td><td>{e.type}<span className="sub">{e.store}</span></td><td>{e.detail||'Recorded local action'}{e.edited&&' · Human edited the draft'}</td></tr>)}</Table>
    {data.pages>1&&<div className="table-footer"><span>{data.total} actions · Page {data.page} of {data.pages}</span><div className="actions"><button type="button" data-act="ai-prev" disabled={data.page===1} onClick={()=>go({page:String(data.page-1)})}>Previous</button><button type="button" data-act="ai-next" disabled={data.page>=data.pages} onClick={()=>go({page:String(data.page+1)})}>Next</button></div></div>}</Card></Figures>}
  <Note>Counts come only from recorded actions. Date ranges are inclusive in IST. Handoff counts are suggestions raised, not confirmed staff assignment.</Note></>;
}
