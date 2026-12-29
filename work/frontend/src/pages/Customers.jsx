import {useNavigate,useParams} from 'react-router-dom';
import {keepPreviousData,useQuery,useQueryClient} from '@tanstack/react-query';
import {get,idIn,post,reload} from '../lib/api.js';
import {useCorrections} from '../corrections.jsx';
import {TicketRows} from '../tickets.jsx';
import {Badge,Btn,Card,EditForm,Field,Head,SearchBox,Select,Table,useDialogs,useKept} from '../ui.jsx';

const Problem=({error})=><div className="callout error" role="alert">{error.message}</div>;

export function AddCustomer({countries,pausedMarkets,prefill={},after}){
 return <EditForm save="Save customer" submit={async(v,{key,at})=>after((await post('/customers',{...v,differentPerson:!!v.differentPerson},key)).id,at)}>
  <Field label="Customer name" name="name" required maxLength={120}/><Field label="Email (or enter a phone below)" name="email" type="email" value={prefill.email} maxLength={254}/>
  <Field label="Phone with country code" name="phone" value={prefill.phone} maxLength={40}/><Select label="Country" name="country" options={countries}/>
  {pausedMarkets&&<div className="wide callout">Contacts from archived markets use the monitored referral queue.</div>}
  <div className="wide"><label className="check"><input type="checkbox" name="differentPerson"/>If this contact is shared, I have confirmed this is a different person</label><p className="field-hint">An existing match must be reviewed first. Never create another record for the same person.</p></div></EditForm>;
}

function List(){
 const navigate=useNavigate(),client=useQueryClient();
 const {modal,toast,start,once,opening}=useDialogs();
 const [q,setQ]=useKept('customers','');
 const {data,error}=useQuery({queryKey:['customers',q],queryFn:()=>get('/customers',{q}),placeholderData:keepPreviousData});
 const open=id=>navigate('/customers/'+id);
 const add=()=>modal('Add a customer',<AddCustomer {...data} after={async(id,at)=>{const here=at.here();at.close();const still=start();await reload(client);if(here&&still.here())open(id);toast('Customer added to the shared directory.');}}/>);
 const importHistory=()=>opening(()=>get('/customers/import'),batch=>{
  const publish=()=>once('publish',async()=>{const at=start();try{const done=await post('/customers/import');at.close();await reload(client);toast(done.imported?'One historical ticket imported; customer history updated.':'This source ticket was already imported; no duplicate created.');}catch(e){toast(e.message);}});
  modal('Preview history import',<><div className="callout good">Demonstration batch · 3 synthetic source rows. Real file ingestion belongs to the implementation phase.</div>
   <Table headers={['Source row','Match','Proposed handling']}>{batch.rows.map(r=><tr key={r[0]}>{r.map(c=><td key={c}>{c}</td>)}</tr>)}</Table>
   <p className="meta">Publishing imports one safe ticket, skips one stale update and holds one ambiguous record. Repeating this batch does not duplicate the ticket.</p></>,batch.mayPublish&&<Btn label="Publish safe demo row" action="import-publish" cls="primary" onClick={publish}/>);
 }).catch(e=>toast(e.message));
 return <><Head title="Customers" sub="One shared directory · Historical tickets and new enquiries together.">{data?.mayImport&&<Btn label="Import history" action="import" onClick={importHistory}/>}{data?.mayAdd&&<Btn label="+ New customer" action="customer-add" cls="primary" onClick={add}/>}</Head>
  <div className="toolbar"><SearchBox id="customer-search" placeholder="Search name, email, phone, order or ticket..." aria-label="Search customers" value={q} onChange={setQ}/></div>
  {error&&<Problem error={error}/>}
  {data&&<Table headers={['Customer','Contact','History','Actions']}>{data.rows.map(c=><tr key={c.id}><td><Btn label={c.name} action="customer" arg={c.id} cls="link" onClick={()=>open(c.id)}/><span className="sub">{c.id} · {c.country}</span></td><td>{c.email}<span className="sub">{c.phone}</span></td>
   <td>{c.history} tickets{c.mergedInto&&' · linked to '+c.mergedInto}</td><td><Btn label="View history →" action="customer" arg={c.id} cls="small" onClick={()=>open(c.id)}/></td></tr>)}</Table>}</>;
}

function Detail({id}){
 const navigate=useNavigate();
 const {data:c,error}=useQuery({queryKey:['customer',id],queryFn:()=>get('/customers/'+idIn(id))});
 const change=useCorrections();
 if(error)return <><Head title="Customers" sub="One shared directory · Historical tickets and new enquiries together."/><Problem error={error}/></>;
 if(!c)return <p role="status">Loading…</p>;
 return <><Head title={c.name} sub={`${c.id} · Shared Phoenix customer history across the three stores`}><Btn label="New issue for this customer" action="new" arg={c.id} cls="primary" onClick={()=>navigate('/new?customer='+c.id)}/></Head>
  <div className="columns"><section className="card"><div className="card-head"><h2>All customer tickets</h2><Badge>{c.tickets.length+' records'}</Badge></div><TicketRows rows={c.tickets}/></section>
   <Card title="Customer details"><dl className="fact-list"><dt>Email</dt><dd>{c.email}</dd><dt>Phone</dt><dd>{c.phone}</dd><dt>Country</dt><dd>{c.country}</dd>{c.financialReference&&<><dt>Verified refund reference</dt><dd>{c.financialReference}</dd></>}<dt>Aliases retained</dt><dd>{c.aliases.join(', ')||'None'}</dd></dl>
    <div className="callout spaced">Matching contact details do not prove that two people are the same person.</div>
    {c.waiting.map(r=><div key={r.id} className="callout warn spaced">{r.field} change waiting · <Btn label={r.id+' · '+r.status} action="correction-review" arg={r.id} cls="link" onClick={()=>change.review(r.id)}/></div>)}
    <div className="actions spaced">{c.mergedInto?<Btn label={'Open surviving record '+c.mergedInto} action="customer" arg={c.mergedInto} onClick={()=>navigate('/customers/'+c.mergedInto)}/>:<>
     {c.mayCorrect&&<><Btn label="Request correction" action="correction" arg={id} onClick={()=>change.request(id)}/><Btn label="Correct phone" action="correction-phone" arg={id} onClick={()=>change.request(id,'phone')}/><Btn label="Refund identity" action="correction-financial" arg={id} onClick={()=>change.request(id,'financial')}/></>}
     {c.mayMerge&&<Btn label="Review possible duplicate" action="merge" arg={id} onClick={()=>change.duplicates(id)}/>}</>}
     {c.linked.map(x=><p key={x.id}>Linked history · {x.name} {x.id} {c.mayMerge&&<Btn label="Undo merge" action="merge-undo" arg={id+'|'+x.id} cls="small" onClick={()=>change.merge(id,x.id,true)}/>}</p>)}</div></Card></div></>;
}

export default function Customers(){
 const {id}=useParams();
 return id?<Detail key={id} id={id}/>:<List/>;
}
