import {boot} from './desk-fixture.mjs';
for(const order of [['QUE-2','QUE-1'],['QUE-1','QUE-2']]){
 const f=await boot();f.role('U1');
 for(const id of order){f.start();f.input('#queryTypeId',id);f.input('#mainCategoryId','__review');f.click('[data-q-action="answer"]');(f.input('#answerRef','TEST-REPLY-21','input'),f.save())}
 f.nav('insights');f.click('[data-insight-view=questions]');
 console.log("Entry order",order.join(" then "));
 console.log("Displayed labels",f.all("[data-voc-group]").map(e=>e.getAttribute('aria-label')));
 f.click('[data-voc-export=summary]');
 const rows=decodeURIComponent(f.get('#modal a[download]').href.split(',')[1]).split('\n');
 console.log(rows.filter(s=>s.includes('Main category')));
 f.w.close();
}
process.exit();
