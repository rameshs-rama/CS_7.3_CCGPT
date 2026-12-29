import {readFile,realpath,lstat,readdir} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {join,resolve,sep} from 'node:path'
import {createHash} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import assert from 'node:assert/strict'
const root=await realpath(fileURLToPath(new URL('../',import.meta.url)))
const expected=new Set()
for(const line of (await readFile(join(root,'SHA256SUMS.txt'),'utf8')).trimEnd().split(/\r?\n/)){
 const [_,digest,path]=line.match(/^([a-f0-9]{64})  (.+)$/)||[]
 assert(digest && !expected.has(path),'Bad or repeated file name')
 const file=resolve(root,path)
 assert(file.startsWith(root+sep) && (await realpath(file)).startsWith(root+sep) && (await lstat(file)).isFile(),path)
 assert.equal(createHash('sha256').update(await readFile(file)).digest('hex'),digest,path)
 expected.add(path)
}
for(const dir of ['app','tools']){
 for(const name of await readdir(join(root,dir),{recursive:true})){
  const path=dir+'/'+name.split(sep).join('/')
  const s=await lstat(join(root,path))
  assert(s.isDirectory() || expected.has(path),'Unexpected file in code tree '+path)
 }
}
const j=JSON.parse(await readFile(join(root,'spec/Decisions.json'),'utf8'))
assert.equal(j.approved.length,12)
assert.equal(new Set(j.tests.map(x=>x.id)).size,60)
assert(j.tests.every(x=>x.automated==='Pass'))
console.log('Verified',expected.size,'files, 12 decisions and 60 test records.')
if(process.argv.includes('--tests')){
 const result=spawnSync(process.execPath,['--test','--test-concurrency=4','--test-reporter=tap'],{cwd:join(root,'app'),encoding:'utf8',maxBuffer:32*1024*1024})
 if(result.status!==0){console.error(result.stdout,result.stderr);process.exit(1)}
 for(const label of ['tests 708','pass 708','fail 0','skipped 0','cancelled 0','todo 0'])assert(result.stdout.includes('# '+label),label)
 for(const r of j.tests)assert(result.stdout.includes(' - '+r.id+' '),r.id)
 console.log(result.stdout.trim().split('\n').slice(-9).join('\n'))
}
