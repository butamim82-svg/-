import { asyncMap } from "./async-collections.mjs";import { createHash } from 'node:crypto';
import { readSheet } from 'read-excel-file/node';
import writeExcelFile from 'write-excel-file/node';

export const openingHerdColumns = [
'الموقع', 'كود الحظيرة', 'الصنف', 'الجنس', 'المصدر',
'السلالة', 'تاريخ الميلاد', 'الحالة الصحية', 'الوزن (كجم)', 'تاريخ الوزن',
'الاستخدام الحالي'];


const species = new Map([
['الضأن', 'sheep'], ['ضان', 'sheep'], ['sheep', 'sheep'],
['الماعز', 'goat'], ['ماعز', 'goat'], ['goat', 'goat'],
['البقر', 'cattle'], ['بقر', 'cattle'], ['cattle', 'cattle'],
['الجمال', 'camel'], ['جمال', 'camel'], ['الإبل', 'camel'], ['camel', 'camel']]
);
const sexes = new Map([['ذكر', 'male'], ['male', 'male'], ['أنثى', 'female'], ['انثى', 'female'], ['female', 'female']]);
const sources = new Map([
['إنتاج المزرعة', 'farm_production'], ['farm_production', 'farm_production'],
['من خارج المزرعة سابقًا', 'outside_farm'], ['من خارج المزرعة سابقا', 'outside_farm'],
['خارج المزرعة', 'outside_farm'], ['outside_farm', 'outside_farm']]
);
const health = new Map([
['غير محددة', 'unknown'], ['unknown', 'unknown'],
['سليم ظاهريًا', 'healthy'], ['سليم ظاهريا', 'healthy'], ['سليم', 'healthy'], ['healthy', 'healthy'],
['يحتاج متابعة', 'needs_attention'], ['needs_attention', 'needs_attention'],
['عزل طبي', 'medical_isolation'], ['medical_isolation', 'medical_isolation']]
);
const uses = new Map([
['غير محدد', 'unspecified'], ['unspecified', 'unspecified'],
['الحوامل', 'pregnant'], ['pregnant', 'pregnant'],
['الفحول', 'sires'], ['sires', 'sires'],
['المواليد', 'newborn'], ['newborn', 'newborn'],
['التزاوج', 'mating'], ['mating', 'mating'],
['العزل الطبي', 'medical_isolation'], ['medical_isolation', 'medical_isolation'],
['عزل الاستقبال', 'arrival_isolation'], ['arrival_isolation', 'arrival_isolation'],
['التسمين', 'fattening'], ['fattening', 'fattening'],
['الإرضاع', 'lactation'], ['lactation', 'lactation'],
['النمو', 'growth'], ['growth', 'growth'],
['الراحة', 'rest'], ['rest', 'rest'],
['الإعداد للتزاوج', 'mating_preparation'], ['mating_preparation', 'mating_preparation']]
);

function cellText(value) {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).trim();
}

// Check the ZIP directory before handing untrusted XLSX bytes to the parser.
function safeZip(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 22 || buffer.length > 10 * 1024 * 1024) return false;
  let end = -1;
  for (let offset = buffer.length - 22; offset >= Math.max(0, buffer.length - 65557); offset--) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) {end = offset;break;}
  }
  if (end < 0) return false;
  const count = buffer.readUInt16LE(end + 10);
  const centralSize = buffer.readUInt32LE(end + 12);
  const centralOffset = buffer.readUInt32LE(end + 16);
  if (count < 1 || count > 200 || centralOffset + centralSize > end) return false;
  let position = centralOffset;
  let totalSize = 0;
  for (let index = 0; index < count; index++) {
    if (position + 46 > end || buffer.readUInt32LE(position) !== 0x02014b50) return false;
    const flags = buffer.readUInt16LE(position + 8);
    const method = buffer.readUInt16LE(position + 10);
    const packed = buffer.readUInt32LE(position + 20);
    const expanded = buffer.readUInt32LE(position + 24);
    const name = buffer.readUInt16LE(position + 28);
    const extra = buffer.readUInt16LE(position + 30);
    const comment = buffer.readUInt16LE(position + 32);
    totalSize += expanded;
    if (flags & 1 || ![0, 8].includes(method) || packed === 0xffffffff || expanded === 0xffffffff ||
    expanded > 4 * 1024 * 1024 || totalSize > 8 * 1024 * 1024 ||
    packed === 0 && expanded > 0 || packed > 0 && expanded / packed > 1000) return false;
    position += 46 + name + extra + comment;
  }
  return position === centralOffset + centralSize;
}

export async function openingHerdTemplate() {
  return Buffer.from(await writeExcelFile([openingHerdColumns], {
    sheet: 'القطيع الافتتاحي', rightToLeft: true, stickyRowsCount: 1,
    columns: openingHerdColumns.map(() => ({ width: 20 }))
  }).toBuffer());
}

export async function openingHerdExportWorkbook(animals) {
  const headers = ['كود الحيوان', 'الصنف', 'الجنس', 'السلالة', 'تاريخ الميلاد',
  'الموقع', 'الحظيرة', 'الوزن (كجم)', 'تاريخ الوزن', 'الحالة الصحية', 'الاستخدام الحالي'];
  const speciesLabels = { sheep: 'الضأن', goat: 'الماعز', cattle: 'البقر', camel: 'الجمال' };
  const sexLabels = { male: 'ذكر', female: 'أنثى' };
  const healthLabels = { unknown: 'غير محددة', healthy: 'سليم ظاهريًا',
    needs_attention: 'يحتاج متابعة', medical_isolation: 'عزل طبي' };
  const rows = [headers, ...(await asyncMap(animals, async (animal) => [
  animal.code, speciesLabels[animal.species] || animal.species,
  sexLabels[animal.sex] || animal.sex, animal.breed || '', animal.birthDate || '',
  animal.siteName || '', animal.penName || 'دون حظيرة',
  animal.weightGrams == null ? '' : String(animal.weightGrams / 1000),
  animal.weightDate || '', healthLabels[animal.healthStatus] || animal.healthStatus,
  (await [...uses].find(([, code]) => code === animal.primaryUseCode))?.[0] || 'غير محدد']
  ))];
  return Buffer.from(await writeExcelFile(rows, { sheet: 'القطيع المسجل', rightToLeft: true,
    stickyRowsCount: 1, columns: headers.map(() => ({ width: 20 })) }).toBuffer());
}

export async function parseOpeningHerdWorkbook(buffer, db, farmId) {
  if (!safeZip(buffer)) return { error: 'invalid_file' };
  let sheet;
  try {sheet = await readSheet(buffer);}
  catch {return { error: 'invalid_file' };}
  const columns = Array.isArray(sheet?.[0]) ? sheet[0].map(cellText) : [];
  const currentHeaders = openingHerdColumns.every((column, index) => columns[index] === column);
  const legacyHeaders = openingHerdColumns.slice(0, -1).every((column, index) => columns[index] === column) &&
  columns[openingHerdColumns.length - 1] === undefined;
  if (!currentHeaders && !legacyHeaders) {
    return { error: 'invalid_columns' };
  }
  const dataRows = sheet.slice(1).map((cells, index) => ({ cells, rowNumber: index + 2 })).
  filter(({ cells }) => cells.some((value) => cellText(value)));
  if (dataRows.length < 1 || dataRows.length > 1000) return { error: 'invalid_rows' };
  const pens = await db.prepare('SELECT id, code FROM pens WHERE farm_id = ? AND status = ?').all(farmId, 'active');
  const sites = await db.prepare('SELECT id, name FROM sites WHERE farm_id = ?').all(farmId);
  const rows = await asyncMap(dataRows, async ({ cells, rowNumber }) => {
    const [site, penCode, animalSpecies, sex, source, breed, birthDate, healthStatus, weightKg, weightDate, primaryUse] =
    openingHerdColumns.map((_, index) => cellText(cells[index]));
    return {
      rowNumber,
      siteId: (await sites.find((item) => item.name.toLocaleLowerCase('ar') === site.toLocaleLowerCase('ar')))?.id || (
      site ? site : ''),
      penId: (await pens.find((item) => item.code.toUpperCase() === penCode.toUpperCase()))?.id || penCode,
      species: species.get(animalSpecies.toLocaleLowerCase('en')) || animalSpecies,
      sex: sexes.get(sex.toLocaleLowerCase('en')) || sex,
      source: sources.get(source.toLocaleLowerCase('en')) || source,
      breed, birthDate,
      healthStatus: health.get(healthStatus.toLocaleLowerCase('en')) || (healthStatus ? healthStatus : 'unknown'),
      primaryUseCode: uses.get(primaryUse.toLocaleLowerCase('en')) || (primaryUse ? primaryUse : 'unspecified'),
      weightKg, weightDate
    };
  });
  return { rows, sha256: createHash('sha256').update(buffer).digest('hex') };
}
