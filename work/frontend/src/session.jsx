import {createContext,useCallback,useContext,useEffect,useLayoutEffect,useRef,useState} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {beforeLeaving,get,post,del,setCsrf,setPerson,setPasswordPrompt,setSignedOut,setSomeoneElse} from './lib/api.js';
import {spot} from './lib/spot.js';
import {Btn,forgetKept,useDialogs} from './ui.jsx';

const Session=createContext(null);
const others=typeof BroadcastChannel==='undefined'?null:new BroadcastChannel('phoenix-session');
const announce=()=>others?.postMessage('changed');
// Nothing read by one person may stay on screen or in memory for the next.
const home=()=>{history.replaceState(null,'','/');dispatchEvent(new PopStateEvent('popstate'));};
const forget=(client,keep)=>{if(!keep)forgetKept();client.removeQueries({type:'inactive'});return client.resetQueries();};
export const useSession=()=>useContext(Session);
// Dialog bodies are drawn outside this provider: pass what they need in from the page.
export const useMe=()=>useContext(Session).me;

export function SessionProvider({children,signedOut}){
 const client=useQueryClient(),{isOpen,close,toast}=useDialogs();
 const [phase,setPhase]=useState('starting');
 const [notice,setNotice]=useState('');
 const [mode,setMode]=useState('desk');
 const [holder,setHolder]=useState(null); // whose work this tab is showing
 const wanted=useRef(''),line=useRef(Promise.resolve()),switching=useRef(false),here=useRef(''),turns=useRef(0);
 const enter=useCallback(s=>{spot.cancel();here.current=s.userId;sessionStorage.setItem('phoenix-last',s.userId);setCsrf(s.csrfToken);setPerson(s.userId);setHolder(s.userId);setNotice('');setPhase('in');},[]);
 // Quick choices take turns and only the last one counts. False means a later choice replaced this one, 'same' that this person was already here.
 const moving=useCallback(()=>turns.current>0,[]);
 const switchTo=useCallback(userId=>{
  wanted.current=userId;
  const go=async()=>{
   if(wanted.current!==userId)return false;
   if(here.current===userId)return 'same';
   await beforeLeaving();switching.current=true;
   try{const s=await post('/demo/session',{userId});close();toast('');enter(s);announce();forget(client);return true;}finally{switching.current=false;}
  };
  turns.current++;const mine=line.current.then(go,go).finally(()=>{turns.current--;});
  return line.current=mine;
 },[client,enter,close,toast]);
 useEffect(()=>{
  setSignedOut(message=>{if(switching.current)return;here.current='';setCsrf('');spot.cancel();setPhase(p=>{if(p==='in')setNotice(message);return p==='locked'||p==='in'&&isOpen()?'locked':'out';});});
  (async()=>{
   const health=await get('/health').catch(()=>null);
   setMode(health?.mode||'desk');
   const current=await get('/session').catch(()=>null);
   if(current)return enter(current);
   if(health?.mode==='demo')return switchTo('U2').catch(()=>setPhase('out'));
   setPhase('out');
  })();
 },[enter,switchTo,isOpen]);
 const me=useQuery({queryKey:['me'],queryFn:()=>get('/me',undefined,true),enabled:phase==='in',refetchOnWindowFocus:true,refetchInterval:q=>q.state.data?60000:3000});
 const {refetch}=me;
 useEffect(()=>{setSomeoneElse(()=>{if(!switching.current&&phase==='in')refetch();});},[refetch,phase]); // a covered desk waits for its own sign-in
 // Another tab of this browser may sign out or let a different person in. This tab follows at once.
 useEffect(()=>{if(phase!=='in')return;const hear=async()=>{const s=await get('/session').catch(()=>null);if(s?.userId===holder)setCsrf(s.csrfToken);else if(s)refetch();};others?.addEventListener('message',hear);return()=>others?.removeEventListener('message',hear);},[phase,refetch,holder]);
 const changed=phase==='in'&&!!me.data&&me.data.id!==holder;
 useLayoutEffect(()=>{ // before anything is painted
  if(!changed)return;
  close();toast('');home();
  let done=false;
  const follow=async()=>{
   while(!done){
    const s=await get('/session').catch(e=>e.status===401?null:e);
    if(done||!s)return; // signed out: the sign-in page is showing
    if(s.userId){enter(s);forget(client);return;}
    await new Promise(next=>{setTimeout(next,2000);}); // the connection dropped: keep trying
   }
  };
  follow();
  return()=>{done=true;};
 },[changed,close,toast,enter,client]);
 const signOut=useCallback(async()=>{await beforeLeaving();await del('/session').catch(()=>{});here.current='';setCsrf('');setPerson('');spot.cancel();close();toast('');setPhase('out');announce();forget(client);},[client,close,toast]);
 // Signing in again as the same person returns to the open form. Anyone else starts clean.
 const signedIn=async session=>{
  const same=phase==='locked'&&session.userId===holder;
  const last=holder||sessionStorage.getItem('phoenix-last'); // also after a reload
  if(!same){close();toast('');if(last&&session.userId!==last)home();} // the next person does not open the last one's page
  enter(session);announce();
  if(same)client.invalidateQueries();else await forget(client,session.userId===last); // the same person finds their own search again
 };
 const value={me:me.data,mode,enter:signedIn,signOut,switchTo,moving,notice,locked:phase==='locked'};
 if(phase==='starting')return <p className="empty" role="status">Opening the support desk…</p>;
 return <Session.Provider value={value}>{phase==='in'&&!changed&&<PasswordCheck key={holder}/>}
  {phase==='locked'&&<Locked>{signedOut}</Locked>}
  {phase==='out'?signedOut:me.data&&!changed?children:<p className="empty" role="status">{me.error?.message||'Opening the support desk…'}</p>}
 </Session.Provider>;
}

// The session ended while a form was open. Sign-in covers the whole desk; the entries wait behind it.
function Locked({children}){
 const dialog=useRef();
 useEffect(()=>{const before=document.activeElement;dialog.current.showModal();return()=>{if(before?.isConnected)before.focus();};},[]);
 return <dialog id="signed-out" className="signed-out" ref={dialog} aria-label="Sign in again" onKeyDown={e=>{if(e.key==='Escape')e.preventDefault();}} onCancel={e=>e.preventDefault()} onClose={()=>dialog.current?.showModal()}>{children}</dialog>;
}

// Confirms the password again before an administration change, then the original save continues.
// It exists only while its own session does: when that ends, the waiting change is dropped with it.
function PasswordCheck(){
 const dialog=useRef(),waiting=useRef([]); // one answer serves every change that is waiting for it
 const [away,setAway]=useState(false);
 const [error,setError]=useState('');
 const [open,setOpen]=useState(false);
 const settle=useCallback(ok=>{for(const go of waiting.current.splice(0))go(ok);},[]);
 useEffect(()=>{setPasswordPrompt(here=>new Promise(resolve=>{
   waiting.current.push(resolve);
   if(!here)setAway(true);
   if(waiting.current.length===1){setAway(!here);setError('');setOpen(true);dialog.current.showModal();}
  }));
  return()=>{setPasswordPrompt(null);settle(false);};},[settle]);
 const finish=ok=>{settle(ok);setOpen(false);if(dialog.current.open)dialog.current.close();};
 const submit=async e=>{
  e.preventDefault();
  try{await post('/session/step-up',{password:new FormData(e.currentTarget).get('confirm-password')});finish(true);}
  catch(problem){setError(problem.message);}
 };
 return <dialog id="password-check" className="password-check" ref={dialog} aria-labelledby="password-check-title" onClose={()=>finish(false)}>
  {open&&<><div className="modal-head"><h2 id="password-check-title">Confirm it is you</h2></div>
  <form className="modal-body" onSubmit={submit}><p>{away?'An earlier change to staff access is still waiting to be saved. Enter your password to finish it, or cancel to drop it. A form you opened since stays as it is.':'This changes staff access. Enter your password to continue.'}</p>
   <label htmlFor="confirm-password">Password</label><input id="confirm-password" name="confirm-password" type="password" autoComplete="current-password" required autoFocus/>
   <div className="form-error" role="alert">{error}</div>
   <div className="form-footer"><Btn label="Cancel" onClick={()=>finish(false)}/><button className="primary" type="submit">Continue</button></div></form></>}
 </dialog>;
}
