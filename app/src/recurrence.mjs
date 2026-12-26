export const recurrenceCodes=['daily','weekly','fortnightly','monthly','quarterly','half_yearly','yearly','custom'];
export const validRecurrence=(frequency,days) => recurrenceCodes.includes(frequency)
  && (frequency!=='custom' || Number.isInteger(days) && days>=1 && days<=365);

export function nextRecurrenceDay(day,frequency,anchor=day,everyDays=null) {
  if(!validRecurrence(frequency,everyDays))throw new Error('invalid_recurrence');
  const offset={daily:1,weekly:7,fortnightly:14,custom:everyDays}[frequency];
  if(offset)return new Date(Date.parse(day)+offset*86_400_000).toISOString().slice(0,10);
  const months={monthly:1,quarterly:3,half_yearly:6,yearly:12}[frequency];
  const [year,month]=day.split('-').map(Number);
  const last=new Date(Date.UTC(year,month-1+months+1,0)).getUTCDate();
  return new Date(Date.UTC(year,month-1+months,Math.min(Number(anchor.slice(8,10)),last))).toISOString().slice(0,10);
}

export function nextRecurrenceOnOrAfter({startOn,frequency,everyDays}, day) {
  if (startOn >= day) return startOn;
  const interval = { daily: 1, weekly: 7, fortnightly: 14, custom: everyDays }[frequency];
  if (interval) {
    const period = interval * 86_400_000;
    return new Date(Date.parse(startOn) + Math.ceil((Date.parse(day) - Date.parse(startOn)) / period) * period).toISOString().slice(0, 10);
  }
  const months = { monthly: 1, quarterly: 3, half_yearly: 6, yearly: 12 }[frequency];
  const [year, month, anchorDay] = startOn.split('-').map(Number);
  const [toYear, toMonth] = day.split('-').map(Number);
  const offset = Math.floor(((toYear - year) * 12 + toMonth - month) / months) * months;
  const last = new Date(Date.UTC(year, month - 1 + offset + 1, 0)).getUTCDate();
  const next = new Date(Date.UTC(year, month - 1 + offset, Math.min(anchorDay, last))).toISOString().slice(0, 10);
  return next < day ? nextRecurrenceDay(next, frequency, startOn, everyDays) : next;
}
