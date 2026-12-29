export const BRAND='Phoenix Gravity Water Filters';
export const STORES=[
 {id:'uk',name:'Phoenix UK',country:'United Kingdom',market:'UK',domain:'phoenixwaterfilters.co.uk',email:'support@phoenixwaterfilters.co.uk',currency:'GBP',language:'English',source:'https://phoenixwaterfilters.co.uk/pages/contact'},
 {id:'us',name:'Phoenix USA',country:'United States',market:'USA',domain:'phoenixwaterfilters.com',email:'hello@phoenixwaterfilters.com',currency:'USD',language:'English',source:'https://phoenixwaterfilters.com/pages/contact-us'},
 {id:'fr',name:'Phoenix France',country:'France',market:'France',domain:'phoenixwaterfilters.fr',email:'soutien@phoenixwaterfilters.fr',currency:'EUR',language:'French',source:'https://phoenixwaterfilters.fr/pages/nous-contacter'}
];
export const storeById=id=>STORES.find(s=>s.id===id);
export function hasGrant(db,user,grant){return user?.status==='Active'&&user.roles?.some(id=>db.roles.find(r=>r.id===id)?.grants.includes(grant));}
export function permitted(db,user,grant,ticket){return hasGrant(db,user,grant)&&(!ticket||['All markets','All warehouses'].includes(user.scope)||user.roles.includes('super')||ticket.country===user.scope);}
export function v7Log(db,t,user,type,text,at=new Date().toISOString()) { const event={at,recordedAt:at,actorId:user?.id||'system',actor:user?.name||'Email service (demo)',type,text}; if(t){t.events??=[];t.events.push(event);t.lastEditor=event.actor;t.version=(t.version||0)+1;} db.v7.audit.push({...event,ticketId:t?.id||''});return event; }
