// The approved question editor: every question on one ticket, with quick topics, products, notes and outcomes.
// The parent owns the rows and saving; the server checks every rule again.
import {forwardRef,useEffect,useId,useImperativeHandle,useLayoutEffect,useRef,useState} from 'react';
import {local} from './lib/format.js';

const FREQUENT=['QCAT-1','QCAT-2','QCAT-3','QCAT-4'];
const terms=value=>String(value).trim().toLowerCase().split(/[\s>·/-]+/).filter(Boolean);
const matches=(name,words)=>words.every(w=>name.toLowerCase().includes(w));
const by=(list,id)=>list.find(x=>x.id===id);
export const REVIEW='__review';

export function topicsOf({queryTypes,categories}){
 const children=id=>categories.filter(n=>n.parentId===id);
 return categories.filter(n=>!n.parentId&&by(queryTypes,n.queryTypeId)).flatMap(root=>{
  const kids=children(root.id),type=by(queryTypes,root.queryTypeId);
  return (kids.length?kids:[null]).map(child=>({name:[type.name,root.name,child?.name].filter(Boolean).join(' › '),type:type.name,main:root.name,child:child?.name,
   ids:{queryTypeId:type.id,mainCategoryId:root.id,childCategoryId:child?.id||''}}));
 });
}
const Act=({prefix,i,name,label,...rest})=><button type="button" className="small" id={prefix+'-'+i+'-'+name} data-q-action={name} {...rest}>{label}</button>;
let serial=0;
export const newRow=(r,choices)=>({queryTypeId:'',mainCategoryId:'',childCategoryId:'',productIds:[],text:'',status:'Follow-up',ownerId:choices.ownerId,dueAt:choices.dueAt,...r,uid:r?.uid||'q'+Date.now().toString(36)+(++serial)});
const keyOf=r=>JSON.stringify([r.queryTypeId,r.mainCategoryId,r.childCategoryId,[...r.productIds].sort()]);
// The confirmation belongs to this exact topic and product choice. Changing either asks again.
export const forServer=rows=>rows.map(r=>({queryTypeId:r.queryTypeId,mainCategoryId:r.mainCategoryId,childCategoryId:r.childCategoryId,productIds:r.productIds,text:r.text,status:r.status,origin:r.origin||'',
 ownerId:r.status==='Answered'?'':r.ownerId,dueAt:r.status==='Answered'?'':r.dueAt,separate:r.confirmed===keyOf(r)}));

export const QuestionEditor=forwardRef(function QuestionEditor({choices,rows:given,onChange,channel='',existingCount=0,lockFirst=false,primaryProductId='',onPrimaryTopic},ref){
 const prefix='qe'+useId().replace(/[^a-z0-9]/gi,''),host=useRef(),want=useRef(null);
 const {queryTypes:types,categories,products}=choices;
 // A topic archived since it was picked is cleared, so its lists open again instead of a row nobody can finish.
 const rows=given.map(r=>{
  const queryTypeId=by(types,r.queryTypeId)?r.queryTypeId:'',main=by(categories,r.mainCategoryId),mainCategoryId=r.mainCategoryId===REVIEW||main&&!main.parentId&&main.queryTypeId===queryTypeId?r.mainCategoryId:'';
  return {...r,queryTypeId,mainCategoryId,childCategoryId:mainCategoryId&&by(categories,r.childCategoryId)?.parentId===mainCategoryId?r.childCategoryId:''};
 });
 const topics=topicsOf(choices),frequent=FREQUENT.map(id=>topics.find(t=>t.ids.queryTypeId==='QUE-2'&&t.ids.childCategoryId===id)).filter(Boolean);
 const owners=choices.owners.map(u=>choices.owners.some(v=>v.id!==u.id&&v.name.trim().toLowerCase()===u.name.trim().toLowerCase())?{...u,name:u.name+' · '+(u.email||u.id)}:u);
 const topicOf=r=>topics.find(t=>Object.keys(t.ids).every(k=>t.ids[k]===r[k]));
 const [open,setOpen]=useState(()=>({topic:new Set(rows.filter((r,i)=>!(i===0&&lockFirst)&&!topicOf(r)).map(r=>r.uid)),product:new Set(),note:new Set(rows.filter(r=>r.text).map(r=>r.uid))}));
 const [search,setSearch]=useState({}),[productSearch,setProductSearch]=useState({}),[duplicate,setDuplicate]=useState(null);
 const locked=i=>i===0&&lockFirst,review=r=>r.mainCategoryId===REVIEW,fixed=(i,id)=>locked(i)&&primaryProductId===id;
 const id=(i,key)=>prefix+'-'+i+'-'+key;
 const conflict=rows.find((r,i)=>topicOf(r)&&r.confirmed!==keyOf(r)&&rows.some((a,j)=>j<i&&keyOf(a)===keyOf(r)));
 const primaryBlank=lockFirst&&!!onPrimaryTopic&&!rows[0].queryTypeId&&!rows[0].mainCategoryId&&!rows[0].childCategoryId;
 const focusNext=selector=>{want.current=selector;};
 useLayoutEffect(()=>{if(want.current){const target=host.current?.querySelector(want.current);want.current=null;target?.focus();}});
 const at=(i,key)=>'#'+id(i,key);
 useImperativeHandle(ref,()=>({check(){
  if(rows.length>200)throw Error('One ticket can hold 200 questions. Record the rest on a separate ticket.');
  if(duplicate)throw Error('Choose Keep one or Add as separate question before saving.');
  if(conflict){host.current.querySelector('[data-q-action=confirmExisting]')?.focus();throw Error('Check the repeated question and product before saving.');}
  return forServer(rows);
 }}));
 const toggle=(set,uid,on)=>setOpen(o=>{const next=new Set(o[set]);if(on)next.add(uid);else next.delete(uid);return {...o,[set]:next};});
 const change=(i,values)=>onChange(rows.map((r,k)=>k===i?{...r,...values}:r));
 const forget=uid=>{setSearch(s=>({...s,[uid]:''}));setProductSearch(s=>({...s,[uid]:''}));};
 const status=(r,s)=>s==='Follow-up'?{...r,status:s,ownerId:r.ownerId||choices.ownerId,dueAt:r.dueAt||choices.dueAt}:{...r,status:s};

 const append=(topic,extra={})=>{
  const last=rows.at(-1);
  // A quick pick fills the current unfinished row instead of creating an empty duplicate.
  if(topic&&!locked(rows.length-1)&&!topicOf(last)&&!review(last)){toggle('topic',last.uid,false);onChange([...rows.slice(0,-1),{...last,...topic.ids}]);return rows.length-1;}
  const r=newRow({...(topic?.ids||{queryTypeId:last.queryTypeId,mainCategoryId:review(last)?'':last.mainCategoryId}),...extra},choices);
  if(extra.confirmed)r.confirmed=keyOf(r);
  if(!topic)toggle('topic',r.uid,true);
  onChange([...rows,r]);return rows.length;
 };
 const primary=(topic,back)=>{onPrimaryTopic({...topic.ids});focusNext(back);};
 const quick=(topic,k)=>{
  setDuplicate(null);
  const again=at('quick','topic-'+k);
  if(rows.some(r=>topicOf(r)===topic&&!r.productIds.length)){setDuplicate(topic);focusNext('[data-q-action=keepSingle]');return;}
  if(primaryBlank)return primary(topic,again);
  append(topic);focusNext(again);
 };
 const pick=(i,topic)=>{
  setDuplicate(null);forget(rows[i].uid);
  if(i===0&&primaryBlank)return primary(topic,at(0,'answer'));
  if(locked(i))return;
  toggle('topic',rows[i].uid,false);change(i,topic.ids);focusNext(at(i,'answer'));
 };
 const choose=(i,field,value)=>{
  const r={...rows[i],[field]:value};
  if(field==='queryTypeId')r.mainCategoryId='';
  if(field!=='childCategoryId')r.childCategoryId='';
  const complete=topicOf(r);
  if(complete)toggle('topic',r.uid,false);
  change(i,r);focusNext(at(i,complete?'answer':field==='queryTypeId'&&value?'mainCategoryId':field==='mainCategoryId'&&value?'childCategoryId':field));
 };
 const remove=i=>{setDuplicate(null);onChange(rows.filter((_,k)=>k!==i));focusNext(at('all','add'));};
 // Enter picks a single result; Down moves into the results; Escape clears the search before closing anything.
 const keys=(e,i,options,clear)=>{
  if(e.nativeEvent.isComposing)return;
  if(e.key==='Escape'&&e.currentTarget.value){e.preventDefault();e.stopPropagation();clear();return;}
  if(!['Enter','ArrowDown'].includes(e.key))return;
  e.preventDefault();
  const found=[...host.current.querySelectorAll(options)];
  if(e.key==='Enter'&&found.length===1)found[0].click();else found[0]?.focus();
 };

 const finder=(r,i)=>{
  const text=search[r.uid]||'',words=terms(text),phrase=words.join(' '),plain=t=>terms(t.name).join(' ').includes(phrase),direct=topics.some(plain);
  const found=words.length?topics.filter(t=>direct?plain(t):matches(t.name,words)):[];
  return <><label htmlFor={id(i,'search')}>Find a topic</label>
   <input type="search" id={id(i,'search')} data-q-field="search" autoComplete="off" placeholder="Search by query type, main or child category" aria-controls={id(i,'results')} value={text}
    onChange={e=>{const v=e.target.value;setSearch(s=>({...s,[r.uid]:v}));}} onKeyDown={e=>keys(e,i,at(i,'results')+' button',()=>setSearch(s=>({...s,[r.uid]:''})))}/>
   <div className="qe-results" id={id(i,'results')} aria-live="polite" hidden={!words.length}>
    {found.map(t=><button key={t.name} type="button" data-q-action="pick" data-index={topics.indexOf(t)} onClick={()=>pick(i,t)}>{t.name}</button>)}{words.length>0&&!found.length&&'No match. Choose from the lists below.'}</div></>;
 };
 const list=(i,key,label,items,value,empty,disabled)=><div><label htmlFor={id(i,key)}>{label}</label><select id={id(i,key)} data-q-field={key} value={value} disabled={disabled}
   onChange={e=>key==='ownerId'?change(i,{ownerId:e.target.value}):choose(i,key,e.target.value)}><option value="">{empty}</option>{items.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></div>;
 const topicFields=(r,i)=>{
  const mains=categories.filter(n=>!n.parentId&&n.queryTypeId===r.queryTypeId),kids=r.mainCategoryId?categories.filter(n=>n.parentId===r.mainCategoryId):[];
  return <div className="qe-topic" id={id(i,'topics')}>{finder(r,i)}<div className="qe-selects">
   {list(i,'queryTypeId','Query type',types,r.queryTypeId,'Select type')}{list(i,'mainCategoryId','Main category',mains,r.mainCategoryId,'Select category',!r.queryTypeId)}
   {list(i,'childCategoryId','Child category',kids,r.childCategoryId,r.mainCategoryId&&!kids.length?'Not required':'Select child',!kids.length)}</div></div>;
 };
 const productFields=(r,i)=>{
  const text=productSearch[r.uid]||'',words=terms(text),label=p=>[p.name,p.sku].filter(Boolean).join(' · '),shown=products.filter(p=>matches(label(p),words));
  return <div className="qe-products" id={id(i,'products')}><label htmlFor={id(i,'productSearch')}>Products discussed <span>· optional, select all that apply</span></label>
   <input id={id(i,'productSearch')} data-q-field="productSearch" type="search" autoComplete="off" placeholder="Find a product or SKU" value={text} onChange={e=>{const v=e.target.value;setProductSearch(s=>({...s,[r.uid]:v}));}}
    onKeyDown={e=>keys(e,i,at(i,'products')+' input[type=checkbox]:enabled',()=>setProductSearch(s=>({...s,[r.uid]:''})))}/>
   <div className="qe-options" role="group" aria-label={'Products for question '+(existingCount+i+1)}>
    {shown.map(p=><label key={p.id} data-q-product=""><input type="checkbox" data-q-field="product" value={p.id} checked={r.productIds.includes(p.id)} disabled={fixed(i,p.id)}
      onChange={e=>change(i,{productIds:e.target.checked?[...new Set([...r.productIds,p.id])]:r.productIds.filter(x=>x!==p.id)})}/><span>{label(p)}{fixed(i,p.id)&&' · selected above'}</span></label>)}
    {r.productIds.filter(x=>!by(products,x)).map(x=><label key={x} data-q-product=""><input type="checkbox" data-q-field="product" value={x} checked onChange={()=>change(i,{productIds:r.productIds.filter(y=>y!==x)})}/><span>No longer available · untick to remove</span></label>)}
    <span id={id(i,'noProducts')} className="qe-muted" hidden={shown.length>0}>No matching products.</span></div></div>;
 };
 const flip=(set,r,i,name,field)=>{const on=!open[set].has(r.uid);toggle(set,r.uid,on);focusNext(at(i,on?field:name));};
 const line=(r,i)=>{
  const number=existingCount+i+1,topic=topicOf(r),answered=r.status==='Answered',editing=open.topic.has(r.uid)||!topic&&!review(r)&&!locked(i),first=locked(i)&&primaryBlank;
  const title=review(r)?'Needs classification':topic?.child||topic?.main||(locked(i)&&!first?'Select the topic above':'Select a topic'),path=topic?[topic.type,topic.child&&topic.main].filter(Boolean).join(' › '):'';
  return <div key={r.uid} className="qe-row" role="group" aria-label={'Question '+number} data-q-row={i}>
   <div className="qe-line"><div className="qe-title"><span className="qe-index">Q{number}</span><div><strong>{title}</strong>{path&&<span className="qe-muted">{path}</span>}</div></div>
    <div className="qe-outcome" role="group" aria-label={'Outcome for question '+number}><Act prefix={prefix} i={i} name="answer" label="Answered" aria-pressed={answered} onClick={()=>change(i,status(r,'Answered'))}/><Act prefix={prefix} i={i} name="follow" label="Follow-up" aria-pressed={!answered} onClick={()=>change(i,status(r,'Follow-up'))}/></div></div>
   {review(r)&&<div className="qe-muted">A supervisor must still classify this ticket before closure, even if you have answered the question.</div>}
   {first&&<div className="qe-topic">{finder(r,i)}<div className="field-hint">Choose a result{frequent.length?' or a Quick add topic below':''} to fill the first question and its category above.</div></div>}
   <div className="qe-tools">
    {!locked(i)&&topic&&<Act prefix={prefix} i={i} name="edit" label={editing?'Hide topics':'Change topic'} aria-expanded={editing} onClick={()=>flip('topic',r,i,'edit','search')}/>}
    {<Act prefix={prefix} i={i} name="productToggle" label={r.productIds.length?'Products ('+r.productIds.length+') · '+r.productIds.map(p=>by(products,p)?.name||'Unavailable product').join(' · '):'+ Products'} aria-expanded={open.product.has(r.uid)} aria-label={'Products for question '+number} onClick={()=>flip('product',r,i,'productToggle','productSearch')}/>}
    {<Act prefix={prefix} i={i} name="noteToggle" label={open.note.has(r.uid)?'Hide note':r.text?'View note':'+ Note'} aria-expanded={open.note.has(r.uid)} onClick={()=>flip('note',r,i,'noteToggle','text')}/>}
    {!locked(i)&&rows.length>1&&<Act prefix={prefix} i={i} name="remove" label="Remove" aria-label={'Remove question '+number} onClick={()=>remove(i)}/>}</div>
   {editing&&!locked(i)&&topicFields(r,i)}{open.product.has(r.uid)&&productFields(r,i)}
   {open.note.has(r.uid)&&<div className="qe-note"><label htmlFor={id(i,'text')}>Question or answer <span>· optional</span></label><textarea id={id(i,'text')} data-q-field="text" rows="2" maxLength={500} value={r.text} onChange={e=>change(i,{text:e.target.value})}/></div>}
   {!answered&&<div className="qe-follow">{list(i,'ownerId','Follow-up owner',owners,r.ownerId,'Select an owner')}<div><label htmlFor={id(i,'dueAt')}>Due by (IST)</label><input type="datetime-local" data-q-field="dueAt" id={id(i,'dueAt')} value={r.dueAt} onChange={e=>change(i,{dueAt:e.target.value})}/></div></div>}
  </div>;
 };
 const n=rows.length,done=rows.filter(r=>r.status==='Answered').length;
 return <section className="qe" ref={host} aria-labelledby={prefix+'-title'}>
  <div className="qe-line"><h3 id={prefix+'-title'}>{existingCount?'New questions':'Questions on this ticket'}</h3><span className="qe-progress" role="status">{n} question{n===1?'':'s'} · {done} answered · {n-done} for follow-up</span></div>
  <p className="qe-muted">Include every question, even those answered {!lockFirst&&channel==='Call'?'during the call':'straight away'}. Each counts separately on one ticket.</p>
  {rows.map(line)}
  {frequent.length>0&&<div className="qe-quick"><strong>Quick add</strong>{frequent.map((t,k)=><button key={t.name} type="button" className="small" id={id('quick','topic-'+k)} data-q-action={'topic-'+k} data-topic-index={k} onClick={()=>quick(t,k)}>+ {t.child}</button>)}</div>}
  {duplicate&&<div className="callout warn" role="status"><strong>{duplicate.child} is already listed.</strong> Add a second question only if the customer asked separately. <div className="actions spaced">
   <Act prefix={prefix} i="duplicate" name="keepSingle" label="Keep one" onClick={()=>{setDuplicate(null);focusNext(at('all','add'));}}/><Act prefix={prefix} i="duplicate" name="confirmRepeat" label="Add as separate question" onClick={()=>{const t=duplicate;setDuplicate(null);const i=append(t,{confirmed:true});focusNext(at(i,'answer'));}}/></div></div>}
  {!duplicate&&conflict&&<div role="status" className="callout warn"><strong>Question {rows.indexOf(conflict)+1+existingCount} repeats the same topic and product.</strong> Keep it only if the customer asked separately.<div className="actions spaced">
   <Act prefix={prefix} i="check" name="dropRepeat" label="Remove repeated question" onClick={()=>remove(rows.indexOf(conflict))}/><Act prefix={prefix} i="check" name="confirmExisting" label="Keep both questions" onClick={()=>{change(rows.indexOf(conflict),{confirmed:keyOf(conflict)});focusNext(at('all','add'));}}/></div></div>}
  <div className="qe-line qe-footer"><Act prefix={prefix} i="all" name="add" label="+ Add another question" onClick={()=>{setDuplicate(null);focusNext(at(append(),'search'));}}/>{n>1&&<Act prefix={prefix} i="all" name="answerAll" label="Mark all answered" disabled={done===n} onClick={()=>{onChange(rows.map(r=>status(r,'Answered')));focusNext(at('all','add'));}}/>}</div>
 </section>;
});

// Evidence for a manual email answer. An untouched reply time follows the clock and is sent as "now".
export function ProofPanel({proof,onChange,choices,created,note='immediate'}){
 const [clock,setClock]=useState(()=>local(new Date()));
 const time=useRef();
 useEffect(()=>{const t=setInterval(()=>setClock(local(new Date())),10000);return()=>clearInterval(t);},[]);
 const set=v=>onChange({...proof,...v}),value=proof.at??clock,floor=(created?local(created):clock),earlier=proof.at!=null&&proof.at!==''&&proof.at<floor;
 return <div id="manual-proof" className="wide callout"><strong>How was the customer answered?</strong>
  <p className="field-hint">One reference covers these {note} answers. If you have not replied yet, choose Follow-up.</p><div className="form-grid">
   <div><label htmlFor="answerChannel">Replied by</label><select id="answerChannel" name="answerChannel" value={proof.channel} onChange={e=>set({channel:e.target.value})}>{choices.answerChannels.map(c=><option key={c}>{c}</option>)}</select></div>
   <div><label htmlFor="answerTime">Reply time (IST)</label><input id="answerTime" name="answerTime" type="datetime-local" ref={time} value={value} onChange={e=>set({at:e.target.value,keep:false,historicalReason:''})}/></div>
   {earlier&&<div className="wide callout warn" role="status"><strong>Reply time is earlier than this ticket.</strong> Check the date and use the actual reply reference.
    <div className="actions"><button type="button" onClick={()=>{set({at:null,keep:false,historicalReason:''});time.current.focus();}}>Correct date</button><button type="button" onClick={()=>set({keep:true})}>Record earlier contact</button></div>
    {proof.keep&&<label>Reason for earlier reply<select name="historicalReason" autoFocus required value={proof.historicalReason||''} onChange={e=>set({historicalReason:e.target.value})}><option value="">Select reason</option>{choices.historyReasons.map(r=><option key={r}>{r}</option>)}</select></label>}</div>}
   <div><label htmlFor="answerRef">Sent message, call or chat reference</label><input id="answerRef" name="answerRef" maxLength={250} placeholder="Paste the reply reference" value={proof.reference} onChange={e=>set({reference:e.target.value})}/></div>
  </div></div>;
}
export const blankProof={channel:'Email',at:null,reference:'',historicalReason:'',keep:false};
export const proofForServer=({channel,at,reference,historicalReason})=>({channel,at,reference,historicalReason:historicalReason||''});

// What a reply has to cover, shown beside every way of writing one.
export function QuestionReview({rows}){
 if(!rows.length)return null;
 const waiting=rows.filter(q=>q.status!=='Answered').length;
 return <div className="callout spaced wide"><strong>Questions in this ticket · {waiting} pending · {rows.length-waiting} answered</strong><ol>{rows.map(q=><li key={q.id}><strong>{q.status}</strong> · {q.topic}{q.products.length>0&&' · '+q.products.join(', ')}{q.text&&<span className="sub">{q.text}</span>}</li>)}</ol>
  <p className="field-hint">Check each open point in your reply. A queued email leaves question statuses unchanged.</p></div>;
}
