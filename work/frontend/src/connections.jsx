// Rehearsals of the mailbox and AI provider set-up. They open no account, take no key and call no model.
import {useQueryClient} from '@tanstack/react-query';
import {get,post,reload} from './lib/api.js';
import {fmt} from './lib/format.js';
import {Badge,Btn,Card,EditForm,Field,Note,Select,Table,useDialogs} from './ui.jsx';

const Box=({children})=><div className="callout spaced">{children}</div>;
const History=({rows})=><Table headers={['Time','User','Action']}>{rows.map((e,i)=><tr key={rows.length-i}><td>{fmt(e.at)}</td><td>{e.actor}</td><td>{e.type}</td></tr>)}</Table>;
const Checked=({children})=><label className="wide check"><input name="confirmed" type="checkbox" required/>{children}</label>;
const BUTTONS={authorise:['1. Confirm Gmail account','setup-gmail-auth'],configure:['2. History and routing','setup-gmail-route'],test:['3. Run demo checks','setup-gmail-test'],finish:['4. Finish demo setup','setup-gmail-finish'],pause:['Pause demo mailbox','setup-gmail-pause'],disconnect:['Disconnect demo mailbox','setup-gmail-disconnect']};
const PAUSES={pause:'Pause demo mailbox',disconnect:'Disconnect demo mailbox'};

export function useSetup(){
 const {modal,close,toast,opening,start}=useDialogs(),client=useQueryClient();
 const load=async(path,show)=>{try{await opening(()=>get(path),show);}catch(e){toast(e.message);}};
 const send=async(path,body,key)=>{try{await post(path,body,key);}catch(e){if(e.status===409)reload(client);throw e;}};
 const mailbox=id=>load('/connections/mailboxes/'+id,r=>modal('Gmail setup · '+r.name,<Mailbox r={r} step={step}/>,<Btn label="Close" action="close" onClick={close}/>));
 // After a step the setup is shown again, unless the person has moved on by then.
 const step=(r,action)=>{
  const form=(title,save,input,body)=>modal(title,<EditForm save={save} submit={async(v,{key,at})=>{
   await send('/connections/mailboxes/'+r.id,{version:r.version,action,...input(v)},key);
   const here=at.here();at.close();const still=start();await reload(client);if(here&&still.here())await mailbox(r.id);}}>{body}</EditForm>);
  if(action==='authorise')return form('Confirm separate Gmail account','Simulate Google authorisation',v=>({email:r.email,confirmed:!!v.confirmed}),<><Note>{r.email} is a separate mailbox. In production, sign in to this exact Google account and approve the required access.</Note><Checked>I confirm this is the correct country mailbox (demo)</Checked></>);
  if(action==='configure')return form('History and country routing','Save routing',v=>({historyStart:v.historyStart,routingStoreId:r.id}),<><Field label="Import history from (IST date)" name="historyStart" type="date" value={r.historyStart} required max={r.today}/><Note>This mailbox routes to {r.country}. Spam and trash are excluded. The date is saved as a demo preference; no email is imported.</Note></>);
  if(action==='test')return form('Run Gmail demo checks','Run demo checks',v=>({result:v.result}),<><Select label="Simulated result" name="result" options={r.results}/><Note>Checks rehearse sender, country route, history date and duplicate handling. They do not verify a real Google account.</Note></>);
  if(action==='finish')return form('Finish Gmail demo setup','Finish demo setup',v=>({confirmed:!!v.confirmed}),<><Note>{r.email} · {r.country} · history from {r.historyStart}</Note><Checked>I reviewed the account, country route and demo results</Checked></>);
  return form(PAUSES[action],'Confirm demo '+action,()=>({}),<Note>Sample sending will pause for this mailbox. Ticket history and past receipts stay intact. Reopen setup, confirm the account and run checks to resume.</Note>);
 };
 const provider=()=>load('/connections/ai',r=>modal('AI provider onboarding',<EditForm save="Save demo preferences" submit={async(v,{key,at})=>{
   await send('/connections/ai',{version:r.version,settingsVersion:r.settingsVersion,provider:v.provider,modelPreset:v.modelPreset,monthlyBudgetUSD:Number(v.monthlyBudgetUSD)},key);
   at.close();await reload(client);toast('Demo AI preferences saved. Existing drafts require a fresh review; no model connected.');}}>
  <Select label="Provider preference" name="provider" options={r.providers} value={r.preferred}/><Select label="Model preset · demonstration only" name="modelPreset" options={r.presets} value={r.modelPreset}/>
  <Field label="Monthly planning budget (USD)" name="monthlyBudgetUSD" type="number" value={r.monthlyBudgetUSD} min="1" max="10000" step="0.01" required/>
  <Note><strong>Credential setup in production:</strong> Super Admin saves the provider key through the authenticated backend into an encrypted secret store. Developers receive a reference, not the key. Test, rotate and revoke from the backend. No key field is provided in this demo. Human review, sending and service approvals remain compulsory.</Note>
  <div className="wide"><h3>Setup activity</h3><History rows={r.history}/></div></EditForm>));
 const check=()=>load('/connections/ai',r=>modal('Test AI setup · simulation',<EditForm save="Run demo test" submit={async(v,{key,at})=>{
   await send('/connections/ai/test',{version:r.version,result:v.result},key);at.close();await reload(client);toast('Recorded simulated AI result. No model called.');}}>
  <Select label="Simulated outcome" name="result" options={r.results}/><Note>No request leaves this support desk. No real credential, model quality, spend limit or billing is validated.</Note></EditForm>));
 return {mailbox,provider,check};
}

function Mailbox({r,step}){
 return <><ol className="v7-steps"><li>Confirm the separate Gmail account.</li><li>Select the history start date and check country routing.</li><li>Run the simulated connection checks.</li><li>Review and finish the demonstration setup.</li></ol>
  <Box><strong>No live connection.</strong> Production uses Google authorisation and server-held tokens. Never paste your Google password or an API key into this prototype.</Box>
  <dl className="fact-list"><dt>Account / sender</dt><dd>{r.email}</dd><dt>Route</dt><dd>{r.country} · {r.domain}</dd><dt>Selected history start</dt><dd>{r.historyStart} · spam and trash excluded</dd><dt>Last finished setup</dt><dd>{r.effectiveHistoryStart||'None'}</dd>
   <dt>Demo mailbox</dt><dd>{r.mailbox}{r.status==='Test failed'&&' · paused until checks pass and setup is finished. Existing emails remain available.'}</dd><dt>State</dt><dd><Badge>{r.status}</Badge></dd><dt>Latest check</dt><dd>{r.test?r.test.result+' · '+fmt(r.test.at):'Not run'}</dd></dl>
  <div className="actions spaced">{r.steps.map(s=><Btn key={s} label={BUTTONS[s][0]} action={BUTTONS[s][1]} arg={r.id} cls={s==='finish'?'primary':''} onClick={()=>step(r,s)}/>)}</div>
  <h3 className="spaced">Setup activity</h3><History rows={r.history}/></>;
}

// Shown on Connections and on Automation settings.
export function ProviderCard({ai}){
 const setup=useSetup();
 return <Card title="AI provider setup · no model calls"><dl className="fact-list"><dt>Preferred provider</dt><dd>{ai.provider}</dd><dt>Model preset</dt><dd>{ai.modelPreset}</dd><dt>Setup</dt><dd><Badge>{ai.status}</Badge></dd><dt>Credential</dt><dd>{ai.credentialStatus}</dd><dt>Live access</dt><dd>Not connected</dd></dl>
  <Box>API keys belong in the production server’s secret store. This prototype accepts no keys and uses a deterministic sample draft. The planning budget does not represent billing or enforced provider spending.</Box>
  <Btn label="Configure AI provider" action="setup-ai" cls="primary" onClick={setup.provider}/>{!['Not configured','Provider changed'].includes(ai.status)&&<> <Btn label="Run demo AI test" action="setup-ai-test" onClick={setup.check}/></>}</Card>;
}
