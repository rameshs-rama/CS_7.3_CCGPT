// M01 My work: counts and the lists behind them, previews, hand-over notices, upcoming actions and small screens.
const {suite,assert,noOverflow,DESK}=require('./harness.cjs');
suite('my-work',async({signIn,check,shot})=>{
 const text=(p,s='#main')=>p.locator(s).innerText();
 const call=(p,m,u,b)=>p.evaluate(async([m,u,b])=>{const s=await(await fetch('/v1/session')).json();const r=await fetch('/v1'+u,{method:m,headers:{'content-type':'application/json','X-CSRF-Token':s.csrfToken,'Idempotency-Key':crypto.randomUUID()},body:b&&JSON.stringify(b)});if(!r.ok)throw Error(u+' '+r.status+' '+await r.text());return r.json();},[m,u,b]);
 const home=async p=>{await p.goto(DESK+'/');await p.waitForSelector('.work-stats');};
 const hand=async(p,id,action)=>call(p,'POST',`/tickets/${id}/handovers`,{version:(await call(p,'GET','/tickets/'+id)).version,action});
 const counted=p=>p.locator('.work-stats .stat').evaluateAll(x=>x.map(e=>[e.dataset.act,e.dataset.arg,+e.querySelector('strong').textContent]));
 const footer=p=>p.locator('#main .table-footer span').first().innerText();
 await check('D13 every card opens the full list it counted',async()=>{
  for(const who of ['U2','U5']){
   const p=await signIn(who);await home(p);assert.match(await text(p,'.page-head p'),/^\w+,? \d+ \w+,? \d{4} · Shared team workspace$/);const cards=await counted(p);assert.deepEqual(cards.map(c=>c[1]),['','Mine','Overdue','Decisions','Rejected']);if(who==='U5')await shot(p,'my-work');
   for(const [act,arg,n] of cards){await home(p);await p.click(`.work-stats [data-act=${act}][data-arg="${arg}"]`);await p.waitForFunction(n=>new RegExp('^'+n+' matching').test(document.querySelector('#main .table-footer span')?.textContent||''),n);const u=new URL(p.url());assert.equal(u.pathname+u.search,act==='open-team'?'/tickets?open=1':'/tasks?view='+arg);}
   await p.context().close();
  }
 });
 await check('the preview shows up to six, and the full list keeps the chosen tab',async()=>{
  const p=await signIn('U3');await home(p);assert.equal(await p.locator('#main tbody tr').count(),6);const team=parseInt(await footer(p),10);
  await p.click('[data-act=work-tab][data-arg="Tickets assigned to me"]');await p.waitForFunction(n=>{const t=document.querySelector('#main .table-footer span').textContent;return /matching/.test(t)&&parseInt(t,10)<n;},team);const own=parseInt(await footer(p),10);assert.equal(await p.locator('#main tbody tr').count(),Math.min(own,6));
  await p.click('[data-act=dashboard-all]');await p.waitForSelector('text=Showing open tickets assigned to Brinda');assert.equal(parseInt(await footer(p),10),own);
  await home(p);await p.click('[data-act=dashboard-all]');await p.waitForSelector('text=Showing open tickets.');assert.equal(parseInt(await footer(p),10),team);
  await home(p);await p.click('.toolbar [data-act=task-view]');await p.waitForURL('**/tasks?view=Open');await p.context().close();
 });
 await check('H01 and H02 a request, a refusal and a withdrawal each tell the right person',async()=>{
  const id='DEMO-104',worker=await signIn('U3'),asks=await signIn('U2');await home(worker);await home(asks);const now=await call(worker,'GET','/tickets/'+id);if(now.worker!=='Brinda')throw Error('Brinda should be working on '+id);
  const tells=async(p,re)=>{await home(p);await p.waitForFunction(s=>new RegExp(s).test([...document.querySelectorAll('#main .callout')].map(x=>x.textContent).join()),re.source);};
  await hand(asks,id,'Request');await tells(worker,/DEMO-104 · Request · Rithika/);await shot(worker,'handover');await home(asks);assert.equal(await asks.locator('text=Work handovers').count(),0);
  await hand(worker,id,'Decline');await tells(asks,/DEMO-104 · Decline · Brinda/);await home(worker);assert.equal(await worker.locator('text=Work handovers').count(),0);
  await hand(asks,id,'Request');await hand(asks,id,'Withdraw');await tells(worker,/DEMO-104 · Withdraw · Rithika/);const after=await call(worker,'GET','/tickets/'+id);assert.deepEqual([after.worker,after.owner,after.tasks.map(t=>t.dueAt)],[now.worker,now.owner,now.tasks.map(t=>t.dueAt)]);
  await worker.click('#main .callout [data-act=ticket]');await worker.waitForURL('**/tickets/DEMO-104');await asks.context().close();await worker.context().close();
 });
 await check('upcoming actions: up to four, opened here, and the counts follow a change',async()=>{
  const p=await signIn('U2');await home(p);const before=(await counted(p))[1][2],shown=p.locator('.queue-item');assert(await shown.count()<=4&&before>=await shown.count());
  const f=await call(p,'GET','/tickets/DEMO-806/forms/followup');await call(p,'POST','/tickets/DEMO-806/follow-ups',{version:f.version,title:f.titles[0],ownerId:'U2',dueAt:new Date(Date.now()+20*60000+19800000).toISOString().slice(0,16)});
  const t=await call(p,'GET','/tickets/DEMO-806');if(!t.mine)await call(p,'POST','/tickets/DEMO-806/work',{version:t.version,start:true}); // an action needs its ticket in hand
  await home(p);await p.waitForFunction(n=>+document.querySelector('.work-stats [data-arg=Mine] strong').textContent===n,before+1);
  await p.locator('.queue-item',{hasText:'DEMO-806'}).first().locator('[data-act=task-open]').click();await p.click('#modal [data-act=task-complete]');await p.waitForSelector('#edit-form');await p.fill('#modal textarea','Spoke to the customer');for(const c of await p.locator('#modal [type=checkbox]').all())await c.check();await p.click('#modal [type=submit]');
  await p.waitForFunction(n=>+document.querySelector('.work-stats [data-arg=Mine] strong').textContent===n,before);assert.equal(new URL(p.url()).pathname,'/dashboard');await call(p,'POST','/tickets/DEMO-806/work',{version:(await call(p,'GET','/tickets/DEMO-806')).version,start:false});await p.context().close();
 });
 await check('a failed refresh or first load leaves a usable page, and the tab needs no request',async()=>{
  const p=await signIn('U3');await home(p);await p.route('**/v1/work',r=>r.fulfill({status:500,contentType:'application/json',body:'{}'}));
  await p.click('[data-act=work-tab][data-arg="Tickets assigned to me"]');await p.waitForFunction(()=>document.querySelectorAll('[data-act=work-tab]')[1].getAttribute('aria-pressed')==='true');assert.equal(await p.locator('#main [role=alert]').count(),0);assert.equal(await p.locator('.work-stats .stat').count(),5);
  await p.goto(DESK+'/dashboard');await p.waitForSelector('[data-act=work-retry]');await p.unroute('**/v1/work');await p.click('[data-act=work-retry]');await p.waitForSelector('.work-stats');assert.equal(await p.locator('#main [role=alert]').count(),0);await p.context().close();
 },{breaks:true});
 await check('without read access there is no shared page; without work access no New query button',async()=>{
  let p=await signIn('U-DEVELOPER');await p.goto(DESK+'/dashboard');await p.waitForSelector('#main h1');assert.equal(await p.locator('.work-stats').count(),0);await p.context().close();
  p=await signIn('U7');await home(p);const may=(await call(p,'GET','/me')).grants.includes('work');assert.equal(await p.locator('.page-head [data-act=new]').count(),may?1:0);await p.context().close();
 });
 await check('390 and 320 px, and keyboard alone',async()=>{
  for(const width of [390,320]){const p=await signIn('U2',{width,height:844,touch:true});await home(p);await noOverflow(p);if(width===390)await shot(p,'my-work-390');await p.locator('[data-act=work-tab]').nth(1).tap();await p.waitForFunction(()=>document.querySelectorAll('[data-act=work-tab]')[1].getAttribute('aria-pressed')==='true');await noOverflow(p);await p.context().close();}
  const p=await signIn('U5');await home(p);await p.locator('.work-stats [data-arg=Overdue]').focus();await p.keyboard.press('Enter');await p.waitForURL('**/tasks?view=Overdue');await p.context().close();
 });
});
