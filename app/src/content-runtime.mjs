import {contentCatalog,validateContent,contentVariables} from '../public/content-catalog.js';
import {readContentReference} from './content-reference.mjs';

export function substituteContent(text,values,{subject=false}={}){
  return text.replace(/\{\{([^{}]+)\}\}/g,(_,key)=>{
    if(!Object.hasOwn(values,key)||values[key]==null)throw new Error('missing_template_value');
    const value=String(values[key]);return subject?value.replace(/[\r\n\0]/g,' '):value;
  });
}

export async function renderPublishedContent(db,code,language,values={},fallback=null){
  const definition=Object.hasOwn(contentCatalog,code)?contentCatalog[code]:null;if(!definition)throw new Error('unknown_content');
  const lang=language==='en'?'en':'ar';
  const template=await db.prepare("SELECT id,title,body,version,language FROM platform_content_versions WHERE code=? AND state='published' AND language IN (?, 'ar') ORDER BY CASE WHEN language=? THEN 0 ELSE 1 END LIMIT 1").get(code,lang,lang);
  let selected=template;
  if(selected&&validateContent(code,selected.title,selected.body,{publish:true}).length)selected=null;
  if(!selected&&fallback)selected={...fallback,version:null,language:lang};
  if(!selected)return null;
  // Unknown or missing values never disappear silently from a live document.
  for(const key of contentVariables(selected.title+'\n'+selected.body))if(!definition.variables.includes(key)||!Object.hasOwn(values,key)||values[key]==null)throw new Error('missing_template_value');
  return {code,version:selected.version,language:selected.language,title:substituteContent(selected.title,values,{subject:true}),text:substituteContent(selected.body,values)};
}

export async function operationalContent(db,code,language,values){
  if(!Object.hasOwn(contentCatalog,code)||!['mail','document'].includes(contentCatalog[code].kind))throw new Error('unknown_content');
  const reference=await readContentReference(code,language);
  return renderPublishedContent(db,code,language,values,reference);
}

export async function supplierContentLanguage(db,supplierId){
  const preference=await db.prepare('SELECT language FROM supplier_content_preferences WHERE supplier_id=?').get(supplierId);
  return preference?.language==='en'?'en':'ar';
}

export async function userContentLanguage(db,{userId,email}={}){
  const row=await db.prepare('SELECT p.language FROM user_content_preferences p JOIN users u ON u.id=p.user_id WHERE u.id=? OR u.email=? LIMIT 1').get(userId??null,email??null);
  return row?.language==='en'?'en':'ar';
}
