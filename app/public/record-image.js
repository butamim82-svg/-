export async function prepareRecordImage(file) {
  if (!file?.size) return undefined;
  if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024) {
    throw new Error('اختر صورة JPG أو PNG أو WebP لا تتجاوز 10 ميجابايت قبل الضغط.');
  }
  const response=await fetch('/api/upload-limits');if(!response.ok)throw new Error('تعذر قراءة حدود الصور. أعد المحاولة.');const limits=await response.json();
  const bitmap = await createImageBitmap(file);
  try {
    const ratio = Math.min(1, Math.min(1280,limits.imageDimension) / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
    canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
    const context = canvas.getContext('2d', { alpha: false });
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const image = canvas.toDataURL('image/jpeg', 0.82).split(',')[1];
    if (!image || image.length > Math.ceil(Math.min(1048576,limits.imageBytes)/3)*4) throw new Error('تعذّر ضغط الصورة إلى أقل من 1 ميجابايت.');
    return image;
  } finally { bitmap.close(); }
}

export function recordImageURL(farmId, recordId) {
  return `/api/herd/record-image?${new URLSearchParams({ farmId, recordId })}`;
}
