// Contact chronology and service clocks. All timestamps supplied to this module
// are ISO instants. The demo's manual controls display the local IST minute.
export const HISTORY_REASONS=['Earlier email','Earlier phone call','Migration','Delayed evidence','Other verified history'];
const instant=at=>at?Date.parse(at):NaN;
const minute=at=>Math.floor(instant(at)/60000);
const minutes=(a,b)=>instant(b)>=instant(a)?Math.floor((instant(b)-instant(a))/60000):null;
export function predates(at,created){
 return minute(at)<minute(created);
}
export function validateManualActivity(t,{at,recordedAt,kind,historicalReason,historicalReference,allowHistory,correctedFrom,taskId}){
 const event=instant(at),entry=instant(recordedAt);
 if(!Number.isFinite(event)||!Number.isFinite(entry)||event>entry)throw Error('Select a valid occurrence time up to now (IST).');
 if(/^\d{4}-\d\d-\d\dT\d\d:\d\d\+05:30$/.test(at)&&new Date(event+19800000).toISOString().slice(0,16)!==at.slice(0,16))throw Error('Check the calendar date of this activity.');
 const detail={at,recordedAt};
 if(correctedFrom&&correctedFrom!==at&&Number.isFinite(instant(correctedFrom)))detail.correctedFrom=correctedFrom;
 if(!predates(at,t.created))return detail;
 if(!allowHistory||!HISTORY_REASONS.includes(historicalReason))throw Error('This activity predates the ticket. Correct the date or choose Record earlier contact and select a reason.');
 const ref=String(historicalReference||'').trim();
 if(ref.length<3||ref.length>250)throw Error('Enter an email, call or evidence reference (3 to 250 characters).');
 if(taskId||kind==='Remedy outcome confirmed')throw Error('Earlier evidence cannot complete a later task or remedy. Record it separately without selecting a task.');
 if(t.events?.some(e=>e.type===kind&&e.historicalReference===ref&&instant(e.at)===event))throw Error('This earlier contact is already recorded. Check Conversation & activity.');
 return {...detail,historicalReason,historicalReference:ref};
}
// Only earlier records need a second decision. Reset controls after every
// timestamp change so an old confirmation cannot be applied to a different event.
export function bindHistory(t,{field,sel,local,now,$}){
 const time=$('#note-time'),box=$('#earlier-warning');
 let priorTime='';
 function change(){
  const value=time.value+'+05:30',earlier=predates(value,t.created);
  if(priorTime===time.value)return;
  priorTime=time.value;
  box.hidden=!earlier;
  if(!earlier){box.innerHTML='';return;}
  time.dataset.correctedFrom=value;
  box.innerHTML='<strong>This time is before the ticket was created.</strong><p>Check the date or record a genuine earlier contact. The case deadline stays unchanged.</p>'+
    '<div class="actions"><button type="button" id="fix-activity-time">Correct date</button><button type="button" id="keep-activity-time">Record earlier contact</button></div>'+
    '<div id="history-fields" hidden>'+sel('Reason for earlier activity','earlier-reason',['Select reason',...HISTORY_REASONS])+
    field('Message, call or evidence reference','earlier-reference','','text','maxlength="250"')+'</div>';
  $('#fix-activity-time').onclick=()=>{time.value=local(now());change();time.focus();};
  $('#keep-activity-time').onclick=()=>{$('#history-fields').hidden=false;$('#earlier-reason').focus();};
 }
 time.addEventListener('input',change);time.addEventListener('change',change);change();
}
// Outside replies already supply a channel and reference. Ask for a reason
// only if that evidence belongs to a time before this case was logged.
export function bindEarlierProof(t,form,fieldName,now){
 const input=form?.querySelector?.('[name="'+fieldName+'"]');
 if(!input)return;
 const panel=input.ownerDocument.createElement('div');
 panel.className='wide callout warn';panel.setAttribute('role','status');panel.hidden=true;
 input.parentElement.after(panel);
 let prior;
 const update=()=>{
  if(prior===input.value&&t.created)return;
  const earlier=predates(input.value+'+05:30',t.created||now());
  if(prior===input.value&&panel.hidden===!earlier)return;
  prior=input.value;
  panel.hidden=!earlier;
  panel.innerHTML='';
  if(panel.hidden)return;
  panel.innerHTML='<strong>Reply time is earlier than this ticket.</strong> Check the date and use the actual reply reference.'+
   '<div class="actions"><button type="button">Correct date</button><button type="button">Record earlier contact</button></div>'+
   '<label hidden>Reason for earlier reply<select name="historicalReason"><option value="">Select reason</option>'+
   HISTORY_REASONS.map(r=>'<option>'+r+'</option>').join('')+'</select></label>';
  const [reset,keep]=panel.querySelectorAll('button');
  reset.onclick=()=>{input.value=new Date(Date.parse(now())+19800000).toISOString().slice(0,16);update();input.focus();};
  keep.onclick=()=>{panel.querySelector('label').hidden=false;panel.querySelector('select').focus();};
 };
 input.addEventListener('input',update);input.addEventListener('change',update);
 input.form?.addEventListener('submit',update,{capture:true});
 update();
}
export function historicalProof(t,input,proof,kind){
 const detail=validateManualActivity(t,{at:proof.at,recordedAt:proof.recordedAt,kind,
  allowHistory:!!input.historicalReason,historicalReason:input.historicalReason,historicalReference:proof.reference});
 return {...proof,...detail};
}
export function checkAnswerTime(proof,questions){
 if(proof&&(!Number.isFinite(instant(proof.at))||questions.some(q=>predates(proof.at,q.createdAt))))throw Error('This reply predates a selected question. Check the time or record it as earlier activity without completing later work.');
 return proof;
}
export function caseTiming(t={}){
 const recorded=t.recorded||t.created,entry=minutes(t.received,recorded);
 const resolved=minutes(recorded,t.resolvedAt)!==null;
 const trusted=entry!==null&&!String(t.slaBasis||'').startsWith('Receipt unavailable');
 return {
  ticket_entry_minutes:trusted?entry:null,
  customer_wait_minutes:trusted&&resolved?minutes(t.received,t.resolvedAt):null,
  resolution_delay_minutes:resolved&&Number.isFinite(instant(t.resolutionDue))?Math.max(0,Math.floor((instant(t.resolvedAt)-instant(t.resolutionDue))/60000)):null
 };
}
export function commitmentTiming(task,t){
 return {...caseTiming(t),case_due:task?.caseDueAt||t?.resolutionDue||'',question_due:task?.questionDueAt||'',recovery_due:task?.recoveryDueAt||'',
  followup_compliance:!task||task.coverage!=='complete'?'Unverified':task.firstMissedAt?'Missed':task.status==='completed'?'On time':task.status==='cancelled'?'Cancelled':'Open'};
}
export function missedSummary(tasks,tickets){
 const map=new Map(tickets.map(t=>[t.id,t]));
 const cases=[...new Set(tasks.map(t=>t.ticketId).filter(id=>map.has(id)))].map(id=>caseTiming(map.get(id)));
 const metric=key=>{
  const values=cases.map(t=>t[key]).filter(Number.isFinite);
  return values.length?Math.round(values.reduce((a,b)=>a+b,0)/values.length)+' min ('+values.length+'/'+cases.length+')':'No valid times (0/'+cases.length+')';
 };
 return {entry:metric('ticket_entry_minutes'),wait:metric('customer_wait_minutes'),delay:metric('resolution_delay_minutes'),missed:tasks.filter(t=>t.firstMissedAt).length};
}
