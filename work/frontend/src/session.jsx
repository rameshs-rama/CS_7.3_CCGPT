import {createContext,useCallback,useContext,useEffect,useRef,useState} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {get,post,del,setCsrf,setPasswordPrompt,setSignedOut} from './lib/api.js';
import {Btn,useDialogs} from './ui.jsx';

const Session=createContext(null);
// Nothing read by one person may stay on screen or in memory for the next.
const forget=client=>{client.removeQueries({type:'inactive'});return client.resetQueries();};
export const useSession=()=>useContext(Session);
export const useMe=()=>useContext(Session).me;

export function SessionProvider({children,signedOut}){
 const client=useQueryClient(),{isOpen,close}=useDialogs();
 const [phase,setPhase]=useState('starting');
 const [notice,setNotice]=useState('');
 const [mode,setMode]=useState('desk');
 const enter=useCallback(token=>{setCsrf(token);setNotice('');setPhase('in');},[]);
 const switchTo=useCallback(async userId=>{
  const s=await post('/demo/session',{userId});
  setCsrf(s.csrfToken);setPhase('in');await forget(client);
 },[client]);
 useEffect(()=>{
  setSignedOut(message=>{setCsrf('');setPhase(p=>{if(p==='in')setNotice(message);return p==='locked'||p==='in'&&isOpen()?'locked':'out';});});
  (async()=>{
   const health=await get('/health').catch(()=>null);
   setMode(health?.mode||'desk');
   const current=await get('/session').catch(()=>null);
   if(current)return enter(current.csrfToken);
   if(health?.mode==='demo')return switchTo('U2').catch(()=>setPhase('out'));
   setPhase('out');
  })();
 },[enter,switchTo,isOpen]);
 const me=useQuery({queryKey:['me'],queryFn:()=>get('/me',undefined,true),enabled:phase==='in',refetchOnWindowFocus:true,refetchInterval:60000});
 const signOut=useCallback(async()=>{await del('/session').catch(()=>{});setCsrf('');setPhase('out');forget(client);},[client]);
 // Signing in again as the same person returns to the open form. Anyone else starts clean.
 const signedIn=async({userId,csrfToken})=>{
  const same=phase==='locked'&&userId===me.data?.id;
  if(!same)close();
  enter(csrfToken);
  if(same)client.invalidateQueries();else{if(phase==='locked')history.replaceState(null,'','/');await forget(client);}
 };
 const value={me:me.data,mode,enter:signedIn,signOut,switchTo,notice,locked:phase==='locked'};
 if(phase==='starting')return <p className="empty" role="status">Opening the support desk…</p>;
 return <Session.Provider value={value}><PasswordCheck/>
  {phase==='locked'&&<Locked>{signedOut}</Locked>}
  {phase==='out'?signedOut:me.data?children:<p className="empty" role="status">{me.error?.message||'Opening the support desk…'}</p>}
 </Session.Provider>;
}

// The session ended while a form was open. Sign-in covers the whole desk; the entries wait behind it.
function Locked({children}){
 const dialog=useRef();
 useEffect(()=>{dialog.current.showModal();},[]);
 return <dialog id="signed-out" className="signed-out" ref={dialog} aria-label="Sign in again" onKeyDown={e=>{if(e.key==='Escape')e.preventDefault();}} onCancel={e=>e.preventDefault()} onClose={()=>dialog.current?.showModal()}>{children}</dialog>;
}

// Confirms the password again before an administration change, then the original save continues.
function PasswordCheck(){
 const dialog=useRef(),answer=useRef(null);
 const [error,setError]=useState('');
 const [open,setOpen]=useState(false);
 useEffect(()=>{setPasswordPrompt(()=>new Promise(resolve=>{answer.current=resolve;setError('');setOpen(true);dialog.current.showModal();}));},[]);
 const finish=ok=>{answer.current?.(ok);answer.current=null;setOpen(false);if(dialog.current.open)dialog.current.close();};
 const submit=async e=>{
  e.preventDefault();
  try{await post('/session/step-up',{password:new FormData(e.currentTarget).get('confirm-password')});finish(true);}
  catch(problem){setError(problem.message);}
 };
 return <dialog id="password-check" className="password-check" ref={dialog} aria-labelledby="password-check-title" onClose={()=>finish(false)}>
  {open&&<><div className="modal-head"><h2 id="password-check-title">Confirm it is you</h2></div>
  <form className="modal-body" onSubmit={submit}><p>This changes staff access. Enter your password to continue.</p>
   <label htmlFor="confirm-password">Password</label><input id="confirm-password" name="confirm-password" type="password" autoComplete="current-password" required autoFocus/>
   <div className="form-error" role="alert">{error}</div>
   <div className="form-footer"><Btn label="Cancel" onClick={()=>finish(false)}/><button className="primary" type="submit">Continue</button></div></form></>}
 </dialog>;
}
