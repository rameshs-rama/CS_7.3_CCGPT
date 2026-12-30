// M05 New Query on the real sign-in: lookup, history, one contact with all its questions, drafts, evidence.
const {suite,assert,noOverflow,DESK,DEMO}=require('./harness.cjs');
const stamp=Date.now().toString(36);
const MAYA='maya.demo@example.com';
suite('new-query',async({signIn,open,check,shot})=>{
 const text=(p,s='#main')=>p.locator(s).innerText();
 const toast=(p,t)=>p.waitForFunction(s=>document.querySelector('#toast.show')?.textContent.includes(s),t);
 const refused=(p,re)=>p.waitForFunction(s=>new RegExp(s).test(document.querySelector('#new-error')?.textContent||''),re);
 const fresh=async p=>{await p.goto(DESK+'/new?fresh=1');await p.waitForSelector('#intake-contact');await p.waitForFunction(()=>document.querySelector('#intake-contact').value==='');};
 const start=async(p,who=MAYA)=>{await fresh(p);await p.fill('#intake-contact',who);await p.click('[data-act=intake-proceed]');await p.waitForSelector('#new-form');};
 const quick=(p,name)=>p.locator('.qe-quick button',{hasText:name}).click();
 const answer=(p,n)=>p.locator(`[data-q-row="${n}"] [data-q-action=answer]`).click();
 const row=(p,n)=>p.locator(`[data-q-row="${n}"]`);
 const saved=async p=>{await p.waitForURL('**/tickets/**');return p.url().split('/').pop();};
 const save=(p,mode='open')=>p.click(`#new-form button[value=${mode}]`);
 // Each check has its own account or page state, so they can run side by side. A draft belongs to an account.
 const lane=async list=>{for(const [label,fn] of list)await check(label,fn);};
 await Promise.all([
 lane([['lookup: a pasted email shows the history before anything is created',async()=>{
   const p=await signIn('U2');await fresh(p);await p.click('[data-nav=customers]');await p.click('[data-nav=new]');await p.waitForSelector('#intake-contact');await p.fill('#intake-contact','  MAYA.DEMO@Example.com ');await p.waitForSelector('text=This customer already has');
   assert(/already has \d+ past tickets · \d+ open/.test(await text(p,'#lookup-results')));await shot(p,'history');
   await p.click('[data-act=intake-history]');await p.waitForSelector('#modal[open] >> text=tickets across the CS team');await p.click('#modal [data-act=close].primary');await p.waitForSelector('#modal',{state:'hidden'});
   await p.fill('#intake-contact','07700 900001');await p.waitForSelector('#lookup-results .callout');await p.selectOption('#intake-phone-code','44');await p.waitForSelector('#lookup-results >> text=Maya Rao');
  }],
  ['one contact, four questions: three answered now, one follow-up, saved as one ticket',async()=>{
   const p=await signIn('U2');await start(p);await p.selectOption('#channel','Call');await quick(p,'Available sizes');assert((await text(p,'.selection-note')).includes('Enquiry > Product > Available sizes'));
   for(const t of ['Available models','Cartridge compatibility','Post-treatment options'])await quick(p,t);
   for(const n of [0,1,2])await answer(p,n);await p.waitForSelector('text=4 questions · 3 answered · 1 for follow-up');assert.equal(await p.locator('#manual-proof').count(),0);await shot(p,'four-questions');
   await p.fill('#order','UK-'+stamp);await save(p);await toast(p,'created');const id=await saved(p);
   await p.goto(DESK+'/customers/CUS-104');await p.waitForSelector('text='+id);const line=await p.locator('tr',{hasText:id}).innerText();assert(line.includes('4 questions · 1 pending'),line);
   await p.goto(DESK+'/new');await p.waitForSelector('#intake-contact');assert.equal(await p.inputValue('#intake-contact'),'','The saved draft was not cleared');
  }],
  ['unsaved work waits for its owner after leaving, reloading and signing in elsewhere; a colleague never sees it',async()=>{
   const p=await signIn('U2');await start(p);await p.selectOption('#channel','Call');await quick(p,'Available sizes');await p.fill('#order','PRIVATE-'+stamp);await p.fill('#description','Counter space');await p.click('[data-nav=customers]');await p.waitForSelector('#customer-search');
   await p.click('[data-nav=new]');await p.waitForSelector('#new-form');assert.equal(await p.inputValue('#order'),'PRIVATE-'+stamp);
   const q=await signIn('U2');await q.goto(DESK+'/new');await q.waitForSelector('#new-form');assert.equal(await q.inputValue('#description'),'Counter space');assert((await text(q,'.qe')).includes('Available sizes'));
   const o=await signIn('U1');await o.goto(DESK+'/new');await o.waitForSelector('#intake-contact');assert(!(await o.content()).includes('PRIVATE-'+stamp));
   await q.click('[data-act=intake-change]');await q.waitForSelector('#intake-contact');await q.click('[data-act=intake-proceed]');await q.waitForSelector('#new-form');assert.equal(await q.inputValue('#order'),'PRIVATE-'+stamp,'Checking the same customer again lost the entries');
  }],
  ['D04 a household sharing one address: choose the person; changing person clears order and questions',async()=>{
   const p=await signIn('U2');await fresh(p);await p.fill('#intake-contact','household.demo@example.com');await p.waitForSelector('text=customers share this contact');await shot(p,'shared-contact');
   await p.locator('[data-act=intake-select]').first().click();await p.click('[data-act=intake-proceed]');await p.waitForSelector('#new-form');await p.fill('#order','HART-1');await p.selectOption('#channel','Call');await quick(p,'Available sizes');
   await p.click('[data-act=intake-change]');await p.click('[data-act=intake-choose]');await p.locator('[data-act=intake-select]').nth(1).click();await toast(p,'Previous order and questions cleared');await p.click('[data-act=intake-proceed]');await p.waitForSelector('#new-form');
   assert.equal(await p.inputValue('#order'),'');assert(!(await text(p,'.qe-row')).includes('Available sizes'));
  }]]),
 lane([['an email answer needs its reply reference; the refusal keeps every entry',async()=>{
   const p=await signIn('U3');await start(p);assert.equal(await p.inputValue('#channel'),'Email');await quick(p,'Available sizes');await answer(p,0);await p.waitForSelector('#manual-proof');await p.fill('#order','KEEP-1');await save(p);await refused(p,'reference');assert.equal(await p.inputValue('#order'),'KEEP-1');await shot(p,'evidence-refused');
   await p.fill('#answerTime','2024-01-05T10:00');await p.waitForSelector('text=Reply time is earlier than this ticket.');await p.click('text=Record earlier contact');await p.fill('#answerRef','MAIL-'+stamp);await save(p);assert(await p.evaluate(()=>document.activeElement.matches('[name=historicalReason]:invalid')),'Saving without a reason did not stop at the reason');
   await p.click('text=Correct date');assert.equal(await p.locator('text=Reply time is earlier').count(),0);await save(p);await saved(p);
  }],
  ['a repeated question asks first: keep one, or keep it as a separate question',async()=>{
   const p=await signIn('U3');await start(p);await p.selectOption('#channel','Call');await quick(p,'Available sizes');await quick(p,'Available sizes');await p.waitForSelector('text=Available sizes is already listed.');await shot(p,'repeat');await save(p);await refused(p,'Choose Keep one');
   await p.click('[data-q-action=keepSingle]');assert.equal(await p.locator('.qe-row').count(),1);await quick(p,'Available sizes');await p.click('[data-q-action=confirmRepeat]');assert.equal(await p.locator('.qe-row').count(),2);
   await quick(p,'Available models');await row(p,2).locator('[data-q-action=edit]').click();await row(p,2).locator('[data-q-field=childCategoryId]').selectOption({label:'Available sizes'});await p.waitForSelector('text=repeats the same topic and product');await save(p);await refused(p,'Check the repeated question');
   await p.click('[data-q-action=confirmExisting]');await save(p);await saved(p);
  }],
  ['topic search by keyboard, products per question, notes and Mark all answered',async()=>{
   const p=await signIn('U3');await start(p);await p.selectOption('#channel','Call');await p.focus('[data-q-field=search]');await p.keyboard.type('available siz');await p.waitForSelector('.qe-results button');await p.keyboard.press('Enter');assert.equal(await p.evaluate(()=>document.activeElement.dataset.qAction),'answer');
   await p.selectOption('#productId',{index:1});const product=await p.locator('#productId option:checked').innerText();await p.waitForSelector('[data-q-row="0"] >> text=Products (1)');if(await p.isDisabled('#capacity'))assert.notEqual(await p.inputValue('#capacity'),'Not applicable');
   await p.click('[data-q-action=add]');await p.keyboard.type('cartridge');await p.waitForSelector('[data-q-row="1"] .qe-results button');await p.keyboard.press('Escape');assert.equal(await row(p,1).locator('[data-q-field=search]').inputValue(),'');await p.keyboard.type('cartridge compat');await p.keyboard.press('ArrowDown');await p.keyboard.press('Enter');
   await row(p,1).locator('[data-q-action=productToggle]').click();await row(p,1).locator('[data-q-field=product]').first().check();await row(p,1).locator('[data-q-field=product]').nth(1).check();await p.waitForSelector('[data-q-row="1"] >> text=Products (2)');
   await row(p,1).locator('[data-q-action=noteToggle]').click();await p.keyboard.type('Asked about both sizes');await p.click('[data-q-action=answerAll]');await p.waitForSelector('text=2 questions · 2 answered · 0 for follow-up');await shot(p,'products-notes');assert(product);await save(p,'another');await toast(p,'created.');await p.waitForSelector('#intake-contact');assert.equal(await p.inputValue('#intake-contact'),'');
  }],
  ['a new contact: add the customer once and continue; a double click saves one ticket',async()=>{
   const p=await signIn('U3'),mail=`intake.${stamp}@example.com`;await fresh(p);await p.fill('#intake-contact',mail);await p.waitForSelector('text=No matching customer found.');await p.click('[data-act=intake-add]');assert.equal(await p.inputValue('#edit-form [name=email]'),mail);
   await p.fill('#edit-form [name=name]','Intake Person');await p.click('#edit-form [type=submit]');await p.waitForSelector('#new-form');assert((await text(p,'.welcome-note')).includes('0 past tickets'));await p.selectOption('#channel','Call');await quick(p,'Available sizes');
   await p.locator('#new-form button[value=open]').dblclick();const id=await saved(p);await p.click('[data-nav=customers]');await p.fill('#customer-search',mail);await p.waitForSelector('text=1 tickets');assert(id);
  }]]),
 lane([['unsure of the topic, overdue contact and owner choice',async()=>{
   const p=await signIn('U4');await start(p);await p.selectOption('#channel','Call');await p.selectOption('#queryTypeId',{index:1});assert(await p.isDisabled('#childCategoryId'));await p.selectOption('#mainCategoryId','__review');await p.waitForSelector('text=A supervisor must still classify this ticket');
   await p.fill('#received','2026-01-05T10:00');await p.waitForSelector('#intake-deadline >> text=Already overdue');await shot(p,'overdue');assert((await p.locator('[data-q-field=ownerId] option').count())>=6);await save(p);await toast(p,'Already overdue. Follow-up owners alerted.');await saved(p);
   await p.waitForTimeout(100);
  }],
  ['D05 the past ticket opens and Back to New Query keeps the entries',async()=>{
   const p=await signIn('U4');await start(p);await p.fill('#order','RETURN-1');await p.click('[data-act=intake-history]');await p.waitForSelector('#modal[open]');await p.locator('#modal [data-act=intake-review]').first().click();await p.waitForURL('**/tickets/**');
   await p.click('[data-nav=new]');await p.waitForSelector('#new-form');assert.equal(await p.inputValue('#order'),'RETURN-1');
   await p.route('**/v1/drafts/**',async r=>{if(r.request().method()==='PUT')await new Promise(f=>setTimeout(f,700));await r.continue();});await p.fill('#order','RETURN-2');await p.click('[data-nav=customers]');await p.click('[data-nav=new]');await p.waitForSelector('#new-form');assert.equal(await p.inputValue('#order'),'RETURN-2','A quick return opened the older entry');await p.unroute('**/v1/drafts/**');
   let n=0;await p.route('**/v1/drafts/**',async r=>{if(r.request().method()==='PUT'&&!n++)await new Promise(f=>setTimeout(f,6000));await r.continue();});await p.fill('#order','RETURN-3');await p.click('[data-nav=customers]');await p.click('[data-nav=new]');await p.waitForSelector('#new-form');assert.equal(await p.inputValue('#order'),'RETURN-3','A slow store showed the older entry');
   n=0;await p.fill('#order','RETURN-4');await p.waitForTimeout(800);await p.selectOption('#channel','Call');await quick(p,'Available sizes');await save(p);await saved(p);await p.waitForTimeout(3500);await p.reload();await p.click('[data-nav=new]');await p.waitForSelector('#intake-contact');assert.equal(await p.inputValue('#intake-contact'),'','A late store brought the saved entry back');
  }],
  ['the connection drops while saving: entries stay and the retry saves one ticket',async()=>{
   const p=await signIn('U4');await start(p);await p.selectOption('#channel','Call');await quick(p,'Available sizes');await p.fill('#order','DROP-'+stamp);
   p.expectDrop=true;await p.route(/\/v1\/contacts(\?|$)/,async r=>{await r.fetch();await r.abort();},{times:1});await save(p);await refused(p,'could not be reached');assert.equal(await p.inputValue('#order'),'DROP-'+stamp);await save(p);await saved(p);
   await p.fill('#global-search','DROP-'+stamp);await p.waitForSelector('.search-results [data-act=ticket]');assert.equal(await p.locator('.search-results [data-act=ticket]').count(),1);
  }],
  ['Logistics and Finance cannot use New Query',async()=>{
   for(const id of ['U6','U7']){const p=await signIn(id);await p.goto(DESK+'/new');await p.waitForSelector('text=not available for your current role');}
  }]]),
 lane([390,320].map(width=>[`narrow ${width}px: lookup, form, topics and evidence fit`,async()=>{
   const p=await signIn('U5',{width,height:844});await fresh(p);await p.fill('#intake-contact',MAYA);await p.waitForSelector('[data-act=intake-proceed]');await noOverflow(p);await shot(p,'lookup-'+width);await p.click('[data-act=intake-proceed]');await p.waitForSelector('#new-form');
   await quick(p,'Available sizes');await answer(p,0);await p.click('[data-q-action=add]');await p.fill('[data-q-row="1"] [data-q-field=search]','product');await p.waitForSelector('.qe-results button');await noOverflow(p);await shot(p,'form-'+width);
  }])),
 ]);
 // The same accounts again, once their drafts above are finished.
 await Promise.all([
 lane([['received keeps the first time shown: after a refresh, and in an entry resumed days later',async()=>{
   const p=await signIn('U2');await start(p);await p.selectOption('#channel','Call');await quick(p,'Available sizes');const first=await p.inputValue('#received'),due=await p.inputValue('[data-q-field=dueAt]');
   // The server's clock moves on while the entry waits.
   const later=(v,h)=>new Date(Date.parse(v+'Z')+h*3600000).toISOString().slice(0,16);
   await p.route('**/v1/intake/*',async r=>{const reply=await r.fetch(),body=await reply.json();body.choices.now=later(body.choices.now,96);body.choices.dueAt=later(body.choices.dueAt,96);await r.fulfill({response:reply,json:body});});
   await p.evaluate(()=>{document.dispatchEvent(new Event('visibilitychange'));window.dispatchEvent(new Event('visibilitychange'));});await p.waitForTimeout(400);assert.equal(await p.inputValue('#received'),first);
   await p.waitForTimeout(700);await p.reload();await p.waitForSelector('#new-form');assert.equal(await p.inputValue('#received'),first);assert.equal(await p.inputValue('[data-q-field=dueAt]'),due);await p.waitForSelector('#intake-deadline >> text=Already overdue');await shot(p,'resumed-overdue');
  }],
  ['a slow save never brings the entry back, and entries typed just before leaving are kept',async()=>{
   const p=await signIn('U2');await start(p);await p.selectOption('#channel','Call');await quick(p,'Available sizes');await p.fill('#order','SLOW-'+stamp);
   await p.route(/\/v1\/contacts(\?|$)/,async r=>{await new Promise(f=>setTimeout(f,1500));await r.continue();},{times:1});await save(p);await saved(p);await p.waitForTimeout(900);await p.click('[data-nav=new]');await p.waitForSelector('#intake-contact');assert.equal(await p.inputValue('#intake-contact'),'');
   await start(p);await p.selectOption('#channel','Call');await quick(p,'Available sizes');await p.waitForTimeout(900);p.expectDrop=true;await p.route('**/v1/drafts/**',r=>r.request().method()==='PUT'?new Promise(()=>{}):r.continue(),{times:1});await p.fill('#order','HUNG-'+stamp);await p.waitForTimeout(800);await save(p);await saved(p);
   await start(p);await p.waitForTimeout(900);await p.fill('#order','LAST-'+stamp);await p.reload();await p.waitForSelector('#new-form');assert.equal(await p.inputValue('#order'),'LAST-'+stamp);
  }],
  ['a lost reply, then a change: the saved ticket is named, even after a reload, and no second one appears unasked',async()=>{
   const p=await signIn('U2'),order='LOST-'+stamp;await start(p);await p.selectOption('#channel','Call');await quick(p,'Available sizes');await p.fill('#order',order);
   p.expectDrop=true;await p.route(/\/v1\/contacts(\?|$)/,async r=>{await r.fetch();await r.abort();},{times:1});await save(p);await refused(p,'could not be reached');await p.fill('#description','One more detail');
   for(let i=0;i<2;i++){await save(p);await refused(p,'already saved as');}
   await p.waitForTimeout(900);await p.reload();await p.waitForSelector('#new-form');await save(p);await refused(p,'already saved as');await shot(p,'already-saved');
   const count=async()=>{await p.fill('#global-search','');await p.fill('#global-search',order);await p.waitForSelector('.search-results [data-act=ticket]');const n=await p.locator('.search-results [data-act=ticket]').count();await p.fill('#global-search','');return n;};
   assert.equal(await count(),1);await p.click('[data-act=intake-save-separate]');await saved(p);await p.waitForTimeout(300);assert.equal(await count(),2);
   await start(p);await p.selectOption('#channel','Call');await quick(p,'Available sizes');await p.route(/\/v1\/contacts(\?|$)/,async r=>{await r.fetch();await r.abort();},{times:1});await save(p);await refused(p,'could not be reached');await p.fill('#order','X');await save(p);await refused(p,'already saved as');
   const id=(await p.textContent('#new-error')).match(/as (\S+)\. /)[1];await p.click('[data-act=intake-open-saved]');assert.equal(await saved(p),id);await start(p);await p.selectOption('#channel','Call');await quick(p,'Available sizes');await p.route(/\/v1\/contacts(\?|$)/,async r=>{await r.fetch();await r.abort();},{times:1});await save(p);await refused(p,'could not be reached');await p.waitForTimeout(900);await save(p);await saved(p);await p.click('[data-nav=new]');await p.waitForSelector('#intake-contact');assert.equal(await p.inputValue('#intake-contact'),'');
  }]]),
 lane([['a product and a topic archived mid-form can be replaced and saved',async()=>{
   const p=await signIn('U3');await start(p);await p.selectOption('#channel','Call');await quick(p,'Available sizes');await p.selectOption('#productId',{index:1});const gone=await p.inputValue('#productId');
   await quick(p,'Available models');await row(p,1).locator('[data-q-action=productToggle]').click();await row(p,1).locator(`[data-q-field=product][value="${gone}"]`).check();await p.waitForTimeout(900);
   await p.route('**/v1/intake/*',async r=>{const reply=await r.fetch(),body=await reply.json(),c=body.choices;c.products=c.products.filter(x=>x.id!==gone);c.categories=c.categories.filter(x=>x.name!=='Available models');await r.fulfill({response:reply,json:body});});
   await p.reload();await p.waitForSelector('#new-form');assert.equal(await p.inputValue('#productId'),'');assert((await row(p,0).innerText()).includes('+ Products'));
   await row(p,1).locator('[data-q-field=search]').fill('cartridge compat');await p.keyboard.press('Enter');await row(p,1).locator('[data-q-action=productToggle]').click();await row(p,1).locator('text=No longer available').click();assert((await row(p,1).innerText()).includes('+ Products'));await shot(p,'archived-replaced');await save(p);await saved(p);
  }],
  ['a year typed as 0026 and a draft that cannot be stored are both explained',async()=>{
   const p=await signIn('U3');await start(p);await p.selectOption('#channel','Call');await quick(p,'Available sizes');await p.fill('#received','0026-12-29T10:00');await save(p);assert(await p.evaluate(()=>document.activeElement.matches('#received:invalid')));
   p.expectDrop=true;await p.fill('#received','2026-12-28T10:00');await p.route('**/v1/drafts/**',r=>r.request().method()==='PUT'?r.abort():r.continue(),{times:1});await p.fill('#description','a');await p.waitForSelector('#draft-unkept >> text=not being stored');await p.fill('#description','ab');await p.waitForSelector('#draft-unkept',{state:'detached'});
  }],
  ['demo: switching profile mid-entry leaves it with its writer',async()=>{
   if(!process.env.PHOENIX_DEMO)return 'not run: no demo desk given';
   for(const wait of [0,300,600]){
    const p=await open(DEMO),as=async id=>{const o=await p.locator(`#demo-user option[value="${id}"]`).count();assert(o,'No profile '+id);await p.selectOption('#demo-user',id);await p.waitForTimeout(1200);};
    await p.waitForSelector('.nav-item',{state:'attached'});await as('U2');await p.goto(DEMO+'/new?fresh=1');await p.fill('#intake-contact',MAYA);await p.click('[data-act=intake-proceed]');await p.waitForSelector('#new-form');await p.waitForTimeout(900);
    const mine='MINE-'+wait+stamp;await p.fill('#order',mine);await p.waitForTimeout(wait);await as('U3');await p.click('[data-nav=new]');await p.waitForTimeout(500);assert(!(await p.content()).includes(mine));
    assert.notEqual(await p.evaluate(async()=>(await(await fetch('/v1/drafts/contact/new')).json()).body?.order),mine);
    await as('U2');await p.click('[data-nav=new]');await p.waitForSelector('#new-form');assert.equal(await p.inputValue('#order'),mine);await p.context().close();
   }
  }]]),
 ]);
});
