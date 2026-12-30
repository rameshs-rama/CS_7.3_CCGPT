// Shared controls. Markup follows the approved design: same classes, ids and data attributes.
import {createContext,useCallback,useContext,useEffect,useId,useLayoutEffect,useMemo,useRef,useState,useSyncExternalStore} from 'react';
import {newKey} from './lib/api.js';
import {spot} from './lib/spot.js';

export const Btn=({label,action,arg='',cls='',onClick,children,...rest})=>
 <button type="button" className={cls} data-act={action} data-arg={arg} onClick={onClick} {...rest}>{children??label}</button>;

export function Badge({children}){
 const s=String(children??'');
 const tone=/Approved|Resolved|Closed|Active|Succeeded|Matched|Ready/.test(s)?'green':/Rejected|Overdue|Failed/.test(s)?'red':/Waiting|Pending|unknown|Partial|information|unmatched/.test(s)?'amber':'blue';
 return <span className={'badge '+tone}>{s}</span>;
}
export const Field=({label,name,value='',type='text',hint,...rest})=>
 <div><label htmlFor={name}>{label}</label><input id={name} name={name} type={type} defaultValue={value} {...rest}/>{hint&&<div className="field-hint">{hint}</div>}</div>;
export const Select=({label,name,id=name,options,value,...rest})=>
 <div><label htmlFor={id}>{label}</label><select id={id} name={name} defaultValue={value} {...rest}>{options.map(o=>{const [v,l]=Array.isArray(o)?o:[o,o];return <option key={v} value={v}>{l}</option>;})}</select></div>;
export const people=rows=>rows.map(u=>[u.id,u.label]);
export const Area=({label,name,value='',...rest})=>
 <div className="wide"><label htmlFor={name}>{label}</label><textarea id={name} name={name} defaultValue={value} {...rest}/></div>;
export const Head=({title,sub,children})=>
 <div className="page-head"><div><h1>{title}</h1><p>{sub}</p></div><div className="actions">{children}</div></div>;
export const Note=({warn,children,...rest})=><div className={'wide callout'+(warn?' warn':'')} {...rest}>{children}</div>;
export const Card=({title,actions,children})=>
 <section className="card"><div className="card-head"><h2>{title}</h2><div className="actions">{actions}</div></div><div className="card-body">{children}</div></section>;
export const Table=({headers,children})=>{
 const empty=Array.isArray(children)?!children.length:!children;
 return <div className="table-wrap"><table><thead><tr>{headers.map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{empty?<tr><td colSpan={headers.length} className="empty">No matching records. Change the search or filters.</td></tr>:children}</tbody></table></div>;
};
export const Stats=({items})=>
 <div className="grid stats">{items.map(([l,n,h],i)=><div key={l} className={'stat '+(i===2?'warning':'')}><label>{l}</label><strong>{n}</strong><span className="meta">{h}</span></div>)}</div>;
export const Tabs=({items,current,action='tab',onChange})=>
 <div className="tabs">{items.map(v=><Btn key={v} label={v} action={action} arg={v} cls={'tab '+(current===v?'active':'')} aria-pressed={current===v} onClick={()=>onChange(v)}/>)}</div>;
export const Denied=({title,sub})=>
 <><Head title={title} sub="Your current role does not have this permission."/><Card title="Permission needed"><p>{sub||'This screen is not available for your current role. Ask an administrator if you need access.'}</p></Card></>;

// Search that waits for the person to pause, press Enter or leave the field.
export function SearchBox({value,onChange,...rest}){
 const [text,setText]=useState(value);
 const timer=useRef();
 // The box follows the search when something else changes it (Clear, Back). Its own searches never overwrite newer typing.
 const [seen,setSeen]=useState({value,sent:[]});
 if(value!==seen.value){const mine=seen.sent.lastIndexOf(value);setSeen({value,sent:seen.sent.slice(mine+1)});if(mine<0)setText(value);}
 const commit=v=>{clearTimeout(timer.current);if(v!==value){setSeen(s=>({...s,sent:[...s.sent,v]}));onChange(v);}};
 useEffect(()=>()=>clearTimeout(timer.current),[]);
 return <input value={text} {...rest} onChange={e=>{const v=e.target.value;setText(v);clearTimeout(timer.current);timer.current=setTimeout(()=>commit(v),300);}} onBlur={()=>commit(text)} onKeyDown={e=>{if(e.key==='Enter')commit(text);}}/>;
}

// Figures on their way out cannot be pressed. The control that was pressed gets the keyboard back when the new ones are here.
export function Figures({changing,own,children}){
 const box=useRef(),last=useRef(null),ref=own||box;
 useLayoutEffect(()=>{
  if(changing||!last.current||document.activeElement!==document.body)return;
  const back=last.current;last.current=null;
  (back.isConnected&&!back.disabled?back:ref.current).focus({preventScroll:true});
 });
 return <div className="report-figures" ref={ref} tabIndex={-1} aria-busy={changing} inert={changing} onFocus={e=>{last.current=e.target;}} onBlur={e=>{if(!ref.current?.inert&&e.target.isConnected)last.current=null;}}>{children}</div>;
}

export const DraftUnread=()=><p className="callout warn" role="status" data-draft="unread">Your saved draft could not be read yet. Writing opens again as soon as it is available.</p>;

// Choices a person made on a list (search, last section) return when they come back to it.
const kept=new Map();
export const forgetKept=()=>kept.clear();
export function useKept(key,initial){
 const [value,setValue]=useState(()=>kept.get(key)??initial);
 return [value,v=>{kept.set(key,v);setValue(v);}];
}
export const lastSection=()=>kept.get('masters')||'categories';
export const keepSection=slug=>{kept.set('masters',slug);};

// Dialog and message area ----------------------------------------------------------------
const Dialogs=createContext(null);
export const useDialogs=()=>useContext(Dialogs);

const watch=f=>{document.addEventListener('visibilitychange',f);return()=>document.removeEventListener('visibilitychange',f);};
export const useVisible=()=>useSyncExternalStore(watch,()=>document.visibilityState==='visible');
// False once the page or form that asks has gone.
export function useLive(){const live=useRef(true);useEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);return live;}

// When the control in use has gone, the keyboard carries on from the page and not from the top of the window.
export const keepPlace=()=>{if(document.activeElement===document.body)document.getElementById('main')?.focus({preventScroll:true});};

export function DialogProvider({children}){
 const [view,setView]=useState(null);
 const [message,setMessage]=useState('');
 const dialog=useRef();
 const shown=useRef(0);
 const close=useCallback(()=>{spot.move(0);dialog.current?.close();setView(null);},[]);
 const modal=useCallback((title,body,footer)=>{const id=spot.next();spot.move(id);setView({title,body,footer,id});},[]);
 // Closed with Escape a moment ago, and the browser has not said so yet.
 const catchUp=useCallback(()=>{if(!dialog.current.open&&spot.id===shown.current)spot.move(0);},[]);
 // The browser reports a closed dialog a moment late. By then the next one may be open, and it must stay.
 const closed=()=>{if(dialog.current.open)return;keepPlace();catchUp();setView(v=>v?.id===shown.current?null:v);};
 const start=useCallback(()=>{catchUp();const id=spot.id,here=spot.stay();return {here,close:()=>{if(spot.id===id)close();}};},[close,catchUp]);
 const opening=useCallback(async(ask,show)=>{catchUp();const wanted=spot.ask(),here=spot.stay(),found=await ask();if(wanted()&&here())show(found);return found;},[catchUp]);
 const isOpen=useCallback(()=>!!dialog.current?.open,[]);
 const toast=useCallback((text,stay)=>setMessage(text&&{text,stay}),[]); // `stay`: until the next message
 // The browser's Back shows another page. A dialog about the earlier one must not stay on top of it.
 useEffect(()=>{addEventListener('popstate',close);return()=>removeEventListener('popstate',close);},[close]);
 // For a save whose form has gone by the time it fails.
 const missed=useCallback(problem=>toast(!problem.status||problem.status>=500?'Your last change may not have been saved. Check the record before entering it again.':'Your last change was not saved. '+problem.message),[toast]);
 // A button that saves without a form: pressing it again before the answer never sends a second change.
 const once=useCallback(async(name,work,still='Still saving. Your first press counts.')=>{
  if(spot.running.has(name))return toast(still);
  spot.running.add(name);
  try{await work();}finally{spot.running.delete(name);}
 },[toast]);
 // A notice nobody asked for (a due reminder) waits for the answer to what the person just did, then has its full time.
 const [notice,setNotice]=useState(null),visible=useVisible();
 const announce=useCallback((text,seen)=>setNotice(text&&{text,seen}),[]);
 // Before the browser can take another key: Escape on a dialog that was not marked as shown yet would bring it back.
 useLayoutEffect(()=>{
  if(!view)return;
  shown.current=view.id;
  if(!dialog.current.open)dialog.current.showModal();
  else if(!dialog.current.contains(document.activeElement)){const title=dialog.current.querySelector('#modal-title');title.tabIndex=-1;title.focus();} // one dialog replaced another: not on Close, where a second Enter would lose the work
 },[view]);
 useEffect(()=>{if(!notice||message||!visible)return;let read=false;const seen=setTimeout(()=>{read=true;notice.seen();},2000),t=setTimeout(()=>setNotice(null),4500);return()=>{clearTimeout(seen);clearTimeout(t);if(read)setNotice(null);};},[notice,message,visible]);
 useEffect(()=>{if(!message||message.stay)return;const t=setTimeout(()=>setMessage(''),4500);return()=>clearTimeout(t);},[message]);
 const value=useMemo(()=>({modal,close,toast,missed,once,announce,isOpen,start,opening}),[modal,close,toast,missed,once,announce,isOpen,start,opening]);
 // Inside an open dialog the message must be part of it, or it stays blurred and unread behind it.
 const note=<div id="toast" role="status" aria-live="polite" className={message||notice?'show':''}>{message?message.text:notice?.text}</div>;
 return <Dialogs.Provider value={value}>{children}
  <dialog id="modal" ref={dialog} aria-labelledby="modal-title" onClose={closed}>
   {view&&<div key={view.id} style={{display:'contents'}}>
    <div className="modal-head"><h2 id="modal-title">{view.title}</h2><Btn label="✕" action="close" cls="quiet" aria-label="Close" onClick={close}/></div>
    <div className="modal-body">{view.body}</div>
    {view.footer&&<div className="modal-actions">{view.footer}</div>}
    {note}
   </div>}
  </dialog>
  {!view&&note}
 </Dialogs.Provider>;
}

// Keeps its width while it says "Saving…". A shorter button would pull its neighbour under the pointer, and a double click would press Cancel.
export function Saving({label,busy,cls='primary',onClick,...rest}){
 const [width,setWidth]=useState(0);
 return <button className={cls} style={busy?{minWidth:width}:undefined} aria-disabled={busy} {...rest} onClick={e=>{setWidth(e.currentTarget.offsetWidth);onClick?.(e);}}>{busy?'Saving…':label}</button>;
}

// A form inside the dialog. A refusal keeps every entry; the same key is reused so a retry
// after a lost connection can never save twice.
export function EditForm({save='Save',submit,children,onChange,onCancel,blocked}){
 const {close,missed,start}=useDialogs(),live=useLive();
 const [error,setError]=useState('');
 const [busy,setBusy]=useState(false);
 const [key]=useState(newKey);
 const id=useId();
 const run=async e=>{
  e.preventDefault();
  if(busy||blocked)return;
  const form=e.currentTarget;
  setBusy(true);setError('');
  try{await submit(Object.fromEntries(new FormData(form)),{form,key,at:start()});}
  catch(problem){
   if(live.current)setError(problem.message);
   else missed(problem);
  }
  finally{setBusy(false);}
 };
 return <form id="edit-form" onSubmit={run} onChange={onChange} aria-describedby={id}>
  <div className="form-grid">{children}</div>
  <div className="form-error" id="form-error" role="alert"><span id={id}>{error}</span></div>
  <div className="form-footer"><Btn label="Cancel" action="close" onClick={onCancel||close}/><Saving type="submit" disabled={blocked} busy={busy} label={save}/></div>
 </form>;
}
