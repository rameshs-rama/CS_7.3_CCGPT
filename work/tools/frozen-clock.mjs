// Replaces the no-argument Date constructor and Date.now with a controllable instant.
const Real=globalThis.Date;let at=null;
class Frozen extends Real{constructor(...a){a.length?super(...a):super(at??Real.now());}static now(){return at??Real.now();}}
export function freezeClock(value){at=value==null?null:new Real(value).getTime();globalThis.Date=at===null?Real:Frozen;}
