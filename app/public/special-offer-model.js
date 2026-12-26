export const validFils = (v) => Number.isSafeInteger(v) && v>=0 && v<=100_000_000;
export const integerIn = (v,min,max) => Number.isSafeInteger(v) && v>=min && v<=max;
const finite=(n,min,max)=>typeof n==='number'&&Number.isFinite(n)&&n>=min&&n<=max;

export function calculateSpecialOffer(input) {
  if(!input||!integerIn(input.heads,1001,1_000_000)||!integerIn(input.users,1,10000)||!integerIn(input.sites,1,1000)||
    !integerIn(input.outlets,0,1000)||typeof input.sales!=='boolean'||!input.sales&&input.outlets!==0||
    !integerIn(input.years,1,5)||!integerIn(input.retentionYears,1,10)||!finite(input.perHeadMb,0.01,100000)||
    !finite(input.sharedMb,0,1e8)||!validFils(input.hostingAnnualFils)||input.hostingAnnualFils===0||
    !finite(input.hostingCapacityGb,1,1e6)||!validFils(input.minimumHostingFils)||
    !integerIn(input.marginBps,0,9500)||!integerIn(input.discountBps,0,1000)||!integerIn(input.taxBps,0,10000)||
    typeof input.reference!=='string'||input.reference.trim().length<3||input.reference.length>300||
    !/^\d{4}-\d{2}-\d{2}$/.test(input.verifiedOn??'')||!Number.isFinite(Date.parse(input.verifiedOn))||
    input.verifiedOn>new Date(Date.now()+4*3600000).toISOString().slice(0,10)||
    !Array.isArray(input.services)||input.services.length>5)return {error:'invalid_special_offer'};
  const services=[];
  for(const service of input.services){
    if(typeof service?.name!=='string'||service.name.trim().length<2||service.name.length>80||
      !integerIn(service.platformAnnualUnits,1,1e12)||!integerIn(service.freeAnnualUnits,0,1e12)||
      !integerIn(service.farmAnnualUnits,0,service.platformAnnualUnits)||!finite(service.unitCostFils,0,1e6)||!validFils(service.fixedAnnualFils))return {error:'invalid_special_offer'};
    // The free tier is deducted from the platform total once, then the cost is allocated.
    const platformCost=Math.max(0,service.platformAnnualUnits-service.freeAnnualUnits)*service.unitCostFils+service.fixedAnnualFils;
    services.push({name:service.name.trim(),annualFils:Math.ceil(platformCost*service.farmAnnualUnits/service.platformAnnualUnits)});
  }
  const storageGb=(input.heads*input.perHeadMb*input.retentionYears+input.sharedMb)/1024;
  const hostingAnnualFils=Math.max(input.minimumHostingFils,Math.ceil(input.hostingAnnualFils/input.hostingCapacityGb*storageGb));
  const apiAnnualFils=services.reduce((n,s)=>n+s.annualFils,0),annualTechnicalFils=hostingAnnualFils+apiAnnualFils;
  const annualPriceFils=Math.ceil(annualTechnicalFils/(1-input.marginBps/10000));
  const baseFils=annualPriceFils*input.years,discountFils=Math.floor(baseFils*input.discountBps/10000),netFils=baseFils-discountFils;
  const taxFils=Math.round(netFils*input.taxBps/10000),totalFils=netFils+taxFils;
  if(![annualTechnicalFils,annualPriceFils,baseFils,totalFils].every(validFils))return {error:'invalid_special_offer'};
  return {storageGb:Number(storageGb.toFixed(3)),hostingAnnualFils,apiAnnualFils,services,annualTechnicalFils,annualPriceFils,
    baseFils,discountFils,netFils,taxFils,totalFils,currency:'AED',years:input.years,
    marginAfterDiscountBps:netFils?Math.round((netFils-annualTechnicalFils*input.years)/netFils*10000):0,
    hostingUpgradeReview:storageGb>input.hostingCapacityGb};
}

