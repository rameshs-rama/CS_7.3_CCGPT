import assert from 'node:assert/strict';
import {boot} from './service-dom.mjs';
import fs from 'node:fs';
const rows=[];
async function check(name,fn){
 const h=await boot(),id=h.make();
 try{fn(h,id);rows.push({name,status:'pass'});console.log('PASS',name)}
 catch(e){rows.push({name,status:'fail',error:e.message});console.log('FAIL',name,e.stack.slice(0,560));}
}
await check('BR01 emergency override, notifications and subsequent service request',(h,id)=>{
 h.role('U3');h.ticket(id);h.act('claim');h.act('claim-confirm',id,'dialog ');
 assert.match(h.text('main'),/Working now: Rithika/);
 h.role('U2');h.nav('dashboard');assert.match(h.text('main'),/Work handovers/);h.ticket(id);
 h.role('U5');h.ticket(id);h.act('handover-override');h.submit({successorId:'U3',reason:'Dispatch deadline'});assert.match(h.text('main'),/Working now: Brinda/);
 assert.match(h.text('main'),/Assigned to: Rithika/);assert.match(h.text('main'),/Dispatch deadline/);
 h.role('U3');h.ticket(id);assert(h.request('Cancellation'));
});
await check('BR13 incoming contact during a colleague claim prevents terminal status and new commitment until reviewed',(h,id)=>{
 h.role('U3');h.ticket(id);h.input('#note-kind','Customer reply received');h.input('#note-text','Please confirm my delivery address');h.click('#note-form button[type=submit]');
 assert.match(h.text('main'),/Working now: Rithika/);assert.match(h.text('main'),/New customer update/);
 assert.match(h.status(id,'Resolved',true),/Review the latest/);h.act('close','','dialog ');h.act('contact-reviewed');h.submit({channel:'Phone',reference:'Verified callback 123',confirmed:true});h.close(id);
});
const pre=()=>new Date(Date.now()+19800000-86400000*2).toISOString().slice(0,16);
const purchase=()=>new Date(Date.now()+19800000-86400000*5).toISOString().slice(0,16);
function submitEarly(h){
 const req=h.request('Return',null,2);h.decide(req);const ret=h.register(req);
 h.nav('logistics');h.act('return',ret);h.act('receipt',ret);
 h.submit({qty0:1,receivedAt:pre(),proof:'P1 scan and verified physical arrival',reference:'LEG-1',reviewEarly:true,ownerId:'U4'});
 assert.match(h.text('main'),/Pending receipt check/);assert.match(h.text('main'),/0 of 2 physically received/);
 h.role('U4');h.nav('logistics');h.act('return',ret);assert.match(h.text('dialog'),/LEG-1/);h.act('date-check',ret);return {req,ret};
}
await check('BR02 verified pre-RMA parcel, partial physical arrival, next scan and closure',(h,id)=>{
 const {req,ret}=submitEarly(h);
 assert.match(h.submit({note:'Proof',orderDate:new Date().toISOString().slice(0,16)},'#edit-form',true),/order date/);
 h.submit({orderDate:purchase(),note:'Matched the tracking ID against original receipt'});assert.match(h.text('main'),/1 of 2 physically received/);
 h.receive(ret,2);h.act('return',ret);assert.match(h.text('dialog'),/LEG-1/);
 assert.match(h.text('dialog'),/Receipt history · 2/);assert.match(h.text('dialog'),/Europe\/London/);
 h.note(id,req);h.close(id);
});
await check('BR02 rejected date stays in audit history while corrected receipt can settle',(h,id)=>{
 const {req,ret}=submitEarly(h);
 h.submit({result:'Reject',note:'Incorrect day, verify actual scan'});assert.match(h.text('main'),/0 of 2 physically received/);
 h.receive(ret,2);h.act('return',ret);assert.match(h.text('dialog'),/Incorrect day/);assert.match(h.text('dialog'),/Receipt history · 1/);
 h.note(id,req);h.close(id);
});
fs.writeFileSync('handovers-results.json',JSON.stringify(rows,null,2));process.exit(rows.every(x=>x.status==='pass')?0:1);
