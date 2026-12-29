"""Run the independent scenarios. Exits 1 for failed scenarios. Review needs a policy choice."""
import os,sys,json,subprocess,shutil,concurrent.futures
from pathlib import Path
from collections import Counter
root=Path(__file__).resolve().parent
repo=root.parent/'app'
env=dict(os.environ,DESK_REPO=str(repo),SUPPORT_DESK_SOURCE=str(repo),DESK_BUILD='V7.4',PYTHONUTF8='1')
if (root/'node_modules/jsdom').exists():
 env.update(JSDOM_PATH=str(root/'node_modules/jsdom'),NODE_PATH=str(root/'node_modules'))
node=shutil.which('node')
if not node or not __debug__:sys.exit('Use Node 22 with jsdom 26.1.0 and Python with assertions enabled.')
tests={'desk':('D',16),'finance':('F',10),'channel':('C',38),'admin':('A',22),'handoff':('H',7),'analytics':('R',22),'finance-detail':('',0)}
def run(k):
 p=root/'new'/(k+'.json')
 orig=p.stat().st_mtime_ns if p.exists() else None
 pmod='admin-uat' if k=='admin' else k
 log=root/'logs'/(k+'-test.log')
 with log.open('wb') as f:
  st=subprocess.run([node,'new/'+pmod+'.mjs'],env=env,cwd=root,stdout=f,stderr=subprocess.STDOUT)
 assert not st.returncode and p.is_file() and p.stat().st_mtime_ns!=orig,(k,log)
 data=json.loads(p.read_text(encoding='utf-8-sig'))
 pre,n=tests[k]
 if n:
  assert len(data)==n and {r['id'] for r in data}=={pre+str(i).zfill(2) for i in range(1,n+1)},(k,log)
  c=Counter(r['result'] for r in data)
  assert set(c)<=set(['Pass','Review','Fail']),(k,c)
  print(k,dict(c),flush=True)
  return c
 assert len(data)>0
 return Counter()
if __name__=='__main__':
 (root/'logs').mkdir(exist_ok=True)
 with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
  result=sum(pool.map(run,tests),Counter())
 print('Scenario outcomes',dict(result))
 sys.exit(1 if result['Fail'] or result['Review'] else 0)
