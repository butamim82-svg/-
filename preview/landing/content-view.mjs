// Published content is always rendered as text, never as executable markup.
export function renderContentText(host,text,document=host.ownerDocument){
  host.replaceChildren();let list=null;
  for(const line of text.split(/\r?\n/)){
    if(!line.trim()){list=null;continue;}
    const heading=/^(#{1,3})\s+(.+)$/.exec(line),item=/^[-*]\s+(.+)$/.exec(line);
    if(heading){const h=document.createElement(heading[1].length===1?'h2':'h3');h.textContent=heading[2];host.append(h);list=null;}
    else if(item){if(!list){list=document.createElement('ul');host.append(list);}const li=document.createElement('li');li.textContent=item[1];list.append(li);}
    else{const p=document.createElement('p');p.textContent=line;host.append(p);list=null;}
  }
}

export function publishedContentClient(fetcher=fetch){
  const cache=new Map(),allowed=new Set(['about','faq','contact','privacy','terms','landing']);
  return (code,language)=>{
    if(!allowed.has(code)||!['ar','en'].includes(language))return Promise.resolve(null);
    const key=code+':'+language;
    if(!cache.has(key))cache.set(key,Promise.resolve().then(()=>fetcher('/api/public/content?'+new URLSearchParams({code,language})))
      .then(async r=>r.ok?await r.json():null).then(page=>page&&typeof page.title==='string'&&typeof page.body==='string'?page:null).catch(()=>null));
    return cache.get(key);
  };
}
