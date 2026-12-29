import {useState} from 'react';
import {post} from '../lib/api.js';
import {useSession} from '../session.jsx';
import {Btn} from '../ui.jsx';

const Frame=({title,children,inside})=>{const Tag=inside?'div':'main';return <Tag className="sign-in" id={inside?undefined:'main'}><div><section className="card">
 <div className="brand"><img width="52" height="64" src="/assets/phoenix-gravity-white.png" alt="Phoenix Gravity"/><div>Support<br/>Desk</div></div>
 <div className="card-body"><h1>{title}</h1>{children}</div></section>
 <footer className="desk-owner">© Owned by RAMA Pure Water Pvt Ltd</footer></div></Tag>;};

export default function SignIn(){
 const {enter,notice,locked}=useSession();
 const [view,setView]=useState('sign-in');
 const [message,setMessage]=useState('');
 const [error,setError]=useState('');
 const [busy,setBusy]=useState(false);
 const show=next=>{setView(next);setError('');setMessage('');};
 const submit=async e=>{
  e.preventDefault();
  const v=Object.fromEntries(new FormData(e.currentTarget));
  setBusy(true);setError('');
  try{
   if(view==='sign-in')await enter(await post('/session',v));
   else setMessage((await post('/session/forgotten',{email:v.email})).message);
  }catch(problem){setError(problem.message);}
  finally{setBusy(false);}
 };
 const signIn=view==='sign-in';
 return <Frame title={signIn?'Sign in':'Request password reset'} inside={locked}>
  {notice&&signIn&&<div className="callout warn spaced" role="status">{notice}{locked&&' Your open form and its entries are kept for you.'}</div>}
  <form className="spaced" onSubmit={submit}>
   <div><label htmlFor="email">Work email</label><input id="email" name="email" type="email" autoComplete="username" required autoFocus/></div>
   {signIn&&<div><label htmlFor="password">Password</label><input id="password" name="password" type="password" autoComplete="current-password" required/></div>}
   <div className="form-error" role="alert">{error}</div>
   {message&&<div className="callout good" role="status">{message}</div>}
   <div className="actions"><button className="primary" type="submit" disabled={busy}>{signIn?'Sign in':'Send request'}</button>
    <Btn cls="quiet" onClick={()=>show(signIn?'forgotten':'sign-in')}>{signIn?'Forgotten password?':'Back to sign in'}</Btn></div>
  </form>
 </Frame>;
}

export function SetPassword(){
 const [state,setState]=useState({});
 const token=location.hash.slice(1);
 const submit=async e=>{
  e.preventDefault();
  const v=Object.fromEntries(new FormData(e.currentTarget));
  if(v.password!==v.again)return setState({error:'The two passwords do not match.'});
  try{const r=await post('/session/password',{token,password:v.password});history.replaceState(null,'','/set-password');setState({done:r.message});}
  catch(problem){setState({error:problem.message});}
 };
 return <Frame title="Choose a password">{state.done?<><div className="callout good spaced" role="status">{state.done}</div><p><a href="/">Go to sign in</a></p></>:
  <form className="spaced" onSubmit={submit}>
   <div><label htmlFor="password">New password</label><input id="password" name="password" type="password" minLength={12} autoComplete="new-password" required autoFocus/><div className="field-hint">At least 12 characters.</div></div>
   <div><label htmlFor="again">Repeat new password</label><input id="again" name="again" type="password" autoComplete="new-password" required/></div>
   <div className="form-error" role="alert">{state.error}</div>
   <button className="primary" type="submit">Save password</button>
  </form>}</Frame>;
}
