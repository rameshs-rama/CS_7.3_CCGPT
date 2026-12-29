import test from 'node:test';
import assert from 'node:assert/strict';
import {seed} from '../dist/data.js';
import {initialiseCatalog} from '../dist/catalog.js';
import {initialiseOperations} from '../dist/operations.js';
import {prepareV7} from '../dist/v7-bootstrap.js';
import {initEmail,receiveEmail} from '../dist/email-v7.js';
const at='2026-12-10T12:00:00.000Z';
function fixture(){const db=seed();initialiseCatalog(db);initialiseOperations(db,at);prepareV7(db,at);initEmail(db,at);return {db,u:db.users.find(u=>u.id==='U1')};}
const input=extra=>({mailboxId:'uk',id:'input-limit-message',threadId:'input-limit-thread',from:'input.limit@example.com',subject:'Product dimensions',text:'Please check the dimensions.',receivedAt:at,...extra});
const atomicReject=(f,values,pattern)=>{const before=JSON.stringify(f.db);assert.throws(()=>receiveEmail(f.db,input(values),f.u,at),pattern);assert.equal(JSON.stringify(f.db),before,'Rejected intake must preserve every customer, ticket, message, task, counter and audit entry.');};

test('input cap rejects a 250001-character body atomically',()=>{const f=fixture();atomicReject(f,{text:'x'.repeat(250001)},/250,000/);});
test('input cap accepts exact 250000-character body without truncating customer evidence',()=>{const f=fixture(),body='x'.repeat(250000),before=f.db.tickets.length;const r=receiveEmail(f.db,input({text:body}),f.u,at);assert(r.created);assert.equal(f.db.tickets.length,before+1);assert.equal(r.message.text,body);assert.equal(r.ticket.description,body);assert.equal(r.ticket.events.at(-1).text,input({}).subject+'\n'+body);});
test('input cap rejects subject1001 and accepts exact subject1000',()=>{const f=fixture();atomicReject(f,{subject:'s'.repeat(1001)},/1,000/);const r=receiveEmail(f.db,input({subject:'s'.repeat(1000)}),f.u,at);assert.equal(r.message.subject.length,1000);assert.equal(r.ticket.subject.length,1000);});
test('attachment cap rejects26 atomically and accepts25 with statuses and metadata intact',()=>{const f=fixture(),attachments=Array.from({length:26},(_,i)=>({name:'proof-'+i+'.txt',type:'text/plain',size:i,status:i%2?'Blocked':'Available'}));atomicReject(f,{attachments},/25 attachments/);const r=receiveEmail(f.db,input({attachments:attachments.slice(0,25)}),f.u,at);assert.equal(r.message.attachments.length,25);assert.equal(r.message.attachments[24].size,24);assert.equal(r.message.attachments[1].status,'Blocked');});
test('attachment container must be an array',()=>{for(const attachments of [{name:'not-an-array'},'not-an-array',42]){const f=fixture();atomicReject(f,{attachments},/attachments/);}});
test('attachment entries must be objects, never null or primitive metadata',()=>{for(const value of [null,42,'not-an-attachment',true,[]]){const f=fixture();atomicReject(f,{attachments:[value]});}});
test('attachment sizes cannot be negative, infinite or nonnumeric',()=>{for(const size of [-1,Infinity,NaN,'not-a-size']){const f=fixture();atomicReject(f,{attachments:[{name:'proof.txt',size}]});}});
test('already-received provider IDs remain idempotent even if replay body or attachments exceed limits',()=>{const f=fixture(),first=receiveEmail(f.db,input({}),f.u,at),before=JSON.stringify(f.db);for(const change of [{text:'x'.repeat(250001)},{subject:'s'.repeat(1001)},{attachments:Array(26).fill(null)},{attachments:'invalid'}]){const r=receiveEmail(f.db,input(change),f.u,at);assert(r.duplicate);assert.equal(r.message,first.message);assert.equal(r.ticketId,first.ticketId);assert.equal(JSON.stringify(f.db),before);}assert.equal(first.message.text,'Please check the dimensions.');});
test('duplicate short-circuit does not preserve revoked actor access',()=>{const f=fixture();receiveEmail(f.db,input({}),f.u,at);const stale={...f.u};f.u.status='Inactive';const before=JSON.stringify(f.db);assert.throws(()=>receiveEmail(f.db,input({text:'x'.repeat(250001)}),stale,at),/active staff/);assert.equal(JSON.stringify(f.db),before);});
