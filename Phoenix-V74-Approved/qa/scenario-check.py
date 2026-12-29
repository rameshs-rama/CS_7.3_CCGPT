from pathlib import Path
import json,re
assert __debug__
results={}
def add(i,v):
 assert i not in results,i
 results[i]=v
def get(f):return json.loads(Path(f).read_text('utf-8-sig'))
for n in ['admin','analytics','finance','desk','channel','handoff']:
 f='new/'+n+'.json'
 for r in get(f):
  assert r['result']=='Pass',r
  add(r['id'],(r['observed'],f))
assert len(results)==115
for i,l in re.findall(r'^PASS (S\d\d) (.+)$',Path('logs/service-ui.txt').read_text('utf-8-sig'),re.M):add('Service '+i,(l,'logs/service-ui.txt'))
assert len(results)==140
for row in get('logs/extra.log'):
 assert row['result']=='Pass'
 add(row['id'],(row['evidence'],'logs/extra.log'))
for r in get('new/finance-detail.json'):
 if r['kind'].startswith('Manual'):
  assert r['requested']==399 and not r['paid'] and r['hold']
 else:
  assert r['finalPaid']==125 and r['finalStatus']=='Closed' and r['finalReference'] and r['same']
  add('FIN-'+r['kind'],('Verified sale. Settled 125, reference recorded. Closed.','new/finance-detail.json'))
assert len(results)==147
print('147 unique simulated case results validated')
