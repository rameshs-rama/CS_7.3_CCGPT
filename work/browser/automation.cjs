// M16 Automation settings: preferences, the pause and what it stops, a stale screen, roles and small screens.
const {suite,assert,noOverflow,DESK}=require('./harness.cjs');
suite('automation',async({signIn,check,shot})=>{
 const [admin,cs,head]=await Promise.all([signIn('U1'),signIn('U2'),signIn('U5')]);
 const text=(p,s='#main')=>p.locator(s).innerText(),has=(p,t,s='#main')=>p.waitForFunction(([t,s])=>document.querySelector(s)?.innerText.includes(t),[t,s]);
 const toast=(p,t)=>p.waitForFunction(s=>document.querySelector('#toast.show')?.textContent.includes(s),t);
 const page=async p=>{await p.goto(DESK+'/automation');await p.waitForSelector('#automation-form');},save=p=>p.click('#automation-form [type=submit]');
 let ticket='';
 await check('the page says what stays with people, offers no key and no automatic switch',async()=>{
  await page(admin);const seen=await text(admin);for(const t of ['Automatic sending is off','Automatic closure is off','Automatic requests are off','AI has no approval authority','accepts no keys','No activity yet'])assert(seen.includes(t),t);
  assert.equal(await admin.locator('input[type=password],input[name*=key i],[name^=auto]').count(),0);assert.deepEqual(await admin.locator('#mode option').allInnerTexts(),['Drafts for review','Off']);await shot(admin,'automation');
 });
 await check('people without the permission find neither the menu item nor the page',async()=>{
  for(const p of [cs,head]){assert.equal(await p.locator('[data-nav=automation]').count(),0);await p.goto(DESK+'/automation');await p.waitForSelector('h2:text-is("Permission needed")');assert.equal(await p.locator('#automation-form').count(),0);}
 });
 await check('a changed provider needs its demo setup again, and the history says what changed',async()=>{
  await admin.selectOption('#provider','Anthropic');await save(admin);await toast(admin,'No live connection or automatic action enabled');await has(admin,'Provider: OpenAI to Anthropic');await has(admin,'Provider changed');assert.equal(await admin.locator('[data-act=setup-ai-test]').count(),0);
  await admin.reload();await admin.waitForSelector('#automation-form');assert.equal(await admin.inputValue('#provider'),'Anthropic');
 });
 await check('a screen opened before someone else saved shows the newer settings instead of replacing them',async()=>{
  const other=await signIn('U1');await page(other);await page(admin);await other.selectOption('#mode','Off');await save(other);await toast(other,'Demo preferences saved');await admin.selectOption('#provider','OpenAI');await save(admin);await toast(admin,'Your unsaved choices are kept');await admin.waitForFunction(()=>document.querySelector('#mode').value==='Off');assert.equal(await admin.inputValue('#provider'),'OpenAI');
  await admin.selectOption('#mode','Drafts for review');await save(admin);await toast(admin,'Demo preferences saved');await other.context().close();
 });
 await check('MD-06 a pause stops generating, approving and using drafts; staff still write replies',async()=>{
  await cs.goto(DESK+'/inbox');await cs.click('[data-act=v7-sample]');await cs.waitForSelector('#mailboxId');await cs.selectOption('#scenario',await cs.locator('#scenario option').evaluateAll(o=>o.find(x=>x.textContent.includes('8 L filter dimensions')).value));await cs.selectOption('#mailboxId','uk');await cs.click('#edit-form [type=submit]');await cs.waitForURL('**/tickets/*');ticket=cs.url().split('/').pop();
  await cs.click('[data-act=claim]');await has(cs,'Working now: Rithika');await cs.click('[data-act=questions-open]');await cs.waitForSelector('.qe-row');await cs.click('#edit-form [type=submit]');await toast(cs,'Ticket status unchanged');await cs.click('#main [data-act=v7-conversation]');await cs.click('[data-act=v7-email-reviewed]');await toast(cs,'marked reviewed');
  await cs.click('#main [data-act=ai-draft]');await cs.waitForSelector('#edit-form #language');await cs.click('#edit-form [type=submit]');await cs.waitForSelector('#ai-approve:enabled');
  await page(admin);await admin.check('#globalPaused');await has(admin,'Not saved yet');
  const lines=await admin.locator('.timeline .event').count();await admin.click('[data-act=setup-ai]');await admin.waitForSelector('#edit-form');await admin.click('#edit-form [type=submit]');await admin.waitForFunction(n=>document.querySelectorAll('.timeline .event').length>n,lines);assert(await admin.isChecked('#globalPaused'));await admin.focus('#automation-form [type=submit]');await admin.keyboard.press('Enter');await admin.waitForSelector('#ai-paused');await shot(admin,'paused');
  await cs.click('#ai-approve');await cs.waitForFunction(()=>document.querySelector('#ai-draft-error')?.textContent.includes('paused'));await cs.click('#modal [data-act=ai-draft]');await has(cs,'· Paused','#modal');await cs.click('#edit-form [type=submit]');await cs.waitForFunction(()=>document.querySelector('#form-error')?.textContent.includes('paused'));
  await cs.click('#edit-form [data-act=close]');await cs.click('#main [data-act=v7-conversation]');await cs.fill('#v7-reply','I measured it: 24 cm.');await cs.check('#v7-final-confirm');await cs.click('#v7-reply-form [type=submit]');await cs.click('#modal [data-arg$="|accepted"]');await toast(cs,'No actual email sent');
  await admin.uncheck('#globalPaused');await save(admin);await admin.waitForSelector('#ai-paused',{state:'detached'});
 });
 await check('the page fits a phone and works from the keyboard',async()=>{
  const small=await signIn('U1',{width:390,height:844});await page(small);await noOverflow(small);await shot(small,'phone');await small.focus('#globalPaused');await small.keyboard.press('Space');await small.focus('#automation-form [type=submit]');await small.keyboard.press('Enter');await small.waitForSelector('#ai-paused');await small.uncheck('#globalPaused');await save(small);await small.waitForSelector('#ai-paused',{state:'detached'});
 });
});
