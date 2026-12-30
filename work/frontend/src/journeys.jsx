// Sample journeys (demonstration only): its shortcuts change the demo role and open a named sample. The signed-in desk never loads it.
import {useEffect} from 'react';
import {useNavigate} from 'react-router-dom';
import {useFinance} from './finance.jsx';
import {useService} from './requests.jsx';
import {useSession} from './session.jsx';
import {Btn,useDialogs} from './ui.jsx';

const STOPS=[['Customer history · open sample CUS-104','customer','CUS-104','','/customers/CUS-104'],['Country Manager demo · open sample AR-208','journey-approval','AR-208','U4','/requests'],
 ['Logistics demo · open sample RET-104','journey-return','RET-104','U6','/logistics'],['Logistics demo · partial return and waiver RET-611','journey-return','RET-611','U6','/logistics'],
 ['Finance demo · open sample RF-410','journey-refund','RF-410','U7','/logistics/refunds'],['Insights · keep current demo role','insights','','','/insights'],['Super Admin demo · open User Management','journey-admin','','U1','/users']];

let waiting=null; // the sample to open after the role has changed

export function Journeys(){
 const show=useStop();
 const {modal,close,toast}=useDialogs(),{me,switchTo,moving}=useSession(),navigate=useNavigate();
 const start=async stop=>{
  const [,,,role,path]=stop;
  close();
  if(!role)return navigate(path);
  waiting=stop;
  if(role===me.id&&!moving())return show();
  // A change of role may still be on its way. The step pressed last wins, and it opens on its own role's desk.
  try{const done=await switchTo(role);if(waiting!==stop)return;if(!done)waiting=null;else if(done==='same'&&role===me.id)show();}
  catch(error){if(waiting===stop)waiting=null;toast(error.message);}
 };
 return <Btn label="Sample journeys" action="help" cls="top-help" onClick={()=>modal('Sample journeys',<div className="stack">
  <div className="callout good"><strong>V7.4 · One call, four questions</strong><p>Choose New Query, enter maya.demo@example.com and review the history. Create a new issue and select Call. Pick Available sizes, Available models, Cartridge compatibility and Post-treatment options. Mark all answered, then set one back to Follow-up.</p><p>Save the ticket. Choose Start working to record the final answer. Use Insights → Questions to check topics, products and exports. For an email example, try Email inbox → Try incoming email → Four product questions.</p></div>
  <div className="callout warn"><strong>Fixed sample shortcuts</strong><br/>The role-labelled shortcuts below switch the demo role and open the named sample. They do not open a request you just created.</div>
  <p><strong>To continue your own request:</strong> open Ticket Requests, use <strong>Demo role</strong> to switch view, then reopen your request number. Naveen approves UK requests; Divya and Ramesh can review all markets.</p>
  {STOPS.map(s=><Btn key={s[0]} label={s[0]} action={s[1]} arg={s[2]} cls="full" onClick={()=>start(s)}/>)}
  <div className="callout"><strong>Existing RMA collection waivers</strong><br/>Open a return → Request remaining return waiver → manager decision → inspect any physically received items → complete the agreed remedy and customer update → resolve and close. Try RET-611 for a partial return. Approvals do not alter receipt history.</div>
  <div className="callout"><strong>Try all three replacement arrangements</strong><br/>Open a ticket → Request service action → Replacement. Choose Return first, then replace; Replace now, return later; or Replace without a return. The last option needs an explicit manager-approved exception.</div>
  <div className="callout">Synthetic data only. Changes are saved on this computer until the demo is reset. These role views are not separate logins. No emails, payments, warehouse actions or password links are sent.</div></div>)}/>;
}

function useStop(){
 const navigate=useNavigate(),service=useService(),finance=useFinance();
 return ()=>{
  const [,action,arg,,path]=waiting;
  waiting=null;navigate(path);
  ({'journey-approval':service.open,'journey-return':service.openReturn,'journey-refund':finance.refund})[action]?.(arg);
 };
}

/** Opens the chosen sample once the new role's desk is showing. */
export function SampleStop(){
 const {me}=useSession(),show=useStop();
 useEffect(()=>{if(waiting?.[3]===me.id)show();},[me.id]); // eslint-disable-line react-hooks/exhaustive-deps
 return null;
}
