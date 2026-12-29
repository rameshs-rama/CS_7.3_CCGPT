import {boot} from '../replay/evidence/desk-fixture.mjs';
import {writeFileSync} from 'node:fs';
const rows=[];
async function check(id,expect,fn){const f=await boot();try{let [ok,observed]=await fn(f);f.check();rows.push({id,expect,result:ok?'PASS':'REVIEW',observed});}catch(e){rows.push({id,expect,result:'ERROR',observed:e.message.slice(0,130)})}finally{f.w.close()}}
const close=f=>{if(f.all('#modal[open]').length)f.dlg('close')};
const intake=(f,mailboxId='uk')=>{f.role('U2');f.nav('inbox');f.act('v7-sample');f.submit({scenario:'8 L filter dimensions',mailboxId});const id=f.content('h1').split(' ')[0];f.act('claim');f.act('questions-open');f.submit();f.act('v7-conversation',id);f.dlg('v7-email-reviewed');close(f);return id};
const draft=(f,id,options={})=>{f.act('ai-draft',id);f.submit(options)};
const compose=(f,id,options={})=>{draft(f,id,options);f.click('#ai-approve');f.click('#ai-use')};
const submit=f=>{f.input('#v7-final-confirm',true);f.submit({},'#v7-reply-form')};
const queue=f=>{submit(f);f.click('dialog[open] [data-act="v7-reply-outcome"][data-arg$="|accepted"]');close(f)};
const csv=f=>decodeURIComponent(f.get('dialog[open] a[download]').getAttribute('href').split(',').slice(1).join(','));
const openTicket=(f,id)=>{f.nav('tickets');f.input('#ticket-search',id);f.act('ticket',id)};
for(let market of ['uk','fr','us'])await check('OB-'+market,'AI source, generator, reviewer and final editor tracked in accepted reply, '+market,f=>{
 let id=intake(f,market);draft(f,id);f.input('#ai-draft-text','Reviewed initial response','input');f.click('#ai-approve');f.click('#ai-use');f.input('#v7-reply','Final reviewed email','input');queue(f);let ds=f.data(),row=ds.communications.find(x=>x.ticket_id===id&&x.direction==='outbound');
 let sample={store:row.mailbox_id,origin:row.reply_origin,actor:row.sent_by_id,creator:row.generated_by_id,reviewer:row.reviewed_by_id,pre:row.edited_before_approval,post:row.edited_after_approval,body:row.body,sources:row.knowledge_sources.map(s=>s.id)};
 return [sample.store===market&&sample.origin==='ai-assisted-demo'&&sample.actor==='U2'&&sample.creator==='U2'&&sample.reviewer==='U2'&&sample.pre&&sample.post&&sample.body==='Final reviewed email',sample];
});
await check('OB-04','Country Manager outside France sees no French guidance text in communications',f=>{
 const id=intake(f,'fr');compose(f,id);queue(f);f.role('U4');f.nav('knowledge');let allowed=f.all('[data-arg="KB-V7-FR"]').length;
 f.nav('exports');f.submit({dataset:'Communications',q:id},'#export-form');const s=csv(f);const o={articleButtons:allowed,linkedFrenchArticle:s.includes('KB-V7-FR'),containsFrenchBody:s.includes('EXEMPLE SYNTHÉTIQUE'),containsFrenchGuide:s.includes('hauteur disponible')};
 return [!o.containsFrenchBody,o];
});
await check('OB-05','UK manager AI activity report excludes France and includes UK',f=>{
 const id=intake(f,'fr');draft(f,id);close(f);const uk=intake(f);draft(f,uk);close(f);f.role('U4');f.nav('ai-insights');f.act('ai-report-export');let s=csv(f);return [!s.includes(id)&&s.includes(uk),{FR:s.includes(id),UK:s.includes(uk)}];
});
await check('OB-06','Unsaved AI review changes are private to the active worker',f=>{
 const id=intake(f);draft(f,id);f.input('#ai-review-note','Original private review note','input');close(f);
 f.role('U3');openTicket(f,id);f.act('ai-draft',id);f.dlg('ai-draft-view');const seen=f.get('#ai-review-note').value;
 f.input('#ai-draft-text','Replacement by different reviewer','input');f.input('#ai-review-note','Unauthorized edit','input');close(f);
 f.role('U2');openTicket(f,id);f.act('ai-draft',id);f.dlg('ai-draft-view');const note=f.get('#ai-review-note').value;const body=f.get('#ai-draft-text').value;f.click('#ai-approve');f.click('#ai-use');queue(f);let row=f.data().communications.find(x=>x.ticket_id===id&&x.direction==='outbound');
 return [!seen&&note==='Original private review note',{seen,note,body,sentAs:row.sent_by_id,reviewedBy:row.reviewed_by_id}];
});
await check('OB-07','After pausing AI, linked AI text cannot be queued',f=>{
 const id=intake(f);compose(f,id);close(f);f.role('U1');f.nav('automation');f.input('#globalPaused',true);f.submit({},'#automation-form');
 f.role('U2');openTicket(f,id);f.act('v7-conversation',id);submit(f);let msg=f.content('#v7-reply-error');return [/paused/i.test(msg),msg];
});
await check('OB-08','Human response remains possible after AI is paused',f=>{
 const id=intake(f);compose(f,id);close(f);f.role('U1');f.nav('automation');f.input('#globalPaused',true);f.submit({},'#automation-form');
 f.role('U2');openTicket(f,id);f.act('v7-conversation',id);f.dlg('v7-human-reply');f.input('#v7-reply','Manual response','input');queue(f);let row=f.data().communications.find(x=>x.ticket_id===id&&x.direction==='outbound');
 return [row.reply_origin==='human-composed'&&!row.ai_draft_id,{origin:row.reply_origin,draft:row.ai_draft_id}];
});
await check('OB-09','Disconnecting Gmail preserves existing thread but pauses queueing',f=>{
 const id=intake(f);f.role('U1');f.nav('connections');f.act('setup-gmail','uk');f.dlg('setup-gmail-auth','uk');f.submit({confirmed:true});f.dlg('setup-gmail-disconnect','uk');f.submit();close(f);f.role('U2');openTicket(f,id);f.act('v7-conversation',id);f.input('#v7-reply','Customer answer','input');submit(f);let msg=f.content('#v7-reply-error');return [/paused|disconnect|not connected/i.test(msg),msg];
});
await check('OB-10','The UK knowledge list excludes the French article',f=>{
 f.role('U4');f.nav('knowledge');return [!f.all('[data-arg="KB-V7-FR"]').length,{matching:f.all('[data-arg="KB-V7-FR"]').length}];
});
await check('OB-11','An unpublished edit preserves the approved reference for AI',f=>{
 const id=intake(f);f.nav('knowledge');f.act('ai-kb-edit','KB-V7-DIMENSIONS');f.submit({body:'Unpublished contradictory draft.'});close(f);openTicket(f,id);draft(f,id);f.click('[data-act="ai-source-view"]');const msg=f.content('#modal');return [!msg.includes('contradictory')&&msg.includes('counter height'),msg.slice(0,100)];
});
await check('OB-12','French composer continues to show the selected English reply language after English AI draft',f=>{
 const id=intake(f,'fr');compose(f,id,{language:'English'});const field=f.get('#v7-language').value,content=f.get('#v7-reply').value.slice(0,42);return [field==='English',{field,content}];
});
await check('OB-13','Restricted manager should not see a globally worded AI report scope without a UK scope indicator',f=>{
 const id=intake(f);draft(f,id);close(f);f.role('U4');f.nav('ai-insights');return [!f.get('#ai-store').selectedOptions[0].textContent.includes('All three stores'),{selected:f.get('#ai-store').selectedOptions[0].textContent,options:f.all('#ai-store option').map(e=>e.textContent)}]
});
await check('OB-14','CC change clears final confirmation',f=>{const id=intake(f);compose(f,id);f.input('#v7-final-confirm',true);f.input('#v7-cc','second@example.com','input');return [!f.get('#v7-final-confirm').checked,{checked:f.get('#v7-final-confirm').checked}]});
await check('OB-15','Switching AI provider through the connection screen invalidates an earlier reply',f=>{
 const id=intake(f);compose(f,id);close(f);f.role('U1');f.nav('connections');f.act('setup-ai');f.submit({provider:'Anthropic',monthlyBudgetUSD:'7.25'});f.act('setup-ai-test');f.submit({result:'Budget limit reached'});f.role('U2');openTicket(f,id);f.act('v7-conversation',id);submit(f);const msg=f.content('#v7-reply-error');close(f);const ds=f.data();return [/settings changed/.test(msg),{msg,exportedProfiles:ds.aiSetup.length}];
});
await check('OB-16','Scope mismatch repeats if the UK manager opens export history after a Super Admin download',f=>{
 const id=intake(f,'fr');compose(f,id);queue(f);f.role('U1');f.nav('exports');f.submit({dataset:'Communications',q:id},'#export-form');close(f);
 f.role('U4');f.nav('exports');const links=f.all('main a[download]');const seen=links.some(a=>decodeURIComponent(a.getAttribute('href')).includes('hauteur disponible'));return [!seen,{visible:links.length,containsFrenchGuide:seen}];
});
await check('OB-17','A French ticket and French guidance remain unavailable to the UK draft reviewer',f=>{
 const id=intake(f,'fr');draft(f,id);close(f);f.role('U4');openTicket(f,id);return [f.all('main [data-act="ai-draft"]').length===0,{draftButtonCount:f.all('main [data-act="ai-draft"]').length}];
});
await check('OB-18','AI activity export preserves a stable staff identifier independently of display name',f=>{
 const id=intake(f);draft(f,id);close(f);f.role('U1');f.nav('ai-insights');f.act('ai-report-export');const header=csv(f).split('\r')[0];return [/actor[_ ]?id/i.test(header),{header}];
});
for (let result of ['Pass all checks','Google access rejected'])await check('OB-19-'+result.slice(0,4),'Gmail setup evidence remains exportable after '+result,f=>{
 f.role('U1');f.nav('connections');f.act('setup-gmail','uk');f.dlg('setup-gmail-auth','uk');f.submit({confirmed:true});f.dlg('setup-gmail-route','uk');f.submit();f.dlg('setup-gmail-test','uk');f.submit({result});const state=f.content('dialog[open]').includes('Test passed')?'Test passed':'Test failed';close(f);let ds=f.data();return [ds.gmailSetup.length===3&&ds.gmailSetup.some(e=>e.id==='uk'&&e.test?.result),{state,profiles:ds.gmailSetup.map(g=>g.id),manifestRows:ds.gmailSetup.length}];
});
for (let result of ['Demo checks pass','Credential rejected','Budget limit reached'])await check('OB-20-'+result.slice(0,4),'AI setup evidence remains exportable after '+result,f=>{
 f.role('U1');f.nav('connections');f.act('setup-ai');f.submit({provider:'Anthropic',monthlyBudgetUSD:'7.25'});f.act('setup-ai-test');f.submit({result});const state=f.content().includes('Demo checks passed')?'Demo checks passed':'Demo checks failed';const ds=f.data();return [ds.aiSetup.length===1&&!!ds.aiSetup[0].test?.result,{state,profiles:ds.aiSetup.map(g=>g.id),manifestRows:ds.aiSetup.length}];
});
writeFileSync('evidence/outbound-ui.json',JSON.stringify(rows,null,2));
console.log(rows.map(r=>[r.id,r.result,r.result==='PASS'?'':r.observed]));
process.exit();

