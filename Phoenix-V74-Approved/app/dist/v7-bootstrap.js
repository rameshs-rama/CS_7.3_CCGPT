import {initialiseTicketActors} from './workflow-access.js?v=v74-20261229-md1';
import {BRAND,STORES} from './v7-config.js?v=v74-20261229-md1';
export function prepareV7(db,at=new Date().toISOString()) {
 db.v7={audit:[]};
 const delta=new Date(at)-new Date('2026-09-22T15:30:00+05:30');
 function moveDates(obj){if(!obj||typeof obj!=='object')return;for(const [key,value] of Object.entries(obj)){if(typeof value==='string'&&/^2026-0[89]-\d\dT\d\d:\d\d/.test(value)){const d=new Date(/(Z|[+-]\d\d:\d\d)$/.test(value)?value:value+'+05:30');if(Number.isFinite(+d))obj[key]=new Date(+d+delta).toISOString();}else if(value&&typeof value==='object')moveDates(value);}}
 moveDates(db);
 for(const role of db.roles){if(role.grants.includes('read'))role.grants.push('shopifyRead');if(['super','cs','cm','head'].includes(role.id))role.grants.push('emailSend','reviewSend');if(role.id==='super')role.grants.push('integrationsManage');role.grants=[...new Set(role.grants)];}
 for(const t of db.tickets){t.brand=BRAND;if(!STORES.some(s=>s.country===t.country))t.country='France';}
 db.customers.forEach((c,i)=>{if(!STORES.some(s=>s.country===c.country)){c.country='France';c.phone='+33 6 00 00 '+String(i).padStart(4,'0');}});
 db.masters.Products.forEach(p=>p.brand=BRAND);
 db.masters.Countries=STORES.map((s,i)=>({id:'COUNTRY-V7-'+i,name:s.country,active:true}));
 db.masters['Purchase Stores']=STORES.map(s=>({id:'STORE-'+s.id,name:s.name+' / '+s.domain,active:true}));
 for(const [id,cid,country,subject,type,category] of [
 ['V7-RESOLVED','CUS-104','United Kingdom','Setup question answered','Enquiry','Enquiry > Product > Compatibility'],
 ['V7-CLOSED','CUS-208','United Kingdom','Care instructions shared','Enquiry','Enquiry > Product > Dimensions']]) {
  const template=db.tickets[0];db.tickets.push({...template,id,customerId:cid,country,subject,type,queryTypeId:db.masters['Query Types'].find(q=>q.name==='Enquiry')?.id||'',productId:'',product:'',sku:'',capacity:'',category,categoryId:db.categoryNodes.find(n=>n.name===(id==='V7-RESOLVED'?'Compatibility':'Dimensions'))?.id||'',status:id==='V7-CLOSED'?'Closed':'Resolved',order:'',owner:'Rithika',ownerId:'U2',worker:'',workerId:'',creator:'Rithika',lastEditor:'Rithika',version:1,created:at,received:at,recorded:at,resolvedAt:at,resolutionDue:at,due:null,nextAction:'Review request is optional',description:'Synthetic resolved enquiry for trying the optional review-request flow.',events:[{at,recordedAt:at,actor:'Rithika',type:'Resolved (sample)',text:'Customer question answered. No service, return or finance obligation. Review participation is optional.'}],evidence:[],test:false});
 }
 initialiseTicketActors(db);
}
