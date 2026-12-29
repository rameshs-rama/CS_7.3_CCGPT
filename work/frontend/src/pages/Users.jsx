import {useRef,useState} from 'react';
import {useQuery,useQueryClient,keepPreviousData} from '@tanstack/react-query';
import {get,post,put,reload} from '../lib/api.js';
import {fmt} from '../lib/format.js';
import {useMe} from '../session.jsx';
import {Badge,Btn,Denied,EditForm,Field,Head,SearchBox,Select,Table,Tabs,useDialogs} from '../ui.jsx';

const useSaved=()=>{
 const client=useQueryClient(),{toast}=useDialogs();
 return async(at,message)=>{at.close();await reload(client);toast(message);};
};

function UserForm({user,data,grants}){
 const saved=useSaved();
 const [picked,setPicked]=useState(user?.roles||[]);
 const [scope,setScope]=useState(user?.scope||'All markets');
 const global=picked.some(r=>['super','head'].includes(r)),cm=picked.includes('cm');
 const held=[...new Set(data.roles.filter(r=>picked.includes(r.id)).flatMap(r=>r.grants))];
 const submit=async(v,{key,at})=>{
  const body={name:v.name,email:v.email,scope:global?'All markets':scope,status:v.status,roles:picked,revision:user?.revision};
  const r=user?await put('/admin/users/'+user.id,body,key):await post('/admin/users',body,key);
  await saved(at,'User and assigned roles saved. '+(r.invitation?(user?'The earlier invitation link stopped working. ':'')+(r.undelivered?'The new invitation could not be stored. Use New invitation to try again.':(user?'A new one is held locally. ':'')+'No invitation email was sent.'):r.sessionsEnded?'Their open sessions ended.':''));
 };
 return <EditForm save="Save user & roles" submit={submit}>
  <Field label="Full name" name="name" value={user?.name} required maxLength={200}/>
  <Field label="Work email" name="email" value={user?.email} type="email" required/>
  <div><label htmlFor="scope">Operational scope</label><select id="scope" name="scope" value={global?'All markets':scope} disabled={global} onChange={e=>setScope(e.target.value)}>
   {data.scopes.map(s=><option key={s} disabled={cm&&['All warehouses','Test environment'].includes(s)}>{s}</option>)}</select></div>
  <Select label="Account state" name="status" options={data.statuses} value={user?.status||'Invited'}/>
  <fieldset className="wide plain-fieldset"><legend>Assigned roles</legend><div className="permission-grid">{data.roles.map(r=><label key={r.id} className="check"><input type="checkbox" name={'role-'+r.id} checked={picked.includes(r.id)} onChange={e=>setPicked(e.target.checked?[...picked,r.id]:picked.filter(x=>x!==r.id))}/>{r.name}</label>)}</div></fieldset>
  <div className="wide callout" id="effective-permissions" aria-live="polite">{global?'All markets · Head of CS and Super Admin have global authority. ':cm?'Country Manager decisions follow the selected market. ':''}Effective permissions: {held.map(g=>grants[g]).join(' · ')||'None selected'}</div>
  <div className="wide callout warn">Roles combine permissions. A separate Super Admin must assign sensitive roles or change your access. Delegates can manage only roles within their own permissions and market. Developer starts with knowledge reading and test diagnostics only. Adding CS or Super Admin grants that role’s operational access. CS ticket visibility remains shared; market scope limits operational actions and approvals. An access change ends that person’s open sessions. Invitation links are held locally and never emailed.</div>
 </EditForm>;
}

function MarketsForm({user,markets}){
 const saved=useSaved();
 const choices=markets.filter(c=>c!==user.scope);
 return <EditForm save="Save download access" submit={async(v,{key,at})=>{await put(`/admin/users/${user.id}/download-markets`,{markets:choices.filter((c,i)=>v['market-'+i]),revision:user.revision},key);await saved(at,'Download access updated.');}}>
  <div className="wide callout">Default · {user.scope}. Select additional markets for service CSV files only. Approval authority stays the same. Removing access invalidates old file links.</div>
  <div className="wide">{choices.map((c,i)=><label key={c} className="check"><input type="checkbox" name={'market-'+i} defaultChecked={user.extraDownloadMarkets.includes(c)}/> {c}</label>)}</div>
 </EditForm>;
}

function RoleForm({role,grants,mayEdit}){
 const saved=useSaved();
 const form=useRef();
 const submit=async(v,{key,at})=>{
  const body={name:v.name,grants:Object.keys(grants).filter(g=>v['grant-'+g]),revision:role?.revision};
  const r=role?await put('/admin/roles/'+role.id,body,key):await post('/admin/roles',body,key);
  await saved(at,'Role saved. '+(r.sessionsEnded?'Assigned users sign in again to receive the changes.':'Assigned users inherit the changes.'));
 };
 const fields=<>
  <Field label="Role name" name="name" value={role?.name} required readOnly={!mayEdit} maxLength={200}/>
  <fieldset className="wide plain-fieldset" ref={form}><legend>Permissions</legend><div className="permission-grid">{Object.entries(grants).map(([g,l])=><label key={g} className="check"><input name={'grant-'+g} type="checkbox" defaultChecked={role?.grants.includes(g)} disabled={role?.id==='super'||!mayEdit}/>{l}</label>)}</div></fieldset>
  <div className="wide callout">{role?role.assigned+' users inherit this role.':'Assign the role to users after saving.'} Ticket editing requires shared customer and ticket access. Delegates can edit ordinary custom roles within their own permissions. Final service approval belongs to Country Manager, Head of CS and Super Admin; a custom role name does not grant that authority.</div></>;
 return mayEdit?<EditForm save="Save role" submit={submit}>{fields}</EditForm>:<div className="form-grid">{fields}</div>;
}

export default function Users(){
 const me=useMe();
 const {modal,toast,once,opening}=useDialogs();
 const people=me.grants.includes('users'),roleAdmin=me.grants.includes('roles');
 const [tab,setTab]=useState(people?'Users':'Roles & permissions');
 const [q,setQ]=useState('');
 const current=people?tab:'Roles & permissions';
 const options={placeholderData:keepPreviousData};
 const users=useQuery({queryKey:['users',q],queryFn:()=>get('/admin/users',{q}),enabled:people&&current==='Users',...options});
 const roles=useQuery({queryKey:['roles',current==='Users'?'':q],queryFn:()=>get('/admin/roles',{q:current==='Users'?'':q}),enabled:people||roleAdmin,...options});
 const log=useQuery({queryKey:['activity',q],queryFn:()=>get('/admin/activity',{q}),enabled:people&&current==='Admin activity',...options});
 if(!people&&!roleAdmin)return <Denied title="User Management"/>;
 // Always open a form on the stored version, not on a list that may be minutes old.
 const openUser=async id=>{
  try{await opening(()=>Promise.all([get('/admin/users'),get('/admin/roles')]),([data,r])=>{const user=data.users.find(u=>u.id===id);
   modal(user?'Assign roles · '+user.name:'Create a user',<UserForm user={user} data={data} grants={r.grants}/>);});}
  catch(e){toast(e.message);}
 };
 const openRole=async id=>{
  try{await opening(()=>get('/admin/roles'),r=>{const role=r.roles.find(x=>x.id===id);
   modal(role?'Review role · '+role.name:'Create a custom role',<RoleForm role={role} grants={r.grants} mayEdit={r.mayEdit}/>);});}
  catch(e){toast(e.message);}
 };
 const openMarkets=async id=>{
  try{await opening(()=>get('/admin/users'),data=>{const user=data.users.find(u=>u.id===id);modal('Download markets · '+user.name,<MarketsForm user={user} markets={data.markets}/>);});}
  catch(e){toast(e.message);}
 };
 const reissue=id=>once('invite-'+id,async()=>{
  try{const r=await post(`/admin/users/${id}/invitation`);await users.refetch();toast(r.undelivered?'The invitation could not be stored. Select New invitation to try again.':'New invitation held locally. Earlier links no longer work. No email was sent.');}
  catch(e){toast(e.message);}
 });
 const failed=(current==='Users'?users:current==='Admin activity'?log:roles).error;
 return <>
  <Head title="User Management" sub="Assign each person their roles and operational scope. Review effective permissions.">
   {people&&<Btn label="+ Create user" action="user-add" cls="primary" onClick={()=>openUser()}/>}{roleAdmin&&<Btn label="+ Create role" action="role-add" onClick={()=>openRole()}/>}</Head>
  <div className="toolbar"><Tabs items={people?['Users','Roles & permissions','Admin activity']:['Roles & permissions']} current={current} onChange={setTab}/>
   <SearchBox id="admin-search" placeholder="Search users, roles or changes..." aria-label="Search administration" style={{maxWidth:370}} value={q} onChange={setQ}/></div>
  {failed&&<div className="callout error" role="alert">{failed.message}</div>}
  {current==='Users'&&users.data&&<Table headers={['User / email','Assigned roles','Scope','Status','Actions']}>{users.data.users.map(u=><tr key={u.id}><td><strong>{u.name}</strong><span className="sub">{u.email}</span></td><td>{u.roleNames}</td><td>{u.scope}</td><td><Badge>{u.status}</Badge></td><td><Btn label="Roles & access" action="user-edit" arg={u.id} cls="small" onClick={()=>openUser(u.id)}/>{u.downloadMarkets&&<Btn label="Download markets" action="download-markets" arg={u.id} cls="small" onClick={()=>openMarkets(u.id)}/>}{u.awaitingPassword&&<Btn label="New invitation" action="invite-reissue" arg={u.id} cls="small" onClick={()=>reissue(u.id)}/>}</td></tr>)}</Table>}
  {current==='Roles & permissions'&&roles.data&&<Table headers={['Role','Permissions','Approval authority','Action']}>{roles.data.roles.map(r=><tr key={r.id}><td>{r.name}<span className="sub">{r.assigned} assigned users</span></td><td>{r.grants.length} enabled</td><td>{r.decides?'Final service decision (within scope)':'No final service decision'}</td><td><Btn label="Review permissions" action="role-edit" arg={r.id} cls="small" onClick={()=>openRole(r.id)}/></td></tr>)}</Table>}
  {current==='Admin activity'&&log.data&&<><Table headers={['Who','Change','Time']}>{log.data.rows.map((r,i)=><tr key={log.data.total-i}><td>{r.actor}</td><td>{r.text}</td><td>{fmt(r.at)}</td></tr>)}</Table>
   {log.data.total>log.data.rows.length&&<div className="table-footer">Showing the latest {log.data.rows.length} of {log.data.total}. Search to find older changes.</div>}</>}
 </>;
}
