// Ticket list shared by the dashboard, customer history and ticket search.
import {useNavigate} from 'react-router-dom';
import {Badge,Btn,Table} from './ui.jsx';

export function TicketRows({rows}){
 const navigate=useNavigate();
 return <Table headers={['Ticket / customer','Subject / category','Assigned to','Status / next action']}>{rows.map(t=><tr key={t.id}>
  <td><Btn label={t.id} action="ticket" arg={t.id} cls="link" onClick={()=>navigate('/tickets/'+t.id)}/><span className="sub">{t.customer}</span></td>
  <td>{t.subject}<span className="sub">{t.category}</span>{t.questions&&<span className="sub">{t.questions}</span>}</td>
  <td>{t.owner}<span className="sub">{t.worker?'Working now: '+t.worker:'No active worker'}</span></td>
  <td><Badge>{t.status}</Badge>{t.decisions.map((d,i)=><span key={i} className="decision-line"><Badge>{d.kind+': '+d.status}</Badge>{d.reason&&<span className="sub">{d.reason}</span>}</span>)}<span className="sub">{t.nextAction}</span></td></tr>)}</Table>;
}
