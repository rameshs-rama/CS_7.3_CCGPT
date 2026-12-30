// Exports: complete matching datasets within the person's own download markets, and the files they made.
import {useState} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {get} from '../lib/api.js';
import {fmt} from '../lib/format.js';
import {FileLink,useExactTicket,useExport} from '../exports.jsx';
import {useMe} from '../session.jsx';
import {Btn,Card,Denied,Head,Table,useKept} from '../ui.jsx';

export default function Exports(){
 const {grants}=useMe();
 return grants.includes('export')&&grants.includes('read')?<Desk/>:<Denied title="Exports"/>;
}

function Desk(){
 const client=useQueryClient();
 const {data,error,refetch}=useQuery({queryKey:['exports'],queryFn:()=>get('/exports',undefined,!!client.getQueryData(['exports'])),refetchInterval:60000}),save=useExport();
 return <><Head title="Exports" sub="Download complete matching datasets with linked IDs. Each export records its row count.">{data?.scope.full&&<Btn label="Export complete demo data" action="export-demo-package" onClick={()=>save('/exports/package')}/>}</Head>
  {error&&<div className="callout error" role="alert">{error.message}{!data&&(!error.status||error.status>=500)&&<> <Btn label="Try again" action="exports-again" cls="small" onClick={()=>refetch()}/></>}</div>}{!data&&!error&&<p role="status">Loading…</p>}
  {data&&<><Card title="Choose a dataset"><p className="meta">Download scope · {data.scope.label} · {data.scope.full?'Full review access':'Permitted fields only. Other markets are excluded.'}</p><Choose sets={data.datasets} save={save}/></Card>
   <Card title="Your downloads"><Table headers={['Dataset','Rows','Requested by','Time','File']}>{data.files.map(f=><tr key={f.id}><td>{f.name}<span className="sub">{f.criteria}</span></td><td>{f.rows}</td><td>{f.actor}</td><td>{fmt(f.at)}</td><td>{f.ready?<FileLink f={f}/>:<span className="meta">Expired</span>}</td></tr>)}</Table>
    <p className="meta">Each file can be opened for {data.minutes} minutes, by you only. It stops sooner if your access changes.{data.earlier>0&&` ${data.earlier} earlier downloads are kept in the admin activity.`}</p></Card></>}</>;
}

function Choose({sets,save}){
 const [kept,setKept]=useKept('exports',{dataset:'',q:''}),[linked,setLinked]=useState(false),chosen=sets.includes(kept.dataset)?kept.dataset:sets[0];
 const exact=useExactTicket(kept.q,chosen==='Questions'),pick=v=>{setLinked(false);setKept({dataset:chosen,q:kept.q,...v});};
 return <form id="export-form" onSubmit={e=>{e.preventDefault();save('/exports/datasets',{body:{dataset:chosen,q:kept.q,linked:exact&&linked}});}}>
  <div className="form-grid"><div><label htmlFor="dataset">Dataset</label><select id="dataset" name="dataset" value={chosen} onChange={e=>pick({dataset:e.target.value})}>{sets.map(s=><option key={s}>{s}</option>)}</select></div>
   <div><label htmlFor="q">Search all attributes (optional)</label><input id="q" name="q" maxLength={250} value={kept.q} onChange={e=>pick({q:e.target.value})}/></div></div>
  <div id="export-links" hidden={!exact}><label className="check"><input type="checkbox" name="includeLinked" id="include-linked" checked={linked} onChange={e=>setLinked(e.target.checked)}/> Include linked tickets</label><span className="meta" id="ticket-scope">{linked?'This ticket and authorised linked tickets':'Exact ticket only'}</span></div>
  <div className="callout spaced">CSV files open in Excel. Tickets have one row per case. Questions include immediate answers and follow-ups, one row per question. Activities are one row per event; communications retain each message or outbound attempt; disputes retain evidence history. Test tickets are excluded. Dates include their time-zone offsets.</div>
  <div className="form-footer"><button type="submit" className="primary">Download all matching rows</button></div></form>;
}
