// Findings of the independent foundation gate that only show in a browser: 3, 6, 12, 15.
const {suite,assert,DESK,DEMO,EMAIL,PASSWORD}=require('./harness.cjs');
const stamp=Date.now().toString(36);
const focused=p=>p.evaluate(()=>{const e=document.activeElement;return e.id||e.dataset.act||e.type||e.tagName;});
// The server ends the session; the page only learns of it on its next request.
const endSession=async p=>p.context().clearCookies();
const lock=async(p,name)=>{
 await p.click('[data-nav=users]');await p.click('[data-act=role-add]');await p.fill('#edit-form [name=name]',name);await p.check('[name=grant-read]');
 await endSession(p);await p.click('#edit-form [type=submit]');await p.waitForSelector('#signed-out[open] #password');
};
const signBack=async(p,id)=>{await p.fill('#signed-out #email',EMAIL[id]);await p.fill('#signed-out #password',PASSWORD);await p.click('#signed-out [type=submit]');await p.waitForSelector('#signed-out',{state:'detached'});};
// Another tab signs in without telling this one, as a browser without BroadcastChannel would. look() is the next refresh.
const silent=async(p,id)=>{const two=await p.context().newPage();two.setDefaultTimeout(8000);await two.addInitScript(()=>{delete globalThis.BroadcastChannel;});await two.goto(DESK);
 // An automatic refresh of this tab must not fall between the two sign-ins: then it rightly asks for a sign-in. That case has its own check.
 let open;const gate=new Promise(f=>{open=f;}),wait=async r=>{await gate;await r.fallback().catch(()=>{});};await p.route('**/v1/**',wait);
 await two.click('[data-act=sign-out]');await two.fill('#email',EMAIL[id]);await two.fill('#password',PASSWORD);await two.click('button[type=submit]');await two.waitForSelector('.nav-item');open();await two.close();await p.unroute('**/v1/**',wait);};
const look=p=>p.evaluate(()=>{document.dispatchEvent(new Event('visibilitychange'));window.dispatchEvent(new Event('visibilitychange'));});
suite('session',async({signIn,open,check,shot})=>{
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
  check('session ends at the password check: the waiting change is dropped with it, for anyone who signs in next',async()=>{
   const ask=async p=>{let asked=0;await p.route('**/v1/admin/roles',r=>r.request().method()==='POST'&&!asked++?r.fulfill({status:403,json:{error:{code:'step_up_required',message:'Confirm your password to continue with this change.'}}}):r.continue());
     const name='Waiting '+stamp+Math.random().toString(36).slice(2,6);await p.click('[data-nav=users]');await p.click('[data-act=role-add]');await p.fill('#edit-form [name=name]',name);await p.check('[name=grant-read]');await p.click('#edit-form [type=submit]');await p.waitForSelector('#password-check[open]');
     await p.fill('#confirm-password','typed-by-first-person');await endSession(p);await p.click('#password-check [type=submit]');await p.waitForSelector('#signed-out[open] #password');return name;};
   const p=await signIn('U1'),name=await ask(p);await signBack(p,'U2');await p.waitForFunction(()=>!document.querySelector('[data-nav=users]')&&document.querySelector('.nav-item'));
   assert.equal(await p.locator('#password-check').getAttribute('open'),null);assert.equal(await p.locator('#confirm-password').count(),0);assert(!(await p.isVisible('#modal')));
   const q=await signIn('U1'),kept=await ask(q);await signBack(q,'U1');assert.equal(await q.inputValue('#edit-form [name=name]'),kept);assert.equal(await q.locator('#confirm-password').count(),0);await shot(q,'after-password-check');
   await q.click('#edit-form [type=submit]');await q.waitForSelector('#modal',{state:'hidden'});await q.click('[data-arg="Roles & permissions"]');await q.waitForSelector('text='+kept);assert(!(await q.locator('#main').innerText()).includes(name));
  }),
  check('another tab signs in as someone else: the form, the typed password and the first name all go',async()=>{
   for(const [prompt,between] of [[true,false],[false,false],[false,true]]){
    const p=await signIn('U1'),name='Other tab '+stamp;let asked=0;
    if(prompt)await p.route('**/v1/admin/roles',r=>r.request().method()==='POST'&&!asked++?r.fulfill({status:403,json:{error:{code:'step_up_required',message:'Confirm your password to continue with this change.'}}}):r.continue());
    await p.click('[data-nav=users]');await p.click('[data-act=role-add]');await p.fill('#edit-form [name=name]',name);
    if(prompt){await p.check('[name=grant-read]');await p.click('#edit-form [type=submit]');await p.waitForSelector('#password-check[open]');await p.fill('#confirm-password','typed-by-first-person');}
    // The other tab changes the person without telling this one, as an older browser would.
    const two=await p.context().newPage();two.setDefaultTimeout(8000);await two.addInitScript(()=>{delete globalThis.BroadcastChannel;});await two.goto(DESK);await two.click('[data-act=sign-out]');await two.waitForSelector('#email');
    if(between){await look(p);await p.waitForSelector('#signed-out[open] #email');} // this tab looked while nobody was signed in, so it asks for a sign-in
    await two.fill('#email',EMAIL.U5);await two.fill('#password',PASSWORD);await two.click('button[type=submit]');await two.waitForSelector('.nav-item');
    await p.evaluate(()=>{globalThis.mixed=false;new MutationObserver(()=>{if(/Divya/.test(document.querySelector('.account-summary')?.textContent||'')&&(document.querySelector('#edit-form')||document.querySelector('#confirm-password')))globalThis.mixed=true;}).observe(document.body,{subtree:true,childList:true,characterData:true});document.dispatchEvent(new Event('visibilitychange'));window.dispatchEvent(new Event('visibilitychange'));});
    await p.waitForFunction(()=>/Divya/.test(document.querySelector('.account-summary')?.textContent||'')||document.querySelector('#signed-out[open]')); // an automatic refresh can also fall between the two sign-ins
    if(await p.locator('#signed-out').count()){assert(!/Divya/.test(await p.locator('.account-summary').textContent()));await signBack(p,'U5');await p.waitForFunction(()=>/Divya/.test(document.querySelector('.account-summary')?.textContent||''));}
    assert.equal(await p.evaluate(()=>globalThis.mixed),false);assert.equal(await p.locator('#confirm-password').count(),0);assert(!(await p.isVisible('#modal')));assert(!(await p.content()).includes(name));
    // The tab now works properly as the new person.
    await p.click('[data-nav=profile]');await p.waitForSelector('.fact-list');await p.click('[data-nav=customers]');await p.click('[data-act=customer-add]');await p.fill('#edit-form [name=name]','Tab '+stamp);await p.fill('#edit-form [name=email]',`tab${prompt}${between}.${stamp}@example.com`);await p.click('#edit-form [type=submit]');await p.waitForSelector('#modal',{state:'hidden'});
    await p.context().close();
   }
  }),
  check('answers meant for someone who signed in from another tab never show under the first name',async()=>{
   const p=await signIn('U1');await p.click('[data-nav=customers]');await p.waitForSelector('#customer-search');
   const marked=r=>r.fetch().then(async a=>r.fulfill({response:a,body:(await a.text()).replaceAll('Maya Rao','Second reader')}));
   const watch=()=>p.evaluate(()=>{globalThis.mixed=false;new MutationObserver(()=>{if(!/Divya/.test(document.querySelector('.account-summary')?.textContent||'Divya')&&/Second reader/.test(document.body.textContent))globalThis.mixed=true;}).observe(document.body,{subtree:true,childList:true,characterData:true});});
   // Covered by the sign-in page with a form behind it, while the other tab goes on as someone else.
   await p.click('[data-act=customer-add]');await p.fill('#edit-form [name=name]','Kept entry');await endSession(p);await look(p);await p.waitForSelector('#signed-out[open] #email');
   await p.route('**/v1/customers*',marked);await watch();const two=await p.context().newPage();two.setDefaultTimeout(8000);await two.addInitScript(()=>{delete globalThis.BroadcastChannel;});await two.goto(DESK);await two.fill('#email',EMAIL.U5);await two.fill('#password',PASSWORD);await two.click('button[type=submit]');await two.waitForSelector('.nav-item');await two.close();
   await look(p);await p.waitForTimeout(900);assert.equal(await p.evaluate(()=>globalThis.mixed),false);assert.equal(await p.locator('#signed-out[open]').count(),1);
   await p.unroute('**/v1/customers*');await signBack(p,'U1');assert.equal(await p.inputValue('#edit-form [name=name]'),'Kept entry');assert.match(await p.locator('.account-summary').textContent(),/Ramesh/);await p.keyboard.press('Escape');
   // Not covered: the first request after the change shows whose desk it is now.
   await p.click('[data-nav=dashboard]');await silent(p,'U5');await p.route('**/v1/customers*',marked);await watch();await p.click('[data-nav=customers]');
   await p.waitForFunction(()=>/Divya/.test(document.querySelector('.account-summary')?.textContent||''));assert.equal(await p.evaluate(()=>globalThis.mixed),false);
   await p.unroute('**/v1/customers*');await p.click('[data-nav=customers]');await p.waitForSelector('#customer-search');await p.context().close();
  }),
  check('late answers from the last person’s session do not touch the next person’s work',async()=>{
   for(const late of [{status:401,json:{error:{code:'sign_in_required',message:'Your session has ended.'}}},{status:403,json:{error:{code:'step_up_required',message:'Confirm your password.'}}},{status:200,json:{id:'x'}}]){
    const p=await signIn('U1');let release;const gate=new Promise(r=>{release=r;});
    await p.route('**/v1/admin/roles',async r=>{if(r.request().method()!=='POST')return r.continue();await gate;await r.fulfill(late);});
    await p.click('[data-nav=users]');await p.click('[data-act=role-add]');await p.fill('#edit-form [name=name]','Late '+stamp);await p.check('[name=grant-read]');await p.click('#edit-form [type=submit]');
    const two=await p.context().newPage();two.setDefaultTimeout(8000);await two.goto(DESK);await two.click('[data-act=sign-out]');await two.fill('#email',EMAIL.U5);await two.fill('#password',PASSWORD);await two.click('button[type=submit]');await two.waitForSelector('.nav-item');await two.close();
    await p.waitForFunction(()=>/Divya/.test(document.querySelector('.account-summary')?.textContent||'')||document.querySelector('#email'));
    if(await p.locator('#email').count()){await p.fill('#email',EMAIL.U5);await p.fill('#password',PASSWORD);await p.click('button[type=submit]');await p.waitForFunction(()=>/Divya/.test(document.querySelector('.account-summary')?.textContent||''));}
    await p.click('[data-nav=customers]');await p.click('[data-act=customer-add]');await p.fill('#edit-form [name=name]','Typing now');
    release();await p.waitForTimeout(500);
    assert.equal(await p.inputValue('#edit-form [name=name]'),'Typing now');assert.equal(await p.locator('#password-check[open]').count(),0);assert.equal(await p.locator('#signed-out').count(),0);assert(!/Role saved/.test(await p.locator('#toast').textContent()));
    await p.context().close();
   }
  }),
  check('a dropped connection while the person changes does not leave the tab stuck',async()=>{
   const p=await signIn('U1');p.expectDrop=true;await silent(p,'U2');await p.route('**/v1/session',r=>r.request().method()==='GET'?r.abort():r.continue(),{times:1});await look(p);
   await p.waitForFunction(()=>/Rithika/.test(document.querySelector('.account-summary')?.textContent||''));await p.click('[data-nav=customers]');await p.waitForSelector('#customer-search');
  }),
  check('the same person signs in again in another tab: the open form keeps working',async()=>{
   const p=await signIn('U1'),name='Again '+stamp;await p.click('[data-nav=users]');await p.click('[data-act=role-add]');await p.fill('#edit-form [name=name]',name);await p.check('[name=grant-read]');await silent(p,'U1');
   await p.click('#edit-form [type=submit]');await p.waitForSelector('#modal',{state:'hidden'});await p.click('[data-arg="Roles & permissions"]');await p.waitForSelector('text='+name);
  }),
  check('the next person starts on their own first page, and text typed just before signing out is kept for its writer',async()=>{
   const p=await signIn('U5');await p.goto(DESK+'/customers/CUS-104');await p.waitForSelector('#main h1');await endSession(p);await p.click('[data-nav=new]');await p.waitForSelector('#email');
   await p.goto(DESK+'/customers/CUS-104');await p.fill('#email',EMAIL.U5);await p.fill('#password',PASSWORD);await p.click('button[type=submit]');await p.waitForSelector('text=Maya Rao');
   await endSession(p);await p.click('[data-nav=masters]');await p.waitForSelector('#email');await p.fill('#email',EMAIL.U6);await p.fill('#password',PASSWORD);await p.click('button[type=submit]');await p.waitForSelector('.nav-item');assert(!/masters|CUS-104/.test(p.url()),p.url());
   const q=await signIn('U5');await q.goto(DESK+'/new?fresh=1');await q.waitForFunction(()=>document.querySelector('#intake-contact')?.value==='');await q.fill('#intake-contact','last-'+stamp);await q.click('[data-act=sign-out]');await q.waitForSelector('#email');
   const r=await signIn('U5');await r.goto(DESK+'/new');await r.waitForSelector('#intake-contact');await r.waitForFunction(v=>document.querySelector('#intake-contact').value===v,'last-'+stamp);await r.goto(DESK+'/new?fresh=1');await r.waitForTimeout(900);
  }),
  check('a reply from an earlier sign-in of the same person is dropped too',async()=>{
   const p=await signIn('U1');let release;const gate=new Promise(r=>{release=r;});await p.route('**/v1/admin/roles',async r=>{if(r.request().method()!=='POST')return r.continue();await gate;await r.fulfill({status:200,json:{id:'x'}});});
   await p.click('[data-nav=users]');await p.click('[data-act=role-add]');await p.fill('#edit-form [name=name]','Early '+stamp);await p.check('[name=grant-read]');await p.click('#edit-form [type=submit]');
   for(const [id,who] of [['U2','Rithika'],['U1','Ramesh']]){await silent(p,id);await look(p);await p.waitForFunction(w=>(document.querySelector('.account-summary')?.textContent||'').includes(w),who);}
   await p.click('[data-nav=customers]');await p.click('[data-act=customer-add]');await p.fill('#edit-form [name=name]','Still typing');release();await p.waitForTimeout(500);assert.equal(await p.inputValue('#edit-form [name=name]'),'Still typing');
  }),
  check('the password prompt survives the same person signing in again elsewhere; one save',async()=>{
   const p=await signIn('U1'),name='Prompt '+stamp;let asked=0,saves=0;await p.route('**/v1/admin/roles',r=>{if(r.request().method()!=='POST')return r.continue();if(!asked++)return r.fulfill({status:403,json:{error:{code:'step_up_required',message:'Confirm your password to continue with this change.'}}});saves++;return r.continue();});
   await p.click('[data-nav=users]');await p.click('[data-act=role-add]');await p.fill('#edit-form [name=name]',name);await p.check('[name=grant-read]');await p.click('#edit-form [type=submit]');await p.waitForSelector('#password-check[open]');await silent(p,'U1');
   await p.fill('#confirm-password',PASSWORD);await p.click('#password-check [type=submit]');await p.waitForSelector('#modal',{state:'hidden'});await p.click('[data-arg="Roles & permissions"]');await p.waitForSelector('text='+name);assert.equal(saves,1);
  }),
  check('after a reload too, the next person does not open the last person’s page',async()=>{
   const p=await signIn('U5');await p.goto(DESK+'/customers/CUS-104');await p.waitForSelector('text=Maya Rao');await endSession(p);await p.reload();await p.fill('#email',EMAIL.U3);await p.fill('#password',PASSWORD);await p.click('button[type=submit]');await p.waitForSelector('.nav-item');assert(!p.url().includes('CUS-104'),p.url());
   const q=await open(DESK+'/customers/CUS-104');await q.fill('#email',EMAIL.U3);await q.fill('#password',PASSWORD);await q.click('button[type=submit]');await q.waitForSelector('text=Maya Rao'); // a link opened in a new tab still works
  }),
  check('demo: two tabs choosing a role at the same instant both keep working',async()=>{
   if(!process.env.PHOENIX_DEMO)return 'not run: no demo desk given';
   for(let i=0;i<8;i++){
    const p=await open(DEMO),two=await p.context().newPage();two.setDefaultTimeout(8000);await two.goto(DEMO);for(const x of [p,two])await x.waitForSelector('#demo-user option[value=U5]',{state:'attached'});
    await Promise.all([p.selectOption('#demo-user','U1'),two.selectOption('#demo-user','U5')]);await p.waitForTimeout(1500);
    let seen;for(const end=Date.now()+8000;Date.now()<end;await p.waitForTimeout(200)){ // the session can still change while the machine is busy
     const real=await p.evaluate(async()=>(await(await fetch('/v1/session')).json()).userId);seen=[real];for(const x of [p,two])seen.push(await x.evaluate(()=>document.querySelector('#demo-user')?.value).catch(()=>null));if(seen[0]&&seen[1]===seen[0]&&seen[2]===seen[0])break;}
    assert(seen[1]===seen[0]&&seen[2]===seen[0],'Session and tabs differ: '+seen);await p.context().close();
   }
  }),
  check('demo: quick role choices end on the last one, with a working session',async()=>{
   if(!process.env.PHOENIX_DEMO)return 'not run: no demo desk given';
   for(const [order,gap,slow] of [[['U1','U5'],0,0],[['U5','U1','U2'],0,0],[['U3','U1','U5'],60,0],[['U1','U5'],150,600],[['U5','U3','U1'],150,900]]){
    const p=await open(DEMO);await p.waitForSelector('#demo-user option[value=U5]',{state:'attached'});let n=0;
    await p.route('**/v1/demo/session',async r=>{const reply=await r.fetch();if(!n++&&slow)await new Promise(f=>setTimeout(f,slow));await r.fulfill({response:reply});});
    let last='';for(const id of order){if(await p.locator('#demo-user').count()){await p.selectOption('#demo-user',id);last=id;}await p.waitForTimeout(gap);} // the menu is away for a moment while a person loads
    await p.waitForFunction(id=>document.querySelector('#demo-user')?.value===id,last);await p.waitForTimeout(slow+500);
    assert.equal(await p.inputValue('#demo-user'),last);assert.equal(await p.evaluate(async()=>(await(await fetch('/v1/session')).json()).userId),last);
    await p.click('[data-nav=customers]');await p.click('[data-act=customer-add]');await p.fill('#edit-form [name=name]','Quick demo');await p.fill('#edit-form [name=email]',`quick${Math.random().toString(36).slice(2)}@example.com`);await p.click('#edit-form [type=submit]');await p.waitForSelector('#modal',{state:'hidden'});await p.context().close();
   }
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
 await check('two tabs: the next person never sees the last person’s searches, page or records',async()=>{
  const one=await signIn('U7'),two=await one.context().newPage();two.setDefaultTimeout(8000);
  await one.click('[data-nav=customers]');await one.fill('#customer-search','PRIVATE-FINANCE');await one.waitForTimeout(400);
  await one.fill('#customer-search','maya');await one.click('[data-act=customer][data-arg=CUS-104]');await one.waitForSelector('h1:has-text("Maya")');
  await two.goto(DESK);await two.click('[data-act=sign-out]');await one.waitForSelector('#email',{timeout:3000}); // follows at once, without being touched
  await two.fill('#email',EMAIL.U3);await two.fill('#password',PASSWORD);await two.click('button[type=submit]');await two.waitForSelector('.nav-item');
  // A tab that missed the message still notices on its next check.
  const late=await one.context().newPage();late.setDefaultTimeout(8000);await late.addInitScript(()=>{delete globalThis.BroadcastChannel;});await late.goto(DESK);await late.waitForSelector('.nav-item');
  await late.click('[data-nav=customers]');await late.fill('#customer-search','PRIVATE-BRINDA');await late.waitForTimeout(400);
  const frames=[];await late.exposeFunction('seen',t=>frames.push(t));
  await two.click('[data-act=sign-out]');await two.fill('#email',EMAIL.U7);await two.fill('#password',PASSWORD);await two.click('button[type=submit]');await two.waitForSelector('.nav-item');
  await late.evaluate(()=>{new MutationObserver(()=>{const who=document.querySelector('.account-summary')?.textContent||'';globalThis.seen(who+'|'+(document.querySelector('#customer-search')?.value||''));}).observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true});window.dispatchEvent(new Event('visibilitychange'));document.dispatchEvent(new Event('visibilitychange'));});
  await late.waitForFunction(()=>/Vijaykumar/.test(document.querySelector('.account-summary')?.textContent||''));
  assert(!frames.some(f=>/Vijaykumar.*PRIVATE-BRINDA/.test(f)),'The new person was shown the last search');
  await late.click('[data-nav=customers]');assert.equal(await late.inputValue('#customer-search'),'');
  await one.context().close();
 });
 await check('automatic refresh is marked as background work',async()=>{
  const p=await signIn('U2');const [r]=await Promise.all([p.waitForRequest(q=>q.url().endsWith('/v1/me')),p.reload()]);assert.equal(r.headers()['x-background'],'1');
 });
 assert(DESK);
});
