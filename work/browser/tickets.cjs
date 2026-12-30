// M06 All Tickets: list, ticket page, updates, takeover, questions, follow-ups, status and mobile use.
const {suite,assert,noOverflow,DESK}=require('./harness.cjs');
const stamp=Date.now().toString(36);
suite('tickets',async({signIn,check,shot})=>{
 const [boss,cs,peer,lead,store,phone]=await Promise.all([signIn('U1'),signIn('U2'),signIn('U3'),signIn('U5'),signIn('U6'),signIn('U2',{width:390,height:844})]);
 const go=async(p,id='',q='')=>{await p.goto(DESK+'/tickets'+(id&&'/'+id)+q);await p.waitForSelector(id?'.v7-context':'#ticket-search');};
 const text=(p,s='#main')=>p.locator(s).innerText(),submit=p=>p.click('#edit-form [type=submit]'),closed=p=>p.waitForSelector('#modal',{state:'hidden'});
 const toast=(p,t)=>p.waitForFunction(s=>document.querySelector('#toast.show')?.textContent.includes(s),t),has=(p,t)=>p.waitForFunction(s=>document.querySelector('#main')?.innerText.includes(s),t);
 const refused=(p,t)=>p.waitForFunction(s=>document.querySelector('#form-error')?.textContent.includes(s),t);
 // Two sample tickets; every step leaves them open and free, so the suite can be repeated on the same desk.
 const T='DEMO-803',O='DEMO-806';
 const free=async()=>{for(const p of [cs,peer])for(const id of [T,O]){await go(p,id);const b=p.locator('[data-act=claim]');if(await b.count()&&(await b.innerText())==='Stop working'){await b.click();await has(p,'Working now: Nobody');}}};
 await free();
 await check('list searches, filters by status, pages and clears',async()=>{
  await go(cs);await cs.waitForSelector('#main tbody tr');await shot(cs,'list');const rows=()=>cs.locator('#main tbody tr').count();assert.equal(await rows(),10);
  await cs.click('[data-act=next-page]');await has(cs,'Page 2 of');await cs.fill('#ticket-search','maya.demo@example.com');await cs.keyboard.press('Enter');await has(cs,'Page 1 of');assert((await text(cs,'tbody')).includes('Maya Rao'));
  await cs.click('[data-act=clear-filters]');await cs.selectOption('#ticket-status','Closed');await cs.waitForFunction(()=>[...document.querySelectorAll('tbody tr')].every(r=>r.innerText.includes('Closed')));
  await cs.reload();await cs.waitForSelector('tbody tr');assert.equal(await cs.inputValue('#ticket-status'),'Closed');await cs.click('[data-act=clear-filters]');await cs.waitForFunction(()=>document.querySelector('#ticket-status').value==='');
  await cs.fill('#ticket-search','nothing like this '+stamp);await cs.keyboard.press('Enter');await has(cs,'0 matching tickets');
 });
 await check('slow typing in the search keeps the words and the focus; Clear and Back empty it',async()=>{
  await go(cs);await cs.click('#ticket-search');for(const c of 'maya rao'){await cs.keyboard.type(c);await cs.waitForTimeout(400);}
  assert.deepEqual(await cs.evaluate(()=>[document.querySelector('#ticket-search').value,document.activeElement.id]),['maya rao','ticket-search']);assert((await text(cs,'tbody')).includes('Maya Rao'));
  await cs.click('[data-act=clear-filters]');await cs.waitForFunction(()=>document.querySelector('#ticket-search').value===''&&document.querySelector('.table-footer').innerText.includes('Page 1 of'));
  await cs.fill('#ticket-search','V7-RESOLVED');await cs.keyboard.press('Enter');await has(cs,'1 matching tickets');await cs.click('[data-nav=tickets]');await cs.waitForFunction(()=>document.querySelector('#ticket-search').value==='');
 });
 await check('Clear straight after typing empties the box; odd addresses get an answer',async()=>{
  await go(cs);await cs.focus('#ticket-search');await cs.keyboard.type('maya');await cs.click('[data-act=clear-filters]');await cs.waitForTimeout(700);assert.equal(await cs.inputValue('#ticket-search'),'');assert(!cs.url().includes('maya'));
  await cs.focus('#ticket-search');await cs.keyboard.type('maya');await cs.click('[data-nav=tickets]');await cs.waitForTimeout(700);assert.equal(await cs.inputValue('#ticket-search'),'');assert(!cs.url().includes('maya'));
  for(const path of ['tickets/..%2Fme','tickets/..%2Fcustomers','tickets/DEMO-800%2Fforms%2Fassign','tickets/DEMO-800%2F','tickets/%25','customers/..%2Fme']){await cs.goto(DESK+'/'+path);await cs.waitForSelector('[role=alert]');const seen=await text(cs);assert(/not found|Nothing was found/i.test(seen),path+': '+seen.slice(0,200));}
 });
 await check('each role sees only its own controls',async()=>{
  for(const p of [cs,lead,store])await go(p,T);
  const acts=p=>p.locator('#main [data-act]').evaluateAll(x=>new Set(x.map(e=>e.dataset.act)).size&&[...new Set(x.map(e=>e.dataset.act))]);
  const [a,b,c]=[await acts(cs),await acts(lead),await acts(store)];
  for(const act of ['claim','status','task-add','ticket-correction'])assert(a.includes(act)&&!c.includes(act),act);
  assert(b.includes('classify-ticket')&&!a.includes('classify-ticket')&&!c.includes('assign'));assert((await text(store)).includes('Your role controls which operational actions you may record.'));
 });
 await check('start working, then record an update once',async()=>{
  await go(cs,T);assert.equal(await cs.innerText('#note-form [type=submit]'),'Start work and save');await cs.click('[data-act=claim]');await has(cs,'Working now: Rithika');assert.equal(await cs.innerText('#note-form [type=submit]'),'Record update');
  await cs.fill('#note-text','Update '+stamp);await cs.locator('#note-form [type=submit]').dblclick();await toast(cs,'No message was sent by this portal');await has(cs,'Update '+stamp);
  assert.equal(await cs.locator('.event',{hasText:'Update '+stamp}).count(),1);assert.equal(await cs.inputValue('#note-text'),'');
 });
 await check('BR-14 an unfinished update survives reload and stays private',async()=>{
  await cs.fill('#note-text','Half written '+stamp);await cs.waitForTimeout(1200);await cs.reload();await cs.waitForFunction(s=>document.querySelector('#note-text')?.value===s,'Half written '+stamp);
  await go(peer,T);await peer.waitForSelector('#note-text:enabled');assert.equal(await peer.inputValue('#note-text'),'');
 });
 await check('BR-14 an update rewritten just before saving does not leave its older wording behind',async()=>{
  await go(cs,T);await cs.waitForSelector('#note-text:enabled');await cs.fill('#note-text','Older wording '+stamp);await cs.waitForTimeout(1200);await cs.fill('#note-text','Final wording '+stamp);await cs.click('#note-form [type=submit]');await toast(cs,'No message was sent');
  await cs.reload();await cs.waitForSelector('#note-text:enabled');assert.equal(await cs.inputValue('#note-text'),'');
 });
 await check('a lost reply is retried without a second entry',async()=>{
  const words='Dropped '+stamp;await cs.fill('#note-text',words);cs.expectDrop=true;let first=true;
  await cs.route('**/activity',async r=>{if(!first)return r.continue();first=false;await r.fetch();await r.abort();});
  await cs.click('#note-form [type=submit]');await cs.waitForFunction(()=>document.querySelector('#note-error').textContent);assert.equal(await cs.inputValue('#note-text'),words);
  await cs.click('#note-form [type=submit]');await toast(cs,'No message was sent');await cs.unroute('**/activity');cs.expectDrop=false;await cs.reload();await has(cs,words);assert.equal(await cs.locator('.event',{hasText:words}).count(),1);
 });
 await check('words typed while a save is running become the next update',async()=>{
  await cs.route('**/activity',async r=>{await new Promise(f=>{setTimeout(f,1200);});await r.continue();});
  await cs.fill('#note-text','First part '+stamp);await cs.click('#note-form [type=submit]');await cs.focus('#note-text');await cs.keyboard.press('End');await cs.keyboard.type(' late words '+stamp);await toast(cs,'No message was sent');
  await cs.unroute('**/activity');assert.equal(await cs.inputValue('#note-text'),'late words '+stamp);await cs.waitForTimeout(400);await cs.reload();await cs.waitForFunction(v=>document.querySelector('#note-text')?.value===v,'late words '+stamp);
  await cs.fill('#note-text','');await cs.reload();await cs.waitForSelector('#note-text:enabled');assert.equal(await cs.inputValue('#note-text'),'');
 });
 const lose=async(p,{delay=0}={})=>{let first=true;p.expectDrop=true;await p.route('**/activity',async r=>{if(!first)return r.continue();first=false;await r.fetch();if(delay)await new Promise(f=>{setTimeout(f,delay);});await r.abort().catch(()=>{});});};
 // An identical retry is answered as saved, a changed one as already saved. Either way the box empties and one entry exists.
 const emptied=p=>p.waitForFunction(()=>document.querySelector('#note-text').value==='');
 const calm=async p=>{await p.unroute('**/activity');await p.waitForTimeout(500);p.expectDrop=false;}; // the console can report the drop a moment after the page does
 const press=p=>p.click('#note-form [type=submit]'),count=(p,w)=>p.locator('.event p').evaluateAll((x,w)=>x.filter(e=>e.innerText===w).length,w),problem=p=>p.waitForFunction(()=>document.querySelector('#note-error').textContent);
 await check('a lost answer, then a page refresh, a reload or extra words: still one entry',async()=>{
  const w='Lost '+stamp;await cs.fill('#note-text',w);await lose(cs);await press(cs);await problem(cs);await cs.waitForResponse(r=>r.url().endsWith('/tickets/'+T),{timeout:25000});await cs.waitForTimeout(300);
  await press(cs);await emptied(cs);await has(cs,w);assert.equal(await count(cs,w),1);await calm(cs);
  const x='Reloaded '+stamp;await cs.fill('#note-text',x);await lose(cs);await press(cs);await problem(cs);await calm(cs);await cs.reload();await cs.waitForSelector('#note-text:enabled');assert.equal(await cs.inputValue('#note-text'),'');await has(cs,x);assert.equal(await count(cs,x),1);
  const y='Extended '+stamp;await cs.fill('#note-text',y);await lose(cs);await press(cs);await problem(cs);await calm(cs);await cs.fill('#note-text',y+' delta');await press(cs);await problem(cs);await cs.waitForFunction(()=>document.querySelector('#note-text').value==='delta');
  await press(cs);await cs.waitForFunction(()=>document.querySelector('#note-text').value==='');await has(cs,'delta');assert.equal(await count(cs,y),1);assert.equal(await count(cs,y+' delta'),0);
 });
 await check('leaving during a save and coming back early saves once; extra words survive a reload',async()=>{
  const slow=p=>p.route('**/activity',async r=>{await new Promise(f=>{setTimeout(f,1500);});await r.continue().catch(()=>{});}),w='Early '+stamp;
  await slow(cs);await cs.fill('#note-text',w);await cs.waitForTimeout(900);await press(cs);await cs.click('[data-nav=customers]');await cs.waitForSelector('#customer-search');await cs.goBack();await cs.waitForSelector('#note-text:enabled');await cs.waitForTimeout(2500);await cs.unroute('**/activity');
  if(await cs.inputValue('#note-text')){await press(cs);await emptied(cs);}await has(cs,w);assert.equal(await cs.inputValue('#note-text'),'');assert.equal(await count(cs,w),1);
  const x='Iota '+stamp;let arrived;const stored=new Promise(f=>{arrived=f;});await cs.fill('#note-text',x);await cs.route('**/activity',async r=>{await r.fetch();arrived();await new Promise(f=>{setTimeout(f,3000);});await r.abort().catch(()=>{});});cs.expectDrop=true;await press(cs);await cs.waitForTimeout(30);await cs.focus('#note-text');await cs.keyboard.press('End');await cs.keyboard.type(' kappa');await stored;await cs.reload();await calm(cs);
  await cs.waitForFunction(()=>document.querySelector('#note-text')?.value==='kappa');await has(cs,x);assert.equal(await count(cs,x),1);await cs.fill('#note-text','');await cs.waitForTimeout(900);
  // Leaving right after the press. The browser drops the pending store and, about once in ten times, still sends the update in that instant.
  // So every word is either still in the box or saved once: never lost, never both.
  const y='Unsent '+stamp;let left=false;cs.expectDrop=true;await cs.route('**/drafts/ticket/**',async r=>{if(r.request().method()==='PUT'&&!left){await r.fetch();await new Promise(f=>{setTimeout(f,3000);});return r.abort().catch(()=>{});}return r.continue().catch(()=>{});});
  await cs.fill('#note-text',y);await press(cs);await cs.waitForTimeout(300);left=true;await cs.reload();await cs.unroute('**/drafts/ticket/**');cs.expectDrop=false;
  await cs.waitForSelector('#note-text:enabled');const kept=()=>cs.evaluate(v=>[document.querySelector('#note-text')?.value===v?1:0,[...document.querySelectorAll('.event p')].filter(e=>e.innerText===v).length],y);await cs.waitForTimeout(500);const [inBox,saved]=await kept();assert.equal(inBox+saved,1,`in the box ${inBox}, saved ${saved}`);assert.equal(await cs.inputValue('#note-text'),inBox?y:'');await cs.fill('#note-text','');await cs.waitForTimeout(900);
 });
 await check('after a lost answer, only the saved words leave the box: failed store, other type, shorter text, second tab',async()=>{
  const box=()=>cs.inputValue('#note-text'),lost=async w=>{await cs.waitForSelector('#note-text:enabled');await cs.fill('#note-text',w);await lose(cs);await press(cs);await problem(cs);await calm(cs);},says=t=>cs.waitForFunction(t=>document.querySelector('#note-error').textContent.includes(t),t);
  await lost('Broken '+stamp);cs.expectDrop=true;await cs.route('**/drafts/ticket/*',r=>r.abort());await cs.fill('#note-text','Broken '+stamp+' extra words');await press(cs);await says('first part');assert.equal(await box(),'extra words');await cs.unroute('**/drafts/ticket/*');await cs.waitForTimeout(500);cs.expectDrop=false;await press(cs);await has(cs,'extra words');await cs.waitForFunction(()=>document.querySelector('#note-text').value==='');
  const w='Kind '+stamp;await lost(w);await cs.selectOption('#note-kind','Customer update sent');await cs.check('#sent-confirm');await press(cs);await says('already saved as Internal note');assert.equal(await box(),w);assert.equal(await cs.inputValue('#note-kind'),'Customer update sent');
  await cs.check('#sent-confirm');await press(cs);await cs.waitForFunction(()=>document.querySelector('#note-text').value==='');await cs.waitForFunction(w=>[...document.querySelectorAll('.event')].filter(e=>e.innerText.includes(w)).length===2,w);
  await lost('Called customer. No answer. '+stamp);await cs.fill('#note-text','Called customer.');await press(cs);await says('earlier version');assert.equal(await box(),'Called customer.');await cs.waitForTimeout(500);await cs.reload();await cs.waitForFunction(()=>document.querySelector('#note-text')?.value==='Called customer.');await cs.fill('#note-text','');await cs.waitForTimeout(1000);
  const two=await cs.context().newPage();two.setDefaultTimeout(8000);await cs.fill('#note-text','Twin '+stamp);await cs.waitForTimeout(1200);await go(two,T);await two.waitForFunction(v=>document.querySelector('#note-text')?.value===v,'Twin '+stamp);await press(two);await two.waitForFunction(()=>document.querySelector('#note-text').value==='');
  await two.fill('#note-text','Third '+stamp);await two.waitForTimeout(1200);await press(cs);await emptied(cs);await cs.waitForTimeout(600);await two.reload();await two.waitForFunction(v=>document.querySelector('#note-text')?.value===v,'Third '+stamp);await two.fill('#note-text','');await two.waitForTimeout(1000);await two.close();await go(cs,T);assert.equal(await count(cs,'Twin '+stamp),1);
 });
 await check('words added after coming back during a save survive a reload',async()=>{
  const w='Again '+stamp;await cs.waitForSelector('#note-text:enabled');await cs.route('**/activity',async r=>{await new Promise(f=>{setTimeout(f,3000);});await r.continue().catch(()=>{});});await cs.fill('#note-text',w);await press(cs);await cs.focus('#note-text');await cs.keyboard.press('End');await cs.keyboard.type(' aa');
  await cs.click('[data-nav=customers]');await cs.waitForSelector('#customer-search');await cs.goBack();await cs.waitForFunction(v=>document.querySelector('#note-text')?.value===v,w+' aa');await cs.focus('#note-text');await cs.keyboard.press('End');await cs.keyboard.type(' bb');
  await cs.waitForTimeout(3600);await cs.unroute('**/activity');await cs.reload();await cs.waitForFunction(()=>document.querySelector('#note-text')?.value==='aa bb');await has(cs,w);assert.equal(await count(cs,w),1);await cs.fill('#note-text','');await cs.waitForTimeout(1000);
 });
 await check('a page that failed recovers from the same menu item',async()=>{
  const p=await signIn('U2');await p.route('**/v1/tickets?*',r=>r.fulfill({json:{}}),{times:1});await p.goto(DESK+'/tickets?q=x').catch(()=>{});await p.waitForSelector('text=This page could not be shown');await p.click('[data-nav=tickets]');await p.waitForSelector('#ticket-search');await p.context().close();
 },{breaks:true});
 await check('an earlier time asks for a reason and a reference',async()=>{
  await cs.fill('#note-text','Earlier '+stamp);await cs.fill('#note-time','2026-01-05T10:00');await cs.waitForSelector('#earlier-warning:visible');await shot(cs,'earlier');
  await cs.click('#note-form [type=submit]');await cs.waitForFunction(()=>document.querySelector('#note-error').textContent);
  await cs.click('#keep-activity-time');await cs.selectOption('#earlier-reason',{index:1});await cs.fill('#earlier-reference','CALL-'+stamp);await cs.click('#note-form [type=submit]');await has(cs,'CALL-'+stamp);await cs.waitForFunction(()=>document.querySelector('#earlier-warning').hidden);assert(!(await cs.isVisible('#earlier-warning')));
 });
 await check('H03 request takeover, release, and the notice',async()=>{
  await go(peer,T);await peer.fill('#note-text','Mine '+stamp);await peer.click('#note-form [type=submit]');await peer.waitForSelector('text=Take over from Rithika?');await shot(peer,'takeover');
  await peer.click('[data-act=claim-confirm]');await toast(peer,'Handover recorded');await has(peer,'Brinda has requested takeover');assert.equal(await peer.inputValue('#note-text'),'Mine '+stamp);
  await cs.reload();await has(cs,'Brinda has requested takeover');await cs.click('[data-act=handover-accept]');await has(cs,'Working now: Brinda');await peer.reload();await has(peer,'Working now: Brinda');
  await peer.waitForFunction(s=>document.querySelector('#note-text').value===s,'Mine '+stamp);await peer.click('#note-form [type=submit]');await has(peer,'Internal note');await toast(peer,'No message was sent');
 });
 await check('supervisor transfer moves the work with a reason',async()=>{
  await go(lead,T);await lead.click('[data-act=claim]');await lead.click('#modal [data-act=handover-override]');await lead.waitForSelector('#successorId');await lead.selectOption('#successorId','U2');await submit(lead);await has(lead,'Working now: Rithika');
 });
 await check('someone else’s change must be read before an update is saved',async()=>{
  await go(cs,T);await cs.waitForSelector('#note-text:enabled');await cs.fill('#note-text','Before reading '+stamp);
  await go(peer,T);await peer.selectOption('#note-kind','Customer reply received');await peer.fill('#note-text','Thank you');await peer.click('#note-form [type=submit]');await toast(peer,'Reply recorded');
  await cs.click('#note-form [type=submit]');await cs.waitForSelector('#note-moved');await shot(cs,'moved');await cs.click('[data-act=note-reviewed]');await cs.click('#note-form [type=submit]');await has(cs,'Before reading '+stamp);
 });
 await check('a colleague’s change is still shown after one’s own dialog action',async()=>{
  await cs.fill('#note-text','Written before '+stamp);await go(peer,T);await peer.selectOption('#note-kind','Customer reply received');await peer.fill('#note-text','Thanks');await peer.click('#note-form [type=submit]');await toast(peer,'Reply recorded');
  await cs.click('[data-act=task-add]');await cs.waitForSelector('#follow-owner');assert((await text(cs,'#follow-owner')).includes(' · CS Executive'));await submit(cs);await toast(cs,'Follow-up added');await cs.waitForSelector('#note-moved');
  await cs.click('[data-act=note-reviewed]');await cs.click('#note-form [type=submit]');await has(cs,'Written before '+stamp);const settled=await cs.locator('[data-act=contact-courtesy]').first().getAttribute('data-arg');await cs.locator('[data-act=contact-courtesy]').first().click();await submit(cs);await closed(cs);await cs.waitForFunction(id=>!document.querySelector(`[data-act=contact-courtesy][data-arg="${id}"]`),settled);
 });
 await check('the customer reply needs an outcome from the current worker',async()=>{
  assert(!(await peer.locator('[data-act=contact-reviewed]').count()));await cs.locator('[data-act=contact-courtesy]').first().click();await submit(cs);await closed(cs);await cs.waitForFunction(()=>!document.querySelector('[data-act=contact-courtesy]'));
 });
 await check('D01 add three questions, answer two together, then the last',async()=>{
  const before=await cs.locator('.question-line').count();await cs.click('[data-act=questions-open]');await cs.waitForSelector('#q-editor');
  for(const name of (await cs.locator('.qe-quick button').allInnerTexts()).slice(0,3))await cs.locator('#q-editor').locator('.qe-quick button',{hasText:name}).first().click();
  await shot(cs,'questions');await submit(cs);await toast(cs,'Ticket status unchanged');await closed(cs);assert.equal(await cs.locator('.question-line').count(),before+3);
  await cs.click('[data-act=questions-answer]');await cs.waitForSelector('#edit-form [name=question]');for(const n of [0,1])await cs.locator('#edit-form [name=question]').nth(n).check();
  await cs.fill('#edit-form [name=answer]','One reply '+stamp);await cs.check('#edit-form [name=confirmed]');await submit(cs);await refused(cs,'reference');await shot(cs,'answer-several');
  await cs.locator('#manual-proof input[type=text], #manual-proof input:not([type])').first().fill('MAIL-'+stamp);await submit(cs);await closed(cs);await has(cs,'1 pending');
  await cs.locator('.question-line [data-act=task-complete]').click();await cs.fill('#edit-form [name=note]','Told them '+stamp);const ref=cs.locator('#edit-form [name=reference]');if(await ref.count())await ref.fill('MAIL2-'+stamp);await cs.check('#edit-form [name=actual]');await submit(cs);await closed(cs);await has(cs,'all answered');
 });
 await check('follow-up: add, change owner, remind, complete',async()=>{
  const ids=()=>cs.locator('tbody [data-act=task-open]').evaluateAll(x=>x.map(e=>e.dataset.arg)),had=await ids();
  await cs.click('[data-act=task-add]');await cs.waitForSelector('#follow-owner');await submit(cs);await toast(cs,'Follow-up added');await cs.waitForFunction(n=>document.querySelectorAll('tbody [data-act=task-open]').length>n,had.length);
  const mine=`tbody [data-act=task-open][data-arg="${(await ids()).find(x=>!had.includes(x))}"]`;await cs.click(mine);await cs.waitForSelector('text=Task history is recorded below.');await shot(cs,'task');
  await cs.click('[data-act=task-edit]');await cs.fill('#edit-form [name=dueAt]','2020-01-01T10:00');await cs.fill('#edit-form [name=reason]','Customer asked');await submit(cs);await cs.waitForFunction(()=>document.querySelector('#form-error').textContent);
  await cs.fill('#edit-form [name=dueAt]',await cs.evaluate(()=>new Date(Date.now()+30*36e5+5.5*36e5).toISOString().slice(0,16)));await submit(cs);await toast(cs,'previous deadline retained');
  await cs.click(mine);await cs.click('[data-act=task-snooze]');await toast(cs,'Reminder moved by 15 minutes');
  for(let n=await cs.locator('tbody [data-act=task-open]').count();n;n--){await cs.locator('tbody [data-act=task-open]').first().click();await cs.click('[data-act=task-complete]');await cs.fill('#edit-form [name=note]','Done '+stamp);await cs.check('#edit-form [name=actual]');await submit(cs);await closed(cs);await cs.waitForFunction(k=>document.querySelectorAll('tbody [data-act=task-open]').length<k,n);}
 });
 await check('H06 resolve, claim closure as someone else, then reopen',async()=>{
  await cs.click('[data-act=status]');await cs.selectOption('#status','Resolved');await cs.fill('#edit-form [name=note]','Agreed '+stamp);await submit(cs);await toast(cs,'Ticket status updated');
  await go(lead,T);await lead.click('[data-act=status]');await lead.waitForSelector('text=Prior resolution: Resolved: Agreed '+stamp);await lead.selectOption('#status','Closed');await lead.fill('#edit-form [name=note]','Checked');await submit(lead);await refused(lead,'closure');
  await lead.check('[name=takeClosure]');await lead.check('[name=confirmed]');await shot(lead,'close');await submit(lead);await toast(lead,'Ticket status updated');await has(lead,'Reopen this ticket using Change status');
  await lead.click('[data-act=status]');await lead.selectOption('#status','Open');await lead.fill('#edit-form [name=note]','Customer wrote again');await submit(lead);await has(lead,'Review reopened customer issue');
 });
 await check('classification: only a manager, with the history kept',async()=>{
  await lead.click('[data-act=classify-ticket]');await lead.waitForSelector('#class-main');const now=await lead.inputValue('#class-child'),other=await lead.locator('#class-child option').evaluateAll((x,now)=>x.map(o=>o.value).find(v=>v&&v!==now),now);
  if(other)await lead.selectOption('#class-child',other);else{const at=await lead.locator('#class-product').evaluate(x=>x.selectedIndex);await lead.selectOption('#class-product',{index:at===2?1:2});}
  await lead.fill('#edit-form [name=reason]','Customer explained '+stamp);await shot(lead,'classification');await submit(lead);await toast(lead,'Classification saved');await has(lead,'Customer explained '+stamp);
 });
 await check('MD-12 order correction is requested, not applied',async()=>{
  await go(cs,O);await cs.click('[data-act=ticket-correction]');await cs.fill('#edit-form [name=order]','UK-'+stamp);await cs.fill('#edit-form [name=reason]','Read from the packing slip');await submit(cs);await cs.waitForURL(/requests\/corrections/);
  await go(cs,O);assert(!(await text(cs,'.page-head')).includes('UK-'+stamp));
  await boss.goto(DESK+'/requests/corrections');for(const row=boss.locator('tr',{hasText:'Read from the packing slip'}).filter({hasNotText:/Rejected|Approved/});await row.count().catch(()=>0)||!(await boss.locator('tbody tr').count());){
   if(!await row.count()){await boss.waitForTimeout(100);continue;}
   const id=await row.first().locator('button').getAttribute('data-arg');await row.first().locator('button').click();await boss.selectOption('#result','Reject');await boss.fill('#note','Slip belongs to another parcel');await submit(boss);await closed(boss).catch(async()=>{throw Error('Decision refused: '+await boss.textContent('#form-error'));});await boss.waitForFunction(id=>[...document.querySelectorAll('tbody tr')].some(r=>r.innerText.includes(id)&&r.innerText.includes('Rejected')),id);}
 });
 await check('keyboard only: open a dialog, leave it, focus returns',async()=>{
  await go(cs,O);await cs.focus('[data-act=task-add]');await cs.keyboard.press('Enter');await cs.waitForSelector('#edit-form');await cs.keyboard.press('Escape');await closed(cs);assert.equal(await cs.evaluate(()=>document.activeElement.dataset.act),'task-add');
 });
 await check('search typed at the top while the next page loads is kept; opening a page empties it',async()=>{
  await cs.goto(DESK+'/customers');await cs.waitForSelector('#main tbody tr');await cs.route('**/static/Tickets*',async r=>{await new Promise(f=>{setTimeout(f,900);});await r.continue();});
  await cs.click('[data-nav=tickets]');await cs.fill('#global-search','DEMO-104');await cs.waitForSelector('#ticket-search');await cs.waitForSelector('.search-results [data-act=ticket]');assert.equal(await cs.inputValue('#global-search'),'DEMO-104');
  await cs.click('[data-nav=customers]');await cs.waitForSelector('#customer-search');await cs.waitForFunction(()=>document.querySelector('#global-search').value===''&&!document.querySelector('.search-results'));await cs.unroute('**/static/Tickets*');
 });
 await check('mobile: the list and ticket page fit, and dialogs are usable',async()=>{
  await go(phone);await noOverflow(phone);await shot(phone,'mobile-list');await go(phone,'DEMO-104');await noOverflow(phone);await phone.locator('#note-form').scrollIntoViewIfNeeded();await shot(phone,'mobile-ticket');
  await phone.locator('tbody [data-act=task-open]').first().click();await phone.waitForSelector('#modal .fact-list');await noOverflow(phone);await shot(phone,'mobile-task');
 });
 await free();
});
