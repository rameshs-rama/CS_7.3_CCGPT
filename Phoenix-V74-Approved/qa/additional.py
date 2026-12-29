from validate_download import *
from pathlib import Path
import json
rows=[]
for f in [Path('replay/evidence/offline-exports'),*sorted(Path('evidence/finance-export').glob('MF*'))]:
 ds,info=validate_json(f/'whole.json')
 print(f.name,info['rows'],info['references'])
 if f.name=='offline-exports':
  w=ds['returnWaivers'][0]
  assert w['lines'][0]['received']==1 and w['lines'][0]['quantity']==1 and w['status']=='Approved' and w['customerNotice']['actorId']=='U2'
  assert next(t for t in ds['tickets'] if t['ticket_id']==w['ticketId'])['status']=='Closed'
  assert any(t['id']==w['returnId'] and t['receiptHistory'] for t in ds['returns'])
 for path in f.glob("*.csv"):
  try:
   rec=validate_csv(path,ds,True)
   assert rec['rows']==len(ds[rec['dataset']])
   rows.append(dict(rec,fixture=f.name,result='Pass'))
  except Exception as e:print(f.name,path.name,str(e)[:180])
print(len(rows),'files compared')
assert len(rows)==62
Path('evidence/additional.json').write_text(json.dumps(rows,indent=2),encoding='utf8')
