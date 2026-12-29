import {boot} from './replay/evidence/service-dom.mjs';
import {writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const reports=[],path='Replace without a return';
const close=h=>{if(h.$('dialog[open]'))h.act('close','','dialog ')};
const data=h=>{close(h);h.role('U1');h.nav('exports');h.act('export-demo-package');const x=JSON.parse(decodeURIComponent(h.el('dialog[open] a[download]').getAttribute('href').split(',').slice(1).join(','))).datasets;close(h);return x};
const queue=(h,actor,id)=>{close(h);h.role(actor);h.nav('requests');h.act('tab','Protected corrections');h.act('correction-review',id)};
const customer=(h,actor='U1',id='CUS-104')=>{close(h);h.role(actor);h.nav('customers');h.act('customer',id)};
const steward=h=>{h.role('U1');h.nav('users');h.act('user-edit','U3');h.submit({'role-steward':true})};
const pending=h=>h.all('main [data-act=correction-review]').at(-1).dataset.arg;
const approve=h=>h.submit({result:'Approve',note:'Confirmed with customer and verified evidence'});
const linked=h=>{let t=h.make('#1001');h.act('v7-shopify',t);h.submit({},'#v7-shop-search');h.act('v7-shop-order','shopify-demo-uk-1001');h.submit({lineId:'line-uk-1001-1',identityConfirmed:true,productConfirmed:true});close(h);h.ticket(t);return t};
const scenario=async(id,test)=>{
 const h=await boot();
 try{const evidence=test(h);console.log('PASS',id,evidence);reports.push({id,status:'Pass',evidence});}
 catch(e){console.log('FAIL',id,e.stack.slice(0,600),h.text('#form-error'),h.text('#toast'));reports.push({id,status:'Fail',reason:e.message});process.exitCode=1;}
};
await scenario('MD-01 · F05',h=>{
 h.role('U4');h.nav('new');h.input('#intake-contact','maya.demo@example.com');h.act('intake-proceed');h.input('#channel','Call');h.input('#order','SELF77');h.click('[data-topic-index="0"]');h.click('[data-q-action="answer"]');h.click('[name="mode"][value="open"]');
 const t=h.text('h1').split(' ')[0];h.act('claim',t);const q=h.request('Replacement',path);
 h.act('approval',q);assert.match(h.text('dialog'),/Independent approval required/);assert(!h.$('[data-act="approval-next"]'));close(h);
 h.decide(q,'Approve','U5');h.ship(q,'SELF-REPLACE');const row=data(h).serviceRequests.find(r=>r.id===q);
 assert.equal(row.waiver.actorId,'U5');assert.equal(row.requesterId,'U4');assert(row.history.some(x=>x.action==='Self-review refused'));return [q,row.requesterId,row.waiver.actorId,row.shipment.reference].join(' · ');
});
await scenario('MD-02 · F08',h=>{
 const t1=linked(h),q=h.request('Replacement',path);h.decide(q);h.ship(q,'DUP-1');
 const t2=linked(h);h.act('service');h.input('#kind','Replacement');h.input('#condition',path);h.input('#out-product-0','SKU-1');
 assert.match(h.text('#prior-replacements'),/DUP-1/);
 assert.match(h.submit({orderVerified:true,reason:'Same unit',exceptionReason:'Broken'},'#edit-form',true),/Existing replacement/);
 h.act('duplicate-replacement',q);const ds=data(h);
 assert.equal(ds.serviceRequests.filter(r=>r.shipment).length,1);assert.equal(ds.serviceRequests.find(r=>r.id===q).linkedContacts[0].ticketId,t2);
 h.role('U2');h.ticket(t2);h.act('service');h.input('#kind','Replacement');h.input('#condition',path);h.input('#out-product-0','SKU-1');
 h.submit({orderVerified:true,reason:'Replacement tap arrived damaged',exceptionReason:'Broken',repeatReason:'Defective replacement',repeatEvidence:'Photos from unpacking'});
 const next=h.all('main [data-act=approval]').at(-1).dataset.arg;
 h.role('U4');h.nav('requests');h.act('approval',next);h.act('approval-next',next);assert(h.el('#repeatConfirmed').required);
 h.submit({reason:'New damage evidenced',waiverConfirmed:true,repeatConfirmed:true},'#decision-form');h.act('decision-save',next);h.ship(next,'DUP-2');
 const d=data(h);assert.equal(d.serviceRequests.find(r=>r.id===next).shipment.priorShipment,'DUP-1');
 return t1+' + '+t2+' one linked contact. '+next+' approved only with proof and acknowledgement of DUP-1';
});
await scenario('MD-12 · V-02',h=>{
 customer(h);h.act('correction','CUS-104');h.submit({email:'new-address@example.test',reason:'Confirmed on ticket'});
 const cr=pending(h);h.act('correction-review',cr);assert.match(h.submit({result:'Approve',note:'Own decision'},'#edit-form',true),/different authorised/);
 close(h);steward(h);queue(h,'U3',cr);approve(h);
 customer(h,'U2');h.act('correction-phone','CUS-104');h.submit({phone:'+44 7700 906602',reason:'Confirmed by phone'});const phone=pending(h);queue(h,'U1',phone);approve(h);
 const d=data(h),c=d.customers.find(x=>x.id==='CUS-104');assert.equal(c.email,'new-address@example.test');assert.equal(c.phone,'+447700906602');assert(c.aliases.includes('maya.demo@example.com'));assert(d.corrections[0].history.some(x=>x.action==='Refused'));
 return cr+' own decision denied, approved by U3 and '+phone+' approved by U1. Previous email retained.';
});
await scenario('MD-12 · Finance',h=>{
 customer(h,'U2');h.act('correction-financial','CUS-104');h.submit({financial:'REF-DEMO-42',reason:'Customer reconciliation case'});
 const cr=pending(h);queue(h,'U1',cr);approve(h);let d=data(h);assert.equal(d.corrections.at(-1).status,'Finance verification');assert(!d.customers[0].financialReference);
 queue(h,'U7',cr);approve(h);const verified=data(h);assert.equal(verified.customers[0].financialReference,'REF-DEMO-42');assert.deepEqual(d.refunds,verified.refunds);return cr+' U2 requested, U1 reviewed, U7 verified. Refunds unchanged.';
});
await scenario('MD-12 · Merge',h=>{
 steward(h);customer(h,'U1','CUS-520');h.act('merge','CUS-520');h.act('merge-request','CUS-520|CUS-521');
 h.submit({survivorConfirmed:true,reason:'Synthetic positive-control fixture with independent evidence'});
 const cr=pending(h);queue(h,'U3',cr);approve(h);
 let d=data(h);assert.equal(d.customers.find(x=>x.id==='CUS-521').mergedInto,'CUS-520');
 customer(h,'U1','CUS-520');h.act('merge-undo','CUS-520|CUS-521');h.submit({survivorConfirmed:true,reason:'Restore household member after verification'});
 const undo=pending(h);queue(h,'U3',undo);approve(h);
 assert(!data(h).customers.find(x=>x.id==='CUS-521').mergedInto);return cr+' and '+undo+' · independent merge and reversal with preserved source identities.';
});
await scenario('MD-12 · Note',h=>{
 const id=h.make('NOTE-1');h.input('#note-kind','Internal note');h.input('#note-text','Refer to amended@example.test. Email not verified.');
 const form=h.el('#note-form');const fake=document.createElement('input');fake.name='email';fake.value='amended@example.test';form.append(fake);form.requestSubmit();
 const d=data(h);assert(d.activities.some(x=>x.ticketId===id&&x.type==='Internal note'));assert.equal(d.corrections.length,0);assert.equal(d.customers[0].email,'maya.demo@example.com');
 return id+' normal note accepted. Attempt to write email through the same form had no effect.';
});
writeFileSync('returns-ui-results.json',JSON.stringify(reports,null,2));
