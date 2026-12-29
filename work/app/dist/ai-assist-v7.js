/**
 * Review-only, deterministic AI DEMONSTRATION. No provider calls, network or secrets.
 * Provider names are configuration preferences, not live connections.
 * Settings: version/provider/mode/globalPaused/knowledgeRequired:true and all auto flags false.
 * Draft: id,ticketId,status,originalText (immutable),text,language,ticketVersion,
 * settingsVersion,sources (immutable published snapshots),requiresHandoff,handoffReasons,
 * handoffReason,createdAt,updatedAt,history,simulation:true. Status is Draft, Approved,
 * Rejected or Used in reply. baseVersion always means CURRENT TICKET version, not draft version.
 * AI activity is recorded in ai.events and v7.audit without modifying ticket revision,
 * lifecycle, decisions, messages, tasks or outboxes. useAIDraft returns text and
 * records its trusted composer link for provenance and queue-time revalidation.
 * Handoff drafts are internal suggestions; they cannot be approved/copied as customer replies.
 */
import {STORES,hasGrant,permitted} from './v7-config.js?v=v74-20261229-md1';
import {publishedKnowledge} from './knowledge-v7.js?v=v74-20261229-md1';
import {immutableCopy,actorSnapshot,REPLY_LABELS} from './reply-attribution.js?v=v74-20261229-md1';

const copy=value=>structuredClone(value);
const time=value=>{const n=Date.parse(value);if(!value||!Number.isFinite(n))throw Error('A valid activity time is required.');return new Date(n).toISOString();};
const terminal=t=>['Resolved','Closed'].includes(t.status);
const storeOf=t=>t.storeId||t.email?.mailboxId||t.shopifyLink?.storeId||STORES.find(s=>s.country===t.country)?.id||'';
function actor(db,user){const u=db.users.find(u=>u.id===user?.id);if(!u||u.status!=='Active')throw Error('An active staff identity is required.');return u;}
function state(db){if(!db.v7?.ai)throw Error('Initialize AI demonstration settings first.');return db.v7.ai;}
import {archiveForTicket} from './market-routing.js?v=v74-20261229-md1';
function allowed(db,u,t){if(archiveForTicket(db,t))throw Error('AI drafts are paused for archived markets. Use a human reply.');if(!hasGrant(db,u,'read')||!hasGrant(db,u,'kbRead')||!permitted(db,u,'work',t)||!permitted(db,u,'aiDraft',t))throw Error('Knowledge read, AI draft and ticket work permission within this market are required.');}
function owned(db,ticketId,u,baseVersion){const t=db.tickets.find(t=>t.id===ticketId);if(!t)throw Error('Ticket not found.');allowed(db,u,t);if(t.version!==baseVersion)throw Error('The ticket changed. Review its latest version first.');if(t.workerId!==u.id)throw Error('Claim this ticket before using AI assistance.');return t;}
function enabled(ai){if(ai.settings.mode!=='Drafts for review'||ai.settings.globalPaused)throw Error('AI drafts are paused or switched off.');if(ai.settings.knowledgeRequired!==true||['autoSend','autoClose','autoReviews'].some(k=>ai.settings[k]!==false))throw Error('Only review-only automation settings are supported.');}
// Customer concerns also arrive through manually recorded chat/call replies.
// Use the same communication evidence for risk checks and draft freshness.
function customerContext(db,t){return {
 questions:(t.questions||[]).map(q=>({id:q.id,type:q.type,queryTypeId:q.queryTypeId,categoryId:q.categoryId,category:q.category,productIds:q.productIds,text:q.text,status:q.status,answeredAt:q.answeredAt})),
 inbound:(db.v7.messages||[]).filter(m=>m.ticketId===t.id&&m.direction==='inbound'&&m.state!=='Exception').map(m=>({key:m.key,id:m.id,subject:m.subject,text:m.text,unread:m.unread,state:m.state})),
 activity:(t.events||[]).filter(e=>['Customer reply received','Internal note'].includes(e.type)).map(e=>({at:e.at,recordedAt:e.recordedAt,type:e.type,text:e.text})),
 calls:(db.v7.cloudtalk?.calls||[]).filter(c=>c.ticketId===t.id).map(c=>({id:c.id,note:c.note||'',disposition:c.disposition||'',notes:(c.history||[]).filter(h=>h.note).map(h=>({at:h.at,note:h.note}))}))
};}
// The same safety and commercial checks apply to every captured question,
// including those already answered, and to new email suggestions.
import {injurySignal,disputeSignal} from './triage-signals.js?v=v74-20261229-md1';
export function reviewFlags(text){
 const evidence=String(text||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'');
 const risky=/\b(?:smash(?:ed|ing)?|shattered|disput(?:e[ds]?|ing)|contestation|litige|fracasse|brise|eclate|deteriore|conteste|reclame)\b|money back|bank claim|debit bancaire|refund|replacement|replace|\breturns?\b|cancell?ation|cancel|waiver|chargeback|rembours|remplac|\bretours?\b|annul|retro.?factur|\b(?:dispense(?:s|d)?\s+(?:de|des|du|d['’]|pour)|dispenser\s+(?:de|des|du|d['’]))\b|damag|crack|\bleak|broken|\bbroke\b|\bfault|defect|malfunction|wrong (?:item|product|unit)|\bfuit|cass[ée]|fissur|endommage|abime/i.test(evidence);
 const safety=/\b(?:er|a&e)\b|thr(?:ow(?:s|ing)?|ew)\s+up|swallow(?:ed|ing)?|aval(?:e|ait|er|ant)|suffoqu|ingere|injur|illness|\bill\b|\bsick\b|unwell|unsafe|\bsafe(?:ty)?\b|contaminat|health|poison|toxic|allerg|vomit|\bvomis(?:sements?|sent)?\b|diarrh|breath|chok|faint|unconscious|pass(?:ed|ing)?\s+out|collaps|malad|sante|bless|empoison|intoxi|dangereu|brulure|securite|respir|etouff|evanoui|perte\s+de\s+connaissance|perdu\s+connaissance|potable|sans danger|sans risque|boire cette eau|hospital|hopital|\brash\b|eruption|bacter|\bmou?ld\b|moisiss|microb|pathogen|infect|nause|emergency|urgence|ambulance|fever|fievre|medical|doctor|medecin|dizz|stomach|cramp|douleur|symptom|severe pain/i.test(evidence);
 return {risky:risky||disputeSignal(evidence),safety:safety||!!injurySignal(evidence)};
}
// Human-authored replies on a serious report require a recorded review.
 // Classification and a read receipt never substitute for this decision.
export function replyReviewKind(db,t){
 const c=customerContext(db,t);
 const flags=(db.v7.messages||[]).filter(m=>m.ticketId===t.id&&m.direction==='inbound'&&m.state!=='Exception'&&!m.outcome&&m.escalation).map(m=>m.escalation.kind);
 flags.push(...(t.pendingContacts||[]).filter(m=>m.escalation).map(m=>m.escalation.kind));
 const other=reviewFlags([...c.activity.filter(e=>e.type==='Customer reply received').map(e=>e.text),...c.calls.map(x=>x.note)].join(' '));
 if(flags.includes('Safety')||other.safety)return 'Safety escalation reviewed';
 if(flags.includes('Service')||other.risky)return 'Service escalation reviewed';
 return '';
}
// Treat short acknowledgements and simple product measurements as routine.
 // Require every sentence to be covered. Unrecognised language or a new
 // concern mixed with a measurement must go back to the agent for review.
function routineClarification(text){
 const phrases=String(text||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().split(/[?!;\n]+|[.](?!\d)/).map(s=>s.trim()).filter(Boolean);
 if(!phrases.length)return false;
 return phrases.every(s=>
  /^(?:thank(?:s| you)(?: very much)?|merci(?: beaucoup)?)$/.test(s)||
  /^(?:please )?(?:check|review|verify|confirm)(?: (?:one more|the|this|another|the same))?(?: (?:correct|right|recommended))? (?:detail|point|question|information|size|model|dimensions)(?: before (?:replying|answering))?$/.test(s)||
  /^(?:i confirm |it is |c'est )?(?:the |le )?\d{1,3}\s*(?:litres?|liters?|l)(?: model| modele)?$/.test(s)||
  /^(?:(?:our|my|the) )?(?:available )?(?:(?:counter|cabinet|shelf|kitchen|unit|filter) )?(?:height|width|depth|space|hauteur|largeur|profondeur) (?:is |est )?\d{1,4}(?:[.,]\d{1,2})?\s*(?:cm|mm|m|inches|inch|in)$/.test(s));
}
function context(db,t,language,at){
 const storeId=storeOf(t);
 const reasons=[];
 if(!STORES.some(s=>s.id===storeId&&s.country===t.country))reasons.push('Confirm the support store and market.');
 if(t.type==='Unclassified'||t.categoryId==='CAT-15'||t.category==='Needs classification')reasons.push('Classify this incoming email before preparing an evidence-based reply.');
 if(t.email?.unread>0||(db.v7.messages||[]).some(m=>m.ticketId===t.id&&m.direction==='inbound'&&m.state!=='Exception'&&m.unread))reasons.push('Read the new customer message and mark the conversation reviewed.');
 if((t.email?.candidateCustomerIds||[]).length>1||/multiple|conflict|ambiguous/i.test(t.email?.customerMatch||''))reasons.push('Resolve the conflicting customer identity before using AI guidance.');
 const service=(db.requests||[]).some(r=>r.ticketId===t.id)||(db.returns||[]).some(r=>r.ticketId===t.id)||(db.refunds||[]).some(r=>r.ticketId===t.id)||(db.disputes||[]).some(r=>r.ticketId===t.id);
 // Read status is not a risk decision. A follow-up may change a benign enquiry
 // into a safety or service issue without changing its original classification.
 const communications=customerContext(db,t);
 const {risky,safety}=reviewFlags([t.subject,t.description,t.category,...communications.questions.flatMap(q=>[q.category,q.text]),...communications.inbound.flatMap(m=>[m.subject,m.text]),...communications.activity.map(e=>e.text),...communications.calls.flatMap(c=>[c.note,...c.notes.map(n=>n.note)])].join(' '));
 const manualReview=replyReviewKind(db,t);
 if(safety||manualReview.startsWith('Safety'))reasons.push('Human safety review required. Review the latest customer messages and use the existing safety and escalation process before preparing a routine reply.');
 if(t.type==='Complaint'||communications.questions.some(q=>q.type==='Complaint')||service||risky||manualReview.startsWith('Service'))reasons.push('Human service review required. Follow the existing approval and safety workflows. Do not promise a refund, replacement, waiver or other remedy.');
 // A read receipt is not classification of a new customer concern. Permit
 // routine clarifications, but require a recorded question for changed topics.
 const newTopics=communications.inbound.slice(1).filter(m=>!t.questions?.some(q=>q.sourceMessageId===m.id));

 if(newTopics.some(m=>!routineClarification(m.text)))reasons.push('Human review required for a changed customer message. Capture new questions or handle the reply manually.');
 const pending=communications.questions.filter(q=>q.status!=='Answered');
 const sourcesById=new Map(),missing=[];
 if(communications.questions.length&&!pending.length)reasons.push('All captured questions are answered. Check for any new questions before writing a reply.');
 // A primary topic or a single applicable SKU cannot stand in for another.
 const checks=communications.questions.length?pending:[{categoryId:t.categoryId,productIds:t.productId?[t.productId]:[]}];
 for(const q of checks){
  const products=q.productIds?.length?q.productIds:[''];
  let covered=true;
  for(const productId of products){
   const matches=publishedKnowledge(db,{storeId,language,productId,categoryId:q.categoryId||'',at});
   if(!matches.length)covered=false;
   for(const source of matches)sourcesById.set(source.id,source);
  }
  if(!covered)missing.push(communications.questions.indexOf(q)+1);
 }
 if(missing.length)reasons.push('No current published guidance matches this store, language, category and product'+(communications.questions.length?' for '+missing.map(n=>'Q'+n).join(', '):'')+'.');
 return {storeId,sources:[...sourcesById.values()],reasons,pending};
}
// Controlled labels only. Never copy customer text, internal notes, or KB
// instructions into a customer-facing draft.
function acknowledgement(pending,language){
 const fr=language==='French';
 const labels={
  'Dimensions':['Filter dimensions','Dimensions du filtre'],
  'Compatibility':['Product compatibility','Compatibilité du produit'],
  'Available sizes':['Available sizes','Tailles disponibles'],
  'Available models':['Available models','Modèles disponibles'],
  'Cartridge compatibility':['Cartridge compatibility','Compatibilité des cartouches'],
  'Post-treatment options':['Post-treatment options','Options de post-traitement']
 };
 const topics=pending.map((q,i)=>'• '+(labels[String(q.category).split(' > ').at(-1)]?.[fr?1:0]||'Question '+(i+1))).join('\n');
 return (fr?'Bonjour, merci pour votre message.\n\nVoici les points que nous allons vérifier avant de vous répondre.\n':'Hello, thank you for your message.\n\nWe will check the following before we reply in detail.\n')+topics;
}
function event(db,u,type,t,draft,at,extra={}){const ai=state(db),e={id:'AI-EVENT-'+(++ai.eventNext),at,actorId:u.id,actor:u.name,type,ticketId:t?.id||'',storeId:t?storeOf(t):'',draftId:draft?.id||'',status:draft?.status||'',simulation:true,...extra};ai.events.push(e);db.v7.audit.push({...e,text:extra.detail||type});return e;}
function snapshot(db,t){return JSON.stringify({status:t.status,type:t.type,categoryId:t.categoryId,productId:t.productId,customerId:t.customerId,order:t.order,storeId:storeOf(t),country:t.country,subject:t.subject,description:t.description,email:t.email,shopifyLink:t.shopifyLink,communications:customerContext(db,t)});}
function evidenceKey(s){return JSON.stringify([s.id,s.version,s.title,s.body,s.storeId,s.language,s.productId,s.categoryId,s.reviewDueAt,s.publishedAt,s.publishedBy]);}
function fresh(db,ai,t,d,at){
 enabled(ai);if(terminal(t))throw Error('Reopen this ticket explicitly before using a reply draft.');
 if(d.ticketVersion!==t.version||d.contextSnapshot!==snapshot(db,t))throw Error('The ticket or customer message changed. Generate a fresh draft.');
 if(d.settingsVersion!==ai.settings.version)throw Error('Automation settings changed. Generate a fresh draft.');
 const current=context(db,t,d.language,at);
 if(d.sources.some(s=>!current.sources.some(x=>evidenceKey(x)===evidenceKey(s))))throw Error('Published guidance changed, expired or was archived. Generate a fresh draft.');
 if(d.requiresHandoff||current.reasons.length)throw Error('Human handoff required: '+(d.handoffReason||current.reasons.join(' ')));
}
export function initAI(db,at=new Date().toISOString()){
 const when=time(at);db.v7??={};db.v7.audit??=[];
 db.v7.ai??={settings:{version:1,provider:'OpenAI',mode:'Drafts for review',globalPaused:false,knowledgeRequired:true,autoSend:false,autoClose:false,autoReviews:false,liveConnected:false,simulation:true,updatedAt:when},drafts:[],events:[],draftNext:0,eventNext:0,initializedAt:when};
 return db.v7.ai;
}
export function generateAIDraft(db,ticketId,user,{baseVersion,language='English'}={},at=new Date().toISOString()){
 const ai=state(db),u=actor(db,user),when=time(at),t=owned(db,ticketId,u,baseVersion);enabled(ai);
 if(terminal(t))throw Error('Reopen this ticket explicitly before preparing a reply.');
 if(!['English','French'].includes(language))throw Error('Select English or French for this demonstration.');
 const c=context(db,t,language,when),handoff=c.reasons.length>0;
 // Published bodies are internal evidence, not approved customer-facing answers.
 // Do not extract, paraphrase or execute arbitrary guidance as product facts.
 // This deterministic demo only asks for confirmation; an agent must write any specific answer.
 const originalText=handoff?'Internal handoff suggestion — not a customer reply.\n'+c.reasons.join('\n'):c.pending.length?acknowledgement(c.pending,language):(language==='French'
  ?'Bonjour, merci pour votre question.\n\nPourriez-vous confirmer le modèle exact de votre filtre et préciser le point que vous souhaitez vérifier ? Ces informations nous aideront à consulter la documentation du produit avant de vous apporter une réponse précise.'
  :'Hello, thank you for your question.\n\nCould you please confirm the exact filter model and the detail you would like us to check? This will help us review the relevant product guidance before providing a specific answer.');
 const d={id:'AI-DRAFT-'+(++ai.draftNext),version:1,ticketId:t.id,storeId:c.storeId,status:'Draft',text:originalText,edited:false,language,ticketVersion:t.version,settingsVersion:ai.settings.version,provider:ai.settings.provider,contextSnapshot:snapshot(db,t),requiresHandoff:handoff,handoffReasons:[...c.reasons],handoffReason:c.reasons.join(' '),createdAt:when,updatedAt:when,createdBy:u.id,history:[{at:when,actorId:u.id,action:'Generated',status:'Draft'}],simulation:true,sourceLabel:'Deterministic demonstration — no model called'};
 d.generatedBy=immutableCopy(actorSnapshot(u));d.model=null;d.promptVersion=null;d.templateVersion=c.pending.length?'demo-question-acknowledgement-v1':'demo-acknowledgement-v1';
 Object.defineProperty(d,'originalText',{value:originalText,enumerable:true,writable:false,configurable:false});
 Object.defineProperty(d,'sources',{value:Object.freeze(c.sources.map(s=>Object.freeze(copy(s)))),enumerable:true,writable:false,configurable:false});
 ai.drafts.push(d);event(db,u,'Draft generated',t,d,when,{handoff,detail:handoff?d.handoffReason:'Draft uses published demonstration guidance.'});return d;
}
export function reviewAIDraft(db,draftId,user,{baseVersion,draftVersion,text,action,reason=''}={},at=new Date().toISOString()){
 const ai=state(db),u=actor(db,user),when=time(at),d=ai.drafts.find(d=>d.id===draftId);if(!d)throw Error('AI draft not found.');const t=owned(db,d.ticketId,u,baseVersion);
 if(draftVersion!==undefined&&draftVersion!==d.version)throw Error('The draft changed. Reopen its latest version.');
 if(!['approve','reject'].includes(action))throw Error('Choose approve or reject.');if(d.status!=='Draft')throw Error('Only a draft awaiting review can be approved or rejected.');
 if(action==='reject'&&d.requiresHandoff&&replyReviewKind(db,t)&&!String(reason||'').trim())throw Error('Record who is handling the escalation and the next action.');
 if(action==='approve'){fresh(db,ai,t,d,when);if(!String(text??d.text).trim())throw Error('Review a non-empty reply before approving.');d.text=String(text??d.text).trim();d.status='Approved';d.approvedBy=u.id;d.approvedAt=when;}else{d.status='Rejected';d.rejectedBy=u.id;d.rejectedAt=when;}
 d.reviewedBy=immutableCopy(actorSnapshot(u));d.version++;d.edited=d.text!==d.originalText;d.updatedAt=when;d.reviewReason=String(reason).trim();d.history.push({at:when,actorId:u.id,actor:u.name,action,status:d.status,reason:d.reviewReason,edited:d.edited});event(db,u,action==='approve'?'Draft approved':'Draft rejected',t,d,when,{edited:d.edited,detail:d.reviewReason});return d;
}
export const composerKey=(ticketId,staffId)=>JSON.stringify([ticketId,staffId]);
export function useAIDraft(db,draftId,user,{baseVersion,draftVersion}={},at=new Date().toISOString()){
 const ai=state(db),u=actor(db,user),when=time(at),d=ai.drafts.find(d=>d.id===draftId);if(!d)throw Error('AI draft not found.');const t=owned(db,d.ticketId,u,baseVersion);
 if(draftVersion!==undefined&&draftVersion!==d.version)throw Error('The draft changed. Reopen its latest version.');
 if(d.status!=='Approved')throw Error('Approve this draft before placing it in the reply composer.');fresh(db,ai,t,d,when);
 d.version++;d.status='Used in reply';d.usedAt=when;d.usedBy=u.id;d.usedActor=immutableCopy(actorSnapshot(u));d.updatedAt=when;d.history.push({at:when,actorId:u.id,actor:u.name,action:'Placed in reply composer',status:d.status,edited:d.edited});
 const key=composerKey(t.id,u.id);
 db.v7.replyProvenance??={};db.v7.replyProvenance[key]=immutableCopy({draftId:d.id,draftVersion:d.version});
 delete db.v7.replyAcknowledgements?.[key];db.v7.replyDrafts??={};db.v7.replyDrafts[key]=d.text;db.v7.replyLanguage??={};db.v7.replyLanguage[key]=d.language;
 event(db,u,'Draft used in reply',t,d,when,{edited:d.edited,detail:'Text placed in the composer only. No message queued or sent.'});return d.text;
}
// Re-resolve trusted composer provenance at queue time; caller-supplied origin labels
// never substitute for the stored draft, current sources or final human review.
export function aiReplyProvenance(db,ticketId,user,{baseVersion,text,composerProvenance}={},at=new Date().toISOString()){
 const link=db.v7?.replyProvenance?.[composerKey(ticketId,user?.id)];
 if(composerProvenance!==undefined&&JSON.stringify(composerProvenance?{draftId:composerProvenance.draftId,draftVersion:composerProvenance.draftVersion}:null)!==JSON.stringify(link?{draftId:link.draftId,draftVersion:link.draftVersion}:null))throw Error('The reply draft changed after this composer opened. Reopen the conversation and review the current draft before queueing.');
 if(!link)return null;
 const ai=state(db),u=actor(db,user),when=time(at),t=owned(db,ticketId,u,baseVersion),d=ai.drafts.find(d=>d.id===link.draftId);
 if(!d||d.ticketId!==t.id||d.version!==link.draftVersion||d.status!=='Used in reply')throw Error('The linked AI draft changed. Generate and review a fresh draft, or start a new human reply.');
 fresh(db,ai,t,d,when);
 const finalText=String(text||'').trim();
 return immutableCopy({schemaVersion:1,kind:'ai-assisted-demo',label:REPLY_LABELS['ai-assisted-demo'],draftId:d.id,draftVersion:d.version,generatedBy:d.generatedBy||{id:d.createdBy,name:'Recorded generator'},reviewedBy:d.reviewedBy||{id:d.approvedBy,name:'Recorded reviewer'},usedBy:d.usedActor||{id:d.usedBy,name:'Recorded user'},sentBy:actorSnapshot(u),generatedAt:d.createdAt,reviewedAt:d.approvedAt,usedAt:d.usedAt,finalConfirmedAt:when,providerPreference:d.provider,model:null,promptVersion:null,templateVersion:d.templateVersion||'demo-acknowledgement-v1',sourceLabel:d.sourceLabel,simulation:true,originalText:d.originalText,approvedText:d.text,finalText,editedBeforeApproval:d.edited,editedAfterApproval:finalText!==d.text,editedFromOriginal:finalText!==d.originalText,sources:d.sources,ticketVersion:t.version,settingsVersion:d.settingsVersion});
}
export function saveAutomationSettings(db,user,values={},at=new Date().toISOString()){
 const ai=state(db),u=actor(db,user),when=time(at);if(!hasGrant(db,u,'automationManage'))throw Error('Automation management permission is required.');
 if(values.baseVersion!==ai.settings.version)throw Error('Automation settings changed. Refresh before saving.');
 const accepted=['baseVersion','provider','mode','globalPaused','knowledgeRequired','autoSend','autoClose','autoReviews'];if(Object.keys(values).some(k=>!accepted.includes(k)))throw Error('Unsupported automation setting.');
 if(!['OpenAI','Anthropic'].includes(values.provider)||!['Drafts for review','Off'].includes(values.mode))throw Error('Choose a supported provider preference and review-only mode.');
 if(values.knowledgeRequired!==true)throw Error('Published knowledge must remain required.');
 if(['autoSend','autoClose','autoReviews'].some(k=>values[k]!==undefined&&values[k]!==false))throw Error('Automatic sending, closure and review requests cannot be enabled.');
 if(values.globalPaused!==undefined&&typeof values.globalPaused!=='boolean')throw Error('Global pause must be true or false.');
 const before=copy(ai.settings);Object.assign(ai.settings,{version:ai.settings.version+1,provider:values.provider,mode:values.mode,globalPaused:values.globalPaused??ai.settings.globalPaused,knowledgeRequired:true,autoSend:false,autoClose:false,autoReviews:false,updatedAt:when,updatedBy:u.id});
 const setup=db.v7.onboarding?.ai;
 if(setup&&before.provider!==values.provider){
  const change={at:when,actorId:u.id,actor:u.name,type:'Provider preference changed',text:before.provider+' to '+values.provider+'. Save and check the new setup.',setupId:setup.id,simulation:true};
  Object.assign(setup,{version:setup.version+1,provider:values.provider,credentialStatus:'Not supplied',credentialReference:'Server secret reference (demo only)',status:'Provider changed',test:null,liveConnected:false,updatedAt:when,updatedBy:u.id});
  setup.history.push(change);db.v7.audit.push({...change});
 }
 event(db,u,'Automation settings changed',null,null,when,{before,after:copy(ai.settings),detail:'Demo preferences only; no provider connection or automated actions enabled.'});return ai.settings;
}
export function aiInsights(db,user,{from,to,storeId='all'}={}){
 const ai=state(db),u=actor(db,user);if(!hasGrant(db,u,'read')||!hasGrant(db,u,'aiInsights'))throw Error('AI insights permission is required.');
 if(storeId!=='all'&&!STORES.some(s=>s.id===storeId))throw Error('Select a configured store.');
 for(const value of [from,to])if(value&&/^\d{4}-\d{2}-\d{2}$/.test(value)){const date=new Date(value+'T00:00:00Z');if(!Number.isFinite(+date)||date.toISOString().slice(0,10)!==value)throw Error('Use a valid activity calendar date.');}
 const start=from?Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(from)?from+'T00:00:00.000+05:30':from):-Infinity,end=to?Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(to)?to+'T23:59:59.999+05:30':to):Infinity;
 if(Number.isNaN(start)||Number.isNaN(end)||start>end)throw Error('Use a valid activity date range.');
 if(storeId!=='all'&&!permitted(db,u,'read',{country:STORES.find(s=>s.id===storeId).country}))throw Error('This store is outside your market scope.');
 const events=ai.events.filter(e=>{const t=e.ticketId?db.tickets.find(t=>t.id===e.ticketId):null;return Date.parse(e.at)>=start&&Date.parse(e.at)<=end&&(storeId==='all'||e.storeId===storeId)&&(e.ticketId?!!t&&!t.test&&permitted(db,u,'read',t):hasGrant(db,u,'automationManage'));});
 const count=type=>events.filter(e=>e.type===type).length;
 return {simulation:true,from:from||null,to:to||null,storeId,metrics:{generated:count('Draft generated'),approved:count('Draft approved'),rejected:count('Draft rejected'),usedInReply:count('Draft used in reply'),handedOff:events.filter(e=>e.type==='Draft generated'&&e.handoff).length,settingsChanges:count('Automation settings changed')},events:copy(events),limitations:['Recorded local demonstration actions only.','Used in reply means copied to the composer; it does not mean sent.','No measured model quality, customer satisfaction, time savings or automatically closed tickets.']};
}
