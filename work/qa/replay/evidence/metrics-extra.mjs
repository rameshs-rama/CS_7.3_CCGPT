import {repo} from './desk-fixture.mjs';
import {pathToFileURL} from 'node:url';import assert from 'node:assert/strict';import fs from 'node:fs';
const mod=s=>import(pathToFileURL(repo+'/dist/'+s+'.js'));
const {categoryAnalytics,cohortMetrics}=await mod('category-analytics');
const {questionAnalytics,questionRankingRows,questionSummaryRows}=await mod('question-analytics');
const out=[];const check=(id,name,run)=>{try{run();out.push('PASS '+id+' '+name)}catch(e){out.push('FAIL '+id+' '+name+' '+e.message)}};
const db={tickets:[],tasks:[],users:[],customers:[],masters:{'Query Types':[{id:'C',name:'Complaint'},{id:'E',name:'Enquiry'}],Products:[]},categoryNodes:[]};
const count=[14,13,12,11,10,9,8,7,6,5,5,5,4,3,2,1];
for(const t of ['C','E'])for(let i=15;i>=0;i--){
 const letter='ABCDEFGHIJKLMNOP'[i];const parentId=t+'P'+letter,categoryId=t+letter,queryTypeId=t;
 db.categoryNodes.push({id:parentId,name:'Parent '+letter,queryTypeId},{id:categoryId,name:'Child '+letter,queryTypeId,parentId});
 for(let j=0;j<count[i];j++){
  const id=categoryId+j,created='2026-12-19T08:00:00+05:30';
  const one={id:id+'-Q1',queryTypeId,categoryId,status:'Answered',immediate:true,createdAt:created};
  const questions=[one];if(i===11)questions.push({...one,id:id+'-Q2'});
  db.tickets.push({id,queryTypeId,categoryId,questions,created,status:'Resolved',resolvedAt:'2026-12-20T08:00:00+05:30',resolutionDue:'2026-12-20T08:00:00+05:30'});
 }
}
const at='2026-12-23T10:00:00Z',f={from:'2026-12-19',to:'2026-12-19'},t=categoryAnalytics(db,f,at),q=questionAnalytics(db,f,at);
for(const [i,n] of [7,30,60].entries()){
 const window=t.windows[i];
 check('R'+n,'16 tied and untied categories, ticket parent/child top 10, full totals',()=>{
 assert.equal(window.total,115);assert.equal(window.days,n);
 assert.deepEqual(window.parents.map(g=>g.parentId),Array.from('ABCDEFGHIJ',l=>'CP'+l));
 assert.deepEqual(window.children.map(g=>g.childId),Array.from('ABCDEFGHIJ',l=>'C'+l));
 assert.deepEqual(window.parents.map(g=>g.count),count.slice(0,10));
 });
 for(const [name,ty] of [['complaints','C'],['enquiries','E']]){
  check('R'+n+ty,'16 topics, question '+name+' tiebreak by volume at rank 10 and CSV parity',()=>{
   const ranked=q.windows[i][name],csv=questionRankingRows(q,at,name).filter(r=>r.days===n);
   assert.deepEqual(ranked.map(g=>g.id),Array.from('ABCDEFGHIL',l=>ty+l));assert.equal(csv.length,10);
   assert.deepEqual(csv.map(r=>r.group_id),ranked.map(g=>g.id));assert.deepEqual(csv.map(r=>r.rank),[1,2,3,4,5,6,7,8,9,10]);
   assert.deepEqual(csv.map(r=>r.tickets),count.slice(0,10));assert.equal(csv[9].questions,10)
  })
 }
}
check('Rtails','Summary exports retain all 32 topics, 230 tickets, 240 questions and repetitions',()=>{
 const s=questionSummaryRows(q,at);assert.equal(s.filter(r=>r.group==='Topic').length,32);
 assert.equal(s[0].tickets,230);assert.equal(s[0].questions,240);
});
check('Sedge','SLA target +1 ms, exact and -1 ms, one missing target, even median',()=>{
 const due='2026-12-20T08:00:00+05:30',make=ms=>({...db.tickets[0],resolvedAt:new Date(Date.parse(due)+ms).toISOString()});
 const metrics=cohortMetrics(db,[make(1),make(0),make(-1),{...make(0),resolutionDue:null}],at);
 assert.equal(metrics.resolvedDenominator,3);assert.equal(metrics.medianDenominator,4);assert.equal(metrics.late,1);assert.equal(metrics.medianHours,24);assert(Math.abs(metrics.onTimeRate-200/3)<1e-9)
});
check('Sempty','No matching cohort gives empty rankings, null on-time rate and median',()=>{
 const empty=categoryAnalytics(db,{...f,country:'No country'},at);assert.deepEqual([empty.metrics.onTimeRate,empty.metrics.medianHours,empty.metrics.tickets,empty.windows[0].total],[null,null,0,0])
});
out.unshift(out.filter(s=>s.startsWith('PASS')).length+' / '+out.length+' supplemental checks passed. Distinct from metrics-results.json.');
fs.writeFileSync(new URL('./metrics-extra.txt',import.meta.url),out.join('\n'));console.log(out.join('\n'));
