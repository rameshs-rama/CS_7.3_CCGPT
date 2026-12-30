// Reply drafts from published guidance: ask for one, check it and its sources, then place it in the private reply box. Nothing is sent here.
import {useNavigate} from 'react-router-dom';
import {useQueryClient} from '@tanstack/react-query';
import {useState} from 'react';
import {get,idIn,post,reload} from './lib/api.js';
import {settled,useDraft} from './lib/draft.js';
import {fmt} from './lib/format.js';
import {QuestionReview} from './questions.jsx';
import {useMe} from './session.jsx';
import {Badge,Btn,DraftUnread,EditForm,Note,Select,Table,useDialogs,useLive} from './ui.jsx';

export const History=({rows})=><div className="timeline">{rows.length?rows.map((h,i)=><div className="event" key={h.at+i}><strong>{h.action}</strong><p>{h.text}</p><span className="meta">{h.actor} · {fmt(h.at)}</span></div>):<p>No activity yet.</p>}</div>;
export const Prose=({children,cls=''})=><div className={('ai-prose '+cls).trim()}>{String(children||'').split('\n').map((line,i)=><span key={i}>{i>0&&<br/>}{line}</span>)}</div>;

// `converse` opens the email conversation, where an approved draft continues.
export function useAiDrafts(converse){
 const {modal,close,toast,start,opening}=useDialogs(),client=useQueryClient(),navigate=useNavigate(),me=useMe();
 const show=async(ask,draw)=>{try{await opening(ask,draw);}catch(e){toast(e.message);reload(client);}};
 const ticket=id=>{close();navigate('/tickets/'+id);};
 const list=id=>show(()=>get(`/tickets/${idIn(id)}/ai-drafts`),f=>modal('AI reply draft · '+id,<EditForm save="Generate demo draft" submit={async(v,{key,at})=>{
   const made=await post(`/tickets/${id}/ai-drafts`,{version:f.version,language:v.language},key),here=at.here();
   at.close();const still=start();await reload(client);if(here&&still.here())await view(made.id);}}>
  <Note><strong>{f.subject}</strong><p>Working now: {f.worker||'Nobody'} · Ticket revision {f.version}</p><p>{f.provider} preference · {f.mode}{f.paused&&' · Paused'}</p></Note><QuestionReview rows={f.questions}/>
  <Select label="Reply language" name="language" options={f.languages} value={f.language}/>
  <div className="wide"><div className="callout spaced">Claim the ticket, capture each question and review new messages first. This demo checks published guidance for every open question and selected product. Missing guidance requires human review. No AI provider is called.</div><h3>Previous drafts</h3>
   <Table headers={['Draft','Status','Action']}>{f.drafts.map(d=><tr key={d.id}><td>{d.id}<span className="sub">{fmt(d.createdAt)}</span></td><td><Badge>{d.status}</Badge></td><td><Btn label="Review draft" action="ai-draft-view" arg={d.id} cls="small" onClick={()=>view(d.id)}/></td></tr>)}</Table></div></EditForm>));
 const view=(id,problem='')=>show(async()=>{await settled();return get('/ai-drafts/'+idIn(id));},d=>modal('Review AI draft · '+d.ticketId,<Review key={d.id+d.version+d.replaces} problem={problem} d={d} me={me.id} list={list} view={view} source={source} ticket={ticket} converse={converse}/>));
 const source=(id,sourceId)=>show(()=>get(`/ai-drafts/${idIn(id)}/sources/${idIn(sourceId)}`),s=>modal('Cited knowledge · '+s.title,<><p>{s.draftId} · Approved version {s.version} · {s.store} · {s.language}</p><p className="meta">Published {fmt(s.publishedAt)} · Review due {fmt(s.reviewDueAt)}</p>
  <div className="callout spaced">This is the exact source saved with this draft. Later article edits do not change this historical evidence.</div><Prose>{s.body}</Prose></>,<><Btn label="Back to draft" action="ai-draft-view" arg={id} cls="primary" onClick={()=>view(id)}/><Btn label="Close" action="close" onClick={close}/></>));
 return {list,view};
}

function Review({d,problem:told,me,list,view,source,ticket,converse}){
 const {close,toast,start,missed}=useDialogs(),client=useQueryClient(),live=useLive(),open=d.active&&d.status==='Draft',writes=open&&!d.requiresHandoff;
 // Unsaved corrections are kept for this person only, like any other unfinished text.
 const {draft,unread,edit,clear}=useDraft('/drafts/ai-draft/'+d.id,me),[error,setError]=useState(told),[busy,setBusy]=useState(false);
 const mine=open&&draft?.edited?draft:null,text=mine&&writes?mine.text:d.text,note=mine?.note||'';
 const change=more=>edit(more.text??text,{edited:true,note:more.note??note});
 const run=async(work,after)=>{
  if(busy)return;
  setBusy(true);setError('');
  const at=start();
  try{await work();const here=at.here();at.close();const still=start();await reload(client);if(here&&still.here())await after();}
  catch(problem){
   if(!live.current)missed(problem);
   else if(problem.status===409)await view(d.id,problem.message); // drawn again, so the notice about words in the box is there
   else setError(problem.message);
   reload(client);
  }finally{setBusy(false);}
 };
 const review=action=>run(async()=>{await post(`/ai-drafts/${d.id}/review`,{version:d.ticketVersion,draftVersion:d.version,action,text:action==='approve'?text:null,reason:note},draft.key);clear(draft.text);},()=>view(d.id));
 // The reply box may still be storing its last words. They are kept on file, so they must arrive first.
 const use=()=>run(async()=>{if(!await settled())throw Error('Your last words in the reply box are still being saved. Try again in a moment.');await post(`/ai-drafts/${d.id}/use`,{version:d.ticketVersion,draftVersion:d.version,replaces:d.replaces},'use-'+d.id+'-'+d.version+(d.replaces?'-replaces':''));},async()=>{await converse(d.ticketId);toast('Approved draft placed in the reply box. Review and queue separately. Nothing was sent.');});
 return <><Badge>{d.status}</Badge> <Badge>{d.language}</Badge><p className="field-hint">{d.sourceLabel}. Draft approval is not a service approval.</p>
  <p className="meta">{d.provider} preference at generation · {d.templateVersion}<br/>Requested by {d.requestedBy}{d.reviewedBy&&' · Reviewed by '+d.reviewedBy}{d.usedBy&&' · Placed in reply by '+d.usedBy}</p>
  {d.requiresHandoff&&<div className="callout warn spaced"><strong>Human handling required.</strong><br/>{d.handoffReason}</div>}<QuestionReview rows={d.questions}/>
  <label htmlFor="ai-draft-text">{d.requiresHandoff?'Internal handoff suggestion':'Reply draft — review and edit'}</label><textarea id="ai-draft-text" readOnly={!writes||!draft} maxLength={d.limit} value={text} onChange={e=>change({text:e.target.value})}/>
  {open&&unread&&<DraftUnread/>}
  <label htmlFor="ai-review-note" className="spaced">{d.escalation?'Escalation owner and next action (required)':'Review note (optional)'}</label><input id="ai-review-note" readOnly={!open||!draft} maxLength={2000} value={note} onChange={e=>change({note:e.target.value})} placeholder="Record a useful correction or rejection reason"/>
  <h3 className="spaced">Knowledge sources</h3>{d.sources.length?<Table headers={['Article','Approved version','Scope']}>{d.sources.map(s=><tr key={s.id}><td><Btn label={s.title} action="ai-source-view" arg={d.id+'|'+s.id} cls="link" onClick={()=>source(d.id,s.id)}/></td><td>v{s.version}<span className="sub">Review by {fmt(s.reviewDueAt)}</span></td><td>{s.store} · {s.language}</td></tr>)}</Table>
   :<div className="callout warn spaced">No matching current published guidance. Use a human response and improve the knowledge base.</div>}
  <details className="spaced"><summary>Original draft and audit history</summary><Prose cls="spaced">{d.originalText}</Prose><History rows={d.history}/></details>
  {d.active&&d.status==='Approved'&&d.replaces&&<div className="callout warn spaced" id="ai-replaces">Your reply box already has unsent words. Using this draft replaces them. They stay on file.</div>}
  <div id="ai-draft-error" className="form-error" role="alert">{error}</div>
  <div className="modal-actions">{writes&&<Btn id="ai-approve" label="Approve this draft" cls="primary" disabled={!draft} aria-disabled={busy} onClick={()=>review('approve')}/>}{open&&<Btn id="ai-reject" label={d.escalation?'Reject and record handoff':'Reject draft'} disabled={!draft} aria-disabled={busy} onClick={()=>review('reject')}/>}
   {d.active&&d.status==='Approved'&&<Btn id="ai-use" label="Use in reply" cls="primary" aria-disabled={busy} onClick={use}/>}<Btn label="Generate fresh draft" action="ai-draft" arg={d.ticketId} onClick={()=>list(d.ticketId)}/><Btn label="Open ticket" action="ticket" arg={d.ticketId} onClick={()=>ticket(d.ticketId)}/><Btn label="Close" action="close" onClick={close}/></div></>;
}
