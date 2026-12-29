// Synthetic, tab-local knowledge management. No company policy is verified here.
import {STORES,hasGrant,permitted} from './v7-config.js?v=v74-20261229-md1';
import {usableCategory} from './catalog.js?v=v74-20261229-md1';

const copy=value=>structuredClone(value);
const LABEL='Synthetic demonstration knowledge — not verified company policy';
const fields=['title','body','storeId','language','productId','categoryId','reviewDueAt','ownerId'];
const stamp=value=>{
 const raw=String(value||'');
 // A calendar review date remains valid through that day in IST.
 const valueWithZone=/^\d{4}-\d{2}-\d{2}$/.test(raw)?raw+'T23:59:59.999+05:30':raw;
 if(!/(?:Z|[+-]\d{2}:\d{2})$/.test(valueWithZone)||!Number.isFinite(Date.parse(valueWithZone)))throw Error('Choose a valid review date or a date and time with a timezone.');
 if(/^\d{4}-\d{2}-\d{2}$/.test(raw)&&new Date(raw+'T00:00:00Z').toISOString().slice(0,10)!==raw)throw Error('Choose a valid calendar review date.');
 return new Date(valueWithZone).toISOString();
};
const time=at=>stamp(at||new Date().toISOString());
const scope=storeId=>STORES.find(s=>s.id===storeId);
const globalUser=u=>u.roles.includes('super')||['All markets','All warehouses'].includes(u.scope);
const canRead=(db,u,k)=>k.storeId==='all'||permitted(db,u,'kbRead',{country:scope(k.storeId)?.country});
function userFor(db,user,grant){const u=db.users.find(x=>x.id===user?.id);if(!u||!hasGrant(db,u,'kbRead')||!hasGrant(db,u,grant))throw Error('An active account with the required knowledge permission is needed.');return u;}
function writableScope(db,u,storeId,grant){
 if(storeId!=='all'&&!scope(storeId))throw Error('Choose All stores, UK, USA or France.');
 if(storeId==='all'?!globalUser(u):!permitted(db,u,grant,{country:scope(storeId).country}))throw Error('This article is outside your permitted market. All-store articles require global scope.');
}
function find(db,id){const k=db.v7?.knowledge?.find(x=>x.id===id);if(!k)throw Error('The knowledge article was not found.');return k;}
function revision(k,baseVersion){if(k.version!==baseVersion)throw Error('This article changed. Refresh it before saving this decision.');if(k.status==='Archived')throw Error('Archived articles are retained for history and cannot be edited or published.');}
function articleScope(db,u,k,grant){writableScope(db,u,k.storeId,grant);if(k.publishedSnapshot)writableScope(db,u,k.publishedSnapshot.storeId,grant);}
function validate(db,v){
 const out=Object.fromEntries(fields.map(k=>[k,String(v[k]??'').trim()]));
 if(!out.title||!out.body)throw Error('Enter an article title and answer or guidance.');
 if(!['all',...STORES.map(s=>s.id)].includes(out.storeId))throw Error('Choose a configured article market.');
 if(!['English','French'].includes(out.language))throw Error('Choose English or French.');
 if(out.productId&&!db.masters.Products.some(p=>p.id===out.productId&&p.active&&!p.deleted))throw Error('Choose an active product from the portal catalogue.');
 if(out.categoryId&&!usableCategory(db,db.categoryNodes.find(n=>n.id===out.categoryId)))throw Error('Choose an active approved category from the portal catalogue.');
 out.reviewDueAt=stamp(out.reviewDueAt);
 const owner=db.users.find(u=>u.id===out.ownerId);
 if(!owner||!hasGrant(db,owner,'kbRead')||!hasGrant(db,owner,'kbEdit'))throw Error('Choose an active knowledge editor as article owner.');
 writableScope(db,owner,out.storeId,'kbEdit');return out;
}
function content(k){return Object.fromEntries(fields.map(f=>[f,k[f]]));}
function history(k,u,at,action,detail={}){k.history.push({at,actorId:u?.id||'demo-seed',actor:u?.name||'Synthetic demonstration publisher',action,version:k.version,storeIds:[...new Set([k.storeId,k.publishedSnapshot?.storeId,detail.snapshot?.storeId,detail.before?.storeId,detail.after?.storeId].filter(Boolean))],...copy(detail)});}
function currentSnapshot(k,u,at){return {id:k.id,version:k.version,...copy(content(k)),publishedAt:at,publishedBy:u?.id||'demo-seed',synthetic:true,sourceLabel:LABEL};}
function readableRecord(db,u,k){
 const result=copy(k),visible=id=>id==='all'||!!scope(id)&&canRead(db,u,{storeId:id});
 if(k.publishedSnapshot&&!visible(k.publishedSnapshot.storeId)){delete result.publishedSnapshot;delete result.publishedVersion;result.publishedScopeRestricted=true;}
 result.history=(k.history||[]).filter(h=>{const ids=h.storeIds||[h.snapshot?.storeId,h.before?.storeId,h.after?.storeId].filter(Boolean);return ids.length?ids.every(visible):!result.publishedScopeRestricted;}).map(copy);
 if(result.history.length!==(k.history||[]).length)result.historyScopeRestricted=true;
 return result;
}

export function initKnowledge(db,at=new Date().toISOString()){
 db.v7??={};if(db.v7.knowledge)return db.v7.knowledge;
 const when=time(at),future=new Date(Date.parse(when)+30*86400000).toISOString(),past=new Date(Date.parse(when)-86400000).toISOString();
 const owner=db.users.find(u=>u.status==='Active'&&u.roles.includes('super'))||db.users.find(u=>u.status==='Active');
 const category=name=>db.categoryNodes.find(n=>n.name===name&&usableCategory(db,n))?.id||'';
 const product=id=>db.masters.Products.some(p=>p.id===id&&p.active&&!p.deleted)?id:'';
 const samples=[
  {id:'KB-V7-DIMENSIONS',title:'Demo: checking filter dimensions',body:'SYNTHETIC DEMONSTRATION — not verified company policy. For this example, ask the customer to confirm the 8-litre model and the available counter height, including lid clearance. No measured dimensions have been verified in this prototype. Do not invent a height or width; request the approved specification before giving a measurement.',productId:product('SKU-1'),categoryId:category('Dimensions')},
  {id:'KB-V7-COMPATIBILITY',title:'Demo: cartridge compatibility check',body:'SYNTHETIC DEMONSTRATION — not verified company policy. Ask for the exact unit model and cartridge reference, or a clear product-label photo. Explain that a model-specific compatibility check is needed. Do not promise that a cartridge fits every gravity filter and do not approve a replacement from this article.',productId:product('SKU-2'),categoryId:category('Compatibility')},
  {id:'KB-V7-LEAK',title:'Demo: leakage requires an agent review',body:'SYNTHETIC DEMONSTRATION — not verified company policy. A customer reporting leakage needs a human to review the location of the leak and the product identity. Collect a description and an appropriate photo if available. Do not claim a diagnosis, promise a refund or replacement, or mark the complaint resolved from this article.',categoryId:category('Tap leakage')},
  {id:'KB-V7-FR',title:'Exemple : vérifier les dimensions',body:'EXEMPLE SYNTHÉTIQUE — ce texte ne constitue pas une politique vérifiée de Phoenix. Merci de confirmer le modèle de 8 litres et la hauteur disponible sur votre plan de travail. Les dimensions exactes ne sont pas vérifiées dans cette démonstration. Un conseiller doit consulter la fiche technique approuvée avant de communiquer une mesure.',storeId:'fr',language:'French',productId:product('SKU-1'),categoryId:category('Dimensions')},
  {id:'KB-V7-DRAFT',title:'Demo: draft care instructions',body:'SYNTHETIC DRAFT — not approved for AI use. Add verified product-specific care guidance and references before publishing.',status:'Draft'},
  {id:'KB-V7-EXPIRED',title:'Demo: expired delivery guidance',body:'SYNTHETIC EXPIRED EXAMPLE — this guidance is overdue for review and must not be used for new replies.',reviewDueAt:past}
 ];
 db.v7.knowledge=samples.map(s=>{const k={version:1,status:'Published',storeId:'all',language:'English',productId:'',categoryId:'',reviewDueAt:future,ownerId:owner?.id||'',synthetic:true,sourceLabel:LABEL,createdAt:when,updatedAt:when,history:[],...s};
  if(k.status==='Published'){k.publishedVersion=k.version;k.publishedSnapshot=currentSnapshot(k,null,when);history(k,null,when,'Published synthetic example',{snapshot:k.publishedSnapshot});}else history(k,null,when,'Draft synthetic example',{snapshot:content(k)});return k;});
 db.v7.knowledgeNext=0;return db.v7.knowledge;
}
export function listKnowledge(db,user,{query='',status='All',market='all'}={}){
 const u=userFor(db,user,'kbRead');
 if(!['All','Draft','Published','Archived'].includes(status))throw Error('Choose a supported article status.');
 if(market!=='all'&&!scope(market))throw Error('Choose a configured market.');
 if(market!=='all'&&!permitted(db,u,'kbRead',{country:scope(market).country}))throw Error('This knowledge market is outside your scope.');
 const q=String(query).trim().toLowerCase();
 return (db.v7.knowledge||[]).filter(k=>canRead(db,u,k)&&(status==='All'||k.status===status)&&(market==='all'||k.storeId==='all'||k.storeId===market)&&(!q||[k.title,k.body,k.id].join(' ').toLowerCase().includes(q))).map(k=>readableRecord(db,u,k));
}
export function saveKnowledgeDraft(db,user,values,at=new Date().toISOString()){
 const when=time(at),u=userFor(db,user,'kbEdit'),existing=values.id?find(db,values.id):null;
 if(existing){revision(existing,values.baseVersion);articleScope(db,u,existing,'kbEdit');}
 const v=validate(db,{storeId:'all',language:'English',productId:'',categoryId:'',ownerId:u.id,...(existing?content(existing):{}),...Object.fromEntries(fields.filter(f=>values[f]!==undefined).map(f=>[f,values[f]]))});
 if(existing&&((existing.categoryId&&!v.categoryId)||(existing.productId&&!v.productId))&&values.confirmBroaderScope!==true)
  throw Error('Confirm the wider scope before removing a category or product restriction.');
 writableScope(db,u,v.storeId,'kbEdit');
 if(existing){const before=content(existing);Object.assign(existing,v,{status:'Draft',version:existing.version+1,updatedAt:when});history(existing,u,when,'Draft saved',{before,after:content(existing),retainedPublishedVersion:existing.publishedVersion??null});return copy(existing);}
 const k={id:'KB-V7-NEW-'+(++db.v7.knowledgeNext),version:1,status:'Draft',...v,synthetic:true,sourceLabel:LABEL,createdAt:when,updatedAt:when,history:[]};history(k,u,when,'Draft created',{snapshot:content(k)});db.v7.knowledge.push(k);return copy(k);
}
export function publishKnowledge(db,user,id,baseVersion,at=new Date().toISOString()){
 const when=time(at),u=userFor(db,user,'kbPublish'),k=find(db,id);revision(k,baseVersion);articleScope(db,u,k,'kbPublish');const v=validate(db,k);
 if(Date.parse(v.reviewDueAt)<=Date.parse(when))throw Error('The review date has expired. Review the article and set a future review date before publishing.');
 if(k.status==='Published')throw Error('This revision is already published. Save a draft before publishing changes.');
 Object.assign(k,v,{version:k.version+1,status:'Published',updatedAt:when});k.publishedVersion=k.version;k.publishedSnapshot=currentSnapshot(k,u,when);history(k,u,when,'Published',{snapshot:k.publishedSnapshot});return copy(k);
}
export function archiveKnowledge(db,user,id,baseVersion,reason,at=new Date().toISOString()){
 const when=time(at),u=userFor(db,user,'kbPublish'),k=find(db,id);revision(k,baseVersion);articleScope(db,u,k,'kbPublish');const note=String(reason||'').trim();if(!note)throw Error('Record why this article is being archived.');
 k.status='Archived';k.version++;k.updatedAt=when;k.archivedAt=when;history(k,u,when,'Archived',{reason:note,retainedPublishedVersion:k.publishedVersion??null});return copy(k);
}
export function publishedKnowledge(db,{storeId,language,productId='',categoryId='',at=new Date().toISOString()}={}){
 const when=time(at);if(!scope(storeId)||!['English','French'].includes(language))return [];
 return (db.v7.knowledge||[]).filter(k=>k.status!=='Archived'&&k.publishedSnapshot).map(k=>k.publishedSnapshot).filter(s=>
  (s.storeId==='all'||s.storeId===storeId)&&s.language===language&&Date.parse(s.reviewDueAt)>Date.parse(when)&&
  (!s.productId||s.productId===productId)&&(!s.categoryId||s.categoryId===categoryId)&&
  (!s.productId||db.masters.Products.some(p=>p.id===s.productId&&p.active&&!p.deleted))&&
  (!s.categoryId||usableCategory(db,db.categoryNodes.find(n=>n.id===s.categoryId)))
 ).map(copy);
}
