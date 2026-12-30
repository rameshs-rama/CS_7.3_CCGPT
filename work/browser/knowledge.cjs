// M11 Knowledge Base: articles, publishing, reply drafts from question to queued email, changed guidance, roles and small screens.
const {suite,assert,noOverflow,DESK}=require('./harness.cjs');
suite('knowledge',async({signIn,check,shot})=>{
 const [admin,cs,uk,dev]=await Promise.all([signIn('U1'),signIn('U2'),signIn('U4'),signIn('U-DEVELOPER')]);
 const SIZE='KB-V7-DIMENSIONS',text=(p,s='#main')=>p.locator(s).innerText();
 const has=(p,t,s='#modal')=>p.waitForFunction(([t,s])=>document.querySelector(s)?.innerText.includes(t),[t,s]);
 const toast=(p,t)=>p.waitForFunction(s=>document.querySelector('#toast.show')?.textContent.includes(s),t);
 const refused=(p,t,s='#form-error')=>p.waitForFunction(([t,s])=>document.querySelector(s)?.textContent.includes(t),[t,s]);
 const save=p=>p.click('#edit-form [type=submit]'),titled=(p,t)=>p.waitForFunction(t=>document.querySelector('#modal[open] #modal-title')?.textContent.includes(t),t);
 const shut=p=>p.click('#modal .modal-head [data-act=close]');
 const page=async p=>{await p.goto(DESK+'/knowledge');await p.waitForSelector('tr[data-article]');};
 const rows=p=>p.locator('tr[data-article]').evaluateAll(r=>r.map(x=>x.dataset.article));
 const article=async(p,id)=>{await page(p);await p.click(`tr[data-article="${id}"] [data-act=ai-kb-view].small`);await p.waitForSelector('#modal .timeline');};
 const edit=async(p,id,values)=>{await article(p,id);await p.click('#modal [data-act=ai-kb-edit]');await p.waitForSelector('#edit-form #body');for(const [k,v] of Object.entries(values))await p.fill('#'+k,v);await save(p);await titled(p,values.title||'');await p.waitForSelector('#modal .timeline');};
 const publish=async p=>{await p.click('#modal [data-act=ai-kb-publish]');await p.check('#edit-form [type=checkbox]');await save(p);await p.waitForSelector('#modal .timeline');};
 // One sample email, claimed, classified with the suggestions and read. Each run of a scenario is its own ticket.
 const enquiry=async(p,scenario='8 L filter dimensions',{capture=true}={})=>{
  await p.goto(DESK+'/inbox');await p.click('[data-act=v7-sample]');await p.waitForSelector('#scenario');
  await p.selectOption('#scenario',await p.locator('#scenario option').evaluateAll((o,t)=>o.find(x=>x.textContent.includes(t)||x.value.includes(t)).value,scenario));await p.selectOption('#mailboxId','uk');await save(p);await p.waitForURL('**/tickets/*');
  const id=p.url().split('/').pop();await p.click('[data-act=claim]');await p.waitForFunction(()=>document.querySelector('[data-act=claim]')?.textContent==='Stop working');
  if(capture){await p.click('[data-act=questions-open]');await p.waitForSelector('#q-editor .qe-row');await save(p);await toast(p,'Ticket status unchanged');}
  await mail(p);await p.click('[data-act=v7-email-reviewed]');await toast(p,'marked reviewed');return id;
 };
 const mail=async p=>{await p.click('#main [data-act=v7-conversation]');await p.waitForSelector('#v7-reply-form');};
 const generate=async p=>{await p.click('#main [data-act=ai-draft]');await p.waitForSelector('#edit-form #language');await save(p);await p.waitForSelector('#ai-draft-text');await p.waitForFunction(()=>!document.querySelector('#ai-review-note').readOnly);return (await p.locator('#modal [data-act=ai-source-view]').first().getAttribute('data-arg').catch(()=>''))?.split('|')[0];};
 const approve=async p=>{await p.click('#ai-approve');await p.waitForSelector('#ai-use');},use=async p=>{await p.click('#ai-use');await p.waitForSelector('#v7-reply-form');await p.waitForFunction(()=>document.querySelector('#v7-reply').value.length>0);};
 let ticket='';

 await check('the list says what is published, what is only a draft, and what has expired',async()=>{
  await page(admin);const seen=await text(admin);for(const t of ['Synthetic knowledge · no model calls','not verified Phoenix policies','Published v1','Approved source expired; review required','Approved source within its review period'])assert(seen.includes(t),t);await shot(admin,'knowledge');
  const all=await rows(admin);await admin.selectOption('#kb-state','Draft');await admin.waitForFunction(n=>document.querySelectorAll('tr[data-article]').length<n,all.length);await admin.selectOption('#kb-state','All');
  await admin.fill('#kb-search','nothing like it');await admin.waitForSelector('td.empty');await admin.fill('#kb-search','');await admin.waitForFunction(n=>document.querySelectorAll('tr[data-article]').length===n,all.length);
 });
 await check('the guide starts from a sample email',async()=>{
  await page(cs);await cs.click('[data-act=ai-guide]');await titled(cs,'Try the AI draft journey');await cs.click('#modal [data-act=v7-sample]');await cs.waitForSelector('#scenario');await shut(cs);
 });
 await check('C22 an edit waits as a draft beside the published answer until a publisher releases it',async()=>{
  await edit(cs,SIZE,{title:'8 litre dimensions',body:'Corrected guidance.\nSecond line.'});const seen=await text(cs,'#modal');assert(seen.includes('Corrected guidance.')&&seen.includes('Published version 1')&&seen.includes('No measured dimensions'),seen);
  assert.equal(await cs.locator('#modal [data-act=ai-kb-publish],#modal [data-act=ai-kb-archive]').count(),0);
  await article(admin,SIZE);await admin.click('#modal [data-act=ai-kb-publish]');await admin.waitForSelector('#edit-form');await shot(admin,'publish');await save(admin);assert(await admin.locator('#edit-form').isVisible());await admin.check('#edit-form [type=checkbox]');await save(admin);await has(admin,'Published version 3');
 });
 await check('C22 a second editor with an old form is told to open the latest version',async()=>{
  await article(admin,SIZE);await admin.click('#modal [data-act=ai-kb-edit]');await admin.waitForSelector('#body');await edit(cs,SIZE,{title:'Changed first'});await admin.fill('#title','Changed late');await save(admin);await refused(admin,'changed');assert.equal(await admin.inputValue('#title'),'Changed late');await shut(admin);
  await article(admin,SIZE);await publish(admin);
 });
 await check('removing a category or product asks before guidance reaches more customers',async()=>{
  await article(admin,SIZE);await admin.click('#modal [data-act=ai-kb-edit]');await admin.waitForSelector('#productId');assert.equal(await admin.inputValue('#productId'),'SKU-1');assert.equal(await admin.locator('#kb-wider').count(),0);await admin.selectOption('#productId','');await admin.waitForSelector('#kb-wider');await save(admin);await refused(admin,'wider scope');await shot(admin,'wider');
  await admin.selectOption('#productId','SKU-1');await admin.waitForSelector('#kb-wider',{state:'detached'});await shut(admin);
 });
 await check('C37 a French article is invisible to a UK manager and found with its accents',async()=>{
  await page(admin);await admin.click('[data-act=ai-kb-edit].primary');await admin.waitForSelector('#edit-form #body');await admin.fill('#title','Contrôle 73');await admin.selectOption('#storeId','fr');await admin.selectOption('#edit-form #language','French');await admin.fill('#body','Mesurez l’étagère.');await save(admin);await titled(admin,'Contrôle 73');await publish(admin);await has(admin,'Published version 2');await shut(admin);
  await page(cs);await cs.fill('#kb-search','CONTRÔLE');await cs.waitForFunction(()=>document.querySelectorAll('tr[data-article]').length===1);await cs.fill('#kb-search','');
  await page(uk);assert(!(await uk.locator('#kb-market option').evaluateAll(o=>o.map(x=>x.value))).some(v=>v==='fr'||v==='us'));await uk.fill('#kb-search','contrôle');await uk.waitForSelector('td.empty');await uk.fill('#kb-search','');
 });
 await check('M02.03 an email proposes its questions; staff can change or remove each one',async()=>{
  ticket=await enquiry(cs,'Four product questions',{capture:false});await shut(cs).catch(()=>{});await cs.click('[data-act=questions-open]');await has(cs,'Suggested from this email');assert.equal(await cs.locator('.qe-row').count(),4);await shot(cs,'suggested');
  await cs.locator('.qe-row').nth(3).locator('button',{hasText:'Remove'}).click();await save(cs);await toast(cs,'Ticket status unchanged');await cs.click('[data-act=questions-open]');await cs.waitForSelector('.qe-row');assert.equal(await cs.locator('.qe-row').count(),1);assert(!(await text(cs,'#modal')).includes('Suggested'));await shut(cs);
 });
 await check('C21 a draft goes from question to queued reply, and every step waits for a person',async()=>{
  ticket=await enquiry(cs);const id=await generate(cs);assert(/AI-DRAFT/.test(id));const words=await cs.inputValue('#ai-draft-text');assert(!words.includes('Corrected guidance'),'internal guidance stays internal');await shot(cs,'draft');
  await cs.click('#modal [data-act=ai-source-view]');await has(cs,'Corrected guidance');await cs.click('#modal [data-act=ai-draft-view]');await cs.waitForSelector('#ai-approve:enabled');
  await cs.fill('#ai-draft-text',words+'\nRithika');await cs.fill('#ai-review-note','Signed');await cs.waitForTimeout(900);await shut(cs);await cs.reload();await cs.click('#main [data-act=ai-draft]');await cs.click('#modal [data-act=ai-draft-view]');await cs.waitForFunction(()=>document.querySelector('#ai-draft-text')?.value.endsWith('Rithika')&&document.querySelector('#ai-review-note').value==='Signed');
  await approve(cs);await use(cs);await toast(cs,'Nothing was sent');assert((await cs.inputValue('#v7-reply')).endsWith('Rithika'));assert((await text(cs,'#v7-reply-form')).includes('linked draft '+id));await cs.locator('#v7-reply-form').scrollIntoViewIfNeeded();await shot(cs,'in-reply');
  await cs.fill('#v7-reply','It is 24 cm wide.');await cs.check('#v7-final-confirm');await cs.click('#v7-reply-form [type=submit]');await cs.click('#modal [data-arg$="|accepted"]');await toast(cs,'No actual email sent');
  await mail(cs);await cs.click('.v7-message details summary');const told=await text(cs,'.v7-thread');for(const t of ['AI-assisted demo · human reviewed',id,'Human edited before approval','Final reply was edited after approval','KB-V7-DIMENSIONS v'])assert(told.includes(t),t+' in '+told);assert((await text(cs,'#v7-reply-form')).includes('Human-composed reply'));assert.equal(await cs.inputValue('#v7-reply'),'');await shot(cs,'evidence');await shut(cs);
 });
 await check('C21 guidance changed after approval stops the reply; a new human reply goes on',async()=>{
  ticket=await enquiry(cs);await generate(cs);await approve(cs);await use(cs);
  await edit(admin,SIZE,{title:'Changed again'});await publish(admin);await has(admin,'Changed again');
  await cs.check('#v7-final-confirm');await cs.click('#v7-reply-form [type=submit]');await refused(cs,'Published guidance changed','#v7-reply-error');assert((await cs.inputValue('#v7-reply')).length>0);
  await shut(cs);await mail(cs);await cs.click('[data-act=v7-human-reply]');await toast(cs,'empty human reply');await has(cs,'Human-composed reply','#v7-reply-form');assert.equal(await cs.inputValue('#v7-reply'),'');
  await cs.fill('#v7-reply','I will measure it today.');await cs.check('#v7-final-confirm');await cs.click('#v7-reply-form [type=submit]');await cs.waitForSelector('[data-arg$="|accepted"]');await cs.click('#modal [data-arg$="|accepted"]');await toast(cs,'No actual email sent');
 });
 await check('two windows on one reply: words typed in the other one are never stored under the AI label',async()=>{
  const id=await enquiry(cs),two=await cs.context().newPage();await two.goto(DESK+'/tickets/'+id);await two.click('#main [data-act=v7-conversation]');await two.waitForSelector('#v7-reply:not([readonly])');
  await cs.click('#main [data-act=ai-draft]');await cs.waitForSelector('#edit-form #language');await save(cs);await cs.waitForSelector('#ai-approve:enabled');await cs.click('#ai-approve');await cs.click('#ai-use');await has(cs,'linked draft AI-DRAFT');const placed=await cs.inputValue('#v7-reply');
  await two.fill('#v7-reply','My own answer: 24 cm.');await two.waitForSelector('[data-draft=replaced]');await two.check('#v7-final-confirm');await two.click('#v7-reply-form [type=submit]');await refused(two,'Reopen the conversation','#v7-reply-error');assert(!(await two.innerText('#v7-reply-error')).includes('Your words are kept'));
  await two.reload();await two.click('#main [data-act=v7-conversation]');await two.waitForFunction(t=>document.querySelector('#v7-reply')?.value===t,placed);await two.close();
 });
 await check('an unsaved article text survives Escape and is given up only on purpose',async()=>{
  await article(admin,SIZE);await admin.click('#modal [data-act=ai-kb-edit]');await admin.waitForSelector('#edit-form #body');const was=await admin.inputValue('#body');await admin.fill('#body','A long text nobody wants to type twice');await admin.keyboard.press('Escape');await admin.waitForSelector('#modal:not([open])',{state:'attached'});
  await admin.click(`tr[data-article="${SIZE}"] [data-act=ai-kb-edit]`);await admin.waitForSelector('#kb-held');assert.equal(await admin.inputValue('#body'),'A long text nobody wants to type twice');await admin.click('#kb-held button');await admin.waitForSelector('#kb-held',{state:'detached'});assert.equal(await admin.inputValue('#body'),was);await shut(admin);
 });
 await check('words already in the reply box are announced before a draft replaces them',async()=>{
  ticket=await enquiry(cs);await mail(cs);await cs.fill('#v7-reply','My own words');await cs.click('#v7-reply-form [data-act=ai-draft]');await cs.waitForSelector('#edit-form #language');await save(cs);await cs.waitForSelector('#ai-approve:enabled');await approve(cs);await cs.waitForSelector('#ai-replaces');await use(cs);assert(!(await cs.inputValue('#v7-reply')).includes('My own words'));await shut(cs);
 });
 await check('MD-06 a report of harm becomes a handoff that nobody can approve as a reply',async()=>{
  ticket=await enquiry(cs,'afety',{capture:false}).catch(async()=>{throw Error('no safety sample: '+(await cs.locator('#scenario option').allInnerTexts()).join('; '));});await generate(cs);await has(cs,'Human handling required');assert.equal(await cs.locator('#ai-approve').count(),0);assert.equal(await cs.getAttribute('#ai-draft-text','readonly'),'');await shot(cs,'handoff');
  await cs.click('#ai-reject');await refused(cs,'who is handling','#ai-draft-error');await cs.fill('#ai-review-note','Divya calls today');await cs.click('#ai-reject');await has(cs,'Rejected');
 });
 await check('archiving an article needs a reason and keeps its history',async()=>{
  await article(admin,'KB-V7-EXPIRED');await admin.click('#modal [data-act=ai-kb-archive]');await admin.waitForSelector('#reason');await admin.fill('#reason','Replaced');await save(admin);await toast(admin,'source history retained');await article(admin,'KB-V7-EXPIRED');await has(admin,'Replaced');await has(admin,'history only');assert.equal(await admin.locator('#modal [data-act=ai-kb-edit]').count(),0);await shut(admin);
 });
 await check('a developer reads guidance and finds no way to change it',async()=>{
  await page(dev);assert.equal(await dev.locator('[data-act=ai-kb-edit],[data-act=ai-guide]').count(),0);await article(dev,SIZE);assert.equal(await dev.locator('#modal [data-act^=ai-kb-]').count(),0);
 });
 await check('the pages fit a phone, and the keyboard reaches a draft',async()=>{
  const small=await signIn('U2',{width:390,height:844});await page(small);await noOverflow(small);await shot(small,'phone');await small.click(`tr[data-article="${SIZE}"] [data-act=ai-kb-edit]`);await small.waitForSelector('#body');await noOverflow(small);await shot(small,'phone-edit');await small.keyboard.press('Escape');
  await small.goto(DESK+'/tickets/'+ticket);await small.focus('#main [data-act=ai-draft]');await small.keyboard.press('Enter');await small.waitForSelector('#edit-form');await small.locator('#modal [data-act=ai-draft-view]').first().focus();await small.keyboard.press('Enter');await small.waitForSelector('#ai-draft-text');await noOverflow(small);await shot(small,'phone-draft');
 });
});
