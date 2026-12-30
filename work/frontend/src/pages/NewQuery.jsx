// New Query: check the customer's history first, then record one contact with every question.
import {useCallback,useEffect,useRef,useState} from 'react';
import {useNavigate,useSearchParams} from 'react-router-dom';
import {keepPreviousData,useQuery,useQueryClient} from '@tanstack/react-query';
import {del,get,idIn,leaving,newKey,post,put,reload} from '../lib/api.js';
import {fmt} from '../lib/format.js';
import {spot} from '../lib/spot.js';
import {ProofPanel,QuestionEditor,REVIEW,blankProof,newRow,proofForServer} from '../questions.jsx';
import {useMe} from '../session.jsx';
import {useShopify} from '../shopify.jsx';
import {Badge,Btn,Card,Denied,DraftUnread,Head,Table,useDialogs,useLive} from '../ui.jsx';
import {AddCustomer} from './Customers.jsx';

const DRAFT='/drafts/contact/new';
const CODES=[['auto','Number already includes country code'],['44','+44 · United Kingdom'],['1','+1 · United States'],['33','+33 · France']];
let sent=Promise.resolve(); // entries being stored, in order; it outlives the screen so a quick return waits for the newest
let waiting=null; // the newest entry and its writer, until it is known to be stored
const settled=()=>Promise.race([sent,new Promise(go=>{setTimeout(go,4000);})]); // a stuck store blocks neither saving nor opening
const start=(v={})=>({lookup:'',phoneCode:'auto',step:1,...v});
// Fields tied to a person never cross to someone else, even in a household that shares an address.
// The call an entry began with stays with it, whoever the caller turns out to be.
const onCall=d=>d.fromCallId?{fromCallId:d.fromCallId,callChannelId:d.callChannelId,channelId:d.callChannelId}:{};
const forPerson=(d,id)=>d.boundId&&d.boundId!==id?start({...onCall(d),lookup:d.lookup,phoneCode:d.phoneCode,customerId:id,boundId:id}):{...d,customerId:id,boundId:id};
const Steps=({step})=><div className="stepper"><div className={'step '+(step===2?'done':'active')}><b>{step===2?'✓':1}</b>{step===2?'Customer checked':'Check customer'}</div><div className={'step '+(step===2?'active':'')}><b>2</b>Select issue details</div></div>;

export default function NewQuery(){
 const {grants}=useMe();
 return grants.includes('read')&&grants.includes('work')?<Desk/>:<Denied title="Create a new query"/>;
}

function Desk(){
 const [params,setParams]=useSearchParams(),navigate=useNavigate(),client=useQueryClient(),{toast,close}=useDialogs(),live=useLive();
 const {id:owner}=useMe(),[draft,setDraft]=useState(null),[unkept,setUnkept]=useState(''),[unread,setUnread]=useState(false);
 const latest=useRef(null),timer=useRef();
 // One store at a time and in order. `owner` keeps an entry with the person who typed it, whoever uses this tab next.
 const store=useCallback(()=>{
  clearTimeout(timer.current);timer.current=null;
  const body=latest.current;
  if(body){
   waiting={owner,body};
   sent=sent.then(()=>waiting&&put(DRAFT,{body},undefined,{owner,signal:AbortSignal.timeout(15000)})).then(()=>{if(waiting?.body===body)waiting=null;setUnkept('');},e=>{if(!['other_person','sign_in_required'].includes(e.code))setUnkept(e.status===422?e.message:'Your unsaved entries are not being stored at the moment. Save before leaving this screen.');});
  }
  return sent;
 },[owner]);
 const keep=useCallback(()=>{if(timer.current)store();return settled();},[store]);
 // `rev` grows with every change of the entry. A save removes the entry it saved, never what was typed since (BR-14).
 const show=useCallback(next=>{clearTimeout(timer.current);timer.current=null;latest.current=next;setDraft(next);},[]);
 const edit=useCallback(change=>setDraft(d=>{
  const next=typeof change==='function'?change(d):{...d,...change},moved=Object.keys({...d,...next}).every(k=>k==='step'||d?.[k]===next[k]);
  latest.current=moved||next.rev>(d?.rev||0)?next:{...next,rev:Math.max((d?.rev||0)+1,Date.now())};clearTimeout(timer.current);timer.current=setTimeout(store,700);return latest.current;
 }),[store]);
 useEffect(()=>{
  const flush=()=>timer.current?store():sent;
  const closing=()=>{if(timer.current&&latest.current)put(DRAFT,{body:latest.current},undefined,{owner,keepalive:true}).catch(()=>{});};
  leaving.add(flush);addEventListener('pagehide',closing);
  return()=>{leaving.delete(flush);removeEventListener('pagehide',closing);flush();};
 },[store,owner]);
 const customer=params.get('customer'),linked=params.get('linked')||'',fresh=params.get('fresh'),call=params.get('call'),apart=params.get('apart');
 useEffect(()=>{
  let gone=false,next;
  // A stored entry that could not be read is asked for again. A blank form would replace it unseen.
  const read=()=>(async()=>{
   if(customer){
    const {customer:c}=await get('/intake/'+customer);
    if(!gone)edit(start({lookup:c.email||c.phone,customerId:c.id,boundId:c.id,step:linked?2:1,relatedId:linked}));
   }else if(call){
    const from=await get(`/calls/${idIn(call)}/intake`);
    if(gone)return;
    if(from.ticketId){toast('Review this pending ticket first. Use Different conversation if it is unrelated.');return navigate('/tickets/'+from.ticketId,{replace:true});}
    edit(start({lookup:from.phone,fromCallId:from.id,callChannelId:from.channelId,channelId:from.channelId}));toast('Verify the caller. Link the call after creating and claiming the correct ticket.');
   }else if(fresh)edit(start());
   else{await settled();const kept=waiting?.owner===owner?waiting.body:(await get(DRAFT)).body;if(!gone)setUnread(false);if(!gone&&!latest.current){if(apart&&kept?.fromCallId)edit(start());else{latest.current=kept?.lookup!==undefined?kept:start();setDraft(latest.current);}}}
   if((customer||fresh||call||apart)&&!gone)setParams({},{replace:true});
  })().catch(e=>{if(gone)return;if(customer||call){toast(e.message);setParams({},{replace:true});}else{setUnread(true);next=setTimeout(read,3000);}});
  read();
  return()=>{gone=true;clearTimeout(next);};
 },[customer,linked,fresh,call,apart,edit,setParams,toast,owner,navigate]);
 if(!draft)return unread?<DraftUnread/>:<p role="status">Loading…</p>;
 const clear=()=>{show(null);waiting=null;sent=sent.then(()=>del(DRAFT)).catch(()=>{});return settled();};
 // `here`: the person has not opened anything else over the entry. Whoever has moved on is told, and left where they are.
 const done=async(reply,another,saved,here)=>{
  if(waiting?.body.key===saved.key&&!(waiting.body.rev>saved.rev))waiting=null;
  sent=sent.then(()=>del(`${DRAFT}?saved=${saved.key}&rev=${saved.rev}`)).catch(()=>{}); // a slow store may still land behind the save
  await reload(client);
  const d=live.current?latest.current:null,mine=d?.key===saved.key,more=mine&&d.rev>saved.rev;
  toast(reply.id+(reply.overdue?' created · Already overdue. Follow-up owners alerted.':' created.')+(more?' What you typed since is still here.':''));
  if(!mine||more)return;
  if(d.step!==2)show(start({lookup:d.lookup,phoneCode:d.phoneCode}));
  else if(another||!here())show(start());
  else{show(null);close();navigate('/tickets/'+reply.id);}
 };
 const back=async()=>{if(draft.relatedId){const id=draft.relatedId;await clear();if(live.current)navigate('/tickets/'+id);}else edit({step:1});};
 const openSaved=async id=>{await clear();if(live.current)navigate('/tickets/'+id);};
 // Kept entries outlive a page, so a call that belongs to one is always named and can be let go.
 return <>{draft.fromCallId&&<div className="callout spaced" id="draft-call">Started from call {draft.fromCallId}. The ticket will wait for this caller to be verified. <Btn label="Not from this call" action="intake-uncall" cls="small quiet" onClick={()=>edit({fromCallId:'',callChannelId:'',channelId:''})}/></div>}
  {draft.step===2&&draft.customerId?<Issue key={draft.customerId+(draft.relatedId||'')} draft={draft} edit={edit} back={back} done={done} keep={keep} store={store} openSaved={openSaved}/>:<Lookup draft={draft} edit={edit}/>}
  <div role="status">{unkept&&<div className="callout warn" id="draft-unkept">{unkept}</div>}</div></>;
}

function Lookup({draft,edit}){
 const {modal,toast}=useDialogs();
 const [asked,setAsked]=useState([draft.lookup,draft.phoneCode]);
 useEffect(()=>{const t=setTimeout(()=>setAsked([draft.lookup,draft.phoneCode]),250);return()=>clearTimeout(t);},[draft.lookup,draft.phoneCode]);
 const {data,error,isPlaceholderData:earlier}=useQuery({queryKey:['match',...asked],queryFn:()=>get('/customers/match',{value:asked[0],code:asked[1]}),placeholderData:keepPreviousData});
 const settled=data&&!earlier&&asked[0]===draft.lookup&&asked[1]===draft.phoneCode;
 const change=v=>edit(d=>start({...onCall(d),lookup:d.lookup,phoneCode:d.phoneCode,...v}));
 const select=id=>{if(draft.boundId&&draft.boundId!==id)toast('Different customer selected. Previous order and questions cleared.');edit(d=>forPerson(d,id));};
 const only=settled&&data.matches.length===1?data.matches[0].id:'';
 useEffect(()=>{if(only&&draft.customerId!==only)edit(d=>forPerson(d,only));},[only,draft.customerId,edit]);
 const chosen=data?.matches.find(c=>c.id===draft.customerId);
 const add=()=>modal('Add a customer',<AddCustomer countries={data.countries} pausedMarkets={data.pausedMarkets} prefill={{email:data.email,phone:data.phone}} after={async(id,at)=>{
  const {customer:c}=await get('/intake/'+id),here=at.here();at.close();if(here)edit(d=>start({...onCall(d),lookup:c.email||c.phone,customerId:id,boundId:id,step:2}));toast('Customer added to the shared directory.');}}/>);
 // The order's own customer is looked up first, so the past tickets are still reviewed. What was typed for someone else is let go.
 const shop=useShopify((o,line)=>{const c=o.known;edit(d=>{const own=d.boundId===c.id?d:start(onCall(d));return {...own,lookup:c.email||c.phone,phoneCode:'auto',step:1,customerId:c.id,boundId:c.id,order:o.name,productId:line.portalProductId,capacity:own.productId===line.portalProductId?own.capacity:'',...(own.questions&&{questions:own.questions.map((r,i)=>i?r:{...r,productIds:(r.productIds||[]).filter(x=>x!==own.productId)})})};});
  toast('Review past tickets first. Order and product are prefilled; verify the saved ticket link before a service action.');});
 return <><Head title="New Query" sub="Check the customer’s history before recording a new issue."><Btn label="Find in Shopify" action="v7-shopify" cls="primary" onClick={()=>shop.open('',draft.lookup)}/></Head><Steps step={1}/>
  <Card title="Find the customer"><div className="form-grid"><div><label htmlFor="intake-contact">Email ID or mobile number</label><input id="intake-contact" placeholder="Paste email or mobile number..." value={draft.lookup} autoComplete="off" onChange={e=>change({lookup:e.target.value})}/><div className="field-hint">Checks automatically as you paste. Email case and phone spacing are ignored.</div></div>
   <div><label htmlFor="intake-phone-code">Country code · for a local mobile number</label><select id="intake-phone-code" value={draft.phoneCode} onChange={e=>change({phoneCode:e.target.value})}>{CODES.map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></div></div>
   <div id="lookup-results" className="spaced" aria-live="polite">{error?<div className="callout error" role="alert">{error.message}</div>:!data?'':!data.valid?<div className="callout">{data.message}</div>
    :!data.matches.length?<><div className="callout good"><strong>No matching customer found.</strong><br/>{data.phone?'If this is a national mobile number, choose its country code above and check again.':'Create a customer record once, then reuse it for future tickets.'}</div><div className="actions spaced"><Btn label="Add customer and continue" action="intake-add" cls="primary" onClick={add}/></div></>
    :chosen?<><History id={chosen.id} proceed={()=>edit(d=>({...forPerson(d,chosen.id),step:2}))}/>{data.matches.length>1&&<div className="spaced"><Btn label="Choose another matched customer" action="intake-choose" onClick={()=>edit(d=>({...d,customerId:''}))}/></div>}</>
    :data.matches.length>1&&<><div className="callout warn"><strong>{data.matches.length} customers share this contact.</strong><br/>Select the correct person. Their histories remain separate.</div>
     {data.matches.map(c=><div key={c.id} className="queue-item customer-found"><div><h3>{c.name}</h3><p>{c.id} · {c.country} · {c.history} past tickets</p></div><Btn label="Select this customer" action="intake-select" arg={c.id} onClick={()=>select(c.id)}/></div>)}</>}</div></Card></>;
}

const useIntake=(id,linked='')=>useQuery({queryKey:['intake',id,linked],queryFn:()=>get('/intake/'+id,{linked})});
function useHistory(){
 const {modal,close}=useDialogs(),navigate=useNavigate();
 const review=id=>{close();navigate('/tickets/'+id+'?from=new');};
 const all=({customer,tickets})=>modal('Past tickets · '+customer.name,<><p>{tickets.length} tickets across the CS team. Review an existing issue or return to your new query.</p>
  <Table headers={['Ticket','Issue / order','Status','Action']}>{tickets.map(t=><tr key={t.id}><td>{t.id}</td><td>{t.subject}<span className="sub">{t.order||'No order linked'}</span></td><td><Badge>{t.status}</Badge></td><td><Btn label="Review ticket" action="intake-review" arg={t.id} cls="small" onClick={()=>review(t.id)}/></td></tr>)}</Table></>,
  <Btn label="Back to new query" action="close" cls="primary" onClick={close}/>);
 return {all,review};
}
function History({id,proceed}){
 const {data,error}=useIntake(id),{all,review}=useHistory();
 if(error)return <div className="callout error" role="alert">{error.message}</div>;
 if(!data)return <p role="status">Checking past tickets…</p>;
 const {customer:c,tickets}=data,open=tickets.filter(t=>t.open).length;
 return <><div className="customer-found"><div><strong>{c.name}</strong><span className="sub">{c.email} · {c.phone}</span></div><Badge>{tickets.length?'Existing customer':'Customer found'}</Badge></div>
  <div className={'callout spaced '+(tickets.length?'warn':'good')}><strong>{tickets.length?`This customer already has ${tickets.length} past tickets · ${open} open.`:'No past tickets for this customer.'}</strong><br/>{tickets.length?'Review the history below. Continue an existing ticket when this is the same issue.':'You can create their first ticket.'}</div>
  {tickets.length>0&&<Table headers={['Ticket','Issue','Status','Action']}>{tickets.slice(0,4).map(t=><tr key={t.id}><td>{t.id}</td><td>{t.subject}<span className="sub">{t.brand} · {t.order||'No order'}</span></td><td><Badge>{t.status}</Badge></td><td><Btn label="Review ticket" action="intake-review" arg={t.id} cls="small" onClick={()=>review(t.id)}/></td></tr>)}</Table>}
  <div className="actions spaced">{tickets.length>0&&<Btn label={'View all '+tickets.length+' past tickets'} action="intake-history" arg={c.id} onClick={()=>all(data)}/>}<Btn label={tickets.length?'Create a new issue':'Create first ticket'} action="intake-proceed" arg={c.id} cls="primary" onClick={proceed}/></div></>;
}

function Issue({draft,edit,back,...rest}){
 const {data,error,dataUpdatedAt}=useIntake(draft.customerId,draft.relatedId);
 if(error)return <><Head title="New Query" sub="Choose the first question below."/><div className="callout error" role="alert">{error.message}</div><div className="actions spaced"><Btn label="Back to customer check" action="intake-change" onClick={back}/></div></>;
 if(!data)return <p role="status">Loading…</p>;
 return <IssueForm data={data} readAt={dataUpdatedAt} draft={draft} edit={edit} back={back} {...rest}/>;
}

const pick=(rows,value,empty)=><><option value="">{empty}</option>{rows.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</>;
const later=(value,by)=>new Date(Date.parse(value+'Z')+by).toISOString().slice(0,16);
function IssueForm({data,readAt,draft,edit,back,done,keep,store,openSaved}){
 const {customer:c,choices,tickets,linked}=data,{all}=useHistory();
 const editor=useRef(),form=useRef(),saving=useRef(false),live=useLive(),past=useRef(0),{missed,start:begin}=useDialogs();
 const [error,setError]=useState(''),[already,setAlready]=useState(''),[busy,setBusy]=useState(false);
 // The time first shown is the time received, however long the entry waits (MD-03). The key travels with the
 // entry too: saving it again after a lost reply, a reload or from a second tab can never add a second ticket.
 const started=draft.received!==undefined&&!!draft.key;
 useEffect(()=>{
  if(started)return;
  const since=Math.max(0,Date.now()-readAt);
  edit(d=>({...d,key:d.key||newKey(),received:d.received??later(choices.now,since),questions:d.questions?.length?d.questions:[newRow({uid:'first',dueAt:later(choices.dueAt,since)},choices)]}));
 },[started,readAt,choices,edit]);
 useEffect(()=>{if(document.activeElement===document.body)document.getElementById('main')?.focus();},[]);
 const has=(list,id)=>list.some(x=>x.id===id)?id:'';
 // Anything archived since the draft was typed is cleared rather than submitted.
 const queryTypeId=has(choices.queryTypes,draft.queryTypeId),roots=choices.categories.filter(n=>!n.parentId&&n.queryTypeId===queryTypeId);
 const mainCategoryId=draft.mainCategoryId===REVIEW&&queryTypeId?REVIEW:has(roots,draft.mainCategoryId),kids=mainCategoryId?choices.categories.filter(n=>n.parentId===mainCategoryId):[];
 const childCategoryId=has(kids,draft.childCategoryId),productId=has(choices.products,draft.productId),product=choices.products.find(p=>p.id===productId);
 const channelId=has(choices.channels,draft.channelId)||has(choices.channels,linked?.channelId)||has(choices.channels,'QUE-1')||choices.channels[0]?.id||'',channel=choices.channels.find(x=>x.id===channelId)?.name||'';
 const received=draft.received??choices.now,capacity=product?.capacity||(choices.capacities.includes(draft.capacity)?draft.capacity:'Not applicable');
 const stored=draft.questions?.length?draft.questions:[newRow({uid:'first'},choices)];
 const rows=stored.map((r,i)=>i?r:{...r,queryTypeId,mainCategoryId,childCategoryId,productIds:[...new Set([productId,...r.productIds.filter(x=>x!==draft.productId)].filter(Boolean))]});
 const proof=draft.proof||blankProof,needsProof=(channelId==='QUE-1'||/^e-?mail$/i.test(channel))&&rows.some(r=>r.status==='Answered');
 const due=Date.parse(received+'+05:30')+72*3600000,late=due<Date.parse(choices.now+'+05:30');
 const node=choices.categories.find(n=>n.id===(childCategoryId||mainCategoryId)),path=mainCategoryId===REVIEW?'Needs classification':node?[choices.queryTypes.find(q=>q.id===queryTypeId)?.name,choices.categories.find(n=>n.id===node.parentId)?.name,node.name].filter(Boolean).join(' > '):'Choose from the dropdowns.';
 const set=v=>edit({...v});
 const setProduct=id=>edit(d=>({...d,productId:id,capacity:choices.products.find(p=>p.id===id)?.capacity||'Not applicable',questions:rows.map((r,i)=>i?r:{...r,productIds:[id,...r.productIds.filter(x=>x!==productId&&x!==id)].filter(Boolean)})}));
 const submit=e=>{e.preventDefault();save(e.nativeEvent.submitter?.value==='another',{key:draft.key,rev:draft.rev||0});};
 const save=async(another,entry)=>{
  if(saving.current)return;
  saving.current=true;setBusy(true);setError('');setAlready('');const at=begin();
  try{
   const questions=editor.current.check();
   await keep();
   const reply=await post('/contacts?rev='+entry.rev,{customerId:c.id,channelId,queryTypeId,mainCategoryId,childCategoryId,productId,capacity,order:draft.order||'',received,description:draft.description||'',questions,proof:needsProof?proofForServer(proof):null,fromCallId:draft.fromCallId||'',relatedId:linked?.id||'',relatedVersion:linked?.version??null},entry.key);
   await done(reply,another,entry,()=>at.here()||spot.id>0&&spot.id===past.current);
  }catch(problem){
   if(!live.current)return missed(problem);
   const saved=problem.code==='idempotency_mismatch'&&problem.details?.saved;
   setAlready(saved||'');setError(saved?`This contact was already saved as ${saved}. Open it to check, or ${draft.fromCallId?'add what changed there':'save this version as a separate ticket'}.`:problem.message);
   store(); // the answer may have been lost after the save removed the stored entry
  }
  finally{saving.current=false;setBusy(false);}
 };
 return <><Head title="New Query" sub="Choose the first question below. Add every other topic under Questions, including those answered immediately."/><Steps step={2}/>
  <div className="welcome-note"><span className="avatar">{c.name.slice(0,2).toUpperCase()}</span><p><strong>{c.name}</strong><br/>{c.email} · {c.phone} · {tickets.length} past tickets</p><div className="actions" style={{marginLeft:'auto'}}><Btn label="Review history" action="intake-history" arg={c.id} onClick={()=>{all(data);past.current=spot.id;}}/><Btn label={linked?'Cancel linked ticket':'Change customer'} action="intake-change" onClick={back}/></div></div>
  {data.paused&&<div className="callout warn">Archived market. This contact will go to the assigned lead for review. No automated reply or review invitation.</div>}
  {!data.allowed&&<div className="callout warn" role="alert">This customer is outside your market. Ask a colleague who covers {c.country} to record the contact.</div>}
  <Card title={linked?'New order or independent issue · linked to '+linked.id:'Record the new issue'}><form id="new-form" ref={form} onSubmit={submit}><div className="form-grid">
   <div><label htmlFor="brand">Brand for this issue</label><select id="brand" name="brand" value={choices.brand} onChange={()=>{}}><option>{choices.brand}</option></select></div>
   <div><label htmlFor="channel">Received through</label><select id="channel" name="channel" value={channel} onChange={e=>set({channelId:choices.channels.find(x=>x.name===e.target.value).id})}>{choices.channels.map(x=><option key={x.id}>{x.name}</option>)}</select></div>
   <div><label htmlFor="queryTypeId">Query type</label><select id="queryTypeId" name="queryTypeId" required value={queryTypeId} onChange={e=>set({queryTypeId:e.target.value,mainCategoryId:'',childCategoryId:''})}>{pick(choices.queryTypes,queryTypeId,'Select query type...')}</select></div>
   <div><label htmlFor="mainCategoryId">Main category</label><select id="mainCategoryId" name="mainCategoryId" required disabled={!queryTypeId} value={mainCategoryId} onChange={e=>set({mainCategoryId:e.target.value,childCategoryId:''})}>{pick(roots,mainCategoryId,'Select main category...')}<option value={REVIEW}>Needs classification · ask a supervisor</option></select></div>
   <div><label htmlFor="childCategoryId">Child category</label><select id="childCategoryId" name="childCategoryId" required={kids.length>0} disabled={!kids.length} value={childCategoryId} onChange={e=>set({childCategoryId:e.target.value})}>{pick(kids,childCategoryId,kids.length?'Select child category...':node?'No child category needed':'Choose a main category first')}</select></div>
   <div><label htmlFor="productId">Product</label><select id="productId" name="productId" value={productId} onChange={e=>setProduct(e.target.value)}>{pick(choices.products.map(p=>({...p,name:p.name+' · '+p.sku})),productId,'Not known / not applicable')}</select></div>
   <div><label htmlFor="capacity">Capacity (optional)</label><select id="capacity" name="capacity" disabled={!!product?.capacity} value={capacity} onChange={e=>set({capacity:e.target.value})}>{(product?.capacity&&!choices.capacities.includes(product.capacity)?[...choices.capacities,product.capacity]:choices.capacities).map(x=><option key={x}>{x}</option>)}</select></div>
   <div><label htmlFor="order">Order number (optional)</label><input id="order" name="order" maxLength={120} value={draft.order||''} onChange={e=>set({order:e.target.value})}/></div>
   <div><label htmlFor="received">Received at (IST)</label><input id="received" name="received" type="datetime-local" min="2000-01-01T00:00" max="2999-12-31T23:59" required value={received} onChange={e=>set({received:e.target.value})}/></div>
   <div className="selection-note"><strong>Selected category</strong><p>{path}</p><span className="meta">Only administrators manage category and product choices.</span></div>
   <div className="wide callout warn" id="intake-deadline" role="status" hidden={!late}>{late&&'Case due '+fmt(new Date(due).toISOString())+' · Already overdue. Save now. For each pending question, choose a future recovery time. The original miss will remain visible.'}</div>
   <div className="wide" id="query-questions"><QuestionEditor ref={editor} choices={choices} rows={rows} channel={channel} lockFirst primaryProductId={productId} onChange={questions=>set({questions})} onPrimaryTopic={ids=>edit(d=>({...d,...ids}))}/></div>
   {needsProof&&<ProofPanel proof={proof} choices={choices} onChange={p=>set({proof:p})}/>}
   <div className="wide"><label htmlFor="description">Customer message / extra details (optional)</label><textarea id="description" name="description" maxLength={10000} value={draft.description||''} onChange={e=>set({description:e.target.value})}/></div>
   <div className="wide"><div className="form-error" id="new-error" role="alert">{error}</div>
    {already&&<div className="actions spaced"><Btn label={'Open '+already} action="intake-open-saved" cls="primary" onClick={()=>openSaved(already)}/>{!draft.fromCallId&&<Btn label="Save as a separate ticket" action="intake-save-separate" onClick={()=>{const next={key:newKey(),rev:Math.max((draft.rev||0)+1,Date.now())};edit(next);save(false,next);}}/>}</div>}<div className="form-footer"><Btn label={linked?'Cancel linked ticket':'Back to customer check'} action="intake-change" onClick={back}/>
    {!linked&&!draft.fromCallId&&<button type="submit" name="mode" value="another" aria-disabled={busy}>Save and start a separate ticket</button>}<button type="submit" name="mode" value="open" className="primary" aria-disabled={busy}>{data.paused?'Send to monitored queue':busy?'Saving…':'Save and open ticket'}</button></div></div>
  </div></form></Card></>;
}
