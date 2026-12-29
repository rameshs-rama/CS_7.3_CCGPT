import {useEffect,useRef,useState} from 'react';
import {useLocation,useNavigate,useParams} from 'react-router-dom';
import {useQuery,useQueryClient,keepPreviousData} from '@tanstack/react-query';
import {api,get,post,put,reload} from '../lib/api.js';
import {useMe} from '../session.jsx';
import {Badge,Btn,Denied,EditForm,Field,Head,SearchBox,Select,Table,keepSection,lastSection,useDialogs} from '../ui.jsx';

// Saves, refreshes every screen that shows approved choices, then confirms.
function useAct(){
 const client=useQueryClient(),{toast,start}=useDialogs(),busy=useRef(false);
 const done=async(at,message)=>{
  at.close();await reload(client);toast(message);
  requestAnimationFrame(()=>{if(document.activeElement===document.body)document.getElementById('main')?.focus();}); // the row that opened the dialog may be gone
 };
 const attempt=async(work,message)=>{
  if(busy.current)return toast('Still saving. Your first press counts.'); // a double click sends one change
  busy.current=true;
  const at=start();
  try{await work();await done(at,message);}catch(e){
   if(e.status===409){at.close();await reload(client);} // show the current record, so the next try starts from it
   toast(e.message);
  }finally{busy.current=false;}
 };
 return {done,attempt};
}

function CategoryForm({node,parentId='',child,data}){
 const {done}=useAct();
 const [type,setType]=useState(node?.queryTypeId||data.rows.find(r=>r.id===parentId)?.queryTypeId||data.queryTypes[0]?.id);
 const [parent,setParent]=useState(node?.parentId||parentId);
 const parents=data.rows.filter(r=>!r.parentId&&r.queryTypeId===type&&(r.usable||r.id===node?.parentId));
 const submit=async(v,{key,at})=>{
  const body={name:v.name,queryTypeId:type,child,parentId:child?parent:null,revision:node?.revision};
  await(node?put('/masters/categories/'+node.id,body,key):post('/masters/categories',body,key));
  await done(at,'Category saved to the approved choices.');
 };
 return <EditForm save={node?'Save category':'Create category'} submit={submit}>
  <div><label htmlFor="catalog-query-type">Query type</label><select id="catalog-query-type" name="queryTypeId" value={type} disabled={!!node} onChange={e=>{setType(e.target.value);setParent('');}}>{(node&&!data.queryTypes.some(t=>t.id===type)?[{id:type,name:node.typeName},...data.queryTypes]:data.queryTypes).map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></div>
  {child&&<div><label htmlFor="catalog-parent">Main category</label><select id="catalog-parent" name="parentId" required value={parent} onChange={e=>setParent(e.target.value)}><option value="">Choose main category...</option>{parents.map(p=><option key={p.id} value={p.id}>{p.path}{p.active?'':' (archived)'}</option>)}</select></div>}
  <Field label={child?'Child category name':'Main category name'} name="name" value={node?.name} required maxLength={80}/>
  <div className="wide callout">{node?'Existing tickets keep the category path recorded at the time.':'The new category becomes available in ticket dropdowns immediately.'}{child?' New children require an active main category; existing archived parents remain attached during edits.':''}</div>
 </EditForm>;
}

function useCategories({data}){
 const {modal,close,toast,opening}=useDialogs();
 const {attempt}=useAct();
 const edit=async(id,parentId,child)=>{
  try{await opening(()=>get('/masters/categories'),fresh=>{const node=fresh.rows.find(r=>r.id===id);
   if(parentId&&!fresh.rows.find(r=>r.id===parentId)?.usable)return toast('Restore the main category and its query type before adding a child.');
   const kid=node?!!node.parentId:child;
   modal(node?'Edit '+(kid?'child':'main')+' category':kid?'Create child category':'Create main category',<CategoryForm node={node} parentId={parentId} child={kid} data={fresh}/>);});}
  catch(e){toast(e.message);}
 };
 const remove=id=>opening(()=>get('/masters/categories'),({rows})=>{
  const r=rows.find(x=>x.id===id);
  if(!r)return toast('Category not found. It may have been removed.');
  const used=r.usage.total,n=r.tree.length;
  modal('Delete '+r.name+'?',<><p>This affects {n} {n===1?'category':'categories'}:</p><ul>{r.tree.map(p=><li key={p}>{p}</li>)}</ul>
   <div className={'callout '+(used?'warn':'good')}>{used?`${r.usage.tickets} linked tickets and ${r.usage.articles} Knowledge Base reference(s) use this category or its children. Archive instead to preserve history. Articles using archived categories need reassignment before reuse.`:'No ticket or knowledge article refers to these categories. They will be removed together from category management and agent dropdowns.'}</div></>,
   <><Btn label="Cancel" action="close" onClick={close}/><Btn label={used?'Archive instead':n>1?'Delete main and child categories':'Delete category'} action={used?'category-archive-tree':'category-delete-confirm'} arg={id} cls={used?'primary':'danger'}
    onClick={()=>attempt(()=>used?post(`/masters/categories/${id}/archive-tree`,{stamp:r.stamp}):api('DELETE','/masters/categories/'+id,undefined,{params:{stamp:r.stamp}}),'Category management updated. Historical tickets are unchanged.')}/></>);
 }).catch(e=>toast(e.message));
 return {
  title:'Category Management',sub:'Create main categories and child categories. Keep agent choices consistent.',
  actions:<><Btn label="+ Main category" action="category-add-main" cls="primary" onClick={()=>edit(null,null,false)}/><Btn label="+ Child category" action="category-add-child" onClick={()=>edit(null,null,true)}/></>,
  body:<><div className="callout good">Agents cannot create categories while raising tickets. Query type → main category → child category uses these approved choices.</div>
   <section className="card spaced"><Table headers={['Category hierarchy','Availability / usage','Manage']}>{data.rows.map(n=><tr key={n.id} className={n.parentId?'category-child':'category-parent'}>
    <td><div className={'category-name '+(n.parentId?'indent':'')}><span>{n.parentId?'↳':'▸'}</span><div><strong>{n.name}</strong><span className="sub">{n.typeName} · {n.parentId?'Child category':'Main category'}{n.children?` · ${n.children} ${n.children===1?'child':'children'}`:''}</span></div></div></td>
    <td><Badge>{n.state}</Badge><span className="sub">{n.usage.tickets} linked tickets{n.usage.articles?` · ${n.usage.articles} Knowledge Base reference(s)`:''}{n.parentId?'':' (includes children)'}</span></td>
    <td><div className="actions">{data.mayEdit?<>{!n.parentId&&n.usable&&<Btn label="+ Child" action="category-add-child" arg={n.id} cls="small" onClick={()=>edit(null,n.id,true)}/>}<Btn label="Edit" action="category-edit" arg={n.id} cls="small" onClick={()=>edit(n.id)}/>
     <Btn label={n.active?'Archive':'Restore'} action="category-toggle" arg={n.id} cls="small quiet" onClick={()=>attempt(()=>put(`/masters/categories/${n.id}/state`,{active:!n.active,revision:n.revision}),n.active?'Category hidden from new-query choices.':'Category restored.')}/><Btn label="Delete" action="category-delete" arg={n.id} cls="small danger" onClick={()=>remove(n.id)}/></>:'View only'}</div></td></tr>)}</Table></section>
   <div className="callout spaced">Delete unused categories. If tickets or knowledge articles use a category or its children, archive them to remove them from new queries while preserving history. “Needs classification” remains an approved fallback for supervisor review.</div></>};
}

function ProductForm({product,data}){
 const {done}=useAct();
 const choices=[...new Set([...data.capacities,...(product?.capacity?[product.capacity]:[])])];
 return <EditForm save="Save product" submit={async(v,{key,at})=>{const body={...v,revision:product?.revision};await(product?put('/masters/products/'+product.id,body,key):post('/masters/products',body,key));await done(at,'Product saved. Agents can select it from the approved list.');}}>
  <Field label="Product name" name="name" value={product?.name} required maxLength={100}/><Field label="SKU / product code" name="sku" value={product?.sku} required maxLength={50}/>
  <Select label="Available for brand" name="brand" options={data.brands} value={product?.brand}/><Select label="Product capacity" name="capacity" options={choices} value={product?.capacity||'Not applicable'}/>
 </EditForm>;
}

function useProducts({data}){
 const {modal,close,toast,opening}=useDialogs();
 const {attempt}=useAct();
 const edit=async id=>{
  try{await opening(()=>get('/masters/products'),fresh=>{const p=fresh.rows.find(r=>r.id===id);modal(p?'Edit product':'Create product',<ProductForm product={p} data={fresh}/>);});}
  catch(e){toast(e.message);}
 };
 const remove=p=>opening(()=>get(`/masters/products/${p.id}/references`),used=>{
  modal('Delete '+p.name+'?',<div className={'callout '+(used.total?'warn':'good')}>{used.total?(used.articles?used.articles+' Knowledge Base reference(s) use this product. Reassign affected articles before reuse.':'Existing tickets or service requests refer to this product.')+' Archive it to remove it from new-query choices without losing history.':'This product is unused and can be deleted from the catalogue.'}</div>,
   <><Btn label="Cancel" action="close" onClick={close}/><Btn label={used.total?'Archive product':'Delete product'} action={used.total?'product-archive':'product-delete-confirm'} arg={p.id} cls="danger"
    onClick={()=>attempt(()=>used.total?put(`/masters/products/${p.id}/state`,{active:false,revision:p.revision}):api('DELETE','/masters/products/'+p.id,undefined,{params:{revision:p.revision}}),'Product choices updated.')}/></>);
 }).catch(e=>toast(e.message));
 return {
  title:'Product Management',sub:'Maintain approved products. Agents select a product instead of typing its name.',
  actions:<Btn label="+ Create product" action="product-add" cls="primary" onClick={()=>edit()}/>,
  body:<><Table headers={['Product / SKU','Brand / capacity','Status','Manage']}>{data.rows.map(p=><tr key={p.id}><td><strong>{p.name}</strong><span className="sub">{p.sku}</span></td><td>{p.brand}<span className="sub">{p.capacity||'No fixed capacity'}</span></td><td><Badge>{p.active?'Active':'Archived'}</Badge></td>
   <td><div className="actions">{data.mayEdit?<><Btn label="Edit" action="product-edit" arg={p.id} cls="small" onClick={()=>edit(p.id)}/><Btn label={p.active?'Archive':'Restore'} action="product-toggle" arg={p.id} cls="small quiet" onClick={()=>attempt(()=>put(`/masters/products/${p.id}/state`,{active:!p.active,revision:p.revision}),'Product choices updated.')}/><Btn label="Delete" action="product-delete" arg={p.id} cls="small danger" onClick={()=>remove(p)}/></>:'View only'}</div></td></tr>)}</Table>
   <div className="callout spaced">Product creation requires a unique SKU, a name and a brand choice. New products appear in New Query for the selected brand. Historical ticket snapshots remain readable after renaming or archiving.</div></>};
}

function RouteForm({country,shifts}){
 const {done}=useAct();
 const people=country.candidates.map(u=>[u.id,u.name+' · '+u.email]);
 return <EditForm save={country.active?'Archive and monitor':'Save routing'} submit={async(v,{key,at})=>{await put(`/masters/countries/${country.id}/route`,{...v,revision:country.revision},key);await done(at,'Monitored route saved for '+country.name+'.');}}>
  <div className="wide callout warn">New contacts will go to Email inbox · Archived market - review. Existing replies stay on the original ticket. Urgent cases alert both leads immediately. Other unacknowledged referrals escalate after 30 staffed minutes or earlier if due.</div>
  <Select label="Responsible lead" name="leadId" options={people} value={country.routing?.leadId||people[0]?.[0]} required/><Select label="Backup" name="backupId" options={people} value={country.routing?.backupId||people[1]?.[0]} required/>
  <Select label="Staffed hours" name="shift" options={shifts} value={country.routing?.shift||'Continuous'}/>
  <div className="wide callout">Choose the staffed hours for this market. Human replies remain available. Review invitations and AI drafts are paused for this market.</div>
 </EditForm>;
}

function useRecords({data,slug,name}){
 const {modal,toast,opening}=useDialogs();
 const {done,attempt}=useAct();
 const countries=slug==='countries',editable=data.mayEdit&&!data.fixed;
 const edit=async id=>{
  try{await opening(()=>get('/masters/'+slug),({rows})=>{const r=rows.find(x=>x.id===id);
   modal((r?'Edit ':'Add ')+name,<EditForm save="Save record" submit={async(v,{key,at})=>{const body={name:v.name,revision:r?.revision};await(r?put(`/masters/${slug}/${r.id}`,body,key):post('/masters/'+slug,body,key));await done(at,'Master data saved.');}}>
    <Field label="Display name" name="name" value={r?.name} required maxLength={100}/><div className="wide callout">{data.help}</div></EditForm>);});}
  catch(e){toast(e.message);}
 };
 const route=async id=>{
  try{await opening(()=>get('/masters/countries'),fresh=>{const r=fresh.rows.find(x=>x.id===id);modal((r.active?'Archive ':'Update routing for ')+r.name,<RouteForm country={r} shifts={fresh.shifts}/>);});}
  catch(e){toast(e.message);}
 };
 const toggle=r=>{
  if(!countries)return attempt(()=>put(`/masters/${slug}/${r.id}/state`,{active:!r.active,revision:r.revision}),'Record '+(r.active?'archived; historical records remain readable.':'restored.'));
  if(!data.mayRoute)return toast('Ask Super Admin to confirm the country route.');
  return r.active?route(r.id):attempt(()=>post(`/masters/countries/${r.id}/restore`,{revision:r.revision}),'Country restored. Held contacts stay on their original tickets until acknowledged.');
 };
 return {
  title:'Master data',sub:'Manage approved choices for the CS team.',
  actions:editable?<Btn label="+ Add record" action="master-add" cls="primary" onClick={()=>edit()}/>:<Badge>Read only</Badge>,
  body:<><div className="callout">{data.help}</div><section className="card spaced"><Table headers={['Record','ID','Status','Actions']}>{data.rows.map(r=><tr key={r.id}><td>{r.name}</td><td>{r.id}</td><td><Badge>{r.active?'Active':'Archived'}</Badge></td>
   <td>{editable?<><Btn label="Edit" action="master-edit" arg={r.id} cls="small" onClick={()=>edit(r.id)}/><Btn label={r.active?'Archive':'Restore'} action="master-toggle" arg={r.id} cls="small quiet" onClick={()=>toggle(r)}/>{countries&&!r.active&&<Btn label="Change routing" action="market-route" arg={r.id} cls="small" onClick={()=>data.mayRoute?route(r.id):toast('Ask Super Admin to confirm the country route.')}/>}</>:'View only'}</td></tr>)}</Table></section></>};
}

function Screen({slug}){
 const navigate=useNavigate(),{state}=useLocation(); // a section picked from the list keeps keyboard focus on the list
 const [q,setQ]=useState('');
 const {data,error}=useQuery({queryKey:['masters',slug,q],queryFn:()=>get('/masters/'+slug,{q}),placeholderData:keepPreviousData}),known=!!data;
 useEffect(()=>{if(known)keepSection(slug);},[known,slug]); // also when the address was opened directly
 if(error)return <div className="callout error" role="alert">{error.message}</div>;
 if(!data)return <p role="status">Loading…</p>;
 const Part={categories:Categories,products:Products}[slug]||Records;
 return <Part data={data} slug={slug} name={data.sections.find(s=>s.slug===slug).name} q={q} setQ={setQ} chosen={!!state?.chosen} go={s=>{navigate('/masters/'+s,{state:{chosen:true}});}}/>;
}
// One toolbar for the nine sections; each section supplies its title, actions and table.
function Frame({data,slug,q,setQ,go,chosen,title,sub,actions,body}){
 return <><Head title={title} sub={sub}/>
  <div className="toolbar"><select id="master-select" autoFocus={chosen} className="date-filter" aria-label="Master data section" value={slug} onChange={e=>go(e.target.value)}>{data.sections.map(s=><option key={s.slug} value={s.slug}>{s.name}</option>)}</select>
   <SearchBox id="master-search" placeholder="Search names, parent paths or IDs..." aria-label="Search master data" style={{maxWidth:400}} value={q} onChange={setQ}/>
   <div className="actions">{data.mayEdit?actions:<Badge>Read only</Badge>}</div></div>{body}</>;
}
const Categories=p=><Frame {...p} {...useCategories(p)}/>;
const Products=p=><Frame {...p} {...useProducts(p)}/>;
const Records=p=><Frame {...p} {...useRecords(p)}/>;

export default function Masters(){
 const me=useMe(),{section}=useParams();
 if(!me.grants.includes('read')&&!me.grants.includes('masters'))return <Denied title="Master data"/>;
 const slug=section||lastSection();
 return <Screen key={slug} slug={slug}/>;
}
