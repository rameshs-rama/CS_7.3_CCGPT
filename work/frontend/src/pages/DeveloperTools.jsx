// Developer tools: fixed configuration, health and totals. The server sends no customer record to this page.
import {useRef} from 'react';
import {keepPreviousData,useQuery} from '@tanstack/react-query';
import {get} from '../lib/api.js';
import {useMe} from '../session.jsx';
import {Badge,Btn,Card,Head,Table} from '../ui.jsx';

const NAMES={version:'Version',reference:'Approved reference',environment:'Environment',storage:'Data storage',liveProviderCalls:'Live provider calls',users:'Users',roles:'Roles',customers:'Customers',tickets:'Tickets',emailMessages:'Email messages',replyOutbox:'Replies in outbox',reviewRequests:'Review requests',auditEvents:'Audit events',
 database:'Database',cache:'Shared cache',worker:'Background worker',waiting:'Jobs waiting',late:'Jobs late',failed:'Jobs stopped after repeated failures'};
const rows=(values,show=v=>String(v))=>Object.entries(values).map(([k,v])=><tr key={k}><td>{NAMES[k]}</td><td>{show(v)}</td></tr>);

export default function DeveloperTools(){
 return useMe().grants.includes('developerTools')?<Desk/>:<><Head title="Developer tools" sub="This role does not have permission for this section."/><div className="callout warn spaced">A Super Admin assigns the developer role in User Management.</div></>;
}

function Desk(){
 const asked=useRef(true); // only opening the page and the button count as use of the desk
 const {data,error,isFetching,refetch}=useQuery({queryKey:['developer'],queryFn:()=>{const auto=!asked.current;asked.current=false;return get('/developer',undefined,auto);},placeholderData:keepPreviousData,refetchInterval:30000});
 return <><Head title="Developer tools" sub="Test-environment access without customer records, sending or service approvals."><Btn label={isFetching?'Checking…':'Check again'} action="developer-again" onClick={()=>{asked.current=true;refetch();}}/></Head>
  <div className="v7-scope"><strong>AI assistance · review only</strong><span>Gmail confirmed · not connected</span><span className="badge amber">Synthetic knowledge · no model calls</span></div>
  {error&&<div className="callout error" role="alert">{error.message}{data&&' The figures below are from the last successful check.'}</div>}{!data&&!error&&<p role="status">Loading…</p>}
  {data&&<><Card title="Environment"><Table headers={['Setting','Value']}>{rows(data.build,v=>typeof v==='boolean'?v?'Enabled':'Disabled':v)}</Table></Card>
   <div className="two-col spaced"><Card title="Connection status"><Table headers={['Service','Status']}>{data.connections.map(c=><tr key={c.service}><td>{c.service==='Email'?'Gmail':c.service}</td><td><Badge>{c.status}</Badge></td></tr>)}</Table></Card>
    <Card title="Aggregate demo records"><Table headers={['Record','Count']}>{rows(data.counts)}</Table></Card></div>
   <Card title="System health"><Table headers={['Part','State']}>{rows(data.health,v=>typeof v==='number'?v:<Badge>{v}</Badge>)}</Table><p className="meta">Totals count every stored record, including the flagged test ticket. Reports leave test tickets out.</p></Card></>}
  <Card title="Developer access"><p>The default Developer role can inspect this test view and read knowledge articles. It cannot read customer tickets, look up Shopify customers, send emails, approve remedies, manage users or change automation settings.</p>
   <p>Super Admin can assign additional roles deliberately. Permissions combine, so adding a CS or administrator role grants the access belonging to that role.</p>
   <p>Real developer invitations and production access expiry are future implementation requirements. Nothing here grants access to the live stores or mailboxes.</p></Card></>;
}
