import {canRetrieve} from './approved-exports.js?v=v74-20261229-md1';
import {hasGrant} from './v7-config.js?v=v74-20261229-md1';
// Demonstration visibility gate. Production download URLs require server checks.
export function exportHistoryVisible(db,user,row){
 if(row.fileId)return canRetrieve(db,user,row);
 const u=db.users.find(x=>x.id===user?.id);
 if(!hasGrant(db,u,'read')||!hasGrant(db,u,'export'))return false;
 // A stored file link is a copy of the original projection. Never replay
 // another person's copy, or reuse a wider projection after a scope change.
 if((row.url||row.actorId)&&row.actorId!==u.id)return false;
 if(row.accessScope&&row.accessScope!==(u.roles.includes('super')?'All markets':u.scope))return false;
 if((row.format==='json'||row.audience==='super')&&!u.roles.includes('super'))return false;
 return (row.requiredGrants||[]).every(g=>hasGrant(db,u,g));
}
