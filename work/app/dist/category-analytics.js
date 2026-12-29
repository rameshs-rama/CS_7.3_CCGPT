// Current reports join stable category IDs to today's catalogue. Recorded
// snapshots remain evidence, never a second grouping key for the same category.
const DAY=86400000;
export const CATEGORY_REPORT_POLICY='Current category IDs and current parent mapping; recorded names and parent IDs remain in ticket exports. Master edits can restate historical rollups; ticket reclassification is audited separately.';
const id=value=>String(value??'');
const stamp=value=>{const ms=Date.parse(value);return Number.isFinite(ms)?ms:null;};
export function shiftReportDate(value,days){const ms=Date.parse(value+'T12:00:00Z');if(!Number.isFinite(ms))throw Error('Choose a valid report date.');return new Date(ms+days*DAY).toISOString().slice(0,10);}
export function reportDateRange(from,to){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(from||'')||!/^\d{4}-\d{2}-\d{2}$/.test(to||'')||shiftReportDate(from,0)!==from||shiftReportDate(to,0)!==to)throw Error('Choose valid From and To dates.');
 const start=Date.parse(from+'T00:00:00+05:30'),end=Date.parse(to+'T00:00:00+05:30')+DAY;if(end<=start)throw Error('The To date must be on or after the From date.');
 const days=(end-start)/DAY;return {from,to,start,end,days,previousFrom:shiftReportDate(from,-days),previousTo:shiftReportDate(from,-1)};
}
export function categoryIdentity(db,t){
 const node=(db.categoryNodes||[]).find(n=>n.id===t.categoryId),parent=node?.parentId?(db.categoryNodes||[]).find(n=>n.id===node.parentId):node;
 const unknown=!node||t.categoryId==='CAT-15',queryTypeId=id(t.queryTypeId||node?.queryTypeId),query=db.masters?.['Query Types']?.find(q=>q.id===queryTypeId);
 if(unknown)return {categoryId:id(t.categoryId||'unclassified'),queryTypeId,queryTypeName:query?.name||t.type||'Unknown',parentId:'unclassified',parentName:'Needs classification',childId:'',childName:'',path:t.category||'Needs classification',unclassified:true};
 const parentId=id(parent?.id||node.parentId),parentName=parent?.name||'Missing parent',childId=node.parentId?id(node.id):'',childName=node.parentId?node.name:'';
 return {categoryId:id(node.id),queryTypeId,queryTypeName:query?.name||t.type||'Unknown',parentId,parentName,childId,childName,path:[query?.name||t.type,parentName,childName].filter(Boolean).join(' > '),unclassified:false};
}
export function captureCategorySnapshot(db,t,at=new Date().toISOString(),{legacy=false,replace=false}={}){
 if(t.categorySnapshot&&!replace)return t.categorySnapshot;
 const current=categoryIdentity(db,t),parts=String(t.category||'').split(' > '),historicalNames=legacy&&parts.length>=2;
 const snapshot={...current,parentName:historicalNames?parts[1]:current.parentName,childName:historicalNames&&parts.length>2?parts.slice(2).join(' > '):current.childName,path:t.category||current.path,capturedAt:at,capturedBy:legacy?'Legacy backfill':'Classification capture',relationshipEvidence:legacy?'Parent relationship observed at backfill; original relationship before backfill is not proven.':'Category and parent selected when recorded.'};
 t.categorySnapshot=snapshot;return snapshot;
}
export function initialiseCategorySnapshots(db,at=new Date().toISOString()){
 db.reportingTaxonomy??={complaintQueryTypeId:db.masters?.['Query Types']?.find(q=>q.name==='Complaint')?.id||'',enquiryQueryTypeId:db.masters?.['Query Types']?.find(q=>q.name==='Enquiry')?.id||''};
 for(const t of db.tickets||[])captureCategorySnapshot(db,t,at,{legacy:true});
 return db.reportingTaxonomy;
}
export function categoryExportFields(db,t){
 const c=categoryIdentity(db,t),s=t.categorySnapshot;
 return {parent_category_id:c.parentId,parent_category_name:c.parentName,child_category_id:c.childId,child_category_name:c.childName,current_category_path:c.path,category_mapping_policy:CATEGORY_REPORT_POLICY,
 recorded_parent_category_id:s?.parentId||'',recorded_parent_category_name:s?.parentName||'',recorded_child_category_id:s?.childId||'',recorded_child_category_name:s?.childName||'',recorded_category_path:s?.path||t.category||'',category_snapshot_captured_at:s?.capturedAt||'',category_snapshot_basis:s?.relationshipEvidence||'No snapshot captured; original path only.',category_snapshot:s?structuredClone(s):null};
}
// Resolve stable IDs and current labels before considering a historic alias.
// Historic names are usable only while their mapping is unambiguous.
export function channelIdentity(db,value){
 const rows=db.masters?.['Query Channels']||[];
 const current=rows.find(c=>c.id===value)||rows.find(c=>c.name===value);
 if(current)return current;
 const past=rows.filter(c=>c.aliases?.includes(value));
 return past.length===1?past[0]:null;
}
export function categoryFilterMatches(db,t,f={}){
 const c=categoryIdentity(db,t);
 const channel=f.channel&&channelIdentity(db,f.channel);
 const channelMatch=!f.channel||(channel?(t.channelId||channelIdentity(db,t.channel)?.id)===channel.id:!t.channelId&&t.channel===f.channel);
 return (!f.categoryId||c.categoryId===f.categoryId)&&(!f.parentId||c.parentId===f.parentId)&&(!f.childId||c.childId===f.childId)&&(!f.queryTypeId||c.queryTypeId===f.queryTypeId)&&(!f.productId||(t.productId||'')===f.productId)&&channelMatch&&(!f.brand||f.brand==='All brands'||t.brand===f.brand)&&(!f.country||f.country==='All countries'||t.country===f.country)&&(!f.type||t.type===f.type);
}
export function categoryCohort(db,from,to,filters={}){const r=reportDateRange(from,to);return (db.tickets||[]).filter(t=>!t.test&&categoryFilterMatches(db,t,filters)&&stamp(t.created)!==null&&stamp(t.created)>=r.start&&stamp(t.created)<r.end);}
function kind(db,t,kind){const saved=db.reportingTaxonomy?.[kind+'QueryTypeId'],known=saved||db.masters?.['Query Types']?.find(q=>q.name.toLowerCase()===kind)?.id;return known?t.queryTypeId===known:t.type?.toLowerCase()===kind;}
export function rankCategories(db,rows,{level='parent',limit=10}={}){
 const groups=new Map();for(const t of rows){if(t.test)continue;const c=categoryIdentity(db,t),key=level==='parent'?c.parentId:c.childId||'direct:'+c.parentId;
  let g=groups.get(key);if(!g){g={id:key,parentId:c.parentId,parentName:c.parentName,childId:c.childId,childName:c.childName,name:level==='parent'?c.parentName:c.childName||c.parentName+' (no child)',queryTypeId:c.queryTypeId,queryTypeName:c.queryTypeName,count:0,ticketIds:[]};groups.set(key,g);}g.count++;g.ticketIds.push(t.id);
 }
 return [...groups.values()].sort((a,b)=>b.count-a.count||a.name.localeCompare(b.name)||a.id.localeCompare(b.id)).slice(0,limit);
}
export function cohortMetrics(db,rows,at){
 const resolved=rows.filter(t=>t.resolvedAt),valid=resolved.filter(t=>stamp(t.created)!==null&&stamp(t.resolvedAt)!==null&&stamp(t.resolvedAt)>=stamp(t.created)&&stamp(t.resolutionDue)!==null),times=resolved.map(t=>(stamp(t.resolvedAt)-stamp(t.created))/3600000).filter((n,i)=>stamp(resolved[i].resolvedAt)!==null&&stamp(resolved[i].created)!==null&&Number.isFinite(n)&&n>=0).sort((a,b)=>a-b),mid=Math.floor(times.length/2);
 // Keep the original creation cohort comparable, and show customer waiting time separately.
 const receiptTimes=rows.filter(t=>t.slaBasis?.startsWith('Customer receipt')&&stamp(t.received)!==null&&stamp(t.created)>=stamp(t.received));
 const customerHours=receiptTimes.filter(t=>stamp(t.resolvedAt)!==null&&stamp(t.resolvedAt)>=stamp(t.created)).map(t=>(stamp(t.resolvedAt)-stamp(t.received))/3600000);
 const lagMinutes=receiptTimes.map(t=>(stamp(t.created)-stamp(t.received))/60000);
 const median=values=>{const a=values.slice().sort((x,y)=>x-y);return a.length?(a[Math.floor((a.length-1)/2)]+a[Math.floor(a.length/2)])/2:null;};
 return {receiptWaitHours:median(customerHours),receiptCount:customerHours.length,entryLagMinutes:median(lagMinutes),lagCount:lagMinutes.length,tickets:rows.length,complaints:rows.filter(t=>kind(db,t,'complaint')).length,enquiries:rows.filter(t=>kind(db,t,'enquiry')).length,late:valid.filter(t=>stamp(t.resolvedAt)>stamp(t.resolutionDue)).length,onTimeRate:valid.length?valid.filter(t=>stamp(t.resolvedAt)<=stamp(t.resolutionDue)).length/valid.length*100:null,resolvedDenominator:valid.length,medianHours:times.length?(times.length%2?times[mid]:(times[mid-1]+times[mid])/2):null,medianDenominator:times.length,openOverdue:rows.filter(t=>!['Resolved','Closed'].includes(t.status)&&stamp(t.resolutionDue)!==null&&stamp(t.resolutionDue)<stamp(at)).length,unclassified:rows.filter(t=>categoryIdentity(db,t).unclassified).length,timestampCoverage:rows.length?rows.filter(t=>stamp(t.created)!==null&&stamp(t.received)!==null).length/rows.length*100:null};
}
export function categoryAnalytics(db,filters,at=new Date().toISOString()){
 const range=reportDateRange(filters.from,filters.to),today=new Date(Date.parse(at)+19800000).toISOString().slice(0,10),rows=categoryCohort(db,range.from,range.to,filters),previous=categoryCohort(db,range.previousFrom,range.previousTo,filters),complaints=rows.filter(t=>kind(db,t,'complaint'));
 return {range,rows,previous,metrics:cohortMetrics(db,rows,at),previousMetrics:cohortMetrics(db,previous,at),parents:rankCategories(db,complaints,{level:'parent'}),children:rankCategories(db,complaints,{level:'child'}),windows:[7,30,60].map(days=>{const from=shiftReportDate(today,-days),to=shiftReportDate(today,-1),tickets=categoryCohort(db,from,to,filters).filter(t=>kind(db,t,'complaint'));return {days,from,to,total:tickets.length,parents:rankCategories(db,tickets,{level:'parent'}),children:rankCategories(db,tickets,{level:'child'})};})};
}
