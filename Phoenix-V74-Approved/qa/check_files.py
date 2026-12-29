from pathlib import Path
from collections import Counter
from validate_download import *
import sys
root=Path(sys.argv[1] if len(sys.argv)>1 else 'browser')
files=root/'files'
meta=json.loads((root/'results.json').read_text())
ref=next(files.glob('support-*.json'))
ds,js=validate_json(ref)
assert ref.read_bytes()==(files/'repeat.json').read_bytes()
results=[js,dict(js,file='repeat.json')];print('JSON OK',js['rows'],js['references'])
def parsecsv(f):return list(csv.DictReader(f.read_text('utf-8-sig').splitlines(keepends=True)))
for f in sorted(files.glob('*.csv')):
 try:
  rows=parsecsv(f)
  assert rows and f.read_bytes().startswith(b'\xef\xbb\xbf')
  if 'manager-' in f.name:
   market='United Kingdom' if '-uk' in f.name else 'United States'
   assert all(r['country']==market for r in rows)
   assert not set(rows[0]).intersection({'email','phone','customer_message','evidence','customer','customer_aliases'})
   assert all(v for v in (r['report_scope'] for r in rows))
   ids=[x['ticket_id'] for x in ds['tickets'] if x['country']==market and ('-uk' in f.name or x['ticket_id']=='DEMO-309')]
   assert sorted(ids)==sorted(r['ticket_id'] for r in rows)
   data,stats=read(f)
   assert not any(UNSAFE.search(k) for r in rows for k in r.values())
   stats.update(rows=len(rows),columns=len(rows[0]),dataset='tickets',mode='market-limited')
  else:
   stats=validate_csv(f,ds,False)
   if f.name.startswith('support-'):assert stats['rows']==len(ds[stats['dataset']]),f.name
  results.append(stats)
 except Exception as e:print('ERROR',f.name,str(e)[:155])
print('Checks',len(results))
assert len(results)==len(meta['files'])==29
assert len([r for r in results if r['file'].startswith('support-') and r['file'].endswith('csv')])==12
for n,b in [('exact',False),('linked',True)]:
 rows=parsecsv(files/(n+'.csv'))
 assert {r['ticket_id'] for r in rows}==({meta['exact'],meta['linked']} if b else {meta['exact']})
 assert {r['question_scope'] for r in rows}==({'ticket_with_linked'} if b else {'exact_ticket'})
 assert len(rows)==2+b and len({r['contact_id'] for r in rows})==1
for item in ['enquiries','complaints']:
 rows=parsecsv(files/f'rank-{item}.csv')
 assert set(int(r['days']) for r in rows)=={7,30,60} and all(1<=int(r['rank'])<=10 for r in rows)
 assert all(int(r['tickets'])<=int(r['questions']) for r in rows)
w=next(r for r in ds['returnWaivers'] if r['id']==meta['waiver'])
ret=next(r for r in ds['returns'] if r['id']==meta['ret'])
assert w['status']=='Approved' and ret['items'][0]['received']==1 and ret['receiptHistory']
assert all(r['store']=='uk' and r['ticket']==meta['draft'] for r in parsecsv(files/'AI-activity.csv'))
for x in results:
 x.update(result='Pass',suggested=next(r['suggested'] for r in meta['files'] if r['file']==x['file']))
with (root/'Downloads.csv').open('w',encoding='utf-8-sig',newline='') as out:
 cv=csv.DictWriter(out,fieldnames=['file','suggested','result','mode','dataset','rows','columns','bytes','sha256','fieldsCompared','derivedChecks','references','datasets'],extrasaction='ignore')
 cv.writeheader();cv.writerows(results)
(root/'validation.json').write_text(json.dumps(results,indent=2),encoding='utf8')
print('PASS',len(results),'files',sum(x.get('fieldsCompared',0) for x in results),'compared fields',sum(x.get('derivedChecks',0) for x in results),'derived checks')
