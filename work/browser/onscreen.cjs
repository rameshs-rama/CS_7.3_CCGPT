// The parts of approved cases that only a screen can show. The rules behind them are tested in backend/tests/test_accept_*.py.
const {suite,assert,DESK}=require('./harness.cjs');
const stamp=Date.now().toString(36),MAYA='maya.demo@example.com';
suite('onscreen',async({signIn,check,shot})=>{
 const [cs,boss]=await Promise.all([signIn('U2'),signIn('U1')]);
 const has=(p,t,s='#main')=>p.waitForFunction(([t,s])=>(document.querySelector(s)?.innerText||'').replace(/\s+/g,' ').includes(t),[t,s]);
 const flat=async(p,s='#main')=>(await p.locator(s).innerText()).replace(/\s+/g,' '),toast=(p,t)=>p.waitForFunction(s=>document.querySelector('#toast.show')?.textContent.includes(s),t);
 const fresh=async p=>{await p.goto(DESK+'/new?fresh=1');await p.waitForSelector('#intake-contact');await p.waitForFunction(()=>document.querySelector('#intake-contact').value==='');await p.fill('#intake-contact',MAYA);await p.click('[data-act=intake-proceed]');await p.waitForSelector('#new-form');await p.selectOption('#channel','Call');};
 const quick=(p,name)=>p.locator('.qe-quick button',{hasText:name}).click();
 const create=async p=>{await p.click('#new-form button[value=open]');await p.waitForURL('**/tickets/**');return p.url().split('/').pop();};
 const voc=async(q='',p=cs)=>{await p.goto(DESK+'/insights?view=questions'+q);await p.waitForSelector('#voc-dates');};
 let ticket;

 await check('MD-04-T01 H06 a reply dated 1999 is stopped beside its date, with Correct date and Record earlier contact',async()=>{
  await fresh(cs);await cs.fill('#order','SCREEN-'+stamp);await quick(cs,'Available sizes');ticket=await create(cs);await cs.waitForSelector('#note-form');
  if(await cs.locator('[data-act=claim]').innerText()==='Start working'){await cs.click('[data-act=claim]');await has(cs,'Stop working');}
  const count=await cs.locator('#main .timeline .event, #main .event').count();
  await cs.fill('#note-text','Thanks '+stamp);await cs.fill('#note-time','1999-01-01T00:00');await cs.waitForSelector('#earlier-warning:visible');
  const seen=await flat(cs,'#earlier-warning');assert(seen.includes('before the ticket was created')&&seen.includes('Correct date')&&/Record earlier contact/.test(seen),seen);await shot(cs,'reply-1999');
  await cs.click('#note-form [type=submit]');await cs.waitForFunction(()=>document.querySelector('#note-error').textContent);assert.equal(await cs.locator('#main .timeline .event, #main .event').count(),count,'Something was saved');
  await cs.click('#fix-activity-time');assert(!(await cs.isVisible('#earlier-warning')));assert.equal(await cs.inputValue('#note-text'),'Thanks '+stamp);await cs.fill('#note-text','');
 });
 await check('MD-03-T01 a case entered late says at once that it is overdue, by how long and for whom',async()=>{
  await fresh(cs);await cs.fill('#order','LATE-'+stamp);await quick(cs,'Available models');
  const at=await cs.evaluate(()=>{const d=new Date(Date.now()-120*36e5+5.5*36e5);return d.toISOString().slice(0,16);});await cs.fill('#received',at);
  const id=await create(cs);await has(cs,'Overdue');const seen=await flat(cs);assert(/Overdue/.test(seen)&&/Rithika/.test(seen));await shot(cs,'late-entry');
  await cs.goto(DESK+'/tasks?view=Overdue');await cs.waitForSelector('#main table');await cs.fill('#task-search',id);await cs.keyboard.press('Enter');await has(cs,'1 matching');assert((await flat(cs,'#main tbody')).includes(id));return seen.match(/Overdue[^.]{0,60}/)[0];
 });
 await check('MD-05-T01 Cancel leaves a wrong-number form without stopping the callback',async()=>{
  await cs.goto(DESK+'/calls');await cs.click('[data-act=ct-incoming]');await cs.selectOption('#sample','Unknown USA caller');await cs.selectOption('#outcome','Missed');await cs.click('#edit-form [type=submit]');await cs.waitForSelector('#modal .fact-list');
  const before=await flat(cs,'#modal .fact-list');await cs.click('[data-act=ct-disposition]');await cs.selectOption('#disposition','Wrong number');await cs.waitForSelector('#wrongNumberReason');assert((await cs.locator('#wrongNumberReason option').allInnerTexts()).length>2);await shot(cs,'wrong-number');
  await cs.locator('#modal button',{hasText:/^Cancel$/}).click();await cs.goto(DESK+'/calls');await cs.locator('[data-act=ct-detail]').first().click();await cs.waitForSelector('#modal .fact-list');
  assert.equal(await flat(cs,'#modal .fact-list'),before);assert(!(await flat(cs,'#modal')).includes('Reason recorded'));await cs.keyboard.press('Escape');
 });
 await check('C07 changing one word of a reply removes the final tick, and it cannot be queued without a new one',async()=>{
  await cs.goto(DESK+'/inbox');await cs.click('[data-act=v7-sample]');await cs.selectOption('#scenario','8 L filter dimensions');await cs.selectOption('#mailboxId','uk');await cs.click('#edit-form [type=submit]');await cs.waitForURL('**/tickets/*');await cs.waitForSelector('.v7-context');
  await cs.click('[data-act=claim]');await has(cs,'Working now: Rithika');await cs.click('.callout [data-act=v7-classify]');await cs.waitForSelector('#modal .qe');if(!(await flat(cs,'#modal')).includes('Suggested from this email'))await cs.click('#modal [data-topic-index="0"]');await cs.click('#edit-form [type=submit]');await toast(cs,'Ticket status unchanged');
  await cs.click('.page-head [data-act=v7-conversation]');await cs.click('[data-act=v7-email-reviewed]');await toast(cs,'Conversation marked reviewed');await cs.goto(cs.url());await cs.waitForSelector('.v7-context');await cs.click('.page-head [data-act=v7-conversation]');await cs.waitForSelector('#v7-reply');
  await cs.fill('#v7-reply','Answer one');await cs.check('#v7-final-confirm');await cs.fill('#v7-reply','Answer two');assert.equal(await cs.isChecked('#v7-final-confirm'),false);
  await cs.click('#v7-reply-form [type=submit]');assert(await cs.locator('#v7-final-confirm').evaluate(e=>e.matches(':invalid')));assert(!(await flat(cs,'#modal')).includes('Simulate email provider outcome'));await shot(cs,'tick-removed');
  await cs.check('#v7-final-confirm');await cs.click('#v7-reply-form [type=submit]');await has(cs,'Simulate email provider outcome','#modal');const seen=await flat(cs,'#modal');assert(seen.includes('Answer two')&&!seen.includes('Answer one'));await cs.keyboard.press('Escape');
 });
 await check('Service S18 an agent opens a waiting request and reads Awaiting decision, with nothing to decide it',async()=>{
  await cs.goto(DESK+'/requests/services');await cs.fill('#queue-search','AR-208');await cs.keyboard.press('Enter');await cs.waitForFunction(()=>document.querySelectorAll('#main tbody tr').length===1);await cs.click('[data-act=approval]');
  await cs.waitForFunction(()=>document.querySelector('#modal[open] #modal-title')?.textContent.includes('Awaiting decision'));assert.equal(await cs.locator('#modal [data-act=approval-next],#modal #decision-form,#modal [data-act=decision-save]').count(),0);await shot(cs,'awaiting-decision');await cs.keyboard.press('Escape');
 });
 await check('MD-09-T03 opened directly and after Reset: thirty complete days of tickets, thirty days of questions that say today is partial',async()=>{
  const today=await cs.evaluate(()=>new Date(Date.now()+5.5*36e5).toISOString().slice(0,10)),day=n=>new Date(Date.parse(today)-n*864e5).toISOString().slice(0,10);
  const both=async()=>{let seen=await flat(cs);if(seen.includes('Tickets created'))assert(seen.includes(`${day(30)} to ${day(1)} · IST · 30 inclusive days`)&&!seen.includes('Today is partial'),seen.slice(0,300));else{assert.deepEqual([await cs.inputValue('#voc-from'),await cs.inputValue('#voc-to')],[day(29),day(0)]);assert(seen.includes('Today is partial'));}};
  await cs.goto(DESK+'/insights');await has(cs,'Tickets created');await both();await cs.goto(DESK+`/insights?from=${day(12)}&to=${day(6)}`);await has(cs,'7 inclusive days');await cs.click('#ticket-period-reset');await has(cs,'30 inclusive days');await both();
  await voc();await both();await voc(`&from=${day(12)}&to=${day(6)}`);assert.equal(await cs.inputValue('#voc-from'),day(12));await cs.locator('#main button',{hasText:/^Reset/}).first().click();await cs.waitForFunction(d=>document.querySelector('#voc-from').value===d,day(29));await both();
 });
 await check('R03 a typed search is applied by opening the rankings; until then nothing can be downloaded',async()=>{
  await voc('',boss);await boss.fill('#voc-search',ticket);await boss.locator('[data-voc-export]').first().click();await has(boss,'Apply your changes before downloading.');await boss.waitForTimeout(500);assert.equal(await boss.locator('#modal[open] textarea').count(),0,'A file was made from a search that was not applied');
  await boss.click('[data-voc-mode="7 / 30 / 60 days"]');await boss.waitForFunction(id=>location.search.includes(id),ticket);await has(boss,'Exact ticket');assert(!(await flat(boss)).includes('Apply your changes'));assert.equal(await boss.inputValue('#voc-search'),ticket);
 });
 await check('R15 a start date typed before changing the chart is the date the chart uses',async()=>{
  await voc();const from=await cs.evaluate(()=>new Date(Date.now()+5.5*36e5-6*864e5).toISOString().slice(0,10));await cs.fill('#voc-from',from);await cs.click('[data-voc-mode="Products"]');await cs.waitForFunction(d=>location.search.includes('from='+d)&&location.search.includes('mode=products'),from);assert.equal(await cs.inputValue('#voc-from'),from);
 });
 await check('A16 with 8 litres archived, choosing the 8-litre product still fills in its capacity and locks the box',async()=>{
  const names=await boss.evaluate(async()=>{const s=await(await fetch('/v1/session')).json(),list=await(await fetch('/v1/masters/query-filters?limit=200')).json(),row=(list.rows||list.items||list).find(r=>r.name==='8 litres');
   const r=await fetch(`/v1/masters/query-filters/${row.id}/state`,{method:'PUT',headers:{'content-type':'application/json','x-csrf-token':s.csrfToken||s.csrf||'','idempotency-key':crypto.randomUUID()},body:JSON.stringify({active:false,revision:row.revision})});return r.status;});assert.equal(names,200);
  await fresh(cs);assert(!(await cs.locator('#capacity option').allInnerTexts()).includes('8 litres'));await cs.selectOption('#productId','SKU-1');assert.equal(await cs.inputValue('#capacity'),'8 litres');assert(await cs.isDisabled('#capacity'));await shot(cs,'capacity-locked');
 });
});
