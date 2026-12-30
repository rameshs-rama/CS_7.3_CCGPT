// Knowledge Base: reviewed guidance per store and language. A draft never replaces the published answer until someone publishes it.
import {useState} from 'react';
import {keepPreviousData,useQuery,useQueryClient} from '@tanstack/react-query';
import {get,idIn,post,reload} from '../lib/api.js';
import {fmt} from '../lib/format.js';
import {History,Prose} from '../aidraft.jsx';
import {useConversation} from '../conversation.jsx';
import {useMe} from '../session.jsx';
import {Area,Badge,Btn,Card,Denied,EditForm,Field,Head,Note,SearchBox,Select,Table,useDialogs,useKept} from '../ui.jsx';

export default function Knowledge(){
 return useMe().grants.includes('kbRead')?<Desk/>:<Denied title="Knowledge Base"/>;
}

function useArticles(){
 const {modal,close,toast,start,opening}=useDialogs(),client=useQueryClient();
 const show=async(ask,draw)=>{try{await opening(ask,draw);}catch(e){toast(e.message);reload(client);}};
 // Saves, refreshes the list, then shows the article again. A refusal keeps the form and refreshes what is behind it.
 const save=(path,body,done)=>async(v,{key,at})=>{
  let saved;
  try{saved=await post(path,body(v),key);}catch(e){reload(client);throw e;}
  const here=at.here();at.close();const still=start();await reload(client);
  if(done)toast(done);else if(here&&still.here())await view(saved.id);
 };
 const view=id=>show(()=>get('/knowledge/articles/'+idIn(id)),a=>modal(a.title,<><Badge>{a.status}</Badge> <Badge>{a.store}</Badge> <Badge>{a.language}</Badge><p className="meta">Record revision {a.version} · Review by {fmt(a.reviewDueAt)}</p>{a.revising&&<div className="callout spaced">This version is in force. A revision for another market is being prepared and is not shown here.</div>}<Prose>{a.body}</Prose>
   {a.published?<Card title={'Published version '+a.publishedVersion}><p className="meta">Published {fmt(a.published.publishedAt)} · {a.published.language}<br/>Review due {fmt(a.published.reviewDueAt)} · {a.publishedState}</p><Prose>{a.published.body}</Prose></Card>
    :<div className="callout warn spaced">{a.restricted?'A retained published version is outside your market access. An authorised publisher must review this scope change.':'No published version. This article cannot support an AI draft yet.'}</div>}
   <h3 className="spaced">Article history</h3>{a.historyRestricted&&<div className="callout spaced">Some earlier history is outside your market access. The complete audit trail is retained.</div>}<History rows={a.history}/></>,
  <>{a.may.edit&&<Btn label="Edit draft" action="ai-kb-edit" arg={id} onClick={()=>edit(id)}/>}{a.may.publish&&<Btn label="Review and publish" action="ai-kb-publish" arg={id} cls="primary" onClick={()=>publish(a)}/>}{a.may.archive&&<Btn label="Archive article" action="ai-kb-archive" arg={id} onClick={()=>archive(a)}/>}<Btn label="Close" action="close" onClick={close}/></>));
 const edit=id=>show(()=>get(id?`/knowledge/articles/${idIn(id)}/form`:'/knowledge/new'),f=>modal(id?'Edit knowledge draft':'New knowledge article',
  <ArticleForm f={f} again={()=>edit(id)} submit={save(id?'/knowledge/articles/'+id:'/knowledge',v=>({...v,version:f.version,confirmBroaderScope:!!v.confirmBroaderScope}))}/>));
 const publish=a=>modal('Review and publish guidance',<EditForm save="Publish reviewed article" submit={save(`/knowledge/articles/${a.id}/publish`,()=>({version:a.version}))}>
  <div className="wide"><h3>{a.title}</h3><Prose>{a.body}</Prose><p>{a.store} · {a.language} · Review due {fmt(a.reviewDueAt)}</p><p>Category · {a.categoryPath}<br/>Product · {a.product}</p></div>
  <label className="wide check"><input type="checkbox" required/>I have reviewed the scope and answer. This publishes demonstration guidance only.</label></EditForm>);
 const archive=a=>modal('Archive knowledge article',<EditForm save="Archive article" submit={save(`/knowledge/articles/${a.id}/archive`,v=>({version:a.version,reason:v.reason}),'Article archived; previous source history retained.')}>
  <Note>New drafts will stop using this article. Previous citations and history remain.</Note><Area label="Reason for archiving" name="reason" required maxLength={2000}/></EditForm>);
 return {view,edit};
}

// What was typed stays in this window until it is saved or given up, so Escape, Back or a colleague's save costs nobody a long text.
function ArticleForm({f:saved,submit,again}){
 const [held,hold]=useKept('kb-article-'+(saved.id||'new'),null),[first]=useState(held),f={...saved,...first?.values};
 const [scope,setScope]=useState({storeId:f.storeId,categoryId:f.categoryId,productId:f.productId}),[sure,setSure]=useState(false);
 const wider=saved.categoryId&&!scope.categoryId||saved.productId&&!scope.productId||saved.id&&saved.storeId!=='all'&&scope.storeId==='all';
 const note=e=>{const {confirmBroaderScope,...values}=Object.fromEntries(new FormData(e.currentTarget));hold({values,version:saved.version});}; // eslint-disable-line no-unused-vars
 const pick=key=>({value:f[key],onChange:e=>{setScope({...scope,[key]:e.target.value});setSure(false);}});
 return <EditForm save="Save draft" submit={async(...given)=>{await submit(...given);hold(null);}} onChange={note}>
  {first&&<div className="wide callout warn" id="kb-held">Your unsaved changes from earlier are shown.{first.version!==saved.version&&' This article has changed since you typed them. Compare them with the saved text before you save.'} <Btn label="Discard my changes" action="kb-discard" cls="small" onClick={()=>{hold(null);again();}}/></div>}
  <Field label="Article title" name="title" value={f.title} required maxLength={f.limits.title}/><Select label="Store scope" name="storeId" options={f.stores} {...pick('storeId')}/>
  <Select label="Language" name="language" options={f.languages} value={f.language}/><Field label="Review due date (IST)" name="reviewDueAt" type="date" value={f.reviewDueAt} required/>
  <Select label="Approved category" name="categoryId" options={[['','General guidance'],...f.categories]} {...pick('categoryId')}/><Select label="Product scope" name="productId" options={[['','All products'],...f.products]} {...pick('productId')}/>
  {wider&&<div className="wide" id="kb-wider"><label className="check"><input type="checkbox" name="confirmBroaderScope" checked={sure} onChange={e=>setSure(e.target.checked)}/>{saved.categoryId&&!scope.categoryId||saved.productId&&!scope.productId?'I intend to remove the selected restrictions and widen':'I intend to apply this guidance to all three stores and widen'} the scope of this guidance.</label></div>}
  <div className="wide"><label htmlFor="ownerId">Article owner</label><select id="ownerId" name="ownerId" required defaultValue={f.ownerId}><option value="">Choose an active knowledge editor...</option>{f.editors.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select>
   <p className="field-hint">The owner must have editing access for this article’s store scope. Reassign inactive owners before publishing.</p></div>
  <Area label="Approved answer / guidance" name="body" value={f.body} required maxLength={f.limits.body}/>
  <Note>Save creates a draft. Head of CS or Super Admin publishes after review. Editing keeps the last approved version available until a new version is published.</Note></EditForm>;
}

function Desk(){
 const {modal,close}=useDialogs(),mail=useConversation(),articles=useArticles();
 const [q,setQ]=useKept('kb-search',''),[status,setStatus]=useKept('kb-state','All'),[market,setMarket]=useKept('kb-market','all');
 const {data,error}=useQuery({queryKey:['knowledge',q,status,market],queryFn:()=>get('/knowledge',{q,status,market}),placeholderData:keepPreviousData});
 const guide=()=>modal('Try the AI draft journey',<><ol className="v7-steps"><li>Choose <strong>Try incoming email → 8 L filter dimensions</strong>, select the UK inbox and receive the sample. Select <strong>Start working</strong>.</li><li>Review the suggested <strong>Dimensions</strong> question and <strong>Gravity unit / 8 litres</strong>. Keep the follow-up open and save.</li>
   <li>Open <strong>Email conversation</strong>, read the customer message and select <strong>Mark conversation reviewed</strong>.</li><li>Open <strong>AI reply draft</strong>. Generate the demonstration, check its knowledge sources, edit if needed and approve the draft.</li><li>Select <strong>Use in reply</strong>. You still review and queue the email separately. Ticket status and service approvals stay unchanged.</li></ol>
   <div className="callout warn spaced">Try <strong>Inbox → Try incoming email → Four product questions</strong> for multiple topics in one email. All knowledge and responses are synthetic examples. Real Phoenix guidance must be reviewed before any production use.</div></>,<><Btn label="Try incoming email" action="v7-sample" cls="primary" onClick={mail.sample}/><Btn label="Close" action="close" onClick={close}/></>);
 return <><Head title="Knowledge Base" sub="Approved guidance for consistent replies. Draft changes never silently replace a published answer.">{data?.may.create&&<Btn label="+ New article" action="ai-kb-edit" cls="primary" onClick={()=>articles.edit('')}/>}{data?.may.draft&&<Btn label="Try AI draft journey" action="ai-guide" onClick={guide}/>}</Head>
  <div className="v7-scope"><strong>AI assistance · review only</strong><span>Gmail confirmed · not connected</span><span className="badge amber">Synthetic knowledge · no model calls</span></div>
  <div className="callout spaced">These are demonstration articles, not verified Phoenix policies. Only a current published version matching the product, category, store and language can support a draft.</div>
  <div className="toolbar"><SearchBox id="kb-search" aria-label="Search knowledge" placeholder="Search articles, topics or guidance..." maxLength={200} value={q} onChange={setQ}/>
   <select id="kb-state" aria-label="Knowledge status" value={status} onChange={e=>setStatus(e.target.value)}>{(data?.statuses||[status]).map(s=><option key={s}>{s}</option>)}</select>
   <select id="kb-market" aria-label="Knowledge store" value={market} onChange={e=>setMarket(e.target.value)}>{(data?.markets||[[market,'All three stores']]).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></div>
  {error&&<div className="callout error" role="alert">{error.message}</div>}{!data&&!error&&<p role="status">Loading…</p>}
  {data&&!error&&<Card title="Articles"><Table headers={['Article / topic','Store / language','Version / review date','Owner / action']}>{data.articles.map(a=><tr key={a.id} data-article={a.id}><td><Btn label={a.title} action="ai-kb-view" arg={a.id} cls="link" onClick={()=>articles.view(a.id)}/><span className="sub">{a.category} · {a.product}</span></td>
   <td>{a.store}<span className="sub">{a.language}</span></td>
   <td><Badge>{a.status}</Badge><span className="sub">{a.publishedVersion?'Published v'+a.publishedVersion:a.restricted?'Published history restricted':'Not published'} · Record revision {a.version}</span><span className="sub">{a.status==='Draft'?'Draft review due':'Record review due'} {fmt(a.reviewDueAt)}</span>{a.publishedDue&&<><span className="sub">Approved review due {fmt(a.publishedDue)}</span><span className="sub">{a.publishedState}</span></>}</td>
   <td>{a.owner}<div className="actions spaced"><Btn label="View article" action="ai-kb-view" arg={a.id} cls="small" onClick={()=>articles.view(a.id)}/>{a.may.edit&&<Btn label="Edit draft" action="ai-kb-edit" arg={a.id} cls="small" onClick={()=>articles.edit(a.id)}/>}</div></td></tr>)}</Table></Card>}</>;
}
