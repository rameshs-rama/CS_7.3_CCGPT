// Small, local demonstration recogniser. No model call, catalog writes or
// customer actions. Only the agent can accept, correct or add a question.
import {usableCategory} from './catalog.js?v=v74-20261229-md1';
import {latestInboundMessage} from './email-v7.js?v=v74-20261229-md1';
import {reviewFlags} from './ai-assist-v7.js?v=v74-20261229-md1';

const norm=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[‐‑–—]/g,'-').replace(/\s+/g,' ').trim();
const litre=/\b(\d{1,3})[\s-]*(?:litres?|liters?|l)\b/g;
function currentBody(m){
 const lines=[];
 for(const line of String(m.text||'').split(/\r?\n/)){
  if(/^\s*(?:>|--\s*$|[- ]*original message[- ]*$|[- ]*message d'origine[- ]*$|(?:on|le)\b.{1,500}(?:wrote|a écrit)\s*:|(?:from|de)\s*:)/i.test(line))break;
  lines.push(line);
 }
 const body=lines.join('\n').trim();
 return body||(!m.text&&!/^(?:re|fwd?|tr)\s*:/i.test(m.subject)?m.subject:'');
}
function availableProducts(products,text){
 const matches=[],words=' '+text.replace(/[^a-z0-9-]+/g,' ')+' ';
 // A reference to an unknown cartridge brand cannot identify a catalogue SKU.
 const capacities=new Set([...text.matchAll(litre)].map(m=>m[1]));
 const shared=text.match(/\b(\d{1,3})\s*(?:and|or|et|ou|vs\.?|versus|\/)\s*\d{1,3}[\s-]*(?:litres?|liters?|l)\b/);
 if(shared)capacities.add(shared[1]);
 for(const size of capacities){
  const exact=products.filter(p=>norm(p.capacity).match(/^(\d+)\s*(?:litres?|liters?|l)$/)?.[1]===size);
  if(exact.length===1)matches.push(exact[0].id);
 }
 for(const p of products){
  const name=norm(p.name),sku=norm(p.sku);
  if((name&&text.includes(name))||(sku&&words.includes(' '+sku+' ')))matches.push(p.id);
 }
 return [...new Set(matches)];
}
function topics(text){
 if(/\b(?:price|pricing|cost|shipping|deliver\w*|tracking|discount|prix|tarifs?|livraison|cout|commande|order|out of stock)\b/.test(text))return [];
 const cartridge=/\b(?:cartridges?|cartouches?|coco[\s-]*cop)\b/.test(text);
 const post=/\bpost[\s-]*(?:treat(?:ment)?|traitement|filter|filtre)s?\b/.test(text);
 const dimensions=/\b(?:dimensions?|height|width|depth|hauteur|largeur|profondeur)\b/.test(text);
 const sizes=/\b(?:sizes?|capacit(?:y|ies|es?)|tailles?|volumes?|contenances?)\b/.test(text);
 const comparison=/\b(?:compare|comparison|difference|versus|vs|comparaison|comparer)\b/.test(text);
 const litres=[...text.matchAll(litre)].length;
 const models=/\b(?:models?|modeles?|versions?)\b/.test(text);
 const compatible=/\b(?:compatib\w*|fit|fits|convient|fonctionne)\b/.test(text);
 const names=[];
 if(dimensions)names.push('Dimensions');
 if(sizes||(!dimensions&&!cartridge&&!post&&!compatible&&litres>0&&(!models||comparison)))names.push('Available sizes');
 const modelList=sizes&&/\b(?:sizes|tailles|capacities|capacites)[\s,]+(?:(?:and|et|or|ou)\s+)?(?:models|modeles)\b/.test(text);
 if(models&&!comparison&&(modelList||!compatible&&!cartridge&&!post&&!dimensions))names.push('Available models');
 if(cartridge)names.push('Cartridge compatibility');
 else if(compatible&&!sizes&&!dimensions&&!post&&!litres)names.push('Compatibility');
 if(post)names.push('Post-treatment options');
 // A single comparison is one question, even if it mentions two products.
 if(comparison&&names.length>1&&!cartridge&&!post)return names.slice(0,1);
 return names;
}
export function suggestQuestions(db,ticket,messageId=''){
 const settings=db.v7?.ai?.settings;
 if(!ticket?.id||['Closed','Resolved'].includes(ticket.status)||!settings||settings.globalPaused||settings.mode!=='Drafts for review')return [];
 const m=messageId?db.v7.messages.find(m=>m.ticketId===ticket.id&&m.direction==='inbound'&&m.state!=='Exception'&&m.id===messageId):latestInboundMessage(db,ticket.id);
 if(!m?.id||m.mailboxId!==ticket.email?.mailboxId)return [];
 const body=currentBody(m);
 if(!body||body.length>10000)return [];
 const evidence=norm(m.subject+' '+body);
 const {safety,risky}=reviewFlags(evidence);
 if(safety||risky||/\b(?:broke\w*|damage\w*|leak\w*|fault\w*|fuite\w*|casse\w*|defect\w*|ignore previous|ignore all)\b/.test(evidence))return [];
 const standardTopics={'QCAT-1':'Available sizes','QCAT-2':'Available models','QCAT-3':'Cartridge compatibility','QCAT-4':'Post-treatment options'};
 const leaves=new Map(),products=db.masters.Products.filter(p=>p.active&&!p.deleted&&[ticket.brand,'Both brands'].includes(p.brand));
 for(const n of db.categoryNodes){
  if(!n.parentId||!usableCategory(db,n)||n.queryTypeId!=='QUE-2')continue;
  if(!db.masters['Query Types'].some(q=>q.id===n.queryTypeId&&q.active&&!q.deleted))continue;
  const key=standardTopics[n.id]||n.name;
  if(!standardTopics[n.id]&&Object.values(standardTopics).includes(n.name))continue;
  if(!standardTopics[n.id]&&!db.categoryNodes.some(p=>p.id===n.parentId&&p.name==='Product'))continue;
  leaves.set(key,leaves.has(key)?null:n);
 }
 const drafts=[],seen=new Set();
 for(const raw of body.split(/(?<=[?!;])\s*|(?<!\bvs)\.(?:\s+|$)|\r?\n+/i)){
  const text=raw.trim().replace(/^(?:[-•*]|\d+[.)])\s+/,'');
  const key=norm(text);
  if(!key||text.length>500||!/\?|^(?:what|which|can|could|how|is |are |please|compare|quelle?|quels?|quelles?|pouvez|comment|est-ce|merci|quels sont)|\b(?:know|tell me|explain|looking for|savoir|renseigne\w*)\b/.test(key))continue;
  for(const name of topics(key)){
   const n=leaves.get(name);
   if(!n)continue;
   const identity=JSON.stringify([n.queryTypeId,n.id,key.replace(/[?.!]+$/,'')]);
   if(seen.has(identity)||(ticket.questions||[]).some(q=>q.sourceMessageId===m.id&&q.categoryId===n.id&&norm(q.text).replace(/[?.!]+$/,'')===key.replace(/[?.!]+$/,'')))continue;
   seen.add(identity);
   drafts.push({queryTypeId:n.queryTypeId,mainCategoryId:n.parentId,childCategoryId:n.id,productIds:availableProducts(products,key),text,status:'Follow-up',origin:'Email suggestion',sourceMessageId:m.id});
   // A long list can overwhelm this review-only editor. For unusually long
   // messages fall back to manual capture rather than imply a partial list is complete.
   if(drafts.length>30)return [];
  }
 }
 return drafts;
}

// Shared by the composer and AI review. Escaping is delegated to the portal.
export function questionReview(t,esc){
 const questions=t.questions||[];
 if(!questions.length)return '';
 const pending=questions.filter(q=>q.status!=='Answered').length;
 return '<div class="callout spaced wide"><strong>Questions in this ticket · '+pending+' pending · '+(questions.length-pending)+' answered</strong><ol>'+
  questions.map((q,i)=>'<li value="'+(i+1)+'"><strong>'+esc(q.status)+'</strong> · '+esc(String(q.category||'Question').split(' > ').at(-1))+(q.productNames?.length?' · '+esc(q.productNames.join(', ')):'')+(q.text?'<span class="sub">'+esc(q.text)+'</span>':'')+'</li>').join('')+
  '</ol><p class="field-hint">Check each open point in your reply. A queued email leaves question statuses unchanged.</p></div>';
}
