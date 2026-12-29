// Attribution is an audit snapshot, not a claim of real model use or delivery.
export function immutableCopy(value){const result=structuredClone(value);const freeze=v=>{if(v&&typeof v==='object'){Object.values(v).forEach(freeze);Object.freeze(v);}return v;};return freeze(result);}
export const actorSnapshot=u=>({id:u?.id||'',name:u?.name||'Unknown staff member'});
export const REPLY_LABELS={'human-composed':'Human-composed','ai-assisted-demo':'AI-assisted demo · human reviewed','external-email-unknown':'External email · authorship unknown','customer-inbound':'Customer email'};
export function attributionFor(record){
 if(record?.attribution)return record.attribution;
 const kind=record?.direction==='inbound'?'customer-inbound':'external-email-unknown';
 return {schemaVersion:1,kind,label:REPLY_LABELS[kind],sourceLabel:kind==='external-email-unknown'?'No portal draft or staff authorship evidence is attached. Do not infer AI or human origin from the sender address.':'Incoming customer message',model:null,promptVersion:null};
}
export function attributionExport(record,{includeKnowledge=false}={}){
 const p=attributionFor(record),pick=(v,keys)=>Object.fromEntries(keys.filter(k=>v?.[k]!==undefined).map(k=>[k,structuredClone(v[k])])),sources=(p.sources||[]).map(s=>pick(s,includeKnowledge?['id','version','title','body','storeId','language','productId','categoryId','reviewDueAt','ownerId','publishedAt','publishedBy','synthetic','sourceLabel']:['id','version']));
 const snapshot={...pick(p,['schemaVersion','kind','label','draftId','draftVersion','generatedAt','reviewedAt','usedAt','finalConfirmedAt','providerPreference','model','promptVersion','templateVersion','sourceLabel','simulation','originalText','approvedText','finalText','editedBeforeApproval','editedAfterApproval','editedFromOriginal','ticketVersion','settingsVersion']),sources};
 for(const key of ['generatedBy','reviewedBy','usedBy','sentBy'])if(p[key])snapshot[key]=pick(p[key],['id','name']);
 return {reply_origin:p.kind,reply_origin_label:p.label,ai_draft_id:p.draftId||'',ai_draft_version:p.draftVersion??'',generated_by_id:p.generatedBy?.id||'',generated_by:p.generatedBy?.name||'',reviewed_by_id:p.reviewedBy?.id||'',reviewed_by:p.reviewedBy?.name||'',used_by_id:p.usedBy?.id||'',used_by:p.usedBy?.name||'',sent_by_id:p.sentBy?.id||'',sent_by:p.sentBy?.name||'',final_confirmed_at:p.finalConfirmedAt||'',ai_provider_preference:p.providerPreference||'',ai_model:p.model||'',ai_prompt_version:p.promptVersion||'',ai_template_version:p.templateVersion||'',edited_before_approval:p.editedBeforeApproval??false,edited_after_approval:p.editedAfterApproval??false,edited_from_original:p.editedFromOriginal??false,knowledge_sources:sources,reply_attribution:snapshot};
}
