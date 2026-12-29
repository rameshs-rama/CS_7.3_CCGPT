// Shared controls. Markup follows the approved design: same classes, ids and data attributes.
import {createContext,useCallback,useContext,useEffect,useId,useMemo,useRef,useState} from 'react';
import {newKey} from './lib/api.js';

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
export const Area=({label,name,value='',...rest})=>
 <div className="wide"><label htmlFor={name}>{label}</label><textarea id={name} name={name} defaultValue={value} {...rest}/></div>;
export const Head=({title,sub,children})=>
 <div className="page-head"><div><h1>{title}</h1><p>{sub}</p></div><div className="actions">{children}</div></div>;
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
 <><Head title={title} sub="Access follows the current role selection."/><div className="callout warn">{sub||'This screen is not available for your current role. Ask an administrator if you need access.'}</div></>;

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

export function DialogProvider({children}){
 const [view,setView]=useState(null);
 const [message,setMessage]=useState('');
 const dialog=useRef();
 const serial=useRef(0);
 const close=useCallback(()=>{dialog.current?.close();setView(null);},[]);
 const modal=useCallback((title,body,footer)=>setView({title,body,footer,id:++serial.current}),[]);
 const isOpen=useCallback(()=>!!dialog.current?.open,[]);
 const toast=useCallback(text=>setMessage({text}),[]);
 useEffect(()=>{if(view&&!dialog.current.open)dialog.current.showModal();},[view]);
 useEffect(()=>{if(!message)return;const t=setTimeout(()=>setMessage(''),4500);return()=>clearTimeout(t);},[message]);
 const value=useMemo(()=>({modal,close,toast,isOpen}),[modal,close,toast,isOpen]);
 // Inside an open dialog the message must be part of it, or it stays blurred and unread behind it.
 const note=<div id="toast" role="status" aria-live="polite" className={message?'show':''}>{message?.text}</div>;
 return <Dialogs.Provider value={value}>{children}
  <dialog id="modal" ref={dialog} aria-labelledby="modal-title" onClose={()=>setView(null)}>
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

// A form inside the dialog. A refusal keeps every entry; the same key is reused so a retry
// after a lost connection can never save twice.
export function EditForm({save='Save',submit,children,onChange,onCancel}){
 const {close}=useDialogs();
 const [error,setError]=useState('');
 const [busy,setBusy]=useState(false);
 const [key]=useState(newKey);
 const id=useId();
 const run=async e=>{
  e.preventDefault();
  if(busy)return;
  const form=e.currentTarget;
  setBusy(true);setError('');
  try{await submit(Object.fromEntries(new FormData(form)),{form,key});}
  catch(problem){setError(problem.message);}
  finally{setBusy(false);}
 };
 return <form id="edit-form" onSubmit={run} onChange={onChange} aria-describedby={id}>
  <div className="form-grid">{children}</div>
  <div className="form-error" id="form-error" role="alert"><span id={id}>{error}</span></div>
  <div className="form-footer"><Btn label="Cancel" action="close" onClick={onCancel||close}/><button className="primary" type="submit" aria-disabled={busy}>{busy?'Saving…':save}</button></div>
 </form>;
}
