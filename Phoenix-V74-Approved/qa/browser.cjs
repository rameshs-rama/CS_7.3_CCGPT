const {chromium}=require(process.env.PLAYWRIGHT_PATH||'playwright')
const fs=require('fs'),assert=require('assert/strict'),path=require('path')
const url=process.argv[2]||'http://127.0.0.1:8474/',out=process.argv[3]||'browser'
const dir=path.join(out,'files');fs.mkdirSync(dir,{recursive:true})
const errors=[],files=[],steps=[]
;(async()=>{
 const b=await chromium.launch({channel:'chrome',headless:true})
 const page=await b.newPage({acceptDownloads:true,viewport:{width:1460,height:940},timezoneId:'Asia/Kolkata'})
 page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(9200)
 page.on('requestfailed',r=>{if(!r.url().startsWith('blob:'))console.log('network notice',r.url().split('?')[0].slice(-57),r.failure().errorText)});page.on('response',r=>{if(r.status()>=400)console.log(r.status(),r.url().split('?')[0].slice(-72))})
 const one=s=>page.locator(s).first(),click=async s=>{await one(s).click()},act=(n,arg='',root='')=>click(root+'[data-act="'+n+'"]'+(arg?'[data-arg="'+arg+'"]':'')),nav=async p=>{await click('[data-nav="'+p+'"]')},role=id=>one('#demo-user').selectOption(id)
 const input=async (s,v)=>{
  const node=one(s),tag=await node.evaluate(e=>e.tagName)
  if(tag==='SELECT')await node.selectOption(String(v))
  else if(typeof v==='boolean')await node.setChecked(v)
  else{await node.fill(String(v));await node.dispatchEvent('change')}
 }
 const submit=async (obj={},s='#edit-form')=>{for(const [n,v] of Object.entries(obj))await input(s+' [name="'+n+'"]',v); await click(s+' button[type=submit]')}
 const close=async()=>{if(await one('dialog[open]').count())await act('close','','dialog[open] ')}
 const capture=n=>page.screenshot({path:path.join(out,n+'.png'),fullPage:false})
 const getfile=async (name,repeat=false)=>{
  const target=repeat?one('main a[download]'):one('dialog[open] a[download]')
  await target.waitFor();const [dl]=await Promise.all([page.waitForEvent('download'),target.click()])
  const file=name?name+path.extname(dl.suggestedFilename()):dl.suggestedFilename()
  assert(!await dl.failure());await dl.saveAs(path.join(dir,file))
  const data=fs.readFileSync(path.join(dir,file));assert(data.length>25)
  if(!repeat){const text=await one(file.endsWith('json')?'#demo-data-json':'#export-csv').inputValue()
   assert.equal(data.toString('utf8').replaceAll('\r\n','\n'),text);await close()}
  files.push({file,suggested:dl.suggestedFilename(),bytes:data.length,repeat})
  return data
 }
 const make=async (order,topics=false)=>{
  await role('U2');await nav('new');await input('#intake-contact','maya.demo@example.com');await act('intake-proceed')
  await input('#channel','Call');await input('#order',order);await click('[data-topic-index="0"]')
  if(topics){await click('[data-q-action=add]');await input('[data-q-row="1"] input[data-q-field=search]','refund delay');await click('[data-q-row="1"] [data-q-action=pick]')}
  await click('[data-q-action=answer]');await click('[name="mode"][value="open"]')
  const id=(await one('h1').innerText()).split(' ')[0];assert.match(id,/DEMO-/);await act('claim',id);return id
 }
 try{
  await page.goto(url,{waitUntil:'domcontentloaded',timeout:35000})
  await one('#demo-user').waitFor({timeout:95000});await capture('work')
  console.log('Started',await page.title())
  await role('U1')
  const ids=await page.locator('[data-nav]').evaluateAll(xs=>xs.map(x=>x.dataset.nav))
  assert.equal(ids.length,24)
  for(const n of ids){await nav(n);assert(await one('h1').isVisible(),n);steps.push([n,await one('h1').innerText()])}
  await role('U2');await nav('inbox');await act('v7-sample');await submit({scenario:'8 L filter dimensions'})
  const draft=(await one('h1').innerText()).split(' ')[0];await act('claim');await act('questions-open');await submit();await act('v7-conversation');await act('v7-email-reviewed','','dialog[open] ');await act('ai-draft',draft);await submit();await close()
  await role('U1');await nav('ai-insights')
  await input('#ai-store','fr');await one('#activity-scope').filter({hasText:'France'}).waitFor()
  assert(!(await one('main').innerText()).includes(draft));await act('ai-report-export')
  assert.equal(await page.locator('dialog[open] a[download]').count(),0)
  await input('#ai-store','uk');await one('#activity-scope').filter({hasText:'UK'}).waitFor()
  await input('#ai-from','2026-01-01');assert(await one('[data-act="ai-report-export"]').isDisabled())
  await click('#ai-report-form button[type=submit]');await capture('ai');await act('ai-report-export')
  const ai=await getfile('AI-activity');assert(ai.includes(draft))
  console.log('AI filter and stale control passed')
  const t=await make('UAT-001',true)
  await act('questions-link');await click('[data-topic-index="1"]');await input('#order','UAT-002');await click('[name="mode"][value="open"]')
  const other=(await one('h1').innerText()).split(' ')[0];assert.notEqual(t,other)
  await role('U1');await nav('exports');await input('#dataset','Questions');await input('#q',t);await submit({},'#export-form')
  const exact=await getfile('exact');assert(exact.includes('exact_ticket'))
  await input('#include-linked',true);await submit({},'#export-form');const linked=await getfile('linked')
  assert(linked.includes('ticket_with_linked'));assert(linked.length>exact.length)
  await role('U2');await nav('calls');await act('ct-incoming');await submit({outcome:'Missed'});await close()
  console.log('Questions and calls passed',t,other)
  const ticket=await make('WAIVER-001')
  await act('service');await input('#kind','Return');await input('#items-product-0','SKU-1');await input('#items-qty-0','2');await submit({reason:'Customer reports two defective units',orderVerified:true})
  const req=await page.locator('main [data-act=approval]').last().getAttribute('data-arg')
  await role('U4');await nav('requests');await act('approval',req);await act('approval-next',req)
  await submit({result:'Approve',reason:'Verified quantity'},'#decision-form');await act('decision-save',req)
  await role('U6');await nav('requests');await act('approval',req);await act('rma',req);await submit({rma:'RMA-'+req,proof:'Label-'+req,sent:'Confirmed sent'})
  const ret=await page.locator('main [data-act=return]').last().getAttribute('data-arg')
  await nav('logistics');await act('return',ret);await act('receipt',ret);await submit({qty0:'1',condition:'Inspected — acceptable',proof:'Matched one receipt'})
  await role('U2');await nav('logistics');await act('return',ret);await act('waiver-request',ret)
  await submit({reason:'Customer cannot send remaining damaged item',evidence:'Reviewed photos',ownerId:'U4'})
  await role('U4');await nav('requests');await act('tab','Return waivers')
  const waiver=await page.locator('main [data-act=waiver]').last().getAttribute('data-arg')
  await act('waiver',waiver);await submit({note:'Waive outstanding balance only',confirmed:true});await click('#waiver-save')
  await close();console.log('Partial return',ticket,req,ret,waiver)
  await role('U1');await nav('tickets');await input('#ticket-search',t);await act('export-filter');await getfile('filtered')
  await nav('tasks');await act('tasks-export');await getfile('tasks')
  await nav('insights');await act('insight-export');await getfile('cohort');await act('report-export');await getfile('missed')
  await click('[data-category-drill="0"]');const range=(await one('main .toolbar .badge').innerText()).match(/\d{4}-\d\d-\d\d/g)
  await click('[data-insight-view=questions]');assert.deepEqual([await one('#voc-from').inputValue(),await one('#voc-to').inputValue()],range)
  await click('#voc-clear');const defaultRange=[await one('#voc-from').inputValue(),await one('#voc-to').inputValue()];assert.notDeepEqual(defaultRange,range);
  await click('[data-insight-view=tickets]');await click('[data-insight-view=questions]');assert.deepEqual([await one('#voc-from').inputValue(),await one('#voc-to').inputValue()],defaultRange);
  await capture('voc')
  for(const k of ['questions','summary']){await click('[data-voc-export='+k+']');await getfile('voc-'+k)}
  await click('[data-voc-group]');await click('[data-voc-export=selection]');await getfile('selection')
  await click('[data-voc-mode="7 / 30 / 60 days"]')
  for(const k of ['enquiries','complaints']){await click('[data-voc-kind='+k+']');await click('[data-voc-export=rankings]');await getfile('rank-'+k)}
  await nav('calls');await act('ct-export');await getfile('call-logs')
  console.log('Report files',files.length)
  await nav('exports');await capture('exports')
  const options=await page.locator('#dataset option').allTextContents();assert.equal(options.length,12)
  for(const dataset of options){
   await submit({dataset,q:''},'#export-form')
   await getfile()
  }
  await act('export-demo-package');const json=await getfile()
  assert.equal(JSON.parse(json).manifest.length,33)
  const again=await getfile('repeat',true);assert(json.equals(again));console.log('All dataset downloads OK')
  await role('U4');await nav('exports');assert.equal(await page.locator('main a[download]').count(),0)
  await submit({dataset:'Tickets',q:'DEMO-309'},'#export-form');assert.equal(await page.locator('dialog[open]').count(),0)
  await submit({dataset:'Tickets',q:''},'#export-form');const onlyUK=await getfile('manager-uk');assert(!onlyUK.includes('United States'));assert(!onlyUK.includes('DEMO-309'))
  await submit({dataset:'Tickets',q:'maya.demo@example.com'},'#export-form');assert(!(await one('#export-csv').inputValue()).includes('maya.demo@example.com'));await close()
  const link=await one('main a[download]').getAttribute('href')
  await role('U1');assert(await page.evaluate(async link=>{try{await fetch(link);return false}catch{return true}},link));await nav('users');await act('download-markets','U4');await submit({'market-0':true})
  await role('U4');await nav('exports');await submit({dataset:'Tickets',q:'DEMO-309'},'#export-form');assert((await getfile('manager-extended')).includes('DEMO-309'))
  await role('U1');await nav('users');await act('download-markets','U4');await submit({'market-0':false})
  await role('U4');await nav('exports');assert.equal(await page.locator('main a[download]').count(),0)
  await submit({dataset:'Tickets',q:'DEMO-309'},'#export-form');assert.equal(await page.locator('dialog[open]').count(),0)
  await role('U2');await nav('tickets');await input('#ticket-search','DEMO-309');assert((await one('main').innerText()).includes('DEMO-309'))
  await page.setViewportSize({width:390,height:844});await page.reload();await one('#demo-user').waitFor();await capture('mobile')
  assert(await one('.desk-mobile-logo').isVisible());assert.deepEqual(errors,[])
  console.log('PASS',steps.length,'routes',files.length,'physical downloads, explicit extension and revocation')
  fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({url,files,steps,errors,exact:t,linked:other,draft,ticket,req,ret,waiver,range},null,2))
 }catch(err){await capture('failure');console.error(err.message.slice(0,450),err.stack.split('\n').filter(x=>x.includes('browser.cjs')).slice(-2),await one('h1').innerText().catch(()=>''),await one('#toast').innerText().catch(()=>''),errors.slice(-2));process.exitCode=1}
 finally{await b.close()}
})()
