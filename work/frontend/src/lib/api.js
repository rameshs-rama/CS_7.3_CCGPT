// One request path for the whole desk: session cookie, CSRF token, safe retries, plain errors.
let csrf='';
let askPassword=null;
let onSignedOut=()=>{};
export const setCsrf=token=>{csrf=token||'';};
export const setPasswordPrompt=fn=>{askPassword=fn;};
export const setSignedOut=fn=>{onSignedOut=fn;};
export const newKey=()=>crypto.randomUUID();

export class ApiError extends Error{
 constructor(message,status,code,details){super(message);Object.assign(this,{status,code,details});}
}

export async function api(method,path,body,{key,params,background}={}){
 const query=params?'?'+new URLSearchParams(Object.entries(params).filter(([,v])=>v!==undefined&&v!==null&&v!=='')):'';
 const write=method!=='GET';
 const headers={};
 if(write){headers['X-CSRF-Token']=csrf;headers['Idempotency-Key']=key||newKey();}
 if(background)headers['X-Background']='1'; // an automatic refresh does not keep an unattended desk signed in
 if(body!==undefined)headers['Content-Type']='application/json';
 let reply;
 try{reply=await fetch('/v1'+path+query,{method,headers,body:body===undefined?undefined:JSON.stringify(body),credentials:'same-origin'});}
 catch{throw new ApiError('The desk could not be reached. Your entries are still here. Check the connection and try again.',0,'network');}
 const type=reply.headers.get('content-type')||'';
 const data=type.includes('json')?await reply.json():null;
 if(reply.ok)return data;
 const error=data?.error||{message:'The desk is unavailable. Your entries are still here. Try again shortly.',code:'unavailable'};
 if(error.code==='step_up_required'&&askPassword&&await askPassword())return api(method,path,body,{key:headers['Idempotency-Key'],params});
 if(reply.status===401&&error.code==='sign_in_required')onSignedOut(error.message);
 throw new ApiError(error.message,reply.status,error.code,error.details);
}
export const get=(path,params,background)=>api('GET',path,undefined,{params,background});
export const post=(path,body={},key)=>api('POST',path,body,{key});
export const put=(path,body={},key)=>api('PUT',path,body,{key});
export const del=path=>api('DELETE',path);
