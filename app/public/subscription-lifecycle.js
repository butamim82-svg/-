export const subscriptionReadDays=30;
export function subscriptionState(subscription,now=Date.now()){
 const ends=Date.parse(subscription.endsAt??subscription.ends_at),status=subscription.status??subscription.subscriptionStatus;
 if(!Number.isFinite(ends)||status==='stopped'||ends<=Number(now)-subscriptionReadDays*86400000)return 'stopped';
 if(status==='read_only'||ends<=Number(now))return 'read_only';
 return status;
}
