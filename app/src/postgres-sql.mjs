// Parameter binding and the explicit legacy SQL surface used during the migration.
// Values are always bound separately; no user data is interpolated into SQL text.
function argumentsOf(text){const out=[];let start=0,depth=0,quote=null;for(let i=0;i<text.length;i++){
 const c=text[i];if(quote){if(c===quote){if(text[i+1]===quote)i++;else quote=null;}continue;}
 if(c==="'"||c==='"'){quote=c;continue;}if(c==='(')depth++;if(c===')')depth--;if(c===','&&!depth){out.push(text.slice(start,i).trim());start=i+1;}
}out.push(text.slice(start).trim());return out;}
function functions(sql){let out='';for(let i=0;i<sql.length;){const c=sql[i];
 if(c==="'"||c==='"'){let end=i+1;for(;end<sql.length;end++)if(sql[end]===c){if(sql[end+1]===c)end++;else{end++;break;}}out+=sql.slice(i,end);i=end;continue;}
 const match=/^[A-Za-z_][A-Za-z_0-9]*/.exec(sql.slice(i));if(!match){out+=c;i++;continue;}
 const word=match[0];let j=i+word.length;while(/\s/.test(sql[j]??'')&&j<sql.length)j++;
 if(sql[j]!=='('){out+=word;i+=word.length;continue;}
 let depth=1,end=j+1,quote=null;for(;end<sql.length;end++){const v=sql[end];if(quote){if(v===quote){if(sql[end+1]===quote)end++;else quote=null;}continue;}
 if(v==="'"||v==='"')quote=v;else if(v==='(')depth++;else if(v===')'&&!--depth)break;}
 const args=argumentsOf(sql.slice(j+1,end)).map(functions),name=word.toLowerCase();let replacement;
 if(name==='json_extract')replacement=`${/(?:Days|\.voided|\.subtotal|\.total|\.grams)'$/.test(args[1])?'json_extract_number':'json_extract_text'}(${args.join(',')})`;
 else if(name==='json_group_array')replacement=`COALESCE(jsonb_agg(${args.join(',')}),'[]'::jsonb)::text`;
 else if(name==='json_object')replacement=`jsonb_build_object(${args.join(',')})`;
 else if(name==='json')replacement=`json_text(${args.join(',')})`;
 else if(name==='date')replacement=`pg_date(${args.join(',')})`;
 else if(name==='strftime')replacement=`pg_strftime(${args.join(',')})`;
 else if(name==='julianday')replacement=`(extract(epoch FROM (${args[0]})::timestamptz)/86400.0+2440587.5)`;
 else if(name==='instr')replacement=`strpos(${args.join(',')})`;
 else if(name==='group_concat')replacement=`string_agg((${args[0]})::text,${args[1]??"','"})`;
 else if((name==='max'||name==='min')&&args.length>1)replacement=`${name==='max'?'greatest':'least'}(${args.join(',')})`;
 else if(name==='sum'&&args.length===1&&/^[\w.]+\s*=\s*'[^']*'$/.test(args[0]))replacement=`count(*) FILTER(WHERE ${args[0]})`;
 else replacement=`${word}${sql.slice(i+word.length,j)}(${args.join(',')})`;
 out+=replacement;i=end+1;
}return out;}
export function compileSql(sql,parameters=[]){
 let source=functions(sql).replace(/\bINSERT\s+OR\s+IGNORE\b/gi,'INSERT');
 if(/\bINSERT\s+OR\s+IGNORE\b/i.test(sql))source=source.replace(/;?\s*$/,' ON CONFLICT DO NOTHING');
 source=source.replace(/\bCOLLATE\s+NOCASE\b/gi,'').replace(/\browid\b/g,'record_order');
 const values=[],named=new Map(),object=parameters.length===1&&parameters[0]&&typeof parameters[0]==='object'&&!Array.isArray(parameters[0])?parameters[0]:null;
 const placeholder=n=>{const value=values[n-1];return '$'+n+(typeof value==='string'?'::text':typeof value==='number'?Number.isInteger(value)?'::bigint':'::double precision':value instanceof Uint8Array?'::bytea':typeof value==='boolean'?'::boolean':'');};
 let index=0,out='',i=0;
 while(i<source.length){const c=source[i];if(c==="'"||c==='"'){let end=i+1;for(;end<source.length;end++)if(source[end]===c){if(source[end+1]===c)end++;else{end++;break;}}out+=source.slice(i,end);i=end;continue;}
  if(source.startsWith('--',i)){const end=source.indexOf('\n',i);if(end<0){out+=source.slice(i);break;}out+=source.slice(i,end);i=end;continue;}
  if(c==='?'){values.push(parameters[index++]);out+=placeholder(values.length);i++;continue;}
  const param=/^\$([A-Za-z_][\w]*)/.exec(source.slice(i));if(param&&object){const key=param[1];if(!named.has(key)){values.push(Object.hasOwn(object,key)?object[key]:object['$'+key]);named.set(key,values.length);}out+=placeholder(named.get(key));i+=param[0].length;continue;}
  const token=/^[A-Za-z_][A-Za-z_0-9]*/.exec(source.slice(i));if(token){const word=token[0];
   if(word.toUpperCase()==='IS'){
    const tail=source.slice(i+word.length),m=/^\s+(NOT\s+)?(?!NULL\b|TRUE\b|FALSE\b|DISTINCT\b|UNKNOWN\b|NOT\b)(?=[?'"\d$A-Za-z_(])/i.exec(tail);
    if(m){out+=m[1]?'IS DISTINCT FROM ':'IS NOT DISTINCT FROM ';i+=word.length+m[0].length;continue;}
   }
   out+=/[a-z]/.test(word)&&/[A-Z]/.test(word)?'"'+word+'"':word;i+=word.length;continue;
  }
  out+=c;i++;
 }
 if(!object&&index!==parameters.length)throw new Error(`SQL parameter count mismatch: expected ${index}, received ${parameters.length}`);
 out=out.replace(/(\$\d+)(\s+IS\s+(?:NOT\s+)?NULL\b)/gi,(all,ref,tail)=>values[Number(ref.slice(1))-1]==null?ref+'::text'+tail:all);
 return {text:out,values};
}
