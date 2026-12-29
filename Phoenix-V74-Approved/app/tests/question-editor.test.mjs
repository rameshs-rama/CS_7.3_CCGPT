import test from 'node:test';
import assert from 'node:assert/strict';
import {seed} from '../dist/data.js';
import {initialiseCatalog} from '../dist/catalog.js';
import {initialiseOperations} from '../dist/operations.js';
import {BRAND} from '../dist/v7-config.js';
import {initialiseQuestions,prepareQuestions} from '../dist/questions.js';
import {createQuestionEditor} from '../dist/question-editor.js';

const due='2027-01-10T16:20',when='2027-01-09T10:00:00Z';
// Exercise the module's public return value, generated controls, and delegated
// handlers without taking a browser or package dependency in the demo suite.
function mount(opts={},amend=()=>{}){
  const db=seed();initialiseCatalog(db);initialiseOperations(db,when);initialiseQuestions(db);
  amend(db);
  const changes=[],parts=new Map();
  const host={innerHTML:'',querySelector(id){
    if(!parts.has(id))parts.set(id,{focus(){},innerHTML:''});
    return parts.get(id);
  }};
  const editor=createQuestionEditor({db,host,defaultOwnerId:'U2',owners:db.users.slice(0,2),
    defaultDue:due,channel:'Call',onChange:v=>changes.push(v),...opts});
  function event(i,data,props={}){
    return {target:{dataset:data,...props,closest(selector){
      if(selector==='[data-q-action]')return this;
      if(selector==='[data-q-row]'&&i!=null)return {dataset:{qRow:String(i)}};
    }}};
  }
  const click=(action,i=0,extra={})=>{
    assert.ok(host.innerHTML.includes('data-q-action="'+action+'"'),action);
    host.onclick(event(i,{qAction:action,...extra}));
  };
  const quick=k=>click('topic-'+k,null,{topicIndex:String(k)});
  const field=(i,key,value,props={})=>{
    const method=['text','search','dueAt'].includes(key)?'oninput':'onchange';
    host[method](event(i,{qField:key},{value,...props}));
  };
  const prepare=()=>prepareQuestions(db,{...db.tickets[0],brand:BRAND},db.users[1],editor.read(),when,
    {initial:!!opts.lockFirst,allowReview:true});
  return {db,changes,click,quick,field,read:editor.read,prepare,get html(){return host.innerHTML;},
    part:key=>[...parts].find(([id])=>id.endsWith('-'+key))?.[1]};
}
test('QE01 one call records four separate immediate questions without notes, free entry or new tickets',()=>{
  const f=mount();
  assert.match(f.html,/during the call/);
  for(const i of [0,1,2,3])f.quick(i);
  assert.equal(f.read().length,4);
  assert.match(f.html,/4 questions · 0 answered · 4 for follow-up/);
  f.click('answerAll');
  const values=f.prepare();
  assert.deepEqual(values.map(q=>q.categoryId),['QCAT-1','QCAT-2','QCAT-3','QCAT-4']);
  assert.ok(values.every(q=>q.immediate&&!q.text&&!q.taskId&&!q.dueAt&&q.answeredById==='U2'));
  assert.match(f.html,/4 questions · 4 answered · 0 for follow-up/);
  assert.doesNotMatch(f.html,/Follow-up owner|Due by| name=|type="submit"/);
  assert.deepEqual(f.changes.at(-1),f.read());
});
test('QE02 locked primary uses the ticket dropdowns, preserves its product and allows comparison',()=>{
  const f=mount({lockFirst:true,primaryProductId:'SKU-1',rows:[{productIds:['SKU-1'],text:'Was it supplied?'}]});
  assert.doesNotMatch(f.html,/Find a topic|Change topic|Remove question/);
  f.quick(1);assert.equal(f.read().length,2);
  assert.equal(f.read()[0].text,'Was it supplied?');
  f.click('productToggle');
  assert.match(f.html,/value="SKU-1"\s+checked disabled/);
  f.field(0,'product','SKU-1',{checked:false});f.field(0,'product','SKU-2',{checked:true});
  assert.deepEqual(f.read()[0].productIds,['SKU-1','SKU-2']);
  f.click('remove',1);
  const copy=f.read();copy[0].productIds.push('fake');copy[0].text='fake';
  assert.deepEqual(f.read()[0].productIds,['SKU-1','SKU-2']);
  assert.equal(f.read()[0].text,'Was it supplied?');
  const next=mount({lockFirst:true,primaryProductId:'',rows:f.read()});
  next.click('productToggle');next.field(0,'product','SKU-1',{checked:false});
  assert.deepEqual(next.read()[0].productIds,['SKU-2']);
});
test('QE03 changes to one question leave earlier decisions untouched, restore owner and due date after redraw',()=>{
  const f=mount();f.quick(0);f.quick(3);f.click('answerAll');
  const g=mount({rows:f.read()});g.click('follow',1);
  assert.equal(g.read()[1].ownerId,'U2');assert.equal(g.read()[1].dueAt,due);
  g.field(1,'ownerId','U1');g.field(1,'dueAt','2027-01-11T18:40');
  g.click('answer',1);g.click('follow',1);
  const [a,b]=g.prepare();
  assert.ok(a.immediate);assert.equal(b.ownerId,'U1');assert.equal(b.dueAt,'2027-01-11T18:40+05:30');
  assert.match(g.html,/2 questions · 1 answered · 1 for follow-up/);
  g.field(1,'dueAt','2027-01-01T09:45');assert.throws(()=>g.prepare(),/Question 2 .*future/);
});
test('QE04 each topic can change query type and category or use a known root with no children',()=>{
  const f=mount();f.quick(0);f.click('add');
  assert.equal(f.read()[1].queryTypeId,f.read()[0].queryTypeId);
  assert.equal(f.read()[1].mainCategoryId,f.read()[0].mainCategoryId);
  assert.equal(f.read()[1].childCategoryId,'');
  f.field(1,'queryTypeId','QUE-1');assert.equal(f.read()[1].mainCategoryId,'');
  const leak=f.db.categoryNodes.find(n=>n.name==='Tap leakage');
  f.field(1,'mainCategoryId',leak.parentId);f.field(1,'childCategoryId',leak.id);
  f.click('add');f.field(2,'queryTypeId','QUE-3');
  f.field(2,'mainCategoryId',f.db.categoryNodes.find(n=>n.name==='Follow-up').id);
  assert.deepEqual(f.prepare().map(q=>q.type),['Enquiry','Complaint','Communication']);
  assert.equal(f.prepare()[1].category,'Complaint > Product > Tap leakage');
});
test('QE05 immediate answers preserve the separate supervisor classification requirement',()=>{
  const f=mount({lockFirst:true,rows:[{queryTypeId:'QUE-1',mainCategoryId:'__review'}]});
  f.click('answer',0);
  assert.match(f.html,/supervisor must still classify/);
  assert.equal(f.read()[0].status,'Answered');
  f.click('follow',0);
  assert.equal(f.read()[0].status,'Follow-up');
  f.quick(2);f.click('answerAll');
  const [review,regular]=f.read();
  assert.equal(review.mainCategoryId,'__review');assert.equal(review.status,'Answered');
  assert.equal(review.ownerId,'');assert.equal(regular.status,'Answered');
  assert.match(f.html,/supervisor must still classify/);
});
test('QE06 existing tickets continue numbering and preserve an edited email suggestion after removing the first',()=>{
  const text='Handles <tag> & "customer" safely';
  const f=mount({existingCount:4,channel:'Email',rows:[{},{
    sourceMessageId:'EMAIL-1',origin:'Email suggestion',text
  }]});
  assert.match(f.html,/Question 5/);assert.match(f.html,/Question 6/);assert.match(f.html,/maxlength="500"/);
  assert.doesNotMatch(f.html,/<tag>/);assert.match(f.html,/&lt;tag&gt; &amp;/);
  f.quick(0);f.click('remove',0);f.click('answer');
  assert.equal(f.read().length,1);assert.equal(f.read()[0].text,text);
  f.field(0,'text','Corrected question?');
  const [r]=f.changes.at(-1);
  assert.equal(r.sourceMessageId,'EMAIL-1');assert.equal(r.origin,'Email suggestion');
  assert.equal(r.text,'Corrected question?');assert.equal(r.status,'Answered');
  assert.doesNotMatch(f.html,/Question 6|Remove question/);
});
test('QE07 topic search is case insensitive and never offers archived categories or out-of-scope products',()=>{
  const f=mount({},db=>{
    db.categoryNodes.find(n=>n.name==='Available sizes').active=false;
    db.masters.Products[0].brand='Other brand';db.masters.Products[1].deleted=true;
  });
  assert.doesNotMatch(f.html,/Available sizes/);
  f.field(0,'search','MODEL enquiry');
  assert.match(f.part('results').innerHTML,/Enquiry › Product › Available models/);
  assert.doesNotMatch(f.part('results').innerHTML,/Dimensions/);
  f.field(0,'search','Unknown new free type');
  assert.match(f.part('results').innerHTML,/No match/);
  assert.equal(f.read()[0].childCategoryId,'');
  f.click('productToggle');assert.doesNotMatch(f.html,/SKU-1|SKU-2/);
});
test('QE08 only a completely empty first classification may be filled from Quick add in New Query',()=>{
  const calls=[],onPrimaryTopic=ids=>calls.push(ids);
  const f=mount({lockFirst:true,onPrimaryTopic,primaryProductId:'SKU-1',rows:[{text:'A question?',status:'Answered'}]});
  assert.match(f.html,/fill the first question/);
  f.quick(0);
  assert.deepEqual(calls,[{queryTypeId:'QUE-2',mainCategoryId:f.read()[0].mainCategoryId,childCategoryId:'QCAT-1'}]);
  assert.equal(f.read().length,1);assert.equal(f.read()[0].status,'Answered');
  assert.equal(f.read()[0].text,'A question?');assert.deepEqual(f.read()[0].productIds,['SKU-1']);
  assert.doesNotMatch(f.html,/fill the first question/);
  f.quick(1);assert.equal(calls.length,1);assert.equal(f.read().length,2);
  const second=mount({lockFirst:true,onPrimaryTopic,rows:[{queryTypeId:'QUE-1'}]});
  second.quick(2);
  assert.equal(calls.length,1);assert.equal(second.read()[0].queryTypeId,'QUE-1');
  assert.equal(second.read()[1].childCategoryId,'QCAT-3');
});
