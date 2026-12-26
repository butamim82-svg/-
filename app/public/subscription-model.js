const count=(value) => {
  if(!Number.isSafeInteger(value) || value<0 || value>99)throw new RangeError('Invalid addition quantity');return value;
};

// Display-only annual quote. This does not calculate payment credit or tax,
// create an order, change entitlements, or activate a subscription.
export function subscriptionQuote(plan,extras,addons) {
  const sites=count(extras.sites),users=count(extras.users);
  const includesSales=Boolean(plan.includesSales);
  const sales=includesSales||extras.sales===true;
  const outlets=sales?count(extras.outlets):0;
  const lines=[{key:'plan',title:plan.name,quantity:1,amount:plan.annualFils}];
  if(sales&&!includesSales)lines.push({key:'sales',title:addons.sales.title,quantity:1,amount:addons.sales.annualFils});
  for(const [key,quantity] of [['sites',sites],['outlets',outlets],['users',users]])if(quantity)lines.push({key,title:addons[key].title,quantity,amount:addons[key].annualFils*quantity});
  const annualFils=lines.reduce((sum,line) => sum+line.amount,0);
  if(!Number.isSafeInteger(annualFils))throw new RangeError('Invalid quote');
  return {annualFils,lines,heads:plan.heads,users:plan.users+users*addons.users.units,sites:plan.sites+sites*addons.sites.units,
    outlets:sales?addons.sales.units+outlets*addons.outlets.units:0,includesSales};
}
