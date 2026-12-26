import { operationMember, memberCanUseSite } from './farm-operations.mjs';

// A fixed list of operational records. Account credentials, sessions and provider settings have no export route.
const groups = {
  herd: {
    pens: 'SELECT p.* FROM pens p WHERE p.farm_id=? AND p.site_id=? ORDER BY p.code',
    animals: 'SELECT a.* FROM animals a WHERE a.farm_id=? AND a.site_id=? ORDER BY a.code',
    weights: `SELECT w.id,w.animal_id,w.grams,w.measured_on,w.created_at FROM weight_measurements w
      JOIN animals a ON a.id=w.animal_id AND a.farm_id=w.farm_id WHERE a.farm_id=? AND a.site_id=? ORDER BY w.measured_on,w.id`,
    care: `SELECT e.id,e.animal_id,e.kind,e.occurred_on,e.parent_event_id,json(e.details) AS details FROM animal_care_events e
      JOIN animals a ON a.id=e.animal_id AND a.farm_id=e.farm_id WHERE a.farm_id=? AND a.site_id=? ORDER BY e.occurred_on,e.id`
  },
  inventory: {
    purchaseOrders: `SELECT o.id,o.number,o.created_at,s.company AS supplier FROM purchase_orders o
      JOIN suppliers s ON s.id=o.supplier_id WHERE o.farm_id=? AND o.site_id=? ORDER BY o.number`,
    purchaseLines: `SELECT l.id,l.order_id,l.ordered,l.accepted,s.name,s.unit FROM purchase_order_lines l
      JOIN purchase_orders o ON o.id=l.order_id JOIN purchase_order_material_snapshots s ON s.line_id=l.id
      WHERE o.farm_id=? AND o.site_id=? ORDER BY o.number,l.id`,
    purchaseReceipts: `SELECT r.id,r.order_id,r.created_at,l.line_id,l.accepted,l.quantity_milli,l.unit_cost_fils,l.package_cost_fils,l.expires_on
      FROM purchase_receipts r JOIN purchase_orders o ON o.id=r.order_id JOIN purchase_receipt_lines l ON l.receipt_id=r.id
      WHERE o.farm_id=? AND o.site_id=? ORDER BY r.created_at,l.line_id`,
    feedBatches: 'SELECT b.* FROM feed_batches b WHERE b.farm_id=? AND b.site_id=? ORDER BY b.id',
    feedEvents: `SELECT id,kind,event_on,recorded_at,details FROM feed_stock_events WHERE farm_id=? AND site_id=? ORDER BY event_on,id`
  },
  production: {
    manureEstimates: `SELECT * FROM manure_cleaning_estimates WHERE farm_id=? AND site_id=? ORDER BY estimated_on,recorded_at,task_id`,
    manureCollections: `SELECT id,collected_on,species,weight_grams,condition,destination FROM manure_collections
      WHERE farm_id=? AND site_id=? ORDER BY collected_on,id`,
    manureMovements: `SELECT m.* FROM manure_stock_movements m JOIN manure_collections c ON c.id=m.collection_id
      WHERE m.farm_id=? AND c.site_id=? ORDER BY m.recorded_at,m.rowid`,
    milkings: `SELECT m.id,m.pen_id,m.pen_name,m.species,m.milked_on,m.shift,m.total_ml,
      m.withdrawal_mode,m.withdrawal_ml,m.other_discard_ml,m.other_reason,m.recorded_at FROM milkings m
      WHERE m.farm_id=? AND m.site_id=? ORDER BY m.milked_on,m.id`,
    conversions: `SELECT id,number,kind,species,converted_on,notes,loss FROM production_conversions
      WHERE farm_id=? AND site_id=? ORDER BY number`,
    outputs: `SELECT b.*,p.name,p.unit,p.product_type FROM production_output_batches b JOIN production_conversions c ON c.id=b.conversion_id
      JOIN production_products p ON p.id=b.product_id WHERE c.farm_id=? AND c.site_id=? ORDER BY c.number,p.id`,
    productMovements: `SELECT m.* FROM production_product_movements m JOIN production_conversions c ON c.id=m.conversion_id
      WHERE m.farm_id=? AND c.site_id=? ORDER BY m.recorded_at,m.rowid`,
    productCorrections: `SELECT x.* FROM production_output_corrections x JOIN production_conversions c ON c.id=x.conversion_id
      WHERE x.farm_id=? AND c.site_id=? ORDER BY x.recorded_at,x.rowid`,
    productCorrectionRequests: `SELECT r.* FROM production_correction_requests r JOIN production_conversions c ON c.id=r.conversion_id
      WHERE r.farm_id=? AND c.site_id=? ORDER BY r.requested_at,r.rowid`,
    sales: `SELECT receipt FROM production_sales WHERE farm_id=? AND site_id=? ORDER BY number`,
    reservations: `SELECT id,number,customer_id,expires_on,state,revision,snapshot,created_at,updated_at
      FROM farm_sale_reservations WHERE farm_id=? AND site_id=? ORDER BY number`,
    reservationLines: `SELECT l.* FROM farm_reservation_lines l JOIN farm_sale_reservations r ON r.id=l.reservation_id
      WHERE r.farm_id=? AND r.site_id=? ORDER BY r.number,l.line`,
    reservationEvents: `SELECT e.id,e.reservation_id,e.actor_id,e.kind,e.amount_fils,e.payment,e.details,e.recorded_at
      FROM farm_reservation_events e JOIN farm_sale_reservations r ON r.id=e.reservation_id
      WHERE r.farm_id=? AND r.site_id=? ORDER BY e.recorded_at,e.rowid`,
    expenses: `SELECT id,category,paid_on,amount_fils,description,recorded_at,recurrence,ends_on,stopped_on,stopped_at,stopped_by FROM farm_expenses
      WHERE farm_id=? AND site_id=? ORDER BY paid_on,id`
  }
};

export async function farmRecordsExport(db, userId, { farmId, siteId, group }) {return db.withConnection(async () => {
    const owner = await operationMember(db, userId, farmId, ['owner']);
    if (!(await memberCanUseSite(db, owner, farmId, siteId))) return { error: 'not_found' };
    if (!Object.hasOwn(groups, group)) return { error: 'invalid_export_group' };
    const records = {};
    // Export coherent site records from a single read snapshot.
    await db.exec('BEGIN');
    try {
      for (const [name, query] of Object.entries(groups[group])) {
        const rows = await db.prepare(`SELECT * FROM (${query}) LIMIT 20001`).all(farmId, siteId);
        if (rows.length > 20000) return { error: 'export_too_large' };
        records[name] = rows.map((row) => {
          for (const key of ['details', 'receipt', 'snapshot']) if (typeof row[key] === 'string') row[key] = JSON.parse(row[key]);
          return row;
        });
      }
      const site = await db.prepare('SELECT name FROM sites WHERE farm_id=? AND id=?').get(farmId, siteId);
      return { version: 1, group, site: site.name, exportedAt: new Date().toISOString(), records };
    } finally {await db.exec('ROLLBACK');}
  });}

export async function farmExportAttachments(db, userId, { farmId, siteId, group }) {return db.withConnection(async () => {
    const owner = await operationMember(db, userId, farmId, ['owner']);
    if (!(await memberCanUseSite(db, owner, farmId, siteId))) return { error: 'not_found' };
    if (!['herd', 'inventory'].includes(group)) return { error: 'invalid_export_group' };
    const photos = group === 'herd';
    const rows = photos ? await db.prepare(`SELECT i.record_id AS id,length(i.contents) AS size FROM animal_record_images i
    JOIN animals a ON a.id=i.animal_id AND a.farm_id=i.farm_id WHERE i.farm_id=? AND a.site_id=? ORDER BY i.record_id LIMIT 5001`).all(farmId, siteId) : await
    db.prepare(`SELECT o.id,length(d.pdf) AS size FROM purchase_order_documents d JOIN purchase_orders o ON o.id=d.order_id
      WHERE o.farm_id=? AND o.site_id=? AND d.pdf IS NOT NULL ORDER BY o.id LIMIT 5001`).all(farmId, siteId);
    if (!rows.length) return { error: 'no_attachments' };
    if (rows.length > 5000 || rows.reduce((sum, row) => sum + row.size, 0) > 150 * 1024 * 1024) return { error: 'export_too_large' };
    const find = photos ? db.prepare(`SELECT i.contents AS body FROM animal_record_images i JOIN animals a ON a.id=i.animal_id AND a.farm_id=i.farm_id
      WHERE i.record_id=? AND i.farm_id=? AND a.site_id=?`) :
    db.prepare('SELECT d.pdf AS body FROM purchase_order_documents d JOIN purchase_orders o ON o.id=d.order_id WHERE d.order_id=? AND o.farm_id=? AND o.site_id=?');
    return { photos, rows, find: async (id) => {
        const current = await operationMember(db, userId, farmId, ['owner']);
        if (!(await memberCanUseSite(db, current, farmId, siteId))) return null;
        return (await find.get(id, farmId, siteId))?.body;
      } };
  });}

export function tarAttachmentHeader(name, size) {
  const header = Buffer.alloc(512);
  const octal = (value, width) => value.toString(8).padStart(width - 1, '0') + '\0';
  header.write(name, 0, 100, 'ascii');
  header.write(octal(0o600, 8), 100);
  header.write(octal(0, 8), 108);
  header.write(octal(0, 8), 116);
  header.write(octal(size, 12), 124);
  header.write(octal(Math.floor(Date.now() / 1000), 12), 136);
  header.fill(32, 148, 156);
  header.write('0', 156);
  header.write('ustar\0', 257);
  header.write('00', 263);
  const checksum = header.reduce((sum, byte) => sum + byte, 0);
  header.write(checksum.toString(8).padStart(6, '0') + '\0 ', 148);
  return header;
}
