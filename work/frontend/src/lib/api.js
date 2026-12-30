// One request path for the whole desk: session cookie, CSRF token, safe retries, plain errors.
import {spot} from './spot.js';

let csrf='';
let person='',turn=0; // who this tab is working as, and how often that has changed
let askPassword=null;
let onSignedOut=()=>{},onSomeoneElse=()=>{};
export const setCsrf=token=>{csrf=token||'';};
export const setPerson=id=>{if((id||'')!==person)turn++;person=id||'';};
export const setPasswordPrompt=fn=>{askPassword=fn;};
export const setSignedOut=fn=>{onSignedOut=fn;};
export const setSomeoneElse=fn=>{onSomeoneElse=fn;}; // another tab let a different person in
// Screens with unsaved entries store them here before this tab changes person.
export const leaving=new Set();
const settle=()=>Promise.all([...leaving].map(store=>store()));
export const beforeLeaving=()=>Promise.race([settle(),new Promise(done=>{setTimeout(done,3000);})]);
export const newKey=()=>crypto.randomUUID();

export class ApiError extends Error{
 constructor(message,status,code,details){super(message);Object.assign(this,{status,code,details});}
}

export async function api(method,path,body,{key,params,background,owner,keepalive,signal,again,raw}={}){
 if(owner&&owner!==person)throw new ApiError('This entry belongs to someone else.',0,'other_person');
 const query=params?'?'+new URLSearchParams(Object.entries(params).filter(([,v])=>v!==undefined&&v!==null&&v!=='')):'';
 const write=method!=='GET';
 const headers={};
 if(write){headers['X-CSRF-Token']=csrf;headers['Idempotency-Key']=key||newKey();}
 if(background)headers['X-Background']='1'; // an automatic refresh does not keep an unattended desk signed in
 if(body!==undefined)headers['Content-Type']='application/json';
 const asked=csrf,who=person,when=turn,here=spot.stay(); // the session and the form this request belongs to
 let reply;
 try{reply=await fetch('/v1'+path+query,{method,headers,body:body===undefined?undefined:JSON.stringify(body),credentials:'same-origin',keepalive,signal});}
 catch{throw new ApiError('The desk could not be reached. Your entries are still here. Check the connection and try again.',0,'network');}
 const type=reply.headers.get('content-type')||'';
 const data=raw&&reply.ok?await reply.blob():type.includes('json')?await reply.json():null; // a finished file is kept as it is
 if(who&&when!==turn){ // someone else is using this tab now; a late answer is not theirs
  if(owner)throw new ApiError('This entry belongs to someone else.',0,'other_person');
  return new Promise(()=>{});
 }
 // Another tab let someone else in: what the server now answers is theirs. Only the session itself is read across that change.
 const whose=reply.headers.get('x-person');
 if(who&&!write&&whose&&whose!==who&&path!=='/me'&&path!=='/session'){onSomeoneElse();if(owner)throw new ApiError('This entry belongs to someone else.',0,'other_person');return new Promise(()=>{});}
 if(reply.ok)return data;
 const error=data?.error||{message:'The desk is unavailable. Your entries are still here. Try again shortly.',code:'unavailable'};
 if(error.code==='csrf'&&who&&!again){ // the same person signed in again in another tab: carry on with that session
  const now=await api('GET','/session').catch(()=>null);
  if(now?.userId===person){csrf=now.csrfToken;return api(method,path,body,{key:headers['Idempotency-Key'],params,background,owner,keepalive,again:true});}
 }
 if(error.code==='step_up_required'&&askPassword&&asked===csrf&&await askPassword(here())&&when===turn)return api(method,path,body,{key:headers['Idempotency-Key'],params});
 if(reply.status===401&&error.code==='sign_in_required'&&asked===csrf){
  // This session was replaced, or it ended. Another tab may already have opened the next one.
  const now=who&&!again?await api('GET','/session',undefined,{again:true}).catch(()=>null):null;
  if(now?.userId===person){csrf=now.csrfToken;return api(method,path,body,{key:headers['Idempotency-Key'],params,background,owner,keepalive,again:true});}
  if(now)onSomeoneElse();else if(asked===csrf&&when===turn)onSignedOut(error.message);
 }
 throw new ApiError(error.message,reply.status,error.code,error.details);
}
export const get=(path,params,background)=>api('GET',path,undefined,{params,background});
export const post=(path,body={},key)=>api('POST',path,body,{key});
export const put=(path,body={},key,options)=>api('PUT',path,body,{key,...options});
export const del=path=>api('DELETE',path);
// A record id from the address bar. A slash in it would reach a different address of the desk.
export const idIn=id=>{if(id.includes('/'))throw new ApiError('Nothing was found at this address.',404,'not_found');return encodeURIComponent(id);};
// After a change everything on screen is read again. The page waits for its own records, never for the desk's surroundings.
const AROUND=['me','reminders','demo-accounts'];
export const reload=client=>{const around=q=>AROUND.includes(q.queryKey[0]);client.invalidateQueries({predicate:around});return client.invalidateQueries({predicate:q=>!around(q)});};
