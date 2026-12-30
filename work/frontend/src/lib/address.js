// A page whose choices live in its address, so refresh, Back and a shared link show the same thing. Its menu link returns to the last ones.
import {useEffect,useState} from 'react';
import {useLocation,useNavigate} from 'react-router-dom';
import {useKept} from '../ui.jsx';

export function useAddress(path,name){
 const here=useLocation(),navigate=useNavigate(),[kept,setKept]=useKept(name,''),[read,setRead]=useState('');
 if(here.search!==read){setRead(here.search);if(here.search)setKept(here.search);}
 useEffect(()=>{if(!here.search&&kept)navigate(path+kept,{replace:true});},[here.search,kept,navigate,path]);
 const params=new URLSearchParams(here.search||kept);
 // Changes are laid over the address of this moment, not over the last drawing of the page. `only` drops everything else.
 const go=(changes,only)=>{
  const next=new URLSearchParams(only?undefined:window.location.search||kept);
  for(const [k,v] of Object.entries(changes))if(v)next.set(k,v);else next.delete(k);
  const text=next.toString();setKept(text&&'?'+text);navigate(path+(text&&'?'+text),{replace:true});
 };
 return [k=>params.get(k)||'',go];
}
