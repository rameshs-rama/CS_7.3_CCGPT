// Find a store order, compare it with the ticket or caller, then link it. The stores are synthetic and never changed.
import {useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {useQueryClient} from '@tanstack/react-query';
import {get,idIn,post,reload} from './lib/api.js';
import {fmt} from './lib/format.js';
import {Area,Badge,Btn,EditForm,Note,Table,useDialogs,useLive} from './ui.jsx';

const Box=({warn,children,...rest})=><div className={'callout spaced'+(warn?' warn':'')} {...rest}>{children}</div>;

// `use` receives the chosen order when there is no ticket yet: New Query fills in the customer, order and product.
export function useShopify(use){
 const {modal,close,toast,opening,start}=useDialogs(),client=useQueryClient(),navigate=useNavigate();
 const load=async(ask,show)=>{try{await opening(ask,show);}catch(e){toast(e.message);}};
 const open=(ticket='',first='')=>load(()=>get('/shopify/lookup',{ticket}),f=>modal('Shopify customer and order lookup',<Lookup stores={f.stores} first={first||f.email} review={id=>review(id,ticket)}/>,<Btn label="Close" action="close" onClick={close}/>));
 const review=(id,ticket)=>load(()=>get('/shopify/orders/'+idIn(id),{ticket}),o=>modal(`Review ${o.name} · ${o.store}`,<Review o={o} save={async(v,{key,at})=>{
  if(!o.ticket){at.close();if(o.known&&use)use(o,o.lines.find(l=>l.id===v.lineId));else navigate('/new');return;}
  try{await post(`/tickets/${o.ticket.id}/shopify-link`,{version:o.ticket.version,storeId:o.storeId,orderId:o.id,lineId:v.lineId,sourceVersion:o.version,customerId:o.ticket.customerId,identityConfirmed:!!v.identityConfirmed,productConfirmed:!!v.productConfirmed,identityEvidence:v.identityEvidence,reason:v.reason||''},key);}
  catch(e){if(e.status===409)reload(client);throw e;}
  at.close();start();await reload(client);toast('Shopify source linked. Existing service approvals and amounts are unchanged.');
 }}/>));
 return {open};
}

function Lookup({stores,first,review}){
 const live=useLive(),[found,setFound]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const search=async e=>{
  e.preventDefault();
  if(busy)return;
  const v=Object.fromEntries(new FormData(e.currentTarget));
  setBusy(true);setError('');
  try{const r=await get('/shopify/orders',{q:v.q,store:v.store});if(live.current)setFound(r);}
  catch(problem){if(live.current){setFound(null);setError(problem.message);}}
  finally{if(live.current)setBusy(false);}
 };
 return <><p>Read-only context from the three Phoenix stores. Current results are synthetic.</p>
  <form id="v7-shop-search" onSubmit={search}><div className="form-grid"><div><label htmlFor="v7-shop-query">Email, international phone or order reference</label><input id="v7-shop-query" name="q" defaultValue={first} placeholder="Try maya.demo@example.com or #1001" maxLength={300} required/></div>
   <div><label htmlFor="v7-shop-market">Store</label><select id="v7-shop-market" name="store"><option value="all">All three stores</option>{stores.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></div></div>
   <div className="actions spaced"><button className="primary" type="submit" aria-disabled={busy}>{busy?'Searching…':'Search stores (demo)'}</button></div></form>
  <div className="form-error" role="alert">{error}</div>
  <div id="v7-shop-results" className="spaced" aria-live="polite">{found?<Results r={found} review={review}/>:<Box>Search before selecting an order. Same email or order number can return different people or stores.</Box>}</div></>;
}

const Results=({r,review})=><>{r.errors.map(e=><Box key={e.store} warn data-store-error={e.store}><strong>{e.store}</strong> · {e.message}</Box>)}
 {r.needsCountryCode&&<Box warn>For a phone lookup, include the international country code, for example +44. We do not guess the country.</Box>}
 <Table headers={['Store searched','Available history','Lookup status']}>{r.coverage.map(c=><tr key={c.store}><td>{c.store}</td><td>{c.history}</td><td><Badge>{c.status}</Badge><span className="sub">Last checked {fmt(c.lastCheckedAt)}</span></td></tr>)}</Table>
 <p className="field-hint">Limited history or missing access can hide records. No match does not prove that the customer has never purchased.</p>
 {r.rows.length?<Table headers={['Store / order','Customer / identity','Items / source status','Action']}>{r.rows.map(o=><tr key={o.id} data-order={o.id}>
  <td><strong>{o.store}</strong><span className="sub">{o.name} · {fmt(o.createdAt)}</span><span className="sub">{o.sourceDomain}</span></td>
  <td>{o.customer||'Guest / identity unavailable'}<span className="sub">{o.email||'Contact unavailable'}</span><Badge>{o.identityState}</Badge><span className="sub">{o.customers} CS customer match(es) · {o.tickets} past ticket(s)</span></td>
  <td>{o.lines.map((l,i)=><div key={i}>{l.title} × {l.quantity}</div>)}<span className="sub">{o.currency} · {o.paymentStatus} · {o.fulfillmentStatus}</span></td>
  <td><Btn label="Review order" action="v7-shop-order" arg={o.id} cls="small" onClick={()=>review(o.id)}/></td></tr>)}</Table>
  :<Box>No matching order was found within the accessible stores and history shown above.</Box>}</>;

function Review({o,save}){
 const t=o.ticket,c=o.known;
 return <EditForm save={t?'Link verified order (demo)':c?'Use for new query':'Close and review customer'} submit={save}>
  <Note><strong>{o.sourceDomain}</strong><br/>{o.customer||'Guest / unknown'} · {o.email||'Contact not available'}<br/>{o.currency} · {o.paymentStatus||'Source status in sample'} · {o.fulfillmentStatus||'See source record'}<br/>Source updated {fmt(o.sourceUpdatedAt)} · checked {fmt(o.lastCheckedAt)}</Note>
  <div className="wide"><label htmlFor="v7-line">Supported order item</label><select id="v7-line" name="lineId" required defaultValue={o.lines.find(l=>t?.productId&&l.portalProductId===t.productId)?.id}>{o.lines.map(l=><option key={l.id} value={l.id}>{l.title} · {l.sku} · Qty {l.quantity}</option>)}</select></div>
  <div className="wide">{t?<>Link to <strong>{t.id}</strong> for {t.customer}. Original portal reference: {t.order||'None'}.</>:c?`Existing CS customer: ${c.name} · ${c.tickets} past tickets.`:'No established CS identity link. Review or create the customer through New Query before linking.'}</div>
  {(t||c)&&<><label className="wide check"><input type="checkbox" name="identityConfirmed" required/>I checked that this order belongs to this customer.</label>
  <label className="wide check"><input type="checkbox" name="productConfirmed" required/>I selected the product involved in this issue.</label></>}
  {t?.linked&&<Area label="Reason for changing the existing verified link" name="reason" required maxLength={2000}/>}
  {t&&<Area label="Identity evidence (required if identity is ambiguous)" name="identityEvidence" maxLength={2000} placeholder="For example, order confirmation and matching delivery details"/>}</EditForm>;
}
