import {lazy,Suspense} from 'react';
import {Navigate,Route,Routes,useLocation} from 'react-router-dom';
import Shell from './Shell.jsx';
import {SessionProvider,useMe} from './session.jsx';
import SignIn,{SetPassword} from './pages/SignIn.jsx';
import {Denied,Head} from './ui.jsx';

const screens={new:lazy(()=>import('./pages/NewQuery.jsx')),profile:lazy(()=>import('./pages/Profile.jsx')),users:lazy(()=>import('./pages/Users.jsx')),resets:lazy(()=>import('./pages/Resets.jsx')),'customers/:id?':lazy(()=>import('./pages/Customers.jsx')),'requests/:tab?':lazy(()=>import('./pages/Requests.jsx')),'masters/:section?':lazy(()=>import('./pages/Masters.jsx'))};

function Pending(){
 const me=useMe();
 const page=useLocation().pathname.split('/')[1];
 const row=me.navigation.find(n=>n.page===page);
 if(!row)return <Denied title="Support desk"/>;
 return <><Head title={row.label} sub="This screen is not in the local build yet."/><div className="callout">Its approved behaviour is available in the reference demo. Progress is recorded in work/reports/PROGRESS.md.</div></>;
}
const Home=()=><Navigate to={'/'+useMe().home} replace/>;

export default function App(){
 if(location.pathname==='/set-password')return <SetPassword/>;
 return <SessionProvider signedOut={<SignIn/>}><Shell><Suspense fallback={<p role="status">Loading…</p>}><Routes>
  <Route path="/" element={<Home/>}/>
  {Object.entries(screens).map(([path,Screen])=><Route key={path} path={'/'+path} element={<Screen/>}/>)}
  <Route path="*" element={<Pending/>}/>
 </Routes></Suspense></Shell></SessionProvider>;
}
