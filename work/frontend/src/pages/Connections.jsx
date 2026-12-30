// Connections: what each country's mailbox, store and provider would need, rehearsed without any live account.
import {useNavigate} from 'react-router-dom';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {get,post,reload} from '../lib/api.js';
import {fmt} from '../lib/format.js';
import {useCalls} from '../calls.jsx';
import {ProviderCard,useSetup} from '../connections.jsx';
import {useMe} from '../session.jsx';
import {Badge,Btn,Card,Head,Table,useDialogs} from '../ui.jsx';

export default function Connections(){
 return useMe().grants.includes('integrationsManage')?<Desk/>:<><Head title="Connections" sub="Super Admin manages store and mailbox connections."/><div className="callout warn spaced">Your role can use authorised ticket features. Connection changes require the separate integration-management permission.</div></>;
}

function Desk(){
 const navigate=useNavigate(),setup=useSetup(),calls=useCalls(),{data,error}=useQuery({queryKey:['connections'],queryFn:()=>get('/connections')});
 return <><Head title="Connections" sub="Gmail confirmed for the three Phoenix stores. All connections remain demonstration-only."><Btn label="Implementation plan" action="v7-go" arg="v7-plan" onClick={()=>navigate('/v7-plan')}/></Head>
  <div className="v7-scope"><strong>Phoenix Gravity Water Filters</strong><span>USA · UK · France</span><span>RAMA domestic excluded</span><span className="badge amber">Demonstration · no live connections</span></div>
  {error&&!data&&<div className="callout error" role="alert">{error.message}</div>}{!data&&!error&&<p role="status">Loading…</p>}
  {data&&<><div className="v7-connection-grid">{data.stores.map(s=><Store key={s.id} s={s}/>)}</div>
   <div className="callout spaced">UK and France both advertise European shipping, but this does not establish support ownership for every European country. Routing outside the three confirmed markets needs an explicit decision. This demo only links an order when the ticket support market matches the store; cross-border ownership needs an agreed production rule. RAMA domestic connections are not available.</div>
   <Card title="Gmail onboarding · three separate accounts"><div className="callout spaced">Rehearse one Google sign-in per country mailbox. These steps never open Google, import email or request a password. Existing sample messages remain available independently of setup.</div>
    <Table headers={['Country mailbox','Setup state','Action']}>{data.stores.map(s=><tr key={s.id}><td>{s.name}<span className="sub">{s.email}</span></td><td><Badge>{s.setup}</Badge><span className="sub">Live access: not connected</span></td><td><Btn label="Open Gmail setup" action="setup-gmail" arg={s.id} cls="small" onClick={()=>setup.mailbox(s.id)}/></td></tr>)}</Table></Card>
   {data.ai&&<ProviderCard ai={data.ai}/>}
   <Card title="CloudTalk calls"><p><Badge>Not connected · demo only</Badge></p><p>Mapped agent: {data.calls.agent}<br/>Enabled: {data.calls.markets.join(', ')}</p><p>One-agent Essential workflow demonstration. No live provider capability or account entitlement is asserted.</p>
    <div className="actions">{data.calls.maySetUp&&<Btn label="Call pilot setup" action="ct-setup" cls="small" onClick={calls.setup}/>}<Btn label="View calls" action="ct-go" cls="small" onClick={()=>navigate('/calls')}/></div></Card>
   <Card title="Integration activity"><Table headers={['Time','Actor','Event']}>{data.activity.map((e,i)=><tr key={e.at+i}><td>{fmt(e.at)}</td><td>{e.actor}</td><td>{e.type}<span className="sub">{e.text}</span></td></tr>)}</Table></Card></>}</>;
}

function Store({s}){
 const {modal,close,once,toast}=useDialogs(),client=useQueryClient();
 const check=outcome=>once('store-'+s.id,async()=>{try{await post(`/connections/stores/${s.id}/check`,{outcome});}catch(e){toast(e.message);}await reload(client);});
 const checklist=()=>modal(s.name+' · production setup',<div className="stack"><div><h3>Email</h3><p>Gmail is confirmed. {s.email} is confirmed as a separate Gmail mailbox; authorise UK, USA and France separately. Authorise the account on the server, verify the permitted sender, select the backfill date and test thread recovery and duplicate-send prevention.</p></div>
  <div><h3>Shopify</h3><p>Install the approved integration for {s.domain}, verify its canonical shop identifier, read scopes, protected customer access and older-order coverage. Use expiring credentials and test reconnection.</p></div>
  <div><h3>Judge.me</h3><p>Confirm the account’s supported request endpoint, plan, authentication, deduplication and status/cancellation capabilities. Add the genuine store-review link and agree templates, language and contact limits.</p></div>
  <div className="callout">No secret is requested or stored here. Production credentials belong in the server’s secret store.</div></div>,<Btn label="Close" action="close" onClick={close}/>);
 const button=(label,action,outcome)=><Btn label={label} action={action} arg={s.id} cls="small" onClick={()=>check(outcome)}/>;
 return <Card title={s.name}><p><a href={'https://'+s.domain} target="_blank" rel="noopener noreferrer">{s.domain}</a></p>
  <dl className="fact-list"><dt>Email provider</dt><dd>Gmail · not connected</dd><dt>Published support email</dt><dd>{s.email}</dd><dt>Live account access</dt><dd><Badge>Not connected</Badge><span className="sub">Public address discovery is not mailbox authorisation.</span></dd>
   <dt>Demo mailbox</dt><dd><Badge>{'Demo: '+s.mailbox}</Badge></dd><dt>Demo Shopify</dt><dd><Badge>{'Demo: '+s.status}</Badge><span className="sub">Canonical Shopify shop and access scopes need verification.</span></dd>
   <dt>Judge.me</dt><dd><Badge>Capability check required</Badge><span className="sub">Store review link, plan, API access and suppression policy.</span></dd></dl>
  <div className="actions spaced"><Btn label="Setup checklist" action="v7-setup" arg={s.id} cls="small" onClick={checklist}/>{button('Test store outage','v7-shop-outage','unavailable')}{button('Restore demo store','v7-shop-restore','ready')}
   {s.status==='Ready'&&(s.readAllOrders?button('Test 60-day access','v7-shop-limited','history-limited'):button('Restore all demo history','v7-shop-all','history-all'))}</div></Card>;
}
