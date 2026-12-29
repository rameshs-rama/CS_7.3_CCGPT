// M19 Master data, M20 Category Management, M21 Product Management on the real sign-in.
const {suite,assert,noOverflow,DESK}=require('./harness.cjs');
const stamp=Date.now().toString(36).toUpperCase();
suite('masters',async({signIn,check,shot})=>{
 const boss=await signIn('U1'),row=(p,t)=>p.locator('#main tbody tr',{hasText:t}).first();
 const saved=p=>p.waitForSelector('#modal',{state:'hidden'});
 const save=async p=>{await p.click('#edit-form [type=submit]');await saved(p);};
 const refused=(p,re)=>p.waitForFunction(s=>new RegExp(s).test(document.querySelector('#form-error')?.textContent||''),re);
 const toast=(p,t)=>p.waitForFunction(s=>document.querySelector('#toast.show')?.textContent.includes(s),t);
 const search=async(p,q)=>{await p.fill('#master-search',q);await p.keyboard.press('Enter');await p.waitForTimeout(350);};
 const go=async(p,nav)=>{await p.click(`[data-nav=${nav}]`);await p.waitForSelector('#master-select');};
 const G='Browser group '+stamp;
 await check('M20 create a main category, then a child from its shortcut',async()=>{
  await go(boss,'category-shortcut');await shot(boss,'categories');
  await boss.click('[data-act=category-add-main]');await boss.selectOption('#catalog-query-type',{label:'Enquiry'});await boss.fill('#edit-form [name=name]',G);await save(boss);
  await search(boss,G);await row(boss,G).locator('[data-act=category-add-child]').click();
  assert.equal(await boss.locator('#catalog-parent option:checked').innerText(),'Enquiry > '+G);
  await boss.fill('#edit-form [name=name]','Widget');await save(boss);await boss.waitForSelector('text=1 child');
 });
 await check('M20 duplicate child is refused with entries kept; no parent is refused by the form',async()=>{
  await row(boss,G).locator('[data-act=category-add-child]').click();await boss.fill('#edit-form [name=name]',' widget ');await boss.click('#edit-form [type=submit]');
  await refused(boss,'already exists at this level');assert.equal(await boss.inputValue('#edit-form [name=name]'),' widget ');await shot(boss,'category-refused');await boss.keyboard.press('Escape');await saved(boss);
  await boss.click('.toolbar [data-act=category-add-child]');await boss.fill('#edit-form [name=name]','X');await boss.click('#edit-form [type=submit]');assert(await boss.isVisible('#modal'));await boss.keyboard.press('Escape');await saved(boss);
 });
 await check('A11 archived parent disappears from both child entry points, then returns',async()=>{
  await row(boss,G).locator('[data-act=category-toggle]').click();await toast(boss,'Category hidden');await boss.waitForSelector('text=Parent archived');
  assert.equal(await row(boss,G).locator('[data-act=category-add-child]').count(),0);
  await boss.click('.toolbar [data-act=category-add-child]');await boss.selectOption('#catalog-query-type',{label:'Enquiry'});assert(!(await boss.locator('#catalog-parent').innerText()).includes(G));await boss.keyboard.press('Escape');await saved(boss);
  await row(boss,G).locator('[data-act=category-toggle]').click();await toast(boss,'Category restored');
 });
 await check('QA20 delete an unused hierarchy; a used one offers Archive instead',async()=>{
  await row(boss,G).locator('[data-act=category-delete]').click();await boss.waitForSelector('text=This affects 2 categories:');await shot(boss,'category-delete');await boss.click('[data-act=category-delete-confirm]');await saved(boss);
  await search(boss,G);await boss.waitForSelector('text=No matching records');await search(boss,'');
  await boss.locator('[data-act=category-delete][data-arg=MAIN-7]').click();await boss.waitForSelector('#modal >> text=Archive instead');await boss.keyboard.press('Escape');await saved(boss);
 });
 const P='QA21 '+stamp;
 await check('QA21 product create, mixed-case duplicate, archive, restore, delete',async()=>{
  await go(boss,'product-shortcut');await shot(boss,'products');await boss.click('[data-act=product-add]');
  await boss.fill('#edit-form [name=name]',P);await boss.fill('#edit-form [name=sku]','qa-'+stamp.toLowerCase());await boss.selectOption('#capacity','12 litres');await save(boss);
  await search(boss,P);assert.match(await row(boss,P).innerText(),new RegExp('QA-'+stamp));
  await boss.click('[data-act=product-add]');await boss.fill('#edit-form [name=name]','Copy');await boss.fill('#edit-form [name=sku]','Qa-'+stamp);await boss.click('#edit-form [type=submit]');await refused(boss,'This SKU already exists');await boss.keyboard.press('Escape');await saved(boss);
  await row(boss,P).locator('[data-act=product-toggle]').click();await row(boss,P).getByText('Archived').waitFor();
  await row(boss,P).locator('[data-act=product-toggle]').click();await row(boss,P).getByText('Active').waitFor();
  await row(boss,P).locator('[data-act=product-delete]').click();await boss.waitForSelector('text=This product is unused');await boss.click('[data-act=product-delete-confirm]');await saved(boss);await boss.waitForSelector('text=No matching records');
 });
 await check('M19 nine sections open; lifecycle states are read-only',async()=>{
  await go(boss,'masters');await boss.waitForSelector('#master-select');await boss.selectOption('#master-select','query-channels');await boss.waitForURL('**/query-channels');await boss.waitForSelector('#master-select');
  const names=await boss.locator('#master-select option').allInnerTexts();assert.equal(names.length,9);
  for(const slug of ['query-channels','query-types','query-filters','customer-outreach','purchase-stores','countries','query-statuses']){await boss.selectOption('#master-select',slug);await boss.waitForURL('**/'+slug);await boss.waitForFunction(s=>document.querySelector('#master-select')?.value===s&&document.querySelectorAll('#main tbody tr').length>1,slug);}
  assert.equal(await boss.locator('[data-act=master-add],[data-act=master-edit]').count(),0);await shot(boss,'statuses');
  assert.equal(await boss.evaluate(()=>document.activeElement.id),'master-select','focus was lost after choosing a section');
 });
 await check('M19 pause France with a lead and backup, change the route, restore',async()=>{
  await boss.selectOption('#master-select','countries');await row(boss,'France').locator('[data-act=master-toggle]').click();
  await boss.selectOption('#backupId',await boss.inputValue('#leadId'));await boss.click('#edit-form [type=submit]');await refused(boss,'Choose a different active');await shot(boss,'market-refused');
  await boss.selectOption('#backupId',{index:1});await boss.selectOption('#shift','Weekdays 09:00 to 18:00 IST');await save(boss);await row(boss,'France').getByText('Archived').waitFor();
  await row(boss,'France').locator('[data-act=market-route]').click();assert.equal(await boss.inputValue('#shift'),'Weekdays 09:00 to 18:00 IST');await boss.keyboard.press('Escape');await saved(boss);
  await row(boss,'France').locator('[data-act=master-toggle]').click();await row(boss,'France').getByText('Active').waitFor();
 });
 await check('M19 a stale form is refused after somebody else saves',async()=>{
  const other=await signIn('U1');
  for(const p of [boss,other]){await p.goto(DESK+'/masters/purchase-stores');await p.locator('[data-act=master-edit]').first().click();await p.waitForSelector('#edit-form');}
  const name=await boss.inputValue('#edit-form [name=name]');
  await other.fill('#edit-form [name=name]',name+' '+stamp);await save(other);await boss.fill('#edit-form [name=name]','Mine');await boss.click('#edit-form [type=submit]');await refused(boss,'changed while');await boss.keyboard.press('Escape');await saved(boss);
  await other.locator('[data-act=master-edit]').first().click();await other.fill('#edit-form [name=name]',name);await save(other);await other.close();
 });
 await check('an agent can look but not change',async()=>{
  const cs=await signIn('U2');await cs.waitForSelector('.nav-item');assert.equal(await cs.locator('[data-nav=category-shortcut]').count(),0);await go(cs,'masters');
  assert.equal(await cs.locator('[data-act^=category-]').count(),0);assert((await cs.locator('#main').innerText()).includes('View only'));await shot(cs,'agent-view');
 });
 await Promise.all([390,320].map(width=>check(`narrow ${width}px: sections, table and form fit`,async()=>{
  const p=await signIn('U1',{width,height:844});
  for(const s of ['categories','products','countries']){await p.goto(DESK+'/masters/'+s);await p.waitForSelector('#main tbody tr');await noOverflow(p);}
  await p.goto(DESK+'/masters/products');await p.click('[data-act=product-add]');await p.waitForSelector('#edit-form');await noOverflow(p);await shot(p,'product-form-'+width);
 })));
});
