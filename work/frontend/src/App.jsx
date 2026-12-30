import {Component,lazy,Suspense} from 'react';
import {Navigate,Route,Routes,useLocation} from 'react-router-dom';
import Shell from './Shell.jsx';
import {SessionProvider,useMe} from './session.jsx';
import SignIn,{SetPassword} from './pages/SignIn.jsx';
import {Head} from './ui.jsx';

const screens={'developer-tools':lazy(()=>import('./pages/DeveloperTools.jsx')),'v7-plan':lazy(()=>import('./pages/Plan.jsx')),exports:lazy(()=>import('./pages/Exports.jsx')),'ai-insights':lazy(()=>import('./pages/AiInsights.jsx')),insights:lazy(()=>import('./pages/Insights.jsx')),dashboard:lazy(()=>import('./pages/MyWork.jsx')),inbox:lazy(()=>import('./pages/Inbox.jsx')),calls:lazy(()=>import('./pages/Calls.jsx')),reviews:lazy(()=>import('./pages/Reviews.jsx')),knowledge:lazy(()=>import('./pages/Knowledge.jsx')),automation:lazy(()=>import('./pages/Automation.jsx')),connections:lazy(()=>import('./pages/Connections.jsx')),new:lazy(()=>import('./pages/NewQuery.jsx')),profile:lazy(()=>import('./pages/Profile.jsx')),users:lazy(()=>import('./pages/Users.jsx')),resets:lazy(()=>import('./pages/Resets.jsx')),'customers/:id?':lazy(()=>import('./pages/Customers.jsx')),'requests/:tab?':lazy(()=>import('./pages/Requests.jsx')),'logistics/:tab?':lazy(()=>import('./pages/Logistics.jsx')),'tickets/:id?':lazy(()=>import('./pages/Tickets.jsx')),tasks:lazy(()=>import('./pages/Followups.jsx')),'masters/:section?':lazy(()=>import('./pages/Masters.jsx'))};

const Unknown=()=><><Head title="Page not found" sub="There is no page at this address."/><div className="callout warn">Check the address, or choose a page from the menu.</div></>;
// A page that fails says so and leaves the menu usable.
class Guard extends Component{
 state={failed:false,visit:this.props.visit};
 static getDerivedStateFromProps(props,state){return props.visit===state.visit?null:{failed:false,visit:props.visit};}
 static getDerivedStateFromError(){return {failed:true};}
 render(){return this.state.failed?<><Head title="This page could not be shown" sub="Your saved records are unchanged."/><div className="callout error" role="alert">Reload the page, or choose another one from the menu.</div></>:this.props.children;}
}
const Page=({children})=><Guard visit={useLocation().key}>{children}</Guard>;
const Home=()=><Navigate to={'/'+useMe().home} replace/>;

export default function App(){
 if(location.pathname==='/set-password')return <SetPassword/>;
 return <SessionProvider signedOut={<SignIn/>}><Shell><Page><Suspense fallback={<p role="status">Loading…</p>}><Routes>
  <Route path="/" element={<Home/>}/>
  {Object.entries(screens).map(([path,Screen])=><Route key={path} path={'/'+path} element={<Screen/>}/>)}
  <Route path="*" element={<Unknown/>}/>
 </Routes></Suspense></Page></Shell></SessionProvider>;
}
