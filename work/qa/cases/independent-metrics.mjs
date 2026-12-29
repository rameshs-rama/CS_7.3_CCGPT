import {lib,assert} from './setup.mjs';
import fs from 'node:fs';
const {questionAnalytics,questionRankingRows,questionSummaryRows}=await lib('question-analytics'),{categoryAnalytics,reportDateRange}=await lib('category-analytics');
const now='2026-12-24T10:00:00Z',H=3600000,DAY=H*24,base=Date.parse('2026-12-24T00:00:00+05:30');
const fmt=ms=>new Date(ms).toISOString(),day=ms=>fmt(ms+19800000).slice(0,10);
let db={tickets:[],users:[],customers:[],tasks:[],categoryNodes:[],masters:{'Query Types':[{id:'C',name:'Complaint'},{id:'E',name:'Enquiry'}],Products:[{id:'P1',name:'Tap'},{id:'P2',name:'8 L unit'}],'Query Channels':[{id:'QUE-1',name:'Email'},{id:'QUE-3',name:'Call'}]}};
for(const k of ['C','E'])for(let i=0;i<16;i++){
 db.categoryNodes.push({id:k+'-'+i,name:'Topic '+i,queryTypeId:k,parentId:k+'-main-'+(i%4)});
 if(i<4)db.categoryNodes.push({id:k+'-main-'+i,name:'Family '+i,queryTypeId:k});
}
const tickets=[],questions=[];
let seed=7481283;const rnd=m=>(seed=(seed*48271)%2147483647)%m;
for(let i=0;i<1440;i++){
 let type=rnd(2)?'E':'C',category=type+'-'+rnd(16),age=1+rnd(119),ts=base-age*DAY+[0,1,3600000,18*H,DAY-1][i%5],limit=ts+[6,12,24][i%3]*H,elapsed=[1,2,6,12,24,24.5,30,48][rnd(8)],end=ts+elapsed*H,done=rnd(3)!==0&&end<Date.parse(now);
 let country=['United Kingdom','France','United States'][rnd(3)],channel=['Email','Call'][rnd(2)],test=i%47===0,tid='T-'+i,contact='T-'+(i-i%2),productId=rnd(2)?'P1':'P2';
 let t={id:tid,contactId:contact,queryTypeId:type,categoryId:category,productId,country,channel,created:fmt(ts),received:fmt(ts-12345),resolutionDue:fmt(limit),status:done?'Closed':'Open',resolvedAt:done?fmt(end):null,questions:[],test};
 db.tickets.push(t);if(!test)tickets.push({tid,country,channel,age,type,productId,done,limit,end,elapsed,category});
 const count=rnd(5);
 for(let j=0;j<count;j++){
  let qtype=j===0?type:rnd(2)?'E':'C',topic=j===0?category:qtype+'-'+rnd(16),qid=tid+'-Q'+j,ask=ts+1000*j,kind=rnd(3),due=ask+DAY,productIds=j%3===0?['P1','P2']:[productId];
  t.questions.push({id:qid,categoryId:topic,queryTypeId:qtype,createdAt:fmt(ask),status:kind===2?'Follow-up':'Answered',immediate:kind===0,dueAt:fmt(due),productIds});
  if(!test)questions.push({tid,qid,contact,topic,country,channel,kind,type:qtype,age:Math.ceil((base-ask)/DAY),due,productIds});
 }
}
const out=[];let comparisons=0;
function ck(name,func){let before=comparisons;try{func();out.push({name,checks:comparisons-before,result:'pass'})}catch(e){out.push({name,result:'investigate',why:e.message.slice(0,220),line:e.stack.split('\n')[1]})}}
function eq(a,b){if(typeof b==='number'&&typeof a==='number'){assert(Math.abs(a-b)<1e-8,JSON.stringify([a,b]))}else assert.deepEqual(a,b);comparisons++}
const distinct=(a,k)=>new Set(a.map(x=>x[k])).size;
const numeric=a=>a.length%2?a[a.length>>1]:a.length?(a[a.length/2-1]+a[a.length/2])/2:null;
const contexts=[{},...['United Kingdom','France','United States'].map(country=>({country})),{channel:'Call'},{channel:'Email'},{productId:'P1'},{productId:'P2',country:'France'},{queryTypeId:'C'},{queryTypeId:'E',channel:'Email'},{country:'Canada'}];
for(let days of [1,7,30,60])for(let f of contexts){
 let range={from:day(base-days*DAY),to:day(base-DAY),...f};
 let match=t=>(!f.country||f.country===t.country)&&(!f.channel||f.channel===t.channel)&&(!f.queryTypeId||f.queryTypeId===t.type)&&(!f.productId||(t.qid?t.productIds.includes(f.productId):t.productId===f.productId));
 const tm=categoryAnalytics(db,range,now),qm=questionAnalytics(db,range,now);
 ck('Tickets '+JSON.stringify(range),()=>{
  for(let prior=0;prior<2;prior++){
   let group=tickets.filter(x=>match(x)&&x.age>prior*days&&x.age<=days*(1+prior)),closed=group.filter(x=>x.done),met=prior?tm.previousMetrics:tm.metrics;
   eq(met.tickets,group.length);eq(met.complaints,group.filter(x=>x.type==='C').length);eq(met.enquiries,group.filter(x=>x.type==='E').length);
   eq(met.resolvedDenominator,closed.length);eq(met.late,closed.filter(x=>x.end>x.limit).length);
   eq(met.onTimeRate,closed.length?100*closed.filter(x=>x.end<=x.limit).length/closed.length:null);
   eq(met.openOverdue,group.filter(x=>!x.done&&x.limit<Date.parse(now)).length);
   eq(met.medianHours,numeric(closed.map(x=>x.elapsed).sort((a,b)=>a-b)));eq(met.timestampCoverage,group.length?100:null);
  }
  for(let w of tm.windows){const group=tickets.filter(x=>match(x)&&x.type==='C'&&x.age<=w.days&&x.age>0);eq(w.total,group.length);eq(w.parents.reduce((s,g)=>s+g.count,0),group.length);for(let g of w.children)eq(g.count,group.filter(x=>x.category===g.id).length)}
 });
 ck('Questions '+JSON.stringify(range),()=>{
  for(let prior=0;prior<2;prior++){
   let g=questions.filter(x=>match(x)&&x.age>prior*days&&x.age<=days*(prior+1)),m=prior?qm.previousMetrics:qm.metrics;
   eq(m.questions,g.length);eq(m.tickets,distinct(g,'tid'));eq(m.contacts,distinct(g,'contact'));
   for(let [i,k] of ['immediate','answeredLater','pending'].entries())eq(m[k],g.filter(x=>x.kind===i).length);
   eq(m.overdue,g.filter(x=>x.kind===2&&x.due<Date.parse(now)).length);eq(m.perContact,g.length?g.length/distinct(g,'contact'):null);
   eq(m.immediateRate,g.length?100*g.filter(x=>x.kind===0).length/g.length:null);
   eq(m.pendingRate,g.length?100*g.filter(x=>x.kind===2).length/g.length:null);
   if(!prior){const summary=questionSummaryRows(qm,now)[0];eq(summary.questions,g.length);eq(summary.conversations,m.contacts);eq(summary.answered_immediately+summary.answered_later+summary.pending,g.length)}
  }
  for(let type of ['C','E']){
   let ranks=questionRankingRows(qm,now,type==='C'?'complaints':'enquiries');
   for(let n of [7,30,60]){
    let scope=questions.filter(x=>match(x)&&x.type===type&&x.age<n&&x.age>=0),groups=new Map();
    for(let x of scope){if(!groups.has(x.topic))groups.set(x.topic,[]);groups.get(x.topic).push(x)}
    let top=[...groups.values()].map(g=>[distinct(g,'tid'),g.length]).sort(([a,b],[c,d])=>c-a||d-b).slice(0,10),filtered=ranks.filter(x=>x.days===n);
    eq(filtered.map(x=>[x.tickets,x.questions]),top);for(let x of filtered){let y=groups.get(x.group_id);eq(x.questions,y.length);eq(x.tickets,distinct(y,'tid'));eq(x.conversations,distinct(y,'contact'))}
   }
  }
 });
}
ck('IST leap-day and month transitions',()=>{for(let [from,to,expected] of [['2024-02-29','2024-03-01','2024-02-27'],['2027-01-01','2027-01-01','2026-12-31'],['2026-03-01','2026-03-31','2026-01-29']])eq(reportDateRange(from,to).previousFrom,expected);for(let dates of [['2026-02-29','2026-03-05'],['2026-05-01','2026-04-30'],['2026-12-01','2026-13-01']]){assert.throws(()=>reportDateRange(...dates));comparisons++}});
const info={fixture:{tickets:db.tickets.length,questions:db.tickets.reduce((n,t)=>n+t.questions.length,0),nonTestTickets:tickets.length,nonTestQuestions:questions.length},groups:out.length,comparisons,exceptions:out.filter(x=>x.result!=='pass').length};
console.log(info,out.filter(x=>x.result!=='pass').slice(0,2));fs.writeFileSync('evidence/independent-metrics.json',JSON.stringify({info,out},null,2));
