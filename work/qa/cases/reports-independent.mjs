// Independent DOM and actual in-memory CSV link content. Run from independent audit root.
import {resolve} from 'node:path';
import {writeFileSync} from 'node:fs';
process.env.DESK_REPO=resolve('../app');
const {boot}=await import('../replay/evidence/desk-fixture.mjs');
const results=[];
function readCSV(f){
 const link=f.d.querySelector('dialog[open] a[download]');if(!link)return [];
 const raw=decodeURIComponent(link.getAttribute('href').split(',').slice(1).join(',')).replace(/^\uFEFF/,'');f.dlg('close');
 const grid=[];let row=[],v='',quoted=false;
 for(let i=0;i<raw.length;i++){const c=raw[i];if(c==='"'){if(quoted&&raw[i+1]==='"'){v+='"';i++}else quoted=!quoted;}else if(c===','&&!quoted){row.push(v);v=''}else if(c==='\r'&&raw[i+1]==='\n'&&!quoted){row.push(v);grid.push(row);row=[];v='';i++}else v+=c;}
 row.push(v);grid.push(row);const head=grid.shift();return grid.map(row=>{if(row.length!==head.length||quoted)throw Error('Unexpected CSV shape');return Object.fromEntries(head.map((k,i)=>[k,row[i]]))});
}
async function test(module,scenario,expect,fn){
 const f=await boot();f.role('U1');const id='RP-'+String(results.length+1).padStart(2,'0');
 const result=(cond,details)=>({status:cond?'PASS':'FAIL',details});
 const review=details=>({status:'REVIEW',details});
 const csv=()=>readCSV(f), dataset=(dataset,q='')=>{f.nav('exports');f.submit({dataset,q},'#export-form');return csv()},count=()=>Number(f.content('.table-footer').match(/\d+/)[0]);
 const seed=()=>{f.start();f.qtopic(0);f.qtopic(1);f.input('#order','TEST-RPT-301','input');const a=(f.input('#answerRef','TEST-REPLY-21','input'),f.save());f.start('zara.demo@example.com');f.qtopic(1);f.click('[data-q-action=answer]');const b=(f.input('#answerRef','TEST-REPLY-21','input'),f.save());return [a,b]};
 const voc=()=>{f.nav('insights');f.click('[data-insight-view=questions]')};
 let out;try{out=fn({...f,result,review,csv,dataset,seed,voc,count});f.check()}catch(e){out={status:'ERROR',message:e.message.slice(0,150)}}
 f.w.close();console.log(id,out.status,out.message||'');results.push({id,module,scenario,expect,...out});
}
await test('Insights','UK and Chat combined filter','Filtered cohort matches fresh JSON by creation date, country and channel.',f=>{
 const all=f.data();f.nav('insights');f.input('#category-insight-country','United Kingdom');f.input('#category-insight-channel','Chat');const [from,to]=f.content().match(/\d{4}-\d\d-\d\d/g);
 const expected=all.tickets.filter(r=>r.country==='United Kingdom'&&r.channel==='Chat'&&Date.parse(r.created_at)>=Date.parse(from+'T00:00:00+05:30')&&Date.parse(r.created_at)<Date.parse(to+'T00:00:00+05:30')+86400000).map(t=>t.ticket_id).sort();
 f.act('insight-export');const got=f.csv().map(t=>t.ticket_id).sort();return f.result(expected.length>0&&expected.join()==got.join(),{from,to,expected,got})
});
await test('Insights','Rank drill into All Tickets with UK and Chat','Displayed ranking count, filtered rows and CSV rows agree. The displayed scope should identify the selected country, channel and category.',f=>{
 f.nav('insights');f.input('#category-insight-country','United Kingdom');f.input('#category-insight-channel','Chat');const b=f.get('[data-category-tickets="1"]'),expected=Number(b.textContent.match(/\d+/)[0]);f.click(b);
 const count=f.count(),scope=f.all('#main .callout').map(x=>x.textContent);
 f.act('export-filter');const rows=f.csv(),match=rows.every(r=>r.channel==='Chat'&&r.country==='United Kingdom');
 return f.result(match&&expected===count&&count===rows.length&&scope.join(' ').includes('Chat')&&scope.join(' ').includes('United Kingdom'),{expected,count,scope,match,tickets:rows.map(r=>r.ticket_id)})
});
await test('Insights','France no matches','An empty cohort must not download UK rows.',f=>{f.nav('insights');f.input('#category-insight-country','France');f.act('insight-export');const toast=f.content('#toast'),n=f.csv().length;return f.result(n===0&&/no matching/i.test(toast),{n,toast})});
await test('Insights','Applied order search, then a single topic drill','Both selected question rows must match the order. Selected topic exports just one question.',f=>{
 const [a,b]=f.seed();f.voc();f.submit({q:'TEST-RPT-301'},'#voc-dates');f.click('[data-voc-export=questions]');const rows=f.csv();f.click('[data-voc-group][title$="Available models"]');f.click('[data-voc-export=selection]');const selected=f.csv();return f.result(rows.length===2&&rows.every(r=>r.ticket_id===a)&&selected.length===1&&selected[0].question_id===a+'-Q2',{a,b,all:rows.map(r=>r.question_id),selected:selected.map(r=>r.question_id)})
});
await test('Insights','Typed ticket search then status selector before Apply','Either retain pending input until Apply or apply it when changing an attribute. Do not silently lose the entered ticket number.',f=>{
 const [a,b]=f.seed();f.voc();f.input('#voc-search',a,'input');f.input('#voc-status','Answered');const searchAfterFilter=f.get('#voc-search').value;const selected=f.get('[data-voc-export=questions]').disabled?[]:(f.click('[data-voc-export=questions]'),f.csv().map(r=>r.ticket_id));return f.result(searchAfterFilter===a&&selected.length===0,{entered:a,searchAfterFilter,selected,otherTicket:b})
});
await test('Insights','Ticket vs Questions filter context','Determine whether country and date filters should carry across report tabs.',f=>{
 f.seed();f.nav('insights');f.input('#category-insight-country','France');const selected=f.get('#category-insight-country').value;f.click('[data-insight-view=questions]');const country=f.get('#voc-country').value;const downloaded=f.get('[data-voc-export=questions]').disabled?[]:(f.click('[data-voc-export=questions]'),[...new Set(f.csv().map(r=>r.country))]);return f.result(selected===country&&country==='France'&&downloaded.every(x=>x==='France'),{selected,country,downloaded})
});
await test('Exports','Customer lookup by ticket across directory and export','The same linked ticket search should find the same customer in the directory and the customer export.',f=>{
 f.nav('customers');f.input('#customer-search','DEMO-104');const found=f.content().includes('Maya Rao');const rows=f.dataset('Customers','DEMO-104');return f.result(found&&rows.length===1,{found,rows:rows.length,toast:f.content('#toast')})
});
await test('Exports','Download another copy after a filtered export','Preserve the dataset and search between downloads or explicitly warn when resetting to every ticket.',f=>{
 const [a,b]=f.seed();const first=f.dataset('Questions',a),dataset=f.get('#dataset').value,q=f.get('#q').value;f.submit({},'#export-form');const next=f.csv();return f.result(first.length===2&&dataset==='Questions'&&q===a&&next.length===first.length,{requested:'Questions',ticket:a,first:first.length,dataset,q,next:next.length,otherTicket:b})
});
await test('Exports','Question search by exact customer order and ticket across two countries','Both searches must return the same two question IDs, excluding the other country.',f=>{
 const [a]=f.seed();const byOrder=f.dataset('Questions','TEST-RPT-301').map(r=>r.question_id),byTicket=f.dataset('Questions',a).map(r=>r.question_id);
 return f.result(byOrder.length===2&&byOrder.join()===byTicket.join(),{byOrder,byTicket})
});
await test('Exports','Ticket CSV versus complete JSON with Unicode and line breaks','Preserve commas, quotes, Unicode and line breaks in a multiline customer message.',f=>{
 f.start();f.qtopic(0);const note='Livraison, "merci"\nRésumé du client — modèle 8 L';f.input('#description',note,'input');const id=f.save();const json=f.data().tickets.find(t=>t.ticket_id===id);const [row]=f.dataset('Tickets',id);const normalize=x=>String(x).replace(/\r\n/g,'\n');
 return f.result(normalize(row.customer_message)===note&&normalize(json.customer_message)===note,{note,csv:row.customer_message,json:json.customer_message})
});
writeFileSync('evidence/reports-independent.json',JSON.stringify(results,null,2));process.exit(results.some(r=>r.status==='ERROR')?1:0)
