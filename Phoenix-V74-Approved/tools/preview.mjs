/* Loopback-only static preview. No package files, server writes or directory listings. */
import {createServer} from 'node:http'
import {readFile,realpath,lstat} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {extname,resolve,relative,sep,isAbsolute} from 'node:path'
const base=await realpath(fileURLToPath(new URL('../app/dist/',import.meta.url)))
const types={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.png':'image/png'}
const server=createServer(async (request,response)=>{
  const stop=code=>{response.writeHead(code);response.end()}
  if(request.headers.host!=='127.0.0.1:8474')return stop(403)
  if(!['HEAD','GET'].includes(request.method))return stop(405)
  try {
    let name=decodeURIComponent(request.url.split('?')[0])
    if(name==='/')name='/index.html'
    if(!/^\/(?:assets\/)?[a-z0-9_-]+\.(?:css|js|html|png)$/i.test(name))return stop(404)
    const file=await realpath(resolve(base,name.slice(1)))
    const rel=relative(base,file)
    if(rel.startsWith('..'+sep)||isAbsolute(rel)||!(await lstat(file)).isFile())return stop(404)
    const body=await readFile(file)
    response.writeHead(200,{'content-type':types[extname(file)],'cache-control':'no-store','x-content-type-options':'nosniff','content-security-policy':"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'none'; frame-ancestors 'none'; object-src 'none'; form-action 'none'"})
    response.end(request.method==='GET'?body:undefined)
  } catch {stop(404)}
})
server.listen(8474,'127.0.0.1',()=>console.log('Demo only at http://127.0.0.1:8474/   Stop with Ctrl+C'))
