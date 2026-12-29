from pathlib import Path
import csv,json
r=Path(__file__).resolve().parent/'report-exports'
d=json.loads((r/'all.json').read_text(encoding='utf-8'))
ds=d['datasets']
assert len(ds)==len(d['manifest'])==33
def csvfile(f):
 with open(r/(f+'.csv'),encoding='utf-8-sig',newline='') as stream: rows=list(csv.DictReader(stream))
 assert rows and all(None not in x and None not in x.values() for x in rows)
 return rows
rows={p.stem:csvfile(p.stem) for p in r.glob('*.csv')}
assert len(rows)==12
assert len(rows['filtered'])==1 and rows['filtered'][0]['question_count']=='2'
first=rows['filtered'][0]['ticket_id'];assert first=='DEMO-1001'
assert len(rows['questions'])==2 and {x['ticket_id'] for x in rows['questions']}=={first}
assert {x['type'] for x in rows['questions']}=={'Enquiry','Complaint'}
assert {x['status'] for x in rows['questions']}=={'Follow-up','Answered'}
assert len(rows['selection'])==1 and any(all(x[k]==v for k,v in rows['selection'][0].items() if k!='report_scope') for x in rows['questions']) and rows['selection'][0]['report_scope']
s=rows['summary'][0];assert [s[k] for k in ['tickets','questions','answered_immediately','pending','pending_pct']]==['1','2','1','1','50.0']
assert all(x['status']=='open' for x in rows['tasks']) and all(x['first_missed_deadline'] for x in rows['missed'])
assert first not in {x['ticket_id'] for x in rows['cohort']}
for key in ('enquiries','complaints'):
 assert [x['days'] for x in rows[key]]==['7','30','60']
 assert all(x['group']==key and x['rank']==x['questions']==x['tickets']=='1' for x in rows[key])
assert rows['ai'][0]['simulation']=='true' and rows['ai'][0]['action']=='Automation settings changed'
assert rows['calls'][0]['id']==ds['calls'][0]['id']
msg=[m for m in rows['communications'] if m['message_reviewed_by_id']=='U2' and m['message_reviewed_at'] and m['unread']=='false']
assert msg and any(t['source_message_id']==msg[-1]['source_message_id'] and t['message_reviewed_by_id']=='U2' for t in ds['communications'])
for k,values in sorted(rows.items()):print('PASS',k,len(values),'rows')
print('PASS 33 JSON datasets and inbound reviewer link')
