const day=86400000;
const datePattern=/^\d{4}-\d{2}-\d{2}$/;
export function validDay(value){return typeof value==='string'&&datePattern.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;}
function parts(value,zone){const formatter=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});return Object.fromEntries(formatter.formatToParts(new Date(value)).filter(p=>p.type!=='literal').map(p=>[p.type,Number(p.value)]));}
function localInstant(p,zone){let value=Date.UTC(p.year,p.month-1,p.day,p.hour??0,p.minute??0,p.second??0);const nominal=value;
 for(let n=0;n<4;n++){const local=parts(value,zone),offset=Date.UTC(local.year,local.month-1,local.day,local.hour,local.minute,local.second)-value,next=nominal-offset;if(next===value)return new Date(value).toISOString();value=next;}
 throw Error('invalid_retention_timezone');
}
export function retentionDeadline(basis,years,zone,{yearEnd=false}={}){
 if(typeof basis!=='string'||!Number.isInteger(years)||years<1||years>100)throw Error('invalid_retention_basis');
 const dateOnly=validDay(basis);if(!dateOnly&&!/^\d{4}-\d{2}-\d{2}T/.test(basis)||!Number.isFinite(Date.parse(basis)))throw Error('invalid_retention_basis');
 const p=dateOnly?{year:Number(basis.slice(0,4)),month:Number(basis.slice(5,7)),day:Number(basis.slice(8,10)),hour:0,minute:0,second:0}:parts(basis,zone);
 if(yearEnd)return localInstant({year:p.year+years+1,month:1,day:1},zone);
 const year=p.year+years,lastDay=new Date(Date.UTC(year,p.month,0)).getUTCDate(),result={...p,year,day:Math.min(p.day,lastDay)};
 // A date-only source stays available through its full anniversary day.
 if(dateOnly){const next=new Date(Date.UTC(result.year,result.month-1,result.day+1));result.year=next.getUTCFullYear();result.month=next.getUTCMonth()+1;result.day=next.getUTCDate();}
 const instant=localInstant(result,zone);
 return dateOnly?instant:new Date(Date.parse(instant)+new Date(basis).getUTCMilliseconds()).toISOString();
}
export const remainingDays=(deadline,now)=>Math.max(0,Math.ceil((Date.parse(deadline)-new Date(now).getTime())/day));
