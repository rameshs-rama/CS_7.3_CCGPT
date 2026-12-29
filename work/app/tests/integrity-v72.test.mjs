import test from 'node:test';
import assert from 'node:assert/strict';
import {seed} from '../dist/data.js';
import {initialiseCatalog} from '../dist/catalog.js';
import {initialiseOperations} from '../dist/operations.js';
import {initialiseQuestions} from '../dist/questions.js';
import {prepareV7} from '../dist/v7-bootstrap.js';
import {initialiseCategorySnapshots,cohortMetrics} from '../dist/category-analytics.js';
import {questionAnalytics,questionSummaryRows} from '../dist/question-analytics.js';
import {resetIdentity,recordResetReview} from '../dist/admin.js';
import {demoDataExport,communicationExportRows} from '../dist/cs-records.js';
import {initEmail} from '../dist/email-v7.js';
const at='2026-12-23T12:00:00Z';
function fixture(){
 const db=seed();initialiseCatalog(db);initialiseOperations(db);prepareV7(db,at);initialiseQuestions(db);initEmail(db,at);initialiseCategorySnapshots(db,at);return db;
}
test('SD17 expired reset requires a distinct request and cannot be reverified',()=>{
 const db=fixture(),r=db.resets[0];for(let i=0;i<2;i++)assert.equal(recordResetReview(db,r,db.users[0],at).eligible,false);
 assert.equal(r.accountId,null);assert.equal(r.reviewHistory.length,1);
});
test('SD17 reset address reuse does not retarget an unrelated colleague',()=>{
 const db=fixture(),u=db.users[1],r={email:u.email,requesterId:u.id,status:'Pending verification'};db.resets.push(r);
 assert(resetIdentity(db,r).eligible);u.email='changed@example.com';db.users[2].email=r.email;
 assert(!recordResetReview(db,r,db.users[0],at).eligible);assert.equal(r.accountId,null);
});
test('SD32 impossible timelines do not count for SLA or median, valid same-time resolutions do',()=>{
 const db=fixture(),t={created:at,status:'Resolved',resolutionDue:at};
 const r=cohortMetrics(db,[{...t,resolvedAt:at},{...t,resolvedAt:'2024-01-01'},{...t,created:'invalid',resolvedAt:at}],at);
 assert.equal(r.medianHours,0);assert.equal(r.resolvedDenominator,1);assert.equal(r.medianDenominator,1);
});
test('SD15 unclassified main category is qualified by type even on one shared ticket',()=>{
 const db=fixture(),t=db.tickets[0];t.questions=['QUE-1','QUE-2','QUE-2'].map((queryTypeId,i)=>({id:t.id+'-Q'+i,categoryId:'CAT-15',category:'Needs classification',queryTypeId,createdAt:at,status:'Answered',immediate:true}));
 const r=questionAnalytics(db,{from:'2026-12-23',to:'2026-12-23'},at);
 assert.deepEqual(r.parents.map(g=>[g.name,g.count,g.rows.length]),[['Enquiry > Needs classification',1,2],['Complaint > Needs classification',1,1]]);
 assert.equal(questionSummaryRows(r,at).filter(x=>x.group==='Main category').length,2);
});
test('SD26 incoming reviewer and outgoing attribution use separate columns',()=>{
 const db=fixture(),m=db.v7.messages.find(x=>x.direction==='inbound'&&x.ticketId);
 m.reviewedAt=at;m.reviewedBy='U2';const row=communicationExportRows(db).find(x=>x.source_message_id===m.id);
 assert.equal(row.message_reviewed_by_id,'U2');assert.equal(row.message_reviewed_at,at);assert.equal(row.reviewed_by_id,'');
});
test('SD34 structured evidence survives export without including connector secrets',()=>{
 const db=fixture(),t=db.tickets[0],ticketId=t.id;
 db.requests.push({id:'CHECK',ticketId,restoredRequestId:'A',orderSnapshot:{order:'UK-1',apiKey:'EXCLUDED'},shipment:{reference:'ABC',actorId:'U6',proof:'Scanned'},actorRole:'Country Manager',decisionReason:'Valid proof',decidedAt:at});
 db.disputes.push({id:'DD',ticketId,nextCheck:at,externalReference:'PD-1',notes:'Provider advice',history:[{after:{notes:'Evidence ready',nextCheck:at}}]});
 const exportFile=demoDataExport(db,db.users[0],at);const a=exportFile.datasets.serviceRequests.at(-1),b=exportFile.datasets.disputes.at(-1);
 assert.equal(a.orderSnapshot.order,'UK-1');assert.equal(a.restoredRequestId,'A');assert.equal(a.shipment.reference,'ABC');assert.equal(a.decisionReason,'Valid proof');assert.equal(b.externalReference,'PD-1');assert.equal(b.history[0].after.notes,'Evidence ready');assert(!JSON.stringify(exportFile).includes('EXCLUDED'));
});
