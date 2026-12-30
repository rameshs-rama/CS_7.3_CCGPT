// Where the person is: which dialog and which page. The server may answer after they have moved on, so an action
// remembers where it began (`stay`). Its answer never closes, replaces or leaves what is open by then.
export const spot={id:0,made:0,asked:0,visit:0,running:new Set(),
 next(){return ++spot.made;},move(id){spot.id=id;},
 stay(){const {id}=spot,path=window.location.pathname;return()=>spot.id===id&&window.location.pathname===path;},
 ask(){const mine=++spot.asked;return()=>spot.asked===mine;}, // only the dialog asked for last is shown
 cancel(){spot.asked++;spot.visit++;spot.running.clear();}}; // signed out, or someone else now: nothing still on its way may open
