import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { normalizeEmail, normalizePhone } from './auth.mjs';
import { createPurchaseOrder, purchaseDocument, saveMaterial, saveSupplier } from './procurement.mjs';
import { deliverPurchaseOrder } from './purchase-document.mjs';
import { subscriptionLimitSql } from './pilot-entitlements.mjs';

const dubaiDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai', year: 'numeric', month: '2-digit', day: '2-digit' });
const uuidRe = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const singleMailbox = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const tokenHash = (value) => createHash('sha256').update(value).digest('hex');

const speciesAr = { sheep: 'الضأن', goat: 'الماعز', cattle: 'الأبقار', camel: 'الإبل' };
const packageAr = {
  sack: 'كيس', bag: 'كيس', bundle: 'ربطة', carton: 'كرتون',
  tank: 'خزان', bottle: 'عبوة', vial: 'قنينة', box: 'صندوق',
  gallon: 'جالون', barrel: 'برميل', roll: 'لفة',
};
const unitAr = { kg: 'كجم', g: 'جم', l: 'لتر', ml: 'مل', piece: 'قطعة', pair: 'زوج', m: 'متر' };

function addDaysIso(baseDateStr, days) {
  const ms = Date.parse(`${baseDateStr}T00:00:00Z`) + days * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

function validFutureDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const end = new Date(`${value}T20:00:00Z`);
  if (!Number.isFinite(end.valueOf()) || end.toISOString().slice(0, 10) !== value || end <= new Date()) return null;
  return end.toISOString();
}

async function activeMember(db, userId, farmId, allowedRoles) {
  if (typeof farmId !== 'string' || !farmId) return null;
  const row = await db.prepare(`SELECT m.id, m.role, u.display_name AS name
    FROM farm_memberships m JOIN users u ON u.id = m.user_id
    WHERE m.farm_id = ? AND m.user_id = ? AND m.status = 'active' LIMIT 1`).get(farmId, userId);
  if (!row || !allowedRoles.includes(row.role)) return null;
  return row;
}

async function seatUsage(db, farmId, now) {
  const active = (await db.prepare("SELECT COUNT(*) AS n FROM farm_memberships WHERE farm_id = ? AND status = 'active'").get(farmId)).n;
  const pending = (await db.prepare("SELECT COUNT(*) AS n FROM farm_invitations WHERE farm_id = ? AND status = 'pending' AND expires_at > ?").get(farmId, now)).n;
  return active + pending;
}

export async function quickRequestVisitingVet(db, userId, input, { sendMail = null, publicOrigin = '' } = {}) {
  return db.withConnection(async () => {
    const farmId = typeof input?.farmId === 'string' ? input.farmId.trim() : '';
    const member = await activeMember(db, userId, farmId, ['owner', 'manager']);
    if (!member) return { error: 'not_found' };

    const rawCases = Array.isArray(input.caseIds) ? input.caseIds : [];
    const caseIds = [...new Set(rawCases.filter((id) => typeof id === 'string' && uuidRe.test(id)))].slice(0, 50);
    if (!caseIds.length) return { error: 'invalid_cases' };

    // Resolve access duration (either durationDays 1..60 or explicit vetUntil YYYY-MM-DD)
    const today = dubaiDate.format(new Date());
    let vetUntilDate = null;
    if (typeof input.vetUntil === 'string' && input.vetUntil.trim()) {
      vetUntilDate = input.vetUntil.trim();
    } else {
      const days = Number(input.durationDays ?? 3);
      if (!Number.isInteger(days) || days < 1 || days > 60) return { error: 'invalid_duration' };
      vetUntilDate = addDaysIso(today, days);
    }
    const vetAccessUntilIso = validFutureDate(vetUntilDate);
    if (!vetAccessUntilIso) return { error: 'invalid_duration' };

    // Load and verify open illness cases within member's allowed sites
    const placeholders = caseIds.map(() => '?').join(',');
    const cases = await db.prepare(`SELECT e.id AS "caseId", e.animal_id AS "animalId",
      a.code AS "animalCode", a.species, a.site_id AS "siteId", s.name AS "siteName",
      s.latitude, s.longitude, p.name AS "penName",
      json_extract(e.details, '$.title') AS title, e.occurred_on AS date
      FROM animal_care_events e
      JOIN animals a ON a.id = e.animal_id AND a.farm_id = e.farm_id
      JOIN member_sites ms ON ms.farm_id = a.farm_id AND ms.site_id = a.site_id AND ms.membership_id = ?
      JOIN sites s ON s.id = a.site_id
      LEFT JOIN pens p ON p.id = a.current_pen_id
      WHERE e.farm_id = ? AND a.status = 'active' AND e.kind = 'illness'
        AND json_extract(e.details, '$.voided') IS NOT 1
        AND NOT EXISTS (
          SELECT 1 FROM animal_care_events closed
          WHERE closed.kind = 'recovery' AND closed.parent_event_id = e.id
            AND json_extract(closed.details, '$.voided') IS NOT 1
        )
        AND e.id IN (${placeholders})`).all(member.id, farmId, ...caseIds);
    if (!cases.length) return { error: 'no_open_cases' };

    // Resolve or create vet supplier
    let supplierId = typeof input.supplierId === 'string' && input.supplierId.trim() ? input.supplierId.trim() : null;
    let vet = null;
    if (supplierId) {
      vet = await db.prepare("SELECT id, company, contact, mobile, email FROM suppliers WHERE id = ? AND farm_id = ? AND category = 'vet'")
        .get(supplierId, farmId);
      if (!vet) return { error: 'invalid_vet' };
    } else if (input.newVet && typeof input.newVet === 'object') {
      const company = typeof input.newVet.name === 'string' ? input.newVet.name.trim() : '';
      const email = typeof input.newVet.email === 'string' ? input.newVet.email.trim() : '';
      const mobile = typeof input.newVet.phone === 'string' ? input.newVet.phone.trim() : '';
      if (!company || (!email && !mobile)) return { error: 'invalid_vet' };
      const saved = await saveSupplier(db, userId, {
        farmId, category: 'vet', company, contact: company, mobile, officePhone: '', email, address: '', notes: 'طبيب زائر',
      });
      if (saved.error) {
        if (saved.error === 'duplicate_supplier') {
          vet = await db.prepare("SELECT id, company, contact, mobile, email FROM suppliers WHERE farm_id = ? AND category = 'vet' AND lower(company) = lower(?) LIMIT 1")
            .get(farmId, company);
        }
        if (!vet) return { error: saved.error };
      } else {
        vet = await db.prepare('SELECT id, company, contact, mobile, email FROM suppliers WHERE id = ? AND farm_id = ?').get(saved.id, farmId);
      }
      supplierId = vet.id;
    } else {
      return { error: 'invalid_vet' };
    }

    const farm = await db.prepare(`SELECT f.id, f.name, f.contact_phone AS phone, u.display_name AS ownerName,
      ${subscriptionLimitSql('sub', 'p', 'users')} AS "userLimit"
      FROM farms f JOIN users u ON u.id = f.owner_user_id
      LEFT JOIN subscriptions sub ON sub.farm_id = f.id
      LEFT JOIN plan_versions p ON p.code = sub.plan_code
      WHERE f.id = ? ORDER BY sub.created_at DESC LIMIT 1`).get(farmId);

    const animalIds = [...new Set(cases.map((c) => c.animalId))];
    const siteIds = [...new Set(cases.map((c) => c.siteId))];
    const grantSystemAccess = input.grantSystemAccess !== false && member.role === 'owner';

    const vetEmail = normalizeEmail(vet.email || '');
    const vetPhone = normalizePhone(vet.mobile || '');
    const now = new Date().toISOString();

    let accessMode = 'visit_only';
    let inviteUrl = null;
    let accessNote = null;

    if (grantSystemAccess && (vetEmail || vetPhone)) {
      // Check if this vet already has a membership on the farm
      const existingMember = await db.prepare(`SELECT m.id, m.role, m.status, m.vet_access_until AS "vetUntil",
        m.vet_animals_json AS "vetAnimals"
        FROM farm_memberships m JOIN users u ON u.id = m.user_id
        WHERE m.farm_id = ? AND ((? <> '' AND u.email = ?) OR (? <> '' AND u.phone = ?))
        LIMIT 1`).get(farmId, vetEmail || '', vetEmail || '', vetPhone || '', vetPhone || '');

      if (existingMember && existingMember.role === 'visiting_vet') {
        const mergedAnimals = [...new Set([
          ...(JSON.parse(existingMember.vetAnimals || '[]')),
          ...animalIds,
        ])].slice(0, 200);
        const targetUntil = existingMember.vetUntil && existingMember.vetUntil > vetAccessUntilIso
          ? existingMember.vetUntil
          : vetAccessUntilIso;
        await db.exec('BEGIN IMMEDIATE');
        try {
          await db.prepare(`UPDATE farm_memberships
            SET status = 'active', disabled_reason = NULL, disabled_at = NULL, reactivated_at = ?,
                vet_access_until = ?, vet_animals_json = ?
            WHERE id = ? AND farm_id = ?`).run(now, targetUntil, JSON.stringify(mergedAnimals), existingMember.id, farmId);
          for (const sid of siteIds) {
            await db.prepare('INSERT INTO member_sites (farm_id, membership_id, site_id) VALUES (?, ?, ?) ON CONFLICT DO NOTHING')
              .run(farmId, existingMember.id, sid);
          }
          await db.exec('COMMIT');
          accessMode = 'updated_member';
        } catch (err) {
          await db.exec('ROLLBACK');
          throw err;
        }
      } else if (!existingMember) {
        const contactMethod = vetEmail ? 'email' : 'phone';
        const contactVal = vetEmail || vetPhone;
        await db.exec('BEGIN IMMEDIATE');
        try {
          // Revoke any older pending visiting_vet invite for the same contact so we issue a fresh scoped link
          await db.prepare(`UPDATE farm_invitations SET status = 'revoked'
            WHERE farm_id = ? AND role = 'visiting_vet' AND status = 'pending'
              AND ${contactMethod} = ?`).run(farmId, contactVal);

          const usedSeats = await seatUsage(db, farmId, now);
          if (farm?.userLimit && usedSeats >= farm.userLimit) {
            await db.exec('ROLLBACK');
            accessMode = 'seat_limit_reached';
            accessNote = 'وصلت المزرعة للحد الأقصى لعدد المستخدمين في الباقة؛ تم إرسال طلب الزيارة بدون رابط دخول إضافي.';
          } else {
            const invId = randomUUID();
            const token = randomBytes(32).toString('base64url');
            const maxInviteExpiry = new Date(Date.now() + 7 * 24 * 60 * 60_000).toISOString();
            const expiresAt = vetAccessUntilIso < maxInviteExpiry ? vetAccessUntilIso : maxInviteExpiry;
            await db.prepare(`INSERT INTO farm_invitations
              (id, farm_id, email, phone, role, token_sha256, status, expires_at, created_at, invited_by_user_id, vet_access_until, vet_animals_json)
              VALUES (?, ?, ?, ?, 'visiting_vet', ?, 'pending', ?, ?, ?, ?, ?)`)
              .run(
                invId, farmId,
                contactMethod === 'email' ? contactVal : null,
                contactMethod === 'phone' ? contactVal : null,
                tokenHash(token), expiresAt, now, userId, vetAccessUntilIso, JSON.stringify(animalIds),
              );
            for (const sid of siteIds) {
              await db.prepare('INSERT INTO invitation_sites (invitation_id, farm_id, site_id) VALUES (?, ?, ?)')
                .run(invId, farmId, sid);
            }
            await db.exec('COMMIT');
            accessMode = 'invited';
            const origin = publicOrigin ? publicOrigin.replace(/\/$/, '') : '';
            inviteUrl = `${origin}/join-team.html#token=${encodeURIComponent(token)}`;
          }
        } catch (err) {
          await db.exec('ROLLBACK');
          throw err;
        }
      } else {
        accessMode = 'existing_staff';
      }
    }

    // Build clear Arabic visit request message (used for both Email and WhatsApp sharing)
    const primary = cases[0];
    const mapUrl = primary.latitude != null && primary.longitude != null
      ? `https://www.google.com/maps?q=${primary.latitude},${primary.longitude}`
      : '';
    const caseLines = cases.map((c) => {
      const sp = speciesAr[c.species] || c.species;
      const penPart = c.penName ? ` (${c.penName})` : '';
      return `• ${c.animalCode} — ${sp}${penPart}: ${c.title || 'إصابة مرضية'} (${c.date})`;
    }).join('\n');

    const accessLine = accessMode === 'invited' && inviteUrl
      ? `\nرابط الدخول المؤقت للنظام (صالح حتى ${vetUntilDate}):\n${inviteUrl}`
      : accessMode === 'updated_member'
        ? `\nتم تفعيل صلاحية دخولك على السجل الصحي للحالة حتى تاريخ: ${vetUntilDate}`
        : '';

    const messageText = [
      `السلام عليكم د. ${vet.contact || vet.company}،`,
      `طلب زيارة بيطرية من مزرعة: ${farm.name}`,
      `الموقع: ${primary.siteName}${mapUrl ? `\nالموقع على الخريطة: ${mapUrl}` : ''}`,
      `\nالحالات المرضية (${cases.length}):\n${caseLines}`,
      accessLine,
      farm.phone ? `\nللتواصل مع المزرعة (${farm.ownerName}): ${farm.phone}` : '',
    ].filter(Boolean).join('\n');

    // Record visit request rows and deliver email
    let deliveryStatus = !vet.email || !singleMailbox.test(vet.email) ? 'no_email' : !sendMail ? 'not_configured' : 'sending';
    for (const c of cases) {
      await db.prepare(`INSERT INTO veterinary_visit_requests(case_id, supplier_id, requested_by, requested_at, delivery_status)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(case_id) DO UPDATE SET
          supplier_id = excluded.supplier_id,
          requested_by = excluded.requested_by,
          requested_at = excluded.requested_at,
          delivery_status = excluded.delivery_status`).run(c.caseId, supplierId, member.id, now, deliveryStatus);
    }

    if (deliveryStatus === 'sending') {
      try {
        const subject = `طلب زيارة بيطرية | ${farm.name.replace(/[\r\n]/g, ' ')} (${cases.map((c) => c.animalCode).slice(0, 3).join('، ')})`;
        const delivery = await sendMail({ to: vet.email, subject, text: messageText });
        deliveryStatus = delivery?.accepted?.length ? 'sent' : 'failed';
      } catch (error) {
        deliveryStatus = error.responseCode >= 400 || ['EAUTH', 'EENVELOPE', 'EDNS', 'ECONNECTION'].includes(error.code) ? 'failed' : 'uncertain';
      }
      for (const c of cases) {
        await db.prepare('UPDATE veterinary_visit_requests SET delivery_status = ? WHERE case_id = ?')
          .run(deliveryStatus, c.caseId);
      }
    }

    return {
      vetName: vet.contact || vet.company,
      vetCompany: vet.company,
      vetEmail: vet.email || '',
      vetPhone: vet.mobile || '',
      accessUntil: vetUntilDate,
      accessMode,
      accessNote,
      inviteUrl,
      deliveryStatus,
      casesCount: cases.length,
      animalCodes: cases.map((c) => c.animalCode),
      farmName: farm.name,
      whatsappText: messageText,
    };
  });
}

export async function quickOrderFeed(db, userId, input, { sendMail = null, generatePdf = null } = {}) {
  return db.withConnection(async () => {
    const farmId = typeof input?.farmId === 'string' ? input.farmId.trim() : '';
    const member = await activeMember(db, userId, farmId, ['owner', 'manager', 'buyer']);
    if (!member) return { error: 'not_found' };

    const siteId = typeof input?.siteId === 'string' ? input.siteId.trim() : '';
    const allowedSite = await db.prepare('SELECT s.id, s.name FROM sites s JOIN member_sites ms ON ms.site_id = s.id AND ms.farm_id = s.farm_id WHERE s.farm_id = ? AND s.id = ? AND ms.membership_id = ?')
      .get(farmId, siteId, member.id);
    if (!allowedSite) return { error: 'invalid_site' };

    const quantity = Number(input?.quantity);
    if (!Number.isFinite(quantity) || quantity < 1 || quantity > 100_000 || Math.round(quantity) !== quantity) {
      return { error: 'invalid_quantity' };
    }

    // Resolve or create supplier
    let supplierId = typeof input.supplierId === 'string' && input.supplierId.trim() ? input.supplierId.trim() : null;
    let supplier = null;
    if (supplierId) {
      supplier = await db.prepare('SELECT id, company, contact, mobile, email FROM suppliers WHERE id = ? AND farm_id = ?')
        .get(supplierId, farmId);
      if (!supplier) return { error: 'invalid_supplier' };
    } else if (input.newSupplier && typeof input.newSupplier === 'object') {
      const company = typeof input.newSupplier.company === 'string' ? input.newSupplier.company.trim() : '';
      const mobile = typeof input.newSupplier.mobile === 'string' ? input.newSupplier.mobile.trim() : '';
      const email = typeof input.newSupplier.email === 'string' ? input.newSupplier.email.trim() : '';
      if (!company) return { error: 'invalid_supplier' };
      const saved = await saveSupplier(db, userId, {
        farmId, category: 'feed', company, contact: company, mobile, officePhone: '', email, address: '', notes: '',
      });
      if (saved.error) {
        if (saved.error === 'duplicate_supplier') {
          supplier = await db.prepare('SELECT id, company, contact, mobile, email FROM suppliers WHERE farm_id = ? AND lower(company) = lower(?) LIMIT 1')
            .get(farmId, company);
        }
        if (!supplier) return { error: saved.error };
      } else {
        supplier = await db.prepare('SELECT id, company, contact, mobile, email FROM suppliers WHERE id = ? AND farm_id = ?').get(saved.id, farmId);
      }
      supplierId = supplier.id;
    } else {
      return { error: 'invalid_supplier' };
    }

    // Resolve or auto-create linked feed purchase material
    let materialId = typeof input.materialId === 'string' && input.materialId.trim() ? input.materialId.trim() : null;
    let material = null;
    if (materialId) {
      material = await db.prepare(`SELECT id, name, package, unit, inner_count AS "innerCount", content_milli AS "contentMilli"
        FROM purchase_materials WHERE id = ? AND farm_id = ?`).get(materialId, farmId);
      if (!material) return { error: 'invalid_material' };
    } else {
      const feedItemId = typeof input.feedItemId === 'string' && input.feedItemId.trim() ? input.feedItemId.trim() : null;
      if (feedItemId) {
        material = await db.prepare(`SELECT id, name, package, unit, inner_count AS "innerCount", content_milli AS "contentMilli"
          FROM purchase_materials WHERE farm_id = ? AND feed_item_id = ? LIMIT 1`).get(farmId, feedItemId);
        if (!material) {
          const feedItem = await db.prepare('SELECT id, name, kind FROM feed_items WHERE id = ? AND farm_id = ?').get(feedItemId, farmId);
          if (!feedItem) return { error: 'invalid_material' };
          const pkgKg = Math.max(1, Math.min(1000, Number(input.packageKg) || 50));
          const createdMat = await saveMaterial(db, userId, {
            farmId, name: feedItem.name, category: 'feed', package: 'sack', unit: 'kg',
            innerCount: 1, content: pkgKg, tracksExpiry: true, feedKind: feedItem.kind || 'ingredient',
          });
          if (createdMat.error) return { error: createdMat.error };
          material = await db.prepare(`SELECT id, name, package, unit, inner_count AS "innerCount", content_milli AS "contentMilli"
            FROM purchase_materials WHERE id = ? AND farm_id = ?`).get(createdMat.id, farmId);
        }
        materialId = material.id;
      } else {
        return { error: 'invalid_material' };
      }
    }

    const requestId = randomUUID();
    const created = await createPurchaseOrder(db, userId, {
      farmId, siteId, supplierId, requestId,
      lines: [{ materialId, quantity }],
    });
    if (created.error) return created;

    const document = await purchaseDocument(db, userId, farmId, created.id);
    const orderNumber = document?.details?.orderNumber || '';
    let deliveryStatus = !document?.recipient ? 'no_email' : !sendMail ? 'not_configured' : 'pending';
    if (deliveryStatus === 'pending' && generatePdf) {
      try {
        const pdf = await generatePdf(document);
        if (pdf) deliveryStatus = await deliverPurchaseOrder(db, document, pdf, sendMail);
      } catch {
        deliveryStatus = 'pending';
      }
    }

    const pkgLabel = packageAr[material.package] || material.package;
    const unitLabel = unitAr[material.unit] || material.unit;
    const perPkg = (material.innerCount * material.contentMilli) / 1000;
    const totalAmount = Math.round(quantity * perPkg * 100) / 100;
    const farmRow = await db.prepare('SELECT name, contact_phone AS phone FROM farms WHERE id = ?').get(farmId);

    const whatsappText = [
      `السلام عليكم ${supplier.contact || supplier.company}،`,
      `طلب شراء علف رقم ${orderNumber} من مزرعة: ${farmRow?.name || ''}`,
      `الموقع: ${allowedSite.name}`,
      `الصنف: ${material.name}`,
      `الكمية المطلوبة: ${quantity} ${pkgLabel} (سعة ${perPkg} ${unitLabel} — الإجمالي ${totalAmount} ${unitLabel})`,
      farmRow?.phone ? `للتواصل والتنسيق: ${farmRow.phone}` : '',
    ].filter(Boolean).join('\n');

    return {
      orderId: created.id,
      orderNumber,
      supplierName: supplier.company,
      supplierEmail: supplier.email || '',
      supplierPhone: supplier.mobile || '',
      materialName: material.name,
      packageLabel: pkgLabel,
      unitLabel,
      quantity,
      totalAmount,
      deliveryStatus,
      documentUrl: `/api/procurement/orders/document?farmId=${encodeURIComponent(farmId)}&orderId=${encodeURIComponent(created.id)}`,
      whatsappText,
    };
  });
}
