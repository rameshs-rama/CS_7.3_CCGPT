import {boot,repo} from './desk-fixture.mjs';
import {pathToFileURL} from 'node:url';import fs from 'node:fs';
import assert from 'node:assert/strict';
const mod=s=>import(pathToFileURL(repo+'/dist/'+s+'.js'));
const {categoryAnalytics,reportDateRange,cohortMetrics}=await mod('category-analytics');
const {questionAnalytics,questionRankingRows,questionSummaryRows}=await mod('question-analytics');
const {TaskBook}=await mod('operations');
const rows=[],run=async(id,name,test)=>{try{let details=await test();rows.push({id,name,result:'PASS',details})}catch(e){rows.push({id,name,result:'FAIL',details:e.message.slice(0,340)})}};
const at='2026-12-23T18:29:59.999Z',D=86400000,midnight=Date.UTC(2026,11,23)-330*60000;
const iso=t=>new Date(t).toISOString();
const db={tickets:[],tasks:[],users:[],customers:[],masters:{'Query Types':[{id:'C',name:'Complaint'},{id:'E',name:'Enquiry'}],Products:[{id:'unit',name:'8 L'},{id:'filter',name:'cartridge'}],'Query Channels':[{id:'mail',name:'Email'},{id:'call',name:'Call'}]},categoryNodes:[{id:'pc',name:'Product',queryTypeId:'C'},{id:'pe',name:'Product',queryTypeId:'E'},{id:'leak',name:'Leak',queryTypeId:'C',parentId:'pc'},{id:'size',name:'Size',queryTypeId:'E',parentId:'pe'}]};
const oracle=[];
for(let d=0;d<90;d++)for(let i=0;i<4;i++){
 const time=midnight-d*D+[0,1,49999999,86399999][i];
 const id='T_'+d+'_'+i,categoryId=i%2?'size':'leak',queryTypeId=i%2?'E':'C',channel=i<2?'Call':'Email',country=['France','United States','United Kingdom'][d%3];
 const resolved=d>=4&&i!==3,hr=[24,48,72,0][i],created=iso(time),status=resolved?'Resolved':'Open',resolvedAt=resolved?iso(time+hr*3600000):null,resolutionDue=iso(time+48*3600000);
 const t={id,channel,categoryId,queryTypeId,country,created,received:created,status,resolvedAt,resolutionDue,productId:i<2?'unit':'filter',questions:[]};
 for(let j=0;j<=i;j++){t.questions.push({id:id+'-Q'+(j+1),queryTypeId,categoryId,createdAt:created,status:j===2?'Follow-up':'Answered',immediate:j===0,productIds:i%2?['unit','filter']:['unit'],dueAt:resolutionDue})}
 db.tickets.push(t);oracle.push({d,i,id,channel,country,resolved,hr,late:resolved&&hr>48,overdue:!resolved&&time+48*3600000<Date.parse(at)});
}
db.tickets.push({...db.tickets[10],id:'EXCLUDE',test:true});
const date=d=>iso(midnight+330*60000-d*D).slice(0,10);
const sel=(k,v)=>k==='queryTypeId'?r=>r.i%2===(v==='C'?0:1):r=>r[k]===v;
for(const n of [1,7,30,60])for(const f of [{},{country:'France'},{channel:'Call'},{queryTypeId:'C'},{country:'United States',channel:'Email',queryTypeId:'E'}]){
 const suffix=n+' days '+JSON.stringify(f),eligible=oracle.filter(r=>Object.entries(f).every(([k,v])=>sel(k,v)(r)));
 const choose=d=>eligible.filter(x=>x.d>=d&&x.d<d+n);
 const today={from:date(n-1),to:date(0),...f},x=categoryAnalytics(db,today,at),q=questionAnalytics(db,today,at);
 const near=(a,b)=>assert(Math.abs(a-b)<1e-8);
 await run('T'+rows.length,'Tickets, SLA, current and previous periods '+suffix,()=>{
  for(const [d,m] of [[0,x.metrics],[n,x.previousMetrics]]){
   const r=choose(d),finished=r.filter(x=>x.resolved),hrs=finished.map(x=>x.hr).sort((a,b)=>a-b),a=Math.floor((hrs.length-1)/2),b=Math.ceil((hrs.length-1)/2);
   assert.deepEqual([m.tickets,m.complaints,m.enquiries,m.resolvedDenominator,m.medianDenominator,m.openOverdue,m.late,m.medianHours],[r.length,r.filter(x=>x.i%2===0).length,r.filter(x=>x.i%2===1).length,finished.length,hrs.length,r.filter(x=>x.overdue).length,r.filter(x=>x.late).length,hrs.length?(hrs[a]+hrs[b])/2:null]);
   if(!hrs.length)assert.equal(m.onTimeRate,null);else near(m.onTimeRate,100*finished.filter(x=>x.hr<=48).length/finished.length);
  }
  for(const w of x.windows){assert.equal(w.total,eligible.filter(r=>r.d>0&&r.d<=w.days&&r.i%2===0).length);assert.equal(w.to,'2026-12-22')}
 });
 await run('Q'+rows.length,'Question outcomes, distinct tickets, comparisons and CSV ranking source '+suffix,()=>{
  for(const [d,m] of [[0,q.metrics],[n,q.previousMetrics]]){
   const r=choose(d),count=r.reduce((s,x)=>s+x.i+1,0),pending=r.filter(x=>x.i>=2).length;
   assert.deepEqual([m.questions,m.tickets,m.contacts,m.immediate,m.pending,m.answeredLater],[count,r.length,r.length,r.length,pending,count-pending-r.length]);
   if(count)near(m.immediateRate,100*r.length/count);else assert.equal(m.immediateRate,null)
  }
  const summary=questionSummaryRows(q,at)[0];assert.equal(summary.questions,q.metrics.questions);assert.equal(summary.tickets,q.metrics.tickets);
  assert.equal(q.comparisons[0]?.count||0,choose(0).filter(r=>r.i%2).length);
  for(const k of ['complaints','enquiries'])for(const days of [7,30,60]){
   const rr=questionRankingRows(q,at,k).filter(x=>x.days===days);
   const hit=eligible.filter(r=>r.d<days&&r.i%2===(k==='complaints'?0:1));
   assert.equal(rr[0]?.tickets||0,hit.length);assert.equal(rr[0]?.questions||0,hit.reduce((s,x)=>s+x.i+1,0));
  }
 });
}
await run('B1','Leap day, preceding dates and invalid windows',()=>{
 const x=reportDateRange('2024-02-29','2024-03-01');assert.deepEqual([x.previousFrom,x.previousTo,x.days],['2024-02-27','2024-02-28',2]);assert.throws(()=>reportDateRange('2025-02-29','2025-03-03'));assert.throws(()=>reportDateRange('2026-01-03','2026-01-02'))
});
await run('B2','First missed task IST midnight, old owner and history retained',()=>{
 let now='2026-12-23T00:00:00+05:30';const book=new TaskBook({tasks:[],taskNext:0,tickets:[],users:[{id:'a'},{id:'b'}],requests:[],returns:[],refunds:[],disputes:[]},{clock:()=>now,actor:()=>({id:'a',name:'A'})});
 const t=book.create({title:'Callback',ownerId:'a',dueAt:now});assert.equal(book.missed('2026-12-23','2026-12-23').length,0);
 now='2026-12-23T00:01:00+05:30';book.revise(t,{ownerId:'b',dueAt:'2026-12-24T01:00:00+05:30',reason:'Next shift'});book.finish(t,'Contacted customer');
 assert.equal(book.missed('2026-12-22','2026-12-22').length,0);assert.equal(book.missed('2026-12-23','2026-12-23').length,1);assert.equal(t.ownerAtFirstMiss,'a')
});
await run('M01','Unclassified complaint and enquiry must not both become complaints in the category CSV',async()=>{
 const f=await boot();f.role('U1');for(const id of ['QUE-2','QUE-1']){f.start();f.input('#queryTypeId',id);f.input('#mainCategoryId','__review');f.click('[data-q-action="answer"]');(f.input('#answerRef','TEST-REPLY-21','input'),f.save())}
 f.nav('insights');f.click('[data-insight-view=questions]');f.click('[data-voc-export=summary]');const text=decodeURIComponent(f.get('#modal a[download]').href.split(',')[1]);
 for(const kind of ['Complaint','Enquiry'])assert(text.includes('"'+kind+' > Needs classification","1","1"'));
});
await run('M02','Renaming Call to Telephone should preserve source linkage and correct attribution',async()=>{
 const f=await boot();f.role('U1');f.nav('masters');f.input('#master-select','Query Channels');f.act('master-edit','QUE-3');f.submit({name:'Telephone'});f.role('U2');f.nav('calls');f.act('ct-incoming');f.submit();f.dlg('ct-new');f.act('intake-proceed');f.qtopic(0);const id=f.save(),d=f.data();assert.deepEqual([d.tickets.find(t=>t.ticket_id===id).channel,d.questions[0].channel],['Telephone','Telephone']);
});
await run('M03','Missed follow-up count and export should honour selected ticket attributes or explicitly disclose a separate filter scope',async()=>{
 const f=await boot();f.role('U1');f.nav('insights');f.input('#category-insight-queryTypeId','QUE-3');const section=f.all('.card').at(-1).textContent;f.act('report-export');const file=f.d.querySelector('#modal[open] a[download]');assert(!section.includes('DEMO-086'));if(file)assert(!decodeURIComponent(file.href).includes('DEMO-086'));else assert.match(f.content('#toast'),/no matching rows/i);
 f.input('#category-insight-queryTypeId','QUE-2');f.act('report-export');assert(decodeURIComponent(f.get('#modal[open] a[download]').href).includes('DEMO-086'));
});
await run('M04','Renaming Enquiry should leave quick topic picks available to agents',async()=>{
 const f=await boot();f.role('U1');f.nav('masters');f.input('#master-select','Query Types');f.act('master-edit','QUE-2');f.submit({name:'Information'});f.start();assert.equal(f.all('[data-topic-index]').length,4);
});
await run('M05','Malformed history where resolvedAt precedes creation must not inflate valid on-time SLA',()=>{
 const r=cohortMetrics(db,[{...db.tickets[0],status:'Resolved',resolvedAt:'2026-12-22T00:00:00+05:30'}],at);assert.equal(r.resolvedDenominator,0,'Impossible chronology excluded from median but accepted as a 100% on-time resolution. Synthetic history model only.');
});
fs.writeFileSync(new URL('./metrics-results.json',import.meta.url),JSON.stringify({source:process.env.DESK_BUILD||'V7.2',tickets:360,questions:900,checks:rows.length,pass:rows.filter(r=>r.result==='PASS').length,rows},null,2));console.log(rows.length,rows.filter(r=>r.result==='FAIL').slice(-8));process.exit();

