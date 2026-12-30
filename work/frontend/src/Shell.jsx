import {lazy,Suspense,useEffect,useRef,useState} from 'react';
import {useLocation,useNavigate} from 'react-router-dom';
import {useQuery} from '@tanstack/react-query';
import {get} from './lib/api.js';
import {MarketAlert} from './referral.jsx';
import {Reminders} from './reminders.jsx';
import {useSession} from './session.jsx';
import {Btn,keepPlace,useDialogs} from './ui.jsx';

const Journeys=lazy(()=>import('./journeys.jsx').then(m=>({default:m.Journeys}))),SampleStop=lazy(()=>import('./journeys.jsx').then(m=>({default:m.SampleStop})));
// Category and Product Management are shortcuts into the Master data screen.
const PATHS={'category-shortcut':'masters/categories','product-shortcut':'masters/products'};
export const pathOf=page=>'/'+(PATHS[page]||page);

// Customers and tickets from any screen. Results always come from the server for the signed-in account.
function GlobalSearch({read,visit}){
 const navigate=useNavigate(),box=useRef();
 const [text,setText]=useState(''),[q,setQ]=useState('');
 useEffect(()=>{const t=setTimeout(()=>setQ(text.trim()),300);return()=>clearTimeout(t);},[text]);
 const ask=read&&q.length>1;
 const {data,error}=useQuery({queryKey:['search',q],queryFn:()=>get('/search',{q}),enabled:ask});
 const clear=()=>{setText('');setQ('');};
 // Opening another page empties the search, unless the person is already typing the next one while that page loads.
 useEffect(()=>{if(document.activeElement!==box.current)clear();},[visit]);
 const go=to=>{clear();navigate(to);};
 const shut=e=>{if(e.key==='Escape'){clear();box.current.focus();}};
 return <><div className="global-search"><span aria-hidden="true">⌕</span><input id="global-search" ref={box} aria-label="Search all records" autoComplete="off" placeholder={read?'Search email, phone, ticket, order or RMA...':'Customer search unavailable for this role'} disabled={!read} value={text} onChange={e=>setText(e.target.value)} onKeyDown={shut}/></div>
  {ask&&(data||error)&&<div className="search-results" role="region" aria-label="Search results" onKeyDown={shut}><div className="card-head"><h3>Search results</h3><Btn label="Close" action="search-close" cls="small quiet" onClick={clear}/></div>
   {error&&<div className="empty" role="alert">{error.message}</div>}
   {data?.customers.map(c=><Btn key={c.id} action="customer" arg={c.id} onClick={()=>go('/customers/'+c.id)}>{c.name} <span className="meta">{c.email} · {c.id} · Choose this customer</span></Btn>)}
   {data?.tickets.map(t=><Btn key={t.id} action="ticket" arg={t.id} onClick={()=>go('/tickets/'+t.id)}>{t.id} · {t.subject}<span className="meta">{t.customer} · {t.order||'No order linked'}</span></Btn>)}
   {data&&!data.customers.length&&!data.tickets.length&&<div className="empty">No match. Use New Query to record a new customer.</div>}</div>}</>;
}

export default function Shell({children}){
 const {me,mode,signOut,switchTo}=useSession();
 const {toast,close}=useDialogs();
 const navigate=useNavigate();
 const {pathname,key:visit}=useLocation();
 const [menu,setMenu]=useState(false),toggle=useRef(),main=useRef();
 const demo=mode==='demo';
 const accounts=useQuery({queryKey:['demo-accounts'],queryFn:()=>get('/demo/accounts'),enabled:demo});
 const read=me.grants.includes('read');
 const first=useRef(true);
 useEffect(()=>{window.scrollTo(0,0);if(first.current)first.current=false;else keepPlace();},[pathname]);
 useEffect(()=>{document.body.classList.toggle('menu-open',menu);return()=>document.body.classList.remove('menu-open');},[menu]);
 useEffect(()=>{if(!menu)return;const esc=e=>{if(e.key==='Escape'){setMenu(false);toggle.current.focus();}};addEventListener('keydown',esc);return()=>removeEventListener('keydown',esc);},[menu]);
 const go=page=>{if(menu)main.current.focus({preventScroll:true});setMenu(false);navigate(pathOf(page));window.scrollTo(0,0);};
 const change=async e=>{
  const row=accounts.data.accounts.find(a=>a.id===e.target.value);
  close();
  try{if(!await switchTo(row.id))return;navigate('/');toast('Demo view: '+row.name+'. Your records are kept. Reopen the request to continue.');}
  catch(error){toast(error.message);}
 };
 // The two shortcuts lead into Master data. Whoever has them sees the shortcut marked, everyone else Master data itself.
 const shortcut=me.navigation.some(n=>PATHS[n.page])&&{'/masters':'category-shortcut','/masters/categories':'category-shortcut','/masters/products':'product-shortcut'}[pathname];
 const active=page=>shortcut?page===shortcut:pathname===pathOf(page)||pathname.startsWith('/'+page+'/');
 return <>
  <aside className={'sidebar'+(menu?' open':'')}>
   <div className="brand"><img width="52" height="64" src="/assets/phoenix-gravity-white.png" alt="Phoenix Gravity"/><div>Support<br/>Desk</div></div>
   <nav className="nav-scroll" aria-label="Main navigation" id="main-nav">
    {me.navigation.map((n,i)=>{
     const group=n.group||'';
     return <div key={n.page} style={{display:'contents'}}>{group&&<div className="nav-group">{group}</div>}
      <button data-nav={n.page} className={'nav-item '+(active(n.page)?'active':'')} aria-current={active(n.page)?'page':undefined} onClick={()=>go(n.page)} tabIndex={0} data-index={i}><span aria-hidden="true">{n.icon}</span>{n.label}</button></div>;
    })}
   </nav>
   <div className="sidebar-bottom"><div className="who"><span className="avatar">{me.name.slice(0,2).toUpperCase()}</span><div><strong>{me.name}</strong><div className="meta">{me.roleNames}</div></div></div>
    <footer className="desk-owner">© Owned by RAMA Pure Water Pvt Ltd</footer></div>
  </aside>
  <div className="main-shell">
   <header className="topbar">
    <img className="desk-mobile-logo" src="/assets/phoenix-gravity.png" alt="Phoenix Gravity" width="34" height="42"/>
    <button type="button" ref={toggle} data-act="menu" className="mobile-toggle" aria-label="Menu" aria-expanded={menu} aria-controls="main-nav" onClick={()=>setMenu(!menu)}>☰</button>
    <GlobalSearch key={me.id} visit={visit} read={read}/>
    {demo&&<><label className="demo-role-label" htmlFor="demo-user">Demo role</label>
     <select id="demo-user" className="role-control" aria-label="Demo role — switch view" value={me.id} onChange={change}>
      {(accounts.data?.accounts||[{id:me.id,name:me.name,roles:[me.roleNames],scope:me.scope}]).map(u=><option key={u.id} value={u.id}>{u.name} · {u.roles.join(' + ')} · {u.scope}</option>)}
     </select></>}
    <span className={demo?'demo-role-summary':'account-summary'}>{me.name} · {me.roleNames} · {me.scope}</span>
    {read&&<Reminders key={me.id} me={me}/>}
    {demo&&read&&<Suspense fallback={null}><Journeys key={me.id}/><SampleStop/></Suspense>}
    {!demo&&<Btn label="Sign out" action="sign-out" onClick={signOut}/>}
   </header>
   <div className="demo-strip"><span><strong>Version 7.4 · {demo?'Demo':'Local desk'}</strong> <span className="long">· Synthetic data · No live email, AI, reviews or calls · Changes are saved on this computer</span></span></div>
   <main id="main" ref={main} className="content" tabIndex={-1}>{read&&<MarketAlert key={me.id}/>}{children}</main>
  </div>
 </>;
}
