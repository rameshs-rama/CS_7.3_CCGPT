// M03 Calls: one simulated call from ringing to its follow-up, the right caller, stops, safety, roles and small screens.
const {suite,assert,noOverflow,DESK}=require('./harness.cjs');
suite('calls',async({signIn,check,shot})=>{
 const [cs,peer,admin]=await Promise.all([signIn('U2'),signIn('U3'),signIn('U1')]);
 const text=(p,s='#main')=>p.locator(s).innerText();
 const has=(p,t,s='#modal')=>p.waitForFunction(([t,s])=>document.querySelector(s)?.innerText.includes(t),[t,s]);
 const toast=(p,t)=>p.waitForFunction(s=>document.querySelector('#toast.show')?.textContent.includes(s),t);
 const refused=(p,t)=>p.waitForFunction(s=>document.querySelector('#form-error')?.textContent.includes(s),t);
 const list=async p=>{await p.goto(DESK+'/calls');await p.waitForSelector('#main .card');};
 const ticket=async(p,id)=>{await p.goto(DESK+'/tickets/'+id);await p.waitForSelector('.v7-context');};
 const save=p=>p.click('#edit-form [type=submit]');
 const shown=async p=>{await p.waitForSelector('#modal .fact-list');return (await text(p,'#modal-title')).split(' · ')[1];};
 const sample=async(p,who,result='Missed')=>{await list(p);await p.click('[data-act=ct-incoming]');await p.selectOption('#sample',who);await p.selectOption('#outcome',result);await save(p);return shown(p);};
 const open=async(p,id)=>{await list(p);await p.click(`[data-act=ct-detail][data-arg="${id}"]`);assert.equal(await shown(p),id);};
 const claim=async(p,id)=>{await ticket(p,id);if((await text(p,'[data-act=claim]'))==='Start working'){await p.click('[data-act=claim]');await p.waitForFunction(()=>document.querySelector('[data-act=claim]')?.innerText==='Stop working');}};
 const event=(p,outcome)=>p.click(`#modal [data-act=ct-event][data-arg*="|${outcome}|"]`);
 const link=async(p,ticketId,evidence='')=>{await p.click('[data-act=ct-link]');await p.waitForSelector('#ticketId');await p.selectOption('#ticketId',ticketId);await p.check('[name=identityConfirmed]');await p.fill('#identityEvidence',evidence);await save(p);};
 const dispose=async(p,what,note='')=>{await p.click('[data-act=ct-disposition]');await p.waitForSelector('#disposition');await p.selectOption('#disposition',what);if(note)await p.fill('#note',note);};
 let first;

 await check('the page explains the simulation and offers a sample only to the mapped agent',async()=>{
  await list(cs);const seen=await text(cs);assert(seen.includes('simulation only')&&seen.includes('No calls yet.'));
  await list(peer);assert.equal(await peer.locator('[data-act=ct-incoming],[data-act=ct-setup]').count(),0);
  await list(admin);assert.deepEqual([await admin.locator('[data-act=ct-incoming]').count(),await admin.locator('[data-act=ct-setup]').count()],[0,1]);
 });
 await check('C18 a missed call is recorded once with a callback, and a colleague may only read it',async()=>{
  first=await sample(cs,'Known USA customer');await has(cs,'One phone match — verify caller');await has(cs,'Outstanding');await shot(cs,'missed');
  await open(peer,first);assert((await text(peer,'#modal')).includes('Zara Ali'));assert.equal(await peer.locator('#modal .modal-actions button').count(),1);
  await cs.goto(DESK+'/tasks');await cs.fill('#task-search',first);await cs.keyboard.press('Enter');const row=cs.locator('tr',{hasText:first}).filter({hasText:'Return missed customer call'});await row.locator('[data-act=task-open]').click();await cs.click('[data-act=task-source]');await has(cs,'Call · '+first,'#modal-title');
 });
 await check('a call needs a claimed ticket and shows the recorded number only',async()=>{
  await ticket(cs,'DEMO-803');await cs.click('[data-act=ct-outbound]');await cs.waitForSelector('#phone');assert.equal(await cs.locator('#phone').getAttribute('readonly')!==null,true);await save(cs);await refused(cs,'Start working on this ticket before');
  await ticket(peer,'DEMO-803');await peer.click('[data-act=ct-outbound]');await save(peer);await refused(peer,'mapped call agent');
 });
 await check('an outbound call goes from the agent to the customer, and its questions reach the ticket',async()=>{
  await claim(cs,'DEMO-803');await cs.click('[data-act=ct-outbound]');await save(cs);await shown(cs);await has(cs,'Agent ringing (demo)');
  await event(cs,'Agent answered');await has(cs,'Customer ringing (demo)');await event(cs,'Customer answered');await has(cs,'In progress (demo)');await shot(cs,'in-progress');await event(cs,'Completed');await has(cs,'Completed (demo)');const id=await shown(cs);
  await cs.click('[data-act=ct-questions]');await cs.waitForSelector('#modal .qe');await has(cs,'Linked call '+id);assert(cs.url().endsWith('/tickets/DEMO-803'));await cs.click('#modal [data-topic-index="0"]');await save(cs);await toast(cs,'Ticket status unchanged');await has(cs,'Call '+id,'#main');
  await open(cs,id);await dispose(cs,'Question answered','Explained the size');await save(cs);await has(cs,'Explained the size');await has(cs,'No callback promised');assert.equal(await cs.locator('[data-act=ct-disposition]').count(),0);
 });
 await check('C03 an unknown caller is linked only with evidence of who they are',async()=>{
  await claim(cs,'DEMO-702');const id=await sample(cs,'Unknown USA caller');await has(cs,'No exact phone match.');await link(cs,'DEMO-702');await refused(cs,'Record identity evidence');
  await cs.fill('#identityEvidence','Confirmed the order email');await save(cs);await has(cs,'Explicitly linked by agent');assert.equal(await shown(cs),id);
 });
 await check('C19 a new ticket from a call keeps the caller, waits for the check, then links',async()=>{
  const id=await sample(cs,'Known USA customer');await cs.click('[data-act=ct-new]');await toast(cs,'Verify the caller.');await cs.waitForFunction(()=>document.querySelector('#intake-contact')?.value==='+12025550103');
  await cs.click('[data-act=intake-proceed]');await cs.waitForSelector('#new-form');assert.equal(await cs.inputValue('#channel'),'Call');assert.equal(await cs.locator('#new-form [value=another]').count(),0);
  await cs.selectOption('#channel','Chat');await cs.locator('[data-act=intake-change]').first().click();await cs.fill('#intake-contact','+1 202 555 0103');await cs.click('[data-act=intake-proceed]');await cs.waitForSelector('#new-form');assert.equal(await cs.inputValue('#channel'),'Call');
  await cs.waitForTimeout(900);await cs.reload();await cs.waitForSelector('#new-form');assert.equal(await cs.inputValue('#channel'),'Call');
  await cs.click('#new-form [data-topic-index="0"]');await cs.click('#new-form [value=open]');await cs.waitForURL('**/tickets/*');await has(cs,'Verify the caller and link '+id,'#main');const made=cs.url().split('/').pop();await cs.click('[data-act=ct-detail]');assert.equal(await shown(cs),id);
  await open(cs,id);await cs.click('[data-act=ct-new]');await cs.waitForURL('**/tickets/'+made);await toast(cs,'Review this pending ticket first.');
  await claim(cs,made);await open(cs,id);await cs.click('[data-act=ct-link]');await has(cs,'awaiting review on '+made);assert.equal(await cs.locator('#ticketId option').count(),2);await cs.selectOption('#ticketId',made);await cs.check('[name=identityConfirmed]');await save(cs);await has(cs,'Explicitly linked by agent');
  await ticket(cs,made);assert(!(await text(cs)).includes('Verify the caller and link'));await has(cs,'Call '+id,'#main');
 });
 await check('a query about something else never carries the call with it',async()=>{
  const id=await sample(cs,'Unknown USA caller');await cs.click('[data-act=ct-new]');await has(cs,'Started from call '+id,'#draft-call');await cs.waitForTimeout(900);
  await cs.goto(DESK+'/dashboard');await cs.click('[data-act=new]');await cs.waitForSelector('#intake-contact');assert.deepEqual([await cs.inputValue('#intake-contact'),await cs.locator('#draft-call').count()],['',0]);
  await cs.fill('#intake-contact','daniel.demo@example.com');await cs.waitForTimeout(900);await cs.goto(DESK+'/dashboard');await cs.click('[data-act=new]');await cs.waitForFunction(()=>document.querySelector('#intake-contact')?.value==='daniel.demo@example.com'); // ordinary unfinished work stays
  await open(cs,id);await cs.click('[data-act=ct-new]');await cs.waitForSelector('#draft-call');await cs.click('[data-act=intake-uncall]');await cs.waitForSelector('#draft-call',{state:'detached'});
  await cs.fill('#intake-contact','daniel.demo@example.com');await cs.click('[data-act=intake-proceed]');await cs.waitForSelector('#new-form');assert.equal(await cs.inputValue('#channel'),'Email');assert.equal(await cs.locator('#new-form [value=another]').count(),1);
  await cs.selectOption('#channel','Chat');await cs.click('#new-form [data-topic-index="0"]');await cs.click('#new-form [value=open]');await cs.waitForURL('**/tickets/*');await cs.waitForSelector('.v7-context');assert(!(await text(cs)).includes('Verify the caller'));
 });
 await check('C15 a safety report is not lost while its ticket is found, and then waits for a manager',async()=>{
  const id=await sample(cs,'Known USA customer');await dispose(cs,'Callback required','My child is bleeding after using the tap');await save(cs);await refused(cs,'link a ticket before saving');await cs.waitForTimeout(900);
  await claim(cs,'DEMO-702');await open(cs,id);await link(cs,'DEMO-702');await has(cs,'Explicitly linked by agent');await dispose(cs,'Callback required');assert.equal(await cs.inputValue('#note'),'My child is bleeding after using the tap');await save(cs);
  await has(cs,'Safety review · TASK-');await shot(cs,'safety');await ticket(cs,'DEMO-702');await has(cs,'Safety · Manager review','#main');assert((await text(cs)).includes('Divya'));
 });
 await check('C04 a wrong number needs a reason, blocks calls, and can be corrected without losing its history',async()=>{
  const id=await sample(cs,'Unknown USA caller');await dispose(cs,'Callback required');assert.equal(await cs.locator('#ct-stop-fields').count(),0);await cs.selectOption('#disposition','Wrong number');await save(cs);assert(await cs.locator('#wrongNumberReason').evaluate(e=>e.matches(':invalid')));
  await cs.selectOption('#wrongNumberReason','Spam or automated call');await cs.check('[name=confirmWrongNumber]');await save(cs);await has(cs,'Reason recorded');
  await cs.click('[data-act=ct-correct-number]');await cs.fill('#correctionReason','The customer called from this number');await save(cs);await has(cs,'Spam or automated call');await has(cs,'The customer called from this number');assert.equal(await shown(cs),id);
 });
 await check('C18 follow-up is accounted for by a task whose owner agreed',async()=>{
  await claim(cs,'DEMO-702');await cs.click('[data-act=task-add]');await cs.waitForSelector('#follow-owner');await cs.selectOption('#title','Contact customer');await save(cs);await toast(cs,'Follow-up added');
  await open(cs,first);await link(cs,'DEMO-702');await has(cs,'Explicitly linked by agent');await dispose(cs,'Continue in ticket');await save(cs);await cs.click('[data-act=ct-followup]');await cs.waitForSelector('#continuedTaskId');
  await save(cs);await cs.waitForFunction(()=>document.querySelector('#form-error')?.textContent);await cs.locator('#continuedTaskId').selectOption({index:1});await cs.fill('#continuationNote','Same delivery question');await cs.check('[name=continuedTaskAccepted]');await shot(cs,'follow-up');await save(cs);
  await cs.waitForSelector('#modal .fact-list');assert.equal(await cs.locator('[data-act=ct-followup]').count(),0);
 });
 await check('a call that moved on elsewhere is shown again, not overwritten',async()=>{
  const id=await sample(cs,'Known USA customer','Incoming ringing');const other=await cs.context().newPage();other.setDefaultTimeout(8000);await open(other,id);await event(other,'No answer');await has(other,'No answer (demo)');
  await event(cs,'Customer answered');await has(cs,'No answer (demo)');await other.close();
 });
 await check('C20 markets are opted in, and work is handed over with a reason',async()=>{
  await sample(cs,'Ambiguous UK household').catch(()=>{});await refused(cs,'not enabled');
  await list(admin);await admin.click('[data-act=ct-setup]');await admin.waitForSelector('#agentUserId');await admin.check('[name=uk]');await save(admin);await toast(admin,'Demo call setup saved.');
  await sample(cs,'Ambiguous UK household');await has(cs,'Emma Hart');await has(cs,'Noah Hart');
  await list(admin);await admin.click('[data-act=ct-setup]');await admin.waitForSelector('#agentUserId');await admin.selectOption('#agentUserId','U3');await save(admin);await refused(admin,'Explicitly hand over');await admin.check('[name=handoverOutstanding]');await admin.fill('#reason','Shift change');await save(admin);await toast(admin,'Demo call setup saved.');
  await list(peer);assert.equal(await peer.locator('[data-act=ct-incoming]').count(),1);await list(cs);assert.equal(await cs.locator('[data-act=ct-incoming]').count(),0);
 });
 await check('small screens and other roles read the same history',async()=>{
  const phone=await signIn('U7',{width:390,height:844,touch:true});await list(phone);await noOverflow(phone);await phone.locator('[data-act=ct-detail]').first().click();await shown(phone);await noOverflow(phone);await shot(phone,'phone');
  const box=await phone.locator('#modal').boundingBox();assert(box.x>=0&&box.x+box.width<=391);await phone.keyboard.press('Escape');await phone.waitForFunction(()=>!document.querySelector('#modal').open);
  const none=await signIn('U-DEVELOPER');await none.goto(DESK+'/calls');await none.waitForSelector('#main h1');assert((await text(none)).includes('not available'));
 });
});
