const zoned=/(Z|[+-]\d{2}:\d{2})$/;
const date=new Intl.DateTimeFormat('en-IN',{day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Kolkata'});
export const fmt=d=>d?date.format(new Date(zoned.test(d)?d:d+'+05:30'))+' IST':'Not recorded';
export const local=d=>new Date(new Date(d).getTime()+19800000).toISOString().slice(0,16);
