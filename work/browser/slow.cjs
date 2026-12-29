// Shared behaviour on a slow or failing line: late answers, second presses, sign-out, the password check and alerts.
const {suite,assert,DESK}=require('./harness.cjs');
const stamp=Date.now().toString(36);
const STEP_UP={status:403,json:{error:{code:'step_up_required',message:'Confirm your password to continue with this change.'}}},DOWN={status:500,json:{}};
suite('slow',async({signIn,check,shot})=>{
 const wait=ms=>new Promise(r=>{setTimeout(r,ms);});
 const call=(p,m,u,b)=>p.evaluate(async([m,u,b])=>{const s=await(await fetch('/v1/session')).json();const r=await fetch('/v1'+u,{method:m,headers:{'content-type':'application/json','X-CSRF-Token':s.csrfToken,'Idempotency-Key':crypto.randomUUID()},body:b&&JSON.stringify(b)});if(!r.ok)throw Error(u+' '+r.status+' '+await r.text());return r.json().catch(()=>null);},[m,u,b]);
 // Holds the next matching request until `go()`; `go(answer)` replies with that answer instead of the server's.
 const hold=async(p,part,method)=>{let go,seen,used=false;const gate=new Promise(r=>{go=r;}),caught=new Promise(r=>{seen=r;});await p.route(u=>u.pathname.startsWith('/v1/')&&part.test(u.pathname),async r=>{if(used||r.request().method()!==method)return r.fallback();used=true;seen();const a=await gate;return (a?r.fulfill(a):r.continue()).catch(()=>{});});return {caught,go};};
 // Every message shown and every change sent, in order.
 const watch=async p=>{const first=!p.sent;p.sent=[];if(first)p.on('request',r=>{const u=new URL(r.url());if(r.method()!=='GET'&&!/alerts|drafts/.test(u.pathname))p.sent.push(u.pathname);});await p.evaluate(()=>{window.said=[];let last='';const f=()=>{const t=document.querySelector('#toast.show')?.textContent||'';if(t!==last){last=t;if(t)window.said.push(t);}requestAnimationFrame(f);};f();});};
 const said=(p,re)=>p.waitForFunction(s=>window.said.some(t=>new RegExp(s).test(t)),re.source);
 const isOpen=p=>p.evaluate(()=>!!document.querySelector('#modal')?.open);
 const shut=async p=>{await p.keyboard.press('Escape');await p.waitForFunction(()=>!document.querySelector('#modal').open);};
 const menu=async(p,to,ready)=>{await p.click(`[data-nav=${to}]`);await p.waitForSelector(ready);};
 const newQuery=async(p,who)=>{
  await p.goto(DESK+'/new?fresh=1');await p.waitForFunction(()=>document.querySelector('#intake-contact')?.value==='');await p.fill('#intake-contact',who+stamp+'@example.com');await p.click('[data-act=intake-add]');await p.fill('#modal [name=name]','Slow Person');await p.click('#modal [type=submit]');await p.waitForSelector('#new-form');await wait(400);
  await p.selectOption('#queryTypeId',{index:1});await p.selectOption('#mainCategoryId',{index:1});if(await p.isEnabled('#childCategoryId'))await p.selectOption('#childCategoryId',{index:1});await p.fill('#description','Where is it');
 };
 await check('New Query: a save that finishes after leaving stays out of the way',async()=>{
  const p=await signIn('U2');await newQuery(p,'left');await watch(p);const slow=await hold(p,/\/contacts$/,'POST');await p.click('button[value=open]');await slow.caught;await menu(p,'customers','[data-act=customer-add]');await p.click('[data-act=customer-add]');await p.fill('#modal [name=name]','Typed meanwhile');slow.go();await said(p,/created\./);await wait(500);
  assert.equal(new URL(p.url()).pathname,'/customers');assert.equal(await p.inputValue('#modal [name=name]'),'Typed meanwhile');await p.context().close();
 });
 await check('New Query: the history opened during a save does not cover the new ticket',async()=>{
  const p=await signIn('U3');await newQuery(p,'history');const slow=await hold(p,/\/contacts$/,'POST');await p.click('button[value=open]');await slow.caught;await p.click('[data-act=intake-history]');await p.waitForSelector('#modal[open]');slow.go();await p.waitForURL('**/tickets/**');await p.waitForSelector('#note-form');assert.equal(await isOpen(p),false);await p.context().close();
 });
 await check('New Query: Cancel linked ticket finishing late does not pull the person back',async()=>{
  const p=await signIn('U5');const t=await call(p,'GET','/tickets/DEMO-806');await p.goto(DESK+`/new?customer=${t.customerId}&linked=DEMO-806`);await p.waitForSelector('[data-act=intake-change]');await wait(900);const slow=await hold(p,/\/drafts\/contact\/new$/,'DELETE');await p.click('[data-act=intake-change]');await slow.caught;await menu(p,'customers','#customer-search');slow.go();await wait(900);assert.equal(new URL(p.url()).pathname,'/customers');await p.context().close();
 });
 await check('New Query: words typed while a save runs are never lost',async()=>{
  const p=await signIn('U5'),form='#new-form',field='#description';
  const back=async()=>{await menu(p,'new','#main h1');await p.waitForSelector(form);await wait(300);};
  const saving=async(value='open')=>{const h=await hold(p,/\/contacts$/,'POST');await p.click(`button[value=${value}]`);await h.caught;return h;};
  // A dialog in use stays, with its words. The new ticket is announced and New Query is ready for the next contact.
  await newQuery(p,'dialog');await watch(p);let slow=await saving();await p.click('.reminder-button');await p.waitForSelector('#modal [data-act=close]');const asked=await p.locator('#modal-title').innerText();slow.go();await said(p,/created\./);await wait(400);assert.equal(await isOpen(p),true);assert.equal(await p.locator('#modal-title').innerText(),asked);assert.equal(new URL(p.url()).pathname,'/new');await shut(p);await p.waitForSelector('#intake-contact');assert.equal(await p.inputValue('#intake-contact'),'');
  // Back to customer check is leaving: the next customer's address stays, whichever Save was pressed.
  for(const value of ['open','another']){await newQuery(p,'back'+value);await watch(p);slow=await saving(value);await p.click('[data-act=intake-change]');await p.fill('#intake-contact','next.person@example.com');slow.go();await said(p,/created\./);await wait(900);assert.equal(new URL(p.url()).pathname,'/new');assert.equal(await p.inputValue('#intake-contact'),'next.person@example.com');await menu(p,'customers','#customer-search');await menu(p,'new','#intake-contact');assert.equal(await p.inputValue('#intake-contact'),'next.person@example.com');}
  // Words added on the same page during the save.
  await newQuery(p,'same');await watch(p);slow=await saving();await p.fill(field,'Where is it, and one more thing');slow.go();await said(p,/created\. What you typed since is still here/);assert.equal(await p.inputValue(field),'Where is it, and one more thing');await wait(900);await menu(p,'customers','#customer-search');await back();assert.equal(await p.inputValue(field),'Where is it, and one more thing');
  await p.click('button[value=open]');await p.waitForSelector('[data-act=intake-open-saved]');
  // Left, came back and added words: they stay when the first save succeeds, and when it fails.
  for(const answer of [undefined,DOWN]){
   await newQuery(p,answer?'fails':'works');await watch(p);slow=await saving();await menu(p,'customers','#customer-search');await back();await p.fill(field,'Where is it, added later');await wait(1100);slow.go(answer);await said(p,answer?/may not have been saved/:/created\./);await wait(700);assert.equal(await p.inputValue(field),'Where is it, added later');await menu(p,'customers','#customer-search');await back();assert.equal(await p.inputValue(field),'Where is it, added later');
  }
  // Left, came back and began another customer: the failed first save does not bring its own entry back.
  await newQuery(p,'first');await watch(p);slow=await saving();await menu(p,'customers','#customer-search');await back();await p.click('[data-act=intake-change]');await p.fill('#intake-contact','maya.demo@example.com');await p.click('[data-act=intake-proceed]');await p.waitForSelector(form);await p.fill(field,'Second customer');await wait(1100);slow.go(DOWN);await said(p,/may not have been saved/);await wait(700);await menu(p,'customers','#customer-search');await back();assert.equal(await p.inputValue(field),'Second customer');assert.match(await p.locator('#main .welcome-note').innerText(),/Maya Rao/);
  await p.goto(DESK+'/new?fresh=1');await wait(1200);await p.context().close();
 },{breaks:true});
 await check('a save that fails after leaving the page is reported: ticket update and New Query',async()=>{
  const p=await signIn('U3');await p.goto(DESK+'/tickets/DEMO-803');const t=await call(p,'GET','/tickets/DEMO-803');if(t.worker!=='Brinda')await call(p,'POST','/tickets/DEMO-803/work',{version:t.version,start:true});await p.reload();await p.waitForSelector('#note-text:enabled');await watch(p);await p.fill('#note-text','Words '+stamp);
  let slow=await hold(p,/\/activity$/,'POST');await p.click('#note-form [type=submit]');await slow.caught;await menu(p,'customers','#customer-search');slow.go(DOWN);await said(p,/may not have been saved/);
  await p.goto(DESK+'/tickets/DEMO-803');await p.waitForFunction(w=>document.querySelector('#note-text')?.value===w,'Words '+stamp);await p.fill('#note-text','');await wait(1200); // leaves no draft behind
  await newQuery(p,'failed');await watch(p);slow=await hold(p,/\/contacts$/,'POST');await p.click('button[value=open]');await slow.caught;await menu(p,'customers','#customer-search');slow.go(DOWN);await said(p,/may not have been saved/);
  await menu(p,'new','#new-form');assert.equal(await p.inputValue('#description'),'Where is it');await p.context().close();
 },{breaks:true});
 await check('two staff changes waiting for the password: one answer saves both, and the check says which is waiting',async()=>{
  const p=await signIn('U1'),mails=['a','b'].map(x=>x+stamp+'@example.com');for(const email of mails)await call(p,'POST','/admin/users',{name:'Waiting '+email[0],email,scope:'All markets',status:'Invited',roles:['cs']});
  const find=async()=>(await call(p,'GET','/admin/users')).users.filter(u=>mails.includes(u.email)).sort((x,y)=>x.email<y.email?-1:1);const ids=(await find()).map(u=>u.id);
  const edit=async(id,name)=>{await p.click(`[data-act=user-edit][data-arg=${id}]`);await p.waitForSelector('#edit-form');await p.fill('#modal [name=name]',name);};
  const save=async id=>{const h=await hold(p,new RegExp(`/admin/users/${id}$`),'PUT');await p.click('#modal [type=submit]');await h.caught;return h;};
  for(const [round,order] of [['One',[0,1]],['Two',[1,0]]]){
   await p.goto(DESK+'/users');await p.waitForSelector('[data-act=user-edit]');await watch(p);await edit(ids[0],'First '+round);const h=[await save(ids[0])];await shut(p);await edit(ids[1],'Second '+round);h.push(await save(ids[1]));for(const n of order){h[n].go(STEP_UP);await wait(250);}
   await p.fill('#confirm-password','phoenix-local-only');await p.click('#password-check [type=submit]');await p.waitForFunction(()=>!document.querySelector('#modal').open);await wait(800);assert.deepEqual((await find()).map(u=>u.name),['First '+round,'Second '+round]);
  }
  await watch(p);await edit(ids[0],'Dropped');const h=await save(ids[0]);await shut(p);await edit(ids[1],'Typing now');h.go(STEP_UP);await p.waitForSelector('#password-check[open]');assert.match(await p.locator('#password-check').innerText(),/An earlier change to staff access/);await shot(p,'earlier-change');
  await p.locator('#password-check').getByRole('button',{name:'Cancel'}).click();await said(p,/last change was not saved/);assert.equal(await p.inputValue('#modal [name=name]'),'Typing now');assert.equal((await find())[0].name,'First Two');await p.context().close();
 });
 await check('nothing opens or stays over the sign-in page: slow dialog, slow sign-out, ended session',async()=>{
  const list='#main [data-act=task-open]',end=p=>p.evaluate(async()=>{const s=await(await fetch('/v1/session')).json();await fetch('/v1/session',{method:'DELETE',headers:{'X-CSRF-Token':s.csrfToken,'Idempotency-Key':crypto.randomUUID()}});});
  for(const how of ['late dialog','late sign-out','ended']){
   const p=await signIn('U2');await menu(p,'tasks',list);await wait(400);let slow;
   if(how==='late sign-out'){slow=await hold(p,/\/session$/,'DELETE');await p.click('[data-act=sign-out]');await slow.caught;await p.locator(list).first().click();await p.waitForSelector('#modal[open]');slow.go();}
   else{let go;const gate=new Promise(r=>{go=r;});let seen;const caught=new Promise(r=>{seen=r;});await p.route(u=>/\/v1\/tasks\/TASK/.test(u.pathname),async r=>{const reply=await r.fetch();seen();await gate;await r.fulfill({response:reply}).catch(()=>{});});await p.locator(list).first().click();await caught;if(how==='ended'){await end(p);await p.fill('#task-search','zz');}else await p.click('[data-act=sign-out]');await p.waitForSelector('#email');go();}
   await p.waitForSelector('#email');await wait(900);assert.equal(await isOpen(p),false,how);await p.context().close();
  }
 });
 await check('Keep reading closes the takeover dialog',async()=>{
  const mine=await signIn('U3'),t=await call(mine,'GET','/tickets/DEMO-803');if(t.worker!=='Brinda')await call(mine,'POST','/tickets/DEMO-803/work',{version:t.version,start:true});await mine.context().close();
  const p=await signIn('U2',{width:390,height:844});await p.goto(DESK+'/tickets/DEMO-803');await p.click('[data-act=claim]');await p.waitForSelector('#modal[open]');await p.click('#modal .modal-actions [data-act=close]');await p.waitForFunction(()=>!document.querySelector('#modal').open);await p.context().close();
 });
 await check('a second press during a save sends nothing more and says so, on every plain button',async()=>{
  const twice=async(p,button,part)=>{await watch(p);const slow=await hold(p,part,'POST');await button.click();await slow.caught;await button.click();await said(p,/Still saving/);slow.go();await wait(1200);assert.equal(p.sent.filter(x=>part.test(x)).length,1,String(part));assert.doesNotMatch(await p.evaluate(()=>window.said.at(-1)),/Still saving/);};
  let p=await signIn('U5');const f=await call(p,'GET','/tickets/DEMO-806/forms/followup');await call(p,'POST','/tickets/DEMO-806/follow-ups',{version:f.version,title:f.titles[0],ownerId:'U5',dueAt:new Date(Date.now()+30*60000+19800000).toISOString().slice(0,16)});await p.reload();await p.click('.reminder-button');await p.waitForSelector('#modal [data-act=task-snooze]');await twice(p,p.locator('#modal [data-act=task-snooze]').first(),/\/reminder$/);
  await p.goto(DESK+'/profile');await p.waitForSelector('[data-act=my-reset]');await twice(p,p.locator('[data-act=my-reset]'),/reset-request$/);await p.context().close();
  p=await signIn('U1');await p.goto(DESK+'/customers');await p.click('[data-act=import]');await p.waitForSelector('[data-act=import-publish]');await twice(p,p.locator('[data-act=import-publish]'),/\/customers\/import$/);
  await p.goto(DESK+'/customers/CUS-520');await p.click('[data-act=merge]');await p.waitForSelector('#modal [data-act=merge-separate]');await twice(p,p.locator('#modal [data-act=merge-separate]'),/keep-separate$/);
  const email='twice'+stamp+'@example.com';await call(p,'POST','/admin/users',{name:'Pressed twice',email,scope:'All markets',status:'Invited',roles:['cs']});await p.goto(DESK+'/users');await p.waitForSelector('[data-act=invite-reissue]');await twice(p,p.locator('[data-act=invite-reissue]').first(),/invitation$/);await p.context().close();
 });
 await check('an alert is used up only while somebody can see it: hidden tab, or sign-in cover',async()=>{
  const lead=await signIn('U5'),give=async()=>{const f=await call(lead,'GET','/tickets/DEMO-806/forms/followup');await call(lead,'POST','/tickets/DEMO-806/follow-ups',{version:f.version,title:f.titles[0],ownerId:'U3',dueAt:new Date(Date.now()+30*60000+19800000).toISOString().slice(0,16)});};
  const p=await signIn('U3',{away:true}),look=on=>p.evaluate(v=>{window.away=!v;document.dispatchEvent(new Event('visibilitychange',{bubbles:true}));},on),alert=()=>p.waitForFunction(()=>/follow-up alert/.test(document.querySelector('#toast.show')?.textContent||''));
  await look(true);await wait(7500);await give();await look(false);await look(true);await alert();await look(false);await wait(6000);assert.match(await p.locator('#toast').innerText(),/1 follow-up alert due/,'still waiting');await look(true);await wait(2600);await look(false);await wait(1500);await look(true);await wait(700);assert.equal(await p.locator('#toast.show').count(),0,'read once, not again after the tab was hidden');await p.reload();await wait(900);assert.equal(await p.evaluate(()=>Object.keys(sessionStorage).some(k=>k.startsWith('phoenix-alerts-'))),false,'read once');
  await p.goto(DESK+'/tickets/DEMO-803');await p.waitForSelector('[data-act=task-add]');await look(true);await wait(500);await p.click('[data-act=task-add]');await p.waitForSelector('#edit-form');await give();await look(false);await look(true);await alert();
  await p.evaluate(async()=>{const s=await(await fetch('/v1/session')).json();await fetch('/v1/session',{method:'DELETE',headers:{'X-CSRF-Token':s.csrfToken,'Idempotency-Key':crypto.randomUUID()}});});await p.click('#edit-form [type=submit]');await p.waitForSelector('#signed-out[open] #email');await wait(5500);
  await p.fill('#signed-out #email','brinda.demo@example.com');await p.fill('#signed-out #password','phoenix-local-only');await p.click('#signed-out [type=submit]');await p.waitForFunction(()=>!document.querySelector('#signed-out'));await alert();await p.context().close();await lead.context().close();
 });
 await check('Next pressed while a new filter loads does not skip its first page',async()=>{
  const p=await signIn('U2');
  for(const [path,select,value,next,part] of [['/tasks?view=Open&source=ticket','#task-source','','task-next',/\/tasks$/],['/tickets?open=1','#ticket-status','Resolved','next-page',/\/tickets$/]]){
   await p.goto(DESK+path);await p.waitForSelector('#main tbody tr');const slow=await hold(p,part,'GET');await p.selectOption(select,{value});await slow.caught;await p.click(`[data-act=${next}]`);slow.go();await wait(900);assert.match(await p.locator('#main').innerText(),/Page 1 of/,path);
  }
  await p.context().close();
 });
 await check('a stored entry that cannot be read is never replaced by a blank page',async()=>{
  const p=await signIn('U3');p.expectDrop=true;
  for(const [path,box,words] of [['/tickets/DEMO-803','#note-text','Kept update '+stamp],['/new?fresh=1','#intake-contact','kept.'+stamp+'@example.com']]){
   const store='**/v1/drafts/'+(path.startsWith('/new')?'contact':'ticket')+'/**',stored=p.waitForResponse(r=>/drafts/.test(r.url())&&r.request().method()==='PUT'&&r.request().postData().includes(words)).then(()=>'',e=>e);
   await p.goto(DESK+path);await p.waitForSelector(box+':not([disabled])');await p.fill(box,words);const lost=await stored;if(lost)throw lost;await p.route(store,r=>r.request().method()==='GET'?r.abort():r.continue());await p.reload();await p.waitForSelector('[data-draft=unread]');
   assert.equal(await p.locator(box+':not([disabled])').count(),0);await p.unroute(store);await p.waitForFunction(([b,w])=>document.querySelector(b)?.value===w,[box,words]);assert.equal(await p.locator('[data-draft=unread]').count(),0);await p.fill(box,'');await p.waitForTimeout(1000);
  }
  await p.context().close();
 },{breaks:true});
});
