// M07 Ticket Requests: asking, three-step decisions, independent review, duplicates, revisions and return waivers.
const {suite,assert,noOverflow,DESK}=require('./harness.cjs');
suite('requests',async({signIn,check,shot})=>{
 const [rithika,brinda,naveen,divya,ravi,finance]=await Promise.all(['U2','U3','U4','U5','U6','U7'].map(id=>signIn(id)));
 const submit=p=>p.click('#edit-form [type=submit]'),closed=p=>p.waitForSelector('#modal',{state:'hidden'});
 const refused=(p,re)=>p.waitForFunction(s=>new RegExp(s).test([...document.querySelectorAll('#modal .form-error')].map(e=>e.textContent).join(' ')),re);
 const toast=(p,t)=>p.waitForFunction(s=>document.querySelector('#toast.show')?.textContent.includes(s),t);
 const title=(p,t)=>p.waitForFunction(s=>document.querySelector('#modal[open] #modal-title')?.textContent.includes(s),t);
 const dialog=p=>p.locator('#modal').innerText(),ticket=async(p,id)=>{await p.goto(DESK+'/tickets/'+id);await p.waitForSelector('[data-act=requests-ticket]');};
 const work=async(p,id)=>{await ticket(p,id);const b=p.locator('[data-act=claim]');if((await b.innerText())==='Start working'){await b.click();await p.waitForFunction(()=>document.querySelector('[data-act=claim]')?.textContent==='Stop working');}};
 const list=async(p,q='')=>{await p.goto(DESK+'/requests/services');await p.waitForSelector('#queue-search');if(q){await p.fill('#queue-search',q);await p.keyboard.press('Enter');await p.waitForFunction(s=>document.querySelector('#main tbody [data-act=approval]')&&document.querySelectorAll('#main tbody tr').length<4&&document.querySelector(`[data-act=approval][data-arg="${s}"]`),q);}};
 const openRequest=async(p,id)=>{await list(p,id);await p.click(`[data-act=approval][data-arg="${id}"]`);await p.waitForSelector('#modal[open]');};
 const newest=async p=>{await p.waitForURL(/requests\/services\?ticket=/);await p.waitForFunction(()=>/Pending decision/.test(document.querySelector('#main tbody tr')?.textContent||''));return p.locator('#main tbody [data-act=approval]').first().getAttribute('data-arg');};
 const ask=async(p,kind,condition)=>{await p.click('[data-act=service]');await p.waitForSelector('#service-line-editor');if(kind)await p.selectOption('#kind',kind);if(condition)await p.selectOption('#condition',condition);};
 const finish=async(p,reason)=>{await p.fill('#reason',reason);await p.check('[name=orderVerified]');await submit(p);};
 const decide=async(p,id,result,note,before)=>{await openRequest(p,id);await p.click('[data-act=approval-next]');await p.waitForSelector('#decision-form');if(result!=='Approve')await p.selectOption('#result',result);await p.fill('#reason',note);if(before)await before();await p.click('#decision-form [type=submit]');await p.waitForSelector('[data-act=decision-save]');};
 const confirm=async p=>{await p.click('[data-act=decision-save]');await closed(p);await toast(p,'recorded together');};
 let ret,swap,extra;

 await check('list: scope, state and next owner; search and ticket filter',async()=>{
  await rithika.click('[data-nav=requests]');await rithika.waitForSelector('text=Approval request AR-104');const text=await rithika.locator('#main').innerText();
  for(const t of ['Return approval · Revision 1','Replacement approval','Cancellation approval','Dispatch: ','Pending decision','Need information'])assert(text.includes(t),t);
  await shot(rithika,'list');await list(rithika,'AR-208');assert.equal(await rithika.locator('#main tbody tr').count(),1);
  await ticket(rithika,'DEMO-104');await rithika.click('[data-act=requests-ticket]');await rithika.waitForSelector('[data-act=requests]');
  await rithika.fill('#queue-search','');await rithika.keyboard.press('Enter');await rithika.waitForSelector('text=Approval request AR-104');assert.equal(await rithika.locator('#main tbody tr').count(),1);
  await rithika.click('[data-act=requests]');await rithika.waitForSelector('text=Approval request AR-520');
 });
 await check('a role without service work sees no request button, and the list stays readable',async()=>{
  await ticket(finance,'DEMO-104');assert.equal(await finance.locator('[data-act=service]').count(),0);await openRequest(finance,'AR-208');await title(finance,'Awaiting decision');assert.equal(await finance.locator('#modal [data-act=approval-next]').count(),0);await finance.keyboard.press('Escape');
 });
 await check('a colleague is working on the ticket: takeover is offered instead of the form',async()=>{
  await ticket(rithika,'DEMO-104');await rithika.click('[data-act=service]');await title(rithika,'Take over from Brinda');await rithika.keyboard.press('Escape');
  await openRequest(rithika,'AR-104');await rithika.click('[data-act=revise]');await rithika.waitForURL('**/tickets/DEMO-104');await title(rithika,'Take over from Brinda');await rithika.keyboard.press('Escape');
 });
 await check('return request: product search, second line, missing tick refused, entries kept',async()=>{
  await work(rithika,'DEMO-800');await ask(rithika);await rithika.fill('#search-items','tap');const shown=await rithika.locator('#items-product-0 option').allInnerTexts();assert(shown.length>=2&&shown.slice(1).every(x=>/tap/i.test(x)),String(shown));
  await rithika.selectOption('#items-product-0',{index:1});await rithika.fill('#items-qty-0','2');await rithika.click('[data-add-line=items]');await rithika.fill('#search-items','');await rithika.selectOption('#items-product-1','SKU-1');await shot(rithika,'request-form');
  await rithika.fill('#reason','Wrong size');await submit(rithika);assert(await rithika.isVisible('#edit-form'));assert.equal(await rithika.inputValue('#items-qty-0'),'2');
  await rithika.click('[data-remove-line="items:0"]');assert.equal(await rithika.inputValue('#items-product-0'),'SKU-1');await finish(rithika,'Wrong size');await toast(rithika,'Request submitted');ret=await newest(rithika);
 });
 await check('a manager asks for information; the agent answers; the same revision is approved',async()=>{
  await decide(naveen,ret,'Need information','Which size is needed?');await shot(naveen,'confirm');await confirm(naveen);
  await openRequest(rithika,ret);await title(rithika,'Information needed');await rithika.click('[data-act=answer-request]');await rithika.fill('#answer','Eight litres');await submit(rithika);await closed(rithika);
  await decide(naveen,ret,'Approve','Agreed');await confirm(naveen);await openRequest(naveen,ret);await title(naveen,'Revision 1');assert((await dialog(naveen)).includes('CS response: Eight litres'));await naveen.keyboard.press('Escape');
 });
 await check('two managers have the same decision open: the second is told to look again',async()=>{
  await work(rithika,'DEMO-818');await ask(rithika,'Cancellation');await rithika.selectOption('#items-product-0','SKU-2');await finish(rithika,'Changed mind');const id=await newest(rithika);
  await decide(naveen,id,'Approve','Stop it');await decide(divya,id,'Reject','Too late');await confirm(naveen);await divya.click('[data-act=decision-save]');await refused(divya,'request changed|pending decision');await shot(divya,'stale-decision');await divya.keyboard.press('Escape');
 });
 await check('MD-01 a manager cannot decide their own no-return request; the attempt is listed',async()=>{
  await work(naveen,'DEMO-806');await ask(naveen,'Replacement','Replace without a return');
  assert.equal(await naveen.locator('#items-product-0').count(),0);const owners=await naveen.locator('#owner option').allInnerTexts();assert(owners.length&&!owners.some(x=>x.startsWith('Naveen')),String(owners));
  await naveen.fill('#exceptionReason','Unsafe to post');await naveen.selectOption('#out-product-0','SKU-1');await naveen.selectOption('#owner','U5');await shot(naveen,'no-return-form');await finish(naveen,'Cracked chamber');swap=await newest(naveen);
  await openRequest(naveen,swap);await title(naveen,'Independent approval required');await shot(naveen,'own-request');await naveen.keyboard.press('Escape');
  await openRequest(divya,swap);await divya.click('#modal summary');assert((await dialog(divya)).includes('Self-review refused'));await divya.keyboard.press('Escape');
 });
 await check('MD-01 the other manager must confirm the exception, then it is approved with their name',async()=>{
  await openRequest(divya,swap);await divya.click('[data-act=approval-next]');await divya.fill('#reason','Photo checked');await divya.click('#decision-form [type=submit]');assert(await divya.isVisible('#decision-form'));
  await divya.selectOption('#result','Reject');assert.equal(await divya.locator('#waiverConfirmed').count(),0);await divya.selectOption('#result','Approve');await divya.check('#waiverConfirmed');await divya.click('#decision-form [type=submit]');await divya.click('[data-act=approval-back]');assert(await divya.isChecked('#waiverConfirmed'));assert.equal(await divya.inputValue('#reason'),'Photo checked');
  await divya.click('#decision-form [type=submit]');await confirm(divya);await openRequest(divya,swap);assert(/No-return exception approved[\s\S]*Approved by Divya/.test(await dialog(divya)));await shot(divya,'approved-exception');await divya.keyboard.press('Escape');
 });
 await check('MD-02 the same fault again: refused as a second replacement, joined to the first',async()=>{
  await work(naveen,'DEMO-806');await ask(naveen,'Replacement','Replace without a return');await naveen.waitForSelector('#prior-replacements');await naveen.fill('#exceptionReason','Same fault');await naveen.selectOption('#out-product-0','SKU-1');await naveen.selectOption('#owner','U5');await finish(naveen,'Customer called again');
  await refused(naveen,'Existing replacement found');await shot(naveen,'duplicate');await naveen.click(`[data-act=duplicate-replacement][data-arg="${swap}"]`);await toast(naveen,'No extra shipment requested');await title(naveen,'Replacement approval');await naveen.keyboard.press('Escape');
  await ticket(naveen,'DEMO-806');await naveen.click(`[data-act=approval][data-arg="${swap}"]`);await title(naveen,'Replacement approval');await naveen.keyboard.press('Escape');
 });
 await check('a revision is rejected: the approved scope and its return stay in effect',async()=>{
  await ticket(brinda,'DEMO-104');await brinda.click('[data-act=requests-ticket]');await brinda.click('[data-act=approval][data-arg="AR-104"]');await brinda.click('[data-act=revise]');await title(brinda,'Revision 2');await brinda.click('[data-add-line=items]');
  const n=await brinda.locator('[data-line-product]').count()-1;await brinda.selectOption('#items-product-'+n,'SKU-2');await finish(brinda,'One more item');await toast(brinda,'Request submitted');extra=await newest(brinda);
  await openRequest(brinda,'AR-104');await title(brinda,'Previous approval revision');await brinda.click('#modal [data-act=approval]');await title(brinda,'Awaiting decision');await brinda.keyboard.press('Escape');
  await decide(naveen,extra,'Reject','Not covered');await confirm(naveen);await openRequest(brinda,extra);await title(brinda,'Amendment rejected');await brinda.click('#modal [data-act=approval]');await brinda.click('#modal [data-act=return]');await title(brinda,'RMA-7001');assert.equal(await brinda.locator('#modal .callout.error').count(),0);await shot(brinda,'return');await brinda.keyboard.press('Escape');
 });
 await check('the rejection shows on My work until the customer is told',async()=>{
  const count=async()=>{await naveen.goto(DESK+'/');const card=naveen.locator('[data-act=task-view][data-arg=Rejected] strong').first();await card.waitFor();return Number((await card.innerText()).match(/\d+/)[0]);};
  assert(await count()>0);await naveen.locator('[data-act=task-view][data-arg=Rejected]').first().click();await naveen.waitForSelector('tr:has-text("DEMO-104") [data-act=task-open]');
 });
 await check('return waiver: asked by logistics, questioned, answered, approved; receipts unchanged',async()=>{
  await ravi.goto(DESK+'/requests/services?ticket=DEMO-611');await ravi.click('[data-act=approval][data-arg="AR-611"]');await ravi.click('#modal [data-act=return]');await title(ravi,'RMA-7003');const before=await ravi.locator('#modal table').first().innerText();
  await ravi.click('[data-act=waiver-request]');await ravi.fill('#reason','Lost by carrier');await ravi.fill('#evidence','Claim C-1');await shot(ravi,'waiver-request');await submit(ravi);await title(ravi,'Return waiver · WV-');const id=(await ravi.locator('#modal-title').innerText()).split(' ').at(-1);await ravi.keyboard.press('Escape');
  const find=async p=>{await p.goto(DESK+'/requests/waivers');await p.click(`[data-act=waiver][data-arg="${id}"]`);await p.waitForSelector('#modal[open]');};
  await find(naveen);await naveen.selectOption('#result','Need information');assert.equal(await naveen.locator('#collection-confirmed').count(),0);await naveen.fill('#note','Send the claim letter');await submit(naveen);await naveen.click('#waiver-save');await title(naveen,'Return waiver');await naveen.keyboard.press('Escape');
  await find(ravi);await ravi.click('[data-act=waiver-answer]');await ravi.fill('#note','Letter attached');await submit(ravi);await title(ravi,'Return waiver');await ravi.keyboard.press('Escape');
  await find(naveen);await naveen.fill('#note','Letter checked');await naveen.check('#collection-confirmed');await submit(naveen);await naveen.click('#waiver-save');await naveen.waitForSelector('#modal .callout.good');await shot(naveen,'waiver-approved');
  await naveen.click('#modal [data-act=return]');await title(naveen,'RMA-7003');const rows=t=>t.split('\n').filter(x=>/^\d/.test(x.trim())).join('|');const after=await naveen.locator('#modal table').first().innerText();assert.notEqual(rows(before),rows(after));await naveen.keyboard.press('Escape');
 });
 await check('"Open related action" on a decision leads to the request, on a waiver update to the ticket',async()=>{
  await ticket(naveen,'DEMO-208');await naveen.locator('tr',{hasText:'AR-208'}).locator('[data-act=task-open]').click();await naveen.click('[data-act=task-source]');await title(naveen,'Review replacement approval');await naveen.keyboard.press('Escape');
  await ticket(naveen,'DEMO-611');await naveen.locator('tr',{hasText:'Tell customer which return quantities are waived'}).locator('[data-act=task-open]').click();await naveen.click('[data-act=task-source]');await closed(naveen);assert(naveen.url().endsWith('/tickets/DEMO-611'));
  await naveen.goto(DESK+'/tasks');const row=naveen.locator('tr',{has:naveen.locator('[data-act=ticket]')}).filter({hasText:/ · ticket/}).first(),id=await row.locator('[data-act=ticket]').innerText();await row.locator('[data-act=task-open]').click();await naveen.click('[data-act=task-source]');await naveen.waitForURL('**/tickets/'+id);
 });
 await check('keyboard only: open, continue, decide and go back',async()=>{
  await list(naveen,'AR-520');await naveen.focus('[data-act=approval][data-arg="AR-520"]');await naveen.keyboard.press('Enter');await naveen.waitForSelector('[data-act=approval-next]');await naveen.focus('[data-act=approval-next]');await naveen.keyboard.press('Enter');await naveen.waitForSelector('#decision-form');
  assert(await naveen.evaluate(()=>document.querySelector('#modal').contains(document.activeElement)));await naveen.keyboard.press('Escape');await closed(naveen);
 });
 const decision=async(p,id)=>{await openRequest(p,id);await p.click('[data-act=approval-next]');await p.waitForSelector('#decision-form');};
 const pending=(p,id)=>p.evaluate(x=>fetch('/v1/requests/'+x).then(r=>r.json()).then(r=>r.status),id);
 let late;
 await check('a decision covers only what step 1 showed; Back reads the request again',async()=>{
  await work(rithika,'DEMO-812');await ask(rithika,'Cancellation');await rithika.selectOption('#items-product-0','SKU-1');await finish(rithika,'ORIGINAL reason');late=await newest(rithika);
  await openRequest(naveen,late);await decide(divya,late,'Need information','Are you sure?');await confirm(divya);
  await openRequest(rithika,late);await rithika.click('[data-act=answer-request]');await rithika.fill('#answer','DO NOT APPROVE');await submit(rithika);await closed(rithika);
  await naveen.click('[data-act=approval-next]');await naveen.waitForFunction(()=>document.querySelector('#modal')?.textContent.includes('DO NOT APPROVE'));assert(await naveen.isVisible('[data-act=approval-next]'));
  await naveen.click('[data-act=approval-next]');await naveen.fill('#reason','Read it now');await naveen.click('#decision-form [type=submit]');
  await decide(divya,late,'Need information','One more thing');await confirm(divya);
  await naveen.click('[data-act=decision-save]');await refused(naveen,'changed|pending');await naveen.click('[data-act=approval-back]');await title(naveen,'Information needed');await naveen.keyboard.press('Escape');
  await openRequest(rithika,late);await rithika.click('[data-act=answer-request]');await rithika.fill('#answer','Yes');await submit(rithika);await closed(rithika);
 });
 await check('a double click on "Review decision" never records it; a second Enter keeps the dialog',async()=>{
  await naveen.setViewportSize({width:1440,height:1000});await decision(naveen,late);await naveen.fill('#reason','Twice');await naveen.dblclick('#decision-form [type=submit]');await naveen.waitForSelector('[data-act=decision-save]');await naveen.waitForTimeout(700);
  assert(await naveen.isVisible('[data-act=decision-save]'));assert.equal(await pending(naveen,late),'Pending decision');
  await naveen.click('[data-act=approval-back]');await naveen.waitForSelector('#decision-form');await naveen.focus('#decision-form [type=submit]');await naveen.keyboard.press('Enter');await naveen.keyboard.press('Enter');await naveen.waitForTimeout(700);assert(await naveen.isVisible('[data-act=decision-save]'));
 });
 await check('saving: Back waits; a loss after Escape is reported, a success too',async()=>{
  const slow=async(answer)=>{await naveen.unroute('**/decision').catch(()=>{});await naveen.route('**/decision',async r=>{if(r.request().method()!=='POST')return r.continue();await new Promise(f=>setTimeout(f,900));await answer(r);});};
  naveen.expectDrop=true;await slow(r=>r.abort());await naveen.click('[data-act=decision-save]');await naveen.waitForFunction(()=>document.querySelector('[data-act=decision-save]').textContent==='Saving…');await naveen.click('[data-act=approval-back]',{force:true});assert(await naveen.isVisible('[data-act=decision-save]'));
  await naveen.keyboard.press('Escape');await toast(naveen,'may not have been saved');assert.equal(await pending(naveen,late),'Pending decision');
  await slow(r=>r.continue());await decision(naveen,late);await naveen.fill('#reason','Agreed');await naveen.click('#decision-form [type=submit]');await naveen.click('[data-act=decision-save]');await naveen.keyboard.press('Escape');await toast(naveen,'recorded together');await naveen.unroute('**/decision');assert.equal(await pending(naveen,late),'Approved');
 });
 await check('step 2: a past deadline is refused there; a changed choice needs its tick again',async()=>{
  await work(rithika,'DEMO-824');await ask(rithika,'Replacement','Replace without a return');await rithika.fill('#exceptionReason','Kept text');await rithika.selectOption('#condition',{index:0});await rithika.selectOption('#condition','Replace without a return');assert.equal(await rithika.inputValue('#exceptionReason'),'Kept text');
  await rithika.selectOption('#kind','Return');await rithika.selectOption('#kind','Replacement');await rithika.selectOption('#condition','Replace without a return');assert.equal(await rithika.inputValue('#exceptionReason'),'Kept text');
  await rithika.selectOption('#out-product-0','SKU-2');await finish(rithika,'Leaks');const id=await newest(rithika);
  await decision(naveen,id);const due=await naveen.inputValue('#due');await naveen.fill('#reason','Fine');await naveen.check('#waiverConfirmed');await naveen.fill('#due','2020-01-01T10:00');await naveen.click('#decision-form [type=submit]');await naveen.waitForFunction(()=>document.querySelector('#decision-error')?.textContent.includes('future deadline'));
  await naveen.fill('#due',due);await naveen.click('#decision-form [type=submit]');await naveen.click('[data-act=approval-back]');assert(await naveen.isChecked('#waiverConfirmed'));await naveen.selectOption('#result','Reject');await naveen.selectOption('#result','Approve');assert(!await naveen.isChecked('#waiverConfirmed'));await naveen.keyboard.press('Escape');
 });
 await check("an earlier search does not hide a ticket's own requests",async()=>{
  await list(rithika,'AR-208');await rithika.click('[data-nav=tickets]');await ticket(rithika,'DEMO-104');await rithika.click('[data-act=requests-ticket]');await rithika.waitForSelector('text=Approval request AR-104');assert.equal(await rithika.inputValue('#queue-search'),'');
 });
 for(const width of [390,320])await check(`${width}px: list, form and decision fit the screen`,async()=>{
  const p=await signIn('U4',{width,height:800,touch:true});await p.goto(DESK+'/requests/services');await p.waitForSelector('[data-act=approval]');await noOverflow(p);await shot(p,'list-'+width);
  await p.fill('#queue-search','AR-520');await p.keyboard.press('Enter');await p.waitForFunction(()=>document.querySelectorAll('#main tbody tr').length===1);await p.click('[data-act=approval]');await p.click('[data-act=approval-next]');await p.waitForSelector('#decision-form');const fits=()=>p.evaluate(()=>{const m=document.querySelector('.modal-body'),edge=m.getBoundingClientRect().right-parseFloat(getComputedStyle(m).paddingRight);return m.scrollWidth<=m.clientWidth+1&&![...m.querySelectorAll('.form-grid *')].some(e=>e.getBoundingClientRect().right>edge+1);});assert(await fits());await shot(p,'decision-'+width);await p.keyboard.press('Escape');
  await work(p,'DEMO-806');await p.click('[data-act=service]');await p.waitForSelector('#service-line-editor');await p.selectOption('#kind','Replacement');assert(await fits());await shot(p,'form-'+width);await p.context().close();
 });
});
