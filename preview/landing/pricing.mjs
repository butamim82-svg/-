export const tiers = [
  { limit: 100, users: 3, price: 199, ar: 'البداية', en: 'Starter', icon: 'leaf', includesSales: false },
  { limit: 200, users: 5, price: 399, ar: 'المزرعة', en: 'Farm', icon: 'barn', includesSales: false },
  { limit: 500, users: 7, price: 599, ar: 'النمو', en: 'Growth', icon: 'chart', includesSales: false },
  { limit: 1000, users: 10, price: 999, ar: 'الأعمال', en: 'Business', icon: 'business', includesSales: true },
];
export const addonPrices={sales:{annualFils:29900,units:1},sites:{annualFils:19900,units:1},outlets:{annualFils:19900,units:1},users:{annualFils:9900,units:5}};

// Standalone design exports use the approved sample values above. The application
// calls this with its public, server-published catalogue before displaying prices.
export function applyPublishedOffers(data){
  if(data?.currency!=='AED'||!Array.isArray(data.plans)||!data.plans.length||!data.addons)throw new Error('Offers unavailable');
  const defaults={start:{en:'Starter',icon:'leaf'},farm:{en:'Farm',icon:'barn'},growth:{en:'Growth',icon:'chart'},business:{en:'Business',icon:'business'}};
  const next=data.plans.map(p=>{if(typeof p.name!=='string'||!Number.isSafeInteger(p.annualFils)||p.annualFils<0||
    ![p.heads,p.users,p.sites].every(v=>Number.isSafeInteger(v)&&v>0))throw new Error('Invalid offer');
    return {code:p.code,limit:p.heads,users:p.users,sites:p.sites,price:p.annualFils/100,includesSales:Boolean(p.includesSales),ar:p.name,...(defaults[p.code.split('-')[0]]??{en:p.name,icon:'barn'})};});
  for(const key of ['sales','sites','outlets','users']){const a=data.addons[key];if(!Number.isSafeInteger(a?.annualFils)||a.annualFils<0||!Number.isInteger(a.units)||a.units<1)throw new Error('Invalid add-on');}
  tiers.splice(0,tiers.length,...next);for(const key of Object.keys(addonPrices))addonPrices[key]={...data.addons[key]};
}

export function validCount(value) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= 0 && n <= 100000 ? n : 0;
}

// Carry only the published plan identity into onboarding; prices and entitlements
// remain authoritative on the server.
export function trialRegistrationHref(tierIndex) {
  const plan=Number.isInteger(tierIndex)?tiers[tierIndex]:null;
  if(typeof plan?.code!=='string'||!plan.code||plan.code.length>120)throw new RangeError('Published plan required');
  return `/?${new URLSearchParams({view:'register',plan:plan.code})}`;
}

// Presentation-only calculation; production must verify prices on the server.
export function quote(tierIndex, extras = {}) {
  if (!Number.isInteger(tierIndex) || !tiers[tierIndex]) throw new RangeError('Invalid plan');
  const tier = tiers[tierIndex];
  const includesSales = Boolean(tier.includesSales);
  const sales = includesSales || extras.sales === true;
  const sites = validCount(extras.sites);
  const outlets = sales ? validCount(extras.outlets) : 0;
  const packs = validCount(extras.users);
  const additions = ((sales && !includesSales ? addonPrices.sales.annualFils : 0) + sites * addonPrices.sites.annualFils + outlets * addonPrices.outlets.annualFils + packs * addonPrices.users.annualFils)/100;
  const total = tier.price + additions;
  return { base: tier.price, additions, total, monthly: total / 12, sales, includesSales, users: tier.users + packs * addonPrices.users.units,
    sites: (tier.sites??1) + sites*addonPrices.sites.units, outlets: sales ? addonPrices.sales.units + outlets*addonPrices.outlets.units : 0, limit: tier.limit };
}
