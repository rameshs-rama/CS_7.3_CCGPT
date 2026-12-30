// The three rules the owner settled on 30 December 2026: whole-return waivers, replacement quantities, and one original payment per order.
const {suite,assert,noOverflow,DESK}=require('./harness.cjs');
suite('owner-rules',async({signIn,check,shot})=>{
 const [cs,naveen,divya,ravi,vijay]=await Promise.all(['U2','U4','U5','U6','U7'].map(id=>signIn(id)));
 const api=async(p,method,path,body,status=200)=>{const r=await p.evaluate(async([method,path,body])=>{const s=await(await fetch('/v1/session')).json(),r=await fetch('/v1'+path,{method,headers:{'content-type':'application/json','x-csrf-token':s.csrfToken,'idempotency-key':crypto.randomUUID()},body:body&&JSON.stringify(body)});return {...await r.json().catch(()=>({})),http:r.status};},[method,path,body]);assert.equal(r.http,status,`${method} ${path}: ${JSON.stringify(r).slice(0,300)}`);return r;};
 const due=h=>new Date(Date.now()+h*36e5+198e5).toISOString().slice(0,16),one=(n=1)=>[{productId:'SKU-1',expected:n}];
 const submit=p=>p.click('#edit-form [type=submit]'),shows=(p,t,at='#modal[open]')=>p.waitForFunction(([s,at])=>document.querySelector(at)?.innerText.includes(s),[t,at]);
 const title=(p,t)=>p.waitForFunction(s=>document.querySelector('#modal[open] #modal-title')?.textContent.includes(s),t);
 const row=async(p,tab,a,id)=>{await p.goto(DESK+'/logistics/'+tab);await p.waitForSelector('#queue-search');await p.fill('#queue-search',id);await p.keyboard.press('Enter');await p.click(`#main tbody [data-act=${a}][data-arg="${id}"]`);await p.waitForSelector('#modal[open]');};
 // A new contact of this customer, claimed by the agent.
 const contact=async(customer,order)=>{
  const c=(await api(cs,'GET','/intake/'+customer)).choices,child=c.categories.find(x=>x.parentId),topic={queryTypeId:child.queryTypeId,mainCategoryId:child.parentId,childCategoryId:child.id};
  const t=await api(cs,'POST','/contacts',{...topic,customerId:customer,channelId:c.channels.find(x=>x.name==='Email').id,capacity:'Not applicable',order,received:c.now,questions:[{...topic,status:'Answered'}],proof:{channel:'Email',at:c.now,reference:'MAIL-'+order+customer}});
  const seen=await api(cs,'GET','/tickets/'+t.id);await api(cs,'POST',`/tickets/${t.id}/work`,{version:seen.version,start:true});return t.id;
 };
 const service=async(ticket,more,status)=>{const f=await api(cs,'GET',`/tickets/${ticket}/service-form`);return api(cs,'POST',`/tickets/${ticket}/requests`,{version:f.version,kind:'Return',condition:'Warehouse receipt required',ownerId:'U4',due:due(24),reason:'Fault confirmed',orderVerified:true,items:one(),out:[],...more},status);};
 const approve=async id=>{const f=await api(naveen,'GET',`/requests/${id}/forms/decision`);await api(naveen,'POST',`/requests/${id}/decision`,{token:f.token,result:'Approve',reason:'Checked',ownerId:f.logisticsOwner,due:due(24)});};
 const register=async(id,rma)=>(await api(ravi,'POST',`/requests/${id}/returns`,{rma,warehouse:'United Kingdom',tracking:'',sent:'Confirmed sent',due:due(24),proof:'Label'})).id;
 const returned=async(ticket,rma,count=1)=>{const q=(await service(ticket,{items:one(count)})).id;await approve(q);return {q,ret:await register(q,rma)};};
 let waiver;

 await check('waiving everything: the asker is not offered as decision owner; for a part they are',async()=>{
  const ticket=await contact('CUS-104','UK-W1'),{ret}=await returned(ticket,'RMA-W1',2);const seen=await api(naveen,'GET','/tickets/'+ticket);
  await api(cs,'POST',`/tickets/${ticket}/work`,{version:(await api(cs,'GET','/tickets/'+ticket)).version,start:false});await api(naveen,'POST',`/tickets/${ticket}/work`,{version:(await api(naveen,'GET','/tickets/'+ticket)).version,start:true});assert(seen);
  await row(naveen,'returns','return',ret);await naveen.click('#modal [data-act=waiver-request]');await naveen.waitForSelector('#waiver-second-person');
  const owners=()=>naveen.locator('#waiver-owner option').evaluateAll(o=>o.map(x=>x.value));assert(!(await owners()).includes('U4'));await shot(naveen,'waiver-whole');
  await naveen.fill('#waive0','1');await naveen.waitForSelector('#waiver-second-person',{state:'detached'});assert((await owners()).includes('U4'));await naveen.fill('#waive0','2');await naveen.waitForSelector('#waiver-second-person');
  await naveen.selectOption('#waiver-owner','U5');await naveen.fill('#reason','Customer cannot post it');await naveen.fill('#evidence','Letter L-1');await submit(naveen);await title(naveen,'Return waiver · WV-');waiver=(await naveen.innerText('#modal-title')).split(' ').at(-1);
 });
 await check('the asker sees who must decide and has no decision form; a colleague decides',async()=>{
  await naveen.waitForSelector('#waiver-own');assert.equal(await naveen.locator('#modal #result').count(),0);assert.equal(await naveen.locator('#modal [data-act=waiver-withdraw]').count(),1);await shot(naveen,'waiver-own');
  await divya.goto(DESK+'/requests/waivers');await divya.click(`[data-act=waiver][data-arg="${waiver}"]`);await divya.waitForSelector('#modal[open] #result');
  const token=(await api(naveen,'GET','/waivers/'+waiver)).token;await api(naveen,'POST',`/waivers/${waiver}/decision`,{token,result:'Approve',note:'Mine',confirmed:true,ownerId:'U3',due:due(24)},403);
  await divya.fill('#note','Letter checked');await divya.check('#collection-confirmed');await submit(divya);await divya.click('#waiver-save');await divya.waitForSelector('#modal .callout.good'); // the refused attempt did not disturb the open form
  await divya.locator('#modal summary').first().click();await shows(divya,'Self-review refused');await shot(divya,'waiver-decided');await divya.keyboard.press('Escape');
 });
 await check('one back and two out: refused on the form with the reason, then sent with one',async()=>{
  const ticket=await contact('CUS-104','#1001'),o=await api(cs,'GET','/shopify/orders/shopify-demo-uk-1001?ticket='+ticket);
  await api(cs,'POST',`/tickets/${ticket}/shopify-link`,{version:o.ticket.version,storeId:'uk',orderId:o.id,lineId:o.lines[0].id,sourceVersion:o.version,customerId:'CUS-104',identityConfirmed:true,productConfirmed:true});
  await cs.goto(DESK+'/tickets/'+ticket);await cs.click('[data-act=service]');await cs.waitForSelector('#service-line-editor');await cs.selectOption('#kind','Replacement');await shows(cs,'Send no more units in total');
  await cs.selectOption('#items-product-0','SKU-1');await cs.selectOption('#out-product-0','SKU-1');await cs.fill('#out-qty-0','2');await cs.selectOption('#owner','U4');await cs.fill('#reason','Faulty');await cs.check('[name=orderVerified]');await submit(cs);
  await shows(cs,'Replacement quantity exceeds the verified purchased quantity');await shot(cs,'quantity-refused');await cs.fill('#out-qty-0','1');await submit(cs);await cs.waitForURL(/requests\/services\?ticket=/);
 });
 await check('without a verified order no more goes out than comes back',async()=>{
  const ticket=await contact('CUS-104','UK-Q2');const r=await service(ticket,{kind:'Replacement',condition:'Replace now, return later',out:one(2)},422);assert(r.error.message.includes('no verified order shows how many were bought'),r.error.message);
 });
 await check('without a return: all products count together, and the form keeps its entries',async()=>{
  const ticket=await contact('CUS-104','UK-N1');await cs.goto(DESK+'/tickets/'+ticket);await cs.click('[data-act=service]');await cs.waitForSelector('#service-line-editor');await cs.selectOption('#kind','Replacement');await cs.selectOption('#condition','Replace without a return');await shows(cs,'Send no more units in total');
  await cs.fill('#exceptionReason','Unsafe to post back');await cs.selectOption('#out-product-0','SKU-1');await cs.click('[data-add-line=out]');await cs.selectOption('#out-product-1','SKU-2');await cs.fill('#out-qty-1','50');await cs.fill('#reason','Faulty');await cs.check('[name=orderVerified]');await submit(cs);
  await shows(cs,'No verified order shows how many were bought');assert.equal(await cs.inputValue('#out-qty-1'),'50');await shot(cs,'no-return-refused');await cs.click('[data-remove-line="out:1"]');await submit(cs);await cs.waitForURL(/requests\/services\?ticket=/);
 });
 let first,second;
 await check('two customers on one order number: the second refund waits while the original payments differ',async()=>{
  const refund=async(customer,rma,goods,paid)=>{
   const ticket=await contact(customer,'UK-P1'),{q,ret}=await returned(ticket,rma),f=await api(ravi,'GET',`/returns/${ret}/forms/receipt`);
   await api(ravi,'POST',`/returns/${ret}/receipts`,{baseline:f.baseline,scope:f.scope,quantities:[1],receivedAt:due(0),condition:'Inspected — acceptable',proof:'Photo',due:due(24)});
   const a=await api(cs,'GET',`/tickets/${ticket}/refund-form`),r=await api(cs,'POST',`/tickets/${ticket}/refunds`,{ticketVersion:a.ticketVersion,checkedOrder:true,requestId:q,currency:a.currency,ledgerId:'',ledgerVersion:null,goods,shipping:0,reason:'Agreed',evidence:'R-1',approverId:'U5'});
   await row(vijay,'refunds','refund',r.id);await vijay.click('#modal [data-act=refund-source]');await vijay.fill('#goods',String(paid));await vijay.fill('#proof','CAPTURE-'+rma);await submit(vijay);await title(vijay,'Refund allocation');await vijay.keyboard.press('Escape');return r.id;
  };
  const decide=async id=>{await row(divya,'refunds','refund',id);await divya.click('#modal [data-act=refund-decide]');await divya.fill('#note','Checked');await divya.check('[name=checkedBalance]');await submit(divya);};
  const other=(await api(cs,'GET','/customers?q=')).rows.map(c=>c.id).filter(x=>x!=='CUS-104');let mate='';for(const c of other){const i=await api(cs,'GET','/intake/'+c);if(i.customer?.country==='United Kingdom'){mate=c;break;}}assert(mate,'a second UK customer');
  first=await refund('CUS-104','RMA-P1',100,162);await decide(first);await title(divya,'Refund allocation');await divya.keyboard.press('Escape');
  second=await refund(mate,'RMA-P2',50,500);await decide(second);await shows(divya,'records a different original payment');await shows(divya,first);await shot(divya,'refund-held');await divya.keyboard.press('Escape');
  await row(vijay,'refunds','refund',second);await vijay.waitForSelector('#payment-differs');await shot(vijay,'payment-differs');await vijay.click(`#payment-differs [data-arg="${first}"]`);await title(vijay,first);await vijay.waitForSelector('#payment-differs');await vijay.keyboard.press('Escape');
  await vijay.waitForFunction(()=>/Original payment to settle/.test(document.querySelector('#main')?.innerText||''));
 });
 await check('Finance corrects the first amount without changing that refund; the second then continues',async()=>{
  await row(vijay,'refunds','refund',first);await vijay.click('#modal [data-act=refund-revise]');await vijay.waitForSelector('#refund-scope');assert.equal(await vijay.inputValue('#goods'),'100');await vijay.fill('#reason','Provider shows 500');await vijay.fill('#evidence','Provider page');await vijay.selectOption('#refund-manager','U5');await vijay.check('[name=checkedOrder]');await submit(vijay);await title(vijay,'Refund allocation · '+first);
  await vijay.click('#modal [data-act=refund-source]');await vijay.fill('#goods','500');await vijay.fill('#proof','CAPTURE-500');await submit(vijay);await title(vijay,'Refund allocation');await vijay.keyboard.press('Escape');
  for(const id of [first,second]){await row(divya,'refunds','refund',id);await divya.click('#modal [data-act=refund-decide]');await divya.fill('#note','Checked');await divya.check('[name=checkedBalance]');await submit(divya);await title(divya,'Refund allocation');await shows(divya,'Approved');assert.equal(await divya.locator('#payment-differs').count(),0);await divya.keyboard.press('Escape');}
 });
 for(const width of [390,320])await check(`${width} px: the new notes fit`,async()=>{
  await naveen.setViewportSize({width,height:800});await naveen.goto(DESK+'/requests/waivers');await naveen.click(`[data-act=waiver][data-arg="${waiver}"]`);await naveen.waitForSelector('#modal[open]');await noOverflow(naveen);await naveen.keyboard.press('Escape');
 });
});
