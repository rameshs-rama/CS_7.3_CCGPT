import {boot} from './service-dom.mjs';
import assert from 'node:assert/strict';
const h=await boot();const id=h.make('UK-F02');
const refundTab=u=>{h.role(u);h.nav('logistics');h.act('tab','Refunds')};
const open=(u,r)=>{refundTab(u);h.act('refund',r)};
const sample=()=>h.all('dialog[open] select,dialog[open] input').map(e=>[e.name,e.value]);
refundTab('U2');h.act('refund-new');h.submit({ticketId:id});
console.log('Ticket-level refund',sample());
h.submit({goods:1,shipping:0,checkedOrder:true,approverId:'U4',reason:'First part refunded separately',evidence:'Order document A'});
const ref=h.text('#modal-title').split(' ').at(-1);console.log('ref',ref);open('U7',ref);h.act('refund-source');h.submit({goods:100,shipping:10,proof:'Invoice checked'});open('U4',ref);h.act('refund-decide');h.submit({checkedBalance:true,note:'Approved for GBP 1',decision:'Approve'});
open('U7',ref);h.act('refund-attempt-new');h.submit({result:'Succeeded',amount:'1',reference:'UAT-PAY-1',proof:'Provider record for single payment',ownerId:'U7'});
console.log(h.text('dialog').slice(0,120));
h.note(id,null,'Confirm refund update');h.role('U2');h.ticket(id);
const obligations=[];
for(let n=1;n<3;n++){
 const req=h.request('Return',null,n,'Return item batch '+n);h.decide(req);const ret=h.register(req);h.receive(ret,n);
 console.log('accepted',req,ret,'quantity',n);obligations.push(req);
 const confirm=()=>{h.role('U2');h.ticket(id);h.input('#note-kind','Remedy outcome confirmed');h.input('#remedy-request',req);h.input('#remedy-refund','Refund required');h.input('#sent-confirm',true);return h.submit({'#note-text':'Confirmed refund still due for batch '+n},'#note-form',true)};
 const initial=confirm();assert.match(initial,/linked refund authorisation/);console.log('PASS No unallocated payment credit',initial);
 const firstBlock=h.status(id,'Resolved',true);assert.match(firstBlock,/remedy|refund|follow-up/);h.act('close','','dialog ');
 refundTab('U2');h.act('refund-new');h.submit({ticketId:id});
 h.submit({requestId:req,goods:10*n,shipping:0,checkedOrder:true,approverId:'U4',reason:'Refund batch '+n,evidence:'Receipt '+ret});
 const linked=h.text('#modal-title').split(' ').at(-1);assert.notEqual(linked,ref);
 open('U4',linked);h.act('refund-decide');h.submit({checkedBalance:true,note:'Verified separate allocation',decision:'Approve'});
 assert.equal(confirm(),''); const pending=h.status(id,'Resolved',true);assert.match(pending,/not confirmed|finance/i);console.log('PASS unpaid allocation blocks resolution',pending);h.act('close','','dialog ');
 open('U7',linked);h.act('refund-attempt-new');h.submit({result:'Succeeded',amount:String(10*n),reference:'RMA-PAY-'+n,proof:'Payment '+n,ownerId:'U7'});
 h.note(id,null,'Confirm refund update');h.role('U2');h.ticket(id);
}
const block=h.status(id,'Resolved',true);console.log('Resolution:',block||'No error');
assert.equal(block,'');h.status(id,'Closed');assert(h.text('main').includes('Closed'));console.log('PASS closure with independent allocations');
h.role('U1');h.nav('exports');h.act('export-demo-package');const ds=JSON.parse(decodeURIComponent(h.el('dialog[open] a[download]').getAttribute('href').split(',').slice(1).join(','))).datasets;
for(const row of ds.serviceRequests.filter(r=>r.ticketId===id))console.log(row.id,row.kind,row.status,row.refundTreatment);
console.log('Outstanding',ds.followups.filter(x=>x.ticketId===id&&x.status==='open').map(x=>[x.step,x.title]));console.log('Refunds',ds.refunds.filter(r=>r.ticketId===id).map(r=>[r.id,r.requestId,r.goods,r.paid,r.status]),'Ticket',ds.tickets.find(x=>x.ticket_id===id)?.status);
const paid=ds.refunds.filter(r=>r.ticketId===id);assert.equal(paid.length,3);assert.equal(paid.reduce((n,r)=>n+r.paid,0),31);
assert.deepEqual(paid.filter(r=>r.requestId).map(r=>r.requestId).sort(),obligations.sort());
assert.equal(ds.tickets.find(x=>x.ticket_id===id).status,'Closed');
assert.equal(ds.followups.filter(x=>x.ticketId===id&&x.status==='open').length,0);
process.exit()
