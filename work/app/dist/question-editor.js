import {usableCategory} from './catalog.js?v=v74-20261229-md1';
import {BRAND} from './v7-config.js?v=v74-20261229-md1';

const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const terms=value=>String(value).trim().toLowerCase().split(/[\s>·/\-]+/).filter(Boolean);
const matches=(name,words)=>words.every(w=>name.toLowerCase().includes(w));
const byId=(list,id)=>list.find(x=>x.id===id);
const choices=(list,id,empty)=>`<option value="">${esc(empty)}</option>`+list.map(x=>
  `<option value="${esc(x.id)}"${x.id===id?' selected':''}>${esc(x.name)}</option>`).join('');
const frequency=['QCAT-1','QCAT-2','QCAT-3','QCAT-4'];
let instance=0;

// The enclosing form owns saving, permissions and validation. Its FormData contains
// only the original ticket controls. The editor sends a separate draft snapshot.
export function createQuestionEditor({db,host,rows=[],owners=[],defaultOwnerId='',defaultDue='',channel='',existingCount=0,
  onChange=()=>{},onPrimaryTopic,lockFirst=false,primaryProductId=rows[0]?.productIds?.[0]||''}){
  const prefix='qe-'+(++instance);
  owners=owners.map(u=>owners.some(v=>v.id!==u.id&&v.name.trim().toLowerCase()===u.name.trim().toLowerCase())?
    {...u,name:u.name+' · '+(u.email||u.id)}:u);
  const types=db.masters['Query Types'].filter(t=>t.active&&!t.deleted);
  const categories=db.categoryNodes.filter(n=>usableCategory(db,n)&&byId(types,n.queryTypeId));
  const roots=categories.filter(n=>!n.parentId);
  const children=id=>categories.filter(n=>n.parentId===id);
  const products=db.masters.Products.filter(p=>p.active&&!p.deleted&&(p.brand==='Both brands'||p.brand===BRAND));
  const productLabel=p=>[p.name,p.sku].filter(Boolean).join(' · ');
  const topics=roots.flatMap(root=>{
    const kids=children(root.id), type=byId(types,root.queryTypeId);
    return (kids.length?kids:[null]).map(child=>({
      name:[type.name,root.name,child?.name].filter(Boolean).join(' › '),
      type:type.name,main:root.name,child:child?.name,
      ids:{queryTypeId:type.id,mainCategoryId:root.id,childCategoryId:child?.id||''}
    }));
  });
  const frequent=frequency.map(id=>topics.find(t=>t.ids.queryTypeId==='QUE-2'&&t.ids.childCategoryId===id)).filter(Boolean);
  const selected=r=>topics.find(t=>Object.keys(t.ids).every(k=>t.ids[k]===r[k]));
  const number=i=>existingCount+i+1;
  const review=r=>r.mainCategoryId==='__review';
  const locked=i=>i===0&&lockFirst;
  const fixed=(i,id)=>locked(i)&&primaryProductId===id;
  function draft(r={}){
    return {...r,queryTypeId:r.queryTypeId||'',mainCategoryId:r.mainCategoryId||'',childCategoryId:r.childCategoryId||'',
      productIds:[...new Set(r.productIds||[])],text:r.text||'',
      status:r.status==='Answered'?'Answered':'Follow-up',
      ownerId:r.ownerId??defaultOwnerId,dueAt:r.dueAt??defaultDue};
  }
  let duplicate=null;
  const items=(rows.length?rows:[{}]).map(r=>draft(r));
  const duplicateKey=r=>JSON.stringify([r.queryTypeId,r.mainCategoryId,r.childCategoryId,[...r.productIds].sort()]);
  const conflict=()=>items.find((r,i)=>selected(r)&&r.extraConfirmed!==duplicateKey(r)&&items.some((a,j)=>j<i&&duplicateKey(a)===duplicateKey(r)));
  function forSave(){
    if(duplicate)throw Error('Choose Keep one or Add as separate question before saving.');
    const row=conflict();
    if(row){render();host.querySelector('[data-q-action=confirmExisting]')?.focus();throw Error('Check the repeated question and product before saving.');}
    return read();
  }
  if(lockFirst&&primaryProductId)items[0].productIds=[...new Set([primaryProductId,...items[0].productIds])];
  const primaryBlank=()=>lockFirst&&typeof onPrimaryTopic==='function'&&!items[0].queryTypeId&&!items[0].mainCategoryId&&!items[0].childCategoryId;
  const openTopics=new Set(items.filter((r,i)=>!locked(i)&&!selected(r)));
  const openProducts=new Set(),openNotes=new Set(items.filter(r=>r.text));
  // Retain the last owner/date locally when toggling; never submit a task for an answered question.
  const read=()=>items.map(r=>({...r,productIds:[...r.productIds],
    ...(r.status==='Answered'?{ownerId:'',dueAt:''}:{})}));
  const notify=()=>onChange(read());
  const id=(i,key)=>prefix+'-'+i+'-'+key;
  const get=(i,key)=>host.querySelector('#'+id(i,key));
  const focus=(i,key)=>get(i,key)?.focus();
  const button=(i,key,label,attrs='')=>`<button type="button" class="small" id="${id(i,key)}" data-q-action="${key}" ${attrs}>${label}</button>`;
  function select(i,key,label,list,value,empty,disabled=false){
    return `<div><label for="${id(i,key)}">${label}</label><select id="${id(i,key)}" data-q-field="${key}"${disabled?' disabled':''}>
      ${choices(list,value,empty)}</select></div>`;
  }
  function topicSearch(i){
    return `<label for="${id(i,'search')}">Find a topic</label>
      <input type="search" id="${id(i,'search')}" data-q-field="search" autocomplete="off"
        placeholder="Search by query type, main or child category" aria-controls="${id(i,'results')}">
      <div class="qe-results" id="${id(i,'results')}" aria-live="polite" hidden></div>`;
  }
  function topicFields(r,i){
    const mains=roots.filter(x=>x.queryTypeId===r.queryTypeId),kids=children(r.mainCategoryId);
    return `<div class="qe-topic" id="${id(i,'topics')}">
      ${topicSearch(i)}
      <div class="qe-selects">
        ${select(i,'queryTypeId','Query type',types,r.queryTypeId,'Select type')}
        ${select(i,'mainCategoryId','Main category',mains,r.mainCategoryId,'Select category',!r.queryTypeId)}
        ${select(i,'childCategoryId','Child category',kids,r.childCategoryId,r.mainCategoryId&&!kids.length?'Not required':'Select child',!kids.length)}
      </div>
    </div>`;
  }
  function productSummary(r){
    return r.productIds.length?'Products ('+r.productIds.length+') · '+esc(r.productIds.map(pid=>byId(products,pid)?.name||'Unavailable product').join(' · ')):'+ Products';
  }
  function productFields(r,i){
    return `<div class="qe-products" id="${id(i,'products')}">
      <label for="${id(i,'productSearch')}">Products discussed <span>· optional, select all that apply</span></label>
      <input id="${id(i,'productSearch')}" data-q-field="productSearch" type="search" autocomplete="off" placeholder="Find a product or SKU">
      <div class="qe-options" role="group" aria-label="Products for question ${number(i)}">
        ${products.map(p=>`<label data-q-product><input type="checkbox" data-q-field="product" value="${esc(p.id)}"
          ${r.productIds.includes(p.id)?' checked':''}${fixed(i,p.id)?' disabled':''}>
          <span>${esc(productLabel(p))}${fixed(i,p.id)?' · selected above':''}</span></label>`).join('')}
        <span id="${id(i,'noProducts')}" class="qe-muted"${products.length?' hidden':''}>No matching products.</span>
      </div>
    </div>`;
  }
  function row(r,i){
    const topic=selected(r),answered=r.status==='Answered',editing=openTopics.has(r);
    const firstSearch=locked(i)&&primaryBlank();
    const title=review(r)?'Needs classification':topic?.child||topic?.main||(locked(i)&&!firstSearch?'Select the topic above':'Select a topic');
    const path=topic?[topic.type,topic.child&&topic.main].filter(Boolean).join(' › '):'';
    const header=`<div class="qe-title"><span class="qe-index">Q${number(i)}</span>
      <div><strong>${esc(title)}</strong>${path?`<span class="qe-muted">${esc(path)}</span>`:''}</div></div>`;
    const outcome=`<div class="qe-outcome" role="group" aria-label="Outcome for question ${number(i)}">
      ${button(i,'answer','Answered',`aria-pressed="${answered}"`)}
      ${button(i,'follow','Follow-up',`aria-pressed="${!answered}"`)}
    </div>`;
    return `<div class="qe-row" role="group" aria-label="Question ${number(i)}" data-q-row="${i}">
      <div class="qe-line">${header}${outcome}</div>
      ${review(r)?'<div class="qe-muted">A supervisor must still classify this ticket before closure, even if you have answered the question.</div>':''}
      ${firstSearch?`<div class="qe-topic">${topicSearch(i)}
        <div class="field-hint">Choose a result${frequent.length?' or a Quick add topic below':''} to fill the first question and its category above.</div></div>`:''}
      <div class="qe-tools">
        ${locked(i)||!topic?'':button(i,'edit',editing?'Hide topics':'Change topic',`aria-expanded="${editing}"`)}
        ${button(i,'productToggle',productSummary(r),`aria-expanded="${openProducts.has(r)}" aria-label="Products for question ${number(i)}"`)}
        ${button(i,'noteToggle',openNotes.has(r)?'Hide note':r.text?'View note':'+ Note',`aria-expanded="${openNotes.has(r)}"`)}
        ${locked(i)||items.length===1?'':button(i,'remove','Remove',`aria-label="Remove question ${number(i)}"`)}
      </div>
      ${editing?topicFields(r,i):''}
      ${openProducts.has(r)?productFields(r,i):''}
      ${openNotes.has(r)?`<div class="qe-note"><label for="${id(i,'text')}">Question or answer <span>· optional</span></label>
        <textarea id="${id(i,'text')}" data-q-field="text" rows="2" maxlength="500">${esc(r.text)}</textarea></div>`:''}
      ${answered?'':`<div class="qe-follow">
        ${select(i,'ownerId','Follow-up owner',owners,r.ownerId,'Select an owner')}
        <div><label for="${id(i,'dueAt')}">Due by (IST)</label><input type="datetime-local" data-q-field="dueAt" id="${id(i,'dueAt')}" value="${esc(r.dueAt)}"></div>
      </div>`}
    </div>`;
  }
  function render(){
    const n=items.length,answered=items.filter(r=>r.status==='Answered').length;
    const pending=answered<n,repeat=conflict();
    host.innerHTML=`<section class="qe" aria-labelledby="${prefix}-title">
      <div class="qe-line"><h3 id="${prefix}-title">${existingCount?'New questions':'Questions on this ticket'}</h3>
        <span class="qe-progress" role="status">${n} question${n===1?'':'s'} · ${answered} answered · ${n-answered} for follow-up</span>
      </div>
      <p class="qe-muted">Include every question, even those answered ${!lockFirst&&channel==='Call'?'during the call':'straight away'}. Each counts separately on one ticket.</p>
      ${items.map(row).join('')}
      ${frequent.length?`<div class="qe-quick"><strong>Quick add</strong>${frequent.map((t,k)=>
        button('quick','topic-'+k,'+ '+esc(t.child),`data-topic-index="${k}"`)).join('')}</div>`:''}
      ${duplicate?`<div class="callout warn" role="status"><strong>${esc(duplicate.child)} is already listed.</strong> Add a second question only if the customer asked separately. <div class="actions spaced">${button('duplicate','keepSingle','Keep one')}${button('duplicate','confirmRepeat','Add as separate question')}</div></div>`:''}
      ${!duplicate&&repeat?`<div role="status" class="callout warn"><strong>Question ${number(items.indexOf(repeat))} repeats the same topic and product.</strong> Keep it only if the customer asked separately.<div class="actions spaced">${button('check','dropRepeat','Remove repeated question')}${button('check','confirmExisting','Keep both questions')}</div></div>`:''}
      <div class="qe-line qe-footer">
        ${button('all','add','+ Add another question')}
        ${n>1?button('all','answerAll','Mark all answered',pending?'':'disabled'):''}
      </div>
    </section>`;
  }
  function add(topic){
    const last=items.at(-1);
    // A quick pick fills the current unfinished row instead of creating an empty duplicate.
    if(topic&&!locked(items.length-1)&&!selected(last)&&!review(last)){
      Object.assign(last,topic.ids);openTopics.delete(last);return;
    }
    const inherited={queryTypeId:last.queryTypeId,mainCategoryId:review(last)?'':last.mainCategoryId};
    const r=draft(topic?.ids||inherited);
    items.push(r);
    if(!topic)openTopics.add(r);
  }
  function setStatus(r,status){
    r.status=status;
    if(status==='Follow-up'){r.ownerId||=defaultOwnerId;r.dueAt||=defaultDue;}
  }
  const indexOf=el=>Number(el.closest('[data-q-row]')?.dataset.qRow);
  host.onclick=e=>{
    const btn=e.target.closest('[data-q-action]');
    if(!btn||btn.disabled)return;
    const action=btn.dataset.qAction,i=indexOf(btn),r=items[i];
    const quick=action==='confirmRepeat'?duplicate:frequent[btn.dataset.topicIndex];
    duplicate=null;
    if(['confirmExisting','dropRepeat'].includes(action)){
      const repeated=conflict();if(!repeated)return;
      if(action==='dropRepeat')items.splice(items.indexOf(repeated),1);
      else repeated.extraConfirmed=duplicateKey(repeated);
      render();notify();return;
    }
    if(action==='keepSingle'){render();return;}
    if(btn.dataset.topicIndex!==undefined&&quick&&items.some(item=>selected(item)===quick&&!item.productIds.length)){
      duplicate=quick;render();host.querySelector('[data-q-action=keepSingle]')?.focus();return;
    }
    const primary=quick||(i===0&&action==='pick'&&topics[btn.dataset.index]);
    if(primary&&primaryBlank()){
      Object.assign(items[0],primary.ids);render();notify();
      onPrimaryTopic({...primary.ids});
      // The parent may have rebuilt the entire form, including the host.
      const current=host.ownerDocument?.getElementById(host.id)||host;
      current.querySelector(quick?'[data-topic-index="'+btn.dataset.topicIndex+'"]':'[data-q-row="0"] [data-q-action="answer"]')?.focus();
      return;
    }
    let target=i,key=action,changed=true;
    if(action==='add'||action==='confirmRepeat'||btn.dataset.topicIndex!==undefined){
      add(quick);if(action==='confirmRepeat')items.at(-1).extraConfirmed=duplicateKey(items.at(-1));
      // Keep quick picks in reach when an agent is recording several topics in a row.
      target=quick?'quick':items.length-1;key=quick?action:'search';
    }else if(action==='answerAll'){
      items.forEach(x=>setStatus(x,'Answered'));target='all';key='add';
    }else if(!r)return;
    else if(action==='remove'&&!locked(i)&&items.length>1){
      items.splice(i,1);openProducts.delete(r);openNotes.delete(r);openTopics.delete(r);
      target='all';key='add';
    }else if(action==='answer'||action==='follow'){
      setStatus(r,action==='answer'?'Answered':'Follow-up');
    }else if(action==='pick'&&!locked(i)){
      Object.assign(r,topics[btn.dataset.index].ids);openTopics.delete(r);key='answer';
    }else{
      const [set,field]=({edit:[openTopics,'search'],productToggle:[openProducts,'productSearch'],noteToggle:[openNotes,'text']})[action]||[];
      if(!set||set===openTopics&&locked(i))return;
      if(set.has(r))set.delete(r);else{set.add(r);key=field;}
      changed=false;
    }
    render();focus(target,key);if(changed)notify();
  };
  host.oninput=e=>{
    const el=e.target,i=indexOf(el),r=items[i],field=el.dataset.qField;
    if(!r)return;
    if(field==='search'){
      const words=terms(el.value),box=get(i,'results');
      const phrase=words.join(' '),direct=topics.some(t=>terms(t.name).join(' ').includes(phrase));
      box.hidden=!words.length;
      box.innerHTML=words.length?topics.map((t,k)=>(direct?terms(t.name).join(' ').includes(phrase):matches(t.name,words))?
        `<button type="button" data-q-action="pick" data-index="${k}">${esc(t.name)}</button>`:'').join('')||'No match. Choose from the lists below.':'';
    }else if(field==='productSearch'){
      const words=terms(el.value);let count=0;
      for(const label of el.closest('.qe-products').querySelectorAll('[data-q-product]')){
        label.hidden=!matches(label.textContent,words);
        if(!label.hidden)count++;
      }
      get(i,'noProducts').hidden=count>0;
    }else if(field==='text'||field==='dueAt'){
      r[field]=el.value;notify();
    }
  };
  host.onchange=e=>{
    const el=e.target,i=indexOf(el),r=items[i],field=el.dataset.qField;
    if(!r)return;
    if(field==='product'){
      if(!byId(products,el.value)||fixed(i,el.value))return;
      r.productIds=el.checked?[...new Set([...r.productIds,el.value])]:r.productIds.filter(pid=>pid!==el.value);
      get(i,'productToggle').innerHTML=productSummary(r);
    }else if(field==='ownerId')r.ownerId=el.value;
    else if(!locked(i)&&['queryTypeId','mainCategoryId','childCategoryId'].includes(field)){
      r[field]=el.value;
      if(field==='queryTypeId')r.mainCategoryId='';
      if(field!=='childCategoryId')r.childCategoryId='';
      const complete=selected(r);
      if(complete)openTopics.delete(r);
      render();focus(i,complete?'answer':field==='queryTypeId'&&el.value?'mainCategoryId':field==='mainCategoryId'&&el.value?'childCategoryId':field);
    }else return;
    notify();
  };
  host.onkeydown=e=>{
    const el=e.target,field=el.dataset.qField;
    if(e.isComposing||!['search','productSearch'].includes(field))return;
    if(e.key==='Escape'&&el.value){
      e.preventDefault();e.stopPropagation();el.value='';host.oninput(e);return;
    }
    if(!['Enter','ArrowDown'].includes(e.key))return;
    e.preventDefault();
    const i=indexOf(el),options=field==='search'?get(i,'results').querySelectorAll('button'):
      get(i,'products').querySelectorAll('label:not([hidden]) input[type=checkbox]:enabled');
    if(e.key==='Enter'&&options.length===1)options[0].click();
    else options[0]?.focus();
  };
  render();
  return {read,forSave};
}
