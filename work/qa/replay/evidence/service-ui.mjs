import {boot,api} from './service-dom.mjs';
import assert from 'node:assert/strict';
const {REPLACEMENT_PATHS:p}=await api('replacements');
const tests=[];const test=(name,fn)=>tests.push([name,fn]);
const service=(h,r,qty)=>{h.role('U2');h.nav('requests');h.act('approval',r);h.act('revise',r);h.input('#items-qty-0',qty);h.submit({orderVerified:true,reason:'Customer requested an amended quantity'});return h.all('main [data-act="approval"]').at(-1).dataset.arg};
const cancel=(h,r,stop,cancel,alternativeRequestId='',treatment='No refund due')=>{h.role('U6');h.nav('requests');h.act('approval',r);h.act('cancellation',r);return h.submit({stop,cancel,alternativeRequestId,refundTreatment:treatment,proof:'Verified with shop, reference C-42'},'#edit-form',true)};
const waive=(h,ret)=>{h.role('U2');h.nav('logistics');h.act('return',ret);h.act('waiver-request',ret);h.submit({reason:'Customer has one faulty item they cannot safely ship',evidence:'Customer photos and safety review',ownerId:'U4'});h.role('U4');h.nav('requests');h.act('tab','Return waivers');const w=h.all('main [data-act="waiver"]').at(-1).dataset.arg;h.act('waiver',w);h.submit({note:'Confirmed partial waiver against damage photos',confirmed:true});h.click('#waiver-save');assert.ok(!h.text('#waiver-save-error'));return w};
test('S01 return first, release only after inspection, remedy and closure',(h,id)=>{
 let req=h.request('Replacement',p[0]);h.decide(req);assert.match(h.ship(req,'SHIP1',true),/Register the RMA/);
 let ret=h.register(req);assert.match(h.ship(req,'SHIP1',true),/inspection/);h.receive(ret,1,'Damaged — review required');assert.match(h.ship(req,'SHIP1',true),/inspection/);
 h.receive(ret);h.ship(req,'SHIP1');h.note(id,req);h.close(id);
});
test('S02 dispatch first, customer confirms before return, closure still blocked pending receipt',(h,id)=>{
 const req=h.request('Replacement',p[1]);h.decide(req);const ret=h.register(req);h.ship(req,'SHIP2');h.note(id,req);
 assert.match(h.status(id,'Resolved',true),/return/);h.receive(ret);h.close(id);
});
test('S03 no return needs exception assent and shipment, information round trip and closure',(h,id)=>{
 const req=h.request('Replacement',p[2]);h.decide(req,'Need information');h.role('U2');h.nav('requests');h.act('approval',req);h.act('answer-request',req);h.submit({answer:'Customer sent pictures of the broken component.'});
 h.role('U4');h.nav('requests');h.act('approval',req);h.act('approval-next',req);h.input('#reason','Confirmed eligibility');assert.equal(h.el('#decision-form').checkValidity(),false);
 h.decide(req);h.ship(req,'SHIP3');h.note(id,req);h.close(id);
});
test('S04 partial receipt, waiver, manager assent, customer notice, dispatch and closure',(h,id)=>{
 const req=h.request('Replacement',p[0],2);h.decide(req);const ret=h.register(req);h.receive(ret,1);waive(h,ret);h.ship(req,'SHIP4');h.note(id,req);assert.match(h.status(id,'Resolved',true),/waiver/);h.note(id,null,'quantities');h.close(id);
});
test('S05 approved cancellation before dispatch, contradictory outcome blocked, notice and closure',(h,id)=>{
 const req=h.request('Cancellation');h.decide(req);assert.match(cancel(h,req,'Already dispatched','Confirmed cancelled'),/dispatched/);assert.equal(cancel(h,req,'Stopped before dispatch','Confirmed cancelled'),'');h.note(id,null,'cancellation');h.close(id)
});
test('S06 cancellation too late, separate return, verify cancellation fallback and close',(h,id)=>{
 const req=h.request('Cancellation');h.decide(req);assert.equal(cancel(h,req,'Already dispatched','Unconfirmed'),'');assert.ok(h.status(id,'Resolved',true));h.role('U2');h.ticket(id);
 const retreq=h.request('Return');h.decide(retreq);const ret=h.register(retreq);h.receive(ret);h.note(id,retreq);assert.equal(cancel(h,req,'Already dispatched','Unconfirmed',retreq),'');h.note(id,null,'cancellation');h.close(id)
});
test('S07 protected correction must trigger fresh order-specific verification of a pending service request',(h,id)=>{
 const req=h.request('Replacement',p[2]);h.ticket(id);h.act('ticket-correction',id);h.submit({order:'UK-MISMATCH',reason:'Customer provided correct order'});let cr=h.all('main [data-act="correction-review"]').at(-1).dataset.arg;
 h.role('U1');h.act('correction-review',cr);h.submit({note:'confirmed correction'});h.role('U4');h.nav('requests');h.act('approval',req);
 assert.match(h.text('dialog'),/UK-DESK/);assert.match(h.text('dialog'),/UK-MISMATCH/);
 assert.ok(!h.$('dialog [data-act="approval-next"]'));h.role('U2');h.nav('requests');h.act('approval',req);h.act('revise',req);
 assert.equal(h.el('[name="orderVerified"]').checked,false);
 h.submit({reason:'Correct order and product rechecked',orderVerified:true});
 const revised=h.all('main [data-act="approval"]').at(-1).dataset.arg;
 assert.notEqual(revised,req);h.decide(revised);h.ship(revised,'SHIP-7');h.note(id,revised);h.close(id);
 assert.match(h.text('main'),/UK-MISMATCH/);
});
test('S08 return revision reduces expected quantity to received balance, closure must not leave release task',(h,id)=>{
 const r=h.request('Return',null,2);h.decide(r);const ret=h.register(r);h.receive(ret,1);const next=service(h,r,1);h.decide(next);h.note(id,next);
 const result=h.status(id,'Resolved',true);const orphan=h.text('main').includes('Review approved remedy release');
 if(!result)h.status(id,'Closed');
 assert.equal(result,'','After accepted receipt and CS confirmation, a stranded release task remained: '+orphan+'. Extra logistics follow-up allowed closure.');
});
test('S09 customer claims shipment, carrier delivery alone cannot settle receipt',(h,id)=>{
 const r=h.request('Return');h.decide(r);const ret=h.register(r);h.role('U2');h.nav('logistics');h.act('return',ret);h.act('return-follow',ret);h.submit({tracking:'TRK-0909',result:'Carrier delivered; receipt unconfirmed',note:'Customer supplied tracking proof only.'});
 assert.match(h.status(id,'Resolved',true),/outstanding/);h.receive(ret);h.note(id,r);h.close(id);
});
test('S10 rejected request still needs notice, then closure',(h,id)=>{
 const req=h.request('Return');h.decide(req,'Reject');assert.match(h.status(id,'Resolved',true),/follow-ups/);h.note(id,null,'rejected');h.close(id)
});
test('S11 actor hand-off should not permit another CS agent to request a new service silently',(h,id)=>{
 h.role('U3');h.ticket(id);assert.match(h.text('main'),/Working now: Rithika/);h.act('service');assert.match(h.text('dialog'),/Request takeover/);h.act('claim-confirm',id,'dialog ');assert.match(h.text('main'),/Working now: Rithika/);
 h.role('U2');h.ticket(id);h.act('handover-accept');h.role('U3');h.ticket(id);assert.match(h.text('main'),/Working now: Brinda/);assert.ok(h.request('Cancellation'));
});
test('S12 double check damaged dispatch after return waiver and late warehouse receipt',(h,id)=>{
 const req=h.request('Replacement',p[0],2);h.decide(req);const ret=h.register(req);h.receive(ret,1);waive(h,ret);h.receive(ret,2,'Damaged — review required');
 assert.match(h.ship(req,'SHIP12',true),/inspection/);h.receive(ret,2);h.ship(req,'SHIP12');h.note(id,req);h.note(id,null,'quantities');h.close(id);
});
test('S13 RMA receipt should not be dated before ticket and order issue existed',(h,id)=>{
 const r=h.request('Return');h.decide(r);const ret=h.register(r);h.nav('logistics');h.act('return',ret);h.act('receipt',ret);const err=h.submit({qty0:1,receivedAt:'2000-01-01T01:05',proof:'Scanned barcode'},'#edit-form',true);assert.ok(err,'RMA for a new request accepted an implausible year 2000 receipt without warning');
});
test('S14 a blank reason should not submit a service approval request',(h,id)=>{
 assert.throws(()=>h.request('Return',null,1,'    '),/meaningful reason/);
 h.input('#reason','\u200B\u200D');assert.match(h.submit({},'#edit-form',true),/meaningful reason/);
 assert.ok(h.$('dialog[open] #edit-form'));h.submit({reason:'Product cracked'});assert.ok(!h.$('dialog[open]'));
});
test('S15 whitespace order cannot substitute for a verified order on a no-return shipment',(h)=>{
 h.nav('new');h.input('#intake-contact','maya.demo@example.com');h.act('intake-proceed');h.input('#order','   ');h.click('[data-topic-index="0"]');h.click('[data-q-action="answer"]');h.input('#answerRef','MAIL-TEST-CASE');h.click('[name="mode"][value="open"]');assert.match(h.text('#new-error'),/order number/);
 h.input('#order','');h.input('#answerRef','MAIL-TEST-CASE');h.click('[name="mode"][value="open"]');assert.match(h.text('h1'),/^DEMO-/);
 h.act('claim');assert.throws(()=>h.request('Replacement',p[2]),/valid order number/);
});
test('S16 rejected revision should preserve prior approved return duties and tracking',(h,id)=>{
 const req=h.request('Return',null,2);h.decide(req);const ret=h.register(req);h.receive(ret,1);let next=service(h,req,1);h.decide(next,'Reject');h.note(id,null,'rejected');h.role('U6');h.nav('logistics');h.act('return',ret);const header=h.text('dialog');h.act('receipt',ret);const msg=h.submit({qty0:2,proof:'Final parcel arrived'},'#edit-form',true);assert.ok(!msg,'Receipt blocked after rejected revision. '+header.slice(0,90)+' '+msg);
 h.note(id,req);h.close(id);
});
test('S17 verified parcel match keeps quantities separate and return pending until physical scan',(h,id)=>{
 const req=h.request('Return');h.decide(req);const ret=h.register(req);h.nav('logistics');h.act('unmatched');h.submit({reference:'PARCEL-17',warehouse:'United Kingdom',proof:'Warehouse evidence'});h.act('close','','dialog ');h.act('unmatched-list');h.act('parcel-match');h.submit({rma:'RMA-'+req,evidence:'Customer label and order match'});assert.ok(h.text('main').includes('0 of 1 physically received'));assert.match(h.status(id,'Resolved',true),/outstanding/);h.receive(ret);h.note(id,req);h.close(id);
});
test('S18 no-return approvals denied to non-manager CS, logistics, and finance',(h,id)=>{
 const req=h.request('Replacement',p[2]);for(const u of ['U2','U3','U6','U7']){h.role(u);h.nav('requests');h.act('approval',req);assert.ok(!h.$('dialog [data-act="approval-next"]'));assert.match(h.text('dialog'),/Awaiting decision/)}
});
test('S19 completed cancellation outcome should not disappear with a rejected revision',(h,id)=>{
 const req=h.request('Cancellation');h.decide(req);assert.equal(cancel(h,req,'Stopped before dispatch','Confirmed cancelled','','Refund required'),'');assert.match(h.status(id,'Resolved',true),/refund authorisation/);h.role('U2');h.nav('requests');h.act('approval',req);
 assert.ok(!h.$('dialog [data-act="revise"]'));assert.ok(h.$('dialog [data-act="service"]'));h.act('service',id,'dialog ');h.input('#kind','Cancellation');h.input('#items-product-0','SKU-1');h.input('#items-qty-0',2);h.submit({orderVerified:true,reason:'Additional items'});
 const next=h.all('main [data-act="approval"]').at(-1).dataset.arg;
 assert.notEqual(next,req);h.decide(next,'Reject');h.note(id,null,'rejected');assert.match(h.status(id,'Resolved',true),/refund authorisation/);
 assert.match(cancel(h,req,'Stopped before dispatch','Confirmed cancelled','','No refund due'),/refund promise/);assert.match(h.status(id,'Resolved',true),/refund authorisation/);
});
test('S20 prevented dispatch after role change and accurate waiver history on no-return',(h,id)=>{
 const req=h.request('Replacement',p[2]);h.decide(req,'Approve','U5');h.role('U2');h.nav('requests');h.act('approval',req);assert.match(h.text('dialog'),/No-return exception approved/);assert.ok(!h.$('dialog [data-act="dispatch"]'));h.ship(req,'SHIP-20');h.note(id,req);h.close(id)
});
test('S21 informational delivery outcome distinction, failure can coexist with a sent attempt',(h,id)=>{
 const req=h.request('Return');h.decide(req);const ret=h.register(req);h.nav('logistics');h.act('return',ret);h.act('return-follow',ret);h.submit({result:'Instruction delivery failed',note:'Customer message bounced'});h.act('return',ret);assert.ok(h.text('dialog').includes('Instruction delivery failed'));assert.ok(h.status(id,'Resolved',true));
});
test('S22 unreceived items and late waiver keep each other independent, denied waiver information preserved',(h,id)=>{
 const req=h.request('Return',null,2);h.decide(req);const ret=h.register(req);h.receive(ret,1);h.role('U2');h.nav('logistics');h.act('return',ret);h.act('waiver-request',ret);h.submit({reason:'Customer says item is not available',evidence:'Spoke by phone',ownerId:'U4'});h.role('U4');h.nav('requests');h.act('tab','Return waivers');const w=h.all('main [data-act="waiver"]').at(-1).dataset.arg;h.act('waiver',w);h.submit({result:'Need information',note:'Please clarify address'});h.click('#waiver-save');h.receive(ret,2);h.nav('logistics');h.act('return',ret);assert.match(h.text('dialog'),/Superseded by receipt/);h.note(id,req);h.close(id)
});
test('S23 explicit pending waiver approval cannot be reused after changed physical receipt',(h,id)=>{
 const req=h.request('Return',null,2);h.decide(req);const ret=h.register(req);h.receive(ret,1);h.role('U2');h.nav('logistics');h.act('return',ret);h.act('waiver-request',ret);h.submit({reason:'Missing second product',evidence:'Customer email'});h.receive(ret,2);h.nav('logistics');h.act('return',ret);assert.match(h.text('dialog'),/Superseded by receipt/);h.note(id,req);h.close(id);
});
test('S24 overlapping rejected returns expose unambiguous request-specific customer follow-ups',(h,id)=>{
 const req1=h.request('Return');h.decide(req1,'Reject');h.role('U2');h.ticket(id);const req2=h.request('Return',null,2,'Second product also needs a return');h.decide(req2,'Reject');h.role('U2');h.ticket(id);h.input('#note-kind','Customer update sent');
 const labels=[...h.el('#linked-task').options].filter(x=>x.value).map(x=>x.text);assert.ok(labels.length===2);assert.equal(new Set(labels).size,2,'Indistinguishable options for '+req1+' and '+req2+': '+labels.join(' / '));assert.ok(labels.some(x=>x.includes(req1)&&x.includes('TASK-')));assert.ok(labels.some(x=>x.includes(req2)));
 h.note(id,null,req1);assert.match(h.text('main'),/TASK-/);h.input('#note-kind','Customer update sent');assert.deepEqual([...h.el('#linked-task').options].filter(x=>x.value).map(x=>x.text),labels.filter(x=>x.includes(req2)));h.note(id,null,req2);h.close(id);
});
test('S25 one of two waivers must be identified to send the correct customer notice',(h,id)=>{
 const req1=h.request('Return');h.decide(req1);const ret1=h.register(req1);waive(h,ret1);h.role('U2');h.ticket(id);const req2=h.request('Return',null,2,'Another product in this order');h.decide(req2);const ret2=h.register(req2);waive(h,ret2);h.role('U2');h.ticket(id);h.input('#note-kind','Customer update sent');
 const labels=[...h.el('#linked-task').options].filter(x=>x.value).map(x=>x.text);assert.ok(labels.length===2);assert.equal(new Set(labels).size,2,'Indistinguishable options for '+ret1+' and '+ret2+': '+labels.join(' / '));assert.ok(labels.some(x=>x.includes('RMA-'+req1)&&x.includes('TASK-')));h.note(id,null,req2);h.input('#note-kind','Customer update sent');
 assert.deepEqual([...h.el('#linked-task').options].filter(x=>x.value).map(x=>x.text),labels.filter(x=>x.includes(req1)));h.note(id,null,req1);h.note(id,req1);h.note(id,req2);h.close(id);
});
for(const [label,fn] of tests){if(process.argv[2]&&!new RegExp(process.argv[2]).test(label))continue;try{const h=await boot();fn(h,h.make());console.log('PASS',label)}catch(e){console.log('REVIEW',label,'|',String(e.message).slice(0,300),e.stack.split('\n').find(x=>x.includes('service-ui.mjs:')))}}
process.exit(0);
