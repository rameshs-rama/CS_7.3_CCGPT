import {shiftReportDate,reportDateRange} from './category-analytics.js?v=v74-20261229-md1';
import {exactTicket,questionScope,questionAnalytics,questionMetrics,questionSummaryRows,questionRankingRows,questionToday} from './question-analytics.js?v=v74-20261229-md1';

// Validate against the same current parent mapping that drives both selectors.
export function refreshCategoryScope(db,f){
 const nodes=db.categoryNodes||[],allowed=n=>!f.queryTypeId||n.queryTypeId===f.queryTypeId;
 const parentChanged=f.parentId&&f.parentId!=='unclassified'&&!nodes.some(n=>n.id===f.parentId&&!n.parentId&&allowed(n));
 const childChanged=f.childId&&!nodes.some(n=>n.id===f.childId&&n.parentId&&(!f.parentId||n.parentId===f.parentId)&&allowed(n));
 if(!parentChanged&&!childChanged)return '';
 if(parentChanged)f.parentId='';
 f.categoryId='';f.childId='';f.drill=null;f.page=1;
 return '<div class="callout warn" role="status">The category list changed. We cleared the previous '+(parentChanged?'category':'child category')+' filter. Check the selection before downloading.</div>';
}
function applyPending(ctx,f){
 const root=ctx.root||document,form=root.querySelector('#voc-dates');
 if(!form)return true;
 const from=root.querySelector('#voc-from').value,to=root.querySelector('#voc-to').value,q=root.querySelector('#voc-search').value;
 const includeLinked=!!(exactTicket(ctx.db,q)&&root.querySelector('#voc-links')?.checked);
 if(f.from===from&&f.to===to&&(f.q||'')===q.trim()&&includeLinked===!!f.includeLinked)return true;
 try{
  reportDateRange(from,to);
  if(to>questionToday(ctx.now()))throw Error('Choose a date on or before today.');
  f.includeLinked=includeLinked;
  Object.assign(f,{from,to,q:q.trim(),customDates:true,drill:null,page:1});return true;
 }catch(error){root.querySelector('#voc-error').textContent=error.message;return false;}
}
export function insightViews(view){
 return `<div class="toolbar"><div class="tabs" role="group" aria-label="Voice of the Customer reports">${['tickets','questions'].map(id=>`<button type="button" class="tab ${view===id?'active':''}" data-insight-view="${id}" aria-pressed="${view===id}">${id==='tickets'?'Tickets':'Questions'}</button>`).join('')}</div><span class="meta">${view==='tickets'?'One primary category per ticket':'Each question counts, including immediate answers'}</span></div>`;
}
export function bindInsightViews(ctx){
 const root=ctx.root||document;
 root.querySelectorAll('[data-insight-view]').forEach(el=>el.onclick=()=>{
  const a=ctx.state,next=el.dataset.insightView;
  if((a.view||'tickets')===next)return;
  const q=a.questionReport??={};
  if(next==='tickets'&&!applyPending(ctx,q))return;
  const [source,target]=next==='questions'?[a,q]:[q,a];
  for(const name of ['country','channel','queryTypeId','parentId','childId','productId']){
   target[name]=['All countries','unclassified'].includes(source[name])?'':source[name]||'';
  }
  const window=source.drill&&source.drillPeriod;
  if(window||source.customDates||source.appliedPeriod){
   const range=window||source;
   Object.assign(target,{from:range.from,to:range.to,customDates:true,appliedPeriod:true});
  }
  else if(target.customDates||target.appliedPeriod){delete target.appliedPeriod;delete target.customDates;target.from=shiftReportDate(questionToday(ctx.now()),next==='questions'?-29:-30);target.to=shiftReportDate(questionToday(ctx.now()),next==='questions'?0:-1);}
  q.unclassifiedNotice=next==='questions'&&a.parentId==='unclassified';
  a.incompatible=next==='tickets'&&(q.status||q.q)?'Question search and answer status apply in Questions only.':'';
  a.categoryId='';q.drill=null;q.drillPeriod=null;q.page=1;
  a.view=next;
  ctx.render();
 });
}
const numberLabel=(value,unit)=>value+' '+unit+(value===1?'':'s');
function periodLabel(from,to){
 const fmt=date=>new Date(date+'T12:00:00Z').toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric',timeZone:'Asia/Kolkata'});
 return from===to?fmt(from):fmt(from)+' – '+fmt(to);
}
function filterPanel(ctx,f,today){
 const {db,esc}=ctx;
 const types=db.masters['Query Types'],nodes=db.categoryNodes||[];
 const name=id=>types.find(type=>type.id===id)?.name||'Unknown';
 const parents=nodes.filter(n=>!n.parentId&&(!f.queryTypeId||n.queryTypeId===f.queryTypeId));
 const children=nodes.filter(n=>n.parentId&&(!f.parentId||n.parentId===f.parentId)&&(!f.queryTypeId||n.queryTypeId===f.queryTypeId));
 const active=[];
 function picker(key,label,items,all){
  const item=items.find(x=>x.id===f[key]);
  if(item)active.push(item.name);
  return `<div><label for="voc-${key}">${label}</label><select name="${key}" id="voc-${key}" data-voc-filter="${key}"><option value="">${all}</option>${items.map(x=>`<option value="${esc(x.id)}" ${x.id===f[key]?'selected':''}>${esc(x.name)}${x.active===false?' (archived)':''}</option>`).join('')}</select></div>`;
 }
 const byName=items=>items.map(x=>({...x,id:x.name}));
 const fields=[
  picker('queryTypeId','Query type',types,'All types'),
  picker('parentId','Main category',parents.map(n=>({...n,name:name(n.queryTypeId)+' > '+n.name})),'All main categories'),
  picker('childId','Child category',children.map(n=>({...n,name:[name(n.queryTypeId),nodes.find(p=>p.id===n.parentId)?.name,n.name].filter(Boolean).join(' > ')})),'All child categories'),
  picker('productId','Product',db.masters.Products,'All products'),
  picker('channel','Channel',byName(db.masters['Query Channels']),'All channels'),
  picker('country','Country',byName(db.masters.Countries),'All countries'),
  picker('status','Answer status',[{id:'Answered',name:'All answered'},{id:'Immediate',name:'Answered immediately'},{id:'Later',name:'Answered later'},{id:'Follow-up',name:'Follow-up pending'}],'All statuses')
 ].join('');
 return `<div class="voc-controls">
 <form id="voc-dates" class="voc-fields">
 <div><label for="voc-from">From (IST)</label><input id="voc-from" name="from" type="date" value="${esc(f.from)}" max="${today}" required></div>
 <div><label for="voc-to">To (IST)</label><input id="voc-to" name="to" type="date" value="${esc(f.to)}" max="${today}" required></div>
 <div class="voc-search"><label for="voc-search">Search questions</label><input id="voc-search" name="q" type="search" value="${esc(f.q||'')}" placeholder="Topic, ticket, email, phone, order…"></div>
 <div id="voc-related" ${exactTicket(db,f.q)?'':'hidden'}><label class="check"><input id="voc-links" type="checkbox" ${f.includeLinked?'checked':''}> Include linked tickets</label></div>
 <button class="primary" type="submit">Apply</button><button type="button" id="voc-clear">Reset</button></form>
 <div id="voc-error" role="alert" class="danger"></div>
 <details id="voc-filters" ${f.expanded?'open':''}><summary><strong>Filters</strong> · ${esc(active.length?active.join(' · '):'All categories, products, channels, countries and statuses')}</summary>
 <div class="voc-attributes spaced">${fields}</div></details></div>`;
}
function bindFilters(ctx,f,today,reset){
 const root=ctx.root||document;
 const details=root.querySelector('#voc-filters');
 details.ontoggle=()=>f.expanded=details.open;
 const search=root.querySelector('#voc-search'),box=root.querySelector('#voc-links'),related=root.querySelector('#voc-related');
 search.oninput=()=>{if(box)box.checked=false;if(related)related.hidden=!exactTicket(ctx.db,search.value);};
 root.querySelector('#voc-clear').onclick=()=>{ctx.state.questionReport=null;ctx.render();};
 root.querySelector('#voc-dates').onsubmit=e=>{
  e.preventDefault();
  const {from,to,q}=Object.fromEntries(new FormData(e.target));
  try{
   reportDateRange(from,to);
   if(to>today)throw Error('Choose a date on or before today.');
   Object.assign(f,{from,to,q:q.trim(),includeLinked:!!(exactTicket(ctx.db,q)&&box?.checked),customDates:true});
   reset();
  }catch(error){root.querySelector('#voc-error').textContent=error.message;}
 };
 root.querySelectorAll('[data-voc-filter]').forEach(el=>el.onchange=()=>{
  const from=root.querySelector('#voc-from').value,to=root.querySelector('#voc-to').value;
  try{
   reportDateRange(from,to);if(to>today)throw Error('Choose a date on or before today.');
  }catch(error){root.querySelector('#voc-error').textContent=error.message;el.value=f[el.dataset.vocFilter]||'';return;}
  if(f.from!==from||f.to!==to)Object.assign(f,{from,to,customDates:true});
  f.q=root.querySelector('#voc-search').value.trim();
  f.includeLinked=!!(exactTicket(ctx.db,f.q)&&box?.checked);
  const key=el.dataset.vocFilter;
  f[key]=el.value;f.expanded=true;
  if(key==='queryTypeId')f.parentId='';
  if(key==='queryTypeId'||key==='parentId')f.childId='';
  reset();
 });
}
function dataTable(ctx,rows,page,at){
 const {esc}=ctx,limit=10,pages=Math.max(1,Math.ceil(rows.length/limit)),current=Math.min(page||1,pages);
 const when=value=>Number.isFinite(Date.parse(value))?new Date(value).toLocaleString('en-IN',{timeZone:'Asia/Kolkata',day:'numeric',month:'short',year:'numeric',hour:'numeric',minute:'2-digit'}):'—';
 const body=rows.slice((current-1)*limit,current*limit).map(r=>{
  const answered=r.status==='Answered',late=!answered&&Date.parse(r.due_at)<Date.parse(at);
  const label=answered?(r.immediate?'Immediate':'Answered later'):(late?'Overdue':'Follow-up');
  const reference=r.question_text?`<div class="voc-text">${esc(r.question_text)}</div>`:'';
  return `<tr>
   <td><button type="button" class="link-button" data-voc-ticket="${esc(r.ticket_id)}">${esc(r.ticket_id)}</button><span class="sub">${esc(r.question_id)}</span><span class="sub">${when(r.created_at)}</span></td>
   <td><strong>${esc(r.current_category_path)}</strong>${reference}<span class="sub">${esc(r.product_names.join(' · '))}</span></td>
   <td>${esc(r.channel)}<span class="sub">${esc(r.country)}</span></td>
   <td><span class="badge ${answered?'green':late?'red':'amber'}">${label}</span><span class="sub">${esc(answered?r.answered_by:r.owner)}</span><span class="sub">${answered?'':'Due '}${when(answered?r.answered_at:r.due_at)}</span></td></tr>`;
 }).join('');
 return `<div class="table-wrap"><table><thead><tr><th>Ticket · IST</th><th>Question and products</th><th>Channel</th><th>Answer · IST</th></tr></thead><tbody>${body}</tbody></table></div>`+
  (pages>1?`<div class="table-footer"><button class="small" type="button" data-voc-page="${current-1}" ${current===1?'disabled':''}>Previous</button><span>Page ${current} of ${pages} · ${rows.length} questions</span><button type="button" class="small" data-voc-page="${current+1}" ${current===pages?'disabled':''}>Next</button></div>`:'');
}

function ranks(ctx,groups,onGroup,unit='tickets',empty='No matching questions.'){
 const max=groups[0]?.count||1;
 return groups.slice(0,10).map((g,i)=>{
  const label=unit==='conversations'?g.name.split(' + ').map(x=>x.split(' > ').at(-1)).join(' + '):g.name;
  return `<div class="rank"><span class="rank-num">${i+1}</span><div>
  <button type="button" class="link-button" data-voc-group="${onGroup(g)}" title="${ctx.esc(g.name)}" aria-label="${ctx.esc(g.name)} · ${numberLabel(g.count,unit.slice(0,-1))}">${ctx.esc(label)}</button>
  <div class="progress"><span style="width:${100*g.count/max}%"></span></div>
  <span class="meta">${g.rows.length} ${g.rows.length===1?'question':'questions'} · ${g.count} ${g.count===1?unit.slice(0,-1):unit}</span></div>
  <strong>${g.count}</strong></div>`;
 }).join('')||`<p class="meta">${empty}</p>`;
}
function charts(ctx,f,report,drills,exportButton){
 const {card}=ctx;
 const modes=['Topics','Products','Asked together','7 / 30 / 60 days'];
 const mode=f.mode||modes[0];
 const tabs=`<div class="toolbar"><div class="tabs" role="group" aria-label="Question breakdown">${modes.map(m=>`<button type="button" class="tab ${m===mode?'active':''}" data-voc-mode="${m}" aria-pressed="${m===mode}">${m}</button>`).join('')}</div><span class="meta">Select a result to see its questions</span></div>`;
 const r=report.range;
 function groupCard(title,items,unit='tickets',empty,period=r){
  const drill=g=>drills.push({...g,period,key:JSON.stringify([title,g.id,period.from,period.to])})-1;
  return card(title,ranks(ctx,items,drill,unit,empty));
 }
 if(mode===modes[3]){
  const kind=f.kind||'enquiries',choices=['enquiries','complaints'];
  return tabs+`<div class="toolbar"><div class="tabs" role="group" aria-label="Ranking type">${choices.map(k=>`<button type="button" class="tab ${kind===k?'active':''}" data-voc-kind="${k}" aria-pressed="${kind===k}">Top 10 ${k}</button>`).join('')}</div>${exportButton('rankings','Rankings CSV',report.windows.some(w=>w[kind].length))}</div><p class="meta">These windows end today in IST and use the search and attribute filters.</p>`+
   `<div class="ranking-grid">${report.windows.map(w=>groupCard('Last '+w.days+' days',w[kind],'tickets',`No matching ${kind}.`,w)).join('')}</div>`;
 }
 if(mode===modes[2])return tabs+groupCard('Top 10 topic pairs in the same conversation',report.together,'conversations','No conversations have two distinct topics in this selection.')+
  '<p class="meta">Each pair counts once per conversation, including related tickets. Both topics must match the filters.</p>';
 const products=mode==='Products';
 return tabs+`<div class="two-col">${products?
  groupCard('Most enquired products',report.products,'tickets','No products linked to the matching enquiries.')+
  groupCard('Products compared',report.comparisons,'tickets','No enquiry in this selection has two or more products.'):
  groupCard('Top 10 main categories',report.parents)+groupCard('Top 10 topics',report.topics)}</div>`+
  `<p class="meta">${products?'Enquiries only. Products selected on the same question form a pair. Each pair counts once per ticket.':'A ticket counts once per category or topic. Repeated questions still count in question totals. Topics include child categories and direct main categories.'}</p>`;
}
function outcomes(ctx,m){
 const parts=[['Immediate',m.immediate,'immediate'],['Answered later',m.answeredLater,'later'],['Follow-up pending',m.pending,'pending']];
 const percent=n=>m.questions?(100*n/m.questions).toFixed(1)+'%':'—';
 return `<div class="voc-outcomes"><div class="voc-bars" aria-hidden="true">${m.questions?parts.map(([,n,key])=>`<div class="voc-${key}" style="width:${100*n/m.questions}%"></div>`).join(''):''}</div><div class="voc-legend">${parts.map(([name,n,key])=>`<span><i class="voc-${key}" aria-hidden="true"></i>${name} <strong>${n}</strong> · ${percent(n)}</span>`).join('')}<span>${m.perContact===null?'—':m.perContact.toFixed(1)} questions per conversation</span></div></div>`;
}
export function renderQuestionInsights(ctx){
 const {db,state,can,deniedPage,render,card,stats,head,shell,esc,now}=ctx;
 if(!can('insights')||!can('read'))return deniedPage('Insights','insights');
 const at=now(),today=questionToday(at),root=ctx.root||document;
 const f=state.questionReport??={};
 f.from||=shiftReportDate(today,-29);f.to||=today;
 const resetNotice=refreshCategoryScope(db,f);
 const report=questionAnalytics(db,f,at),{metrics:m,previousMetrics:p,range:r,coverage:c}=report;
 const comparison=periodLabel(r.previousFrom,r.previousTo);
 const change=(n,before)=>`${n>before?'+':''}${n-before} vs previous period`;
 const canExport=()=>can('insights')&&can('read')&&can('export');
 const exportButton=(key,label,n)=>canExport()?`<button type="button" data-voc-export="${key}" ${n?'':'disabled'}>${label}</button>`:'';
 const searchMode=questionScope(db,f.q,f.includeLinked);
 const expanded=searchMode==='ticket_with_linked';
 const scope=[searchMode==='search'?'':expanded?'Including linked tickets':'Exact ticket only',f.country||'All countries',f.channel||'All channels',db.masters['Query Types'].find(x=>x.id===f.queryTypeId)?.name,...[f.parentId,f.childId].map(id=>db.categoryNodes.find(x=>x.id===id)?.name),db.masters.Products.find(x=>x.id===f.productId)?.name,f.status,f.q&&'Search '+f.q].filter(Boolean).join(' · ');
 const heading=head('Voice of the Customer','Questions by date recorded in IST. Today’s figures are partial.',exportButton('summary','Summary CSV',m.questions)+exportButton('questions','Questions CSV',m.questions));
 const summary=stats([
  ['Questions',m.questions,change(m.questions,p.questions)],
  ['Answered immediately',m.immediate,change(m.immediate,p.immediate)],
  ['Follow-up pending',m.pending,`${m.overdue} overdue · ${change(m.pending,p.pending)}`],
  ['Distinct tickets',m.tickets,`${numberLabel(m.contacts,'conversation')} · Ticket change ${m.tickets>=p.tickets?'+':''}${m.tickets-p.tickets} vs previous period`]
 ]);
 const drills=[];
 const groups=charts(ctx,f,report,drills,exportButton);
 const detail=drills.find(d=>d.key===f.drill);
 const selected=detail?.rows||report.rows,period=detail?.period||r;
 const count=questionMetrics(selected,at);
 const details=card(detail?esc(detail.name):'Matching questions',
  `<p class="meta">${periodLabel(period.from,period.to)} · ${numberLabel(count.questions,'question')} · ${numberLabel(count.tickets,'distinct ticket')} · ${numberLabel(count.contacts,'conversation')}</p>`+
  (selected.length?dataTable(ctx,selected,f.page,at):'<p>No recorded questions match. Check the dates and filters or add questions from a ticket.</p>'),
  detail?`<button type="button" id="voc-all">Clear selection</button>${exportButton('selection','Selection CSV',selected.length)}`:'');
 const note=`<p class="meta">Matching questions per ticket created in this period · ${report.ticketCohort.perTicket===null?'—':Number(report.ticketCohort.perTicket.toFixed(2))} (${report.ticketCohort.questions} matching questions recorded in these dates on ${report.ticketCohort.tickets} tickets created in this period and market).</p><p class="meta">Coverage for tickets created in the selected dates and country, across all channels and topics. Recorded questions appear on ${c.covered} of ${numberLabel(c.tickets,'ticket')}. Tickets without questions (${c.withoutQuestions}) contribute only to ticket reports. ${c.missingTime?'Date trends exclude '+numberLabel(c.missingTime,'undated question')+'.':''}</p><p class="meta">Answers reflect current status. Linked tickets share one conversation. Test tickets are excluded. The summary CSV groups the selected period by topic, product and pairs. Groups overlap.</p>`;
 shell(heading+insightViews('questions')+`<div class="voc-report">${resetNotice}${f.unclassifiedNotice?'<div class="callout warn">The ticket classification queue is separate. Questions shows all matching recorded topics. Tickets without any questions are excluded.</div>':''}${filterPanel(ctx,f,today)}<div class="meta spaced">${esc(scope)} · ${r.to===today?'Today is partial · ':''}Questions use the recorded date and include today by default. Search and answer status apply only here. Ticket reports use creation dates and end yesterday by default.</div>
  <div class="toolbar"><span class="badge blue">${periodLabel(r.from,r.to)} · ${numberLabel(r.days,'day')}</span><span class="meta">Previous period · ${comparison}</span></div>
  ${!m.questions&&!db.tickets.some(t=>!t.test&&t.questions?.length)?'<div class="callout spaced"><strong>No questions captured in this demo session yet.</strong> Try the four-question example in Sample journeys. Past tickets stay in the Tickets report until an agent records individual questions.'+(can('work')&&ctx.btn?' '+ctx.btn('Try incoming email','v7-sample','','small'):'')+'</div>':''}${summary}${outcomes(ctx,m)}${groups}
  <div class="spaced" id="voc-matches" tabindex="-1">${details}</div>${note}</div>`);
 bindInsightViews(ctx);
 const reset=()=>{f.drill=null;f.page=1;render();};
 const show=()=>{render();root.querySelector('#voc-matches')?.focus?.();};
 bindFilters(ctx,f,today,reset);
 root.querySelectorAll('[data-voc-group],[data-voc-page],[data-voc-ticket],#voc-all').forEach(el=>el.addEventListener('click',e=>{
  if(root.querySelector('#voc-search').value.trim()!==(f.q||'')||root.querySelector('#voc-from').value!==f.from||root.querySelector('#voc-to').value!==f.to){
   e.stopImmediatePropagation();e.preventDefault();
   root.querySelector('#voc-error').textContent='Apply the edited search or dates before opening a result.';
  }
 },true));
 root.querySelectorAll('[data-voc-mode]').forEach(el=>el.onclick=()=>{if(applyPending(ctx,f)){f.mode=el.dataset.vocMode;reset();}});
 root.querySelectorAll('[data-voc-kind]').forEach(el=>el.onclick=()=>{if(applyPending(ctx,f)){f.kind=el.dataset.vocKind;reset();}});
 root.querySelectorAll('[data-voc-group]').forEach(el=>el.onclick=()=>{f.drill=drills[Number(el.dataset.vocGroup)].key;f.drillPeriod=drills[Number(el.dataset.vocGroup)].period;f.page=1;show();});
 if(detail)root.querySelector('#voc-all').onclick=reset;
 root.querySelectorAll('[data-voc-page]').forEach(el=>el.onclick=()=>{f.page=Number(el.dataset.vocPage);show();});
 root.querySelectorAll('[data-voc-ticket]').forEach(el=>el.onclick=()=>{if(can('insights')&&can('read'))ctx.onTicket(el.dataset.vocTicket);});
 root.querySelectorAll('[data-voc-export]').forEach(el=>el.onclick=()=>{
  if(!canExport())return deniedPage('Exports','export');
  if(root.querySelector('#voc-search').value.trim()!==(f.q||'')||root.querySelector('#voc-from').value!==f.from||root.querySelector('#voc-to').value!==f.to){
   root.querySelector('#voc-error').textContent='Apply your changes before downloading.';return;
  }
  if(!!root.querySelector('#voc-links')?.checked!==!!f.includeLinked){root.querySelector('#voc-error').textContent='Apply the selected ticket scope before downloading.';return;}
  const key=el.dataset.vocExport;
  const restricted=ctx.exportView?.()||db;
  if(exactTicket(db,f.q)&&!exactTicket(restricted,f.q)){ctx.downloadRows('voc-questions-'+r.from+'-'+r.to,[],scope,true);return;}
  const authorised=restricted===db?report:questionAnalytics(restricted,f,at);
  const meta={question_scope:searchMode,time_basis:'Question recorded · IST'};
  const criteria=(f.q&&ctx.searchLabel?scope.replace('Search '+f.q,()=>ctx.searchLabel(f.q)):scope)+' · Question recorded · IST';
  if(key==='rankings'){
   const kind=f.kind||'enquiries';
   const rows=questionRankingRows(authorised,at,kind);
   ctx.downloadRows('voc-top-'+kind+'-through-'+today,rows,criteria+' · 7/30/60 days through '+today+' IST',true,meta);
   return;
  }
  let selection=detail;
  if(key==='selection'&&restricted!==db){
   const permittedDrills=[];
   charts(ctx,f,authorised,permittedDrills,exportButton);
   selection=permittedDrills.find(d=>d.key===f.drill);
  }
  const rows=key==='selection'?(selection?.rows||[]):key==='summary'?questionSummaryRows(authorised,at):authorised.rows;
  const dates=key==='selection'?period:r;
  ctx.downloadRows(`voc-${key}-${dates.from}-${dates.to}`,rows,criteria+' · '+dates.from+' to '+dates.to+' IST'+(key==='selection'&&selection?' · '+selection.name:''),true,meta);
 });
 return report;
}
