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
  await role('U2');await nav('inbox');await act('v7-sample');await submit({scenario:'8 L filter dimensions',mailboxId:'fr'})
  const french=(await one('h1').innerText()).split(' ')[0];await act('claim');await act('questions-open');await submit();await act('v7-conversation');await act('v7-email-reviewed','','dialog[open] ');await act('ai-draft',french);await submit();await close()
  await role('U1');await nav('ai-insights');await input('#ai-store','fr')
  await one('#activity-scope').filter({hasText:'France'}).waitFor()
  await act('ai-report-export');const fr=await getfile('France-activity')
  assert(fr.includes(french));assert(!fr.includes(draft));assert(!ai.includes(french));assert(!errors.length)
  fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({url,files,draft,french,errors},null,2))
  console.log('PASS positive France and UK',french,draft)
 }catch(err){await capture('failure');console.error(err.message.slice(0,450),err.stack.split('\n').filter(x=>x.includes('browser.cjs')).slice(-2),await one('h1').innerText().catch(()=>''),await one('#toast').innerText().catch(()=>''),errors.slice(-2));process.exitCode=1}
 finally{await b.close()}
})()
