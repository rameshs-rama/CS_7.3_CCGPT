// Downloads. The server works out the file from its own records and checks the person's access again each time it is opened.
import {useEffect,useRef,useState} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {api,get,post} from './lib/api.js';
import {spot} from './lib/spot.js';
import {Btn,Table,useDialogs} from './ui.jsx';

const plural=(n,unit)=>n+' '+unit+(n===1?'':'s');
const place=f=>'/exports/'+f.id+'/file';
const fileName=f=>f.name+'.'+f.format;

export function useExport(){
 const {modal,toast,once,opening}=useDialogs(),client=useQueryClient();
 return (path,{params={},body={},failed}={})=>once('export',async()=>{
  toast('Preparing the file…',true);
  const asked=new URLSearchParams(Object.entries(params).filter(([,v])=>v)).toString();
  const {visit}=spot;
  try{let opened=false;const f=await opening(()=>post(path+(asked&&'?'+asked),body),f=>{
   opened=true;toast(f.format==='json'?'':'Export ready · '+plural(f.rows,'matching row')+'.');
   if(f.format==='json')modal('Complete demo data · JSON',<Package f={f}/>,<Actions f={f}/>);
   else modal('Export ready · '+plural(f.rows,'row'),<Ready f={f}/>,<Actions f={f} copy/>);
  });
  if(!opened&&spot.visit===visit)toast('Your file is ready · '+f.name+'. Open it in Exports.');}
  catch(e){toast(e.message);failed?.(e);}
  finally{client.invalidateQueries({queryKey:['exports']});}
 },'The file is still being prepared.');
}

const Preview=({f,id,label,all='',...rest})=><div className="spaced"><label htmlFor={id}>{label+(f.cut?' · first part of a long file':all)}</label><textarea id={id} readOnly value={f.preview} {...rest}/></div>;
const Ready=({f})=><><div className="callout good">{f.rows} complete matching {f.rows===1?'row':'rows'} · {f.name}{f.note}. {f.criteria?<><br/>{f.criteria}</>:'Linked IDs and original timestamp offsets are included.'}</div>
 <Preview f={f} id="export-csv" label="CSV preview" all=" · all matching rows" style={{minHeight:170,fontSize:12}}/><p className="field-hint">Download the file, or copy the CSV if your preview browser does not support downloads.</p></>;
const Package=({f})=><><div className="callout">Current review records and retained history across {f.manifest.length} datasets. Credentials, provider payloads, file binaries and transient UI state are excluded. This is a controlled review export, not a restorable production backup.</div>
 <Table headers={['Dataset','Records']}>{f.manifest.map(x=><tr key={x.dataset}><td>{x.dataset}</td><td>{x.rows}</td></tr>)}</Table><Preview f={f} id="demo-data-json" label="JSON preview" all=" · all datasets" style={{minHeight:180}}/></>;

// A refused file is marked as gone wherever the refusal was met, by Copy or by Download.
const gone=problem=>problem.status===403||problem.status===422;
function Actions({f,copy}){
 const [over,setOver]=useState(false);
 return <>{copy&&!over&&<Copy f={f} onGone={()=>setOver(true)}/>}<FileLink f={f} over={over}/></>;
}

function Copy({f,onGone}){
 const {toast,once}=useDialogs(),client=useQueryClient();
 return <Btn label="Copy CSV" action="copy-csv" arg={f.id} onClick={()=>once('copy',async()=>{
  const text=api('GET',place(f),undefined,{raw:true,params:{copy:'true'}}).then(b=>b.text()),plain=text.then(t=>new Blob([t],{type:'text/plain'}));plain.catch(()=>{}); // a refusal is read below
  // Handed over at once: some browsers allow the clipboard only while the press is being answered, not after the file has arrived.
  const put=(async()=>{if(!window.ClipboardItem)return navigator.clipboard.writeText(await text);await navigator.clipboard.write([new ClipboardItem({'text/plain':plain})]);})();
  put.catch(()=>{});
  try{await text;}catch(e){toast(e.message);if(gone(e))onGone();client.invalidateQueries({queryKey:['exports']});return;}
  try{await put;toast('Complete CSV copied.');}catch{toast(f.cut?'This file is too long to copy here. Use Download CSV.':'Select the CSV preview and copy it manually.');}
 },'The copy is still being made.')}/>;
}

// A plain press saves the file here, so a refusal can be read. Opened in another tab, the same address answers with the file or the refusal.
export function FileLink({f,over:refused}){
 const {toast,once}=useDialogs(),client=useQueryClient(),[own,setOwn]=useState(false),over=own||refused,note=useRef();
 useEffect(()=>{if(over&&document.activeElement===document.body)note.current?.focus();},[over]);
 const save=e=>{
  if(e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;
  e.preventDefault();
  once('download-'+f.id,async()=>{
   try{
    const link=document.createElement('a'),url=URL.createObjectURL(await api('GET',place(f),undefined,{raw:true}));
    Object.assign(link,{href:url,download:fileName(f)});link.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
   }catch(problem){toast(problem.message);if(gone(problem))setOwn(true);client.invalidateQueries({queryKey:['exports']});}
  },'The download is still on its way.');
 };
 const label='Download '+f.format.toUpperCase();
 return over?<span className="meta" tabIndex={-1} ref={note}>{label} · no longer available</span>:<a href={'/v1'+place(f)} download={fileName(f)} data-file={f.id} className="primary download-link" onClick={save}>{label}</a>;
}

const looksLikeTicket=q=>/^[a-z0-9]+-[\w-]+$/i.test(q);
// The text is the number of a ticket this person may read, so "Include linked tickets" can be offered.
export function useExactTicket(text,on=true){
 const typed=text.trim(),ask=on&&looksLikeTicket(typed),{data}=useQuery({queryKey:['insights','exact',typed.toLowerCase()],queryFn:()=>get('/insights/exact',{q:typed}),enabled:ask,retry:false});
 return ask&&!!data?.id;
}
