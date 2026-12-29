// BR-12. Keep the message on its original case, even when a mailbox is paused for normal work.
import {permitted,hasGrant,v7Log,storeById} from './v7-config.js?v=v74-20261229-md1';
import {reviewFlags} from './ai-assist-v7.js?v=v74-20261229-md1';
export const marketPaused=(db,country)=>db.masters?.Countries?.some(c=>c.name===country&&c.active===false);
export const marketRow=(db,country)=>db.masters?.Countries?.find(c=>c.name===country);
export const pendingMarket=t=>(t.marketIntake||[]).filter(i=>!i.acknowledgedAt);
export const monitorOK=(db,u,country)=>!!u&&hasGrant(db,u,'read')&&permitted(db,u,'work',{country})&&permitted(db,u,'emailSend',{country})&&u.roles.some(r=>['super','cm','head'].includes(r));
const held=(db,country)=>db.tickets.filter(t=>!t.test&&pendingMarket(t).some(i=>i.country===country));
export function checkMarketStaff(db,users,roles){
 const proposed={...db,users,roles};
 for(const country of db.masters.Countries.filter(c=>c.routing&&(!c.active||held(db,c.name).length))){
  for(const id of [country.routing.leadId,country.routing.backupId]){
   if(!monitorOK(proposed,users.find(u=>u.id===id),country.name))throw Error('Reassign the archived-market lead or backup in Master data before changing access for '+country.name+'.');
  }
 }
}
export function setMarket(db,id,user,options={},at=new Date().toISOString()){
 const c=db.masters.Countries.find(x=>x.id===id),u=db.users.find(x=>x.id===user?.id);
 if(!c||!hasGrant(db,u,'masters')||!u.roles.includes('super'))throw Error('Super Admin must set the country route.');
 const restore=options.restore===true;
 if(restore){
  if(c.active)throw Error('This market is already active.');
  c.active=true;
  for(const t of held(db,c.name)){
   for(const i of pendingMarket(t).filter(i=>i.country===c.name&&!i.restoredAt))i.restoredAt=at;
   v7Log(db,t,u,'Market restored','Existing messages retained once. Acknowledge any outstanding handoff.',at);
  }
 }else{
  const {leadId,backupId,shift}=options;
  if(!['Continuous','Weekdays 09:00 to 18:00 IST'].includes(shift)||!leadId||!backupId||leadId===backupId||![leadId,backupId].every(k=>monitorOK(db,db.users.find(v=>v.id===k),c.name)))throw Error('Choose a different active, in-scope lead and backup, and confirm staffed hours.');
  const previous=c.routing;
  c.active=false;c.routing={leadId,backupId,shift,queue:'Archived market - review',at,actorId:u.id};
  if(previous)for(const t of held(db,c.name)){
   for(const i of pendingMarket(t).filter(i=>i.country===c.name)){
    i.leadId=leadId;i.backupId=backupId;i.ownerId=i.escalatedAt?backupId:leadId;
   }
   v7Log(db,t,u,'Archive reviewers changed',leadId+' / '+backupId+' - original deadlines retained.',at);
  }
 }
 const record={...c.routing,action:restore?'Restored':'Archive route confirmed',actorId:u.id,at};
 (c.routeHistory??=[]).push(record);
 v7Log(db,null,u,record.action,c.name+' / '+record.leadId+' / '+record.backupId+' / '+record.shift,at);
 return c;
}
export function staffedDue(received,shift){
 let n=Date.parse(received),left=30*60000;
 if(shift!=='Continuous'){
  // IST has no daylight saving clock change. Skip only explicitly unstaffed hours.
  const offset=330*60000;
  while(left>0){
   const dt=new Date(n+offset),mid=Date.UTC(dt.getUTCFullYear(),dt.getUTCMonth(),dt.getUTCDate())-offset;
   const end=mid+18*3600000;
   if([0,6].includes(dt.getUTCDay())||n>=end){n=mid+86400000;continue;}
   n=Math.max(n,mid+9*3600000);
   const slice=Math.min(end-n,left);n+=slice;left-=slice;
  }
  return new Date(n).toISOString();
 }
 return new Date(n+left).toISOString();
}
export function routeContact(db,t,message,actor,at,created=false){
 const country=storeById(message?.mailboxId)?.country||t.country,c=marketRow(db,country);
 if(!c||c.active)return;
 const cfg=c.routing;
 if(!cfg)throw Error('A lead and backup are required for this market.');
 const key=message?.key||('referral-'+t.id);
 if(t.marketIntake?.some(i=>i.key===key))return;
 const receivedAt=message?.receivedAt||t.received,body=message?[message.subject,message.text].join(' '):[t.category,t.subject,t.description,...(t.questions||[]).map(q=>q.text)].join(' ');
 const urgent=reviewFlags(body).safety||/charge.?back|bank dispute|disputed|safety|illness|unsafe|hospital|poison|mould|mold|allerg|injur|bleed|sick|contamin|blessure|moisiss|danger|rétrofactur|litige|malade|intoxic/i.test(body);
 let due=Date.parse(staffedDue(receivedAt,cfg.shift));
 if(!['Resolved','Closed'].includes(t.status)&&t.resolutionDue)due=Math.min(due,Date.parse(t.resolutionDue));
 const i={key,country,receivedAt,createdAt:at,source:message?'Email':t.channel,subject:message?.subject||t.subject,leadId:cfg.leadId,backupId:cfg.backupId,ownerId:cfg.leadId,urgent,dueAt:urgent?receivedAt:new Date(due).toISOString(),status:urgent?'Urgent human review':'Awaiting acknowledgement'};
 if(urgent){i.escalatedAt=at;t.priority='High';}
 (t.marketIntake??=[]).push(i);
 if(created){const u=db.users.find(x=>x.id===cfg.leadId);t.ownerId=u.id;t.owner=u.name;}
 v7Log(db,t,actor,urgent?'Urgent archived market':'Archived market - review',country+' / '+cfg.leadId+' + '+cfg.backupId+' / '+i.dueAt,at);
 return i;
}
export function checkRoutes(db,at){
 let count=0;
 for(const t of db.tickets)for(const i of pendingMarket(t)){
  if(i.escalatedAt||Date.parse(at)<Date.parse(i.dueAt))continue;
  i.escalatedAt=at;i.status='Overdue - backup alerted';i.ownerId=i.backupId;
  v7Log(db,t,null,'Archive escalation',i.country+' / overdue / '+i.backupId,at);count++;
 }
 return count;
}
export function acknowledgeMarket(db,t,u,at){
 const current=db.users.find(x=>x.id===u?.id);
 const rows=pendingMarket(t);
 if(!rows.length||!rows.every(i=>monitorOK(db,current,i.country)&&[i.leadId,i.backupId].includes(current.id)))throw Error('The assigned lead or backup must acknowledge this referral.');
 for(const i of rows)Object.assign(i,{acknowledgedAt:at,acknowledgedBy:current.id,status:'Acknowledged'});
 v7Log(db,t,current,'Archive referral acknowledged',rows.length+' contact(s). Ticket obligations remain open.',at);
}
export const archiveForTicket=(db,t)=>marketPaused(db,t?.country)||marketPaused(db,storeById(t?.email?.mailboxId)?.country);
