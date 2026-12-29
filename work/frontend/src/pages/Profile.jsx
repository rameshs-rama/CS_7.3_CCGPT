import {post,newKey} from '../lib/api.js';
import {useSession} from '../session.jsx';
import {Btn,Card,Head,useDialogs} from '../ui.jsx';

export default function Profile(){
 const {me,mode}=useSession();
 const {modal,toast,once}=useDialogs();
 const reset=()=>once('reset',async()=>{
  try{await post('/me/reset-request',{},newKey());toast('Password-reset request added to the administrator queue.');}
  catch(error){toast(error.message);}
 });
 const markets=Object.entries(me.serviceApprover).filter(([,ok])=>ok).map(([name])=>name);
 const permissions=()=>modal('My effective permissions',<>
  <ul>{me.permissions.filter(p=>p.granted).map(p=><li key={p.key}>{p.label}</li>)}</ul>
  <p>Final service decisions: {markets.length?'Eligible within operational scope · '+markets.join(', '):'Not granted'}</p></>);
 return <><Head title="Profile & Security" sub={(mode==='demo'?'Your demo identity':'Your identity')+' and display preferences.'}/>
  <div className="two-col">
   <Card title="My profile"><dl className="fact-list"><dt>Name</dt><dd>{me.name}</dd><dt>Email</dt><dd>{me.email}</dd><dt>Assigned roles</dt><dd>{me.roleNames}</dd><dt>Time zone</dt><dd>India Standard Time · UTC +05:30</dd><dt>Access scope</dt><dd>{me.scope}</dd></dl></Card>
   <Card title="Account security"><div className="callout">{mode==='demo'?'The role menu is a review aid in this isolated demo. Permissions are still checked for every action.':'Your roles and market are checked again for every action. A change to your access ends your open sessions.'}</div>
    <div className="actions spaced"><Btn label="Request password reset" action="my-reset" onClick={reset}/><Btn label="View my permissions" action="my-permissions" onClick={permissions}/></div>
    <p className="meta spaced">A different administrator reviews each reset request. Do not enter real customer information.</p></Card>
  </div></>;
}
