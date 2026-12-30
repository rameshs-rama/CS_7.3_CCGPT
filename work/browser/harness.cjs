// Shared helpers for browser checks against the running local stack.
const {chromium}=require('playwright');
const fs=require('node:fs'),path=require('node:path');
const DESK=process.env.PHOENIX_DESK||'http://127.0.0.1:8482',DEMO=process.env.PHOENIX_DEMO||'http://127.0.0.1:8481';
const PASSWORD='phoenix-local-only';
const EMAIL={U1:'ramesh.demo@example.com',U2:'rithika.demo@example.com',U3:'brinda.demo@example.com',U4:'naveen.demo@example.com',U5:'divya.demo@example.com',U6:'logistics.demo@example.com',U7:'finance.demo@example.com','U-DEVELOPER':'developer.demo@example.com'};
async function suite(name,run){
 const out=process.env.PHOENIX_OUT||path.join(__dirname,'../evidence/browser',name);
 fs.mkdirSync(out,{recursive:true});
 const browser=await chromium.launch(),rows=[],problems=[];
 const open=async(url,{width=1440,height=1000,touch=false,away=false}={})=>{
  const context=await browser.newContext({viewport:{width,height},hasTouch:touch});
  await context.route(u=>/^https?:$/.test(u.protocol)&&u.hostname!=='127.0.0.1',r=>r.abort()); // nothing leaves this computer
  if(away)await context.addInitScript(()=>{window.away=true;Object.defineProperty(document,'visibilityState',{get:()=>window.away?'hidden':'visible'});}); // a tab nobody is looking at
  const page=await context.newPage();page.setDefaultTimeout(8000);
  page.on('pageerror',e=>problems.push('page error: '+(e.stack||e.message).slice(0,700)));
  page.on('console',m=>{if(m.type()==='error'&&!(page.expectDrop&&/net::ERR_FAILED/.test(m.text()))&&!/status of (401|403|404|409|422)/.test(m.text()))problems.push('console: '+m.text().slice(0,200));});
  page.on('request',r=>{if(!/^(http:\/\/127\.0\.0\.1|data:|blob:)/.test(r.url()))problems.push('external request: '+r.url());});
  await page.goto(url);
  return page;
 };
 const signIn=async(id,size)=>{
  const page=await open(DESK,size);
  await page.fill('#email',EMAIL[id]||id);await page.fill('#password',PASSWORD);await page.click('button[type=submit]');
  await page.waitForSelector('.nav-item',{state:'attached'});
  return page;
 };
 // `breaks`: the check breaks a page on purpose, so the errors it causes are expected.
 const check=async(label,fn,{breaks}={})=>{
  const before=problems.length;
  try{const seen=await fn();if(breaks)problems.length=before;rows.push({label,result:'pass',seen:seen??''});console.log('pass  '+label);}
  catch(e){rows.push({label,result:'FAIL',seen:e.message.slice(0,1500)});console.log('FAIL  '+label+'\n      '+e.message.split('\n').slice(0,14).join('\n      '));}
 };
 const shot=(page,file)=>page.screenshot({path:path.join(out,file+'.png'),fullPage:false});
 try{await run({browser,open,signIn,check,shot,out});}finally{await browser.close();}
 await Promise.resolve();
 for(const p of new Set(problems))rows.push({label:p,result:'FAIL',seen:''}),console.log('FAIL  '+p);
 const failed=rows.filter(r=>r.result!=='pass').length;
 fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({suite:name,at:new Date().toISOString(),passed:rows.length-failed,failed,rows},null,1));
 console.log(`${name}: ${rows.length-failed} passed, ${failed} failed`);
 process.exitCode=failed?1:0;
}
const assert=require('node:assert/strict');
const noOverflow=async page=>{const x=await page.evaluate(()=>[document.documentElement.scrollWidth,innerWidth]);assert(x[0]<=x[1]+1,'Page is wider than the screen: '+x);};
module.exports={suite,assert,noOverflow,DESK,DEMO,PASSWORD,EMAIL};
