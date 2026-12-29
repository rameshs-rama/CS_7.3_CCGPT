// Builds the reference's initialised synthetic state at a fixed instant, by running the
// same initialisers in the same order as app/dist/portal.js, and writes it as JSON.
// The backend seed loader and the parity harness both start from this file.
import {writeFileSync} from 'node:fs';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {freezeClock} from './frozen-clock.mjs';
export const ANCHOR='2026-12-29T09:00:00.000Z';
const dist=new URL('../app/dist/',import.meta.url),v='?v=v74-20261229-md1';
export const load=file=>import(new URL(file+v,dist).href);
export async function referenceState(anchor=ANCHOR){
 freezeClock(anchor);
 const [d,cat,ops,rma,boot,qs,fin,dis,acc,kb,shop,rev,rep,svc,mail,ai,onb,ct,snap]=await Promise.all(
  ['data','catalog','operations','rma-waivers','v7-bootstrap','questions','finance','disputes','access-v7','knowledge-v7','shopify-v7','reviews-v7','replacements','service-identity','email-v7','ai-assist-v7','onboarding-v7','cloudtalk-v7','category-analytics'].map(f=>load(f+'.js')));
 Object.assign(d.GRANTS,{kbRead:'Read knowledge articles',kbEdit:'Create and edit knowledge drafts',kbPublish:'Publish and archive reviewed knowledge',aiDraft:'Generate and review AI reply drafts',aiInsights:'View AI activity insights',automationManage:'Manage AI demonstration settings',developerTools:'View limited developer diagnostics',emailSend:'Reply from approved country mailboxes',shopifyRead:'Read authorised Shopify customer and order context',reviewSend:'Prepare optional review requests',integrationsManage:'Manage store and mailbox connections'});
 const db=d.seed();cat.initialiseCatalog(db);ops.initialiseOperations(db);db.returns.forEach(rma.initialiseReturnHistory);db.unmatched=[];boot.prepareV7(db);qs.initialiseQuestions(db);fin.initialiseFinance(db);dis.initialiseDisputes(db);acc.initAIAccess(db);kb.initKnowledge(db);shop.initShopify(db);rev.initReviews(db);
 for(const r of db.requests){r.orderSnapshot=svc.serviceIdentity(db,db.tickets.find(t=>t.id===r.ticketId));r.submittedScope=rep.scopeKey(r);if(r.status==='Approved')r.approvedScope=r.submittedScope;}
 const flow=new ops.TaskBook(db,{clock:()=>new Date().toISOString(),actor:()=>db.users.find(u=>u.id==='U2')});
 flow.seed();mail.initEmail(db);ai.initAI(db);onb.initOnboarding(db);ct.initCloudTalk(db);snap.initialiseCategorySnapshots(db,new Date().toISOString());
 return {db,flow,grants:{...d.GRANTS}};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const {db,grants}=await referenceState();
 const out=fileURLToPath(new URL('../backend/seed/reference-state.json',import.meta.url));
 writeFileSync(out,JSON.stringify({anchor:ANCHOR,revision:18,commit:'307d0c5d423a5a68bde9716ae459b72293ff3a49',grants,db},null,1)+'\n');
 console.log('Wrote',out);
}
