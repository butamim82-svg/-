// Quantities are thousandths of the selling unit; money is integer fils.
export const saleKey = (item) => `${item.batchId}:${item.productId ?? ''}:${item.animalId ?? ''}`;

export function groupCatalog(items) {
  const groups = new Map();
  for (const item of items.filter((row) => !row.animalId && row.remaining > 0)) {
    const key = `${item.productId ?? `milk:${item.species}`}:${item.priceFils}`;
    if (!groups.has(key)) groups.set(key, { ...item, key, remaining: 0, batches: [] });
    const group = groups.get(key);
    group.remaining += item.remaining;
    group.batches.push(item);
  }
  return [...groups.values()];
}

export function allocateCart(cart) {
  return cart.flatMap(({ item, quantity }) => {
    if (!Number.isSafeInteger(quantity) || quantity <= 0 || quantity > item.remaining
      || ((item.packaging || item.animalId) && quantity % 1000 !== 0)
      || (item.animalId && quantity !== 1000)) throw new Error('راجع الكمية المتاحة لكل بند.');
    let needed = quantity;
    const lines = [];
    for (const batch of item.batches ?? [item]) {
      const used = Math.min(needed, batch.remaining);
      if (used) lines.push({ batchId: batch.batchId, productId: batch.productId, priceFils: batch.priceFils,
        quantity: used, ...(batch.animalId ? { animalId: batch.animalId } : {}) });
      needed -= used;
      if (!needed) break;
    }
    if (needed) throw new Error('تغيّر الرصيد المتاح. حدّث قائمة البيع.');
    return lines;
  });
}

export function cartTotals(cart, taxRate) {
  const subtotal = allocateCart(cart).reduce((sum, line) =>
    sum + Number((BigInt(line.priceFils) * BigInt(line.quantity) + 500n) / 1000n), 0);
  const tax = Number((BigInt(subtotal) * BigInt(taxRate) + 5000n) / 10000n);
  return { subtotal, tax, total: subtotal + tax };
}

export function animalQrId(value) {
  return /^ALHADEERA:ANIMAL:([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})$/i.exec(value.trim())?.[1] ?? null;
}
