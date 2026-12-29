import test from 'node:test';
import assert from 'node:assert/strict';
import {seed} from '../dist/data.js';
import {TaskBook,initialiseOperations} from '../dist/operations.js';
import {initialiseCatalog} from '../dist/catalog.js';
import {eligibleUser,taskOwnerEligible,assertActiveWork,validateTicketStatus,reopenTicket} from '../dist/workflow-access.js';
function fixture(){const db=seed();initialiseCatalog(db);initialiseOperations(db,'2026-10-30T00:00:00Z');db.unmatched=[];return db;}
test('ticket and follow-up ownership consistently enforce country and active read/work access',()=>{
 const db=fixture(),uk=db.tickets.find(t=>t.country==='United Kingdom'),us=db.tickets.find(t=>t.country==='United States'),cm=db.users.find(u=>u.id==='U4');
 assert(us);const task={ticketId:us.id,sourceType:'ticket',step:'followup'};
 assert.equal(eligibleUser(db,cm,'work',us),false);assert.equal(taskOwnerEligible(db,cm,task),false);
 assert(eligibleUser(db,cm,'work',uk));assert(taskOwnerEligible(db,cm,{...task,ticketId:uk.id}));
 assert(!taskOwnerEligible(db,{...cm,status:'Invited'},{...task,ticketId:uk.id}));
 const roles=db.roles.map(r=>r.id==='cs'?{...r,grants:['work']}:r);
 assert(!taskOwnerEligible(db,{...cm,roles:['cs']},{...task,ticketId:uk.id},roles));
});
test('task stage eligibility distinguishes decisions, classification, customer updates and finance',()=>{
 const db=fixture(),t=db.tickets.find(t=>t.country==='United Kingdom'),task={ticketId:t.id,sourceType:'refund',step:'decision'};
 const get=id=>db.users.find(u=>u.id===id);
 assert(taskOwnerEligible(db,get('U4'),task));assert(!taskOwnerEligible(db,get('U7'),task));
 assert(taskOwnerEligible(db,get('U7'),{...task,step:'reconcile'}));assert(!taskOwnerEligible(db,get('U4'),{...task,step:'reconcile'}));
 assert(taskOwnerEligible(db,get('U2'),{...task,step:'customer-update'}));assert(!taskOwnerEligible(db,get('U7'),{...task,step:'customer-update'}));
 assert(taskOwnerEligible(db,get('U5'),{...task,sourceType:'ticket',step:'classification'}));assert(!taskOwnerEligible(db,get('U2'),{...task,sourceType:'ticket',step:'classification'}));
 assert(taskOwnerEligible(db,get('U6'),{...task,sourceType:'waiver',step:'information'}));
});
test('dispute ownership needs dispute capability and unmatched parcels respect warehouse country',()=>{
 const db=fixture();db.roles.push({id:'dispute-only',grants:['read','dispute']});const u={id:'DX',roles:['dispute-only'],scope:'United Kingdom',status:'Active'};
 const uk=db.tickets.find(t=>t.country==='United Kingdom');assert(taskOwnerEligible(db,u,{ticketId:uk.id,sourceType:'dispute',step:'evidence'}));
 assert(!taskOwnerEligible(db,u,{ticketId:uk.id,sourceType:'refund',step:'reconcile'}));
 db.unmatched.push({id:'P1',warehouse:'United States'});const logistics={...db.users.find(u=>u.id==='U6'),scope:'United Kingdom'};
 assert(!taskOwnerEligible(db,logistics,{sourceId:'P1',sourceType:'parcel',step:'match'}));
});
test('resolved and closed tickets require explicit permitted reopen before new work',()=>{
 const db=fixture(),t={...db.tickets[0],status:'Closed',resolvedAt:'2026-10-29T10:00:00Z'},old=t.resolvedAt;
 db.roles.push({id:'work-only',grants:['read','work']});const u={...db.users[1],roles:['work-only']};
 assert.throws(()=>assertActiveWork(t),/Reopen/);assert.throws(()=>validateTicketStatus(db,u,t,'Open','New issue'),/reopen tickets permission/);
 assert.equal(t.resolvedAt,old);assert.throws(()=>validateTicketStatus(db,db.users[1],t,'Resolved','New outcome'),/Reopen/);
 validateTicketStatus(db,db.users[1],t,'Open','New issue');assert(reopenTicket(t));t.status='Open';
 assert.equal(t.resolvedAt,null);assert.deepEqual(t.previousResolutions,[old]);assert.doesNotThrow(()=>assertActiveWork(t));
 assert.equal(reopenTicket(t),false);assert.deepEqual(t.previousResolutions,[old]);
});
test('classification and trimmed reason are prerequisites of terminal status',()=>{
 const db=fixture(),t={...db.tickets[0],categoryId:'CAT-15',category:'Needs classification'};
 assert.throws(()=>validateTicketStatus(db,db.users[1],t,'Resolved','Reviewed'),/classify/);
 assert.throws(()=>validateTicketStatus(db,db.users[1],t,'Open','   '),/reason/);
});
