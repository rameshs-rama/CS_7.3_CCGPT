import {businessValueMatches,normalEmail,normalPhone,categoryPath,usableCategory} from './catalog.js?v=v74-20261229-md1';
import {managerMayDecide} from './replacements.js?v=v74-20261229-md1';
import {captureCategorySnapshot,categoryExportFields} from './category-analytics.js?v=v74-20261229-md1';
import {attributionExport} from './reply-attribution.js?v=v74-20261229-md1';
import {refundExportRows} from './finance.js?v=v74-20261229-md1';
import {allReturnWaivers} from './rma-waivers.js?v=v74-20261229-md1';
import {BRAND,STORES,permitted} from './v7-config.js?v=v74-20261229-md1';
import {invalidateShopifyLink} from './shopify-v7.js?v=v74-20261229-md1';
import {ticketQuestionProjection,questionExportRows,questionMatches} from './question-analytics.js?v=v74-20261229-md1';

export function customerName(value){
 const name=String(value||'').trim();
 if(!name)throw Error('Enter the customer name. Spaces alone are not a name.');
 return name;
}

export function correctionEmail(db,customer,value){
 const email=normalEmail(value);
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw Error('Enter a valid complete email address.');
 if(email===normalEmail(customer.email))throw Error('Enter a different corrected email. Email case and spacing are ignored.');
 if(db.customers.some(c=>c.id!==customer.id&&[c.email,...(c.aliases||[])].some(value=>normalEmail(value)===email)))throw Error('This contact already exists on another customer, including retained aliases. Review identity separately before applying it.');
 return email;
}

// Search the actual linked customer, rather than assuming exported rows contain
// contact details. Phone matching is limited to phone fields, not arbitrary IDs.
export function recordMatches(db,record,query){
 const raw=String(query||'').trim();if(!raw)return true;if(!record)return false;
 if(record.question_id&&record.ticket_id&&'question_text' in record)return questionMatches(db,record,raw);
 const ticketId=record.ticketId||record.ticket_id||(db.tickets.some(t=>t.id===record.id)?record.id:null);
 const ticket=db.tickets.find(t=>t.id===ticketId);
 const customerId=record.customerId||record.customer_id||ticket?.customerId||(db.customers.some(c=>c.id===record.id)?record.id:null);
 const customer=db.customers.find(c=>c.id===customerId);
 const returns=ticket?db.returns.filter(r=>r.ticketId===ticket.id):[];
 const isTask=!!(record.task_id||record.sourceType&&record.step);
 let linkedTicket=ticket;
 if(ticket&&isTask){
  // Parent events and other questions can mention every task on a ticket.
  // Search the linked question alone while keeping order and customer context.
  const {questions=[],events,...details}=ticket;
  const questionId=record.questionId||record.question_id;
  const exact=questions.find(q=>q.id.toLowerCase()===raw.toLowerCase());
  if(exact)return exact.id===questionId;
  linkedTicket={...details,question:questions.find(q=>q.id===questionId)};
 }
 const needle=raw.toLowerCase().replace(/\s/g,'');
 if(raw.includes('+')&&!raw.includes('@')&&/^[+\d\s().-]+$/.test(raw)&&!normalPhone(raw))return false;
 if(!ticket&&customer&&customer.id===record.id&&db.tickets.some(t=>!t.test&&t.customerId===customer.id&&recordMatches(db,t,raw)))return true;
 const channel=db.masters?.['Query Channels']?.find(c=>c.id===ticket?.channelId)?.name;
 if(businessValueMatches([record,linkedTicket,customer,returns,channel],needle))return true;
 if(!/^[+\d\s().-]+$/.test(raw))return false;
 const phone=normalPhone(raw);if(phone.length<5)return false;
 return [record.phone,record.customer_phone,customer?.phone].some(value=>value&&normalPhone(value).includes(phone));
}

export const needsClassification=t=>t?.categoryId==='CAT-15'||t?.category==='Needs classification';
export const classificationTask=t=>t?.step==='classification'||t?.title==='Classify customer issue';
export function classificationCompletionIssue(task,ticket){
 if(task?.step==='email-initial-classification'&&ticket?.email?.initialClassification)return 'Use Review email questions to classify this incoming email and record each question first.';
 return classificationTask(task)&&needsClassification(ticket)?'Classify the ticket using Edit classification before completing this action. A customer update does not classify the issue.':null;
}

export function classifyTicketRecord(db,t,user,v,at){
 if(!managerMayDecide(user,t)||!['read','work'].every(grant=>user.roles.some(role=>db.roles.find(r=>r.id===role)?.grants.includes(grant))))throw Error('A Country Manager for this market, Head of CS or Super Admin with ticket access must classify this ticket.');
 if(t.email?.initialClassification)throw Error('Use Review email questions before correcting this ticket’s classification.');
 if(t.version!==v.baseVersion)throw Error('The ticket changed. Reopen classification and review the latest values.');
 const reason=String(v.reason||'').trim();if(!reason)throw Error('Record why the classification is changing.');
 const query=db.masters['Query Types'].find(q=>q.id===v.queryTypeId&&q.active);
 if(!query)throw Error('Select an active query type.');
 const main=db.categoryNodes.find(n=>n.id===v.mainCategoryId);
 if(!main||main.parentId||main.queryTypeId!==query.id||!usableCategory(db,main))throw Error('Select an active main category for this query type.');
 const children=db.categoryNodes.filter(n=>n.parentId===main.id&&usableCategory(db,n));
 const node=children.length?children.find(n=>n.id===v.childCategoryId):main;
 if(!node)throw Error('Select an active child category for this main category.');
 const productId=v.productId||'',product=db.masters.Products.find(p=>p.id===productId),productChanged=productId!==(t.productId||'');
 if(productChanged&&productId&&(!product||product.deleted||!product.active||![t.brand,'Both brands'].includes(product.brand)))throw Error('Select an active product for this brand.');
 if(productChanged&&db.requests.some(r=>r.ticketId===t.id&&r.status==='Approved'))throw Error('Keep the ticket product linked to its approved service scope. Review the service request before changing the affected product.');
 const keys=['type','queryTypeId','category','categoryId','productId','product','sku','capacity'];
 const before=Object.fromEntries(keys.map(key=>[key,t[key]||'']));
 const after={type:query.name,queryTypeId:query.id,category:categoryPath(db,node),categoryId:node.id,productId,product:productChanged?product?.name||'':t.product||'',sku:productChanged?product?.sku||'':t.sku||'',capacity:productChanged?product?.capacity||'':t.capacity||''};
 if(keys.every(key=>before[key]===after[key]))throw Error('Select a changed classification or product before saving.');
 const wasUnknown=needsClassification(t),beforeSnapshot=structuredClone(t.categorySnapshot||captureCategorySnapshot(db,t,at,{legacy:true}));
 Object.assign(t,after);
 if(productChanged&&t.shopifyLink)invalidateShopifyLink(db,t,user,'Affected product changed through approved classification: '+reason,at);
 const afterSnapshot=structuredClone(captureCategorySnapshot(db,t,at,{replace:true}));
 if(wasUnknown)t.subject=node.name+(product?' · '+product.name:'');
 const change={at,actorId:user.id,actor:user.name,reason,before,after,beforeSnapshot,afterSnapshot};
 (t.classificationHistory??=[]).push(change);
 return change;
}

// Explicit field lists preserve business evidence without exporting arbitrary
// provider configuration, headers, credentials or future private connector data.
const fields=(value,keys)=>Object.fromEntries(keys.map(key=>[key,value?.[key]??'']));
function sourceLinkExport(link){
 if(!link)return null;
 return {...fields(link,['storeId','sourceDomain','orderId','orderName','lineId','productId','portalProductId','handle','sourceCustomerId','portalCustomerId','currency','fulfilledAt','sourceUpdatedAt','sourceVersion','verifiedAt','verifiedBy','identityEvidence','reason','synthetic','caseProductId','invalidatedAt','invalidatedBy','invalidationReason']),snapshot:{
  ...fields(link.snapshot,['currency','paymentStatus','fulfillmentStatus','lastCheckedAt']),
  customer:fields(link.snapshot?.customer,['id','portalCustomerId','name','email','phone']),
  line:fields(link.snapshot?.line,['id','productId','portalProductId','title','sku','handle','quantity','brand','eligible'])
 }};
}
export function entryLag(t){
 const lag=Date.parse(t.recorded||t.created)-Date.parse(t.received);
 return !Number.isFinite(lag)||lag<0?null:Math.floor(lag/60000);
}
export function ticketExportRows(db,rows){
 const questionFields=ticketQuestionProjection(db);
 return rows.map(t=>{const c=db.customers.find(c=>c.id===t.customerId)||{},link=sourceLinkExport(t.shopifyLink);return {
  ticket_id:t.id,...questionFields(t),customer_id:t.customerId,customer:c.name||'',email:c.email||'',phone:c.phone||'',customer_aliases:c.aliases||[],brand:t.brand,country:t.country,
  order_number:t.order,rma_numbers:db.returns.filter(r=>r.ticketId===t.id).map(r=>r.rma).join(' | '),carrier_tracking:db.returns.filter(r=>r.ticketId===t.id).map(r=>r.tracking).join(' | '),
  type:t.type,query_type_id:t.queryTypeId||'',category:t.category,category_id:t.categoryId||'',...categoryExportFields(db,t),product:t.product||'',product_id:t.productId||'',sku:t.sku||'',capacity:t.capacity||'',channel:t.channel||'',channel_id:t.channelId||'',priority:t.priority||'',
  status:t.status,owner:t.owner,owner_id:t.ownerId||'',working_now:t.worker,working_now_id:t.workerId||'',handover:t.handover||null,handover_history:t.handoverHistory||[],resolved_by_id:t.resolvedById||'',closed_by_id:t.closedById||'',market_referrals:t.marketIntake||[],incoming_update:t.unreviewedContact||null,pending_updates:t.pendingContacts||[],subject:t.subject,customer_message:t.description||'',created_by:t.creator||'',created_at:t.created,received_at:t.received,entry_lag_minutes:entryLag(t),customer_resolution_minutes:t.slaBasis?.startsWith('Customer receipt')&&entryLag(t)!==null&&Date.parse(t.resolvedAt)>=Date.parse(t.created)?Math.floor((Date.parse(t.resolvedAt)-Date.parse(t.received))/60000):null,sla_basis:t.slaBasis||'Existing target retained',recorded_at:t.recorded||'',resolved_at:t.resolvedAt||'',previous_resolutions:t.previousResolutions||[],
  shopify_store_id:link?.storeId||'',shopify_source_domain:link?.sourceDomain||'',shopify_order_id:link?.orderId||'',shopify_order_name:link?.orderName||'',shopify_line_id:link?.lineId||'',shopify_product_id:link?.productId||'',shopify_portal_product_id:link?.portalProductId||'',shopify_product_handle:link?.handle||'',shopify_source_customer_id:link?.sourceCustomerId||'',shopify_portal_customer_id:link?.portalCustomerId||'',shopify_currency:link?.currency||'',shopify_source_version:link?.sourceVersion??'',shopify_verified_at:link?.verifiedAt||'',shopify_verified_by:link?.verifiedBy||'',shopify_identity_evidence:link?.identityEvidence||'',shopify_link_snapshot:link,shopify_link_history:(t.shopifyHistory||[]).map(h=>({at:h.at,actorId:h.actorId,action:h.action||'',reason:h.reason||'',before:sourceLinkExport(h.before),after:sourceLinkExport(h.after)})),
  next_action:t.nextAction,task_owner:t.taskOwner,task_due:t.due,resolution_due:t.resolutionDue,last_editor:t.lastEditor,ticket_revision:t.version,evidence:t.evidence||[],classification_history:t.classificationHistory||[],source:t.source||'Manual entry'
 };});
}

/** One row per inbound message or outbound attempt (including failed/unknown).
 * An accepted attempt and its materialised message form ONE row, retaining both
 * IDs and the attempt history. Unlinked inbox exceptions appear in the full
 * dataset; a selected-ticket export contains only that selected case history.
 * This is a pure data projection. The existing export route enforces grants.
 */
export function communicationExportRows(db,tickets=db.tickets,{includeKnowledge=false,viewer=null}={}){
 const canInclude=source=>{
  if(!includeKnowledge||!viewer)return includeKnowledge;
  const actor=db.users.find(u=>u.id===viewer.id);
  const allowed=id=>id==='all'?permitted(db,actor,'kbRead'):!!id&&permitted(db,actor,'kbRead',{country:STORES.find(s=>s.id===id)?.country});
  return (source.attribution?.sources||[]).every(k=>{
   const current=db.v7.knowledge.find(x=>x.id===k.id);
   return current&&allowed(current.storeId)&&allowed(k.storeId||current.storeId);
  });
 };
 const selected=new Map(tickets.filter(t=>!t.test).map(t=>[t.id,t])),all=tickets===db.tickets;
 const included=record=>(!record.relatedTicketId||selected.has(record.relatedTicketId))&&(record.ticketId?selected.has(record.ticketId):all);
 const messages=(db.v7?.messages||[]).filter(included),attempts=(db.v7?.outbox||[]).filter(included);
 const same=(m,a)=>m.direction==='outbound'&&m.id===a.id&&m.mailboxId===a.mailboxId&&m.ticketId===a.ticketId&&m.threadId===a.threadId;
 const list=value=>Array.isArray(value)?value.filter(v=>typeof v==='string'):value?[String(value)]:[];
 const attachments=value=>(value||[]).map(a=>fields(a,['name','type','size','status','simulated']));
 const row=(message,attempt)=>{const source=attempt||message,t=selected.get(source.ticketId),c=db.customers.find(c=>c.id===(t?.customerId||message?.customerId));return {
  record_type:attempt?'Outbound attempt':message.direction==='inbound'?'Inbound message':'Outbound message',direction:attempt?'outbound':message.direction,
  ticket_id:source.ticketId||'',related_ticket_id:message?.relatedTicketId||'',customer_id:t?.customerId||message?.customerId||'',customer:c?.name||'',customer_email:c?.email||'',customer_phone:c?.phone||'',
  market_route:t?.marketIntake?.find(i=>i.key===message?.key)||null,mailbox_id:source.mailboxId||'',thread_id:source.threadId||'',source_message_id:message?.id||'',source_message_key:message?.key||'',provider_message_id:message?.providerMessageId||attempt?.providerMessageId||(message?.direction==='inbound'?message.id:''),outbox_attempt_id:attempt?.id||'',in_reply_to:attempt?.inReplyTo||'',
  from:source.from||'',to:source.to||(message?.direction==='inbound'?db.v7?.mailboxes?.find(m=>m.id===source.mailboxId)?.email:'')||'',cc:list(source.cc),from_name:message?.fromName||'',subject:source.subject||'',body:source.text||'',recorded_message_body:message?.text||'',
  status:attempt?.status||message?.state||'',message_state:message?.state||'',exception_reason:message?.reason||'',delivery_status:attempt?'Delivery not confirmed — demonstration only':'Inbound or stored message; no delivery certification',
  received_at:message?.receivedAt||'',recorded_at:message?.recordedAt||'',queued_at:attempt?.queuedAt||'',created_at:attempt?.createdAt||'',updated_at:attempt?.updatedAt||'',result_at:attempt?.resultAt||'',actor_id:attempt?.actorId||'',actor:attempt?.actor||'',ticket_version_at_queue:attempt?.baseVersion??'',
  reply_language:attempt?.language||'',responds_to_ids:attempt?.respondsTo||[],requires_outcome:message?.requiresOutcome??false,email_topic_link:message?.topicLink||null,message_outcome:message?.outcome||null,message_escalation:message?.escalation||null,
  unread:message?.unread??false,message_reviewed_by_id:message?.reviewedBy||'',message_reviewed_at:message?.reviewedAt||'',needs_review:message?.needsReview??false,attachments:attachments(message?.attachments),attempt_history:(attempt?.history||[]).map(h=>fields(h,['at','actorId','actor','status','action','text','reason','channel','evidence'])),...attributionExport(source,{includeKnowledge:canInclude(source)}),simulated:source.simulated===true
 };};
 return [...messages.filter(m=>!attempts.some(a=>same(m,a))).map(m=>row(m,null)),...attempts.map(a=>row(messages.find(m=>same(m,a)),a))];
}

export function csvText(rows){
 const headers=[...new Set(rows.flatMap(row=>Object.keys(row)))];
 const quote=value=>{let s=typeof value==='object'&&value!==null?JSON.stringify(value):String(value??'');if(/^[\s\uFEFF]*[=+@-]/.test(s)||/^[\t\r\n]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};
 return '\ufeff'+[headers.map(quote).join(','),...rows.map(row=>headers.map(key=>quote(row[key])).join(','))].join('\r\n');
}

// Apply at the shared download boundary so operational selectors, filtered
// exports and cached report generators use the same test-ticket exclusion.
// This is not a customer-directory scope filter: customer rows stay shared.
export function excludeTestTicketRows(db,rows){
 const excluded=new Set((db.tickets||[]).filter(t=>t.test).map(t=>t.id));
 return rows.filter(row=>![row?.ticketId,row?.ticket_id,row?.ticket,row?.relatedTicketId,row?.related_ticket_id,row?.id].some(id=>excluded.has(id)));
}

// Deliberately not a serialization of db. This is a review-data export with
// documented datasets, stable links and an allowlist at every object depth.
// Connector authentication/session/reset material has no export contract.
const DEMO_SCHEMAS={
 customers:'mergedInto financialReference reviewOptOutStores provisional id name email phone country aliases version history createdAt updatedAt reviewOptOut emailOptOut unsubscribed reviewBlocked reviewPreferenceVersion reviewPreferenceHistory',
 users:'id name email roles scope status extraDownloadMarkets downloadRevision',roles:'id name grants builtin',
 categories:'id name queryTypeId parentId active deleted classificationMarker selectable',masters:'routing routeHistory id name active deleted sku brand capacity capacityId aliases',
 serviceRequests:'escalatedAt repeat repeatApproval linkedContacts allocation cancel stop executionHistory executionVersion proof alternativeRequestId orderSnapshot submittedScope restoredRequestId rejectedRevisionId affectedProduct actorRole shipment previousId decisionVersion decisionReason exceptionReason decidedAt answer answeredAt answerHistory waiver requestedAt itemLines replacementLines requesterId approverId id ticketId kind revision status reason condition items owner ownerId due actor actorId final lines replacementPath originalRequestId returnId approvedScope approval decisionHistory history createdAt updatedAt cancellation scope supersededBy rejectionAcknowledged decisionNotes execution refundTreatment refundEligibilityEvidence stockStatus dispatchEvidence customerNotice replacementConfirmed confirmation',
 returns:'registeredAt dateChecks dispatchEvidence dispatchedAt dispatchLines id ticketId requestId rma warehouse stage tracking owner ownerId due items proof sent dispatch receiptHistory receipts history waivers waiverHistory inspection inspectionHistory dispatchHistory shipments receivedAt receivedBy createdAt updatedAt receiptVersion inspectionScope condition hold holdHistory',
 returnWaivers:'owner due version roles id ticketId returnId requestId rma revision status reason evidence outcome requesterId requestedBy requestedAt ownerId dueAt actorId actor decisionAt decidedAt decisionBy decisionNote customerNotice remainingSnapshot receiptSnapshot snapshot scope lines items customerReason history createdAt updatedAt',
 refunds:'release proposedBalance requestedAt country requesterId sourceHistoryIncomplete sourceOrder id ticketId requestId requestRevision customerId brand order orderKey ledgerId orderLedgerId ledgerBaseVersion currency goods shipping paid attempts attempt authorization history version revision status final reason evidence approverId requestedScope proposedOrderCap decisionNote amendment sharedOrderBalance orderLedger',
 disputes:'paymentReference capturedAmount providerPaymentId kind brand country sourceOrderId storeId latestSubmissionAt lastProviderUpdate submissionIds settlement bankCredit externalReference orderReference createdBy notes nextCheck providerClosedAt submittedAt synthetic providerDeadline version id ticketId orderNumber provider reference status owner ownerId due proof submitted history customerNotice noticeHistory createdAt updatedAt amount currency',
 followups:'safetyReview paymentReview caseDueAt questionDueAt recoveryDueAt createdAt callObligations id backupId ticketId questionId sourceType sourceId step title ownerId originalDueAt dueAt firstMissedAt ownerAtFirstMiss completedAt completionRecordedAt cancelledAt status remindAt coverage outcome history',
 corrections:'phone plan source otherId needsFinance financeReviewerId reviewedAt reviewedById ownerId id ticketId customerId field before after value order email status reason requester requestedBy requestedById actor actorId note baseVersion history at createdAt decidedAt',
 unmatchedParcels:'warehouseTimeZone recordedAt reference owner due matchHistory returnId matchedAt id ticketId rma tracking warehouse items proof status receivedAt ownerId history matchSnapshot',
 knowledge:'id version status title body storeId language productId categoryId reviewDueAt ownerId synthetic sourceLabel createdAt updatedAt publishedAt publishedVersion publishedSnapshot archivedAt history',
 aiDrafts:'id version ticketId storeId status text originalText edited language ticketVersion settingsVersion provider model promptVersion templateVersion requiresHandoff handoffReason handoffReasons createdAt updatedAt createdBy generatedBy reviewedBy usedActor approvedAt approvedBy rejectedAt rejectedBy usedAt usedBy reviewReason sources history simulation sourceLabel',
 aiSettings:'version provider mode globalPaused knowledgeRequired autoSend autoClose autoReviews liveConnected simulation updatedAt updatedBy',
 reviews:'previousStopChecks providerResultAt stopCheck reviewHold sendBy skippedAt id ticketId customerId customerName email storeId type status sourceOrderId sourceLineId orderId lineId productId productHandle fulfilledAt sourceVersion identityVerification scope targetKey target targetUrl to subject body language templateId templateVersion sender version orderEvidence history createdAt createdBy requestedAt queuedAt submittedAt resultAt pausedAt pauseReason cancelledAt actorId actor suppressed reason demo linkSetupRequired providerSubmissionSupported channel deliveryStatus vendorCheckRequired providerEligibility',
 reviewSuppressions:'id customerId email aliases storeId type productId orderId reason actorId actor at',
 shopifyOrders:'paymentBalance id storeId name sourceDomain currency customer lines createdAt fulfilledAt sourceUpdatedAt lastCheckedAt version paymentStatus fulfillmentStatus customerDataStatus cancelled refunded synthetic',
 shopifyConnections:'id name country market domain email currency language source mode canonicalHost accessConfigured setupStatus status readAllOrders lastCheckedAt lastAttemptAt lastError refreshHistory',
 mailboxes:'effectiveHistoryStart id storeId name email country status lastSyncedAt simulated liveConnected',
 gmailSetup:'effectiveHistoryStart id version status email authorisedEmail separateMailbox historyStart routingStoreId includeSpam includeTrash liveConnected simulation test history createdAt updatedAt updatedBy',
 aiSetup:'id version provider modelPreset monthlyBudgetUSD status test liveConnected simulation history createdAt updatedAt updatedBy',
 calls:'wrongNumber wrongNumberCorrection safetyReviewTaskId cancelledAt cancellationReason linkCandidateCustomerIds identityCheckedAt continuedTaskId id callUuid providerCallId requestId direction phone marketId originalAgentUserId agentUserId providerAgentId customerId ticketId candidateCustomerIds identityState identityEvidence status version disposition note createdAt updatedAt endedAt events history followupRequired followupCompletedAt followupOutcome simulated',
 callSettings:'version enabledMarkets agentUserId providerAgentId dailyPlanningVolume mode liveConnected',
 callEvents:'at actorId actor type before after eventId callUuid outcome note handoverReason',
 audit:'historicalReason historicalReference correctedFrom emailMessageId questionId taskId id ticketId at recordedAt actorId actor type text action reason detail storeId draftId status simulation before after handoff edited',
 importBatches:'id name status createdAt actorId rows preview duplicates errors history'
};
const DEMO_NESTED_KEYS=new Set((Object.values(DEMO_SCHEMAS).join(' ')+' '+
 'decidedById warehouseTimeZone quantities orderDate matchedAt matchedBy reviewNote leadId backupId shift queue fromId toId activeId requesterId toId acknowledgedAt acknowledgedBy urgent escalatedAt restoredAt item taskId invitationId dueAt checkedAt checkedBalance earlyApproved sourceEvidence manualBalance proposedBalance blocked otherAuthorisations issue routeProof basis dueBy reportedResult awaitingVerification reconciliationEvidence reflectedReferences remaining at actorId actor action reason text type status id name title body expected received waived outstanding quantity total paid reserved available allocations cap version key result amount reference recordedAt owner ownerId due dueAt source note decision requestedAmount approvedAmount approvedBy approvedAt decidedBy decidedAt requestedBy requestedAt final closedAt receiptId itemId sku productId lineId portalProductId handle brand eligible receivedBy receivedAt inspectionRequired inspected inspectionResult inspectedAt inspectedBy waiverId waivedAt waiverQuantity lines items scope before after snapshot originalScope approvedScope authorization approval history decisionHistory receiptHistory dispatchHistory waiverHistory attempts attempt updates imported sourceType sourceId sourceRequestId requestRevision requestId returnId ticketId customerId storeId portalCustomerId sourceCustomerId email phone aliases currency goods shipping originalCap customerNotified customerNotice acknowledged claimVersion sourceVersion excluded fulfilledAt paymentStatus fulfillmentStatus lastCheckedAt orderId orderName orderReference identityEvidence verifiedBy verifiedAt sourceDomain reason scopeKey baseVersion remaining waived expectedBy receivedBy retainedPublishedVersion publishedAt publishedBy reviewDueAt language categoryId parentId parentName childId childName queryTypeId queryTypeName path capturedAt capturedBy relationshipEvidence categoryId synthetic sourceLabel originalText approvedText finalText generatedBy reviewedBy usedBy sentBy generatedAt reviewedAt usedAt finalConfirmedAt draftId draftVersion editedBeforeApproval editedAfterApproval editedFromOriginal sources schemaVersion kind label providerPreference model promptVersion templateVersion settingsVersion simulation checks result liveConnected modelCalled realSpendUSD setupId service keyStatus target market supportEmail displayName requiresReview agentUserId userId portalUserId cloudtalkAgentId active permittedCountries warning conflict dataCoverage recordedBy requestedById notificationAt newStatus oldStatus completionRecordedAt revisedAt revision subtotal balance orderKey ledgerId orderLedgerId requestId importedBaseline approvedGoods approvedShipping maxAmount cancellationConfirmed orderReference sourceProof evidence evidenceAt evidenceBy receiptScope requiredReceipt returnedQuantity refundRevision proofAt proofBy method fields field value accepted lastError error returnedItem condition outcome previousStatus newOwnerId newDueAt firstMissedAt ownerAtFirstMiss').split(/\s+/));
const secretField=key=>/secret|password|token|credential|authorizationheader|api.?key|private.?key|cookie|session|rawpayload|requestheaders|responseheaders|configblob/i.test(key)||['__proto__','constructor','prototype'].includes(key);
for(const key of ['proposal','proposed','prior','restored','channel','unclassified','category','productIds','deadline','occurredAt','storeIds','callId','sourceTaskId','sourceTitle','sourceDueAt','sourceOriginalDueAt','sourceOwnerId','sourceFirstMissedAt','sourceOwnerAtFirstMiss','acceptedAt','acceptedBy','acceptanceNote','caseProductId','invalidatedAt','invalidatedBy','invalidationReason','size','beforeSnapshot','afterSnapshot','callbackCallId','continuedTaskId','eventId','marketId','candidateCustomerIds','followupRequired','followupCompletedAt','followupOutcome','agentUserId','originalAgentUserId','previousAgentUserId','handoverReason','providerAgentId','dailyPlanningVolume','enabledMarkets','attemptId','refundId','requesterId','remainingAtRequest','approvedWaived','remaining','receiptVersion','inspectionScope','hold','contactBasis','guest','identityVerification','authorisedScope','requestedScope','ledgerBaseVersion','proposedOrderCap','decisionNote','amendment','roles','stockStatus','refundTreatment','refundEligibilityEvidence','alternativeRequestId'])DEMO_NESTED_KEYS.add(key);
for(const key of 'requiresOutcome escalation manual courtesyOnly invitationId checkedAt reviewedBy reviewedAt decision effectiveHistoryStart line sku title quantity brand eligible currency providerPaymentId capturedAmount previousStopChecks providerResultAt effectiveHistoryStart recordedAt categorySnapshot product creditDisputeId disputeId paymentBalance lineLimits reflectedReferences sourceEvidence otherAuthorisations manualBalance checkedBalance earlyApproved awaitingVerification reconciliationEvidence reportedResult updatedAt blocked routeProof receiptId dueBy basis sourceOrderId submissionIds eventId settlement bankCredit latestSubmissionAt lastProviderUpdate'.split(' '))DEMO_NESTED_KEYS.add(key);
for(const key of 'previousTaskId callbackRestored correctedFrom historicalReason historicalReference suppressed correctionReason wrongNumberReason'.split(' '))DEMO_NESTED_KEYS.add(key);
for(const key of 'priorRequestId priorShipment dispatchKey units purchased detail'.split(' '))DEMO_NESTED_KEYS.add(key);
for(const key of 'signal triageStatus evidenceId evidenceIds raisedBy customerOutcome safetyReview paymentReview ticketIds safetyTaskIds checkedAt verifiedBy paymentReference paymentReviewTaskId'.split(' '))DEMO_NESTED_KEYS.add(key);
function safeDemoValue(value,allowed=DEMO_NESTED_KEYS,depth=0){
 if(depth>24)return '[Depth omitted]';if(value===null||typeof value!=='object')return value;
 if(Array.isArray(value))return value.map(x=>safeDemoValue(x,DEMO_NESTED_KEYS,depth+1));
 return Object.fromEntries(Object.entries(value).filter(([key])=>allowed.has(key)&&!secretField(key)).map(([key,v])=>[key,safeDemoValue(v,DEMO_NESTED_KEYS,depth+1)]));
}
export function demoDataExport(db,user,at=new Date().toISOString()){
 const actor=db.users.find(u=>u.id===user?.id);
 if(!actor||actor.status!=='Active'||!actor.roles.includes('super')||actor.scope!=='All markets'||!actor.roles.some(id=>db.roles.find(r=>r.id===id)?.grants.includes('read'))||!actor.roles.some(id=>db.roles.find(r=>r.id===id)?.grants.includes('export')))throw Error('Only an active Super Admin with export access can download the complete demo workspace.');
 if(!db.v7||!Number.isFinite(Date.parse(at)))throw Error('A valid demonstration workspace and export time are required.');
 const live=[...(db.v7.mailboxes||[]),...(db.v7.shops||[]),...(db.v7.onboarding?.gmail||[]),db.v7.onboarding?.ai,db.v7.ai?.settings,db.v7.cloudtalk?.config].filter(Boolean);
 if(live.some(x=>x.liveConnected===true))throw Error('This exporter is for demonstration records only, not live connected account data.');
 const tickets=db.tickets.filter(t=>!t.test),ids=new Set(tickets.map(t=>t.id)),included=r=>r?.test!==true&&(!r?.ticketId||ids.has(r.ticketId))&&(!r?.relatedTicketId||ids.has(r.relatedTicketId));
 const project=(name,rows)=>(rows||[]).filter(included).map(r=>safeDemoValue(r,new Set(DEMO_SCHEMAS[name].split(' '))));
 const projected=(rows)=>rows.map(row=>safeDemoValue(row,new Set(Object.keys(row))));
 // CAT-15 is an intake state, not a selectable classification node. Export it
 // explicitly so unclassified tickets have a resolvable category reference,
 // without inserting it into the application's hierarchy or dropdowns.
 const exportCategories=[...db.categoryNodes.filter(n=>n.id!=='CAT-15'),{id:'CAT-15',name:'Needs classification',queryTypeId:null,parentId:null,active:false,deleted:false,classificationMarker:true,selectable:false}];
 const datasets={tickets:projected(ticketExportRows(db,tickets)),questions:projected(questionExportRows(db,tickets)),customers:project('customers',db.customers),users:project('users',db.users),roles:project('roles',db.roles),categories:project('categories',exportCategories),masterData:Object.entries(db.masters).map(([name,rows])=>({name,rows:project('masters',rows)})),
  activities:project('audit',tickets.flatMap(t=>(t.events||[]).map(e=>({...e,ticketId:t.id})))),communications:projected(communicationExportRows(db,db.tickets,{includeKnowledge:true})),serviceRequests:project('serviceRequests',db.requests),returns:project('returns',db.returns),returnWaivers:project('returnWaivers',allReturnWaivers(db)),refunds:project('refunds',refundExportRows(db)),disputes:project('disputes',db.disputes),followups:project('followups',db.tasks),corrections:project('corrections',db.corrections),unmatchedParcels:project('unmatchedParcels',db.unmatched),
  knowledge:project('knowledge',db.v7.knowledge),aiDrafts:project('aiDrafts',db.v7.ai?.drafts),aiEvents:project('audit',db.v7.ai?.events),aiSettings:project('aiSettings',db.v7.ai?.settings?[db.v7.ai.settings]:[]),reviews:project('reviews',db.v7.reviews),reviewSuppressions:project('reviewSuppressions',db.v7.reviewSuppressions),shopifyOrders:project('shopifyOrders',(db.v7.orders||[]).filter(o=>STORES.some(s=>s.id===o.storeId&&s.domain===o.sourceDomain)).map(o=>({...o,lines:o.lines.filter(l=>l.eligible===true&&l.brand===BRAND)})).filter(o=>o.lines.length)),shopifyConnections:project('shopifyConnections',db.v7.shops),mailboxes:project('mailboxes',db.v7.mailboxes),gmailSetup:project('gmailSetup',db.v7.onboarding?.gmail),aiSetup:project('aiSetup',db.v7.onboarding?.ai?[db.v7.onboarding.ai]:[]),calls:project('calls',db.v7.cloudtalk?.calls),callSettings:project('callSettings',db.v7.cloudtalk?.config?[db.v7.cloudtalk.config]:[]),callEvents:project('callEvents',db.v7.cloudtalk?.events),audit:project('audit',[...(db.adminLog||[]),...(db.v7.audit||[])]),importBatches:project('importBatches',db.importBatches)};
 const relations=[
  {from:'tickets.related_ticket_ids[]',to:'tickets.ticket_id'},{from:'tickets.question_ids[]',to:'questions.question_id'},
  {from:'questions.ticket_id',to:'tickets.ticket_id'},{from:'questions.customer_id',to:'customers.id'},
  {from:'questions.category_id',to:'categories.id'},{from:'questions.task_id',to:'followups.id'},
  {from:'followups.questionId',to:'questions.question_id'},{from:'questions.source_call_id',to:'calls.id'},
  {from:'questions.source_message_id',to:'communications.source_message_id'},
  {from:'tickets.customer_id',to:'customers.id'},{from:'tickets.category_id',to:'categories.id'},{from:'categories.parentId',to:'categories.id'},{from:'communications.ticket_id',to:'tickets.ticket_id'},{from:'serviceRequests.ticketId',to:'tickets.ticket_id'},{from:'returns.requestId',to:'serviceRequests.id'},{from:'returnWaivers.returnId',to:'returns.id'},{from:'refunds.ticketId',to:'tickets.ticket_id'},{from:'followups.ticketId',to:'tickets.ticket_id'},{from:'aiDrafts.ticketId',to:'tickets.ticket_id'},{from:'calls.ticketId',to:'tickets.ticket_id'},{from:'users.roles[]',to:'roles.id'}];
 return {metadata:{schemaVersion:1,questionPolicy:'One row per recorded question. Null ticket totals indicate missing question coverage. Ticket and contact counts use distinct IDs. Status is current at export.',exportedAt:at,exportedBy:{id:actor.id,name:actor.name},purpose:'Controlled demonstration review data',simulation:true,liveConnections:false,restorableBackup:false,includes:'Current demonstration records and retained business history; text entered during review may be included.',excludes:['Test tickets and their linked operational records','Credentials, API keys, tokens, sessions and reset material','Raw provider payloads and file binaries','Transient UI state, download URLs and unrecognised fields'],taxonomyPolicy:'Current mapping plus recorded snapshots; legacy snapshots are explicitly labelled.'},manifest:Object.entries(datasets).map(([name,rows])=>({dataset:name,rows:rows.length})),relations,datasets};
}

