import {platformValue} from './platform-control.mjs';
import {settingDefaults} from '../public/platform-control-model.js';
export const recordImageLimits=db=>platformValue(db,'upload_limits',settingDefaults('upload_limits'));
const hardMaxBytes = 1024 * 1024;
const frameMarkers = new Set([0xc0, 0xc1, 0xc2]);

export function recordImage(value,limits={}) {
  const maxBytes=Math.min(hardMaxBytes,limits.imageBytes??hardMaxBytes),dimension=Math.min(1280,limits.imageDimension??1280);
  if (typeof value !== 'string' || !value || value.length > Math.ceil(maxBytes / 3) * 4 ||
  !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null;
  const bytes = Buffer.from(value, 'base64');
  if (bytes.length < 16 || bytes.length > maxBytes || bytes.toString('base64') !== value ||
  bytes.readUInt16BE(0) !== 0xffd8 || bytes.readUInt16BE(bytes.length - 2) !== 0xffd9) return null;
  let offset = 2;
  while (offset + 4 < bytes.length && bytes[offset] === 0xff) {
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (offset + 2 >= bytes.length || marker === 0xda || marker === 0xd9) return null;
    const segmentLength = bytes.readUInt16BE(offset);
    if (segmentLength < 2 || offset + segmentLength > bytes.length) return null;
    if (frameMarkers.has(marker) && segmentLength >= 8) {
      const height = bytes.readUInt16BE(offset + 3),width = bytes.readUInt16BE(offset + 5);
      return width > 0 && height > 0 && width <= dimension && height <= dimension ? bytes : null;
    }
    offset += segmentLength;
  }
  return null;
}

export async function storeRecordImage(db, kind, id, farmId, animalId, bytes) {return db.withConnection(async () => {
    if (bytes) await db.prepare(`INSERT INTO animal_record_images(record_id,record_kind,farm_id,animal_id,contents)
    VALUES (?,?,?,?,?)`).run(id, kind, farmId, animalId, bytes);
  });}

export async function readRecordImage(db, userId, farmId, recordId) {return db.withConnection(async () => {
    return await db.prepare(`SELECT i.contents FROM animal_record_images i
    JOIN animals a ON a.id = i.animal_id AND a.farm_id = i.farm_id
    JOIN farm_memberships m ON m.farm_id = a.farm_id AND m.user_id = ? AND m.status = 'active'
    JOIN member_sites ms ON ms.farm_id = a.farm_id AND ms.site_id = a.site_id AND ms.membership_id = m.id
    WHERE i.farm_id = ? AND i.record_id = ? AND (
      m.role IN ('owner','manager','worker','pastor') OR
      (m.role = 'visiting_vet' AND i.record_kind = 'care' AND a.status = 'active'
        AND m.vet_access_until > ? AND a.id IN (SELECT value FROM json_each(m.vet_animals_json)))
    )`).get(userId, farmId, recordId, new Date().toISOString());
  });}
