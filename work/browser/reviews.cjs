// M10 Review requests: preparing an invitation, results, customer wishes, provider checks, holds, a stale screen, roles and small screens.
const {suite,assert,noOverflow,DESK}=require('./harness.cjs');
suite('reviews',async({signIn,check,shot})=>{
 const [admin,cs,other,head,money]=await Promise.all([signIn('U1'),signIn('U2'),signIn('U3'),signIn('U5'),signIn('U7')]);
 const text=(p,s='#modal')=>p.locator(s).innerText(),has=(p,t,s='#modal')=>p.waitForFunction(([t,s])=>document.querySelector(s)?.innerText.includes(t),[t,s]);
 const toast=(p,t)=>p.waitForFunction(s=>document.querySelector('#toast.show')?.textContent.includes(s),t),titled=(p,t)=>p.waitForFunction(t=>document.querySelector('#modal[open] #modal-title')?.textContent.includes(t),t);
 const save=p=>p.click('#edit-form [type=submit]'),shut=p=>p.click('#modal .modal-head [data-act=close]'),lines=async p=>(await text(p)).replace(/\s+/g,' ');
 const page=async p=>{await p.goto(DESK+'/reviews');await p.waitForSelector('tr[data-ticket]');};
 const ask=async(p,id)=>{await page(p);await p.fill('#v7-review-search',id);await p.keyboard.press('Enter');await p.waitForFunction(id=>[...document.querySelectorAll('tr[data-ticket]')].map(r=>r.dataset.ticket).join()===id,id);await p.click(`tr[data-ticket="${id}"] [data-act=v7-review]`);await titled(p,'Optional review request · '+id);};
 const record=async(p,id)=>{await page(p);await p.click(`tr[data-review="${id}"] [data-act=v7-review-record]`);await titled(p,'Review request · '+id);};
 const prefer=async(p,{out,scope='all',reason})=>{await p.click('#modal [data-act=v7-review-preference]');await titled(p,'Customer review preference');await p.selectOption('#preference',out?'Do not request reviews':'Customer permits review requests');await p.selectOption('#preference-scope',scope);await p.fill('#reason',reason);await save(p);await titled(p,'Optional review request');};
 let first='';

 await check('the page explains that asking is optional, and the sample ticket is one press away',async()=>{
  await page(cs);const seen=await text(cs,'#main');for(const t of ['Optional feedback after resolution','An agent never selects only','Can prepare invitation','no live connections'])assert(seen.includes(t),t);
  assert.equal(await cs.locator('tr[data-ticket]').count(),25);await shot(cs,'reviews');await cs.click('#main .page-head [data-act=ticket]');await cs.waitForURL('**/tickets/V7-RESOLVED');await cs.waitForSelector('#main [data-act=v7-review]');
 });
 await check('target and language change the wording and the eligibility, with the keyboard, and a refused target cannot be queued',async()=>{
  await cs.click('#main [data-act=v7-review]');await titled(cs,'Optional review request');await has(cs,'Eligible to prepare a local demo request.');
  await cs.focus('#v7-review-language');await cs.keyboard.press('F');await has(cs,'Votre avis est facultatif');assert.equal(await cs.evaluate(()=>document.activeElement.id),'v7-review-language');await shot(cs,'prepare');
  await cs.selectOption('#v7-review-type','product');await has(cs,'Judge.me determines purchase verification');await cs.waitForFunction(()=>document.querySelector('#edit-form [type=submit]').disabled&&document.querySelector('#review-eligibility').className.includes('warn'));
  await cs.selectOption('#v7-review-type','store');await has(cs,'Eligible to prepare a local demo request.');await cs.waitForFunction(()=>!document.querySelector('#edit-form [type=submit]').disabled);await shut(cs);
 });
 await check('one press queues one local invitation; nothing is sent and the ticket says so',async()=>{
  await ask(cs,'DEMO-801');await has(cs,'Eligible to prepare');await cs.locator('#edit-form [type=submit]').dblclick();await titled(cs,'Review request · REVIEW-V7-');first=(await text(cs,'#modal-title')).split('· ')[1];
  const seen=await lines(cs);for(const t of ['Queued locally','Not confirmed. This prototype sends nothing.','No email was sent','A real Judge.me store-review link needs configuration'])assert(seen.includes(t),t);await shot(cs,'record');
  await shut(cs);await page(cs);assert.equal(await cs.locator('tr[data-review]').count(),1);await cs.goto(DESK+'/tickets/DEMO-801');await has(cs,'Review invitation','#main');await has(cs,'Optional review','#main');
 });
 await check('the same customer and store are not asked twice, and the earlier request is one press away',async()=>{
  await ask(other,'DEMO-807');await has(other,'already exists');assert(await other.isDisabled('#edit-form [type=submit]'));await other.click('#review-eligibility [data-act=v7-review-record]');await titled(other,'Review request · '+first);
 });
 await check('a screen opened earlier cannot change a result it has not seen',async()=>{
  await record(cs,first);await cs.click(`[data-arg="${first}|unknown"]`);await has(cs,'Submission outcome unknown');await other.click(`[data-arg="${first}|failed"]`);await toast(other,'Review its current state first');await has(other,'Submission outcome unknown');
  assert.equal(await other.locator('#modal [data-act=v7-review-cancel]').count(),0);
 });
 await check('C29 C30 an opt-out after an unknown result opens a provider check that Follow-ups leads to',async()=>{
  await shut(cs);await ask(cs,'DEMO-801');await prefer(cs,{out:true,reason:'Customer asked by phone not to be contacted'});await has(cs,'Do not request reviews');await has(cs,'opted out or is blocked');
  await cs.click(`#modal [data-act=v7-review-record][data-arg="${first}"]`);await titled(cs,'Review request · '+first);await has(cs,'Review opt-out · Open');await shut(cs);
  await page(cs);await has(cs,'1 opt-out checks','#review-summary');await shot(cs,'opt-out');
  await cs.goto(DESK+'/tasks?q='+first);await cs.locator('td [data-act=task-open]').first().click();await titled(cs,'Follow-up');assert.equal(await cs.locator('#modal [data-act=task-complete]').count(),0);
  await cs.click('#modal [data-act=task-source]');await titled(cs,'Review request · '+first);
 });
 await check('only the assigned reviewer or a manager checks it; an unsure answer goes to the lead with the same deadline',async()=>{
  await record(other,first);assert.equal(await other.locator('#modal [data-act=v7-review-stop]').count(),0);await shut(other);
  await cs.click('#modal [data-act=v7-review-stop]');await titled(cs,'Confirm review opt-out');await cs.selectOption('#stop-outcome','Stopped or nothing pending');await cs.fill('#evidence','Provider queue empty');await save(cs);await has(cs,'Confirm future invitations and reminders are stopped','#form-error');assert.equal(await cs.inputValue('#evidence'),'Provider queue empty');
  await cs.selectOption('#stop-outcome','Escalate to review lead');await save(cs);await titled(cs,'Review request · ');await has(cs,'Review opt-out · Escalated');await has(cs,'Divya');assert.equal(await cs.locator('#modal [data-act=v7-review-stop]').count(),0);
  await record(head,first);await head.click('#modal [data-act=v7-review-stop]');await titled(head,'Confirm review opt-out');await head.selectOption('#stop-outcome','Stopped or nothing pending');await head.fill('#evidence','Checked with the provider');await head.check('[name=confirmed]');await save(head);await titled(head,'Review request · ');await has(head,'Review opt-out · Confirmed');await has(head,'The original submission outcome is still unknown');await shot(head,'confirmed');
 });
 await check('C36 a later acceptance without a time asks for a fresh check and keeps the earlier evidence',async()=>{
  assert(await head.isVisible('#review-result-time'));await head.click(`[data-arg="${first}|submitted"]`);await has(head,'Later acceptance needs a fresh provider check');await has(head,'Review opt-out · Open');await has(head,'Checked with the provider');await shut(head);
 });
 await check('C31 an opt-out stops a waiting invitation; a new permission does not revive it',async()=>{
  await ask(cs,'DEMO-802');await cs.click('#edit-form [type=submit]');await titled(cs,'Review request · REVIEW');const id=(await text(cs,'#modal-title')).split('· ')[1];await prefer(cs,{out:true,scope:'us',reason:'Asked in writing'});await prefer(cs,{out:false,scope:'us',reason:'Agreed again in writing'});await has(cs,'No review opt-out recorded');await has(cs,'already exists');
  await cs.click('#review-eligibility [data-act=v7-review-record]');await has(cs,'Paused for customer preference');assert.equal(await cs.locator('[data-act=v7-review-outcome]').count(),0);
  await cs.click('#modal [data-act=v7-review-cancel]');await toast(cs,'Only the local unsent request was cancelled.');await ask(cs,'DEMO-802');await has(cs,'Eligible to prepare');await shut(cs);await record(cs,id);await has(cs,'Cancelled locally');await shut(cs);
 });
 await check('reopening the ticket pauses what has not gone out, without anyone opening the request',async()=>{
  await ask(cs,'DEMO-804');await cs.click('#edit-form [type=submit]');await titled(cs,'Review request · REVIEW');const id=(await text(cs,'#modal-title')).split('· ')[1];await shut(cs);
  await admin.goto(DESK+'/tickets/DEMO-804');await admin.click('[data-act=status]');await admin.waitForSelector('#edit-form');await admin.locator('#edit-form select').first().selectOption('In progress');for(const x of await admin.locator('#edit-form textarea').all())await x.fill('Customer called back');for(const x of await admin.locator('#edit-form [type=checkbox]').all())await x.check();await save(admin);await admin.waitForFunction(()=>!document.querySelector('#modal[open]'));
  await record(cs,id);await has(cs,'Paused after reopen');await cs.click('#modal [data-act=ticket]');await cs.waitForURL('**/tickets/DEMO-804');await cs.click('#main [data-act=v7-review]');await titled(cs,'Optional review request');await has(cs,'Resolve the enquiry');await shut(cs);
 });
 await check('people without the permission can read, but find nothing to press',async()=>{
  await record(money,first);const acts=await money.locator('#modal [data-act^=v7-review]').count();assert.equal(acts,0);await shut(money);await ask(money,'DEMO-805');await has(money,'Review request permission');assert(await money.isDisabled('#edit-form [type=submit]'));assert.equal(await money.locator('#modal [data-act=v7-review-preference]').count(),0);
 });
 await check('mobile: list, form and record fit',async()=>{
  const small=await signIn('U2',{width:390,height:844,touch:true});await page(small);await noOverflow(small);await ask(small,'DEMO-810');await noOverflow(small);const wide=await small.evaluate(()=>{const d=document.querySelector('#modal');return d.scrollWidth-d.clientWidth;});assert(wide<=1,'dialog '+wide);await shot(small,'mobile-form');
  await shut(small);await record(small,first);const w=await small.evaluate(()=>{const d=document.querySelector('#modal');return d.scrollWidth-d.clientWidth;});assert(w<=1,'record '+w);await shot(small,'mobile-record');
 });
});
