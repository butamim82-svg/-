// The serial is the farm's existing global record number; the UUID is unchanged.
export const farmCountryPrefixes=Object.freeze({AE:'UAE',SA:'KSA'});
export function formatFarmCode(country,serial){
  if(!/^[A-Z]{2}$/.test(country)||!Number.isSafeInteger(serial)||serial<1)throw new TypeError('Invalid farm code');
  return `F-${farmCountryPrefixes[country]||country}-${String(serial).padStart(6,'0')}`;
}
