import run,sys,subprocess,json,os
from pathlib import Path
here=Path.cwd()
e={**run.env,'NODE_PATH':str(here/'node_modules'),'JSDOM_PATH':str(here/'node_modules/jsdom')}
def invoke(name,cmd):
 with (here/'logs'/(name+'.log')).open('w',encoding='utf8') as log:
  r=subprocess.run(cmd,env=e,stdout=log,stderr=subprocess.STDOUT)
 print(name,r.returncode,flush=True)
 return r.returncode==0
batch=[x for x in run.base+run.extra if x!='regression']
results=run.batch(batch)
results+=run.batch(['verify-reports'])
for name,cmd in [('run147',[sys.executable,'repeat.py']),('matrix',['node','oversight/verify-roles.mjs']),('extra',['node','qa/Verify-extra.mjs']),('more',[sys.executable,'extras.py'])]+[(k,['node',k+'.mjs'])for k in ['intake-ui','returns-ui','triage-ui']]:
 results.append(invoke(name,cmd))
print('Total',len(results),'failures',results.count(False),flush=True)
if not all(results):sys.exit(1)
subprocess.run([sys.executable,'additional.py'],env=e,check=True)
subprocess.run([sys.executable,'scenario-check.py'],env=e,check=True)
