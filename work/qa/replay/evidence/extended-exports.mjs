import {boot,api} from './service-dom.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const {REPLACEMENT_PATHS:p}=await api('replacements');
const fn=(name)=>new URL('./offline-exports/'+name,import.meta.url);
fs.mkdirSync(fn(''),{recursive:true});

const h=await boot(),id=h.make();
const waive=(h,ret)=>{h.role('U2');h.nav('logistics');h.act('return',ret);h.act('waiver-request',ret);h.submit({reason:'Customer has one faulty item they cannot safely ship',evidence:'Customer photos and safety review',ownerId:'U4'});h.role('U4');h.nav('requests');h.act('tab','Return waivers');const w=h.all('main [data-act="waiver"]').at(-1).dataset.arg;h.act('waiver',w);h.submit({note:'Confirmed partial waiver against damage photos',confirmed:true});h.click('#waiver-save');assert.ok(!h.text('#waiver-save-error'));return w};
 const req=h.request('Replacement',p[0],2);h.decide(req);const ret=h.register(req);h.receive(ret,1);waive(h,ret);h.ship(req,'SHIP4');h.note(id,req);assert.match(h.status(id,'Resolved',true),/waiver/);h.note(id,null,'quantities');h.close(id);
h.role('U2');h.nav('calls');h.act('ct-incoming');h.submit({});
if(h.$('dialog[open]'))h.act('close','','dialog ');
const next=h.make('UK-EXPORT');h.role('U7');h.nav('logistics');h.act('tab','Disputes');h.act('dispute-new');
h.submit({ticketId:next,providerDeadline:new Date(Date.now()+6*86400000).toISOString().slice(0,16),externalReference:'BANK-X-01',ownerId:'U7',proof:'REF-PROOF-01',notes:'Check disputed delivery case XR1'});
console.log("Entered dispute",next,h.text('dialog[open]').includes('BANK-X-01'));h.submit({result:'Evidence actually submitted',proof:'Receipt for evidence',notes:'Submitted evidence'});
const fin=h.make('UK-PAY');
const refundTab=u=>{h.role(u);h.nav('logistics');h.act('tab','Refunds')};
const open=(u,r)=>{refundTab(u);h.act('refund',r)};
const sample=()=>h.all('dialog[open] select,dialog[open] input').map(e=>[e.name,e.value]);
refundTab('U2');h.act('refund-new');h.submit({ticketId:fin});
console.log('Ticket-level refund',sample());
h.submit({goods:1,shipping:0,checkedOrder:true,approverId:'U4',reason:'First part refunded separately',evidence:'Order document A'});
const ref=h.text('#modal-title').split(' ').at(-1);console.log('ref',ref);open('U7',ref);h.act('refund-source');h.submit({goods:100,shipping:10,proof:'Invoice and previous payments verified'});open('U4',ref);h.act('refund-decide');h.submit({checkedBalance:true,note:'Approved for GBP 1',decision:'Approve'});
open('U7',ref);h.act('refund-attempt-new');h.submit({result:'Succeeded',amount:'1',reference:'UAT-PAY-1',proof:'Provider record for single payment',ownerId:'U7'});
console.log(h.text('dialog').slice(0,120));
h.note(fin,null,'Confirm refund update');h.role('U2');h.ticket(fin);
const cancelTicket=h.make('UK-CANCEL');const cid=h.request('Cancellation');h.decide(cid);
h.role('U6');h.nav('requests');h.act('approval',cid);h.act('cancellation',cid);h.submit({stop:'Stopped before dispatch',cancel:'Confirmed cancelled',alternativeRequestId:'',refundTreatment:'No refund due',proof:'Verified with shop, reference C-42'});
if(h.$('dialog[open]'))h.act('close','','dialog ');
open('U2',ref);h.act('refund-revise',ref);
h.submit({goods:8,shipping:0,reason:'Revised B',evidence:'Invoice B',approverId:'U5',checkedOrder:true});
open('U5',ref);h.act('refund-decide');h.submit({note:'Reject after review',decision:'Reject'});
if(h.$('dialog[open]'))h.act('close','','dialog ');
const service=(h,r,qty)=>{h.role('U2');h.nav('requests');h.act('approval',r);h.act('revise',r);h.input('#items-qty-0',qty);h.submit({orderVerified:true,reason:'Customer requested an amended quantity'});return h.all('main [data-act="approval"]').at(-1).dataset.arg};
const cancel=(h,r,stop,cancel,alternativeRequestId='',treatment='No refund due')=>{h.role('U6');h.nav('requests');h.act('approval',r);h.act('cancellation',r);return h.submit({stop,cancel,alternativeRequestId,refundTreatment:treatment,proof:'Verified with shop, reference C-42'},'#edit-form',true)};
{ const id=h.make('UK-'+ 'S03 ');
 const req=h.request('Replacement',p[2]);h.decide(req,'Need information');h.role('U2');h.nav('requests');h.act('approval',req);h.act('answer-request',req);h.submit({answer:'Customer sent pictures of the broken component.'});
 h.role('U4');h.nav('requests');h.act('approval',req);h.act('approval-next',req);h.input('#reason','Confirmed eligibility');assert.equal(h.el('#decision-form').checkValidity(),false);
 h.decide(req);h.ship(req,'SHIP3');h.note(id,req);h.close(id);
}
{ const id=h.make('UK-'+ 'S06 ');
 const req=h.request('Cancellation');h.decide(req);assert.equal(cancel(h,req,'Already dispatched','Unconfirmed'),'');assert.ok(h.status(id,'Resolved',true));h.role('U2');h.ticket(id);
 const retreq=h.request('Return');h.decide(retreq);const ret=h.register(retreq);h.receive(ret);h.note(id,retreq);assert.equal(cancel(h,req,'Already dispatched','Unconfirmed',retreq),'');h.note(id,null,'cancellation');h.close(id)
}
{ const id=h.make('UK-'+ 'S16 ');
 const req=h.request('Return',null,2);h.decide(req);const ret=h.register(req);h.receive(ret,1);let next=service(h,req,1);h.decide(next,'Reject');h.note(id,null,'rejected');h.role('U6');h.nav('logistics');h.act('return',ret);const header=h.text('dialog');h.act('receipt',ret);const msg=h.submit({qty0:2,proof:'Final parcel arrived'},'#edit-form',true);assert.ok(!msg,'Receipt blocked after rejected revision. '+header.slice(0,90)+' '+msg);
 h.note(id,req);h.close(id);
}
h.role('U1');h.nav('exports');
function save(filename){
 const link=h.el('dialog[open] a[download]'),raw=decodeURIComponent(link.getAttribute('href').split(',').slice(1).join(','));
 console.log(filename,raw.length,raw.slice(0,175));fs.writeFileSync(fn(filename),raw);h.act('close','','dialog ');
}
for(const dataset of ['Return waivers','Calls','Disputes','Service requests','Returns','Refunds','Follow-ups','Tickets','Questions','Customers','Communications','Activities']){h.submit({dataset},'#export-form');save(dataset+'.csv')}
h.act('export-demo-package');save('whole.json');process.exit()



