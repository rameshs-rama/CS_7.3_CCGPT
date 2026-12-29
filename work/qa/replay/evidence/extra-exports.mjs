import {boot} from './desk-fixture.mjs';
import fs from 'node:fs';import assert from 'node:assert/strict';
const f=await boot(),folder=new URL('./report-exports/',import.meta.url);
fs.mkdirSync(folder,{recursive:true});
const tests=[];
function save(name){
 const a=f.get('dialog[open] a[download]'),raw=decodeURIComponent(a.getAttribute('href').split(',').slice(1).join(','));
 assert(a.download.endsWith('.csv')&&raw.length>50&&raw.startsWith('\uFEFF')&&raw.includes('\r\n'));
 fs.writeFileSync(new URL(name+'.csv',folder),raw);tests.push([name,a.download,raw.length]);f.dlg('close');
}
f.start();f.input('#channel','Call');f.qtopic(0);f.click('[data-q-action=add]');f.input('[data-q-row="1"] input[data-q-field=search]','refund delay','input');f.click('[data-q-row="1"] [data-q-action=pick]');f.click('[data-q-action=answer]');const id=f.save();
f.role('U1');f.nav('tickets');f.input('#ticket-search',id);f.act('export-filter');save('filtered');
f.nav('tasks');f.act('tasks-export');save('tasks');
f.nav('insights');f.act('insight-export');save('cohort');f.act('report-export');save('missed');
f.click('[data-insight-view=questions]');for(const k of ['questions','summary']){f.click('[data-voc-export='+k+']');save(k)}
f.click('[data-voc-group]');f.click('[data-voc-export=selection]');save('selection');
f.click('[data-voc-mode="7 / 30 / 60 days"]');
for(const k of ['enquiries','complaints']){f.click('[data-voc-kind='+k+']');f.click('[data-voc-export=rankings]');save(k)}
f.nav('automation');f.input('#provider','Anthropic');f.click('#automation-form button[type=submit]');f.nav('ai-insights');f.act('ai-report-export');save('ai');
f.role('U2');f.nav('calls');f.act('ct-incoming');f.submit();f.dlg('close');f.role('U1');f.nav('calls');f.act('ct-export');save('calls');
f.role('U2');f.nav('inbox');f.act('v7-sample');f.submit({scenario:'Four product questions'});f.act('claim');f.act('v7-conversation');f.dlg('v7-email-reviewed');f.role('U1');f.nav('exports');f.submit({dataset:'Communications'},'#export-form');save('communications');
f.act('export-demo-package');const a=f.get('dialog[open] a[download]');fs.writeFileSync(new URL('all.json',folder),decodeURIComponent(a.getAttribute('href').split(',').slice(1).join(',')));console.log(JSON.stringify(tests));f.w.close();process.exit()
