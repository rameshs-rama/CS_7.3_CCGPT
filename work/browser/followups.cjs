// M08 Follow-ups in the real browser: list, exact search, reminders shown once, dialogs and small screens.
const {suite,assert,noOverflow,DESK}=require('./harness.cjs');
suite('followups',async({signIn,check,shot,browser})=>{
 const cs=await signIn('U2'),lead=await signIn('U5'),text=p=>p.locator('#main').innerText(),toast=(p,t)=>p.waitForFunction(t=>document.querySelector('#toast')?.textContent.includes(t),t);
 const go=async(p,q='')=>{await p.goto(DESK+'/tasks'+q);await p.waitForSelector('.table-footer');},total=p=>p.locator('.table-footer [role=status]').innerText().then(t=>+t.match(/\d+/)[0]);
 const settled=async(p,act)=>{const seen=p.waitForResponse(r=>/\/v1\/tasks\?/.test(r.url()));await act();await seen;await p.waitForTimeout(150);};
 const ids=p=>p.locator('[data-act=task-open]').evaluateAll(x=>x.map(e=>e.dataset.arg));
 const call=(p,method,path,body)=>p.evaluate(async([m,u,b])=>{const s=await(await fetch('/v1/session')).json();const r=await fetch('/v1'+u,{method:m,headers:{'content-type':'application/json','X-CSRF-Token':s.csrfToken,'Idempotency-Key':crypto.randomUUID()},body:b&&JSON.stringify(b)});return r.json();},[method,path,body]);
 await check('a due follow-up is announced once, not again after a reload or in a second tab',async()=>{
  await lead.waitForFunction(()=>/follow-up alerts? due/.test(document.querySelector('#toast')?.textContent));const said=await lead.locator('#toast').innerText();await lead.waitForTimeout(2500); // long enough to have read it
  await lead.reload();await lead.waitForSelector('.reminder-button');await lead.waitForTimeout(1500);assert.doesNotMatch(await lead.locator('#toast').innerText(),/alert/);
  const two=await lead.context().newPage();await two.goto(DESK);await two.waitForSelector('.reminder-button');await two.waitForTimeout(1500);assert.doesNotMatch(await two.locator('#toast').innerText(),/alert/);await two.close();return said;
 });
 await check('the menu opens the list; tabs, owner and type filter it',async()=>{
  await cs.click('[data-nav=tasks]');await cs.waitForSelector('#task-search');await cs.waitForSelector('.table-footer');assert.equal(await cs.locator('h1').innerText(),'Follow-ups');await shot(cs,'list');const all=await total(cs);
  for(const view of ['Mine','Overdue','Decisions','Rejected','History']){await settled(cs,()=>cs.click(`[data-act=task-view][data-arg="${view}"]`));assert.equal(await cs.getAttribute(`[data-act=task-view][data-arg="${view}"]`,'aria-pressed'),'true');}
  assert.match(await text(cs),/Completed/);await settled(cs,()=>cs.click('[data-act=task-view][data-arg=Open]'));assert.equal(await total(cs),all);
  await settled(cs,()=>cs.selectOption('#task-owner','U7'));const finance=await total(cs);assert(finance>0&&finance<all);assert.match(await text(cs),/Vijaykumar/);
  await settled(cs,()=>cs.selectOption('#task-source','refund'));assert(await total(cs)<=finance);
  await cs.click('[data-nav=customers]');await cs.waitForSelector('#customer-search');await cs.click('[data-nav=tasks]');await cs.waitForSelector('.table-footer');assert.equal(await cs.inputValue('#task-owner'),'U7');assert.equal(await cs.inputValue('#task-source'),'refund');
  await settled(cs,()=>cs.click('[data-act=task-view][data-arg=Mine]'));assert.equal(await cs.inputValue('#task-owner'),'');await settled(cs,()=>cs.click('[data-act=task-view][data-arg=Open]'));
 });
 await check('pages move and a new filter returns to the first page',async()=>{
  const first=await ids(cs);await settled(cs,()=>cs.click('[data-act=task-next]'));assert.notDeepEqual(await ids(cs),first);assert.match(await text(cs),/Page 2 of/);assert(await cs.isEnabled('[data-act=task-prev]'));
  await settled(cs,()=>cs.selectOption('#task-source','ticket'));assert.match(await text(cs),/Page 1 of/);await settled(cs,()=>cs.click('[data-act=task-view][data-arg=Open]'));
 });
 await check('typing an exact task lists it first and keeps the cursor',async()=>{
  await cs.focus('#task-search');for(const k of 'task-1')await cs.keyboard.type(k,{delay:60});await cs.waitForFunction(()=>document.querySelector('[data-act=task-open]')?.dataset.arg==='TASK-1');assert.equal(await cs.evaluate(()=>document.activeElement.id),'task-search');assert((await ids(cs)).length>1);
  await settled(cs,()=>cs.click('[data-act=task-view][data-arg=Open]'));assert.equal(await cs.inputValue('#task-search'),'');
 });
 await check('open, change owner and deadline: refused without a reason, then saved everywhere',async()=>{
  await call(cs,'POST','/tickets/DEMO-800/work',{version:(await call(cs,'GET','/tickets/DEMO-800')).version,start:true});
  await go(cs,'?view=Open&q=SAMPLE-DUE-SOON');await cs.click('[data-act=task-open]');await cs.waitForSelector('#modal[open]');const id=(await ids(cs))[0];assert.match(await cs.locator('#modal').innerText(),/Original deadline[\s\S]*Reminder time/);await shot(cs,'task');
  await cs.click('#modal [data-act=task-edit]');await cs.waitForSelector('#task-new-owner');await cs.selectOption('#task-new-owner','U3');await cs.fill('#modal [name=reason]','   ');await cs.click('#modal [type=submit]');await cs.waitForFunction(()=>/Record why/.test(document.querySelector('#modal')?.textContent));
  await cs.fill('#modal [name=reason]','Brinda knows this customer');await cs.click('#modal [type=submit]');await toast(cs,'Task updated everywhere');await cs.waitForFunction(()=>/Brinda/.test(document.querySelector('#main tbody').innerText));
  await cs.click(`[data-act=task-open][data-arg=${id}]`);await cs.waitForSelector('#modal[open]');assert.match(await cs.locator('#modal').innerText(),/Was: Rithika[\s\S]*Now: Brinda/);await cs.keyboard.press('Escape');
 });
 await check('reminders: snooze by 15 minutes, choose a time, deadline unchanged',async()=>{
  const label=()=>cs.locator('.reminder-button').innerText(),before=+(await label()).match(/\d+/)[0];assert(before>0);
  await cs.click('.reminder-button');await cs.waitForSelector('#modal[open] .queue-item');await shot(cs,'reminders');const due=await cs.locator('#modal .queue-item p').first().innerText(),id=await cs.locator('#modal [data-act=task-snooze]').first().getAttribute('data-arg');
  await cs.click(`#modal [data-act=task-snooze][data-arg=${id}]`);await toast(cs,'Reminder moved by 15 minutes');await cs.waitForFunction(n=>document.querySelector('.reminder-button').textContent.includes('('+n+')'),before-1);
  const t=await call(cs,'GET','/tasks/'+id);assert(due.includes('Task due'));assert(Date.parse(t.remindAt)>Date.now());
  const fin=await signIn('U3');await fin.click('.reminder-button');await fin.waitForSelector('#modal [data-act=task-snooze-custom]');const other=await fin.locator('#modal [data-act=task-snooze-custom]').first().getAttribute('data-arg'),was=(await call(fin,'GET','/tasks/'+other)).dueAt;
  await fin.locator('#modal [data-act=task-snooze-custom]').first().click();await fin.waitForSelector('#modal [name=at]');await fin.fill('#modal [name=at]','2020-01-01T10:00');await fin.click('#modal [type=submit]');await fin.waitForFunction(()=>/future/i.test(document.querySelector('#modal')?.textContent));
  await fin.fill('#modal [name=at]','2030-01-01T10:00');await fin.click('#modal [type=submit]');await toast(fin,'Reminder changed; deadline retained.');const now=await call(fin,'GET','/tasks/'+other);assert.equal(now.dueAt,was);assert.equal(now.remindAt,'2030-01-01T04:30:00.000Z');await fin.context().close();
 });
 await check('a manager sees team overdue work in the button and panel',async()=>{
  await lead.waitForFunction(()=>/Team overdue \(\d+\)/.test(document.querySelector('.reminder-button').textContent));await lead.click('.reminder-button');await lead.waitForSelector('#modal[open]');assert.match(await lead.locator('#modal').innerText(),/Manager attention · \d+ overdue follow-ups/);
  await lead.locator('#modal [data-act=task-open]').first().click();await lead.waitForFunction(()=>/Follow-up · TASK/.test(document.querySelector('#modal').innerText));await lead.keyboard.press('Escape');
 });
 await check('one dialog replacing another keeps the keyboard in it; Escape returns to the button',async()=>{
  const at=()=>lead.evaluate(()=>(document.activeElement.dataset.act||document.activeElement.id)+'|'+!!document.activeElement.closest('#modal'));await lead.focus('.reminder-button');await lead.keyboard.press('Enter');await lead.waitForSelector('#modal [data-act=task-open]');await lead.focus('#modal [data-act=task-open]');await lead.keyboard.press('Enter');
  await lead.waitForFunction(()=>/Follow-up · TASK/.test(document.querySelector('#modal').innerText));assert.equal(await at(),'modal-title|true');await lead.focus('#modal [data-act=task-edit]');await lead.keyboard.press('Enter');await lead.waitForSelector('#task-new-owner');assert.equal(await at(),'modal-title|true');
  await lead.keyboard.press('Escape');assert.match(await lead.evaluate(()=>document.activeElement.className),/reminder-button/);
 });
 await check('Escape in the same moment a dialog changes closes it for good',async()=>{
  for(let i=0;i<5;i++){
   await lead.focus('.reminder-button');await lead.keyboard.press('Enter');await lead.waitForSelector('#modal [data-act=task-open]');
   await lead.evaluate(()=>new Promise(go=>{const title=()=>document.querySelector('#modal-title')?.textContent,was=title(),look=new MutationObserver(()=>{if(title()!==was){look.disconnect();document.querySelector('#modal').close();go();}});look.observe(document.querySelector('#modal'),{childList:true,subtree:true,characterData:true});document.querySelector('#modal [data-act=task-open]').click();}));
   await lead.waitForTimeout(300);assert.equal(await lead.locator('#modal[open]').count(),0,'the closed dialog came back');
  }
 });
 await check('a dialog opened straight after closing another is never empty',async()=>{
  for(let i=0;i<15;i++){await lead.focus('.reminder-button');await lead.keyboard.press('Enter');await lead.waitForFunction(()=>document.querySelector('#modal[open]'));await lead.waitForTimeout(20*(i%4));assert.match(await lead.locator('#modal').innerText(),/My reminders/);await lead.keyboard.press('Escape');}
  await lead.waitForFunction(()=>!document.querySelector('#modal').open);
 });
 await check('the answer to a save and a new alert can both be read, for their full time',async()=>{
  const p=await signIn('U3');const now=await call(p,'GET','/tickets/DEMO-803');if(now.worker!=='Brinda')await call(p,'POST','/tickets/DEMO-803/work',{version:now.version,start:true});
  await p.goto(DESK+'/tickets/DEMO-803');await p.waitForSelector('[data-act=task-add]');await p.waitForTimeout(5500);
  await p.evaluate(()=>{window.said=[];const look=()=>{const t=document.querySelector('#toast.show')?.textContent||'',last=window.said.at(-1);if(!last||t!==last.t){if(last)last.for=performance.now()-last.from;window.said.push({t,from:performance.now()});}requestAnimationFrame(look);};look();});
  await p.click('[data-act=task-add]');await p.waitForSelector('#edit-form');const soon=new Date(Date.now()+30*60000+19800000).toISOString().slice(0,16);for(const s of await p.locator('#edit-form select').all()){const v=await s.locator('option').evaluateAll(x=>x.map(o=>o.value));if(v.includes('U3'))await s.selectOption('U3');else if(!await s.inputValue())await s.selectOption(v.find(Boolean));}
  await p.locator('#edit-form [type=datetime-local]').fill(soon);await p.click('#edit-form [type=submit]');await p.waitForFunction(()=>window.said.some(x=>/alert/.test(x.t)&&x.for),null,{timeout:15000});
  const heard=(await p.evaluate(()=>window.said)).filter(x=>x.t);assert.equal(heard.length,2,JSON.stringify(heard));assert.doesNotMatch(heard[0].t,/alert/);assert(heard.every(x=>x.for>4000),JSON.stringify(heard));await p.context().close();
 });
 await check('a desk opened in a hidden tab announces as soon as it is looked at',async()=>{
  const f=await signIn('U4',{away:true});
  await f.waitForTimeout(2000);assert.doesNotMatch(await f.locator('#toast').innerText(),/alert/);await f.evaluate(()=>{window.away=false;document.dispatchEvent(new Event('visibilitychange'));});await toast(f,'follow-up alert');await f.context().close();
 });
 await check('a tap on a ticket straight after typing keeps the search',async()=>{
  const p=await signIn('U2',{width:390,height:844,touch:true});await go(p,'?view=Open');await p.focus('#task-search');await p.keyboard.type('refund');await p.locator('#main tbody [data-act=ticket]').first().tap();await p.waitForURL('**/tickets/**');
  await p.evaluate(()=>document.querySelector('[data-nav=tasks]').click());await p.waitForSelector('#task-search');await p.waitForSelector('.table-footer');assert.equal(await p.inputValue('#task-search'),'refund');
  await p.goBack();await p.waitForURL('**/tickets/**');await p.goBack();await p.waitForSelector('#task-search');assert.equal(await p.inputValue('#task-search'),'refund');await p.context().close();
 });
 await check('typing and then tapping Next at once keeps the search, on both lists',async()=>{
  for(const [path,box,next] of [['/tasks?view=Open','#task-search','task-next'],['/tickets','#ticket-search','next-page']]){
   const p=await signIn('U2',{width:390,height:844,touch:true});await p.goto(DESK+path);await p.waitForSelector('#main tbody tr');await p.focus(box);await p.keyboard.type('maya');await p.locator(`[data-act=${next}]`).tap();await p.waitForFunction(()=>new URLSearchParams(location.search).get('q')==='maya');await p.waitForTimeout(600);
   assert.equal(await p.inputValue(box),'maya');assert.match(await text(p),/Page 1 of/);await p.context().close();
  }
 });
 // A slow line: `hold` keeps the next matching request until it is let go, optionally failing it.
 const hold=async(p,part,method)=>{let go;const gate=new Promise(r=>{go=r;});let seen;const caught=new Promise(r=>{seen=r;});await p.route(u=>u.pathname.startsWith('/v1/')&&u.pathname.includes(part),async r=>{if(r.request().method()!==method)return r.fallback();seen();const fail=await gate;return fail?r.fulfill({status:500,contentType:'application/json',body:'{}'}):r.continue();},{times:1});return {caught,go};};
 const rows=async p=>{return p.locator('#main [data-act=task-open]').evaluateAll(x=>x.map(e=>e.dataset.arg));};
 // Follow-ups this person may change now: nobody else is working on the ticket.
 const free=async p=>{const found=[];for(const id of await rows(p)){const t=await call(p,'GET','/tasks/'+id);if(t.mayEdit&&t.ticketId&&!(await call(p,'GET','/tickets/'+t.ticketId)).worker)found.push(id);}return found;};
 const editor=async(p,id)=>{await p.click(`#main [data-act=task-open][data-arg=${id}]`);await p.waitForSelector('#modal [data-act=task-edit]');await p.click('#modal [data-act=task-edit]');await p.waitForSelector('#task-new-owner');};
 await check('a slow save never closes the next form, and a failed one is reported',async()=>{
  const p=await signIn('U5');await go(p,'?view=Open&source=ticket');const [a,b]=await free(p);assert(b,'two follow-ups to edit');
  for(const fail of [false,true]){
   await editor(p,a);await p.fill('#modal [name=reason]','First change');const slow=await hold(p,`/tasks/${a}/changes`,'POST');await p.click('#modal [type=submit]');await slow.caught;await p.keyboard.press('Escape');await p.waitForFunction(()=>!document.querySelector('#modal').open);
   await editor(p,b);await p.fill('#modal [name=reason]','Words that must stay');slow.go(fail);await toast(p,fail?'Your last change may not have been saved.':'Task updated everywhere');assert.equal(await p.inputValue('#modal [name=reason]'),'Words that must stay');await p.keyboard.press('Escape');await p.waitForFunction(()=>!document.querySelector('#modal').open);
  }
  await p.context().close();
 },{breaks:true});
 await check('a dialog that arrives late never replaces the one in use, or opens on another page',async()=>{
  const p=await signIn('U5');await go(p,'?view=Open&source=ticket');const [a,b]=await free(p);
  let slow=await hold(p,'/tasks/'+a,'GET');await p.click(`#main [data-act=task-open][data-arg=${a}]`);await slow.caught;await editor(p,b);await p.fill('#modal [name=reason]','Still typing');slow.go();await p.waitForTimeout(700);assert.equal(await p.inputValue('#modal [name=reason]'),'Still typing');await p.keyboard.press('Escape');await p.waitForFunction(()=>!document.querySelector('#modal').open);
  slow=await hold(p,'/tasks/'+a,'GET');await p.click(`#main [data-act=task-open][data-arg=${a}]`);await slow.caught;await p.click('[data-nav=customers]');await p.waitForSelector('#customer-search');slow.go();await p.waitForTimeout(700);assert.equal(await p.evaluate(()=>document.querySelector('#modal').open),false);await p.context().close();
 });
 await check('an alert waiting behind a save message survives a reload and signing out, for that person only',async()=>{
  const p=await signIn('U3');await p.waitForTimeout(6000);const now=await call(p,'GET','/tickets/DEMO-803');if(now.worker!=='Brinda')await call(p,'POST','/tickets/DEMO-803/work',{version:now.version,start:true});
  const add=async()=>{await p.goto(DESK+'/tickets/DEMO-803');await p.waitForSelector('[data-act=task-add]');await p.waitForTimeout(400);const claimed=p.waitForResponse(async r=>r.url().endsWith('/reminders/alerts')&&(await r.json()).alerts>0);await p.click('[data-act=task-add]');await p.waitForSelector('#edit-form');await p.locator('#edit-form [type=datetime-local]').fill(new Date(Date.now()+30*60000+19800000).toISOString().slice(0,16));if((await p.locator('#follow-owner option').evaluateAll(x=>x.map(o=>o.value))).includes('U3'))await p.selectOption('#follow-owner','U3');await p.click('#edit-form [type=submit]');await claimed;};
  await add();await p.reload();await toast(p,'1 follow-up alert due');await p.waitForTimeout(2600);await p.reload();await p.waitForSelector('.reminder-button');await p.waitForTimeout(1200);assert.doesNotMatch(await p.locator('#toast').innerText(),/alert/);
  await add();await p.getByRole('button',{name:'Sign out'}).click();await p.waitForSelector('#email');const enter=async who=>{await p.fill('#email',who+'.demo@example.com');await p.fill('#password','phoenix-local-only');await p.click('button[type=submit]');await p.waitForSelector('.reminder-button');};
  await enter('logistics');await p.waitForTimeout(1500);assert.doesNotMatch(await p.locator('#toast').innerText(),/alert/);await p.getByRole('button',{name:'Sign out'}).click();await p.waitForSelector('#email');await enter('brinda');await toast(p,'1 follow-up alert due');await p.context().close();
 });
 await check('Missed in period states its dates; a wrong period is explained',async()=>{
  await go(cs,'?view=Missed+in+period');assert.match(await text(cs),/First missed deadline: \d{4}-\d\d-\d\d to \d{4}-\d\d-\d\d · All owners/);
  await cs.goto(DESK+'/tasks?view=Missed+in+period&from=2026-12-20&to=2026-12-01');await cs.waitForSelector('[role=alert]');assert.match(await text(cs),/valid period/);await go(cs,'?view=Open');
 });
 await check('without read access there is no list, search or reminder button',async()=>{
  const dev=await signIn('U-DEVELOPER');assert.equal(await dev.locator('.reminder-button').count(),0);assert.equal(await dev.locator('[data-nav=tasks]').count(),0);await dev.goto(DESK+'/tasks');await dev.waitForSelector('h2:text-is("Permission needed")');assert.match(await text(dev),/not available for your current role/);await dev.context().close();
 });
 await check('small screens: 390 and 320 px, list and reminder panel',async()=>{
  for(const width of [390,320]){const p=await signIn('U5',{width,height:844});await go(p);await noOverflow(p);await shot(p,'list-'+width);await p.click('.reminder-button');await p.waitForSelector('#modal[open]');await noOverflow(p);await shot(p,'reminders-'+width);await p.keyboard.press('Escape');assert.equal(await p.evaluate(()=>document.activeElement.className.includes('reminder-button')),true);await p.context().close();}
 });
 await check('keyboard alone: tabs, search and a task dialog',async()=>{
  await go(cs);await cs.focus('[data-act=task-view][data-arg=Mine]');await settled(cs,()=>cs.keyboard.press('Enter'));await cs.keyboard.press('Tab');await cs.keyboard.press('Tab');
  await cs.focus('[data-act=task-open]');await cs.keyboard.press('Enter');await cs.waitForSelector('#modal[open]');await cs.keyboard.press('Escape');await cs.waitForFunction(()=>!document.querySelector('#modal')?.open);
 });
 assert(browser);
});
