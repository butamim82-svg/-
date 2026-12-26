// Sequential collection helpers keep database statements in the intended order within a transaction.
export async function asyncMap(items,fn){const out=[];for(let i=0;i<items.length;i++)out.push(await fn(items[i],i,items));return out;}
export async function asyncSome(items,fn){for(let i=0;i<items.length;i++)if(await fn(items[i],i,items))return true;return false;}
export async function asyncEvery(items,fn){for(let i=0;i<items.length;i++)if(!await fn(items[i],i,items))return false;return true;}
export async function asyncFind(items,fn){for(let i=0;i<items.length;i++)if(await fn(items[i],i,items))return items[i];}
export async function asyncForEach(items,fn){for(let i=0;i<items.length;i++)await fn(items[i],i,items);}
