"""Runs handlers that live inside the approved portal.js, which has no exports.

The handler text is cut out of the untouched file at test time and given the same helpers the page
gives it, so the comparison is against the approved code itself, not a copy of it.
"""
from pathlib import Path

PORTAL = (Path(__file__).resolve().parents[2] / "app/dist/portal.js").read_text(encoding="utf8")


def cut(start, end):
    a = PORTAL.index(start)
    return PORTAL[a:PORTAL.index(end, a)]


HELPERS = """
const log=(t,type,text)=>{t.events.push({at:now(),recordedAt:now(),actorId:actor,actor:person(),type,text});t.lastEditor=person();t.version++;};
const writable=(grant,t,options)=>requireAction(db,user(),grant,t,options);
const userHas=(u,g)=>u?.roles.some(id=>db.roles.find(r=>r.id===id)?.grants.includes(g));
const approvers=t=>db.users.filter(u=>u.status==='Active'&&userHas(u,'read')&&managerMayDecide(u,t));
const cleanOrder=value=>String(value||'').replace(/[\\u200b-\\u200f\\u202a-\\u202e\\u2060-\\u206f\\ufeff]/g,'').trim();
const callLabel=()=>db.masters['Query Channels'].find(x=>x.id==='QUE-3'&&x.active&&!x.deleted)?.name||'';
const questionUI={logged:(t,qs)=>log(t,'Questions recorded',qs.map(q=>q.id+' · '+q.category+' · '+(q.immediate?'Answered immediately':'Follow-up '+q.taskId)).join(' | '))};
class FormData{constructor(f){this.f=f;}*[Symbol.iterator](){yield* Object.entries(this.f.values);}getAll(k){return [this.f.values[k]].flat().filter(x=>x!==undefined);}}
globalThis.FormData=FormData;
"""


def handler(setup, body):
    """`now` and `user` are values in the runner and functions in the page. Overdue marks and summaries are brought up to date at the end."""
    return "return ((USER,NOW)=>{const now=()=>NOW,user=()=>USER,actor=USER.id,person=()=>USER.name;" + HELPERS + setup + body + "})(user,now);"


SWEEP = "flow.check();flow.sync();"
SAVE = cut("const v={...newDraft},q=db.masters['Query Types']", "newDraft={};intakeReturn=false;focus='';if(e.submitter")
SAVE = SAVE.replace("let fail=message=>$('#new-error').textContent=message;", "const fail=message=>{throw Error(message);};").replace("return fail(error.message)", "throw error")
NEW_QUERY = handler("""const c=db.customers.find(x=>x.id===input.customerId);let newDraft={brand:BRAND,...input.form,customerId:c.id,boundId:c.id},saving=false;
const f={values:input.proof||{}},questionEditor={forSave:()=>structuredClone(input.rows)};
const currentChannel=()=>({channel:newDraft.channel,channelId:db.masters['Query Channels'].find(x=>x.active&&x.name===newDraft.channel)?.id});""", SAVE + SWEEP + "return t.id;")

# ---- ticket page (M06). The approved functions run whole; only the page around them is replaced.
STUBS = """
if(!db.drafts)db.drafts={};let FORM=null,MODE='open',claimSnapshot=null,newDraft={},intakeReturn=false,focus='';
const esc=x=>String(x??''),blank=()=>'',btn=blank,sel=blank,area=blank,field=blank,card=blank,table=blank,opt=blank,badge=blank,modal=blank,close=()=>{},navigate=()=>{},ownerOptions=blank,intakeOptions=blank,bindEarlierProof=()=>{};
const stop=m=>{throw Error((MODE==='open'?'OPEN: ':'')+m);},denied=m=>stop(m),toast=m=>{if(MODE==='open')stop(m);};
const formModal=(title,body,label,save)=>{FORM=save;},ticket=id=>db.tickets.find(t=>t.id===id),customer=id=>db.customers.find(c=>c.id===id);
const can=g=>user().status==='Active'&&userHas(user(),g),authority=t=>can('read')&&managerMayDecide(user(),t),ownsWork=t=>!!t.workerId&&t.workerId===actor;
const active=t=>!['Resolved','Closed'].includes(t.status),inScope=t=>userInScope(user(),t),eligibleUsers=(g,t)=>db.users.filter(u=>eligibleUser(db,u,g,t));
const future=(h=24)=>new Date(Date.parse(now())+h*3600000).toISOString(),local=d=>new Date(new Date(d).getTime()+19800000).toISOString().slice(0,16);
const required=(v,m)=>{if(!String(v||'').trim())throw Error(m);return String(v).trim();};
const staffLabel=(id,name)=>db.users.find(u=>u.id===id)?.name||name||'';
const fmt=d=>d?new Intl.DateTimeFormat('en-IN',{day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Kolkata'}).format(new Date(/(Z|[+-]\\\\d{2}:\\\\d{2})$/.test(d)?d:d+'+05:30'))+' IST':'Not recorded';
const render=()=>{pauseReopenedReviews(db,now());flow.check();flow.sync();};
const box=()=>({value:'',hidden:true,dataset:{},style:{},elements:new Proxy({},{get:()=>({})}),querySelectorAll:()=>[],addEventListener(){},replaceChildren(){}});
const EL=new Proxy({},{get:(o,k)=>o[k]??=box()}),$=s=>EL[s],element=$,document={querySelector:$,getElementById:id=>EL['#'+id]};
const SAVE=(values,form)=>{MODE='save';return FORM(values,form||{values});};
const showHandover=()=>{throw Error('HANDOVER');};
"""
STUBS = STUBS.replace("\\\\d", "\\d")


def page(functions, body):
    """Everything a failed save changed is put back, as a refused transaction does."""
    return handler(STUBS + functions, "const BEFORE=structuredClone(db);try{" + body + "render();return null;}catch(error){for(const k of Object.keys(db))delete db[k];Object.assign(db,BEFORE);throw error;}finally{db.drafts={};}")


def opened(functions, call, values="input.values", form=""):
    return page(functions, call + ";if(!FORM)stop('No form');SAVE(structuredClone(" + values + ")" + (("," + form) if form else "") + ");")


STATUS = opened(cut("function statusChange(id){", "function followReturn"), "statusChange(input.id)")
ASSIGN = opened(cut("function validateDue", "\n") + "\n" + cut("function assignTicket(id){", "\nfunction openTaskSource"), "assignTicket(input.id)")
CLASSIFY = opened("const questionUIOpen=0;" + cut("function classifyTicket(id){", "\nimport {triageUI}"), "classifyTicket(input.id)")
ADD_FOLLOWUP = opened(cut("function validateDue", "\n") + "\n" + cut("function addFollowup(id){", "\nfunction managerEscalations"), "addFollowup(input.id)")
CHANGE_TASK = opened(cut("function mayManageTask", "\n") + "\n" + cut("function editTask(id){", "\nfunction addFollowup"), "editTask(input.task)")
COMPLETE_TASK = opened(cut("function completeFollowup(id){", "\nconst questionUI"), "completeFollowup(input.task)")
HANDOVER = page(cut("function updateHandover(", "\nfunction showHandover"), """const t=ticket(input.id);
if(input.action==='Supervisor transfer'){changeHandover(t.id,input.action);if(!FORM)stop('No form');SAVE({reason:input.reason,successorId:input.successorId});}else{MODE='save';updateHandover(t,input.action,t.version);}""")
_CLAIM = cut("case 'claim':{", "case 'classify-ticket'").replace("return action('claim-confirm',arg)", "return act('claim-confirm',arg)").replace("changeHandover(arg,'Request')", "showHandover()")
CLAIM = page("function act(a,arg){switch(a){" + _CLAIM.replace("return render();", "MODE='done';return render();") + "}}", "act('claim',input.id);")
_NOTE = cut("const version=t.version;$('#note-form').onsubmit=e=>{", "\n}\n")
_NOTICE = cut("function noticeLabel(task){", "\n const t=ticket(focus)")
NOTE = page(_NOTICE, """const t=ticket(input.id),v=input.values;MODE='save';
Object.defineProperty(EL['#note-error'],'textContent',{set(m){throw Error(m);}});
EL['#note-kind'].value=v.kind;EL['#note-text'].value=v.text;EL['#note-time'].value=v.at;EL['#linked-task'].value=v.taskId||'';EL['#remedy-request'].value=v.requestId||'';EL['#remedy-refund'].value=v.refundTreatment||'';
EL['#sent-confirm'].checked=!!v.confirmed;EL['#history-fields'].hidden=!v.earlier;EL['#earlier-reason'].value=v.historicalReason||'';EL['#earlier-reference'].value=v.historicalReference||'';
if(v.correctedFrom)EL['#note-time'].dataset.correctedFrom=v.correctedFrom+'+05:30';
""" + _NOTE + "\n$('#note-form').onsubmit({preventDefault(){}});")
QUESTIONS = (Path(__file__).resolve().parents[2] / "app/dist/question-workspace.js").read_text(encoding="utf8")
_WORK = QUESTIONS[QUESTIONS.index(" function summary(t){"):QUESTIONS.index(" function panel(t){")] + QUESTIONS[QUESTIONS.index(" function openQuestions("):QUESTIONS.index(" return {panel,openQuestions")]
_WORK = "const ctx={area,field,sel,local,now},options=()=>({}),proofPanel=()=>'',showProof=()=>{};" + _WORK.replace("createQuestionEditor(", "((o)=>({read:()=>[],forSave:()=>structuredClone(input.rows)}))(")
ADD_QUESTIONS = opened(_WORK.replace("element('edit-form')", "{values:input.proof||{}}"), "openQuestions(input.id,'',input.messageId||'')", "{}")
ANSWER_SEVERAL = opened(_WORK, "answerSeveral(input.id)", "input.values", "{values:{...(input.proof||{}),question:input.questions}}")

# ---- follow-up list and reminders (M08)
_LISTS = (cut("const isOverdue=", "\n") + "\n" + cut("function mayManageTask", "\n") + "\n" + cut("function managerEscalations", "function reminderLabel") + cut("function reportScope", "\nfunction followupInsights")
          + "\n" + cut("function matchingTasks", "\n"))
TASK_LIST = handler("const can=g=>user().status==='Active'&&userHas(user(),g),ticket=id=>db.tickets.find(t=>t.id===id),inScope=t=>userInScope(user(),t);"
                    "let {view:taskView,q:taskSearch,owner:taskOwnerFilter,source:taskSourceFilter,by:reportOwner,kind:reportSource,from,to}=input;const insights={from,to};" + _LISTS, "return matchingTasks().map(t=>t.id);")
REMINDERS = handler("const can=g=>user().status==='Active'&&userHas(user(),g),ticket=id=>db.tickets.find(t=>t.id===id),inScope=t=>userInScope(user(),t);let insights={},reportOwner='All',reportSource='All',taskView='Open',taskSearch='',taskOwnerFilter='All',taskSourceFilter='All';" + _LISTS,
                    cut("const tasks=flow.reminders(actor);\n for", "\n modal('My reminders") + ";return {rows:tasks.map(t=>t.id),team:managerEscalations().map(t=>t.id)};")

# ---- my work (M01)
MY_WORK = handler("const active=t=>!['Resolved','Closed'].includes(t.status),tab='Tickets assigned to me';" + cut("const isOverdue=", "\n") + "\n" + cut("const open=db.tickets.filter(t=>!t.test&&active(t))", "\n const tile=")
                  + "\n" + cut("const rows=db.tickets.filter(t=>t.workNotice", "\n").replace("const rows", "const noticed"),
                  "const ids=x=>x.map(t=>t.id);return {open:ids(open),own:ids(rows),notices:ids(noticed),tasks:{Mine:ids(mine),Overdue:ids(overdue),Decisions:ids(decisions),Rejected:ids(rejected)}};")

# ---- email inbox (M02). The module functions run whole, with the page's own sweep afterwards.
MAIL = page("", "MODE='save';({receive:()=>receiveEmail(db,input.values,user(),now()),read:()=>markEmailReviewed(db,input.id,user(),input.values,now()),queue:()=>queueReply(db,input.id,user(),input.values,now()),"
            "result:()=>simulateReplyResult(db,input.item,user(),input.result,now()),other:()=>recordAlternativeContact(db,input.id,user(),input.values,now()),topic:()=>linkExistingTopic(db,input.id,user(),input.values,now()),"
            "courtesy:()=>recordCourtesy(db,input.id,user(),input.values,now()),flag:()=>flagEmailConcern(db,input.id,user(),input.values,now()),decide:()=>reviewEmailConcern(db,input.id,user(),input.values,now()),"
            "outside:()=>recordOutsideReply(db,input.id,user(),input.values,now()),ack:()=>acknowledgeMarket(db,ticket(input.id),user(),now()),routes:()=>checkRoutes(db,now())})[input.call]();")

# ---- calls (M03)
CALL = page("", "MODE='save';const v=input.values;({setup:()=>configureCloudTalk(db,user(),v,now()),start:()=>startOutboundCall(db,input.id,user(),v,now()),event:()=>simulateCallEvent(db,input.id,user(),v,now()),"
                "incoming:()=>receiveIncomingCall(db,user(),v,now()),link:()=>linkCallToTicket(db,input.id,user(),v,now()),wrap:()=>recordCallDisposition(db,input.id,user(),v,now()),correct:()=>correctWrongNumber(db,input.id,user(),v,now()),"
                "follow:()=>completeCallFollowup(db,input.id,user(),v,now())})[input.call]();")
CALL_QUESTIONS = opened(_WORK, "openQuestions(input.id,input.callId)", "input.values||{}", "{}")
UNRELATED = opened("function act(a,arg){switch(a){" + cut("case 'call-unrelated':{", " case 'questions-open'") + "}}", "act('call-unrelated',input.id)")

# ---- service requests and return waivers (M07). Changes made before a refusal stay, as they do on the page.
_LINES = "const all=()=>[],lineSummary=blank;"
_SERVICE = (_LINES + cut("function validateDue", "\n") + "\n" + cut("function nextServiceRevision", "function latestCommitment") + "const latestCommitment=blank,roleNames=u=>u.roles.map(id=>db.roles.find(r=>r.id===id)?.name).filter(Boolean).join(' + ');"
            + cut("function preferredOwner", "\n") + "\n" + cut("function csOwner", "\n") + "\n" + cut("function transitionTask", "\nfunction decisionBadges") + "\n" + cut("function syncReturnWork", "\nfunction openReturn") + "\n")
_REQUEST = (cut("function requestService(id,previous){", "\n if(prior.length){\n  const explain") + "}").replace("'LINE-'+(++db.next)", "'LINE-0'").replace(" formModal(previous?", " Object.assign(draft,structuredClone(input.draft));formModal(previous?", 1)
SUBMIT = opened(_SERVICE + _REQUEST, "requestService(input.id,db.requests.find(r=>r.id===input.previousId))")
ESCALATED = page(_SERVICE + cut("function releaseEscalatedRequests", "function nextServiceRevision"), "releaseEscalatedRequests();")
_DECIDE = cut("function saveDecision(id){", "\nfunction cancellation(id){").replace("return toast(", "return stop(").replace("return denied(", "return stop('OPEN: '+")
DECIDE = handler(STUBS + _SERVICE + _DECIDE, """MODE='save';const r=db.requests.find(x=>x.id===input.id);
const decisionDraft={expectedSnapshot:serviceDecisionSnapshot(r),reviewedBy:actor,...input.values};saveDecision(r.id);render();return null;""")
ANSWER_REQUEST = opened(_SERVICE + cut("function answerRequest(id){", "\n"), "answerRequest(input.id)")
_WAIVER = (_SERVICE + "const returnBalanceTable=blank,waiverSummary=blank,openReturn=()=>{};" + cut("function waiverContext(id)", "\n") + "\n" + cut("function requestWaiver(id){", "\nfunction waiverSummary").replace("reviewWaiver(w.id)", "null") + "\n"
           + cut("function waiverNextOwners", "\n") + "\n")
ASK_WAIVER = opened(_WAIVER, "requestWaiver(input.id)")
DECIDE_WAIVER = opened(_WAIVER + "" + cut("function reviewWaiver(id){", "\nfunction waiverNextOwners").replace("close();render();reviewWaiver(id);", "close();render();").replace("catch(e){$('#waiver-save-error').textContent=e.message;}", "catch(e){throw e;}"),
                       "reviewWaiver(input.id)").replace(");render();return null;", ");$('#waiver-save').onclick();render();return null;", 1)
ANSWER_WAIVER = opened(_WAIVER + cut("function answerWaiver(id){", "\nfunction withdrawWaiver").replace("reviewWaiver(id);", ""), "answerWaiver(input.id)")
WITHDRAW_WAIVER = opened(_WAIVER + cut("function withdrawWaiver(id){", "\nfunction syncReturnWork"), "withdrawWaiver(input.id)")
LINK_DUPLICATE = page("", "MODE='save';const t=ticket(input.id);assertServiceWorker(db,t,user(),t.version);const q=linkDuplicate(db,t,input.requestId,user(),now());log(t,'Linked replacement',q.id+' on '+q.ticketId+'. Existing decision and quantity retained.');")

# ---- returns, receipts, parcels, shipments and cancellations (M09)
_LOGISTICS = (_SERVICE + "const returnBalanceTable=blank,waiverSummary=blank,openReturn=()=>stop('OPEN');" + cut("function warehouseClock(", "\nfunction dateChecksPanel") + "\n"
              + cut("function finishReceipt(", "\nfunction reviewReceiptDate") + "\n" + cut("function reviewReceiptDate(", "\nfunction receipt(id){") + "\n" + cut("function receipt(id){", "\nfunction dispatch(id){") + "\n"
              + cut("function dispatch(id){", "\nfunction refundTask") + "\n" + cut("function registerRma(id){", "\n") + "\n" + cut("function followReturn(id){", "\nfunction help") + "\n" + cut("function cancellation(id){", "\nfunction logisticsPage") + "\n")
REGISTER_RMA = opened(_LOGISTICS, "registerRma(input.id)")
RECEIPT = opened(_LOGISTICS, "receipt(input.id)")
REVIEW_DATE = opened(_LOGISTICS, "reviewReceiptDate(input.id)")
FOLLOW_RETURN = opened(_LOGISTICS, "followReturn(input.id)")
CANCELLATION = opened(_LOGISTICS, "cancellation(input.id)")
DISPATCH = handler(STUBS + _LOGISTICS, "dispatch(input.id);if(!FORM)stop('No form');SAVE(structuredClone(input.values));render();return null;")
_PARCELS = "function act(a,arg){switch(a){" + cut("case 'parcel-match':{", "\n case 'unmatched':") + "\n" + cut("case 'unmatched':return", "\n case 'intake-select'").replace("unshift({at:now(),actor:person()", "unshift({at:now(),actorId:actor,actor:person()") + "}}"
MATCH_PARCEL = opened(_LOGISTICS + _PARCELS, "act('parcel-match',input.id)")
RECORD_PARCEL = opened(_LOGISTICS + _PARCELS, "act('unmatched')")

# ---- refunds and disputes (M09)
_FINANCE = (_SERVICE + "const financePanel=blank,stats=blank,refund=()=>{},dispute=()=>{};let tab='',page='';" + cut("function refundTask(r,reason){", "\nfunction financePanel") + "\n" + cut("function financeCredit(id){", "\nfunction financeRouteFields") + "\nconst financeRouteFields=()=>{};\n"
            + cut("function newRefund(", "\nfunction refund(id){") + "\n" + cut("function refundDecision(id){", "\nfunction newDispute") + "\n" + cut("function newDispute(", "\nlet insights=").replace("function dispute(id){", "function openDispute(id){") + "\n")
REFUND_REQUEST = opened(_FINANCE, "newRefund(input.id)")
REFUND_REVISE = opened(_FINANCE, "newRefund(db.refunds.find(x=>x.id===input.id).ticketId,input.id)")
REFUND_DECIDE = opened(_FINANCE, "refundDecision(input.id)")
REFUND_ANSWER = opened(_FINANCE, "refundAnswer(input.id)")
REFUND_SOURCE = opened(_FINANCE, "financeSource(input.id)")
REFUND_CREDIT = opened(_FINANCE, "financeCredit(input.id)")
REFUND_ATTEMPT = opened(_FINANCE, "refundAttempt(input.id,input.attempt||'')")
NEW_DISPUTE = opened(_FINANCE, "newDispute(input.id)")
UPDATE_DISPUTE = opened(_FINANCE, "openDispute(input.id)")
VERIFY_PAYMENT = page(_FINANCE, "const T=db.tasks.find(x=>x.id===input.id),K=ticket(T.ticketId);MODE='save';verifyPayment(db,input.id,user(),{...input.values,version:T.paymentReview.version,ticketVersion:K.version,confirmed:input.values.confirmed==='on'},now());")

# ---- connections, store lookup and links (M15)
CONNECT = page("", "MODE='save';const v=input.values;({link:()=>linkShopifyOrder(db,input.id,user(),v,now()),store:()=>refreshShopify(db,user(),input.id,v.outcome,now()),mailbox:()=>gmailSetupAction(db,user(),input.id,v,now()),"
               "provider:()=>configureAIProvider(db,user(),v,now()),check:()=>testAIProvider(db,user(),v,now()),settings:()=>saveAutomationSettings(db,user(),v,now()),receive:()=>receiveEmail(db,v,user(),now()),"
               "invalidate:()=>invalidateShopifyLink(db,ticket(input.id),user(),v.reason,now())})[input.call]();")

# ---- knowledge, reply drafts and suggested questions (M11)
KNOWLEDGE = page("", "MODE='save';const v=input.values;({save:()=>saveKnowledgeDraft(db,user(),v,now()),publish:()=>publishKnowledge(db,user(),input.id,v.baseVersion,now()),archive:()=>archiveKnowledge(db,user(),input.id,v.baseVersion,v.reason,now()),"
                 "draft:()=>generateAIDraft(db,input.id,user(),v,now()),review:()=>reviewAIDraft(db,input.id,user(),v,now()),use:()=>useAIDraft(db,input.id,user(),v,now()),human:()=>startHumanReply(db,input.id,user(),v,now()),"
                 "queue:()=>queueReply(db,input.id,user(),v,now()),settings:()=>saveAutomationSettings(db,user(),v,now())})[input.call]();")

# ---- review requests (M10)
REVIEWS = page("", "MODE='save';const v=input.values;({queue:()=>queueReview(db,input.id,user(),v,now()),result:()=>simulateReviewResult(db,input.id,user(),{...v,invitationId:input.id},now()),cancel:()=>cancelLocalReview(db,input.id,user(),now()),"
               "skip:()=>skipHeldReview(db,input.id,user(),now()),prefer:()=>recordReviewPreference(db,input.id,user(),v,now()),stop:()=>recordStopCheck(db,input.id,user(),v,now()),store:()=>refreshShopify(db,user(),input.id,v.outcome,now()),"
               "invalidate:()=>invalidateShopifyLink(db,ticket(input.id),user(),v.reason,now()),nothing:()=>{},task:()=>flow.revise(flow.get(input.id),v)})[input.call]();")

# ---- exports (M14). The page's own form and file functions run; only the file link and the dialog are replaced.
_FILES = ("let said='',page='exports';const esc=x=>String(x??''),blank=()=>'',btn=blank,modal=blank,render=()=>{},toast=m=>{said=m;},denied=m=>{said='Denied '+m;},fileLink=blank,exportFilters=new Map(),can=g=>user().status==='Active'&&userHas(user(),g),ticket=id=>db.tickets.find(t=>t.id===id);"
          + cut("function matches(t,q)", "\n") + "\n" + cut("function flatTickets(rows)", "\n") + "\n" + cut("function downloadRows(", "\nfunction releaseFile") + "\n" + cut("function taskExport(rows)", "\n") + "\n"
          + "const done=()=>{const e=db.exportHistory.shift(),log=db.adminLog.shift();return {said,log:log&&{action:log.action,text:log.text},file:e?{name:e.name,rows:e.rows,criteria:e.criteria,scopeLabel:e.scopeLabel,text:e.payload}:null};};db.adminLog=[];db.exportHistory=[];")
EXPORT = handler(_FILES, "const e={target:{values:{dataset:input.dataset,q:input.q,...(input.linked?{includeLinked:'on'}:{})}}};" + cut("let v=Object.fromEntries(new FormData(e.target)),rows=v.dataset==='Tickets'", "render();};}") + "return done();")
SAVE_ROWS = handler(_FILES, "downloadRows(input.name,input.rows,input.criteria,input.inFile,input.meta||{});return done();")
