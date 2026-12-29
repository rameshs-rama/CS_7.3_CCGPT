import test from 'node:test';
import assert from 'node:assert/strict';
import {seed} from '../dist/data.js';
import {initialiseCatalog} from '../dist/catalog.js';
import {initialiseOperations,TaskBook} from '../dist/operations.js';
import {prepareV7} from '../dist/v7-bootstrap.js';
import {receiveEmail,initEmail,queueReply,demoEmailScenario} from '../dist/email-v7.js';
import {setMarket,checkRoutes,pendingMarket,staffedDue,acknowledgeMarket,checkMarketStaff} from '../dist/market-routing.js';
import {validateTicketStatus} from '../dist/workflow-access.js';
import {generateAIDraft,initAI} from '../dist/ai-assist-v7.js';
import {initAIAccess} from '../dist/access-v7.js';
import {demoDataExport} from '../dist/cs-records.js';
const now='2026-12-24T08:00:00.000Z',later='2026-12-24T08:30:00.000Z';
function setup(){
 const db=seed();initialiseCatalog(db);initialiseOperations(db,now);prepareV7(db,now);initAIAccess(db,now);
 const by=id=>db.users.find(u=>u.id===id),admin=by('U1'),cs=by('U2'),lead=by('U5'),cm=by('U4');
 new TaskBook(db,{clock:()=>now,actor:()=>cs}).seed();initEmail(db,now);initAI(db,now);
 const route={leadId:lead.id,backupId:admin.id,shift:'Continuous'};
 const archive=(m='uk',v=route)=>setMarket(db,'COUNTRY-V7-'+['uk','us','fr'].indexOf(m),admin,v,now);
 const msg=(m='uk',id='demo-live')=>({id,mailboxId:m,threadId:'new-'+m+id,from:'person@example.com',text:'Model sizes',subject:'Product query',receivedAt:now});
 const send=(m,at=now)=>receiveEmail(db,m,cs,at);
 return {db,by,admin,cs,lead,cm,route,archive,msg,send};
}
test('Only Super Admin may archive, and two different in-scope reviewers are required',()=>{
 const {db,cm,archive,route}=setup();
 assert.throws(()=>setMarket(db,'COUNTRY-V7-0',cm,route,now),/Super Admin/);
 for(const bad of [{},{...route,backupId:'U5'},{...route,backupId:cm.id},{...route,leadId:'U7'}])assert.throws(()=>archive('fr',bad));
 assert(db.masters.Countries.every(c=>c.active));
 archive();assert.throws(()=>checkMarketStaff(db,db.users.filter(u=>u.id!=='U5'),db.roles));
});
for(const m of ['uk','fr','us'])test(m+' retains received time, source, authority, SLA and original ID through recovery',()=>{
 const {db,lead,cs,archive,msg,send,admin}=setup();archive(m);
 const mail=msg(m),before=db.tickets.length,{ticket:t,route}=send(mail,later);
 assert.equal(t.ownerId,lead.id);assert.equal(t.email.mailboxId,m);assert.equal(route.receivedAt,now);assert.equal(route.dueAt,later);
 assert.equal(t.resolutionDue,'2026-12-25T08:00:00.000Z');assert.equal(checkRoutes(db,later),1);assert.equal(checkRoutes(db,later),0);
 assert.equal(route.ownerId,admin.id);assert.throws(()=>acknowledgeMarket(db,t,cs,later));assert.throws(()=>validateTicketStatus(db,lead,{...t,categoryId:'CAT-1',category:'Product'},'Resolved','Done'),/archive/i);
 assert.throws(()=>setMarket(db,'COUNTRY-V7-0',cs,{},later));
 t.workerId=lead.id;assert.throws(()=>generateAIDraft(db,t.id,lead,{baseVersion:t.version},later),/archived/);
 const out=queueReply(db,t.id,lead,{text:'We are reviewing the question',baseVersion:t.version,finalConfirmed:true},later);assert.equal(out.status,'Queued');
 const summary=demoDataExport(db,admin,later).datasets;
 assert.equal(summary.communications.find(x=>x.source_message_id===mail.id).market_route.ownerId,admin.id);
 assert.equal(summary.tickets.find(x=>x.ticket_id===t.id).market_referrals[0].escalatedAt,later);
 archive(m,{restore:true});assert(send(mail,later).duplicate);assert.equal(db.tickets.length,before+1);
 acknowledgeMarket(db,t,lead,later);assert.equal(pendingMarket(t).length,0);assert.throws(()=>acknowledgeMarket(db,t,lead,later));
});
test('Archived-market reply stays linked and urgent, automated messages stay in exceptions',()=>{
 const {db,send,archive,msg}=setup();archive();const count=db.tickets.length;
 const m={...demoEmailScenario('existing-reply',now),id:'unseen-test',subject:'Bank dispute'};
 const first=send(m);assert.equal(first.ticket.id,'DEMO-104');assert.equal(first.route.escalatedAt,now);assert.equal(first.route.urgent,true);
 assert(send(m).duplicate);assert.equal(pendingMarket(first.ticket).length,1);
 for(const bad of [{...m,id:'wrong-person',from:'unexpected@example.com'},{...msg(),autoSubmitted:'auto-replied'},{...msg('uk','wrong'),domestic:true}])assert(send(bad).exception);
 assert.equal(db.tickets.length,count);assert(!send(msg('fr')).route);
});
test('When staff hours are restricted, a late Friday contact resumes on Monday morning IST',()=>{
 const shift='Weekdays 09:00 to 18:00 IST';
 assert.equal(staffedDue('2026-12-18T17:50:00+05:30',shift),'2026-12-21T03:50:00.000Z');
 assert.equal(staffedDue('2026-12-19T07:00:00+05:30',shift),'2026-12-21T04:00:00.000Z');
});

test('Incoming classification history retains product and original category evidence in JSON without private fields',()=>{
 const {db,admin,cs,send,msg}=setup();
 const {ticket}=send(msg());assert(ticket?.email);
 const before={category:'Needs classification',product:'',categorySnapshot:{categoryId:'CAT-15',path:'Needs classification',unclassified:true}};
 const after={category:'Enquiry > Product > Dimensions',product:'Gravity unit / 8 litres',categorySnapshot:{categoryId:'CAT-12',queryTypeId:'QUE-2',queryTypeName:'Enquiry',parentId:'MAIN-7',parentName:'Product',childId:'CAT-12',childName:'Dimensions',path:'Enquiry > Product > Dimensions',capturedBy:'Classification capture',capturedAt:now,unclassified:false,relationshipEvidence:'Selected at capture'}};
 const event={at:now,actorId:cs.id,reason:'Initial incoming email classification',before,after};
 ticket.classificationHistory=[{...event,after:{...after,secret:'omitted',categorySnapshot:{...after.categorySnapshot,token:'omitted'}}}];
 const row=demoDataExport(db,admin,later).datasets.tickets.find(x=>x.ticket_id===ticket.id);
 assert.deepEqual(row.classification_history,[event]);
});
