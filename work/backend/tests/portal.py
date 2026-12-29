"""Runs handlers that live inside the approved portal.js, which has no exports.

The handler text is cut out of the untouched file at test time and given the same helpers the page
gives it, so the comparison is against the approved code itself, not a copy of it.
"""
from pathlib import Path

PORTAL = (Path(__file__).resolve().parents[2] / "app/dist/portal.js").read_text(encoding="utf8")


def cut(start, end):
    a = PORTAL.index(start)
    return PORTAL[a:PORTAL.index(end, a)]


HELPERS = """
const log=(t,type,text)=>{t.events.push({at:now(),recordedAt:now(),actorId:actor,actor:person(),type,text});t.lastEditor=person();t.version++;};
const writable=(grant,t,options)=>requireAction(db,user(),grant,t,options);
const userHas=(u,g)=>u?.roles.some(id=>db.roles.find(r=>r.id===id)?.grants.includes(g));
const approvers=t=>db.users.filter(u=>u.status==='Active'&&userHas(u,'read')&&managerMayDecide(u,t));
const cleanOrder=value=>String(value||'').replace(/[\\u200b-\\u200f\\u202a-\\u202e\\u2060-\\u206f\\ufeff]/g,'').trim();
const callLabel=()=>db.masters['Query Channels'].find(x=>x.id==='QUE-3'&&x.active&&!x.deleted)?.name||'';
const questionUI={logged:(t,qs)=>log(t,'Questions recorded',qs.map(q=>q.id+' · '+q.category+' · '+(q.immediate?'Answered immediately':'Follow-up '+q.taskId)).join(' | '))};
class FormData{constructor(f){this.f=f;}*[Symbol.iterator](){yield* Object.entries(this.f.values);}getAll(k){return [this.f.values[k]].flat().filter(x=>x!==undefined);}}
globalThis.FormData=FormData;
"""


def handler(setup, body):
    """`now` and `user` are values in the runner and functions in the page. Overdue marks and summaries are brought up to date at the end."""
    return "return ((USER,NOW)=>{const now=()=>NOW,user=()=>USER,actor=USER.id,person=()=>USER.name;" + HELPERS + setup + body + "})(user,now);"


SWEEP = "flow.check();flow.sync();"
SAVE = cut("const v={...newDraft},q=db.masters['Query Types']", "newDraft={};intakeReturn=false;focus='';if(e.submitter")
SAVE = SAVE.replace("let fail=message=>$('#new-error').textContent=message;", "const fail=message=>{throw Error(message);};").replace("return fail(error.message)", "throw error")
SAVE = SAVE.replace("db.tickets.unshift(t)", "db.tickets.push(t)")  # stored order; the lists sort newest first
NEW_QUERY = handler("""const c=db.customers.find(x=>x.id===input.customerId);let newDraft={brand:BRAND,...input.form,customerId:c.id,boundId:c.id},saving=false;
const f={values:input.proof||{}},questionEditor={forSave:()=>structuredClone(input.rows)};
const currentChannel=()=>({channel:newDraft.channel,channelId:db.masters['Query Channels'].find(x=>x.active&&x.name===newDraft.channel)?.id});""", SAVE + SWEEP + "return t.id;")
