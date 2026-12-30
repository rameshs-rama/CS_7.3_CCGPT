// Automation settings: a preference and a pause for reviewed AI drafts. Every service decision stays with people.
import {useRef,useState} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {get,newKey,post,reload} from '../lib/api.js';
import {fmt} from '../lib/format.js';
import {ProviderCard} from '../connections.jsx';
import {useMe} from '../session.jsx';
import {Badge,Card,Denied,Head,Table,useDialogs,useLive} from '../ui.jsx';

const RULES=[['Knowledge sources','Current published guidance required; approved product, country and language must match.'],['Sending replies','Human reviews and queues the email. Automatic sending is off.'],['Ticket resolution and closure','Existing workflow checks and confirmation. Automatic closure is off.'],
 ['Service and financial decisions','Existing manager authority, warehouse receipts and finance controls. AI has no approval authority.'],['Review invitations','Optional existing review flow. Automatic requests are off.'],['Changed messages or knowledge','Old drafts must be regenerated before use.']];

export default function Automation(){
 return useMe().grants.includes('automationManage')?<Desk/>:<Denied title="Automation settings"/>;
}

function Desk(){
 const {data,error}=useQuery({queryKey:['automation'],queryFn:()=>get('/automation')});
 return <><Head title="Automation settings" sub="Choose demonstration preferences. Existing service approvals remain compulsory."/>
  <div className="v7-scope"><strong>AI assistance · review only</strong><span>Gmail confirmed · not connected</span><span className="badge amber">Synthetic knowledge · no model calls</span></div>
  {error&&!data&&<div className="callout error" role="alert">{error.message}</div>}{!data&&!error&&<p role="status">Loading…</p>}
  {data&&<><Card title="AI reply assistance">{data.globalPaused&&<div className="callout warn" id="ai-paused"><Badge>Pending</Badge> AI drafts are paused. Staff write replies themselves until you clear the pause.</div>}<Settings s={data}/></Card>
   <ProviderCard ai={data.setup}/>
   <Card title="Controls that stay in place"><Table headers={['Control','Current rule']}>{RULES.map(([name,rule])=><tr key={name}><td>{name}</td><td>{rule}</td></tr>)}</Table></Card>
   <Card title="Settings activity"><div className="timeline">{data.activity.length?data.activity.map((e,i)=><div className="event" key={e.at+i}><strong>{e.action}</strong><p>{e.changes.length>0&&<>{e.changes.join(' · ')}<br/></>}{e.text}</p><span className="meta">{e.actor} · {fmt(e.at)}</span></div>):<p>No activity yet.</p>}</div>{data.earlier>0&&<p className="meta">{data.earlier} earlier changes are kept in the audit record.</p>}</Card></>}</>;
}

const Choice=({label,name,options,...rest})=><div><label htmlFor={name}>{label}</label><select id={name} name={name} {...rest}>{options.map(o=><option key={o}>{o}</option>)}</select></div>;

// A choice that differs from the saved one stays until it is saved. Everything else follows the newest settings, so what is on screen is what is saved.
function Settings({s}){
 const {toast,missed}=useDialogs(),client=useQueryClient(),live=useLive(),[error,setError]=useState(''),[busy,setBusy]=useState(false),[mine,setMine]=useState({}),last=useRef({});
 const v={provider:s.provider,mode:s.mode,globalPaused:s.globalPaused,...mine},changed=Object.keys(mine).length>0;
 const pick=(name,value)=>setMine(({[name]:_,...rest})=>value===s[name]?rest:{...rest,[name]:value});
 const submit=async e=>{
  e.preventDefault();
  if(busy)return;
  const body={version:s.version,...v,knowledgeRequired:true,autoSend:false,autoClose:false,autoReviews:false},same=JSON.stringify(body);
  if(last.current.same!==same)last.current={same,key:newKey()}; // the same choices sent again are the same save
  setBusy(true);setError('');
  try{await post('/automation',body,last.current.key);await reload(client);if(live.current)setMine({});toast('Demo preferences saved. No live connection or automatic action enabled.');}
  catch(problem){
   if(!live.current)return missed(problem);
   if(problem.status===409){toast(problem.message+(changed?' Your unsaved choices are kept beside the latest settings. Check them and save again.':' The latest settings are shown now.'));return void await reload(client);}
   setError(problem.message);
  }finally{setBusy(false);}
 };
 return <form id="automation-form" onSubmit={submit}><div className="form-grid"><Choice label="Preferred AI provider" name="provider" options={s.providers} value={v.provider} onChange={e=>pick('provider',e.target.value)}/><Choice label="Assistance mode" name="mode" options={s.modes} value={v.mode} onChange={e=>pick('mode',e.target.value)}/>
  <label className="wide check"><input type="checkbox" id="globalPaused" name="globalPaused" checked={v.globalPaused} onChange={e=>pick('globalPaused',e.target.checked)}/>Pause all AI draft generation and use</label>
  <div className="wide callout">Provider connection: <strong>Not connected</strong>. Use AI provider setup below to rehearse configuration. Credentials remain server-only in production; this mockup accepts no keys. Switching the preference does not call a model.</div></div>
  {changed&&<p className="field-hint" id="automation-unsaved">Not saved yet. Your choice takes effect after Save demo settings.</p>}<div className="form-footer"><button className="primary" type="submit" aria-disabled={busy}>{busy?'Saving…':'Save demo settings'}</button></div><div id="automation-error" className="form-error" role="alert">{error}</div></form>;
}
