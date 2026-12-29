"""Validate saved Phoenix Support Desk V7.4 CSVs against a same-session JSON export.
Usage: python validate_download.py DIRECTORY [--json FILE] [--full] [--out REPORT.json]
Use --full only for unfiltered downloads. Aggregate reports get arithmetic checks only.
Never edits the downloaded files. Uses the Python standard library.
"""
from pathlib import Path
from collections import defaultdict
import argparse, csv, io, json, hashlib, re, sys, math
from datetime import datetime

csv.field_size_limit(100_000_000)
MAPPING = dict(created_at='createdAt',task_id='id',ticket_id='ticketId',question_id='questionId',source_type='sourceType',source_id='sourceId',stage='step',action='title',owner_id='ownerId',original_due='originalDueAt',current_due='dueAt',first_missed_deadline='firstMissedAt',owner_at_first_miss='ownerAtFirstMiss',completed_at='completedAt',completion_recorded_at='completionRecordedAt',cancelled_at='cancelledAt',reminder_at='remindAt',history_coverage='coverage')
DATASETS = set('tickets questions customers users roles categories masterData activities communications serviceRequests returns returnWaivers refunds disputes followups corrections unmatchedParcels knowledge aiDrafts aiEvents aiSettings reviews reviewSuppressions shopifyOrders shopifyConnections mailboxes gmailSetup aiSetup calls callSettings callEvents audit importBatches'.split())
SHAPES = {
'tickets':'ticket_id question_ids question_count customer_id status',
'questions':'ticket_id question_id immediate status child_category_name',
'activities':'ticket_id customer_id at actor type text',
'communications':'record_type direction source_message_id outbox_attempt_id',
'followups':'task_id ticket_id source_id stage original_due',
'customers':'id name email phone aliases',
'serviceRequests':'id ticketId kind revision itemLines',
'returns':'id ticketId rma warehouse items balance',
'returnWaivers':'id ticketId returnId rma lines',
'refunds':'id ticketId goods currency paid',
'disputes':'id ticketId providerDeadline submitted',
'calls':'id callUuid marketId agentUserId events',
'aiEvents':'actor_id action time simulation detail',
'aggregate':'group_id questions answered_immediately answered_later pending pending_pct'}
UNSAFE=re.compile(r'^[\s\ufeff]*[=+@-]|^[\t\r\n]')
SECRET=re.compile(r'secret|password|token|credential|authorizationheader|api.?key|private.?key|cookie|session|rawpayload|requestheaders|responseheaders|configblob', re.I)
def check(ok, explanation):
    if not ok: raise ValueError(explanation)
def obj(entries):
    check(len(set(k for k,v in entries))==len(entries),'Repeated JSON key')
    return dict(entries)
def scan(x):
    if isinstance(x,dict):
        for k,v in x.items():
            check(not SECRET.search(k),'Disallowed JSON field '+k)
            check(k!='liveConnected' or v is False,'Unexpected live connection')
            scan(v)
    elif isinstance(x,list):
        for el in x:scan(el)
    elif isinstance(x,float):check(math.isfinite(x),'Non-finite value')
def read(f):
    b=f.read_bytes()
    return b.decode('utf-8-sig'),dict(file=f.name,bytes=len(b),sha256=hashlib.sha256(b).hexdigest(),utf8BOM=b.startswith(b'\xef\xbb\xbf'))
def validate_json(f):
    text,rec=read(f)
    data=json.loads(text,object_pairs_hook=obj)
    md=data['metadata'];ds=data['datasets'];manifest=data['manifest']
    check(md['simulation'] is True and md['liveConnections'] is False and md['restorableBackup'] is False,'JSON demo flags')
    datetime.fromisoformat(md['exportedAt'].replace('Z','+00:00'))
    scan(ds)
    totals={k:len(v) for k,v in ds.items()}
    check(set(ds)==DATASETS and len(manifest)==33 and {m['dataset']:m['rows'] for m in manifest}==totals,'JSON manifest')
    check(len(data['relations'])==21,'Unexpected relationship count')
    checks=0
    for rel in data['relations']:
        src,col=rel['from'].split('.');dest,key=rel['to'].split('.')
        ids={s.get(key) for s in ds[dest]}
        for row in ds[src]:
            vals=row.get(col.removesuffix('[]'))
            if vals in (None,''):continue
            for ref in vals if col.endswith('[]') else [vals]:
                check(ref in ids,'Broken link '+rel['from']+' -> '+rel['to']);checks+=1
    questions=defaultdict(list)
    for q in ds['questions']:questions[q['ticket_id']].append(q)
    for t in ds['tickets']:
        qs=questions[t['ticket_id']]
        qids=[q['question_id'] for q in qs]
        check(sorted(t['question_ids'])==sorted(qids) and len(qids)==len(set(qids)),'Question ID mismatch')
        expected=[len(qs),sum(q['immediate'] is True for q in qs),sum(q['status']=='Follow-up' for q in qs)]
        actual=[t[x] for x in ('question_count','immediate_answer_count','open_question_count')]
        check(actual==expected or (not qs and actual==[None]*3),'Question totals mismatch for '+t['ticket_id'])
    for k,id_field in [('tickets','ticket_id'),('questions','question_id'),('customers','id'),('followups','id')]:
        keys={s[id_field] for s in ds[k]}
        check(len(keys)==len(ds[k]) and '' not in keys and None not in keys,'Invalid primary key in '+k)
    rec.update(datasets=len(ds),totals=totals,rows=sum(totals.values()),references=checks,exportedAt=md['exportedAt'])
    return ds,rec
def equivalent(value,source):
    if source is None:return value==''
    if isinstance(source,(list,dict,bool)):
        return json.loads(value,object_pairs_hook=obj)==source
    expected=str(source)
    if UNSAFE.search(expected):expected="'"+expected
    return value==expected
def index(k,x):
    if k=='tickets':return x['ticket_id']
    if k=='questions':return x['question_id']
    if k=='activities':return (x.get('ticket_id',x.get('ticketId','')),x.get('at') or '',x.get('type') or '')
    if k=='communications':return (x['record_type'],x.get('source_message_id') or '',x.get('outbox_attempt_id') or '')
    if k=='aiEvents':return (x.get('time',x.get('at')),x.get('actor_id',x.get('actorId')),x.get('action',x.get('type')))
    if k=='followups':return x.get('task_id',x.get('id'))
    return x['id']
def match(k,x,y,ds,users,tickets):
    errors=[];fields=0;derived=0
    for col,v in x.items():
        if col in ('report_scope','time_basis','question_scope'):
            if not v.strip():errors.append(col)
            continue
        key=col
        if k=='followups':key=MAPPING.get(col,col)
        if k=='activities' and col=='ticket_id':key='ticketId'
        if k=='aiEvents':
            key={'time':'at','actor_id':'actorId','ticket':'ticketId','store':'storeId','draft':'draftId','action':'type'}.get(col,col)
            if col in {'generated_by_id','reviewed_by_id','sent_by_id'}:
                if v and v not in users:errors.append(col)
                continue
        src=y.get(key)
        if k=='activities' and col=='customer_id':src=tickets[y['ticketId']]['customer_id']
        if k=='followups':
            ticket=tickets.get(y.get('ticketId'),{})
            def diff(a,b):
                if not a or not b:return None
                return math.floor((datetime.fromisoformat(b)-datetime.fromisoformat(a)).total_seconds()/60)
            if col=='case_due':src=y.get('caseDueAt') or ticket.get('resolution_due')
            if col=='question_due':src=y.get('questionDueAt')
            if col=='recovery_due':src=y.get('recoveryDueAt')
            if col=='followup_compliance':src=('Unverified' if y.get('coverage')!='complete' else 'Missed' if y.get('firstMissedAt') else {'completed':'On time','cancelled':'Cancelled'}.get(y['status'],'Open'))
            if col in ('ticket_entry_minutes','customer_wait_minutes','resolution_delay_minutes'):
                entry=diff(ticket.get('received_at'),ticket.get('recorded_at') or ticket.get('created_at'))
                valid=entry is not None and entry>=0 and not str(ticket.get('sla_basis','')).startswith('Receipt unavailable')
                resolved=diff(ticket.get('recorded_at') or ticket.get('created_at'),ticket.get('resolved_at'))
                resolved=resolved is not None and resolved>=0
                if col=='ticket_entry_minutes':src=entry if valid else None
                if col=='customer_wait_minutes':src=diff(ticket.get('received_at'),ticket.get('resolved_at')) if resolved and valid else None
                if col=='resolution_delay_minutes':src=max(0,diff(ticket.get('resolution_due'),ticket.get('resolved_at'))) if resolved and ticket.get('resolution_due') else None
            if col=='owner':src=users.get(y['ownerId'])
            if col=='owner_at_first_miss':src=users.get(y.get('ownerAtFirstMiss'))
        if k=='aiEvents' and col in {'edited','handoff'}:src=bool(src)
        if k=='returns' and col=='balance':
            balances=json.loads(v)
            ok=len(balances)==len(y['items'])
            for item,b in zip(y['items'],balances):
                ok&=b['lineId']==item['lineId'] and b['expected']==item['expected'] and b['received']==item.get('received',0) and b['remaining']==max(0,b['expected']-b['received']-b['waived'])
            if not ok:errors.append(col)
            derived+=1
            continue
        if k=='calls':
            if col=='agent':src=users.get(y['agentUserId'])
            if col=='market':src={'us':'Phoenix USA'}.get(y['marketId'])
            if col=='callMode':
                if 'Demonstration only' not in v:errors.append(col)
                derived+=1
                continue
            if col=='tasks':
                refs={t['id']:t for t in ds['followups'] if t['sourceType']=='call' and t['sourceId']==y['id']}
                tasks=json.loads(v)
                if (len(tasks)!=len(refs) or {t['id'] for t in tasks}!=set(refs)
                    or any(a!=refs[t['id']].get(b) for t in tasks for b,a in t.items())):errors.append(col)
                derived+=1
                continue
            if col=='events':
                events=json.loads(v)
                for event in events:event.pop('fingerprint',None)
                if events!=src:errors.append(col)
                derived+=1
                continue
        if not equivalent(v,src):errors.append(col)
        fields+=1
    return errors,fields,derived
def validate_csv(f,ds,full):
    text,rec=read(f)
    rows=list(csv.reader(io.StringIO(text,newline=''),strict=True))
    check(len(rows)>1,'CSV has no records')
    header=rows[0]
    check(all(header) and len(set(header))==len(header) and all(len(row)==len(header) for row in rows[1:]),'CSV has duplicate headers, missing cells or shifted rows')
    check(not any(UNSAFE.search(v) for row in rows for v in row),'CSV contains an unescaped leading formula character')
    names=[k for k,attrs in SHAPES.items() if set(attrs.split())<=set(header)]
    check(len(names)==1,'Unrecognised CSV schema '+str(names))
    k=names[0]
    vals=[dict(zip(header,row)) for row in rows[1:]]
    rec.update(dataset=k,columns=len(header),rows=len(vals))
    if k=='aggregate':
        for x in vals:
            n=int(x['questions'])
            check(n==sum(int(x[c]) for c in ['answered_immediately','answered_later','pending']),'Report total')
            if n:check(abs(float(x['pending_pct'])-100*int(x['pending'])/n)<0.051,'Report percentage')
        rec.update(mode='arithmetic only')
        return rec
    pool=defaultdict(list)
    for y in ds[k]:pool[index(k,y)].append(y)
    users={s['id']:s['name'] for s in ds['users']};tickets={s['ticket_id']:s for s in ds['tickets']}
    fields=derived=0
    expected_columns=set()
    for i,x in enumerate(vals,2):
        options=pool.get(index(k,x))
        check(options,'Missing or repeated row at CSV line '+str(i))
        best=None
        for j,y in enumerate(options):
            errors,a,b=match(k,x,y,ds,users,tickets)
            if not errors:
                fields+=a;derived+=b;expected_columns.update(y);options.pop(j);break
            if best is None or len(errors)<len(best):best=errors
        else:raise ValueError(f'CSV row {i} differs from JSON in '+', '.join(best))
    if k=='activities':
        expected_columns.discard('ticketId')
        expected_columns.update(['ticket_id','customer_id'])
    if k=='followups':
        expected_columns=set(MAPPING)|{'status','history','owner','outcome'}
    if k!='aiEvents':
        missing=expected_columns-set(header)
        check(not missing,'CSV missing columns '+', '.join(sorted(missing)))
    subset=len(vals)<len(ds[k])
    if full and 'report_scope' not in header:check(not subset,'Unfiltered dataset incomplete')
    rec.update(mode='subset' if subset else 'complete',jsonRows=len(ds[k]),fieldsCompared=fields,derivedChecks=derived)
    return rec
def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('directory',type=Path)
    ap.add_argument('--full',action='store_true')
    ap.add_argument('--json',type=Path,help='Name within the input directory or absolute path')
    ap.add_argument('--out',type=Path,help='Write results outside the input directory')
    args=ap.parse_args()
    root=args.directory.resolve()
    if args.out and args.out.resolve().parent==root:ap.error('Put the result outside the input directory')
    files=sorted(p for p in root.iterdir() if p.is_file())
    jsons=[root/args.json] if args.json else [p for p in files if p.suffix.lower()=='.json']
    csvs=[p for p in files if p.suffix.lower()=='.csv']
    check(jsons and csvs,'Supply a same-session JSON and at least one CSV')
    checks=[];ref=None
    for f in jsons:
        try:
            ds,rec=validate_json(f)
            if ref is None:ref=ds
            else:check(ds==ref,'Snapshots differ. Select one same-session JSON with --json')
            rec['result']='PASS'
        except Exception as e:rec={'file':f.name,'result':'FAIL','error':str(e)}
        checks.append(rec)
    if ref is not None:
        for f in csvs:
            try:
                rec=validate_csv(f,ref,args.full);rec['result']='PASS'
            except Exception as e:rec={'file':f.name,'result':'FAIL','error':str(e)}
            checks.append(rec)
    ok=all(c['result']=='PASS' for c in checks)
    report=dict(result='PASS' if ok else 'FAIL',jsonFiles=len(jsons),csvFiles=len(csvs),rowsCompared=sum(c['rows'] for c in checks if 'fieldsCompared' in c),fieldsCompared=sum(c.get('fieldsCompared',0) for c in checks),derivedChecks=sum(c.get('derivedChecks',0) for c in checks),checks=checks)
    if args.out:args.out.write_text(json.dumps(report,indent=2),'utf8')
    print({k:v for k,v in report.items() if k!='checks'})
    for c in checks:print(c['result'],c['file'],c.get('mode',''),c.get('rows',''),c.get('error',''))
    return 0 if ok else 1
if __name__=='__main__':sys.exit(main())
