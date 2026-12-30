// Runs a supplied browser script from work/qa against this build's demonstration mode, without changing the script.
// The scripts were written for a page that answers at once and keeps everything in memory. The mapping is:
//   1. Branded Chrome becomes the installed Chromium.
//   2. Before each step the page must be quiet: no request on its way for 80 ms, a heading on the page and no loading notice. The original page had no requests.
//   3. A withdrawn download link was a dead in-memory address and made fetch fail. Here the server refuses it with 403, so a refusal counts as failing.
//   4. Lists of returns and waivers show the newest record first here and last in the original, so "the one just made" is the first row.
//   5. Ranking buttons carry the category's ID instead of a running number, so "number 0" is the first button.
// Usage: node run.cjs browser.cjs http://127.0.0.1:8481/ <fresh output folder>
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
const real=require('playwright');
const [name,...rest]=process.argv.slice(2);
if(!/^http:\/\/127\.0\.0\.1:\d+\//.test(rest[0]||''))throw Error('Give the address of a local demonstration desk.');
const QUIET=80;
function watch(page){
 const going=new Set();let last=Date.now();
 const moved=r=>{going.delete(r);last=Date.now();};
 page.on('request',r=>{if(!r.url().startsWith('blob:')){going.add(r);last=Date.now();}});page.on('requestfinished',moved);page.on('requestfailed',moved);
 page.touched=()=>{last=Date.now();};
 page.quiet=async()=>{for(const end=Date.now()+9000;Date.now()<end;){if(!going.size&&Date.now()-last>=QUIET&&await page.evaluate(()=>!!document.querySelector('#main h1')&&![...document.querySelectorAll('[role=status],[aria-busy=true]')].some(e=>e.ariaBusy==='true'||/^(Loading|Updating|Refreshing|Saving)/.test(e.textContent))).catch(()=>false))return;await new Promise(d=>setTimeout(d,15));}};
 // Every locator made from this page waits first.
 const sample=page.locator('body'),kind=Object.getPrototypeOf(sample);
 if(!kind.waitsForQuiet){
  kind.waitsForQuiet=true;
  for(const step of ['click','selectOption','fill','setChecked','innerText','inputValue','isVisible','isDisabled','count','getAttribute','allTextContents','evaluateAll']){const plain=kind[step];kind[step]=async function(...a){await this.page().quiet?.();try{return await plain.apply(this,a);}finally{if(!/^(inner|input|is|count|get|all|eval)/.test(step))this.page().touched?.();}};}
 }
 return page;
}
const chromium={launch:async({channel,...o}={})=>{const b=await real.chromium.launch(o),open=b.newPage.bind(b);b.newPage=async(...a)=>watch(await open(...a));return b;}};
const file=path.resolve(__dirname,'../qa',name);
let text=fs.readFileSync(file,'utf8');
const swap=[['try{await fetch(link);return false}','try{const r=await fetch(link);if(!r.ok)throw Error(r.status);return false}'],
 ["locator('main [data-act=return]').last()","locator('main [data-act=return]').first()"],['[data-category-drill="0"]','main [data-category-drill]'],["locator('main [data-act=waiver]').last()","locator('main [data-act=waiver]').first()"]];
for(const [from,to] of swap)if(text.includes(from))text=text.replace(from,to);
process.argv=[process.argv[0],file,...rest];
const m=new Module(file,module);m.filename=file;m.paths=Module._nodeModulePaths(path.dirname(file));
const plain=m.require.bind(m);m.require=id=>id==='playwright'?{...real,chromium}:plain(id);
delete process.env.PLAYWRIGHT_PATH;
m._compile(text,file);
