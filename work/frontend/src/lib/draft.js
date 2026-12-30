// One private, stored entry per person and record. It waits here while a page is closed, reloaded or handed to someone else.
import {useCallback,useEffect,useRef,useState} from 'react';
import {del,get,leaving,newKey,put} from './api.js';

let sent=Promise.resolve(); // stores in order; it outlives the page so a quick return reads the newest
// True once every word has arrived, false when that takes too long.
export const settled=()=>Promise.race([sent.then(()=>true),new Promise(go=>{setTimeout(()=>go(false),4000);})]);

// The server settles what is unsaved: an entry whose save worked but whose answer was lost is recognised by its key.
const word=c=>/[\p{L}\p{N}]/u.test(c||'');
// Only a whole, identical beginning counts as saved. The server applies the same rule to a stored copy.
export function unsaved(text,saved){
 const all=text.trim(),was=saved.trim();
 if(!all.startsWith(was))return text;
 const rest=all.slice(was.length);
 return word(rest[0])&&word(was.at(-1))?text:rest.trim();
}

// What is worth storing: words, or a choice made before the first word.
const holds=({text,key,...choices})=>!!text||Object.values(choices).some(Boolean); // eslint-disable-line no-unused-vars

export function useDraft(path,owner){
 const [draft,setDraft]=useState(null),[unread,setUnread]=useState(false),[replaced,setReplaced]=useState(''),latest=useRef(null),timer=useRef(null),here=useRef(false);
 const show=useCallback(body=>{latest.current={...body,text:body?.text||'',key:body?.key||newKey()};setDraft(latest.current);return latest.current.text;},[]);
 const store=useCallback(()=>{
  clearTimeout(timer.current);timer.current=null;
  const body=latest.current;
  if(body)sent=sent.then(()=>holds(body)?put(path,{body},undefined,{owner,signal:AbortSignal.timeout(15000)}):del(path)).catch(e=>{if(e.status===409&&here.current)setReplaced(e.message);}); // this box became another one elsewhere
  return sent;
 },[path,owner]);
 const edit=useCallback((text,more)=>{ // `more`: choices kept with the words, such as the language
  latest.current={...latest.current,...more,text,key:latest.current?.key||newKey()};
  setDraft(latest.current);clearTimeout(timer.current);timer.current=setTimeout(store,700);
 },[store]);
 useEffect(()=>{
  let gone=false;here.current=true;
  let next;
  // Until the stored entry was read nothing can be typed: new words would replace it unseen.
  const read=async()=>{
   await settled();
   try{const kept=await get(path);if(!gone&&!latest.current)show(kept.body);if(!gone)setUnread(false);}
   catch{if(!gone){setUnread(true);next=setTimeout(read,3000);}}
  };
  read();
  const flush=()=>timer.current?store():sent;
  const closing=()=>{if(timer.current)put(path,{body:latest.current},undefined,{owner,keepalive:true}).catch(()=>{});};
  leaving.add(flush);addEventListener('pagehide',closing);
  return()=>{gone=true;clearTimeout(next);here.current=false;leaving.delete(flush);removeEventListener('pagehide',closing);flush();};
 },[path,store,show,owner]);
 // These words are saved. Only words that were not among them stay, as the next entry; the answer says what is left.
 // A page that was left does nothing: the server settles its stored copy, and a newer page may already be writing.
 const clear=useCallback(saved=>{
  const more=unsaved(latest.current.text,saved);
  clearTimeout(timer.current);timer.current=null;
  if(!here.current)return more;
  show(more?{...latest.current,text:more,key:'',origin:''}:null); // what is left keeps its choices, such as acknowledgement only. It is the person's own
  if(more)store();else sent=sent.then(()=>get(path)).catch(()=>{}); // a slow store may still land behind the save; reading settles it
  return more;
 },[path,store,show]);
 // The same words are wanted once more, as an entry of their own.
 const again=useCallback(()=>{show({...latest.current,key:''});store();},[store,show]);
 // Before a save: the server compares what is saved with the stored copy, so that copy must be the newest words.
 // An older one, already replaced here, would come back later as if it had never been sent.
 const ready=useCallback(()=>{if(timer.current)store();return settled();},[store]);
 return {draft,unread,replaced,edit,clear,again,ready};
}
