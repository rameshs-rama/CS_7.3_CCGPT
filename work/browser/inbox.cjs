// M02 Email inbox: arriving mail, conversations, replies and their results, holds, roles, languages and small screens.
const {suite,assert,noOverflow,DESK}=require('./harness.cjs');
suite('inbox',async({signIn,check,shot})=>{
 const [cs,peer,lead]=await Promise.all([signIn('U2'),signIn('U3'),signIn('U4')]);
 const text=(p,s='#main')=>p.locator(s).innerText();
 const has=(p,t,s='#main')=>p.waitForFunction(([t,s])=>document.querySelector(s)?.innerText.includes(t),[t,s]);
 const toast=(p,t)=>p.waitForFunction(s=>document.querySelector('#toast.show')?.textContent.includes(s),t);
 const inbox=async(p,q='')=>{await p.goto(DESK+'/inbox'+q);await p.waitForSelector('.v7-scope');await p.waitForSelector('.stats');};
 const ticket=async(p,id)=>{await p.goto(DESK+'/tickets/'+id);await p.waitForSelector('.v7-context');};
 const sample=async(p,scenario,market='uk')=>{await inbox(p);await p.click('[data-act=v7-sample]');await p.selectOption('#scenario',scenario);await p.selectOption('#mailboxId',market);await p.click('#edit-form [type=submit]');};
 const arrives=async(p,scenario,market)=>{await sample(p,scenario,market);await p.waitForURL('**/tickets/*');await p.waitForSelector('.v7-context');return p.url().split('/').pop();};
 const talk=async(p,id)=>{await ticket(p,id);await p.click('.page-head [data-act=v7-conversation]');await p.waitForSelector('#modal .v7-thread');};
 const read=async(p,id)=>{await talk(p,id);await p.click('[data-act=v7-email-reviewed]');await toast(p,'Conversation marked reviewed');};
 const capture=async(p,quick)=>{await p.waitForSelector('#modal .qe');if(!(await p.innerText('#modal')).includes('Suggested from this email'))await p.click(`#modal [data-topic-index="${quick}"]`);await p.click('#edit-form [type=submit]');await toast(p,'Ticket status unchanged');};
 const queue=async(p,words)=>{if(words!==undefined)await p.fill('#v7-reply',words);if(await p.locator('#v7-escalation-reviewed').count())await p.check('#v7-escalation-reviewed');await p.check('#v7-final-confirm');await p.click('#v7-reply-form [type=submit]');await has(p,'Simulate email provider outcome','#modal');};
 const result=async(p,r='accepted')=>{await p.click(`[data-act=v7-reply-outcome][data-arg$="|${r}"]`);await toast(p,'Demo provider outcome recorded');};
 const opened=async(p,scenario='8 L filter dimensions',market='uk')=>{const id=await arrives(p,scenario,market);await p.click('[data-act=claim]');await has(p,'Working now: Rithika');await p.click('.callout [data-act=v7-classify]');await capture(p,0);await read(p,id);return id;};
 const refused=(p,t)=>p.waitForFunction(s=>document.querySelector('#v7-reply-error')?.textContent.includes(s),t);

 await check('the inbox shows its counts, filters by view and country, and finds words of a message',async()=>{
  await inbox(cs);await shot(cs,'inbox');assert((await text(cs)).includes('A mailbox identifies the source route.'));
  await cs.selectOption('#v7-inbox-market','fr');await cs.waitForFunction(()=>[...document.querySelectorAll('#main tbody')][0].innerText.includes('Phoenix France')&&!document.querySelector('#main tbody').innerText.includes('Phoenix UK'));
  await cs.selectOption('#v7-inbox-market','');await cs.fill('#v7-inbox-search','capacité du filtre');await cs.keyboard.press('Enter');await has(cs,'1 matching');
  await cs.selectOption('#v7-inbox-view','Resolved / closed');await has(cs,'0 matching');await cs.fill('#v7-inbox-search','');await cs.keyboard.press('Enter');await has(cs,'Reopen to answer');
 });
 await check('C32 an automatic reply is held; the country and the search both apply to it',async()=>{
  await sample(cs,'Automatic reply','fr');await toast(cs,'Message held in Exceptions');await inbox(cs,'?view=Exceptions');await has(cs,'Automated message');
  await cs.selectOption('#v7-inbox-market','us');await has(cs,'No held messages match');await cs.selectOption('#v7-inbox-market','fr');await has(cs,'Automated message');
  await cs.fill('#v7-inbox-search','Nobody-883294');await cs.keyboard.press('Enter');await has(cs,'No held messages match');await cs.fill('#v7-inbox-search','out of office');await cs.keyboard.press('Enter');await has(cs,'Automated message');
  await sample(cs,'Duplicate notification','uk');await toast(cs,'Duplicate ignored');await sample(cs,'RAMA domestic misroute','uk');await toast(cs,'Message held in Exceptions');
 });
 await check('C01 and C10 the first answer closes nothing about the next question; both are kept',async()=>{
  const id=await opened(cs);await talk(cs,id);assert((await text(cs,'#modal')).includes('Questions in this ticket · 1 pending · 0 answered'));await shot(cs,'conversation');
  await queue(cs,'The 8 litre filter is 24 cm wide.');await result(cs);
  const more=await arrives(cs,'Ask again on latest classified email');assert.equal(more,id);
  const answer=async()=>{await ticket(cs,id);await cs.locator('.question-line [data-act=task-complete]').first().click();await cs.waitForSelector('#edit-form');await cs.selectOption('#outcome','Answered by email');await cs.fill('#modal textarea','Sent by email');await cs.check('#modal [name=actual]');await cs.click('#edit-form [type=submit]');await cs.waitForSelector('#modal',{state:'hidden'});};
  const status=async(s,note='Answered')=>{await ticket(cs,id);await cs.click('[data-act=status]');await cs.selectOption('#status',s);await cs.fill('#note',note);await cs.check('#modal [name=confirmed]');await cs.click('#edit-form [type=submit]');};
  await answer();await status('Resolved');await cs.waitForFunction(()=>/Email conversation/.test(document.querySelector('#form-error')?.textContent));
  await read(cs,id);await talk(cs,id);await cs.locator('[data-act=v7-email-topic]').last().click();await capture(cs,1);
  await talk(cs,id);await queue(cs,'The 6 litre filter is 38 cm high.');await result(cs);await answer();await status('Resolved');await toast(cs,'Ticket status updated');await status('Closed');await toast(cs,'Ticket status updated');
  await ticket(cs,id);assert.equal(await cs.locator('.question-line .badge.green').count(),2);
 });
 await check('C02 a signed acknowledgement stays an acknowledgement and settles nothing',async()=>{
  const id=await opened(cs);await talk(cs,id);await cs.click('[data-act=v7-reply-template]');await cs.locator('#v7-reply').press('Control+End');await cs.locator('#v7-reply').pressSequentially('\n\nRegards, Rithika');
  assert.deepEqual([await cs.isChecked('#v7-ack-only'),await cs.isDisabled('#v7-ack-only')],[true,true]);await queue(cs);assert((await text(cs,'#modal')).includes('The customer still needs an answer.'));await result(cs);
  await talk(cs,id);assert((await text(cs,'#modal')).includes('Needs outcome'));
  await cs.fill('#v7-reply','It is 24 cm wide.');assert.equal(await cs.isDisabled('#v7-ack-only'),false);assert.equal(await cs.isChecked('#v7-ack-only'),false);await cs.fill('#v7-reply','');await cs.waitForTimeout(900);
 });
 await check('C11 a private draft comes back with its acknowledgement choice and language, and only for its writer',async()=>{
  const id=await opened(cs);await talk(cs,id);await cs.fill('#v7-reply','Thanks, we will investigate and get back to you.');await cs.check('#v7-ack-only');await cs.selectOption('#v7-language','French');await cs.check('#v7-final-confirm');await cs.fill('#v7-cc','a@example.com');assert.equal(await cs.isChecked('#v7-final-confirm'),false);
  await cs.waitForTimeout(900);await cs.reload();await talk(cs,id);await cs.waitForFunction(()=>document.querySelector('#v7-reply').value.startsWith('Thanks, we'));
  assert.deepEqual([await cs.isChecked('#v7-ack-only'),await cs.inputValue('#v7-language'),await cs.isChecked('#v7-final-confirm')],[true,'French',false]);
  await talk(peer,id);assert.deepEqual([await peer.inputValue('#v7-reply'),await peer.locator('#v7-reply').getAttribute('readonly')!==null,await peer.isDisabled('#v7-reply-form [type=submit]')],['',true,true]);
  await queue(cs);await result(cs);await talk(cs,id);assert.equal(await cs.inputValue('#v7-reply'),'');assert((await text(cs,'#modal')).includes('Needs outcome'));
 });
 await check('C05 with two messages waiting, the reply says which it answers',async()=>{
  const id=await opened(cs);await arrives(cs,'Ask again on latest classified email');await talk(cs,id);await cs.fill('#v7-reply','It is 24 cm wide.');await cs.check('#v7-final-confirm');await cs.click('#v7-reply-form [type=submit]');await refused(cs,'Select the messages this reply answers');
  assert.equal(await cs.inputValue('#v7-reply'),'It is 24 cm wide.');await cs.locator('[name=respondsTo]').first().check();assert.equal(await cs.isChecked('#v7-final-confirm'),false);await queue(cs);await result(cs);
  await talk(cs,id);const seen=await cs.locator('#modal .v7-message').allInnerTexts();assert(seen[0].includes('Accepted demo reply')&&seen[1].includes('Needs outcome'));
 });
 await check('C06 thanks after an answer is recorded as a courtesy',async()=>{
  const id=await opened(cs);await talk(cs,id);await queue(cs,'It is 24 cm wide.');await result(cs);await arrives(cs,'Thank you on latest email');await read(cs,id);await talk(cs,id);
  await cs.click('[data-act=v7-courtesy]');await cs.waitForSelector('#edit-form');await cs.click('#edit-form [type=submit]');await cs.waitForSelector('#modal .v7-thread');await has(cs,'Courtesy only · Email','#modal');
 });
 await check('C15 and C17 an injury holds replies until a manager decides',async()=>{
  const id=await arrives(cs,'Injury reported','uk');await has(cs,'Safety');await cs.click('[data-act=claim]');await has(cs,'Working now: Rithika');await cs.click('.callout [data-act=v7-classify]');await capture(cs,0);await read(cs,id);
  await talk(cs,id);assert((await text(cs,'#modal')).includes('A manager must review this message before a reply or closure.'));assert.equal(await cs.locator('[data-act=v7-review-concern]').count(),0);await shot(cs,'safety');
  await cs.fill('#v7-reply','Please stop using the tap.');await cs.check('#v7-escalation-reviewed');await cs.check('#v7-final-confirm');await cs.click('#v7-reply-form [type=submit]');await refused(cs,'A manager must record a decision');
  await talk(lead,id);await lead.click('[data-act=v7-review-concern]');await lead.waitForSelector('#edit-form');await lead.fill('#reason','Called the family');await lead.check('#modal [name=confirmed]');await lead.click('#edit-form [type=submit]');await has(lead,'Safety reviewed · Naveen','#modal');
  await talk(cs,id);await queue(cs);await result(cs);
 });
 await check('C38 a bank dispute and a safety concern show two separate reviews',async()=>{
  await arrives(cs,'Bank dispute or urgent safety concern');await has(cs,'Finance ·');const seen=await text(cs);assert(/Safety · /.test(seen)&&seen.includes('Vijaykumar'));
 });
 await check('a failed or unknown result is visible, and another contact can settle it',async()=>{
  const id=await opened(cs);await talk(cs,id);await queue(cs,'It is 24 cm wide.');await result(cs,'unknown');await talk(cs,id);await has(cs,'outcome unknown','#modal');
  await cs.fill('#v7-reply','Again');await cs.check('#v7-final-confirm');await cs.click('#v7-reply-form [type=submit]');await refused(cs,'its outcome is unknown');await cs.fill('#v7-reply','');
  await cs.click('[data-act=v7-alternative]');await cs.waitForSelector('#edit-form');await cs.fill('#evidence','Told on the phone');await cs.check('#modal [name=confirmed]');await cs.click('#edit-form [type=submit]');await has(cs,'Alternative contact · Phone','#modal');
  await inbox(cs);const row=cs.locator('.card',{hasText:'Reply outbox'}).locator('tr',{hasText:id});assert((await row.innerText()).includes('Outcome unknown'));await inbox(peer);assert((await peer.locator('.card',{hasText:'Reply outbox'}).locator('tr',{hasText:id}).innerText()).includes('Reconcile in provider'));
  await row.locator('[data-act=v7-reply-result]').click();await result(cs,'failed');await row.locator('text=Recorded in ticket activity').waitFor();
 });
 await check('a draft that cannot be read is never replaced; writing opens again once it can',async()=>{
  const id=await opened(cs);await talk(cs,id);await cs.fill('#v7-reply','Long earlier words that matter');await cs.waitForTimeout(1000);
  for(const answer of [r=>r.abort(),r=>r.fulfill({status:503,contentType:'application/json',body:'{}'})]){
   cs.expectDrop=true;await cs.route('**/drafts/reply/**',r=>r.request().method()==='GET'?answer(r):r.continue());await talk(cs,id);await cs.waitForSelector('#modal [data-draft=unread]');
   assert.notEqual(await cs.locator('#v7-reply').getAttribute('readonly'),null);await cs.unroute('**/drafts/reply/**');await cs.waitForFunction(()=>document.querySelector('#v7-reply').value==='Long earlier words that matter');assert.equal(await cs.locator('[data-draft=unread]').count(),0);cs.expectDrop=false;
  }
  await cs.fill('#v7-reply','');await cs.waitForTimeout(900);
 },{breaks:true});
 await check('C11 choices made before the first word are kept, and words typed during a save keep them too',async()=>{
  const id=await opened(cs);await talk(cs,id);await cs.selectOption('#v7-language','French');await cs.check('#v7-ack-only');await cs.waitForTimeout(1000);await talk(cs,id);await cs.waitForFunction(()=>document.querySelector('#v7-ack-only').checked);assert.equal(await cs.inputValue('#v7-language'),'French');
  await cs.fill('#v7-reply','Holding.');await cs.check('#v7-final-confirm');await cs.route('**/replies',async r=>{await new Promise(go=>setTimeout(go,1500));await r.continue();});await cs.click('#v7-reply-form [type=submit]');await cs.locator('#v7-reply').press('Control+End');await cs.locator('#v7-reply').pressSequentially(' Bear with us');
  await has(cs,'Simulate email provider outcome','#modal');await cs.unroute('**/replies');await result(cs);await talk(cs,id);await cs.waitForFunction(()=>document.querySelector('#v7-reply').value==='Bear with us');assert.deepEqual([await cs.isChecked('#v7-ack-only'),await cs.inputValue('#v7-language')],[true,'French']);
 });
 await check('customer history, Back and the filters last used',async()=>{
  await inbox(cs,'?view=Customer+replies');await cs.waitForFunction(()=>document.querySelector('#v7-inbox-view').value==='Customer replies');await cs.click('[data-nav=tickets]');await cs.waitForSelector('#ticket-search');await cs.click('[data-nav=inbox]');await cs.waitForFunction(()=>document.querySelector('#v7-inbox-view')?.value==='Customer replies');
  await cs.selectOption('#v7-inbox-view','All email tickets');await cs.waitForFunction(()=>document.querySelector('#v7-inbox-view').value==='All email tickets');await cs.click('[data-nav=tickets]');await cs.waitForSelector('#ticket-search');await cs.locator('tbody [data-act=ticket]').first().click();await cs.waitForSelector('.v7-context');
  await cs.click('.page-head [data-act=v7-conversation]');await cs.waitForSelector('#modal .modal-head');await cs.goBack();await cs.waitForSelector('#modal',{state:'hidden'});
  await talk(cs,'DEMO-104');assert.match(await text(cs,'#modal'),/Customer history: \d+ other tickets\./);await cs.click('#modal [data-act=customer]');await cs.waitForURL('**/customers/CUS-104');await cs.waitForSelector('#modal',{state:'hidden'});
 });
 await check('mail that arrives while a reply is written keeps the words and asks to look again',async()=>{
  const id=await opened(cs);await talk(cs,id);await cs.fill('#v7-reply','It is 24 cm wide.');await arrives(peer,'Ask again on latest classified email');
  await cs.check('#v7-final-confirm');await cs.click('#v7-reply-form [type=submit]');await refused(cs,'Your words are kept');await talk(cs,id);await cs.waitForFunction(()=>document.querySelector('#v7-reply').value==='It is 24 cm wide.');assert.equal(await cs.locator('#modal .v7-message').count(),2);await cs.fill('#v7-reply','');await cs.waitForTimeout(900);
 });
 await check('a double press, or an answer lost on the way, queues one reply',async()=>{
  const id=await opened(cs);await talk(cs,id);await cs.fill('#v7-reply','One reply');await cs.check('#v7-final-confirm');cs.expectDrop=true;
  let drop=true;await cs.route('**/replies',async r=>{if(!drop)return r.continue();drop=false;await r.fetch();await r.abort();});
  await cs.click('#v7-reply-form [type=submit]');await refused(cs,'could not be reached');await cs.locator('#v7-reply-form [type=submit]').dblclick();await has(cs,'Simulate email provider outcome','#modal');await cs.unroute('**/replies');cs.expectDrop=false;await result(cs);
  await inbox(cs);assert.equal(await cs.locator('.card',{hasText:'Reply outbox'}).locator('tr',{hasText:id}).count(),1);
 },{breaks:true});
 await check('an email task opens its conversation',async()=>{
  const id=await arrives(cs,'Injury reported','uk');await cs.locator('.card',{hasText:'Follow-ups for this ticket'}).locator('tr',{hasText:'escalation'}).first().locator('[data-act=task-open]').click();await cs.click('#modal [data-act=task-source]');await cs.waitForSelector('#modal .v7-thread');assert((await text(cs,'#modal-title')).includes(id));
  await cs.keyboard.press('Escape');await cs.waitForSelector('#modal',{state:'hidden'});await cs.reload();await cs.waitForSelector('.v7-context');await cs.waitForTimeout(500);assert.equal(await cs.locator('#modal .v7-thread').count(),0);
 });
 await check('roles: Logistics reads, no access without the read right, and a UK manager cannot answer US mail',async()=>{
  const id=await arrives(cs,'New customer enquiry','us');let p=await signIn('U6');await inbox(p);assert.equal(await p.locator('[data-act=v7-sample]').count(),0);await talk(p,id);assert((await text(p,'#modal')).includes('Sending needs the separate email permission.'));assert.equal(await p.locator('#v7-reply-form,[data-act=v7-email-reviewed],[data-act=v7-flag-concern]').count(),0);await p.context().close();
  p=await signIn('U-DEVELOPER');await p.goto(DESK+'/inbox');await p.waitForSelector('#main h1');assert.equal(await p.locator('.v7-scope').count(),0);await p.context().close();
  await talk(lead,id);assert.equal(await lead.locator('#v7-reply-form').count(),0);
 });
 await check('French mail: accents, language and store address',async()=>{
  const id=await opened(cs,'8 L filter dimensions','fr');await talk(cs,id);assert.deepEqual([await cs.inputValue('#v7-language'),await cs.inputValue('#v7-from')],['French','soutien@phoenixwaterfilters.fr']);await cs.click('[data-act=v7-reply-template]');assert((await cs.inputValue('#v7-reply')).startsWith('Bonjour, merci de nous avoir contactés'));
  await cs.selectOption('#v7-language','English');await cs.click('[data-act=v7-reply-template]');assert((await cs.inputValue('#v7-reply')).startsWith('Hello, thank you'));await cs.fill('#v7-reply','Le filtre mesure 24 cm de large, à très bientôt !');await queue(cs);await has(cs,'à très bientôt !','#modal');await result(cs);
 });
 await check('390 and 320 px, and keyboard alone',async()=>{
  for(const width of [390,320]){const p=await signIn('U2',{width,height:844,touch:true});await inbox(p);await noOverflow(p);if(width===390)await shot(p,'inbox-390');await p.locator('[data-act=v7-conversation]').first().tap();await p.waitForSelector('#modal .v7-thread');await noOverflow(p);
   const wide=await p.evaluate(()=>{const m=document.querySelector('#modal .modal-body');return m.scrollWidth-m.clientWidth;});assert(wide<=1,'dialog is wider than the screen by '+wide);if(width===390)await shot(p,'conversation-390');await p.context().close();}
  const p=await signIn('U3');await inbox(p);await p.locator('[data-act=v7-conversation]').first().focus();await p.keyboard.press('Enter');await p.waitForSelector('#modal .v7-thread');await p.keyboard.press('Escape');await p.waitForSelector('#modal',{state:'hidden'});await p.context().close();
 });
});
