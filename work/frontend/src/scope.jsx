// What a service request covers, drawn the same way wherever it is shown. Also the few steps every service dialog shares.
import {useNavigate} from 'react-router-dom';
import {useQueryClient} from '@tanstack/react-query';
import {ApiError,get,post,reload} from './lib/api.js';
import {fmt} from './lib/format.js';
import {Btn,Table,useDialogs} from './ui.jsx';

export const quantities=lines=>lines.map(i=>`${i.expected} × ${i.name} (${i.sku})`).join(' + ');
export const Lines=({title,rows})=><><h3 className="spaced">{title}</h3><Table headers={['Product','SKU','Quantity']}>{rows.map(i=><tr key={i.lineId}><td>{i.name}</td><td>{i.sku||'Unmapped legacy item'}</td><td>{i.expected}</td></tr>)}</Table></>;
export const Balance=({rows})=><Table headers={['Product / SKU','Expected','Received','Waived now','Still due back']}>{rows.map(i=><tr key={i.lineId}><td>{i.name}<span className="sub">{i.sku}</span></td><td>{i.expected}</td><td>{i.received}</td><td>{i.waived}</td><td><strong>{i.remaining}</strong></td></tr>)}</Table>;

function Replacement({r,openTicket}){
 const h=r.history;
 return <div className="callout spaced"><strong>Requested by {h.requestedBy}</strong>
  {h.allocation.map(x=><div key={x.productId}>{x.productId} · unit {x.units.join(', ')}{x.purchased&&' of '+x.purchased}</div>)}
  {h.others.length>0&&<div>Other work on this order{h.others.map(q=><div key={q.id}>{q.id} · {q.status} · {q.reference}</div>)}</div>}
  {h.repeat&&<div><strong>{h.repeat.reason}</strong> · {h.repeat.priorShipment||'Separate unit'}<br/>{h.repeat.proof}</div>}
  {h.linked.length>0&&<div>Linked contacts · {h.linked.map(id=><Btn key={id} label={id} action="ticket" arg={id} cls="link" onClick={()=>openTicket(id)}/>)}</div>}
  {h.escalated&&<div>Escalated · independent manager required. Original deadline kept.</div>}
  {h.trail.length>0&&<details><summary>Review and dispatch history</summary>{h.trail.map((x,i)=><div key={i}>{x.action} · {x.actor} · {fmt(x.at)} · {x.detail}</div>)}</details>}</div>;
}
export const Scope=({r,openTicket})=><>
 {r.noReturn?<div className={'callout spaced '+(r.exempted?'good':'warn')}><strong>{r.exempted?'No-return exception approved':'No-return exception requested'}</strong><br/>No items expected back for this request. Other return obligations stay open.<br/>Reason: {r.exceptionReason}
   {r.exempted&&<><br/>Approved by {r.exempted.by} · {fmt(r.exempted.at)} · {r.id} revision {r.revision}</>}</div>:<Lines title={r.kind==='Cancellation'?'Items to cancel':'Items expected back'} rows={r.itemLines}/>}
 {r.kind==='Replacement'&&<><Lines title="Replacement items to send" rows={r.replacementLines}/><Replacement r={r} openTicket={openTicket}/></>}</>;
export const Summary=({r,openTicket})=><><dl className="fact-list"><dt>Approval request / ticket</dt><dd>{r.id} · Revision {r.revision} · {r.ticketId} · {r.order}</dd><dt>Requested action</dt><dd>{r.kind} · {r.path}</dd><dt>Reason</dt><dd>{r.reason}</dd><dt>Next owner / deadline</dt><dd>{r.owner} · {fmt(r.due)}</dd></dl><Scope r={r} openTicket={openTicket}/></>;

// Opening a dialog on fresh facts, saving it, and reading the page again when someone else was first.
export function useDesk(){
 const dialogs=useDialogs(),{close,toast,opening}=dialogs,client=useQueryClient(),navigate=useNavigate();
 const load=async(path,show)=>{try{await opening(()=>get(path),show);}catch(e){toast(e.message);if(e instanceof ApiError&&[409,422].includes(e.status))reload(client);}};
 const save=async(path,body,key)=>{try{return await post(path,body,key);}catch(e){if(e.status===409)reload(client);throw e;}};
 const ticket=(id,open)=>{close();navigate('/tickets/'+id,open?{state:{open}}:{});};
 return {...dialogs,navigate,load,save,ticket,refresh:()=>reload(client),toTicket:(id,cls='')=><Btn label="Open ticket" action="ticket" arg={id} cls={cls} onClick={()=>ticket(id)}/>};
}
