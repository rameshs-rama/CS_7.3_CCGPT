import {BRAND,STORES} from './v7-config.js?v=v74-20261229-md1';

const DEVELOPER_ROLE='developer';
const DEVELOPER_USER='U-DEVELOPER';
const DEVELOPER_EMAIL='developer.demo@example.com';
const activeRole=role=>role.active!==false&&!role.deleted&&(!role.status||role.status==='Active');
const normal=value=>String(value||'').trim().toLowerCase();
const count=records=>Array.isArray(records)?records.length:0;

// Apply demo defaults once. Later administrator edits must not be silently
// reversed by a render, reinitialisation or a user's account being deactivated.
export function initAIAccess(db,at=new Date().toISOString()){
 if(!Array.isArray(db.roles)||!Array.isArray(db.users))throw Error('Initialise the existing roles and users before AI access.');
 if(db.v7?.aiAccess)return {...db.v7.aiAccess};
 const time=Date.parse(at);if(!Number.isFinite(time))throw Error('Use a valid access initialisation date.');
 if(db.roles.some(r=>r.id===DEVELOPER_ROLE||normal(r.name)==='developer'))throw Error('A Developer role already exists. Review that role before adding the demo defaults.');
 if(db.users.some(u=>u.id===DEVELOPER_USER||normal(u.email)===DEVELOPER_EMAIL||normal(u.name)==='demo developer'))throw Error('A developer demo account identity already exists. Review it instead of adding roles to an existing user.');

 for(const role of db.roles){
  if(!activeRole(role))continue;
  const grants=new Set(role.grants||[]);grants.add('kbRead');
  if(['cs','cm','head','super'].includes(role.id)){grants.add('kbEdit');grants.add('aiDraft');}
  if(['head','super'].includes(role.id))grants.add('kbPublish');
  if(['cm','head','super'].includes(role.id))grants.add('aiInsights');
  if(role.id==='super'){grants.add('automationManage');grants.add('developerTools');}
  role.grants=[...grants];
 }
 db.roles.push({id:DEVELOPER_ROLE,name:'Developer',grants:['kbRead','developerTools'],builtin:true});
 db.users.push({id:DEVELOPER_USER,name:'Demo developer',email:DEVELOPER_EMAIL,roles:[DEVELOPER_ROLE],scope:'Test environment',status:'Active'});
 db.v7??={};db.v7.audit??=[];
 db.v7.aiAccess={version:1,initialisedAt:new Date(time).toISOString(),developerRoleId:DEVELOPER_ROLE,developerUserId:DEVELOPER_USER};
 return {...db.v7.aiAccess};
}

// Do not spread database objects into this response. Even integration errors,
// log messages, source URLs and configurable labels may contain customer data
// or secrets. Only fixed public configuration and aggregate numbers leave here.
export function developerDiagnostics(db,user){
 const account=db.users?.find(u=>u.id===user?.id);
 const allowed=account?.status==='Active'&&account.roles?.some(id=>db.roles?.some(r=>r.id===id&&activeRole(r)&&r.grants?.includes('developerTools')));
 if(!allowed)throw Error('Active developer-tools permission is required to view diagnostics.');
 return {
  build:{version:'Version 7.4',environment:'Browser-local demonstration',storage:'In-memory sample records; reload resets changes',liveProviderCalls:false},
  configuration:{business:BRAND,storeCount:STORES.length,storeDomains:STORES.map(s=>s.domain),domesticBusinessIncluded:false},
  connections:[
   {service:'Shopify',status:'Not connected',configuredDemoStores:STORES.length},
   {service:'Email',status:'Not connected',configuredDemoStores:STORES.length},
   {service:'Review requests',status:'Not connected',configuredDemoStores:STORES.length},
   {service:'AI provider',status:'Not connected',configuredDemoStores:0},
   {service:'CloudTalk',status:'Not connected',configuredDemoStores:0}
  ],
  counts:{users:count(db.users),roles:count(db.roles),customers:count(db.customers),tickets:count(db.tickets),emailMessages:count(db.v7?.messages),replyOutbox:count(db.v7?.outbox),reviewRequests:count(db.v7?.reviews),auditEvents:count(db.v7?.audit)},
  limitations:[
   'Synthetic demonstration only. No live account or provider credentials are configured by this screen.',
   'Diagnostics expose aggregate counts only. Customer identities, ticket content, messages, tokens and raw logs are excluded.',
   'Developer access does not include customer operations, approvals, automation changes or user administration by default.',
   'Production authentication and access enforcement require the application backend.'
  ]
 };
}
