import {STORES,hasGrant} from './v7-config.js?v=v74-20261229-md1';
import {saveAutomationSettings} from './ai-assist-v7.js?v=v74-20261229-md1';

// A rehearsal, never a credential store or an OAuth client.
const setupDay=at=>new Date(Date.parse(at)+19800000).toISOString().slice(0,10);
const stamp=at=>{const d=new Date(at);if(!Number.isFinite(+d))throw Error('Use a valid setup time.');return d.toISOString();};
const account=(db,user,grant)=>{const u=db.users.find(x=>x.id===user?.id);if(!u||!hasGrant(db,u,grant))throw Error('Active '+grant+' permission is required.');return u;};
const checkVersion=(r,v)=>{if(r.version!==v)throw Error('Setup changed. Reopen the latest setup before continuing.');};
const safeInput=v=>{if(['apiKey','api_key','token','accessToken','refreshToken','secret','password'].some(k=>Object.hasOwn(v,k)))throw Error('Real credentials are not accepted by this demonstration.');};
function record(db,u,r,action,at){const e={at:stamp(at),actorId:u.id,actor:u.name,type:action,text:'Demonstration only; no provider contacted.',setupId:r.id,simulation:true};r.version++;r.updatedAt=e.at;r.updatedBy=u.id;r.history.push({...e});db.v7.audit.push(e);return structuredClone(r);}
export function initOnboarding(db,at=new Date().toISOString()){
 if(db.v7.onboarding)return db.v7.onboarding;
 const createdAt=stamp(at);
 db.v7.onboarding={version:1,simulation:true,gmail:STORES.map(s=>({id:s.id,version:1,status:'Not started',email:s.email,authorisedEmail:'',separateMailbox:true,historyStart:setupDay(createdAt),effectiveHistoryStart:'',routingStoreId:s.id,includeSpam:false,includeTrash:false,liveConnected:false,simulation:true,test:null,history:[],createdAt})),ai:{id:'ai-provider',version:1,provider:db.v7.ai?.settings?.provider||'OpenAI',modelPreset:'Balanced draft model (demo)',monthlyBudgetUSD:25,credentialStatus:'Not supplied',credentialReference:'Server secret reference (demo only)',status:'Not configured',test:null,liveConnected:false,simulation:true,history:[],createdAt}};
 return db.v7.onboarding;
}
export function gmailSetupAction(db,user,id,input,at=new Date().toISOString()){
 const u=account(db,user,'integrationsManage'),state=db.v7.onboarding,r=state?.gmail.find(x=>x.id===id),s=STORES.find(x=>x.id===id);if(!r||!s)throw Error('Choose a confirmed Phoenix mailbox.');safeInput(input);checkVersion(r,input.baseVersion);stamp(at);
 const mailbox=db.v7.mailboxes.find(m=>m.id===id);if(!mailbox)throw Error('Demo mailbox is unavailable.');
 switch(input.action){
 case 'authorise':
  if(input.email!==s.email||input.confirmed!==true)throw Error('Confirm the exact separate Gmail mailbox shown.');
  r.authorisedEmail=s.email;r.status='Account confirmed';r.test=null;break;
 case 'configure':{
  if(r.authorisedEmail!==s.email||['Not started','Disconnected'].includes(r.status))throw Error('Simulate Google authorisation first.');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(input.historyStart||'')||new Date(input.historyStart+'T00:00:00Z').toISOString().slice(0,10)!==input.historyStart||input.historyStart>setupDay(stamp(at)))throw Error('Choose a valid history start date, today or earlier.');
  if(input.routingStoreId!==id)throw Error('The mailbox must route to its confirmed Phoenix store.');
  r.historyStart=input.historyStart;r.routingStoreId=id;r.includeSpam=false;r.includeTrash=false;r.status='Routing saved';r.test=null;break;
 }
 case 'test':
  if(!['Routing saved','Test passed','Test failed'].includes(r.status))throw Error('Save routing and history settings before testing.');
  if(!['pass','rejected'].includes(input.result))throw Error('Choose a supported demonstration test outcome.');
  r.test={result:input.result,at:stamp(at),actorId:u.id,checks:input.result==='pass'?['Exact sender matched','Correct country routing','History date recorded','Duplicate notification ignored']:['Simulated Google access rejection'],simulation:true};r.status=input.result==='pass'?'Test passed':'Test failed';if(input.result!=='pass')mailbox.status='Paused';break;
 case 'finish':
  if(r.status!=='Test passed'||r.test?.result!=='pass'||input.confirmed!==true)throw Error('Pass the latest demo checks and confirm the setup summary first.');
  r.status='Demo ready';mailbox.status='Connected';mailbox.effectiveHistoryStart=r.effectiveHistoryStart=r.historyStart;break;
 case 'pause':
  if(r.status!=='Demo ready')throw Error('Finish the demo setup before pausing.');
  r.status='Paused';mailbox.status='Paused';break;
 case 'disconnect':
  r.status='Disconnected';r.authorisedEmail='';r.test=null;mailbox.status='Paused';break;
 default:throw Error('Unsupported Gmail setup action.');
 }
 r.liveConnected=false;const saved=record(db,u,r,'Gmail setup: '+input.action,at);
 const details={effectiveHistoryStart:r.effectiveHistoryStart,status:mailbox.status,result:r.test?.result||'',text:'Demo mailbox '+mailbox.status+' · '+r.status+' · selected '+r.historyStart+' · last finished '+(r.effectiveHistoryStart||'none')};
 Object.assign(r.history.at(-1),details);Object.assign(db.v7.audit.at(-1),details);Object.assign(saved.history.at(-1),details);return saved;
}
export function configureAIProvider(db,user,input,at=new Date().toISOString()){
 const u=account(db,user,'automationManage'),r=db.v7.onboarding?.ai;if(!r)throw Error('Initialise AI setup first.');safeInput(input);checkVersion(r,input.baseVersion);stamp(at);
 if(!['OpenAI','Anthropic'].includes(input.provider))throw Error('Choose OpenAI or Anthropic.');
 if(!['Balanced draft model (demo)','Economy draft model (demo)'].includes(input.modelPreset))throw Error('Choose a demonstration model preset.');
 const budget=Number(input.monthlyBudgetUSD);if(!Number.isFinite(budget)||budget<1||budget>10000)throw Error('Set a planning budget from USD 1 to 10,000.');
 const s=db.v7.ai.settings;if(input.settingsVersion!==s.version)throw Error('Automation settings changed. Reopen provider setup before saving.');
 // Saving a new setup invalidates existing drafts through settings versioning.
 saveAutomationSettings(db,u,{baseVersion:s.version,provider:input.provider,mode:s.mode,globalPaused:s.globalPaused,knowledgeRequired:true,autoSend:false,autoClose:false,autoReviews:false},at);
 Object.assign(r,{provider:input.provider,modelPreset:input.modelPreset,monthlyBudgetUSD:budget,credentialStatus:'Not supplied',credentialReference:'demo/phoenix/ai/'+input.provider.toLowerCase(),status:'Preferences saved',test:null,liveConnected:false});return record(db,u,r,'AI provider preferences saved',at);
}
export function testAIProvider(db,user,input,at=new Date().toISOString()){
 const u=account(db,user,'automationManage'),r=db.v7.onboarding?.ai;if(!r)throw Error('Initialise AI setup first.');safeInput(input);checkVersion(r,input.baseVersion);stamp(at);
 if(r.status==='Provider changed')throw Error('Provider preference changed. Save the provider setup again before running demo checks.');
 if(!['Preferences saved','Demo checks passed','Demo checks failed'].includes(r.status))throw Error('Save provider preferences before running demo checks.');
 if(!['pass','rejected','budget'].includes(input.result))throw Error('Choose a supported test outcome.');
 if(r.provider!==db.v7.ai.settings.provider)throw Error('Provider preference changed in Automation settings. Save the provider setup again.');
 r.test={result:input.result,at:stamp(at),actorId:u.id,modelCalled:false,realSpendUSD:0,simulation:true};r.status=input.result==='pass'?'Demo checks passed':'Demo checks failed';r.credentialStatus=input.result==='pass'?'Demo reference verified; no key supplied':'No key supplied';r.liveConnected=false;return record(db,u,r,'AI connection rehearsal: '+input.result,at);
}
