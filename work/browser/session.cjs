// Findings of the independent foundation gate that only show in a browser: 3, 6, 12, 15.
const {suite,assert,DESK,EMAIL,PASSWORD}=require('./harness.cjs');
const stamp=Date.now().toString(36);
const focused=p=>p.evaluate(()=>{const e=document.activeElement;return e.id||e.dataset.act||e.type||e.tagName;});
// The server ends the session; the page only learns of it on its next request.
const endSession=async p=>p.context().clearCookies();
const lock=async(p,name)=>{
 await p.click('[data-nav=users]');await p.click('[data-act=role-add]');await p.fill('#edit-form [name=name]',name);await p.check('[name=grant-read]');
 await endSession(p);await p.click('#edit-form [type=submit]');await p.waitForSelector('#signed-out[open] #password');
};
const signBack=async(p,id)=>{await p.fill('#signed-out #email',EMAIL[id]);await p.fill('#signed-out #password',PASSWORD);await p.click('#signed-out [type=submit]');await p.waitForSelector('#signed-out',{state:'detached'});};
suite('session',async({signIn,check,shot})=>{
 await Promise.all([
  check('session ends mid-form: sign-in covers the desk, the same person keeps the entries and saves',async()=>{
   const p=await signIn('U1'),name='Kept '+stamp;await lock(p,name);await shot(p,'locked');
   const shown=await p.evaluate(()=>[[200,120],[720,500],[1300,900]].every(([x,y])=>{const e=document.elementFromPoint(x,y);return e?.closest('#signed-out')||e===document.querySelector('#signed-out');}));
   assert(shown,'The desk is still visible or reachable behind the sign-in');
   await p.keyboard.press('Escape');await p.keyboard.press('Escape');assert(await p.isVisible('#signed-out #password'),'Escape opened the desk');
   await signBack(p,'U1');assert.equal(await p.inputValue('#edit-form [name=name]'),name);assert(await p.isChecked('[name=grant-read]'));await shot(p,'returned');
   await p.click('#edit-form [type=submit]');await p.waitForSelector('#modal',{state:'hidden'});await p.click('[data-arg="Roles & permissions"]');await p.waitForSelector('text='+name);
  }),
  check('session ends mid-form: a different person never sees the entries',async()=>{
   const p=await signIn('U1'),name='Private '+stamp;await lock(p,name);await signBack(p,'U2');
   await p.waitForFunction(()=>!document.querySelector('[data-nav=users]')&&document.querySelector('.nav-item'));assert(!(await p.isVisible('#modal')));assert(!(await p.content()).includes(name));
  }),
  check('focus stays on Save after a refusal and after cancelling the password check',async()=>{
   const p=await signIn('U1');await p.click('[data-nav=users]');await p.click('[data-act=role-add]');await p.fill('#edit-form [name=name]','CS Executive');await p.check('[name=grant-read]');
   await p.focus('#edit-form [type=submit]');await p.keyboard.press('Enter');await p.waitForFunction(()=>document.querySelector('#form-error').textContent);assert.equal(await focused(p),'submit');
   let asked=0;await p.route('**/v1/admin/roles',r=>r.request().method()==='POST'&&!asked++?r.fulfill({status:403,json:{error:{code:'step_up_required',message:'Confirm your password to continue with this change.'}}}):r.continue());
   await p.keyboard.press('Enter');await p.waitForSelector('#password-check[open]');assert.equal(await focused(p),'confirm-password');await p.keyboard.press('Escape');await p.waitForSelector('#password-check',{state:'hidden'});
   await p.waitForFunction(()=>document.activeElement.type==='submit');
  }),
  check('narrow menu returns focus: Escape to the menu button, a choice to the page',async()=>{
   const p=await signIn('U1',{width:320,height:844});await p.focus('[data-act=menu]');await p.keyboard.press('Enter');await p.waitForSelector('.sidebar.open');await p.keyboard.press('Escape');assert.equal(await focused(p),'menu');
   await p.keyboard.press('Enter');await p.waitForTimeout(250);await p.focus('[data-nav=profile]');await p.keyboard.press('Enter');await p.waitForSelector('.fact-list');assert.equal(await focused(p),'main');
  }),
  check('an invited account shows New invitation; changing it says the link was replaced',async()=>{
   const p=await signIn('U1'),email=`invite.${stamp}@example.com`;await p.click('[data-nav=users]');await p.click('[data-act=user-add]');await p.fill('#edit-form [name=name]','Invited Person');await p.fill('#edit-form [name=email]',email);await p.check('[name=role-cs]');await p.click('#edit-form [type=submit]');await p.waitForSelector('#modal',{state:'hidden'});
   const row=p.locator('tr',{hasText:email});await row.locator('[data-act=invite-reissue]').click();await p.waitForSelector('text=New invitation held locally');await shot(p,'invitation');
   await row.locator('[data-act=user-edit]').click();await p.selectOption('#status','Active');await p.click('#edit-form [type=submit]');await p.waitForSelector('text=The earlier invitation link stopped working');
  }),
 ]);
 await check('automatic refresh is marked as background work',async()=>{
  const p=await signIn('U2');const [r]=await Promise.all([p.waitForRequest(q=>q.url().endsWith('/v1/me')),p.reload()]);assert.equal(r.headers()['x-background'],'1');
 });
 assert(DESK);
});
