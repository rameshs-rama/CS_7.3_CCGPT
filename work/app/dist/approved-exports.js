import {STORES,hasGrant} from './v7-config.js?v=v74-20261229-md1';
const countries=STORES.map(s=>s.country);
const operational={
 tickets:'ticket_id customer_id country order_number type channel category status product owner created_at received_at subject priority working_now question_count parent_category_name child_category_name entry_lag_minutes customer_resolution_minutes resolved_at closed_at',
 questions:'question_id ticket_id customer_id country channel order_number ticket_created_at ticket_status question_text type category_id parent_category_name child_category_name product_names query_type_id created_at created_by status immediate answered_at owner due_at task_status task_original_due_at case_due question_due recovery_due first_missed_deadline',
 customers:'id name country createdAt updatedAt emailOptOut reviewOptOut',
 activities:'ticket_id customer_id type at recordedAt actor actorId action status',
 communications:'ticket_id customer_id actor actor_id direction created_at received_at record_type delivery_status recorded_at reply_origin reply_language reply_attribution message_outcome',
 'service-requests':'id ticketId kind type owner status decisionReason decidedAt requestedAt revision replacementPath stockStatus',
 returns:'id ticketId rma warehouse tracking stage owner receivedAt registeredAt due condition',
 'return-waivers':'id ticketId rma returnId status owner requestedAt decidedAt outcome revision',
 refunds:'id ticketId order country currency final status requestedAt requestId',
 disputes:'id ticketId country currency amount status kind due nextCheck providerDeadline owner createdAt',
 'follow-ups':'task_id ticket_id question_id created_at source_type stage action owner original_due current_due first_missed_deadline owner_at_first_miss completed_at status case_due question_due recovery_due ticket_entry_minutes customer_wait_minutes resolution_delay_minutes followup_compliance',
 calls:'id ticketId marketId market agent createdAt endedAt status direction disposition followupRequired',
 ai:'time actor actor_id ticket ticketId draft store action status edited handoff simulation',
 summary:'days rank from_ist to_ist group group_id name questions tickets conversations answered_immediately answered_later pending overdue immediate_pct pending_pct'
};
const projections={
 finance:{refunds:operational.refunds+' goods paid shipping sharedOrderBalance requesterId approverId',disputes:operational.disputes+' provider reference providerPaymentId submittedAt settlement bankCredit capturedAmount',tickets:'ticket_id country order_number status created_at'},
 logistics:{returns:operational.returns,'return-waivers':operational['return-waivers'],'service-requests':operational['service-requests'],tickets:'ticket_id country order_number product sku rma_numbers carrier_tracking status'},
 steward:{customers:'id name email phone country createdAt updatedAt version provisional'}
};
const kind=name=>name==='Call logs'?'calls':name.startsWith('voc-top-')||name.startsWith('voc-summary-')?'summary':name.startsWith('voc-')?'questions':name==='ai-demo-activity'?'ai':name==='missed-follow-ups'?'follow-ups':['filtered-tickets','insights-created-cohort'].includes(name)?'tickets':name.replace(/^support-/,'');
function cleanRecord(row){
 if(!row||typeof row!=='object')return row;
 if(Array.isArray(row))return row.map(cleanRecord);
 return Object.fromEntries(Object.entries(row).filter(([k])=>!/secret|password|token|credential|authorizationheader|api.?key|private.?key|cookie|session|rawpayload|requestheaders|responseheaders|configblob|fingerprint|__proto__|constructor|prototype/i.test(k)).map(([k,v])=>[k,cleanRecord(v)]));
}
export function searchLabel(db,user,q){
 if(!String(q||'').trim())return '';
 if(scopeOf(db,user)?.full)return 'Search '+q;
 const id=String(q).trim().toLowerCase(),t=db.tickets.find(t=>!t.test&&t.id.toLowerCase()===id);
 return t&&scopeOf(db,user)?.markets.includes(t.country)?'Search '+t.id:'Search applied';
}
export function scopeOf(db,user){
 const u=db.users.find(x=>x.id===user?.id);
 if(!u||!hasGrant(db,u,'read')||!hasGrant(db,u,'export'))return null;
 const roles=u.roles.filter(k=>db.roles.some(r=>r.id===k&&r.grants.includes('export')));
 const full=roles.includes('super')&&u.scope==='All markets';
 const management=full||roles.some(x=>['head','cm'].includes(x));
 const base=u.scope==='All markets'||u.scope==='All warehouses'&&roles.includes('logistics')?countries:countries.filter(c=>c===u.scope);
 const markets=[...new Set([...base,...(u.extraDownloadMarkets||[]).filter(c=>countries.includes(c))])];
 const fields=management?operational:Object.assign({},...roles.map(k=>Object.hasOwn(projections,k)?projections[k]:{}));
 if(!markets.length||!Object.keys(fields).length)return null;
 const stamp=JSON.stringify([u.id,u.scope,markets,u.downloadRevision||0,u.roles.map(id=>{const role=db.roles.find(r=>r.id===id);return [id,role?.grants,role?.downloadRevision||0]})]);
 return {u,markets,fields,stamp,full,management,label:full?'All markets':markets.join(', ')};
}
export function downloadAllowed(db,user,name){
 const s=scopeOf(db,user);
 if(!s)return false;
 if(name==='support-v7-complete-demo-data')return s.full;
 if(!Object.hasOwn(s.fields,kind(name)))return false;
 return datasetGrants(name).every(g=>hasGrant(db,s.u,g));
}
export function datasetGrants(name){
 return /^(voc-|insights-|missed-follow-ups)/.test(name)?['insights']:name==='ai-demo-activity'?['aiInsights']:name==='support-communications'?['kbRead']:[];
}
export function exportView(db,user){
 const s=scopeOf(db,user);
 if(!s?.management)return {...db,tickets:[]};
 if(s.full)return db;
 return {...db,tickets:db.tickets.filter(t=>s.markets.includes(t.country))};
}
export function projectDownload(db,user,name,rows,summaryAuthorised=false){
 const s=scopeOf(db,user),key=kind(name);
 if(!s||!downloadAllowed(db,user,name))throw Error('This dataset is outside your download permissions.');
 if(s.full)return {rows:rows.map(cleanRecord),scope:s};
 if(key==='summary'&&!summaryAuthorised)throw Error('Recalculate this report within your authorised markets first.');
 const pick=new Set(s.fields[key].split(' ')),tickets=new Map(db.tickets.map(t=>[t.id,t]));
 const allowed=t=>t&&!t.test&&s.markets.includes(t.country);
 const out=[],contactRoots=new Map();
 for(const t of db.tickets)if(allowed(t)&&!contactRoots.has(t.contactId||t.id))contactRoots.set(t.contactId||t.id,t.id);
 for(const row of rows){
  const tid=row.ticket_id||row.ticketId||'',t=tickets.get(tid);
  const callMarket=row.source_type==='call'?db.v7?.cloudtalk?.calls?.find(c=>c.id===row.source_id)?.marketId:null;
  const region=STORES.find(x=>x.id===(callMarket||row.marketId||row.store||row.storeId))?.country;
  if(key!=='summary'){
   if(tid&&!allowed(t)||row.ticketId&&row.ticket_id&&row.ticketId!==row.ticket_id)continue;
   if([row.country,region].filter(Boolean).some(m=>!s.markets.includes(m)))continue;
   if(!tid&&!s.markets.includes(row.country||region))continue;
  }
  const clean=Object.fromEntries(Object.entries(row).filter(([k,v])=>pick.has(k)&&['string','number','boolean'].includes(typeof v)));
  if(key==='questions'&&Array.isArray(row.product_names))clean.product_names=row.product_names.filter(v=>typeof v==='string');
  if(key==='questions'||key==='tickets'){
   clean.related_ticket_ids=(row.related_ticket_ids||[]).filter(id=>allowed(tickets.get(id)));
   clean.contact_id=allowed(tickets.get(row.contact_id))?row.contact_id:(contactRoots.get(t?.contactId||row.contact_id)||tid);
  }
  if(Object.keys(clean).length)out.push(clean);
 }
 return {rows:out,scope:s};
}
export function canRetrieve(db,user,row){
 const scope=scopeOf(db,user);
 return !!(row&&scope&&row.actorId===scope.u.id&&!row.revoked&&row.grantStamp===scope.stamp&&downloadAllowed(db,user,row.name));
}
export function auditDownload(db,user,name,action,criteria,count,fields=[],at=new Date().toISOString()){
 const scope=scopeOf(db,user),u=db.users.find(x=>x.id===user?.id);
 (db.adminLog??=[]).unshift({at,actor:u?.name||'Unknown',actorId:u?.id,type:'Download',action,status:action,text:[action,name,criteria||'All records',scope?.label||'No scope',count+' rows',fields.join(', ')||'No fields'].join(' · ')});
}
export function setExtraMarkets(db,operator,targetId,markets,at){
 const by=db.users.find(u=>u.id===operator?.id),target=db.users.find(u=>u.id===targetId);
 if(!by?.roles.includes('super')||!hasGrant(db,by,'users')||!target||by===target||!target.roles.includes('cm')||target.roles.some(x=>['head','super'].includes(x))||!hasGrant(db,target,'export')||!hasGrant(db,target,'read'))throw Error('A separate Super Admin must assign markets to an active Country Manager with export access.');
 if(!Array.isArray(markets)||markets.some(m=>!countries.includes(m)))throw Error('Choose a configured market.');
 const before=target.extraDownloadMarkets||[];
 target.extraDownloadMarkets=[...new Set(markets.filter(m=>target.scope!==m))];
 target.downloadRevision=(target.downloadRevision||0)+1;
 (db.adminLog??=[]).unshift({at,actorId:by.id,actor:by.name,type:'Download access',text:target.name+' · Additional export markets changed from '+(before.join(', ')||'none')+' to '+(target.extraDownloadMarkets.join(', ')||'none')+'. Approval scope unchanged.'});
}
