export function normalizeVerificationDigits(value) {
  if(typeof value!=='string')return '';
  return value.replace(/[٠-٩]/g,d=>String(d.charCodeAt(0)-0x660))
    .replace(/[۰-۹]/g,d=>String(d.charCodeAt(0)-0x6f0)).replace(/\D/g,'');
}

export function verificationPaste(value,index,size=6) {
  const digits=normalizeVerificationDigits(value).slice(0,size);
  const start=digits.length===size?0:index;
  return {start,digits:digits.slice(0,size-start)};
}
