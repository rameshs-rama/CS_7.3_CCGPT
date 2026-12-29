import test from 'node:test';
import assert from 'node:assert/strict';
import {seed} from '../dist/data.js';
import {hasGrant} from '../dist/v7-config.js';
import {initAIAccess,developerDiagnostics} from '../dist/access-v7.js';

const at='2026-12-10T12:00:00.000Z';
const additions=['kbRead','kbEdit','kbPublish','aiDraft','aiInsights','automationManage','developerTools'];
const forbidden=['read','work','assign','emailSend','shopifyRead','reviewSend','users','roles','accounts','finance','logistics','dispute','correction','merge','importPreview','importPublish','export','insights','masters','approval','automationManage','kbEdit','kbPublish','aiDraft','aiInsights'];
function fixture(){const db=seed();db.v7={audit:[],messages:[],outbox:[],reviews:[]};initAIAccess(db,at);return {db,developer:db.users.find(u=>u.id==='U-DEVELOPER'),admin:db.users.find(u=>u.id==='U1')};}

test('developer demo is a separate builtin role with no inherited customer or admin grants',()=>{
 const {db,developer}=fixture(),role=db.roles.find(r=>r.id==='developer');
 assert.equal(developer.name,'Demo developer');assert.equal(developer.email,'developer.demo@example.com');assert.equal(developer.scope,'Test environment');assert.equal(developer.status,'Active');assert.deepEqual(developer.roles,['developer']);
 assert(role.builtin);assert.deepEqual(role.grants,['kbRead','developerTools']);
 for(const grant of forbidden)assert(!hasGrant(db,developer,grant),grant);
 assert(hasGrant(db,developer,'kbRead'));assert(hasGrant(db,developer,'developerTools'));
 assert(!developer.roles.some(id=>['cm','head','super'].includes(id)));
});
test('KB and AI defaults follow responsibility rather than inheriting every insights role',()=>{
 const {db}=fixture();const grants=id=>db.roles.find(r=>r.id===id).grants.filter(g=>additions.includes(g)).sort();
 assert.deepEqual(grants('cs'),['aiDraft','kbEdit','kbRead']);
 assert.deepEqual(grants('cm'),['aiDraft','aiInsights','kbEdit','kbRead']);
 assert.deepEqual(grants('head'),['aiDraft','aiInsights','kbEdit','kbPublish','kbRead']);
 assert.deepEqual(grants('super'),[...additions].sort());
 for(const id of ['finance','logistics','steward'])assert.deepEqual(grants(id),['kbRead']);
});
test('initialisation preserves existing grants and grants KB read to active custom roles only',()=>{
 const db=seed(),before=new Map(db.roles.map(r=>[r.id,[...r.grants]]));
 db.roles.push({id:'analyst',name:'Analyst',grants:['insights'],builtin:false},{id:'disabled',name:'Disabled role',grants:[],status:'Inactive'},{id:'archived',name:'Archived role',grants:[],active:false},{id:'deleted',name:'Deleted role',grants:[],deleted:true});
 initAIAccess(db,at);
 for(const [id,grants] of before)assert(grants.every(g=>db.roles.find(r=>r.id===id).grants.includes(g)));
 assert.deepEqual(db.roles.find(r=>r.id==='analyst').grants,['insights','kbRead']);
 for(const id of ['disabled','archived','deleted'])assert.deepEqual(db.roles.find(r=>r.id===id).grants,[]);
});
test('initialisation is idempotent and never reactivates or regrants an edited account',()=>{
 const {db,developer}=fixture();developer.status='Inactive';db.roles.find(r=>r.id==='cs').grants=db.roles.find(r=>r.id==='cs').grants.filter(g=>g!=='aiDraft');
 const before=structuredClone(db),result=initAIAccess(db,'2026-12-11T12:00:00Z');assert.deepEqual(db,before);assert.equal(result.initialisedAt,at);
 result.developerRoleId='changed';assert.equal(db.v7.aiAccess.developerRoleId,'developer');
});
test('reserved developer role collisions fail before any permissions are changed',()=>{
 for(const existing of [{id:'developer',name:'Existing developer',grants:['read']},{id:'other',name:' Developer ',grants:['work']}]){
  const db=seed();db.roles.push(existing);const before=structuredClone(db);assert.throws(()=>initAIAccess(db,at),/Developer role already exists/);assert.deepEqual(db,before);
 }
});
test('reserved developer account collisions never add permissions or duplicate an existing identity',()=>{
 for(const value of [{id:'U-DEVELOPER'},{email:' DEVELOPER.DEMO@EXAMPLE.COM '},{name:'Demo developer'}]){
  const db=seed();db.users.push({id:'EXISTING',name:'Existing',email:'existing@example.com',roles:['cs'],status:'Inactive',...value});const before=structuredClone(db);
  assert.throws(()=>initAIAccess(db,at),/account identity already exists/);assert.deepEqual(db,before);
 }
});
test('invalid initialisation date cannot partially change roles or users',()=>{
 const db=seed(),before=structuredClone(db);assert.throws(()=>initAIAccess(db,'not a date'),/valid access/);assert.deepEqual(db,before);
});
test('diagnostics are available to developer and super only by default and never mutate records',()=>{
 const {db,developer,admin}=fixture(),before=structuredClone(db);
 assert.deepEqual(developerDiagnostics(db,developer),developerDiagnostics(db,admin));
 for(const user of db.users.filter(u=>!['U1','U-DEVELOPER'].includes(u.id)))assert.throws(()=>developerDiagnostics(db,user),/developer-tools permission/);
 assert.deepEqual(db,before);
});
test('inactive, unknown or forged user grants cannot obtain diagnostics',()=>{
 const {db,developer}=fixture(),copy={...developer};developer.status='Inactive';assert.throws(()=>developerDiagnostics(db,copy),/Active developer-tools/);
 assert.throws(()=>developerDiagnostics(db,{id:'unknown',status:'Active',roles:['super']}),/permission/);
 assert.throws(()=>developerDiagnostics(db,{...db.users[1],roles:['developer','super']}),/permission/);
 developer.status='Active';db.roles.find(r=>r.id==='developer').active=false;assert.throws(()=>developerDiagnostics(db,developer),/permission/);
});
test('diagnostics return only fixed configuration, not mutable connection claims or raw errors',()=>{
 const {db,developer}=fixture();db.v7.shops=[{domain:'secret-shop.invalid',status:'Connected',accessToken:'shpat_PRIVATE',lastError:'Customer private@example.com'}];db.v7.ai={provider:'secret-provider',apiKey:'sk-PRIVATE',status:'Connected'};db.build={version:'PRIVATE BUILD TOKEN'};
 const result=developerDiagnostics(db,developer);assert.equal(result.build.liveProviderCalls,false);assert(result.connections.every(c=>c.status==='Not connected'));
 assert.deepEqual(result.configuration.storeDomains,['phoenixwaterfilters.co.uk','phoenixwaterfilters.com','phoenixwaterfilters.fr']);
 const json=JSON.stringify(result);for(const value of ['secret-shop','shpat_PRIVATE','private@example.com','secret-provider','sk-PRIVATE','PRIVATE BUILD TOKEN'])assert(!json.includes(value),value);
});
test('diagnostics never include identities, bodies, references or secrets from any counted collection',()=>{
 const {db,developer}=fixture(),sentinel='SENSITIVE-UNIQUE-123';
 db.customers.push({id:sentinel,name:sentinel,email:sentinel+'@example.com',phone:'+99123456789'});
 db.tickets.push({id:sentinel,subject:sentinel,description:sentinel,order:sentinel});
 db.v7.messages.push({body:sentinel,text:sentinel,from:sentinel});db.v7.outbox.push({to:sentinel,text:sentinel});db.v7.reviews.push({recipient:sentinel,token:sentinel});db.v7.audit.push({text:sentinel,actor:sentinel,apiKey:sentinel});
 const result=developerDiagnostics(db,developer),json=JSON.stringify(result);
 assert(!json.includes(sentinel));assert(!json.includes('+99123456789'));assert(!json.includes('maya.demo@example.com'));assert(!json.includes('Maya Rao'));assert(!json.includes('DEMO-104'));
 assert.equal(result.counts.customers,db.customers.length);assert.equal(result.counts.tickets,db.tickets.length);assert.equal(result.counts.emailMessages,1);assert.equal(result.counts.replyOutbox,1);assert.equal(result.counts.reviewRequests,1);assert.equal(result.counts.auditEvents,1);
 assert(Object.values(result.counts).every(n=>Number.isInteger(n)&&n>=0));
});
test('diagnostics tolerate absent optional demo collections and return independent output',()=>{
 const {db,developer}=fixture();delete db.v7.messages;delete db.v7.outbox;delete db.v7.reviews;
 const result=developerDiagnostics(db,developer);assert.equal(result.counts.emailMessages,0);assert.equal(result.counts.replyOutbox,0);assert.equal(result.counts.reviewRequests,0);
 result.configuration.storeDomains.push('changed');result.connections[0].status='Connected';const next=developerDiagnostics(db,developer);
 assert.equal(next.configuration.storeDomains.length,3);assert(next.connections.every(c=>c.status==='Not connected'));
});
