// M04 Customers and the Protected corrections queue on the real sign-in.
const {suite,assert,noOverflow,DESK}=require('./harness.cjs');
const stamp=Date.now().toString(36),digits=String(Date.now()).slice(-6);
suite('customers',async({signIn,check,shot})=>{
 const [boss,cs]=await Promise.all([signIn('U1'),signIn('U2')]);
 const saved=p=>p.waitForSelector('#modal',{state:'hidden'}),submit=p=>p.click('#edit-form [type=submit]');
 const refused=(p,re)=>p.waitForFunction(s=>new RegExp(s).test(document.querySelector('#form-error')?.textContent||''),re);
 const toast=(p,t)=>p.waitForFunction(s=>document.querySelector('#toast.show')?.textContent.includes(s),t);
 const text=(p,s='#main')=>p.locator(s).innerText();
 const name='Browser Person '+stamp,mail=`person.${stamp}@example.com`;
 let id;
 await check('list, search by local phone and by ticket',async()=>{
  await cs.click('[data-nav=customers]');await cs.waitForSelector('text=Maya Rao');await shot(cs,'customers');
  for(const q of ['+44 7700 900001','DEMO-104']){await cs.fill('#customer-search',q);await cs.keyboard.press('Enter');await cs.waitForFunction(()=>document.querySelectorAll('#main tbody tr').length===1);assert((await text(cs)).includes('Maya Rao'));}
 });
 await check('add a customer: missing contact refused with entries kept, then saved',async()=>{
  await cs.click('[data-act=customer-add]');await cs.fill('#edit-form [name=name]',name);await submit(cs);await refused(cs,'Enter an email or phone number');
  assert.equal(await cs.inputValue('#edit-form [name=name]'),name);await shot(cs,'add-refused');
  await cs.fill('#edit-form [name=email]',mail);await cs.fill('#edit-form [name=phone]','+44 7700 '+digits);await submit(cs);await saved(cs);await cs.waitForURL(/customers\/CUS-/);
  id=cs.url().split('/').pop();await cs.waitForSelector('h1 >> text='+name);await shot(cs,'customer');
 });
 await check('the same contact is not added twice without confirming a different person',async()=>{
  await cs.click('[data-nav=customers]');await cs.click('[data-act=customer-add]');await cs.fill('#edit-form [name=name]','Relative');await cs.fill('#edit-form [name=email]',mail.toUpperCase());await submit(cs);await refused(cs,'Existing customer found: '+name);
  await cs.keyboard.press('Escape');await saved(cs);
 });
 await check('MD-12 agent proposes an email; the current one stays in effect',async()=>{
  await cs.goto(DESK+'/customers/'+id);await cs.click('[data-act=correction]');await cs.fill('#edit-form [name=email]','new.'+mail);await cs.fill('#reason','Confirmed by phone');await shot(cs,'correction-form');await submit(cs);await cs.waitForURL('**/requests/corrections');await toast(cs,'Current values stay in effect');
  await cs.locator('tr',{hasText:name}).waitFor();await cs.goto(DESK+'/customers/'+id);await cs.waitForSelector('text=change waiting');assert.equal(await cs.locator('.fact-list dd').first().innerText(),mail);
 });
 await check('MD-12 requester opening the review is told they cannot decide',async()=>{
  await cs.click('[data-act=correction-review]');await cs.waitForSelector('text=You requested this change and cannot review it.');await cs.fill('#note','I approve');await submit(cs);await cs.waitForFunction(()=>document.querySelector('#form-error').textContent.length>5);await shot(cs,'self-review');await cs.keyboard.press('Escape');await saved(cs);
 });
 await check('MD-12 a different reviewer approves; the old address is kept as history',async()=>{
  await boss.click('[data-nav=requests]');await boss.click('[data-arg="Protected corrections"]');await boss.locator('tr',{hasText:name}).locator('button').click();await boss.fill('#note','Checked with the customer');await shot(boss,'review');await submit(boss);await saved(boss);
  await boss.goto(DESK+'/customers/'+id);await boss.waitForSelector('.fact-list');const facts=await text(boss,'.fact-list');assert(facts.includes('new.'+mail)&&facts.split('Aliases retained')[1].includes(mail));
 });
 await check('household members stay separate; keeping them apart is recorded',async()=>{
  await boss.goto(DESK+'/customers/CUS-520');await boss.click('[data-act=merge]');await boss.waitForSelector('text=Noah Hart · CUS-521');await shot(boss,'duplicates');
  await boss.locator('[data-act=merge-request][data-arg="CUS-520|CUS-521"]').click();await boss.fill('#reason','Purchase evidence');await submit(boss);assert(await boss.isVisible('#edit-form'));await boss.keyboard.press('Escape');await saved(boss);
  await boss.click('[data-act=merge]');await boss.click('[data-act=merge-separate]');await toast(boss,'remain separate');
 });
 await check('D09 sample import twice gives one ticket',async()=>{
  await boss.click('[data-nav=customers]');
  for(let i=0;i<2;i++){await boss.click('[data-act=import]');await boss.waitForSelector('[data-act=import-publish]');await boss.click('[data-act=import-publish]');await saved(boss);}
  await toast(boss,'already imported');await boss.fill('#global-search','UK-LEGACY-901');await boss.waitForSelector('.search-results [data-act=ticket]');assert.equal(await boss.locator('.search-results [data-act=ticket]').count(),1);await shot(boss,'global-search');
 });
 await check('global search by keyboard: open a customer, Escape clears',async()=>{
  await cs.focus('#global-search');await cs.keyboard.type(mail);await cs.waitForSelector('.search-results [data-act=customer]');await cs.keyboard.press('Tab');await cs.keyboard.press('Tab');await cs.keyboard.press('Enter');await cs.waitForURL('**/customers/'+id);
  await cs.fill('#global-search','zzzz-none');await cs.waitForSelector('text=No match. Use New Query');await cs.focus('#global-search');await cs.keyboard.press('Escape');assert.equal(await cs.locator('.search-results').count(),0);
 });
 await check('developer has no customer data; Finance sees no correction buttons',async()=>{
  const [dev,money]=await Promise.all([signIn('U-DEVELOPER'),signIn('U7')]);assert(await dev.isDisabled('#global-search'));await dev.goto(DESK+'/customers');await dev.waitForSelector('text=not available for your current role');assert(!(await text(dev)).includes('Maya'));
  await money.goto(DESK+'/customers/CUS-104');await money.waitForSelector('.fact-list');assert.equal(await money.locator('[data-act^=correction],[data-act=merge]').count(),0);
 });
 await Promise.all([390,320].map(width=>check(`narrow ${width}px: list, history, queue and form fit`,async()=>{
  const p=await signIn('U1',{width,height:844});
  for(const s of ['customers','requests/corrections','customers/CUS-104']){await p.goto(DESK+'/'+s);await p.waitForSelector('#main tbody tr');await noOverflow(p);}
  await shot(p,'customer-'+width);await p.click('[data-act=correction]');await p.waitForSelector('#edit-form');await noOverflow(p);await shot(p,'correction-'+width);
 })));
});
