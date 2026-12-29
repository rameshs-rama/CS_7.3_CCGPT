// M22, M23, M24 and the shell, on the real sign-in and on the isolated demo.
const {suite,assert,noOverflow,DESK,DEMO,EMAIL}=require('./harness.cjs');
const stamp=Date.now().toString(36);
const text=(p,s)=>p.locator(s).innerText();
suite('admin',async({open,signIn,check,shot})=>{
 const boss=await signIn('U1');
 const search=async(p,q)=>{await p.fill('#admin-search',q);await p.keyboard.press('Enter');await p.waitForTimeout(400);};
 await check('sign-in refuses a wrong password without naming the account',async()=>{
  const p=await open(DESK);await p.fill('#email',EMAIL.U2);await p.fill('#password','wrong');await p.click('button[type=submit]');
  await p.waitForFunction(()=>document.querySelector('.form-error').textContent);assert.equal(await text(p,'.form-error'),'Email or password not recognised.');await shot(p,'sign-in');
 });
 await check('ownership line, artwork and navigation match the approved shell',async()=>{
  assert.equal(await text(boss,'.desk-owner'),'© Owned by RAMA Pure Water Pvt Ltd');
  assert.equal(await boss.locator('.nav-item').count(),24);
  assert(await boss.locator('.brand img').evaluate(i=>i.naturalWidth>0));
 });
 await check('A05 A06 staff search by role label and by email',async()=>{
  await boss.click('[data-nav=users]');await boss.waitForSelector('[data-act=user-edit]');await shot(boss,'users');
  const shown=await boss.locator('tr',{hasText:'CS Executive'}).count();assert(shown>=4);
  await search(boss,'CS Executive');assert.equal(await boss.locator('[data-act=user-edit]').count(),shown);
  await search(boss,EMAIL.U2);assert.equal(await boss.locator('[data-act=user-edit]').count(),1);await search(boss,'');
 });
 await check('A04 work without read is refused and entries stay, then saved with read',async()=>{
  await boss.click('[data-act=role-add]');await boss.fill('#edit-form [name=name]','Limited '+stamp);await boss.check('[name=grant-work]');await boss.click('#edit-form [type=submit]');
  await boss.waitForFunction(()=>/also select Read/.test(document.querySelector('#form-error').textContent));
  assert(await boss.isChecked('[name=grant-work]'));await shot(boss,'role-refused');
  await boss.check('[name=grant-read]');await boss.click('#edit-form [type=submit]');await boss.waitForSelector('#modal',{state:'hidden'});
 });
 await check('A10 permission swap appears in Admin activity with the difference',async()=>{
  await boss.click('[data-arg="Roles & permissions"]');await search(boss,'Limited '+stamp);await boss.click('[data-act=role-edit]');
  await boss.uncheck('[name=grant-work]');await boss.check('[name=grant-export]');await boss.click('#edit-form [type=submit]');await boss.waitForSelector('#modal',{state:'hidden'});
  await boss.click('[data-arg="Admin activity"]');await boss.waitForSelector('text=Added permissions: Export ticket and activity data');
 });
 const email=`staff.${stamp}@example.com`;
 await check('create an account with keyboard only, effective permissions update',async()=>{
  await search(boss,'');await boss.click('[data-arg=Users]');await boss.focus('[data-act=user-add]');await boss.keyboard.press('Enter');
  await boss.waitForSelector('#edit-form');await boss.focus('#edit-form [name=name]');await boss.keyboard.type('New Staff');await boss.keyboard.press('Tab');await boss.keyboard.type(email);
  await boss.keyboard.press('Tab');await boss.selectOption('#scope','France');await boss.selectOption('#status','Active');
  await boss.focus('[name=role-cs]');await boss.keyboard.press('Space');assert.match(await text(boss,'#effective-permissions'),/Create and update tickets/);await shot(boss,'user-form');
  await boss.focus('#edit-form [type=submit]');await boss.keyboard.press('Enter');await boss.waitForSelector('#modal',{state:'hidden'});await boss.waitForSelector('text='+email);
 });
 await check('Head of CS scope locks to All markets',async()=>{
  await boss.click('[data-act=user-add]');await boss.check('[name=role-head]');assert(await boss.isDisabled('#scope'));assert.equal(await boss.inputValue('#scope'),'All markets');
  await boss.keyboard.press('Escape');await boss.waitForSelector('#modal',{state:'hidden'});
 });
 const staff=await signIn('U3');
 await check('M24 profile shows identity and permissions; reset request is queued',async()=>{
  await staff.click('[data-nav=profile]');await staff.click('[data-act=my-permissions]');assert.match(await text(staff,'#modal'),/Final service decisions: Not granted/);await shot(staff,'permissions');await staff.keyboard.press('Escape');
  await staff.click('[data-act=my-reset]');await staff.waitForSelector('#toast.show');
  assert.equal(await staff.locator('[data-nav=users],[data-nav=resets]').count(),0);
  await staff.goto(DESK+'/users');await staff.waitForSelector('text=not available for your current role');
 });
 await check('M23 another reviewer records the reset; the decision is then read-only',async()=>{
  await boss.click('[data-nav=resets]');const row=boss.locator('tr',{hasText:EMAIL.U3}).filter({hasText:'Pending verification'}).last();await row.waitFor();await row.locator('button').click();
  await boss.fill('#evidence','Called back on the staff number');await shot(boss,'reset-review');await boss.click('#edit-form [type=submit]');await boss.waitForSelector('#modal',{state:'hidden'});
  const done=boss.locator('tr',{hasText:EMAIL.U3}).filter({hasText:'Verified'}).last();await done.locator('button').click();await boss.waitForSelector('#modal[open] >> text=read-only');assert.equal(await boss.locator('#modal form').count(),0);await boss.keyboard.press('Escape');
 });
 await check('self-review is refused on screen',async()=>{
  await boss.click('[data-nav=profile]');await boss.click('[data-act=my-reset]');await boss.waitForSelector('#toast.show');await boss.click('[data-nav=resets]');
  await boss.locator('tr',{hasText:EMAIL.U1}).filter({hasText:'Pending'}).last().locator('button').click();await boss.waitForSelector('text=A different reviewer must verify this request.');await boss.keyboard.press('Escape');
 });
 await check('sign-out returns to sign-in and back-navigation stays signed out',async()=>{
  await staff.click('[data-act=sign-out]');await staff.waitForSelector('#password');await staff.goBack();await staff.waitForSelector('#password');
 });
 const narrow=[390,320].map(width=>check('narrow screen '+width+'px: menu, labels and forms fit',async()=>{
  const p=await signIn('U1',{width,height:844});await noOverflow(p);await p.click('[data-act=menu]');await p.waitForTimeout(250);await shot(p,'menu-'+width);await p.click('[data-nav=users]');await p.waitForSelector('[data-act=user-edit]');await noOverflow(p);
  await p.click('[data-act=user-add]');await p.waitForSelector('#edit-form');await noOverflow(p);await shot(p,'user-form-'+width);await p.keyboard.press('Escape');await p.click('[data-act=menu]');await p.click('[data-nav=profile]');await p.waitForSelector('.fact-list');await noOverflow(p);await shot(p,'profile-'+width);
 }));
 narrow.push(check('isolated demo selector switches identity and its navigation',async()=>{
  const p=await open(DEMO);await p.waitForSelector('#demo-user');assert.equal(await p.inputValue('#demo-user'),'U2');assert.equal(await p.locator('#demo-user option').count(),8);
  await p.selectOption('#demo-user','U-DEVELOPER');await p.waitForFunction(()=>document.querySelectorAll('.nav-item').length===4);await shot(p,'demo-developer');
 }));
 await Promise.all(narrow);
 await check('real sign-in offers no role selector',async()=>assert.equal(await boss.locator('#demo-user').count(),0));
});
