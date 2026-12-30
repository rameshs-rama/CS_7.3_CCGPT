// The "Add questions" dialog, from the ticket, one of its emails or a call. The first question of a new email classifies the ticket.
import {useRef,useState} from 'react';
import {useQueryClient} from '@tanstack/react-query';
import {get,post,reload} from './lib/api.js';
import {fmt} from './lib/format.js';
import {ProofPanel,QuestionEditor,blankProof,newRow,proofForServer} from './questions.jsx';
import {EditForm,Note,useDialogs} from './ui.jsx';

export function useCapture(){
 const {modal,toast,opening}=useDialogs(),client=useQueryClient();
 return async(id,message='',call='')=>{
  try{await opening(()=>get(`/tickets/${id}/forms/questions`,{message,call}),f=>modal(f.initial?'Review questions & classify email':'Add questions · '+id,<AddQuestions id={id} f={f} call={call}/>));}
  catch(e){toast(e.message);reload(client);}
 };
}

function AddQuestions({id,f,call}){
 const {toast}=useDialogs(),client=useQueryClient();
 const editor=useRef(),[rows,setRows]=useState(()=>f.suggested.length?f.suggested.map(q=>newRow({...q,ownerId:f.choices.ownerId,dueAt:f.choices.dueAt},f.choices)):[newRow({},f.choices)]),[proof,setProof]=useState(blankProof),needs=f.manual&&rows.some(r=>r.status==='Answered');
 const save=async(_,{key,at})=>{
  const saved=await post(`/tickets/${id}/questions`,{version:f.version,questions:editor.current.check(),proof:needs?proofForServer(proof):null,messageId:f.message?.id||'',callId:call},key);
  at.close();await reload(client);toast(saved.summary+'. Ticket status unchanged.');
 };
 return <EditForm save={f.initial?'Save questions and classify':'Save questions'} submit={save}>
  <Note>{f.suggested.length?'Suggested from this email. Check, change or remove each suggestion before saving.':'Choose an approved topic for each question, including those answered straight away.'} {f.initial?'The first question sets the ticket category.':'The original ticket category stays unchanged.'}{f.unmatched?.length>0&&<div className="callout warn spaced" id="q-unmatched"><strong>Also in this email, without a suggestion:</strong><ul>{f.unmatched.map((t,i)=><li key={i}>{t}</li>)}</ul>Add a question for each one that needs an answer.</div>}{f.message&&<details><summary>Customer email · {fmt(f.message.at)}</summary><p className="q-email">{f.message.text}</p></details>}{call&&' Linked call '+call}</Note>
  <div id="q-editor" className="wide"><QuestionEditor ref={editor} choices={f.choices} rows={rows} onChange={setRows} channel={f.channel} existingCount={f.existing}/></div>
  {needs&&<ProofPanel proof={proof} onChange={setProof} choices={f.choices} created={f.created}/>}</EditForm>;
}
