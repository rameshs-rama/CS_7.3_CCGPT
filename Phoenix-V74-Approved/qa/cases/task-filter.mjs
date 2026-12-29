import {boot} from '../replay/evidence/desk-fixture.mjs';
import fs from 'node:fs';import assert from 'node:assert/strict';
const f=await boot(),ticket='V7-RESOLVED';
f.role('U2');f.nav('reviews');f.act('ticket',ticket);f.act('v7-review',ticket);f.submit({});f.dlg('v7-review-outcome','REVIEW-V7-1|unknown');f.dlg('v7-review-preference',ticket);f.submit({preference:'Do not request reviews',reason:'Stop invitations.'});f.dlg('close');
const data=f.data(),task=data.followups.find(t=>t.sourceType==='review');assert(task&&task.status==='open');
f.nav('tasks');const types=f.all('#task-source option').map(el=>el.value);f.input('#task-search',task.id,'input');const direct=f.all('[data-act=task-open]').some(x=>x.dataset.arg===task.id);
f.nav('insights');const report=f.all('#report-source option').map(el=>el.value);
const r={id:'FP-01',name:'Find the opt-out task by review source in Follow-ups and Insights',taskType:task.sourceType,idSearch:direct,taskOptions:types,insightOptions:report,result:types.includes('review')&&report.includes('review')?'PASS':'FAIL'};
fs.writeFileSync('evidence/task-filter.json',JSON.stringify([r],null,2));console.log(r);f.w.close();process.exit()
