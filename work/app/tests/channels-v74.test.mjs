import test from 'node:test';
import assert from 'node:assert/strict';
import {ACKNOWLEDGEMENTS,isHoldingReply} from '../dist/email-v7.js';
import {needsTopic,pendingTopics,linkExistingTopic} from '../dist/email-outcomes.js';
import {reviewFlags} from '../dist/ai-assist-v7.js';
import {seed} from '../dist/data.js';
test('UAT-08 signed, reformatted and translated holding replies never count as answers',()=>{
 for(const text of Object.values(ACKNOWLEDGEMENTS)){
  for(const suffix of ['\nRegards, Rithika','\n--\nTeam','\nBien cordialement\nPhoenix',' ... ']){
   assert(isHoldingReply(text.toUpperCase().replaceAll(' ','\n')+suffix));
  }
 }
 assert(isHoldingReply('Review pending.\nThank you','Review pending'));
 assert(!isHoldingReply('The filter is 42 cm high.','Review pending'));
});
test('UAT-19 dispenser enquiries and French service requests remain distinct',()=>{
 assert(!reviewFlags('What sizes of water dispensers do you sell?').risky);
 assert(!reviewFlags('How much does this dispense?').risky);
 assert(reviewFlags('My dispenser has a crack.').risky);
 assert(reviewFlags('Une dispense de renvoi, merci.').risky);
 assert(reviewFlags('Je vomis depuis ce matin.').safety);
 assert(reviewFlags('My child swallowed fragments.').safety);
});
test('UAT-10 answer evidence and acknowledgement do not override topic accounting',()=>{
 const t={id:'abc',questions:[{id:'q1',sourceMessageId:'a'}]};
 const m={direction:'inbound',ticketId:'abc',requiresOutcome:true,id:'b',outcome:{kind:'Accepted demo reply'}};
 assert(needsTopic(t,m));assert(!needsTopic(t,{...m,id:'a'}));
 assert(!needsTopic(t,{...m,outcome:{kind:'Courtesy only'}}));
 assert(needsTopic(t,{...m,topicLink:{questionId:'missing'}}));
 assert(!needsTopic(t,{...m,topicLink:{questionId:'q1'}}));
});
test('UAT-10 confirmed continuation is scoped, attributed, versioned and bound to one message',()=>{
 const db=seed(),u=db.users.find(u=>u.id==='U2');
 db.roles.find(r=>r.id==='cs').grants.push('emailSend');
 const t={id:'abc',workerId:u.id,version:2,status:'Open',country:'United Kingdom',events:[],questions:[{id:'q1',sourceMessageId:'a'}]};
 db.tickets.push(t);
 const at='2026-12-28T10:35:00Z',m={direction:'inbound',ticketId:'abc',requiresOutcome:true,id:'b',recordedAt:at};
 db.v7={messages:[m,{...m,id:'c'}],audit:[]};
 const tryIt=(extra={},user=u)=>linkExistingTopic(db,t.id,user,{baseVersion:t.version,messageId:'b',questionId:'q1',confirmed:true,...extra},at);
 assert.throws(()=>tryIt({baseVersion:1}));assert.throws(()=>tryIt({confirmed:false}));assert.throws(()=>tryIt({questionId:'foreign'}));assert.throws(()=>tryIt({},db.users[0]));
 assert.equal(pendingTopics(db,t).length,2);
 tryIt();assert.equal(m.topicLink.actorId,u.id);assert.equal(t.questions[0].history.at(-1).reason,m.id);assert.equal(t.version,3);
 assert.deepEqual(pendingTopics(db,t).map(m=>m.id),['c']);assert.throws(()=>tryIt());
});
