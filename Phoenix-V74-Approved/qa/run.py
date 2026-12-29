"""V7.4 isolated UAT. Requires Node 22, jsdom 26.1 and Python with assertions."""
from pathlib import Path
import os,sys,json,subprocess,concurrent.futures,shutil
root=Path(__file__).resolve().parent
repo=root.parent/'app'
if not repo.is_dir():repo=root/'snapshot'
ev=root/'replay'/'evidence'
env=dict(os.environ,DESK_BUILD='V7.4',DESK_REPO=str(repo),SUPPORT_DESK_SOURCE=str(repo),PYTHONUTF8='1',PYTHONIOENCODING='utf-8')
node=shutil.which('node')
if not __debug__ or not node:raise RuntimeError('Run with Python assertions enabled and install Node.js')
for p in ['logs','evidence']: (root/p).mkdir(exist_ok=True)
def run(name):
 wd=ev
 out={'service-ui':'service-ui.txt','service-calculations':'service-calculations.txt','commerce-probes':'commerce-log.txt','commerce-ui':'commerce-ui.txt','crosscheck-refund':'crosscheck-refund.txt','extended-exports':'extended-exports.txt','extra-exports':'extra-exports.txt','metrics-extra':'metrics-extra.txt','crosscheck-classification':'crosscheck-classification.txt','channels-scenarios':'channels-results.json'}.get(name)
 cmd=[node,name+'.mjs']+([str(repo)] if name in ('commerce-probes','channels-scenarios') else [])
 if name=='regression':
  wd=repo
  cmd=[node,'--test',*sorted(str(x) for x in (repo/'tests').glob('*.test.mjs'))]
  out='regression.tap'
 elif name in ('verify-reports','verify-export-fields','matrix','compare-finance'):
  out={'verify-reports':'report-results.txt','verify-export-fields':'export-verification.txt'}.get(name)
  wd=root if name=='compare-finance' else ev
  cmd=[sys.executable,{'matrix':'../checks/matrix.py','compare-finance':'cases/compare-finance.py'}.get(name,name+'.py')]
 elif (root/'cases'/(name+'.mjs')).exists():
  wd=root
  cmd=[node,'cases/'+name+'.mjs']
 p=subprocess.run(cmd,cwd=wd,env=env,stdout=subprocess.PIPE,stderr=subprocess.STDOUT)
 text=p.stdout.decode('utf8',errors='replace')
 if out:(ev/out).write_text(text,'utf8')
 (root/'logs'/(name+'.txt')).write_text(text,'utf8')
 if p.returncode or 'FAIL' in text.replace(chr(34)+'FAIL'+chr(34)+': 0','') or 'ERROR ' in text or (name=='regression' and '# skipped 0' not in text):
  print('REVIEW',name,flush=True);return False
 print('Ran',name,flush=True);return True
def batch(names):
 with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:return list(pool.map(run,names))
base='regression approval-scope handovers finance-approved-ui review-journeys single-role admin-lifecycle desk-journeys worker-journeys shared-call channel-forms channels-scenarios service-ui service-calculations commerce-probes commerce-ui crosscheck-refund crosscheck-classification metrics-scenarios metrics-extra extended-exports extra-exports'.split()
extra=[p.stem for p in sorted((root/'cases').glob('*.mjs')) if p.stem!='setup']
