// Voice of the Customer: tickets by creation date, questions by the date they were recorded, and missed follow-ups beside them.
import {useEffect,useRef,useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {keepPreviousData,useQuery} from '@tanstack/react-query';
import {get} from '../lib/api.js';
import {useAddress} from '../lib/address.js';
import {useConversation} from '../conversation.jsx';
import {TaskRows,people} from '../followups.jsx';
import {useExactTicket,useExport} from '../exports.jsx';
import {useMe,useSession} from '../session.jsx';
import {Btn,Card,Denied,EditForm,Field,Figures,Head,Stats,Table,useDialogs,useKept} from '../ui.jsx';

export const ATTRIBUTES=['queryTypeId','parentId','childId','categoryId','productId','channel','country'];
const plural=(n,unit)=>n+' '+unit+(n===1?'':'s');
const sum=(x,y)=>(x>y?'+':'')+(x-y)+' vs previous period';
const change=(x,y,suffix='')=>x===null||y===null?'Unavailable':(x>y?'+':'')+(x-y).toFixed(suffix?1:0)+suffix+' vs comparison';
const DAY=date=>new Date(date+'T12:00:00Z').toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric',timeZone:'Asia/Kolkata'});
const span=(from,to)=>from===to?DAY(from):DAY(from)+' – '+DAY(to);
const when=v=>Number.isFinite(Date.parse(v))?new Date(v).toLocaleString('en-IN',{timeZone:'Asia/Kolkata',day:'numeric',month:'short',year:'numeric',hour:'numeric',minute:'2-digit'}):'—';
const shown=x=>x.name+(x.archived?' (archived)':'');
const checkDates=(from,to,today)=>{if(!from||!to)throw Error('Choose valid From and To dates.');if(from>to)throw Error('The end date must be on or after the start date.');if(to>today)throw Error('Choose a date on or before today.');};
const LAST='9999-12-31';

export default function Insights(){
 const {grants}=useMe();
 return grants.includes('insights')&&grants.includes('read')?<Report/>:<Denied title="Insights"/>;
}

function Report(){
 const [moved,setMoved]=useState(false),[at,lay]=useAddress('/insights','insights');
 const go=(changes,only)=>{if('view' in changes)setMoved(true);lay(changes,only);};
 const attributes=Object.fromEntries(ATTRIBUTES.map(k=>[k,at(k)]));
 return at('view')==='questions'?<Questions at={at} attributes={attributes} go={go} moved={moved}/>:<Tickets at={at} attributes={attributes} go={go} moved={moved}/>;
}

// Changing the report draws the tabs again; keyboard focus stays on the one that was chosen.
function Views({view,onChange,moved}){
 const own=useRef();
 useEffect(()=>{if(moved&&document.activeElement===document.body)own.current?.querySelector('.active')?.focus();},[moved,view]);
 return <div className="toolbar" ref={own}><div className="tabs" role="group" aria-label="Voice of the Customer reports">{[['tickets','Tickets'],['questions','Questions']].map(([id,label])=><button key={id} type="button" className={'tab '+(view===id?'active':'')} data-insight-view={id} aria-pressed={view===id} onClick={()=>{if(view!==id)onChange();}}>{label}</button>)}</div>
 <span className="meta">{view==='tickets'?'One primary category per ticket':'Each question counts, including immediate answers'}</span></div>;
}
const Notice=({text})=>text?<div className="callout warn" role="status">{text}</div>:null;
const Failed=({error,again})=><div className="callout error" role="alert">{error.message}{(!error.status||error.status>=500)&&again&&<> <button type="button" className="small" data-act="insights-again" onClick={()=>again()}>Try again</button></>}</div>;
const Updating=({on})=><span className="meta" role="status">{on?'Updating…':''}</span>;
const GONE='Removed from the list';

// ---- tickets ------------------------------------------------------------------------------
function Rank({n,g,max,child,open,tickets}){
 return <div className="rank"><span className="rank-num">{n}</span><div><button type="button" className="link-button" data-category-drill={g.id} onClick={open}>{g.name}</button><span className="sub">{g.id}{child&&' · '+g.parentName}</span>
  <div className="progress"><span style={{width:g.count/max*100+'%'}}/></div><button type="button" className="small quiet" data-category-tickets={g.id} onClick={tickets}>View {plural(g.count,'ticket')}</button></div><strong>{g.count}</strong></div>;
}

function Tickets({at,attributes,go,moved}){
 const navigate=useNavigate(),{modal,close}=useDialogs(),[open,setOpen]=useKept('insight-filters',false),[by,source]=[at('by'),at('source')];
 const query={from:at('from'),to:at('to'),...attributes,categoryId:'',owner:by,source};
 const {data,error,refetch,isPlaceholderData:changing,isFetching}=useQuery({queryKey:['insights','tickets',query],queryFn:()=>get('/insights/tickets',query),placeholderData:keepPreviousData});
 const reset=()=>go({},true),figures=useRef(),focus=useRef(false),save=useExport();
 useEffect(()=>{if(focus.current&&!changing){focus.current=false;figures.current?.focus();}},[changing,data]);
 const list=f=>navigate('/tickets?'+new URLSearchParams(Object.entries(f).filter(([,v])=>v)));
 const views=<Views view="tickets" moved={moved} onChange={()=>go({view:'questions',group:'',groupId:'',page:'',parentId:attributes.parentId==='unclassified'?'':attributes.parentId,unclassified:attributes.parentId==='unclassified'?'1':''})}/>;
 if(!data)return <><Head title="Voice of the Customer" sub={error?.status===422?'Choose a valid report period.':'Ticket creation dates end yesterday by default. Question reports include today by default.'}>{error&&<Btn label="Reset" action="ticket-period-reset" onClick={reset}/>}</Head>{views}{error?<Failed error={error} again={refetch}/>:<p role="status">Loading…</p>}</>;
 // The address holds the choices, also while their figures are still on the way. A category the server cleared leaves it with the next choice.
 const cleared=data.notice&&!changing?{parentId:data.filters.parentId||'',childId:data.filters.childId||''}:{};
 const file=path=>save(path,{params:{...query,...cleared,from:data.period.from,to:data.period.to},failed:e=>e.status===422&&refetch()}); // the dates on screen, also just after midnight
 const {metrics:m,previous:p,period:r,choices:c}=data,f={...attributes,...cleared},on=data.filters; // `on`: what the figures on screen stand for
 const set=changes=>go({...cleared,...changes,group:'',groupId:'',page:''});
 const pick=(k,v)=>{setOpen(true);set({[k]:v,categoryId:'',...(k==='queryTypeId'?{parentId:'',childId:''}:k==='parentId'?{childId:''}:{})});};
 const named=(rows,id)=>rows.find(x=>x.id===id)?.name;
 const active=[f.parentId&&(f.parentId==='unclassified'?'Needs classification':named(c.parents,f.parentId)||GONE),f.childId&&(named(c.children,f.childId)||GONE),f.queryTypeId&&(named(c.queryTypes,f.queryTypeId)||GONE),f.productId&&(named(c.products,f.productId)||GONE),f.channel,f.country].filter(Boolean);
 const choose=(label,k,rows,all)=><div><label htmlFor={'category-insight-'+k}>{label}</label><select id={'category-insight-'+k} className="date-filter" data-insight-filter={k} value={f[k]||''} onChange={e=>pick(k,e.target.value)}><option value="">{all}</option><Options rows={rows} value={f[k]} changing={changing}/></select></div>;
 const ranked=(rows,from,to,child)=>rows.length?rows.map((g,i)=>{
  const scope={from,to,queryTypeId:g.queryTypeId,parentId:g.parentId,childId:child?g.childId:on.childId||'',categoryId:child?g.parentId==='unclassified'?'':g.childId||g.parentId:'',productId:on.productId,channel:on.channel,country:on.country};
  return <Rank key={g.id} n={i+1} g={g} max={rows[0].count} child={child} open={()=>{if(child)return list(scope);focus.current=true;set({...scope,categoryId:''});}} tickets={()=>list(scope)}/>;
 }):<p>No complaints match these filters.</p>;
 const compare=()=>modal('Compare an inclusive date range',<EditForm save="Apply comparison" submit={v=>{checkDates(v.from,v.to,r.today);set({from:v.from,to:v.to});close();}}>
  <Field label="From date (IST)" name="from" value={r.from} type="date" required/><Field label="To date (IST)" name="to" value={r.to} type="date" required/>
  <div className="wide callout">Compare with the immediately preceding period of equal length. Ticket charts use the original ticket-created date. Missed follow-ups use the first missed task deadline. Today is partial.</div></EditForm>);
 const fixed=(x,unit='')=>x===null?'—':x.toFixed(1)+unit;
 return <><Head title="Voice of the Customer" sub="Ticket creation dates end yesterday by default. Question reports include today by default."><Btn label="Compare dates" action="date-range" onClick={compare}/>{data.mayExport&&<Btn label="Export this cohort" action="insight-export" disabled={changing||!m.tickets} onClick={()=>file('/exports/insights/tickets')}/>}</Head>
  {views}<Notice text={data.notice}/>{(at('q')||at('status'))&&<p className="meta">Question search and answer status apply in Questions only.</p>}{error&&<Failed error={error} again={refetch}/>}
  <div className="toolbar"><span className="badge blue">{r.from} to {r.to} · IST{r.partial&&' · Today is partial'} · {r.days} inclusive {r.days===1?'day':'days'}</span><span className="meta">Compare {r.previousFrom} to {r.previousTo}</span><button type="button" id="ticket-period-reset" onClick={reset}>Reset</button><Updating on={isFetching}/></div>
  <details id="category-report-filters" className="callout spaced" open={open} onToggle={e=>{if(e.currentTarget.open!==open)setOpen(e.currentTarget.open);}}><summary><strong>Filter categories, products and channels</strong> · <span className="sub">{active.length?active.join(' · '):'All categories, products, channels and countries'}</span></summary>
   <div className="form-grid spaced">{choose('Main category','parentId',[...c.parents,{id:'unclassified',name:'Needs classification'}],'All main categories')}{choose('Child category','childId',c.children,'All child categories')}{choose('Query type','queryTypeId',c.queryTypes,'All query types')}{choose('Product','productId',c.products,'All products')}{choose('Channel','channel',c.channels,'All channels')}{choose('Country','country',c.countries,'All countries')}</div>
   <div className="form-footer"><button type="button" id="category-insight-clear" onClick={()=>set(Object.fromEntries(ATTRIBUTES.map(k=>[k,''])))}>Clear category and attribute filters</button></div></details>
  <Figures own={figures} changing={changing}>
  <Stats items={[['Tickets created',m.tickets,change(m.tickets,p.tickets)],['Customer complaints',m.complaints,change(m.complaints,p.complaints)],['Late resolutions',m.late,'Within this created-date cohort'],['Resolved on time',m.onTimeRate===null?'—':m.onTimeRate.toFixed(1)+'%',change(m.onTimeRate,p.onTimeRate,' percentage points')]]}/>
  <div className="ranking-grid">{data.windows.map(w=><Card key={w.days} title={`Top 10 complaints · last ${w.days} days`}>{ranked(on.parentId?w.children:w.parents,w.from,w.to,!!on.parentId)}<div className="chart-caption">{w.total} complaints · {w.from} to {w.to}<br/>{on.parentId?'Child categories for selected main category':'Main categories · includes child tickets'}. Each ticket counted once.</div></Card>)}</div>
  <div className="two-col spaced"><Card title="Selected period · main category rollup">{ranked(data.parents,r.from,r.to,false)}</Card><Card title="Selected period · child category breakdown">{ranked(data.children,r.from,r.to,true)}<p className="meta">Select a main category to narrow this breakdown. Categories without children remain visible.</p></Card></div>
  <div className="two-col spaced"><Card title="Resolution & friction">
    <div className="queue-item"><h4>{fixed(m.medianHours)} hours · median from ticket creation</h4><p>{m.medianDenominator} valid resolved tickets. On-time rate denominator: {m.resolvedDenominator} resolved tickets with a valid target.</p></div>
    <div className="queue-item"><h4>{m.openOverdue} open tickets past their resolution target</h4><p>Measured now in IST, within this created-date cohort.</p></div>
    <div className="queue-item"><h4>{m.enquiries} enquiries · {m.unclassified} need classification</h4><p>Unclassified tickets stay in totals. Test tickets are excluded.</p></div>
    <div className="queue-item"><h4>{fixed(m.receiptWaitHours,' h')} · median from first receipt to resolution</h4><p>{m.receiptCount} resolved cases with a reliable receipt. Median entry lag · {fixed(m.entryLagMinutes,' min')} across {m.lagCount} entries. Legacy targets stay unchanged.</p></div>
    <div className="queue-item"><h4>Data coverage: {m.timestampCoverage===null?'—':Math.round(m.timestampCoverage)+'%'}</h4><p>Tickets with valid created and received timestamps. Outcomes reflect the current recorded state, not historical status at a cutoff.</p></div></Card>
   <Card title="How category history is counted"><p>{data.policy}</p><p>Renaming a category changes its displayed name, not its identity. Moving a child moves its tickets to the current parent rollup. CSV includes separate current and recorded parent/child IDs and names.</p><p className="meta">Legacy snapshots are labelled as backfilled; they do not prove the original parent before capture.</p></Card></div>
  <div className="callout spaced">All filters apply to the selected period and to each Top 10 window. The 7, 30 and 60 day windows end yesterday in IST and overlap. Date comparison uses the previous equal-length period. Selecting an Enquiry-only query type correctly shows no complaint rankings.</div></Figures>
  <Missed changing={changing} save={data.mayExportMissed&&(()=>file('/exports/insights/missed'))} data={data.missed} r={r} by={by} source={source} go={go} all={()=>navigate('/tasks?'+new URLSearchParams(Object.entries({view:'Missed in period',from:r.from,to:r.to,by,kind:source,...f}).filter(([,v])=>v)))}/>
  {data.safety&&<Safety rows={data.safety}/>}</>;
}

function Options({rows,value,changing}){
 return <>{value&&!changing&&!rows.some(x=>x.id===value)&&<option value={value}>{GONE}</option>}{rows.map(x=><option key={x.id} value={x.id}>{shown(x)}</option>)}</>;
}

function Missed({data:d,r,by,source,go,all,changing,save}){
 const diff=d.previous?(d.total>d.previous?'+':'')+(d.total-d.previous)+' vs preceding equal period':d.total?'New vs preceding equal period':'No change';
 return <Card title="Missed follow-ups"><p>First missed deadline between <strong>{r.from}</strong> and <strong>{r.to}</strong>, IST. Each task is counted once, even after it is rescheduled or completed late. Ticket filters, including query type, apply to linked tasks. The period uses the missed deadline, independent of ticket creation date.</p>
  {d.total>0&&<p className="field-hint">Average times across distinct linked cases · valid / total. Entry from receipt to logging {d.timing.entry}. Customer wait from receipt to resolution {d.timing.wait}. Delay beyond the resolution deadline {d.timing.delay}. Open or invalid intervals are excluded. Misses count follow-up deadlines, even after recovery.</p>}
  <div className="toolbar spaced"><select id="report-owner" aria-label="Follow-up report responsible person" value={by} onChange={e=>go({by:e.target.value})}><option value="">All responsible people at missed deadline</option><Options rows={people(d.people).map(([id,name])=>({id,name}))} value={by}/></select>
   <select id="report-source" aria-label="Follow-up report task type" value={source} onChange={e=>go({source:e.target.value})}><option value="">All</option><Options rows={d.sources.map(s=>({id:s,name:s}))} value={source}/></select></div>
  <Figures changing={changing}><Stats items={[['Missed in selected period',d.total,diff],['Completed after a miss',d.completed,'Historical breaches remain visible'],['Overdue now',d.overdue,'Open tasks at the current time'],['Linked tickets',d.tickets,'Separate from the task count']]}/>
  <div className="actions"><Btn label="View all missed tasks" action="task-view" arg="Missed in period" onClick={all}/>{save&&<Btn label="Export missed follow-ups" action="report-export" disabled={!d.total} onClick={save}/>}</div>
  <div className="spaced"><TaskRows rows={d.rows}/></div><p className="field-hint">{d.total} matching tasks; showing up to 5. {d.unknown} imported sample tasks lack earlier history and are excluded from historical totals. They remain in current operational queues.</p></Figures></Card>;
}

const Safety=({rows})=><Card title="Safety and quality · manager review"><p>First flag in the selected dates (IST). One case per ticket for each recorded SKU. Repeat means another flagged ticket for the same SKU and country. A flag does not establish cause.</p>
 {rows.length?<Table headers={['Country / SKU','Cases / repeats','Awaiting manager','Customer update due','Mean first review','Action taken / cleared','Outcomes recorded']}>{rows.map(r=><tr key={r.country+r.sku}><td>{r.country}<span className="sub">{r.sku}</span></td><td>{r.cases} / {r.repeats??'—'}</td><td>{r.open}</td><td>{r.awaitingOutcome}</td><td>{r.meanMinutes===null?'—':r.meanMinutes+' min'}</td><td>{r.actions} / {r.cleared}</td><td>{r.completed}</td></tr>)}</Table>:<p className="field-hint">No matching safety flags. Include today to review new reports.</p>}</Card>;

// ---- questions ----------------------------------------------------------------------------
const MODES=[['topics','Topics'],['products','Products'],['together','Asked together'],['windows','7 / 30 / 60 days']];

function Questions({at,attributes,go,moved}){
 const {mode:desk}=useSession();
 const navigate=useNavigate(),mail=useConversation(),[open,setOpen]=useKept('voc-filters',false),[mode,kind]=[at('mode')||'topics',at('kind')||'enquiries'],group=at('group');
 const query={from:at('from'),to:at('to'),q:at('q'),linked:at('linked')?'true':'',status:at('status'),mode,kind,group,groupId:at('groupId'),page:/^[1-9]\d{0,5}$/.test(at('page'))?at('page'):'',...attributes,categoryId:''};
 const {data,error,refetch,isPlaceholderData:changing,isFetching}=useQuery({queryKey:['insights','questions',query],queryFn:()=>get('/insights/questions',query),placeholderData:keepPreviousData});
 // Dates and search wait for Apply. Anything pressed before that applies them first or asks for it.
 const applied={from:data?.period.from||query.from,to:data?.period.to||query.to,q:query.q,linked:!!query.linked},mark=JSON.stringify(applied);
 const [draft,setDraft]=useState({mark,...applied}),[wrong,setWrong]=useState('');
 if(draft.mark!==mark){setDraft({mark,...applied});setWrong('');}
 const edited=draft.from!==applied.from||draft.to!==applied.to||draft.q.trim()!==applied.q;
 const typed=draft.q.trim();
 const exact=useExactTicket(typed);
 const pending=()=>{try{checkDates(draft.from,draft.to,data?.period.today||LAST);setWrong('');}catch(e){setWrong(e.message);return null;}
  const own=draft.from!==applied.from||draft.to!==applied.to;
  return {...(own?{from:draft.from,to:draft.to}:{}),q:typed,linked:exact&&draft.linked?'1':''};};
 const save=useExport(),reset=()=>{setDraft({...draft,mark:''});setWrong('');go({view:'questions'},true);},matches=useRef(),focus=useRef(false);
 useEffect(()=>{if(focus.current&&!changing){focus.current=false;matches.current?.focus();}},[changing,data]);
 const clean={group:'',groupId:'',page:''};
 const cleared=data?.notice&&!changing?{parentId:data.filters.parentId||'',childId:data.filters.childId||''}:{};
 const set=changes=>go({...cleared,...clean,...changes});
 const act=changes=>{const more=pending();if(more)set({...more,...changes});};
 const show=changes=>{if(edited)return setWrong('Apply the edited search or dates before opening a result.');focus.current=true;go({...cleared,...changes});};
 const views=<Views view="questions" moved={moved} onChange={()=>{
  if(!data){let own=true;try{checkDates(query.from,query.to,LAST);}catch{own=false;}return go({...clean,...(own?{}:{from:'',to:''}),view:'',unclassified:''});} // these figures could not be read; the other report still can
  const more=pending();if(!more)return;const s=data?.selection,drilled=group&&s?.name;go({...clean,...more,...(drilled?{from:s.from,to:s.to}:{}),view:'',unclassified:''});}}/>;
 const file=part=>{
  if(edited)return setWrong('Apply your changes before downloading.');
  if(draft.linked!==applied.linked)return setWrong('Apply the selected ticket scope before downloading.');
  save('/exports/insights/questions/'+part,{params:{...query,...cleared,page:'',from:data.period.from,to:data.period.to,today:data.period.today},failed:e=>[409,422].includes(e.status)&&refetch()});
 };
 const button=(part,label,n)=>data?.mayExport&&<button type="button" data-voc-export={part} disabled={changing||!n} onClick={()=>file(part)}>{label}</button>;
 const head=<Head title="Voice of the Customer" sub="Questions by date recorded in IST. Today’s figures are partial.">{button('summary','Summary CSV',data?.metrics.questions)}{button('questions','Questions CSV',data?.metrics.questions)}</Head>;
 if(!data)return <>{head}{views}{error?<><Failed error={error} again={refetch}/><Btn label="Reset" action="voc-clear" onClick={reset}/></>:<p role="status">Loading…</p>}</>;
 const {metrics:m,previous:p,period:r,coverage:v,cohort,choices:c,selection:s}=data,f={...attributes,...cleared};
 const active=[];
 const picker=(k,label,rows,all,value=f[k]||'')=>{if(value)active.push(rows.find(x=>x.id===value)?.name||(value==='unclassified'?'Needs classification':GONE));
  return <div><label htmlFor={'voc-'+k}>{label}</label><select id={'voc-'+k} name={k} data-voc-filter={k} value={value} onChange={e=>{setOpen(true);act({[k]:e.target.value,...(k==='queryTypeId'?{parentId:'',childId:''}:k==='parentId'?{childId:''}:{})});}}><option value="">{all}</option><Options rows={rows} value={value} changing={changing}/></select></div>;};
 const pickers=<>{picker('queryTypeId','Query type',c.queryTypes,'All types')}{picker('parentId','Main category',c.parents,'All main categories')}{picker('childId','Child category',c.children,'All child categories')}{picker('productId','Product',c.products,'All products')}{picker('channel','Channel',c.channels,'All channels')}{picker('country','Country',c.countries,'All countries')}{picker('status','Answer status',c.statuses,'All statuses',query.status)}</>;
 const named=(rows,id)=>rows.find(x=>x.id===id)?.name;
 const scope=[data.search==='search'?'':data.search==='ticket_with_linked'?'Including linked tickets':'Exact ticket only',f.country||'All countries',f.channel||'All channels',named(c.queryTypes,f.queryTypeId),named(c.parents,f.parentId)?.split(' > ').at(-1),named(c.children,f.childId)?.split(' > ').at(-1),named(c.products,f.productId),query.status,query.q&&'Search '+query.q].filter(Boolean).join(' · ');
 const pairOf=unit=>g=>unit==='conversations'?g.name.split(' + ').map(x=>x.split(' > ').at(-1)).join(' + '):g.name;
 const ranks=(title,rows,name,unit='tickets',empty='No matching questions.')=><Card key={name} title={title}>{rows.length?rows.map((g,i)=><div key={g.id} className="rank"><span className="rank-num">{i+1}</span><div>
   <button type="button" className="link-button" data-voc-group={name} data-id={g.id} title={g.name} aria-label={g.name+' · '+plural(g.count,unit.slice(0,-1))} onClick={()=>show({group:name,groupId:g.id,page:''})}>{pairOf(unit)(g)}</button>
   <div className="progress"><span style={{width:100*g.count/rows[0].count+'%'}}/></div><span className="meta">{plural(g.questions,'question')} · {plural(g.count,unit.slice(0,-1))}</span></div><strong>{g.count}</strong></div>):<p className="meta">{empty}</p>}</Card>;
 const g=data.groups,ready=mode==='windows'?g.windows:mode==='topics'?g.topics:mode==='products'?g.products:g.together;
 const parts=[['Immediate',m.immediate,'immediate'],['Answered later',m.answeredLater,'later'],['Follow-up pending',m.pending,'pending']],share=n=>m.questions?(100*n/m.questions).toFixed(1)+'%':'—';
 return <>{head}{views}<div className="voc-report"><Notice text={data.notice}/>{at('unclassified')&&<div className="callout warn">The ticket classification queue is separate. Questions shows all matching recorded topics. Tickets without any questions are excluded.</div>}{error&&<Failed error={error} again={refetch}/>}
  <div className="voc-controls"><form id="voc-dates" className="voc-fields" onSubmit={e=>{e.preventDefault();act({});}}>
    <div><label htmlFor="voc-from">From (IST)</label><input id="voc-from" name="from" type="date" value={draft.from} max={r.today} required onChange={e=>setDraft({...draft,from:e.target.value})}/></div>
    <div><label htmlFor="voc-to">To (IST)</label><input id="voc-to" name="to" type="date" value={draft.to} max={r.today} required onChange={e=>setDraft({...draft,to:e.target.value})}/></div>
    <div className="voc-search"><label htmlFor="voc-search">Search questions</label><input id="voc-search" name="q" type="search" maxLength={250} value={draft.q} placeholder="Topic, ticket, email, phone, order…" onChange={e=>setDraft({...draft,q:e.target.value,linked:false})}/></div>
    <div id="voc-related" hidden={!exact}><label className="check"><input id="voc-links" type="checkbox" checked={draft.linked} onChange={e=>setDraft({...draft,linked:e.target.checked})}/> Include linked tickets</label></div>
    <button className="primary" type="submit">Apply</button><button type="button" id="voc-clear" onClick={reset}>Reset</button></form>
   <div id="voc-error" role="alert" className="danger">{wrong}</div>
   <details id="voc-filters" open={open} onToggle={e=>{if(e.currentTarget.open!==open)setOpen(e.currentTarget.open);}}><summary><strong>Filters</strong> · {active.length?active.join(' · '):'All categories, products, channels, countries and statuses'}</summary><div className="voc-attributes spaced">{pickers}</div></details></div>
  <div className="meta spaced">{scope} · {r.partial&&'Today is partial · '}Questions use the recorded date and include today by default. Search and answer status apply only here. Ticket reports use creation dates and end yesterday by default.</div>
  <div className="toolbar"><span className="badge blue">{span(r.from,r.to)} · {plural(r.days,'day')}</span><span className="meta">Previous period · {span(r.previousFrom,r.previousTo)}</span><Updating on={isFetching}/></div>
  <Figures changing={changing}>
  {!m.questions&&!data.captured&&<div className="callout spaced"><strong>No questions captured in this demo session yet.</strong> {desk==='demo'?'Try the four-question example in Sample journeys.':'Try the four-question example in the Version 7.4 plan.'} Past tickets stay in the Tickets report until an agent records individual questions.{data.mayWork&&<> <Btn label="Try incoming email" action="v7-sample" cls="small" onClick={mail.sample}/></>}</div>}
  <Stats items={[['Questions',m.questions,sum(m.questions,p.questions)],['Answered immediately',m.immediate,sum(m.immediate,p.immediate)],['Follow-up pending',m.pending,m.overdue+' overdue · '+sum(m.pending,p.pending)],['Distinct tickets',m.tickets,plural(m.contacts,'conversation')+' · Ticket change '+(m.tickets>=p.tickets?'+':'')+(m.tickets-p.tickets)+' vs previous period']]}/>
  <div className="voc-outcomes"><div className="voc-bars" aria-hidden="true">{m.questions>0&&parts.map(([,n,k])=><div key={k} className={'voc-'+k} style={{width:100*n/m.questions+'%'}}/>)}</div><div className="voc-legend">{parts.map(([name,n,k])=><span key={k}><i className={'voc-'+k} aria-hidden="true"/>{name} <strong>{n}</strong> · {share(n)}</span>)}<span>{m.perContact===null?'—':m.perContact.toFixed(1)} questions per conversation</span></div></div>
  <div className="toolbar"><div className="tabs" role="group" aria-label="Question breakdown">{MODES.map(([id,label])=><button key={id} type="button" className={'tab '+(id===mode?'active':'')} data-voc-mode={label} aria-pressed={id===mode} onClick={()=>act({mode:id==='topics'?'':id})}>{label}</button>)}</div><span className="meta">Select a result to see its questions</span></div>
  {!ready?<p role="status">Loading…</p>:mode==='windows'?<><div className="toolbar"><div className="tabs" role="group" aria-label="Ranking type">{['enquiries','complaints'].map(k=><button key={k} type="button" className={'tab '+(kind===k?'active':'')} data-voc-kind={k} aria-pressed={kind===k} onClick={()=>act({kind:k==='enquiries'?'':k})}>Top 10 {k}</button>)}</div>{button('rankings','Rankings CSV',g.windows.some(w=>w.groups.length))}</div><p className="meta">These windows end today in IST and use the search and attribute filters.</p>
    <div className="ranking-grid">{g.windows.map(w=>ranks('Last '+w.days+' days',w.groups,kind+':'+w.days,'tickets',`No matching ${kind}.`))}</div></>
   :mode==='together'?<>{ranks('Top 10 topic pairs in the same conversation',g.together,'together','conversations','No conversations have two distinct topics in this selection.')}<p className="meta">Each pair counts once per conversation, including related tickets. Both topics must match the filters.</p></>
   :<><div className="two-col">{mode==='products'?<>{ranks('Most enquired products',g.products,'products','tickets','No products linked to the matching enquiries.')}{ranks('Products compared',g.comparisons,'comparisons','tickets','No enquiry in this selection has two or more products.')}</>:<>{ranks('Top 10 main categories',g.parents,'parents')}{ranks('Top 10 topics',g.topics,'topics')}</>}</div>
    <p className="meta">{mode==='products'?'Enquiries only. Products selected on the same question form a pair. Each pair counts once per ticket.':'A ticket counts once per category or topic. Repeated questions still count in question totals. Topics include child categories and direct main categories.'}</p></>}
  <div className="spaced" id="voc-matches" tabIndex={-1} ref={matches}><Card title={s.name||'Matching questions'} actions={s.name&&<><button type="button" id="voc-all" onClick={()=>show(clean)}>Clear selection</button>{button('selection','Selection CSV',s.metrics.questions)}</>}>
   <p className="meta">{span(s.from,s.to)} · {plural(s.metrics.questions,'question')} · {plural(s.metrics.tickets,'distinct ticket')} · {plural(s.metrics.contacts,'conversation')}</p>
   {s.rows.length?<><Table headers={['Ticket · IST','Question and products','Channel','Answer · IST']}>{s.rows.map(q=><tr key={q.id}><td><button type="button" className="link-button" data-voc-ticket={q.ticketId} onClick={()=>edited?setWrong('Apply the edited search or dates before opening a result.'):navigate('/tickets/'+q.ticketId)}>{q.ticketId}</button><span className="sub">{q.id}</span><span className="sub">{when(q.at)}</span></td>
     <td><strong>{q.category}</strong>{q.text&&<div className="voc-text">{q.text}</div>}<span className="sub">{q.products.join(' · ')}</span></td><td>{q.channel}<span className="sub">{q.country}</span></td>
     <td><span className={'badge '+(q.answered?'green':q.overdue?'red':'amber')}>{q.answered?q.immediate?'Immediate':'Answered later':q.overdue?'Overdue':'Follow-up'}</span><span className="sub">{q.by}</span><span className="sub">{!q.answered&&'Due '}{when(q.when)}</span></td></tr>)}</Table>
    {s.pages>1&&<div className="table-footer"><button className="small" type="button" data-voc-page={s.page-1} disabled={changing||s.page===1} onClick={()=>show({page:String(s.page-1)})}>Previous</button><span role="status">Page {s.page} of {s.pages} · {s.metrics.questions} questions</span><button type="button" className="small" data-voc-page={s.page+1} disabled={changing||s.page===s.pages} onClick={()=>show({page:String(s.page+1)})}>Next</button></div>}</>
    :<p>No recorded questions match. Check the dates and filters or add questions from a ticket.</p>}</Card></div>
  <p className="meta">Matching questions per ticket created in this period · {cohort.perTicket===null?'—':Number(cohort.perTicket.toFixed(2))} ({cohort.questions} matching questions recorded in these dates on {cohort.tickets} tickets created in this period and market).</p>
  <p className="meta">Coverage for tickets created in the selected dates and country, across all channels and topics. Recorded questions appear on {v.covered} of {plural(v.tickets,'ticket')}. Tickets without questions ({v.withoutQuestions}) contribute only to ticket reports.{v.missingTime>0&&' Date trends exclude '+plural(v.missingTime,'undated question')+'.'}</p>
  <p className="meta">Answers reflect current status. Linked tickets share one conversation. Test tickets are excluded. The summary CSV groups the selected period by topic, product and pairs. Groups overlap.</p></Figures></div></>;
}
