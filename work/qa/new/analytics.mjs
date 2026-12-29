import {resolve} from 'node:path';
import {writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
process.env.DESK_REPO=resolve('../app');
const {boot}=await import('../replay/evidence/desk-fixture.mjs');
const results=[];
const RealDate=Date;let tm=Date.parse('2026-12-24T10:00:00Z');
globalThis.Date=class extends RealDate{constructor(...args){super(...args.length?args:[tm]);}static now(){return tm}};
function readCSV(f){
 const link=f.d.querySelector('dialog[open] a[download]');if(!link)return [];
 const raw=decodeURIComponent(link.getAttribute('href').split(',').slice(1).join(',')).replace(/^\uFEFF/,'');f.dlg('close');
 const grid=[];let row=[],v='',quoted=false;
 for(let i=0;i<raw.length;i++){const c=raw[i];if(c==='"'){if(quoted&&raw[i+1]==='"'){v+='"';i++}else quoted=!quoted;}else if(c===','&&!quoted){row.push(v);v=''}else if(c==='\r'&&raw[i+1]==='\n'&&!quoted){row.push(v);grid.push(row);row=[];v='';i++}else v+=c;}
 row.push(v);grid.push(row);const head=grid.shift();return grid.map(row=>{if(row.length!==head.length||quoted)throw Error('Unexpected CSV shape');return Object.fromEntries(head.map((k,i)=>[k,row[i]]))});
}
async function test(id,module,scenario,expected,priority,fn){
 tm=Date.parse('2026-12-24T10:00:00Z');const f=await boot();f.role('U1');
 const csv=()=>readCSV(f),dataset=(dataset,q='')=>{f.nav('exports');f.submit({dataset,q},'#export-form');return csv()},count=()=>Number(f.content('.table-footer').match(/\d+/)[0]);
 const voc=()=>{f.nav('insights');if(!f.d.querySelector('#voc-dates'))f.click('[data-insight-view=questions]')};
 const vc=(name)=>{f.click('[data-voc-export='+name+']');return csv()};
 const create=(i=0,c='maya.demo@example.com',a=true)=>{f.start(c);f.input('#channel','Call','input');f.qtopic(i);if(a)f.click('[data-q-action=answer]');return f.save()};
 const today=()=>{f.nav('insights');f.act('date-range');f.submit({from:'2026-12-24',to:'2026-12-24'})};
 let out;try{const [ok,observed]=fn({...f,create,today,csv,dataset,voc,vc,count});f.check();out={observed,result:ok===true?'Pass':ok===false?'Fail':'Review'}}catch(e){out={result:'Error',observed:e.message.slice(0,180)};console.log(e.stack.slice(0,430))}
 f.w.close();console.log(id,out.result,out.observed);results.push({id,module,scenario,expected,...out,priority:out.result==='Pass'?'':priority});
}
await test('R01','Insights','Click a seven-day main-category ranking, then switch from Tickets to Questions.','The selected seven-day drill period should carry over like a custom date selection.','P2',f=>{
 f.nav('insights');f.click('[data-category-drill="0"]');const range=f.content().match(/\d{4}-\d\d-\d\d/g).slice(0,2);f.click('[data-insight-view=questions]');const q=[f.get('#voc-from').value,f.get('#voc-to').value];return [q.join()==range.join()?true:null,'Ticket drill '+range.join(' to ')+'. Question period '+q.join(' to ')]
});
await test('R02','Exports','Export missed tasks from Insights, then export the same set via View all missed tasks.','Both files state the applied missed deadline window, market and task source.','P2',f=>{
 f.nav('insights');f.input('#report-source','ticket');f.act('report-export');let a=f.csv();f.act('task-view','Missed in period');f.act('tasks-export');let b=f.csv();return [a.length>0&&a.length===b.length&&b[0].report_scope.includes('2026-11-24')&&b[0].report_scope.includes('ticket'),'Insights scope '+a[0]?.report_scope+'. Via task list '+b[0]?.report_scope+'. Row counts '+a.length+' and '+b.length]
});
await test('R03','Insights','Type a pending order search, switch to the ranking view without Apply, then download rankings.','An entered search should remain pending, be applied or prevent export.','P2',f=>{
 const a=f.create();f.create(1,'zara.demo@example.com');f.voc();f.input('#voc-search',a,'input');f.click('[data-voc-mode="7 / 30 / 60 days"]');const q=f.get('#voc-search').value;const r=f.vc('rankings');return [r.length<=3&&q===a,'Entered '+a+', search after switch "'+q+'", ranking rows '+r.length+' across three periods.']
});
await test('R04','Insights','Enter an inverted custom date interval for questions and try to download.','Alert and no export until the selection is valid.','P1',f=>{
 f.create();f.voc();f.submit({from:'2026-12-24',to:'2026-12-23'},'#voc-dates');let err=f.content('#voc-error');let n=f.vc('questions').length;return [!!err&&!n,err+' Exported '+n]
});
await test('R05','Insights','An enquiry spans two linked orders. Count both topics on one conversation.','Two tickets, two questions, one conversation and one topic pair.','P1',f=>{
 const id=f.create();f.act('claim');f.act('questions-link');f.qtopic(1);f.input('#order','OTHER-501','input');const b=f.save();f.voc();const rows=f.vc('summary'),all=rows[0],both=rows.find(x=>x.group==='Topics together');return [all.conversations==='1'&&all.tickets==='2'&&all.questions==='2'&&both.conversations==='1','Linked '+id+' and '+b+'. Tickets '+all.tickets+', conversations '+all.conversations+', paired conversations '+both?.conversations]
});
await test('R06','Exports','After linking two orders, search Questions by one exact ticket ID.','Question rows should correspond to the requested ticket or clearly signal related records.','P2',f=>{
 const id=f.create();f.act('claim');f.act('questions-link');f.qtopic(1);f.input('#order','OTHER-501','input');const b=f.save();let q=f.dataset('Questions',id);return [q.length===1?true:null,'Searching '+id+' returns question rows for '+q.map(x=>x.ticket_id).join(', ')+'. Related order is '+b]
});
await test('R07','Insights','One customer compares two products while enquiring about a model.','One question, two product groups, one comparison.','P1',f=>{
 f.start();f.qtopic(1);f.click('[data-q-action=productToggle]');for(let k of ['SKU-1','SKU-3'])f.click('[data-q-field=product][value="'+k+'"]');f.save();f.voc();const rows=f.vc('summary');let p=rows.filter(r=>r.group==='Product enquiries'),c=rows.filter(r=>r.group==='Product comparison');return [p.length===2&&c.length===1&&c[0].tickets==='1','Product rows '+p.length+', pair rows '+c.length+', tickets for pair '+c[0]?.tickets]
});
await test('R08','Insights','Two identical questions deliberately recorded, plus a different question.','Count two size enquiries on one ticket for that topic, count only one pair with models.','P1',f=>{
 f.start();f.qtopic(0);f.qtopic(0);f.click('[data-q-action=confirmRepeat]');f.qtopic(1);f.save();f.voc();const rows=f.vc('summary');const sizes=rows.find(r=>r.group_id==='QCAT-1'),pair=rows.filter(r=>r.group==='Topics together');return [sizes.questions==='2'&&sizes.tickets==='1'&&pair.length===1&&pair[0].conversations==='1','Sizes '+sizes.questions+' on '+sizes.tickets+' ticket, paired conversations '+pair[0]?.conversations]
});
await test('R09','Insights','Twelve immediate enquiries span two table pages. Export while viewing page two.','Each page contains the correct number of rows and CSV includes the whole cohort once.','P1',f=>{
 for(let i=0;i<12;i++)f.create(i%4);f.voc();let p1=f.all('[data-voc-ticket]').length;f.click('[data-voc-page="2"]');let p2=f.all('[data-voc-ticket]').length;const rows=f.vc('questions');return [p1===10&&p2===2&&new Set(rows.map(t=>t.question_id)).size===12,'Page sizes '+p1+' and '+p2+', exported '+rows.length]
});
await test('R10','Insights','Two calls one second apart on opposite sides of IST midnight.','Today’s ticket export contains the second of those two calls only. Default windows use the documented cutoffs.','P1',f=>{
 tm=Date.parse('2026-12-23T18:29:59Z');const a=f.create();tm+=1000;const b=f.create(1);f.nav('insights');f.act('insight-export');const old=f.csv();f.today();f.act('insight-export');const cur=f.csv().filter(x=>[a,b].includes(x.ticket_id));f.voc();const qs=f.vc('questions');return [old.some(r=>r.ticket_id===a)&&!old.some(r=>r.ticket_id===b)&&cur.length===1&&cur[0].ticket_id===b&&qs.length===1&&qs[0].ticket_id===b,'Yesterday includes '+a+', today '+cur.map(x=>x.ticket_id)+', matching questions '+qs.map(x=>x.ticket_id)]
});
await test('R11','Insights','Group a complaint with a pending answer alongside two immediately answered topics.','Question reports show two thirds immediate and one third pending.','P1',f=>{
 f.create(0);f.create(1);f.start();f.input('[data-q-field=search]','refund delay','input');f.click('[data-q-action=pick]');f.save();f.voc();const r=f.vc('summary')[0];return [r.questions==='3'&&r.immediate_pct==='66.7'&&r.pending_pct==='33.3',r.questions+' questions. Immediate '+r.immediate_pct+'%, pending '+r.pending_pct+'%']
});
await test('R12','Exports','Search for the additional ticket topic through Tickets, Questions and the customer directory.','All three locate the same case, allowing different row units.','P2',f=>{
 f.start();f.qtopic(0);f.qtopic(3);const a=f.save();const rows=['Tickets','Questions','Customers'].map(ds=>f.dataset(ds,'Post-treatment options'));return [rows.every(r=>r.length===1)&&rows[0][0].ticket_id===a&&rows[1][0].ticket_id===a&&rows[2][0].id===rows[0][0].customer_id,'Counts by dataset '+rows.map(r=>r.length).join(', ')]
});
await test('R13','Insights','Filter a report to Product and Available sizes, move that child to Order, then revisit the same report.','A visible parent filter must not conceal a conflicting stale child filter.','P1',f=>{
 f.create(0);f.create(1);f.voc();f.input('#voc-parentId','MAIN-7');f.input('#voc-childId','QCAT-1');f.nav('category-shortcut');f.act('category-edit','QCAT-1');f.submit({parentId:'MAIN-8'});assert(!f.d.querySelector('dialog[open]'));f.nav('insights');const main=f.get('#voc-parentId').value,child=f.get('#voc-childId').value,visible=f.all('[data-voc-ticket]').length;const label=f.content('#voc-filters summary');const zero=f.get('[data-voc-export=questions]').disabled;return [main==='MAIN-7'&&!child&&!zero&&visible===1&&f.content().includes('category list changed'),label+' with child selector '+(child||'All')+'. '+visible+' results although Available models still belongs to Product.']
});
await test('R14','Insights','Select Available sizes in Questions before changing the filter to a different main category.','The dependent child filter clears on a deliberate main-category change.','P2',f=>{
 f.create();f.voc();f.input('#voc-childId','QCAT-1');f.input('#voc-parentId','MAIN-8');const child=f.get('#voc-childId').value;return [!child&&f.get('[data-voc-export=questions]').disabled,'After change '+(child||'All children')+', matching questions '+f.all('[data-voc-ticket]').length]
});
await test('R15','Insights','Enter this week’s dates then switch to a different topic chart before Apply.','Retain or warn about edited dates to prevent accidentally downloading a wider period.','P2',f=>{
 f.create();f.voc();f.input('#voc-from','2026-12-18','input');f.click('[data-voc-mode=Products]');const start=f.get('#voc-from').value;let r=f.vc('summary');return [start==='2026-12-18'||!r.length,'From changed from 18 Dec to '+start+' after switching to Products. Export starts '+r[0]?.from_ist]
});
await test('R16','Insights','Three topics in one conversation. Test each pair drill and CSV row count.','Three unique pairs, two question rows per pair, one conversation each.','P2',f=>{
 f.start();for(let i of [0,1,2])f.qtopic(i);f.save();f.voc();f.click('[data-voc-mode="Asked together"]');const groups=f.all('[data-voc-group]').length;let sizes=[];for(let i=0;i<groups;i++){f.click('[data-voc-group="'+i+'"]');sizes.push(f.vc('selection').length)}return [groups===3&&sizes.every(n=>n===2),groups+' unique pairs, drill rows '+sizes.join('/')]
});
await test('R17','Insights','Check each default category ranking against the queue drill and all matching exported tickets.','The ranked count, queue and CSV agree for every selectable group.','P1',f=>{
 f.nav('insights');let n=f.all('[data-category-tickets]').length,rows=0,mismatch=0;for(let i=0;i<n;i++){let b=f.get('[data-category-tickets="'+i+'"]'),num=Number(b.textContent.match(/[0-9]+/)[0]);f.click(b);let count=f.count();f.act('export-filter');let actual=f.csv().length;rows+=actual;if(num!==count||actual!==count)mismatch++;f.nav('insights')}return [n>0&&!mismatch,n+' drilldowns, '+rows+' overlapping ticket rows, '+mismatch+' differences']
});
await test('R18','Exports','Export a logged contact with leading formula-like text and embedded quotation marks.','Spreadsheet opens as text and JSON retains the original field unmodified.','P1',f=>{
 let text='=test, "réponse"';f.start();f.qtopic(0);f.input('#description',text,'input');const id=f.save();const original=f.data().tickets.find(t=>t.ticket_id===id).customer_message,cell=f.dataset('Tickets',id)[0].customer_message;return [cell==="'"+text&&original===text,'CSV leading quote '+cell.startsWith("'")+', JSON intact '+(original===text)]
});
await test('R19','Insights','Select Product and Available sizes on ticket metrics, move Available sizes to Order and revisit the report.','The visible Product and All children selection should still find the other model enquiry.','P1',f=>{
 const a=f.create(0),b=f.create(1);f.today();f.input('#category-insight-parentId','MAIN-7');f.input('#category-insight-childId','QCAT-1');f.nav('category-shortcut');f.act('category-edit','QCAT-1');f.submit({parentId:'MAIN-8'});assert(!f.d.querySelector('dialog[open]'));f.nav('insights');const main=f.get('#category-insight-parentId').value,child=f.get('#category-insight-childId').value,label=f.content('#category-report-filters summary');f.act('insight-export');let n=f.csv().length;
 f.click('#category-insight-clear');f.input('#category-insight-parentId','MAIN-7');f.act('insight-export');let corrected=f.csv();
 return [main==='MAIN-7'&&!child&&n>0&&n===corrected.length&&corrected.some(x=>x.ticket_id===b)&&!corrected.some(x=>x.ticket_id===a),label+' with '+(child||'all children')+'. Export '+n+'. After clearing and selecting the same parent, '+corrected.length+' ('+corrected.map(r=>r.ticket_id).join()+').']
});
await test('R20','Insights','Caller asks about a model on 24 December. Manager opens a one-day custom cohort for 23 December, then checks default rankings.','Custom period excludes the new call. Calendar rankings should still include it and use their own date labels.','P2',f=>{
 const a=f.create();f.voc();f.submit({from:'2026-12-23',to:'2026-12-23'},'#voc-dates');const n=f.all('[data-voc-ticket]').length;f.click('[data-voc-mode="7 / 30 / 60 days"]');const ranks=f.vc('rankings');f.click('[data-voc-group="0"]');const selected=f.vc('selection');return [n===0&&ranks.length===3&&ranks.every(x=>x.to_ist==='2026-12-24')&&selected[0]?.report_scope.includes('2026-12-18 to 2026-12-24')&&selected[0].ticket_id===a,'Custom cohort '+n+' questions. Ranking CSV '+ranks.length+' rows. Seven-day scope '+selected[0]?.report_scope]
});
await test('R21','Exports','After changing a ticket owner, compare the ticket export with its independent question and follow-up owners.','Ticket reassignment does not transfer separately assigned answer commitments.','P1',f=>{
 const a=f.create(0,'maya.demo@example.com',false);f.act('assign');f.submit({ownerId:'U3'});const t=f.dataset('Tickets',a)[0],q=f.dataset('Questions',a)[0],x=f.dataset('Follow-ups',a)[0];return [t.owner_id==='U3'&&q.owner_id==='U1'&&x.owner_id==='U1','Owners by ticket / question / task '+[t.owner_id,q.owner_id,x.owner_id].join(' / ')]
});
await test('R22','Insights','Set the inquiry phone channel and country, apply custom dates, then switch from question to ticket view and back.','Identical period, country and call channel in both views.','P2',f=>{
 const a=f.create(),b=f.create(0,'zara.demo@example.com');f.voc();f.submit({from:'2026-12-24',to:'2026-12-24'},'#voc-dates');f.input('#voc-country','United Kingdom');f.input('#voc-channel','Call');f.click('[data-insight-view=tickets]');f.act('insight-export');const t=f.csv().filter(q=>[a,b].includes(q.ticket_id));f.click('[data-insight-view=questions]');let q=f.vc('questions');return [t.length===1&&q.length===1&&q[0].ticket_id===a&&t[0].ticket_id===a,'UK ticket IDs '+t.map(r=>r.ticket_id)+'. Question ticket IDs '+q.map(r=>r.ticket_id)]
});
writeFileSync('new/analytics.json',JSON.stringify(results,null,2));process.exit(results.some(r=>r.result==='Error')?1:0)



