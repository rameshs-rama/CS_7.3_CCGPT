import {searchLabel,scopeOf,downloadAllowed,projectDownload,auditDownload,datasetGrants,canRetrieve} from '../dist/approved-exports.js';
import {questionScope} from '../dist/question-analytics.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed} from '../dist/data.js';
import {csvText,excludeTestTicketRows} from '../dist/cs-records.js';
import {exportHistoryVisible} from '../dist/export-access-v7.js';

test('shared export filter removes camelCase, snake_case and ticket-row IDs without changing input',()=>{
 const db={tickets:[{id:'TEST-TICKET',test:true},{id:'REAL-TICKET',test:false}]},rows=[{id:'TEST-TICKET'},{id:'REQ-TEST',ticketId:'TEST-TICKET'},{id:'TASK-TEST',ticket_id:'TEST-TICKET'},{id:'REAL-TICKET'},{id:'REQ-REAL',ticketId:'REAL-TICKET'},{id:'UNLINKED'}],before=structuredClone(rows);
 assert.deepEqual(excludeTestTicketRows(db,rows).map(r=>r.id),['REAL-TICKET','REQ-REAL','UNLINKED']);assert.deepEqual(rows,before);
});
test('all populated operational shapes including waivers and calls exclude test links',()=>{
 const db={tickets:[{id:'TEST',test:true},{id:'LIVE'}]},types=['Service requests','Returns','Return waivers','Refunds','Disputes','Follow-ups','Calls'];
 for(const type of types){const rows=[{id:type+'-TEST',ticketId:'TEST'},{id:type+'-LIVE',ticket_id:'LIVE'},{id:type+'-UNLINKED',ticketId:''}];assert.deepEqual(excludeTestTicketRows(db,rows).map(r=>r.id),[type+'-LIVE',type+'-UNLINKED'],type);}
});
test('conflicting link attributes cannot hide a test association, while customer directory stays shared',()=>{
 const db={tickets:[{id:'TEST',test:true},{id:'LIVE'}]},customer={id:'CUS-1',name:'Shared customer',lastTicketId:'TEST',test:true};
 assert.deepEqual(excludeTestTicketRows(db,[{id:'CONFLICT',ticket_id:'LIVE',ticketId:'TEST'},customer]),[customer]);
});
test('test exclusion uses exact stable IDs, not prefixes, names or descriptions',()=>{
 const db={tickets:[{id:'TEST-1',test:true}]},rows=[{id:'TEST-10'},{id:'LIVE',subject:'Test customer',description:'TEST-1'},{id:'R',ticketId:'MISSING-TICKET'}];assert.deepEqual(excludeTestTicketRows(db,rows),rows);
});

// A reader independent of the serializer: support RFC4180 quoted records and
// embedded CR/LF, so a newline-count test cannot falsely pass a broken export.
function parseCSV(text){let at=0,cell='',row=[],rows=[],quoted=false;if(text.charCodeAt(0)===0xfeff)at++;
 for(;at<text.length;at++){const c=text[at];if(quoted){if(c==='"'){if(text[at+1]==='"'){cell+='"';at++;}else quoted=false;}else cell+=c;}else if(c==='"'){assert.equal(cell,'','Unexpected quote in unquoted field');quoted=true;}else if(c===','){row.push(cell);cell='';}else if(c==='\r'||c==='\n'){if(c==='\r'&&text[at+1]==='\n')at++;row.push(cell);rows.push(row);row=[];cell='';}else cell+=c;}
 assert(!quoted,'Unclosed quoted field');if(row.length||cell){row.push(cell);rows.push(row);}const header=rows.shift()||[];assert.equal(new Set(header).size,header.length);for(const r of rows)assert.equal(r.length,header.length);return {header,rows};
}
test('CSV parses Unicode, punctuation, multiline bodies and JSON histories exactly',()=>{
 const body='Customer: "Réponse", please.\r\nSecond line\nहिन्दी 😀',history=[{at:'2026-12-11T17:30:00+05:30',text:'"quoted",\nline'}],csv=csvText([{id:'T-1',body,history,empty:null},{id:'T-2',body:'Normal',history:[],empty:''}]),p=parseCSV(csv);
 assert.equal(csv.charCodeAt(0),0xfeff);assert.deepEqual(p.header,['id','body','history','empty']);assert.equal(p.rows.length,2);assert.equal(p.rows[0][1],body);assert.deepEqual(JSON.parse(p.rows[0][2]),history);assert.equal(p.rows[0][3],'');assert(!csv.includes('\ufffd'));
});
test('CSV formula prefixes remain neutralised after a real CSV parse',()=>{
 const originals=['=SUM(1,2)','+447700900001','-1','@SUM(1)',' \t=HYPERLINK("bad")','\ttext','\rtext','\ntext'],p=parseCSV(csvText(originals.map((value,index)=>({id:index,value}))));
 assert.deepEqual(p.rows.map(r=>r[1]),originals.map(value=>"'"+value));
});

const text=fs.readFileSync(new URL('../dist/portal.js',import.meta.url),'utf8');
function original(name,scope){const start=text.indexOf('function '+name+'(');assert(start>=0);const line=['exportsPage','exportFileURL'].includes(name)?text.slice(start).split('\n')[0]:text.slice(start).split(/\n(?=function |const |let |class |\/\/)/)[0];assert(line,name+' exists');return new Function(...Object.keys(scope),line+';return '+name)(...Object.values(scope));}
function downloadHarness(db,allowed=true){let message='',modalData=[],calls=0;const tools={db,actor:db.users[0].id,user:()=>db.users[0],person:()=> 'Synthetic reviewer',now:()=> '2026-12-11T12:00:00Z',scopeOf,downloadAllowed,projectDownload,auditDownload,datasetGrants,canRetrieve,esc:String,exportFileURL:original('exportFileURL',{})};const fn=original('downloadRows',{...tools,saveFile:original('saveFile',tools),fileLink:original('fileLink',tools),exportFileURL:original('exportFileURL',{}),db,actor:db.users[0].id,user:()=>db.users[0],can:()=>allowed,denied:()=>message='Denied',toast:m=>message=m,excludeTestTicketRows:(...args)=>{calls++;return excludeTestTicketRows(...args);},csvText,now:()=> '2026-12-11T12:00:00Z',person:()=> 'Synthetic reviewer',modal:(...v)=>modalData=v,esc:v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;'),btn:()=>''});return {fn,get message(){return message;},get calls(){return calls;},get modalData(){return modalData;}};}
test('actual download callback filters before its empty check and preserves permission-first order',()=>{
 const db=seed(),t=db.tickets.find(t=>t.test),h=downloadHarness(db);h.fn('test-only',[{ticketId:t.id}]);assert.equal(h.calls,1);assert.match(h.message,/no matching rows/);assert.equal(db.exportHistory.length,0);
 const denied=downloadHarness(db,false);denied.fn('denied',[{id:'LIVE'}]);assert.equal(denied.calls,0);assert.equal(denied.message,'Denied');assert.equal(db.exportHistory.length,0);
});
test('actual selector and download callbacks exclude test-linked operational rows end to end',()=>{
 const db=seed(),t=db.tickets.find(t=>t.test),live=db.tickets.find(t=>!t.test),pair=type=>[{id:type+'-TEST',ticketId:t.id},{id:type+'-LIVE',ticketId:live.id}];db.requests=pair('REQUEST');db.returns=pair('RETURN').map(r=>({...r,items:[],waivers:pair('WAIVER').filter(w=>w.ticketId===r.ticketId)}));db.refunds=pair('REFUND');db.disputes=pair('DISPUTE');db.tasks=pair('TASK');let form,dataset;const h=downloadHarness(db),scope={db,searchLabel,downloadAllowed,scopeOf,questionScope,fileLink:()=>'',actor:db.users[0].id,exportFilters:new Map(),can:()=>true,deniedPage:()=>{},shell:()=>{},head:()=>'',user:()=>db.users[0],btn:()=>'',card:()=>'',sel:()=>'',field:()=>'',table:()=>'',esc:v=>v,fmt:v=>v,exportHistoryVisible,$:(id)=>id==='#export-form'?(form={elements:{dataset:{value:dataset},q:{value:''}}}):{},FormData:class {constructor(){return [['dataset',dataset],['q','']];}},flatTickets:r=>r,recordMatches:()=>true,matches:()=>true,communicationExportRows:()=>pair('MESSAGE'),callExportRows:()=>pair('CALL'),returnBalance:()=>[],allReturnWaivers:()=>pair('WAIVER'),taskExport:r=>r.map(t=>({task_id:t.id,ticket_id:t.ticketId})),refundExportRows:db=>db.refunds,downloadRows:h.fn,render:()=>{}};
 const page=original('exportsPage',scope);for(dataset of ['Service requests','Returns','Return waivers','Refunds','Disputes','Follow-ups','Calls','Communications']){page();form.onsubmit({preventDefault(){},target:{}});const entry=db.exportHistory[0];assert.equal(entry.rows,1,dataset);assert(!h.modalData[1].includes('-TEST'),dataset);assert(h.modalData[1].includes('-LIVE'),dataset);}
});
