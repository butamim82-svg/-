import {readCountrySystem} from './platform-scope.mjs';
import {requestPilotRegistration,pendingPilotLogin,readPilotRegistrations,decidePilotRegistration} from './pilot-registration.mjs';
import { createGoogleSignIn } from './google-sign-in.mjs';
import {readFarmSubscriptionCatalog} from './platform-farm-subscriptions.mjs';
import {readBillingReview,saveBillingReview,readSubscriptionInvoice} from './platform-billing-review.mjs';
import {arabCountries} from '../public/platform-control-model.js';
import {readServices,createServiceRunner,serviceKey,mapsConfig} from './platform-services.mjs';
import {platformValue,readControl,readControlRevision,previewControl,saveControl,readContent,readContentStatuses,saveContent,publishContent,publishedContent,readCosts,addCost,readAudit,holdAudit,maintainPlatformAudit} from './platform-control.mjs';
import {operationalContent,userContentLanguage} from './content-runtime.mjs';
import {readContentReference} from './content-reference.mjs';
import {accountSubscriptionAccess,createSubscriptionCheckout} from './subscription-return.mjs';
import {initializeTrialProtection} from './trial-protection.mjs';
import {readRetention,acceptRetentionPolicy,changeRetentionHold,exportRetentionRecords,retentionCandidateAttachments,syncFarmRetention,readRetentionCountryReviews,saveRetentionCountryReview} from './farm-retention.mjs';
import {createPlatformMailer} from './platform-mail-runtime.mjs';
import {readPlatformMail} from './platform-mail-settings.mjs';
import {performance} from 'node:perf_hooks';
import {existsSync,statSync} from 'node:fs';
import {createOperationalMonitor} from './operational-monitor.mjs';
import {createHealthReader} from './platform-health.mjs';
import {createRetentionMaintenance} from './retention-scheduler.mjs';
import http from 'node:http';
import {isIP} from 'node:net';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import QRCode from 'qrcode';
import { pathToFileURL } from 'node:url';
import { readConfig } from './config.mjs';
import { openDatabase, openEmbeddedPostgres, schemaVersion } from './database.mjs';
import { prepareRuntimeDatabase } from './runtime-database.mjs';
import { ensureLocalDemoFarm } from './local-demo-seed.mjs';
import { restoreEmbeddedPlatformAdminState, saveEmbeddedPlatformAdminState } from './platform-admin-persistence.mjs';
import { clearSessionCookie, createVerifiedSession, getSessionUser, login, normalizeEmail, register, renewVerification, requestPasswordReset, resetPassword, revokeSession, sessionCookie, verifyAccount } from './auth.mjs';
import { createFarm, listFarms, updateFarmPenSpaceStandards, updateFarmProfile, updateFarmSetup, updateFarmTaxSettings, updateSiteLocation } from './farms.mjs';
import { createPen, deletePen, getPen, listPens, updatePen } from './pens.mjs';
import { createOpeningAnimal, createOpeningAnimalBatch, importOpeningAnimals, listOpeningHerd, openingHerdOwner, updateOpeningAnimal, validateOpeningRows } from './opening-herd.mjs';
import { listDailyHerd, readDailyAnimal, saveAnimalProfile, saveHerdWeight, registerArrival, reviewQuarantine, saveQuarantineDuration, penAudit, readPenAudits } from './herd-operations.mjs';
import { listBcs, saveBcs, listMatingPrograms, saveMatingProgram, decideMatingProgram, confirmSireWithdrawal, checkProgramKinship } from './care-operations.mjs';
import { correctAnimalDeath, listAnimalDeaths, saveAnimalDeath } from './animal-deaths.mjs';
import { readRecordImage,recordImageLimits } from './record-images.mjs';
import { openingHerdExportWorkbook, openingHerdTemplate, parseOpeningHerdWorkbook } from './opening-herd-excel.mjs';
import { confirmPenIntake, scanPenIntakeAnimal } from './pen-intake.mjs';
import { scanAnimalPlacement, updateAnimalPlacement } from './animal-placement.mjs';
import { acceptTeamInvitation, createTeamInvitation, enforceFarmMemberInactivity, listTeam, resolveTeamInvitation, revokeTeamInvitation, setTeamMemberStatus, updateTeamMember } from './team.mjs';
import { addFeedBatch, createFeedItem, listFeed, previewFeedRationHeads, saveFeedRation, stopFeedRation } from './feed.mjs';
import { listFeedOperations, dispatchFeed, discardFeed, reconcileFeed, saveFeedRefusal, saveSummerSchedule, saveTmrRecipe, prepareTmr } from './feed-stock-operations.mjs';
import { changeVaccinationAppointment, listAnimalCare, requestVetVisit, saveAnimalCareEvent, scheduleVaccination } from './animal-care.mjs';
import { listMilkings, saveMilking } from './milk-production.mjs';
import { listManure, readManureStandards, saveManureCollection, saveManureStandards } from './manure-production.mjs';
import { confirmProductionConversion, listProductionConversions, renameProductionProduct, editProductionProduct } from './production-conversions.mjs';
import { saveProductionPrice, moveProductionStock, reverseProductionConversion, correctProductionOutput, requestOutputCorrection, reviewOutputCorrection, useStoredManure } from './production-stock-operations.mjs';
import { completeSeasonalCareTask, readCareStandards, saveCareStandards } from './care-standards.mjs';
import {readStageStandards,saveStageStandards,readStageReviews,acknowledgeStageReview} from './stage-standards.mjs';
import { readSacrificeAge, saveSacrificeAge } from './sacrifice-age.mjs';
import { readSaleReadinessStandards, saveSaleReadinessStandards } from './sale-readiness-standards.mjs';
import { readCleaningStandards, saveCleaningStandards } from './cleaning-standards.mjs';
import { readRoutineStandards, saveRoutineStandards } from './routine-standards.mjs';
import { invalidateTaskSync, syncScheduledFarmTasks } from './scheduled-farm-tasks.mjs';
import { readGrowthReport } from './growth-report.mjs';
import {readAnimalCostReport} from './animal-cost-report.mjs';
import {readAnimalCostAllocationOptions, allocateAnimalExpense} from './animal-cost-allocations.mjs';
import { refreshFarmWeather, saveFarmHeatLimit } from './farm-weather.mjs';
import { confirmProductionSale, createSaleCustomer, lookupSaleCustomers, readProductionSales, readAnimalSalePricing, saveFreshMilkPrice, saveSaleOutlet, setLiveAnimalSaleReadiness, setLiveAnimalSaleReadinessBulk } from './production-sales.mjs';
import { assignFarmTask, changeFarmTask, fieldTaskKey, fieldTaskSnapshot, listFarmTasks, resolveInspectionIssue, submitFieldReport, updateCleaningProgram } from './farm-tasks.mjs';
import { farmOverview } from './farm-overview.mjs';
import { quickOrderFeed, quickRequestVisitingVet } from './owner-quick-alerts.mjs';
import { farmFinanceWorkbook, readFarmFinance, readFarmFinanceReport, recordFarmExpense, stopFarmExpenseRecurrence } from './farm-finance.mjs';
import { readSubscriptionCatalog,readPublishedSubscriptionOffers } from './subscription-catalog.mjs';
import { syncRenewalNotices } from './subscription-renewal.mjs';
import { commercialAccess,readCommercialCatalog,publishCommercialCatalog,commercialHistory,readDiscountCodes,saveDiscountCode } from './platform-commercial-catalog.mjs';
import { readPlatformFarms,readPlatformFarm,grantPlatformFreePeriod,quotePlatformSubscription,schedulePlatformSubscription,cancelScheduledSubscription } from './platform-farm-subscriptions.mjs';
import { calculateSpecialOffer,readSpecialOffers,saveSpecialOffer,decideSpecialOffer } from './platform-special-offers.mjs';
import { farmExportAttachments, farmRecordsExport, tarAttachmentHeader } from './farm-export.mjs';
import { canCreatePilotFarm, findPilotInvite } from './pilot-access.mjs';
import { pilotFarmAccess, updateSubscriptionClock } from './pilot-entitlements.mjs';
import { bootstrapPlatformOwner, changeAdminLogSetting, changeExpenseCategory, changePenSpaceStandard, changePlatformAccount, changePlatformPassword, closePlatformSession, decidePlatformAccountChange, enforcePlatformInactivity, exportAdminAudit, platformAdminSetupStatus, platformDashboard, platformGrant, platformLogin, platformSession, rotatePlatformMfa } from './platform-admin.mjs';
import {readPlatformTeam,readTeamRequests,readTeamRequest,saveTeamDraft,submitTeamRequest,cancelTeamRequest,decideTeamRequest,deliverPlatformInvitation} from './platform-team.mjs';
import {preparePlatformInvitation,acceptPlatformInvitation,requestPlatformPasswordReset,resetPlatformPassword} from './platform-team-access.mjs';
import { createFarmSupportCase, readFarmSupport, readPlatformSupport, readSupportCase, saveSupportCase, replyToSupport, replyFarmSupport } from './platform-support.mjs';
import {createSupportGrant,revokeSupportGrant,openSupportSession,closeSupportSession,closeAdminSupportSessions,readSupportFarm,editSupportAnimal,importSupportHerd,expireSupportSessions} from './platform-support-access.mjs';
import { advanceSaleReturn, readReturnableSales, readSaleReturns, requestSaleReturn } from './farm-sale-returns.mjs';
import { createReservation, changeReservation, readReservations } from './sale-reservations.mjs';
import { createPurchaseOrder, listProcurement, purchaseDocument, receivePurchaseOrder, saveMaterial, saveSupplier } from './procurement.mjs';
import { deliverPurchaseOrder, getPurchasePdf, purchaseMailSender, renderPurchasePdf } from './purchase-document.mjs';

const purchaseActions = new Map([
['/api/procurement/suppliers', saveSupplier],
['/api/procurement/materials', saveMaterial],
['/api/procurement/orders', createPurchaseOrder],
['/api/procurement/receipts', receivePurchaseOrder]]
);

const herdActions = new Map([
['/api/herd/profile', saveAnimalProfile],
['/api/herd/weight', saveHerdWeight],
['/api/herd/arrival', registerArrival],
['/api/herd/quarantine', reviewQuarantine],
['/api/herd/quarantine-standard', saveQuarantineDuration],
['/api/herd/pen-audit', penAudit],
['/api/herd/death', saveAnimalDeath],
['/api/herd/death/correction', correctAnimalDeath],
['/api/herd/bcs', saveBcs],
['/api/herd/mating-programs', saveMatingProgram],
['/api/herd/mating-programs/decision', decideMatingProgram],
['/api/herd/mating-programs/withdraw-sire', confirmSireWithdrawal],
['/api/herd/mating-programs/kinship-check', checkProgramKinship]]
);

const feedStockActions = new Map([
['/api/feed/operations/dispatch', dispatchFeed],
['/api/feed/operations/spoilage', discardFeed],
['/api/feed/operations/count', reconcileFeed],
['/api/feed/operations/refusal', saveFeedRefusal],
['/api/feed/operations/summer', saveSummerSchedule],
['/api/feed/operations/heat-limit', saveFarmHeatLimit],
['/api/feed/operations/recipes', saveTmrRecipe],
['/api/feed/operations/tmr', prepareTmr]]
);

const productionStockActions = new Map([
['/api/production/products/rename', renameProductionProduct],
['/api/production/products/edit', editProductionProduct],
['/api/production/prices', saveProductionPrice],
['/api/production/stock', moveProductionStock],
['/api/production/reverse', reverseProductionConversion],
['/api/production/output-correction', correctProductionOutput],
['/api/production/output-correction/request', requestOutputCorrection],
['/api/production/output-correction/review', reviewOutputCorrection],
['/api/production/sales', confirmProductionSale],
['/api/production/sales/milk-price', saveFreshMilkPrice],
['/api/production/sales/animal-readiness', setLiveAnimalSaleReadiness],
['/api/production/sales/animal-readiness/bulk', setLiveAnimalSaleReadinessBulk],
['/api/production/sales/customers', createSaleCustomer],
['/api/production/sales/outlet', saveSaleOutlet],
['/api/production/sales/returns', requestSaleReturn],
['/api/production/sales/returns/action', advanceSaleReturn],
['/api/production/sales/reservations', createReservation],
['/api/production/sales/reservations/action', changeReservation],
['/api/production/manure/use', useStoredManure]]
);

const assets = new Map([
['/login', ['../public/index.html', 'text/html; charset=utf-8']],
['/register', ['../public/index.html', 'text/html; charset=utf-8']],
['/guide', ['../public/user-guide.html', 'text/html; charset=utf-8']],
['/user-guide.html', ['../public/user-guide.html', 'text/html; charset=utf-8']],
['/coming-soon.css', ['../public/coming-soon.css', 'text/css; charset=utf-8']],
['/pilot-registration-ui.js', ['../public/pilot-registration-ui.js', 'text/javascript; charset=utf-8']],
['/subscription-workspace.js', ['../public/subscription-workspace.js', 'text/javascript; charset=utf-8']],
['/subscription-renewal-notice.js', ['../public/subscription-renewal-notice.js', 'text/javascript; charset=utf-8']],
['/subscription-renewal-notice.css', ['../public/subscription-renewal-notice.css', 'text/css; charset=utf-8']],
['/subscription-model.js', ['../public/subscription-model.js', 'text/javascript; charset=utf-8']],
['/subscription-workspace.css', ['../public/subscription-workspace.css', 'text/css; charset=utf-8']],
['/cleaning-standards.js', ['../public/cleaning-standards.js', 'text/javascript; charset=utf-8']],
['/recurrence-options.js', ['../public/recurrence-options.js', 'text/javascript; charset=utf-8']],
['/routine-standards.js', ['../public/routine-standards.js', 'text/javascript; charset=utf-8']],
['/standards-tabs.js', ['../public/standards-tabs.js', 'text/javascript; charset=utf-8']],
['/', ['../public/index.html', 'text/html; charset=utf-8']],
['/landing/', ['../../preview/landing/index.html', 'text/html; charset=utf-8']],
['/landing/styles.css', ['../../preview/landing/styles.css', 'text/css; charset=utf-8']],
['/landing/pricing.css', ['../../preview/landing/pricing.css', 'text/css; charset=utf-8']],
['/landing/app.js', ['../../preview/landing/app.js', 'text/javascript; charset=utf-8']],
['/landing/pricing.mjs', ['../../preview/landing/pricing.mjs', 'text/javascript; charset=utf-8']],
['/landing/content-view.mjs', ['../../preview/landing/content-view.mjs', 'text/javascript; charset=utf-8']],
['/onboarding-preview.html', ['../public/onboarding-preview.html', 'text/html; charset=utf-8']],
['/owner-preview.html', ['../public/owner-preview.html', 'text/html; charset=utf-8']],
['/owner-preview.css', ['../public/owner-preview.css', 'text/css; charset=utf-8']],
['/owner-overview-banner.png', ['../public/owner-overview-banner.png', 'image/png']],
['/owner-herd-banner.png', ['../public/owner-herd-banner.png', 'image/png']],
['/owner-tasks-banner.png', ['../public/owner-tasks-banner.png', 'image/png']],
['/owner-feed-banner.png', ['../public/owner-feed-banner.png', 'image/png']],
['/owner-care-banner.png', ['../public/owner-care-banner.png', 'image/png']],
['/owner-purchases-banner.png', ['../public/owner-purchases-banner.png', 'image/png']],
['/owner-production-banner.png', ['../public/owner-production-banner.png', 'image/png']],
['/owner-sales-banner.png', ['../public/owner-sales-banner.png', 'image/png']],
['/owner-finance-banner.png', ['../public/owner-finance-banner.png', 'image/png']],
['/owner-preview.js', ['../public/owner-preview.js', 'text/javascript; charset=utf-8']],
['/owner-quick-alerts.js', ['../public/owner-quick-alerts.js', 'text/javascript; charset=utf-8']],
['/feed-preview.js', ['../public/feed-preview.js', 'text/javascript; charset=utf-8']],
['/feed-stock-operations.js', ['../public/feed-stock-operations.js', 'text/javascript; charset=utf-8']],
['/procurement.js', ['../public/procurement.js', 'text/javascript; charset=utf-8']],
['/animal-care.js', ['../public/animal-care.js', 'text/javascript; charset=utf-8']],
['/milk-production.js', ['../public/milk-production.js', 'text/javascript; charset=utf-8']],
['/herd-operations.js', ['../public/herd-operations.js', 'text/javascript; charset=utf-8']],
['/growth-report.js', ['../public/growth-report.js', 'text/javascript; charset=utf-8']],
['/herd-dictation.js', ['../public/herd-dictation.js', 'text/javascript; charset=utf-8']],
['/care-operations.js', ['../public/care-operations.js', 'text/javascript; charset=utf-8']],
['/body-condition-picker.js', ['../public/body-condition-picker.js', 'text/javascript; charset=utf-8']],
['/body-condition-thin.png', ['../public/body-condition-thin.png', 'image/png']],
['/body-condition-balanced.png', ['../public/body-condition-balanced.png', 'image/png']],
['/body-condition-excess-fat.png', ['../public/body-condition-excess-fat.png', 'image/png']],
['/record-image.js', ['../public/record-image.js', 'text/javascript; charset=utf-8']],
['/operation-dialog.js', ['../public/operation-dialog.js', 'text/javascript; charset=utf-8']],
['/manure-production.js', ['../public/manure-production.js', 'text/javascript; charset=utf-8']],
['/manure-standards.js', ['../public/manure-standards.js', 'text/javascript; charset=utf-8']],
['/production-conversions.js', ['../public/production-conversions.js', 'text/javascript; charset=utf-8']],
['/production-product-types.js', ['../public/production-product-types.js', 'text/javascript; charset=utf-8']],
['/animal-sale-selection.js', ['../public/animal-sale-selection.js', 'text/javascript; charset=utf-8']],
['/production-pricing.js', ['../public/production-pricing.js', 'text/javascript; charset=utf-8']],
['/production-stock-operations.js', ['../public/production-stock-operations.js', 'text/javascript; charset=utf-8']],
['/production-sales.js', ['../public/production-sales.js', 'text/javascript; charset=utf-8']],
['/sale-receipt.js', ['../public/sale-receipt.js', 'text/javascript; charset=utf-8']],
['/animal-labels.js', ['../public/animal-labels.js', 'text/javascript; charset=utf-8']],
['/pos-workspace.js', ['../public/pos-workspace.js', 'text/javascript; charset=utf-8']],
['/qr-detector.js', ['../public/qr-detector.js', 'text/javascript; charset=utf-8']],
['/vendor/jsqr-1.4.0.js', ['../public/vendor/jsqr-1.4.0.js', 'text/javascript; charset=utf-8']],
['/vendor/jsqr-LICENSE.txt', ['../public/vendor/jsqr-LICENSE.txt', 'text/plain; charset=utf-8']],
['/pos-model.js', ['../public/pos-model.js', 'text/javascript; charset=utf-8']],
['/pos-reservation-examples.js', ['../public/pos-reservation-examples.js', 'text/javascript; charset=utf-8']],
['/pos-workspace.css', ['../public/pos-workspace.css', 'text/css; charset=utf-8']],
['/pos-preview.html', ['../public/pos-preview.html', 'text/html; charset=utf-8']],
['/pos-preview.js', ['../public/pos-preview.js', 'text/javascript; charset=utf-8']],
['/pos-milk.webp', ['../public/pos-milk.webp', 'image/webp']],
['/pos-cheese.webp', ['../public/pos-cheese.webp', 'image/webp']],
['/pos-yogurt.webp', ['../public/pos-yogurt.webp', 'image/webp']],
['/pos-ghee.webp', ['../public/pos-ghee.webp', 'image/webp']],
['/subscription-cashier.png', ['../public/subscription-cashier.png', 'image/png']],
['/subscription-cashier.webp', ['../public/subscription-cashier.webp', 'image/webp']],
['/subscription-site.webp', ['../public/subscription-site.webp', 'image/webp']],
['/subscription-users.webp', ['../public/subscription-users.webp', 'image/webp']],
['/pos-meat.webp', ['../public/pos-meat.webp', 'image/webp']],
['/pos-mince.webp', ['../public/pos-mince.webp', 'image/webp']],
['/pos-bone-in.webp', ['../public/pos-bone-in.webp', 'image/webp']],
['/pos-carcass.webp', ['../public/pos-carcass.webp', 'image/webp']],
['/pos-liver.webp', ['../public/pos-liver.webp', 'image/webp']],
['/pos-fat.webp', ['../public/pos-fat.webp', 'image/webp']],
['/pos-compost.webp', ['../public/pos-compost.webp', 'image/webp']],
['/pos-tajawal-regular.ttf', ['../public/pos-tajawal-regular.ttf', 'font/ttf']],
['/pos-tajawal-medium.ttf', ['../public/pos-tajawal-medium.ttf', 'font/ttf']],
['/pos-tajawal-bold.ttf', ['../public/pos-tajawal-bold.ttf', 'font/ttf']],
['/assets/aistudio/image_18bfcc3a.png', ['../../public/assets/aistudio/image_18bfcc3a.png', 'image/png']],
['/assets/aistudio/image_0a4e0ce8.png', ['../../public/assets/aistudio/image_0a4e0ce8.png', 'image/png']],
['/assets/aistudio/image_ff7819ce.png', ['../../public/assets/aistudio/image_ff7819ce.png', 'image/png']],
['/src/assets/images/ear_tag_stacked_qr_spec_1796734823886.jpg', ['../../src/assets/images/ear_tag_stacked_qr_spec_1796734823886.jpg', 'image/jpeg']],
['/src/assets/images/sheep_ear_tag_stacked_qr_1796734826655.jpg', ['../../src/assets/images/sheep_ear_tag_stacked_qr_1796734826655.jpg', 'image/jpeg']],
['/farm-tasks.js', ['../public/farm-tasks.js', 'text/javascript; charset=utf-8']],
['/farm-finance.js', ['../public/farm-finance.js', 'text/javascript; charset=utf-8']],
['/animal-cost-report.js', ['../public/animal-cost-report.js', 'text/javascript; charset=utf-8']],
['/animal-cost-report.css', ['../public/animal-cost-report.css', 'text/css; charset=utf-8']],
['/animal-certificate.js', ['../public/animal-certificate.js', 'text/javascript; charset=utf-8']],
['/animal-cost-allocation.js', ['../public/animal-cost-allocation.js', 'text/javascript; charset=utf-8']],
['/animal-cost-allocation.css', ['../public/animal-cost-allocation.css', 'text/css; charset=utf-8']],
['/farm-report-charts.js', ['../public/farm-report-charts.js', 'text/javascript; charset=utf-8']],
['/platform-health-ui.js', ['../public/platform-health-ui.js', 'text/javascript; charset=utf-8']],
['/platform-mail-ui.js', ['../public/platform-mail-ui.js', 'text/javascript; charset=utf-8']],
['/mail-model.js', ['../public/mail-model.js', 'text/javascript; charset=utf-8']],
['/farm-code.js', ['../public/farm-code.js', 'text/javascript; charset=utf-8']],
['/support-request-types.js', ['../public/support-request-types.js', 'text/javascript; charset=utf-8']],
['/platform-support-ui.js', ['../public/platform-support-ui.js', 'text/javascript; charset=utf-8']],
['/platform-admin-support-demo.js', ['../public/platform-admin-support-demo.js', 'text/javascript; charset=utf-8']],
['/farm-support.js', ['../public/farm-support.js', 'text/javascript; charset=utf-8']],
['/field-tasks.html', ['../public/field-tasks.html', 'text/html; charset=utf-8']],
['/field-tasks.js', ['../public/field-tasks.js', 'text/javascript; charset=utf-8']],
['/field-worker.js', ['../public/field-worker.js', 'text/javascript; charset=utf-8']],
['/offline-sync.js', ['../public/offline-sync.js', 'text/javascript; charset=utf-8']],
['/vet-preview', ['../public/vet-preview.html', 'text/html; charset=utf-8']],
['/vet-preview.html', ['../public/vet-preview.html', 'text/html; charset=utf-8']],
['/scan-preview', ['../public/scan-preview.html', 'text/html; charset=utf-8']],
['/scan-preview.html', ['../public/scan-preview.html', 'text/html; charset=utf-8']],
['/platform-admin.html', ['../public/platform-admin.html', 'text/html; charset=utf-8']],
['/platform-admin.js', ['../public/platform-admin.js', 'text/javascript; charset=utf-8']],
['/audit-log-model.js', ['../public/audit-log-model.js', 'text/javascript; charset=utf-8']],
['/platform-log-ui.js', ['../public/platform-log-ui.js', 'text/javascript; charset=utf-8']],
['/platform-country-ui.js', ['../public/platform-country-ui.js', 'text/javascript; charset=utf-8']],
['/platform-team-ui.js', ['../public/platform-team-ui.js', 'text/javascript; charset=utf-8']],
['/platform-admin-team-demo.js', ['../public/platform-admin-team-demo.js', 'text/javascript; charset=utf-8']],
['/platform-admin-mail-demo.js', ['../public/platform-admin-mail-demo.js', 'text/javascript; charset=utf-8']],
['/platform-admin-invite.html', ['../public/platform-admin-invite.html', 'text/html; charset=utf-8']],
['/platform-admin-invite.js', ['../public/platform-admin-invite.js', 'text/javascript; charset=utf-8']],
['/platform-admin.css', ['../public/platform-admin.css', 'text/css; charset=utf-8']],
['/platform-admin-ui.js', ['../public/platform-admin-ui.js', 'text/javascript; charset=utf-8']],
['/platform-navigation-model.js', ['../public/platform-navigation-model.js', 'text/javascript; charset=utf-8']],
['/farm-form-layout.js', ['../public/farm-form-layout.js', 'text/javascript; charset=utf-8']],
['/farm-form-layout.css', ['../public/farm-form-layout.css', 'text/css; charset=utf-8']],
['/alhadeera-design-system.css', ['../public/alhadeera-design-system.css', 'text/css; charset=utf-8']],
['/platform-content.html', ['../public/platform-content.html', 'text/html; charset=utf-8']],
['/platform-content.js', ['../public/platform-content.js', 'text/javascript; charset=utf-8']],
['/platform-content.css', ['../public/platform-content.css', 'text/css; charset=utf-8']],
['/platform-control-model.js', ['../public/platform-control-model.js', 'text/javascript; charset=utf-8']],
['/content-catalog.js', ['../public/content-catalog.js', 'text/javascript; charset=utf-8']],
['/retention-policy.js', ['../public/retention-policy.js', 'text/javascript; charset=utf-8']],
['/platform-policies.js', ['../public/platform-policies.js', 'text/javascript; charset=utf-8']],
['/subscription-access.html', ['../public/subscription-access.html', 'text/html; charset=utf-8']],
['/subscription-access.js', ['../public/subscription-access.js', 'text/javascript; charset=utf-8']],
['/subscription-access.css', ['../public/subscription-access.css', 'text/css; charset=utf-8']],
['/subscription-lifecycle.js', ['../public/subscription-lifecycle.js', 'text/javascript; charset=utf-8']],
['/retention-ui.js', ['../public/retention-ui.js', 'text/javascript; charset=utf-8']],
['/retention-country-ui.js', ['../public/retention-country-ui.js', 'text/javascript; charset=utf-8']],
['/platform-control-ui.js', ['../public/platform-control-ui.js', 'text/javascript; charset=utf-8']],
['/platform-admin-control-demo.js', ['../public/platform-admin-control-demo.js', 'text/javascript; charset=utf-8']],
['/platform-commercial-ui.js', ['../public/platform-commercial-ui.js', 'text/javascript; charset=utf-8']],
['/platform-admin-commercial-demo.js', ['../public/platform-admin-commercial-demo.js', 'text/javascript; charset=utf-8']],
['/special-offer-model.js', ['../public/special-offer-model.js', 'text/javascript; charset=utf-8']],
['/platform-admin-preview.html', ['../public/platform-admin.html', 'text/html; charset=utf-8']],
['/platform-admin-preview.js', ['../public/platform-admin-preview.js', 'text/javascript; charset=utf-8']],
['/care-standards.js', ['../public/care-standards.js', 'text/javascript; charset=utf-8']],
['/stage-standards.js', ['../public/stage-standards.js', 'text/javascript; charset=utf-8']],
['/sacrifice-age.js', ['../public/sacrifice-age.js', 'text/javascript; charset=utf-8']],
['/sale-readiness-standards.js', ['../public/sale-readiness-standards.js', 'text/javascript; charset=utf-8']],
['/feed-preview.css', ['../public/feed-preview.css', 'text/css; charset=utf-8']],
['/platform-standards-preview.html', ['../public/platform-standards-preview.html', 'text/html; charset=utf-8']],
['/platform-standards-preview.css', ['../public/platform-standards-preview.css', 'text/css; charset=utf-8']],
['/platform-standards-preview.js', ['../public/platform-standards-preview.js', 'text/javascript; charset=utf-8']],
['/join-team.html', ['../public/join-team.html', 'text/html; charset=utf-8']],
['/join-team.js', ['../public/join-team.js', 'text/javascript; charset=utf-8']],
['/logo.png', ['../../assets/brand/alhadeera-logo-approved.png', 'image/png']],
['/logo-night.png', ['../../assets/brand/alhadeera-logo-night-neon-muted-v3.png', 'image/png']],
['/landing-horizon-light.jpg', ['../public/landing-horizon-light.jpg', 'image/jpeg']],
['/landing-horizon-dark.jpg', ['../public/landing-horizon-dark.jpg', 'image/jpeg']],
['/pen-species.png', ['../../preview/landing/assets/herd-walk-sprite-v2.png', 'image/png']],
['/onboarding-preview.js', ['../public/onboarding-preview.js', 'text/javascript; charset=utf-8']],
['/styles.css', ['../public/styles.css', 'text/css; charset=utf-8']],
['/app.js', ['../public/app.js', 'text/javascript; charset=utf-8']],
['/verification-code.js', ['../public/verification-code.js', 'text/javascript; charset=utf-8']],
['/feedback.js', ['../public/feedback.js', 'text/javascript; charset=utf-8']]]
);
for (const image of ['logo', 'hero', 'workflow-tablet-v3', 'production-v5', 'sales-v6', 'footer-landscape-v1']) {
  assets.set(`/landing/assets/${image}.png`, [`../../preview/landing/assets/${image}.png`, 'image/png']);
  assets.set(`/landing/assets/${image}.webp`, [`../../preview/landing/assets/${image}.webp`, 'image/webp']);
  if (image !== 'logo') assets.set(`/landing/assets/${image}-800.webp`, [`../../preview/landing/assets/${image}-800.webp`, 'image/webp']);
}
for (const weight of ['regular', 'medium', 'bold']) assets.set(`/landing/assets/tajawal-${weight}.ttf`, [`../../preview/landing/assets/tajawal-${weight}.ttf`, 'font/ttf']);
const limits = new Map();

function send(response, status, data, extra = {}) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra });
  response.end(JSON.stringify(data));
}

const adminCookieName = '__Host-alhadeera_admin';
const localAdminCookieName = 'alhadeera_admin';
const adminCookie = (value, age, secure = true, strict = true) => {
  const expiry = age === 0 ? '; Max-Age=0' : (typeof age === 'number' && age > 0 ? `; Max-Age=${age}` : '');
  return secure
    ? `${adminCookieName}=${value}; Path=/; Secure; HttpOnly; SameSite=${strict ? 'Strict' : 'None; Partitioned'}${expiry}`
    : `${localAdminCookieName}=${value}; Path=/; HttpOnly; SameSite=Lax${expiry}`;
};

async function bodyJson(request, maxBytes = 16 * 1024) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) throw new Error('body_too_large');
    chunks.push(chunk);
  }
  const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid_body');
  return value;
}

async function bodyWorkbook(request,maxBytes=10*1024*1024) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) throw new Error('file_too_large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function sessionToken(request) {
  const cookie = request.headers.cookie?.split(';').map((part) => part.trim()).
  find((part) => part.startsWith('alhadeera_session='));
  return cookie?.slice('alhadeera_session='.length) ?? null;
}

function mutationAllowed(request) {
  if (request.headers['x-alhadeera-request'] !== '1') return false;
  const origin = request.headers.origin;
  if (!origin) return true;
  const expectedHost = request.headers['x-forwarded-host'] || request.headers.host;
  try {return new URL(origin).host === expectedHost || new URL(origin).host === request.headers.host;} catch {return false;}
}

export function localHealthRequestAllowed(request,config){
  if(!config.localDemo||request.headers['x-alhadeera-request']!=='1')return false;
  if(!config.closedPilot)return true;
  if(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(request.socket.remoteAddress))return false;
  const hosts=['127.0.0.1:'+request.socket.localPort,'localhost:'+request.socket.localPort,'[::1]:'+request.socket.localPort];
  if(!hosts.includes(request.headers.host)||request.headers.forwarded||request.headers['x-forwarded-for']||request.headers['x-forwarded-host']||request.headers['x-forwarded-proto'])return false;
  if(request.headers.origin&&!hosts.some(host=>request.headers.origin==='http://'+host))return false;
  return !request.headers['sec-fetch-site']||['same-origin','none'].includes(request.headers['sec-fetch-site']);
}
function configuredMapFile(file){try{return Boolean(file&&existsSync(file)&&statSync(file).size>0);}catch{return false;}}

export function createServer(database, config = { localDemo: true }) {
  let lastInactivitySweep = 0;
  const legacyPurchaseMail = config.sendPurchaseMail ?? purchaseMailSender(config.purchaseMail);
  const legacyAccountMail = config.sendAccountMail ?? purchaseMailSender(config.accountMail);
  const mailer=createPlatformMailer(database,config.admin??{},{legacy:{account:legacyAccountMail,purchase:legacyPurchaseMail,vet:config.sendVetMail??legacyPurchaseMail}});
  const sendPurchaseMail=config.admin?(message)=>mailer.send('purchase',message):legacyPurchaseMail;
  const sendAccountMail=config.admin?(message)=>mailer.send('account',message):legacyAccountMail;
  const pilot = Boolean(config.closedPilot && config.publicOrigin && sendAccountMail);
  const google = config.googleSignIn && (config.localDemo || (pilot && config.publicOrigin && config.registrationMode === 'approval'))
    ? createGoogleSignIn(database, config.googleSignIn, config.publicOrigin, { allowPopupFallback: config.localDemo, ...config.googleSignInOptions })
    : null;
  const googleLimits = new Map();
  const googleHandoffs = new Map();
  function createGoogleHandoff(cookies) {
    const now = Date.now();
    for (const [key, entry] of googleHandoffs) if (entry.until <= now) googleHandoffs.delete(key);
    const id = randomBytes(24).toString('base64url');
    googleHandoffs.set(id, { cookies, until: now + 60_000 });
    return id;
  }
  function consumeGoogleHandoff(id) {
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(id)) return null;
    const entry = googleHandoffs.get(id);
    googleHandoffs.delete(id);
    return entry && entry.until > Date.now() ? entry.cookies : null;
  }
  function googleAttempt(request, operation) {
    const now = Date.now();
    const forwarded = request.headers['x-forwarded-for'];
    const address = isIP(forwarded ?? '') ? forwarded : request.socket.remoteAddress;
    const key = `${operation}:${address}`;
    if (googleLimits.size >= 5000) {
      for (const [id, window] of googleLimits) if (window.until <= now) googleLimits.delete(id);
      if (!googleLimits.has(key) && googleLimits.size >= 5000) return false;
    }
    const previous = googleLimits.get(key);
    const window = previous?.until > now ? previous : { count: 0, until: now + 15 * 60_000 };
    if (window.count >= (operation === 'link' ? 8 : 20)) return false;
    window.count++;
    googleLimits.set(key, window);
    return true;
  }
  const monitor=config.operationalMonitor??createOperationalMonitor({directory:config.healthDirectory,services:{accountMail:Boolean(legacyAccountMail),purchaseMail:Boolean(legacyPurchaseMail),weather:Boolean(config.weatherApiKey),maps:Boolean(config.googleMapsApiKey)||configuredMapFile(config.googleMapsKeyPath)}});
  const health=createHealthReader(database,monitor);
  const retentionMaintenance=createRetentionMaintenance(database,config.retentionExecution??{mode:'disabled'},{monitor});
  const serviceRunner=createServiceRunner(database,config.admin??{});
  const sendAccountMessage = async (to, subject, text) => {
    try {await sendAccountMail({ to, subject, text });return true;}
    catch {return false;}
  };
  const sendVerification = async(email,code)=>{const language=await userContentLanguage(database,{email}),template=await operationalContent(database,'mail_account',language,{verificationCode:code,expiresAt:language==='en'?'5 minutes':'5 دقائق'});return sendAccountMessage(email,template.title,template.text);};
  const renderPdf = config.renderPurchasePdf ?? (config.pdfBrowserPath ? async (details) => await renderPurchasePdf(details, config.pdfBrowserPath) : null);
  const generatePdf = async (document) => await getPurchasePdf(database, document, renderPdf ?? (() => {throw new Error('purchase_pdf_unavailable');}));
  const server=http.createServer(async (request, response) => {
    const requestStarted=performance.now();response.once('finish',()=>{if(!request.url?.split('?')[0].includes('platform-health')&&!request.url?.startsWith('/api/platform-admin/health'))monitor.recordRequest(response.statusCode,performance.now()-requestStarted);});
    const nonce = randomBytes(16).toString('base64');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (pilot) {
      response.setHeader('X-Frame-Options', 'DENY');
      response.setHeader('Content-Security-Policy', `default-src 'self'; script-src 'nonce-${nonce}' 'strict-dynamic' https: 'unsafe-eval' blob:; style-src 'self' 'nonce-${nonce}' https://fonts.googleapis.com; img-src 'self' https://tile.openstreetmap.org https://*.googleapis.com https://*.gstatic.com https://*.google.com https://*.googleusercontent.com data:; connect-src 'self' https://*.googleapis.com https://*.gstatic.com https://*.google.com data: blob:; frame-src https://*.google.com; font-src 'self' https://fonts.gstatic.com; worker-src 'self' blob:; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'`);
    } else {
      response.setHeader('Content-Security-Policy', `default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' https: blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com; img-src 'self' https://tile.openstreetmap.org https://*.googleapis.com https://*.gstatic.com https://*.google.com https://*.googleusercontent.com data:; connect-src 'self' https://*.googleapis.com https://*.gstatic.com https://*.google.com data: blob:; frame-src https://*.google.com; font-src 'self' https://fonts.gstatic.com https://cdnjs.cloudflare.com; worker-src 'self' blob:; base-uri 'self'; object-src 'none'; form-action 'self'`);
    }
    const forwardedProto = String(request.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
    const forwardedHost = String(request.headers['x-forwarded-host'] || '').split(',')[0].trim();
    const requestHost = String(request.headers.host || '').split(',')[0].trim();
    const effectiveHost = forwardedHost || requestHost;
    const isLocalHost = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(effectiveHost);
    const originHttps = typeof request.headers.origin === 'string' && request.headers.origin.startsWith('https://');
    const secureCookie = !config.localDemo || forwardedProto === 'https' || originHttps || Boolean(effectiveHost && !isLocalHost) || Boolean(process.env.APP_URL?.startsWith('https://'));
    const url = new URL(request.url, 'http://localhost');
    const path = url.pathname;
    try {
      if (pilot) {
        if (request.socket.remoteAddress !== '127.0.0.1' || request.headers.host !== new URL(config.publicOrigin).host ||
        request.headers['x-forwarded-proto'] !== 'https') return send(response, 400, { error: 'https_required' });
        response.setHeader('Strict-Transport-Security', 'max-age=31536000');
      }
      if ((path.startsWith('/platform-admin-preview.')||path.startsWith('/onboarding-preview.')||['/platform-admin-commercial-demo.js','/platform-admin-team-demo.js','/platform-admin-support-demo.js','/platform-admin-mail-demo.js','/platform-admin-control-demo.js'].includes(path)) && !config.localDemo) return send(response, 404, { error: 'not_found' });
      const adminEnabled = Boolean(config.admin && (pilot || config.localDemo));
      if(path.startsWith('/platform-admin-invite.')&&!adminEnabled)return send(response,404,{error:'not_found'});
      if (path.startsWith('/platform-admin.') && !adminEnabled &&
        !(path === '/platform-admin.css' && config.localDemo)) return send(response, 404, { error: 'not_found' });
      if(path==='/api/local-platform-content'){
        if(!config.localDemo)return send(response,404,{error:'not_found'});
        if(!localHealthRequestAllowed(request,config))return send(response,403,{error:'forbidden'});
        if(request.method!=='GET')return send(response,405,{error:'method_not_allowed'});
        const reference=await readContentReference(url.searchParams.get('code'),url.searchParams.get('language'));
        return send(response,reference?200:404,reference??{error:'not_found'});
      }
      if(path==='/api/local-platform-health'||path==='/api/local-platform-health/farms'){
        if(!config.localDemo)return send(response,404,{error:'not_found'});
        if(!localHealthRequestAllowed(request,config))return send(response,403,{error:'forbidden'});
        if(request.method!=='GET')return send(response,405,{error:'method_not_allowed'});
        const result=path.endsWith('/farms')?await health.farms(Object.fromEntries(url.searchParams)):await health.readLocal();
        return send(response,result.error?400:200,result);
      }
      if (path.startsWith('/api/platform-admin/')) {
        if (!adminEnabled) return send(response, 404, { error: 'not_found' });
        const cookies = request.headers.cookie?.split(';').map((entry) => entry.trim()) ?? [];
        const hostAdminCookie = cookies.find((entry) => entry.startsWith(`${adminCookieName}=`))?.slice(adminCookieName.length + 1);
        const fallbackAdminCookie = !pilot && !secureCookie
          ? cookies.find((entry) => entry.startsWith(`${localAdminCookieName}=`))?.slice(localAdminCookieName.length + 1)
          : null;
        const session = hostAdminCookie || fallbackAdminCookie;
        const isBackgroundPoll = request.method === 'GET' && request.headers['x-alhadeera-background'] === '1';
        const admin = await platformSession(database, session, { touch: !isBackgroundPoll });
        if(admin?.role==='country_manager'){
          const root='/api/platform-admin';
          const readable=['/me','/dashboard','/country/system','/farms','/farms/detail','/farms/catalog','/billing','/audit/search','/audit/export','/support','/support/case','/support/farm','/support/template'];
          const writable=['/login','/logout','/farms/subscription/quote','/farms/subscription/schedule','/farms/subscription/cancel','/billing','/billing/invoice','/support/case','/support/reply','/support/open','/support/close','/support/animal','/support/import'];
          if(!(request.method==='GET'?readable:writable).includes(path.slice(root.length)))return send(response,404,{error:'not_found'});
        }
        const teamConfig={...config.admin,mailAvailable:config.admin?await mailer.available('account'):Boolean(sendAccountMail)};
        if (request.method === 'GET') {
          if (path === '/api/platform-admin/me') {
            const ownerInitialized = await platformAdminSetupStatus(database, config.admin);
            const canSetupOwner = !admin && (Boolean(config.localDemo && !pilot) || !ownerInitialized);
            return send(response, 200, { admin, canSetupOwner, ownerInitialized });
          }
          if (path === '/api/platform-admin/dashboard' && admin) return send(response, 200, await platformDashboard(database, admin, config));
          const reads={
            '/api/platform-admin/registrations':()=>readPilotRegistrations(database,admin),
            '/api/platform-admin/country/system':()=>readCountrySystem(database,admin,health),
            '/api/platform-admin/farms/catalog':()=>readFarmSubscriptionCatalog(database,admin),
            '/api/platform-admin/services':()=>readServices(database,admin),
            '/api/platform-admin/services/map-test':()=>serviceRunner.mapTest(admin,url.searchParams.get('id')),
            '/api/platform-admin/control':()=>readControl(database,admin),
            '/api/platform-admin/control/revision':()=>readControlRevision(database,admin,url.searchParams.get('code'),url.searchParams.get('version')),
            '/api/platform-admin/content':()=>readContent(database,admin,url.searchParams.get('code'),url.searchParams.get('language')),
            '/api/platform-admin/content/statuses':()=>readContentStatuses(database,admin,url.searchParams.get('language')??'ar'),
            '/api/platform-admin/retention/countries':()=>readRetentionCountryReviews(database,admin),
            '/api/platform-admin/billing':()=>readBillingReview(database,admin),
            '/api/platform-admin/costs':()=>readCosts(database,admin),
            '/api/platform-admin/audit/search':()=>readAudit(database,admin,Object.fromEntries(url.searchParams)),
            '/api/platform-admin/mail':()=>readPlatformMail(database,admin,{...config.admin,legacyMail:Boolean(legacyAccountMail||legacyPurchaseMail)},Object.fromEntries(url.searchParams)),
            '/api/platform-admin/health':()=>health.readAdmin(admin),
            '/api/platform-admin/health/farms':()=>health.readAdminFarms(admin,Object.fromEntries(url.searchParams)),
            '/api/platform-admin/support/case':()=>readSupportCase(database,admin,url.searchParams.get('id')),
            '/api/platform-admin/support/farm':()=>readSupportFarm(database,admin,Object.fromEntries(url.searchParams)),
            '/api/platform-admin/team':()=>readPlatformTeam(database,admin,teamConfig),
            '/api/platform-admin/team/requests':()=>readTeamRequests(database,admin,Object.fromEntries(url.searchParams)),
            '/api/platform-admin/team/request':()=>readTeamRequest(database,admin,url.searchParams.get('id')),
            '/api/platform-admin/farms':()=>readPlatformFarms(database,admin,Object.fromEntries(url.searchParams)),
            '/api/platform-admin/farms/detail':()=>readPlatformFarm(database,admin,url.searchParams.get('id')),
            '/api/platform-admin/commercial/catalog':()=>readCommercialCatalog(database,admin),
            '/api/platform-admin/commercial/history':()=>commercialHistory(database,admin),
            '/api/platform-admin/commercial/discounts':()=>readDiscountCodes(database,admin),
            '/api/platform-admin/commercial/offers':()=>readSpecialOffers(database,admin),
          };
          if(admin&&reads[path]){const result=await reads[path]();return send(response,result.error==='not_found'?404:result.error==='support_access_denied'?403:result.error?400:200,result);}
          if (path === '/api/platform-admin/audit/export' && admin) {
            const result = await exportAdminAudit(database, admin);
            if (result.error) return send(response, result.error === 'export_too_large' ? 413 : 404, result);
            return send(response, 200, result, { 'Content-Disposition': 'attachment; filename="alhadeera-platform-audit.json"' });
          }
          if(path==='/api/platform-admin/support/template'&&admin){response.writeHead(200,{'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':'attachment; filename=opening-herd-template.xlsx','Cache-Control':'private, no-store'});response.end(await openingHerdTemplate());return;}
          if (path === '/api/platform-admin/support' && admin) {
            const result = await readPlatformSupport(database, admin, Object.fromEntries(url.searchParams));
            return send(response, result.error ? 400 : 200, result);
          }
          return send(response, admin ? 404 : 401, { error: admin ? 'not_found' : 'unauthorized' });
        }
        if (request.method !== 'POST' || !mutationAllowed(request) || (pilot && request.headers.origin !== config.publicOrigin)) {
          return send(response, 403, { error: 'forbidden' });
        }
        if (path === '/api/platform-admin/logout') {
          if(admin)await closeAdminSupportSessions(database,admin);
          await closePlatformSession(database, session);
          return send(response, 200, { ok: true }, { 'Set-Cookie': adminCookie('', 0, secureCookie, pilot) });
        }
        const input = await bodyJson(request, path==='/api/platform-admin/support/import'?Math.ceil((await recordImageLimits(database)).excelBytes/3)*4+8192:path.startsWith('/api/platform-admin/commercial/')||path==='/api/platform-admin/team/requests/draft'||path.startsWith('/api/platform-admin/content/')||path.startsWith('/api/platform-admin/control')?100000:4096);
        if (path === '/api/platform-admin/bootstrap') {
          const key = `platform-bootstrap:${request.socket.remoteAddress}`;
          const now = Date.now();
          const attempts = limits.get(key) ?? { count: 0, until: now + 60_000 };
          if (attempts.until <= now) { attempts.count = 0; attempts.until = now + 60_000; }
          if (attempts.count >= 10) return send(response, 429, { error: 'too_many_attempts' });
          attempts.count++;
          limits.set(key, attempts);
          const result = await bootstrapPlatformOwner(database, config.admin, input, now, { allowReset: Boolean(config.localDemo && !pilot) });
          if (result.error) return send(response, result.error === 'already_initialized' ? 409 : 400, { error: result.error });
          const qr = await QRCode.toDataURL(result.uri, { width: 220, margin: 3 });
          return send(response, 200, {
            ok: true,
            email: result.email,
            secret: result.secret,
            qr,
            recoveryCodes: result.recoveryCodes,
          }, { 'Set-Cookie': adminCookie(result.token, null, secureCookie, pilot) });
        }
        if (path === '/api/platform-admin/login') {
          const key = `platform:${request.socket.remoteAddress}`;
          const now = Date.now();
          const attempts = limits.get(key) ?? { count: 0, until: now + 60_000 };
          if (attempts.until <= now) {attempts.count = 0;attempts.until = now + 60_000;}
          if (attempts.count >= 20) return send(response, 429, { error: 'too_many_attempts' });
          attempts.count++;
          limits.set(key, attempts);
          if (!pilot && config.localDemo && !(await platformAdminSetupStatus(database, config.admin))) {
            return send(response, 409, { error: 'owner_setup_required' });
          }
          const login = await platformLogin(database, config.admin, input, now);
          if (login?.authenticated) {
            return send(response, 200, { ok: true }, { 'Set-Cookie': adminCookie(login.token, null, secureCookie, pilot) });
          }
          return send(response, login?.error === 'admin_locked' ? 429 : 401, { error: login?.error === 'admin_locked' ? 'too_many_attempts' : 'invalid_admin_credentials' });
        }
        if(['/api/platform-admin/invitations/prepare','/api/platform-admin/invitations/accept','/api/platform-admin/password-reset/request','/api/platform-admin/password-reset/confirm'].includes(path)){
          const key=`admin-invite:${request.socket.remoteAddress}`,now=Date.now(),attempts=limits.get(key)??{count:0,until:now+60000};
          if(attempts.until<=now){attempts.count=0;attempts.until=now+60000;}if(attempts.count>=10)return send(response,429,{error:'too_many_attempts'});attempts.count++;limits.set(key,attempts);
          if(path.endsWith('/prepare')){const result=await preparePlatformInvitation(database,config.admin,input);if(result.error)return send(response,400,result);
            return send(response,200,{...result,qr:await QRCode.toDataURL(result.uri,{width:220,margin:3})});}
          if(path.endsWith('/request'))return send(response,200,await requestPlatformPasswordReset(database,config.admin,input,await mailer.available('account')?sendAccountMail:null,config.publicOrigin));
          if(path.endsWith('/confirm')){const result=await resetPlatformPassword(database,config.admin,input);if(!result.error&&!result.factorFailed&&database.isEmbedded)await saveEmbeddedPlatformAdminState(database,config.admin).catch(()=>{});return send(response,result.error||result.factorFailed?400:200,result.factorFailed?{error:'invalid_admin_reset'}:result);}
          const {token,...result}=await acceptPlatformInvitation(database,config.admin,input);if(token&&database.isEmbedded)await saveEmbeddedPlatformAdminState(database,config.admin).catch(()=>{});return send(response,result.error?400:200,result,token?{'Set-Cookie':adminCookie(token,null,secureCookie,pilot)}:{});
        }
        if (!admin) return send(response, 401, { error: 'unauthorized' });
        if (path === '/api/platform-admin/account/password' || path === '/api/platform-admin/account/mfa-rotate') {
          const key = `platform-security:${admin.id}:${request.socket.remoteAddress}`;
          const now = Date.now();
          const attempts = limits.get(key) ?? { count: 0, until: now + 60_000 };
          if (attempts.until <= now) { attempts.count = 0; attempts.until = now + 60_000; }
          if (attempts.count >= 10) return send(response, 429, { error: 'too_many_attempts' });
          attempts.count++;
          limits.set(key, attempts);
          if (path.endsWith('/password')) {
            const result = await changePlatformPassword(database, admin, config.admin, input, now);
            if (result.error) return send(response, result.error === 'admin_mfa_required' ? 403 : 400, { error: result.error });
            return send(response, 200, { ok: true }, { 'Set-Cookie': adminCookie(result.token, null, secureCookie, pilot) });
          }
          const result = await rotatePlatformMfa(database, admin, config.admin, input, now);
          if (result.error) return send(response, result.error === 'admin_mfa_required' ? 403 : 400, { error: result.error });
          const qr = await QRCode.toDataURL(result.uri, { width: 220, margin: 3 });
          return send(response, 200, { ok: true, email: result.email, secret: result.secret, qr, recoveryCodes: result.recoveryCodes },
            { 'Set-Cookie': adminCookie(result.token, null, secureCookie, pilot) });
        }
        const controlWrites={
          '/api/platform-admin/registrations/decision':()=>decidePilotRegistration(database,admin,input),
          '/api/platform-admin/control':()=>saveControl(database,admin,input),
          '/api/platform-admin/control/preview':()=>previewControl(database,admin,input),
          '/api/platform-admin/content/draft':()=>saveContent(database,admin,input),
          '/api/platform-admin/content/publish':()=>publishContent(database,admin,input),
          '/api/platform-admin/retention/countries':()=>saveRetentionCountryReview(database,admin,input),
          '/api/platform-admin/billing':()=>saveBillingReview(database,admin,input),
          '/api/platform-admin/billing/invoice':()=>readSubscriptionInvoice(database,admin,input.id,input.language??'ar'),
          '/api/platform-admin/costs':()=>addCost(database,admin,input),
          '/api/platform-admin/audit/hold':()=>holdAudit(database,admin,input),
          '/api/platform-admin/services/map-result':()=>serviceRunner.mapResult(admin,input),
        };
        if(controlWrites[path]){const result=await controlWrites[path]();return send(response,result.error==='not_found'?404:result.error==='admin_request_changed'?409:result.error?400:200,result);}
        const supportWrites={
          '/api/platform-admin/support/case':()=>saveSupportCase(database,admin,input),
          '/api/platform-admin/support/grant':()=>createSupportGrant(database,{admin},input),
          '/api/platform-admin/support/revoke':()=>revokeSupportGrant(database,{admin},input),
          '/api/platform-admin/support/open':()=>openSupportSession(database,admin,input),
          '/api/platform-admin/support/close':()=>closeSupportSession(database,admin,input),
          '/api/platform-admin/support/animal':()=>editSupportAnimal(database,admin,input),
          '/api/platform-admin/support/import':()=>importSupportHerd(database,admin,input),
        };
        if(supportWrites[path]){const result=await supportWrites[path]();return send(response,result.error==='not_found'?404:result.error==='support_access_denied'?403:['support_case_changed','stale_animal','already_imported','head_limit_reached'].includes(result.error)?409:result.error?400:200,result);}
        const teamWrites={
          '/api/platform-admin/team/requests/draft':()=>saveTeamDraft(database,admin,teamConfig,input),
          '/api/platform-admin/team/requests/submit':()=>submitTeamRequest(database,admin,teamConfig,input),
          '/api/platform-admin/team/requests/cancel':()=>cancelTeamRequest(database,admin,input),
          '/api/platform-admin/team/requests/decision':()=>decideTeamRequest(database,admin,teamConfig,input),
        };
        if(teamWrites[path]){const result=await teamWrites[path]();
          if(result.state==='approved'&&result.execution==='queued'&&result.kind==='service_test')void serviceRunner.run().catch(()=>console.error('Approved service test could not complete.'));
          if(result.state==='approved'&&result.execution==='queued'&&result.kind?.startsWith('mail_'))void mailer.run().catch(()=>console.error('Approved mail operation could not complete.'));
          if(result.state==='approved'&&result.execution==='executed'&&['invite','resend_invite'].includes(result.kind))Object.assign(result,await deliverPlatformInvitation(database,result.reference,config.admin,teamConfig.mailAvailable?sendAccountMail:null,config.publicOrigin));
          return send(response,result.error==='not_found'?404:result.error==='admin_mfa_required'?403:['admin_request_changed','team_request_pending'].includes(result.error)?409:result.error?400:200,result);}
        const commercialWrites={
          '/api/platform-admin/commercial/catalog':()=>publishCommercialCatalog(database,admin,input),
          '/api/platform-admin/commercial/discount':()=>saveDiscountCode(database,admin,input),
          '/api/platform-admin/commercial/calculate':()=>commercialAccess(admin)?calculateSpecialOffer(input):{error:'not_found'},
          '/api/platform-admin/commercial/offer':()=>saveSpecialOffer(database,admin,input),
          '/api/platform-admin/commercial/offer/decision':()=>decideSpecialOffer(database,admin,input),
          '/api/platform-admin/farms/free-period':()=>grantPlatformFreePeriod(database,admin,input),
          '/api/platform-admin/farms/subscription/quote':()=>quotePlatformSubscription(database,admin,input),
          '/api/platform-admin/farms/subscription/schedule':()=>schedulePlatformSubscription(database,admin,input),
          '/api/platform-admin/farms/subscription/cancel':()=>cancelScheduledSubscription(database,admin,input),
        };
        if(commercialWrites[path]){const result=await commercialWrites[path]();return send(response,result.error==='not_found'?404:
          result.error==='admin_request_changed'||result.error==='subscription_change_pending'?409:result.error?400:200,result);}
        if (path === '/api/platform-admin/standards/expenses') {
          const result = await changeExpenseCategory(database, admin, input);
          return send(response, result.error === 'not_found' ? 404 : result.error === 'admin_request_changed' ? 409 : result.error ? 400 : 200, result);
        }
        if (['/api/platform-admin/standards/pen-space', '/api/platform-admin/audit/settings'].includes(path)) {
          const operation = path.endsWith('/pen-space') ? changePenSpaceStandard : changeAdminLogSetting;
          const result = await operation(database, admin, input);
          return send(response, result.error === 'not_found' ? 404 : result.error === 'admin_request_changed' ? 409 : result.error ? 400 : 200, result);
        }
        if (path === '/api/platform-admin/support/reply') {
          const result = await replyToSupport(database, admin, input);
          return send(response, result.error === 'not_found' ? 404 : result.error === 'support_case_changed' ? 409 : result.error ? 400 : 200, result);
        }
        if (path === '/api/platform-admin/grant') {
          const result = await platformGrant(database, admin, input);
          return send(response, result.error === 'not_found' ? 404 : result.error ? 400 : 200, result);
        }
        if (['/api/platform-admin/team/status', '/api/platform-admin/team/review'].includes(path)) {
          const operation = path.endsWith('/review') ? decidePlatformAccountChange : changePlatformAccount;
          const result = await operation(database, admin, config.admin, input);
          return send(response, result.error === 'not_found' ? 404 : result.error === 'admin_request_changed' ? 409 :
          result.error === 'admin_mfa_required' ? 403 : result.error ? 400 : 200, result);
        }
        return send(response, 404, { error: 'not_found' });
      }
      if (path === '/api/auth/login' || Date.now() - lastInactivitySweep >= 60 * 60_000) {
        await enforceFarmMemberInactivity(database);
        if (pilot) await updateSubscriptionClock(database);
        lastInactivitySweep = Date.now();
      }
      if (request.method === 'GET' && path === '/landing') {
        response.writeHead(302, { Location: '/landing/', 'Cache-Control': 'no-store' }).end();
        return;
      }
      if ((request.method === 'GET' || request.method === 'HEAD') && assets.has(path)) {
        let [relative, type] = assets.get(path);
        if (path === '/' && !url.searchParams.has('view') && !url.hash) {
          const rawToken = sessionToken(request);
          const activeUser = rawToken ? await getSessionUser(database, rawToken) : null;
          if (!activeUser) relative = '../public/landing-home.html';
        }
        let content = await readFile(new URL(relative, import.meta.url));
        if (type.startsWith('text/html')) {
          let html = content.toString('utf8').replaceAll('__CSP_NONCE__', nonce);
          if (path === '/platform-admin-preview.html') html = html.replace('src="/platform-admin.js"', 'src="/platform-admin-preview.js"')
            .replace('class="platform-admin"', 'class="platform-admin" data-preview="true"');
          content = Buffer.from(html);
        }
        response.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
        response.end(request.method === 'HEAD' ? undefined : content);
        return;
      }
      if(request.method==='GET'&&path==='/api/public/content'){const code=url.searchParams.get('code'),language=url.searchParams.get('language')??'ar';if(!['about','faq','contact','privacy','terms','landing'].includes(code)||!['ar','en'].includes(language))return send(response,404,{error:'not_found'});const page=await publishedContent(database,code,language);return send(response,page?200:404,page??{error:'not_found'});}
      if (request.method === 'GET' && path === '/api/health') return send(response, 200, { status: 'ok', schemaVersion: await schemaVersion(database) });
      if (request.method === 'GET' && path === '/api/subscription/offers') {
        const offers=await readPublishedSubscriptionOffers(database);
        return send(response,offers.error?503:200,offers);
      }
      if (request.method === 'GET' && path === '/api/meta') {
        const offers=await readPublishedSubscriptionOffers(database);
        if(offers.error)return send(response,503,offers);
        return send(response, 200, { localDemo: config.localDemo, closedPilot: pilot, registrationMode:config.registrationMode??'invitation',socialLoginAvailable: Boolean(google),
          countries:(await platformValue(database,'countries',arabCountries)).filter(c=>c.enabled).map(({code,name,currency,dial,timeZone})=>({code,name,currency,dial,timeZone})),
          plans:offers.plans.map(p=>({code:p.code,name:p.name,headLimit:p.heads,userLimit:p.users,siteLimit:p.sites,...(config.registrationMode==='approval'?{annualFils:p.annualFils}:{})})) });
      }
      const token = sessionToken(request);
      const user = token ? await getSessionUser(database, token) : null;
      if (request.method === 'GET' && (path === '/api/auth/google/callback' || path === '/api/auth/google/callback/')) {
        if (!google) return send(response, 404, { error: 'not_found' });
        if (!googleAttempt(request, 'callback')) return send(response, 429, { error: 'too_many_attempts' });
        await enforceFarmMemberInactivity(database);
        const result = user ? { status: 'signed_in', cookies: await google.clear(request) } : await google.callback(request, url.searchParams);
        const userId = user?.id ?? result.userId;
        const finalStatus = userId ? 'signed_in' : result.status;
        let location = `/login?google=${encodeURIComponent(finalStatus)}${config.localDemo && result.reason ? `&reason=${encodeURIComponent(result.reason)}` : ''}`;
        if (userId) {
          const farms = await listFarms(database, userId);
          location = farms.length === 1 ? '/owner-preview.html' : '/login';
        }
        const callbackCookies = result.token ? [...result.cookies, sessionCookie(result.token, true)] : result.cookies;
        const handoff = config.localDemo && (result.token || finalStatus === 'register' || finalStatus === 'link')
          ? createGoogleHandoff(callbackCookies) : undefined;
        const payload = JSON.stringify({
          type: 'ALHADEERA_GOOGLE_AUTH',
          status: finalStatus,
          location,
          ...(handoff ? { handoff } : {}),
          ...(config.localDemo && result.reason ? { reason: result.reason } : {})
        }).replace(/</g, '\\u003c');
        const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>الحظيرة</title></head><body><p>جارٍ إكمال تسجيل الدخول…</p><script nonce="${nonce}">const data=${payload};if(window.opener){window.opener.postMessage(data,window.location.origin);window.close();}else{window.location.replace(data.location);}</script></body></html>`;
        response.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer',
          'Set-Cookie': callbackCookies
        }).end(html);
        return;
      }
      if (request.method === 'GET' && path === '/api/auth/google/proof') {
        if (!google || user || !mutationAllowed(request)) return send(response, 404, { error: 'not_found' });
        const proof = await google.proof(request);
        return send(response, proof ? 200 : 400, proof ?? { error: 'google_sign_in_expired' });
      }
      const queryFarm = user ? await pilotFarmAccess(database, user.id, url.searchParams.get('farmId')) : null;
      const subscriptionOfferRead = request.method === 'GET' && path === '/api/subscription/catalog';
      if (!subscriptionOfferRead && (queryFarm === 'stopped' || queryFarm === 'read_only' && request.method === 'POST')) {
        return send(response, 403, { error: queryFarm === 'stopped' ? 'subscription_stopped' : 'subscription_read_only' });
      }
      if (request.method === 'GET' && path === '/api/me') return send(response, 200, {
        user, ...(pilot ? { canCreateFarm: Boolean(user && (await canCreatePilotFarm(database, user.id))) } : {})
      });
      if(request.method==='GET'&&path==='/api/account/subscription'){
        if(!user)return send(response,401,{error:'unauthorized'});
        const result=await accountSubscriptionAccess(database,user.id,config.trialIdentityKey??process.env.ALHADEERA_TRIAL_HMAC_KEY);
        return send(response,result.error?503:200,result,{'Cache-Control':'private, no-store'});
      }
      if (request.method === 'GET' && path === '/api/farms') return user ? send(response, 200, { farms: await listFarms(database, user.id) }) : send(response, 401, { error: 'unauthorized' });
      if (request.method === 'GET' && path === '/api/farm-tasks') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await listFarmTasks(database, user.id, Object.fromEntries(url.searchParams));
        return send(response, result.error === 'not_found' ? 404 : result.error ? 400 : 200, result);
      }
      if (request.method === 'GET' && path === '/api/herd/pen-audit') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await readPenAudits(database, user.id, Object.fromEntries(url.searchParams));
        return send(response, result.error ? 404 : 200, result);
      }
      if (request.method === 'GET' && path === '/api/farm-tasks/field-snapshot') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await fieldTaskSnapshot(database, user.id, url.searchParams.get('farmId'));
        return send(response, result.error ? 404 : 200, result);
      }
      if (request.method === 'GET' && path === '/api/farm-overview') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await farmOverview(database, user.id, url.searchParams.get('farmId'));
        return send(response, result.error ? 404 : 200, result);
      }
      if (request.method === 'GET' && path === '/api/farm-support') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await readFarmSupport(database, user.id, url.searchParams.get('farmId'), url.searchParams.get('caseId'));
        return send(response, result.error ? 404 : 200, result);
      }
      if (request.method === 'GET' && path === '/api/farm-finance') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await readFarmFinance(database, user.id, Object.fromEntries(url.searchParams));
        return send(response, result.error === 'not_found' ? 404 : result.error ? 400 : 200, result);
      }
      if (request.method === 'GET' && path === '/api/farm-finance/report') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const query = Object.fromEntries(url.searchParams);
        const result = await readFarmFinanceReport(database, user.id, query);
        if (result.error || query.format !== 'xlsx') return send(response, result.error === 'not_found' ? 404 : result.error ? 400 : 200, result);
        const workbook = await farmFinanceWorkbook(result);
        const period = result.from ? `${result.from}-${result.to}` : result.to;
        response.writeHead(200, {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename="alhadeera-${result.type}-${period}.xlsx"`,
          'Cache-Control': 'private, no-store',
        });
        return response.end(workbook);
      }
      if (request.method === 'GET' && path === '/api/farm-records/export') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await farmRecordsExport(database, user.id, Object.fromEntries(url.searchParams));
        if (result.error) return send(response, result.error === 'not_found' ? 404 : result.error === 'export_too_large' ? 413 : 400, result);
        return send(response, 200, result, { 'Content-Disposition': `attachment; filename="alhadeera-${result.group}.json"`, 'Cache-Control': 'private, no-store' });
      }
      if(request.method==='GET'&&path==='/api/farms/retention'){
        if(!user)return send(response,401,{error:'unauthorized'});
        const result=await readRetention(database,user.id,Object.fromEntries(url.searchParams));
        if(!result.error)result.deletionExecution=retentionMaintenance.mode==='scheduled'?'scheduled':'eligibility_only';
        return send(response,result.error==='not_found'?404:result.error?400:200,result);
      }
      if(request.method==='GET'&&path==='/api/farms/retention/export'){
        if(!user)return send(response,401,{error:'unauthorized'});
        const result=await exportRetentionRecords(database,user.id,Object.fromEntries(url.searchParams));return send(response,result.error==='not_found'?404:result.error?400:200,result,result.error?{}:{'Content-Disposition':'attachment; filename="alhadeera-retention-record.json"','Cache-Control':'private, no-store'});
      }
      if (request.method === 'GET' && ['/api/farm-records/attachments','/api/farms/retention/attachments'].includes(path)) {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const attachments = await (path==='/api/farm-records/attachments'?farmExportAttachments:retentionCandidateAttachments)(database, user.id, Object.fromEntries(url.searchParams));
        if (attachments.error) return send(response, attachments.error === 'export_too_large' ? 413 :
        ['not_found', 'no_attachments'].includes(attachments.error) ? 404 : 400, attachments);
        if (url.searchParams.get('check') === '1') return send(response, 200, { count: attachments.rows.length });
        response.writeHead(200, { 'Content-Type': 'application/x-tar', 'Cache-Control': 'private, no-store',
          'Content-Disposition': 'attachment; filename="alhadeera-attachments.tar"' });
        const controller = new AbortController();
        const farmId = url.searchParams.get('farmId');
        response.once('close', () => controller.abort());
        try {
          for (const row of attachments.rows) {
            if (response.destroyed || pilot && (await pilotFarmAccess(database, user.id, farmId)) === 'stopped') break;
            const bytes = await attachments.find(row.id);
            if (!bytes) continue;
            const name = `${attachments.photos ? 'photo' : 'purchase'}-${row.id}.${attachments.photos ? 'jpg' : 'pdf'}`;
            const padding = (512 - bytes.length % 512) % 512;
            const block = Buffer.concat([tarAttachmentHeader(name, bytes.length), bytes, Buffer.alloc(padding)]);
            if (!response.write(block)) await once(response, 'drain', { signal: controller.signal });
          }
          if (!response.destroyed) response.end(Buffer.alloc(1024));
        } catch {response.destroy();}
        return;
      }
      if (request.method === 'GET' && path === '/api/farms/cleaning-standards') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await readCleaningStandards(database, user.id, url.searchParams.get('farmId'));
        return send(response, result.error ? 404 : 200, result);
      }
      if (request.method === 'GET' && path === '/api/subscription/catalog') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await readSubscriptionCatalog(database, user.id, url.searchParams.get('farmId'));
        return send(response, result.error === 'not_found' ? 404 : result.error ? 503 : 200, result);
      }
      if (request.method === 'GET' && path === '/api/farms/routine-standards') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await readRoutineStandards(database, user.id, url.searchParams.get('farmId'));
        return send(response, result.error ? 404 : 200, result);
      }
      if (request.method === 'GET' && path === '/api/team') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await listTeam(database, user.id, url.searchParams.get('farmId'));
        return send(response, result.error ? 404 : 200, result);
      }
      if (request.method === 'GET' && path === '/api/team/invitations/resolve') {
        if (pilot) return send(response, 405, { error: 'method_not_allowed' }, { Allow: 'POST' });
        const result = await resolveTeamInvitation(database, url.searchParams.get('token'));
        return send(response, result.error ? 404 : 200, result);
      }
      if (request.method === 'GET' && path === '/api/pens') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await listPens(database, user.id, url.searchParams.get('farmId'));
        return send(response, result.error ? result.error === 'not_found' ? 404 : 400 : 200, result);
      }
      if (request.method === 'GET' && path === '/api/opening-herd') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await listOpeningHerd(database, user.id, url.searchParams.get('farmId'), url.searchParams.get('scope') === 'active');
        return send(response, result.error ? result.error === 'not_found' ? 404 : 400 : 200, result);
      }
      if (request.method === 'GET' && path === '/api/herd') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const farmId = url.searchParams.get('farmId');
        const animalId = url.searchParams.get('animalId');
        const result = animalId ? await readDailyAnimal(database, user.id, farmId, animalId, true) : await listDailyHerd(database, user.id, farmId);
        return send(response, result.error ? 404 : 200, result);
      }
      if (request.method === 'GET' && path === '/api/herd/death') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const page = Number(url.searchParams.get('page') ?? '0');
        const result = await listAnimalDeaths(database, user.id, url.searchParams.get('farmId'), page);
        return send(response, result.error === 'not_found' ? 404 : result.error ? 400 : 200, result);
      }
      if (request.method === 'GET' && path === '/api/herd/growth') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await readGrowthReport(database, user.id, Object.fromEntries(url.searchParams));
        return send(response, result.error === 'not_found' ? 404 : result.error ? 400 : 200, result);
      }
      if (request.method === 'GET' && path === '/api/herd/costs') {
        if (!user) return send(response, 401, {error: 'unauthorized'});
        const result = await readAnimalCostReport(database, user.id, Object.fromEntries(url.searchParams));
        return send(response, result.error === 'not_found' ? 404 : result.error ? 400 : 200, result, {'Cache-Control': 'private, no-store'});
      }
      if (request.method === 'GET' && path === '/api/herd/cost-allocations/options') {
        if (!user) return send(response, 401, {error: 'unauthorized'});
        const result = await readAnimalCostAllocationOptions(database, user.id, Object.fromEntries(url.searchParams));
        return send(response, result.error === 'not_found' ? 404 : result.error ? 400 : 200, result, {'Cache-Control': 'private, no-store'});
      }
      if (request.method === 'GET' && ['/api/herd/bcs', '/api/herd/mating-programs'].includes(path)) {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const farmId = url.searchParams.get('farmId');
        const result = path.endsWith('/bcs') ? await listBcs(database, user.id, farmId, url.searchParams.get('animalId')) : await
        listMatingPrograms(database, user.id, farmId);
        return send(response, result.error ? 404 : 200, result);
      }
      if (request.method === 'GET' && path === '/api/herd/record-image') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const image = await readRecordImage(database, user.id, url.searchParams.get('farmId'), url.searchParams.get('recordId'));
        if (!image) return send(response, 404, { error: 'not_found' });
        response.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Disposition': 'inline', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
        response.end(image.contents);
        return;
      }
      if (request.method === 'GET' && path === '/api/procurement') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await listProcurement(database, user.id, url.searchParams.get('farmId'), config.admin?await mailer.available('purchase'):Boolean(sendPurchaseMail));
        return send(response, result.error ? 404 : 200, result);
      }
      if (request.method === 'GET' && path === '/api/procurement/orders/pdf') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const document = await purchaseDocument(database, user.id, url.searchParams.get('farmId'), url.searchParams.get('orderId'));
        if (!document) return send(response, 404, { error: 'not_found' });
        let pdf;
        try {pdf = await generatePdf(document);}
        catch {return send(response, 503, { error: 'purchase_pdf_unavailable' });}
        response.writeHead(200, { 'Content-Type': 'application/pdf', 'Cache-Control': 'private, no-store',
          'Content-Disposition': `attachment; filename="${document.details.orderNumber}.pdf"`, 'Content-Length': pdf.length });
        response.end(pdf);
        return;
      }
      if (request.method === 'GET' && path === '/api/feed') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await listFeed(database, user.id, url.searchParams.get('farmId'));
        return send(response, result.error ? 404 : 200, result);
      }
      if (request.method === 'GET' && path === '/api/feed/operations') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await listFeedOperations(database, user.id, url.searchParams.get('farmId'));
        return send(response, result.error ? 404 : 200, result);
      }
      if (request.method === 'GET' && path === '/api/production/sales') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await readProductionSales(database, user.id, Object.fromEntries(url.searchParams));
        return send(response, result.error ? 404 : 200, result);
      }
      if (request.method === 'GET' && path === '/api/production/sales/animal-pricing') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await readAnimalSalePricing(database, user.id, Object.fromEntries(url.searchParams));
        return send(response, result.error ? 404 : 200, result);
      }
      if (request.method === 'GET' && path === '/api/production/sales/customers') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await lookupSaleCustomers(database, user.id, Object.fromEntries(url.searchParams));
        return send(response, result.error === 'not_found' ? 404 : result.error ? 400 : 200, result);
      }
      if (request.method === 'GET' && path === '/api/production/sales/returns') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await readSaleReturns(database, user.id, Object.fromEntries(url.searchParams));
        return send(response, result.error ? 404 : 200, result);
      }
      if (request.method === 'GET' && path === '/api/production/sales/returns/eligible') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await readReturnableSales(database, user.id, Object.fromEntries(url.searchParams));
        return send(response, result.error ? 404 : 200, result);
      }
      if (request.method === 'GET' && path === '/api/production/sales/reservations') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await readReservations(database, user.id, Object.fromEntries(url.searchParams));
        return send(response, result.error ? 404 : 200, result);
      }
      if (request.method === 'GET' && path === '/api/production/milk') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await listMilkings(database, user.id, Object.fromEntries(url.searchParams));
        return send(response, result.error === 'not_found' ? 404 : result.error ? 400 : 200, result);
      }
      if (request.method === 'GET' && path === '/api/production/manure') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await listManure(database, user.id, Object.fromEntries(url.searchParams));
        return send(response, result.error === 'not_found' ? 404 : result.error ? 400 : 200, result);
      }
      if (request.method === 'GET' && path === '/api/production/manure/standards') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await readManureStandards(database, user.id, Object.fromEntries(url.searchParams));
        return send(response, result.error ? 404 : 200, result);
      }
      if (request.method === 'GET' && path === '/api/production/conversions') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await listProductionConversions(database, user.id, Object.fromEntries(url.searchParams));
        return send(response, result.error === 'not_found' ? 404 : result.error ? 400 : 200, result);
      }
      if (request.method === 'GET' && path === '/api/animal-care') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await listAnimalCare(database, user.id, url.searchParams.get('farmId'), url.searchParams.get('animalId'));
        return send(response, result.error ? 404 : 200, result);
      }
      if(request.method==='GET'&&['/api/farms/stage-standards','/api/farms/stage-reviews'].includes(path)){
        if(!user)return send(response,401,{error:'unauthorized'});
        const result=await (path.endsWith('stage-standards')?readStageStandards:readStageReviews)(database,user.id,url.searchParams.get('farmId'));
        return send(response,result.error?404:200,result);
      }
      if (request.method === 'GET' && path === '/api/farms/sacrifice-age') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await readSacrificeAge(database, user.id, url.searchParams.get('farmId'));
        return send(response, result.error ? 404 : 200, result);
      }
      if (request.method === 'GET' && path === '/api/farms/sale-readiness-standards') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await readSaleReadinessStandards(database, user.id, url.searchParams.get('farmId'));
        return send(response, result.error ? 404 : 200, result);
      }
      if (request.method === 'GET' && path === '/api/farms/care-standards') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await readCareStandards(database, user.id, url.searchParams.get('farmId'));
        return send(response, result.error ? 404 : 200, result);
      }
      if (request.method === 'GET' && path === '/api/feed/rations/heads') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await previewFeedRationHeads(database, user.id, {
          farmId: url.searchParams.get('farmId'), penIds: url.searchParams.getAll('penId'),
          sexScope: url.searchParams.get('sexScope'), useCode: url.searchParams.get('useCode')
        });
        return send(response, result.error === 'not_found' ? 404 : result.error ? 400 : 200, result);
      }
      if (request.method === 'GET' && path === '/api/pen-intake/scan') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await scanPenIntakeAnimal(database, user.id, url.searchParams.get('farmId'),
        url.searchParams.get('penId'), url.searchParams.get('qr'));
        return send(response, result.error === 'not_found' || result.error === 'animal_not_found' ? 404 :
        result.error ? 400 : 200, result);
      }
      if (request.method === 'GET' && path === '/api/animal-placement') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await scanAnimalPlacement(database, user.id, url.searchParams.get('farmId'), url.searchParams.get('qr'));
        return send(response, result.error === 'not_found' ? 404 : result.error ? 400 : 200, result);
      }
      if (request.method === 'GET' && path === '/api/opening-herd/template') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        if (!(await openingHerdOwner(database, user.id, url.searchParams.get('farmId')))) return send(response, 404, { error: 'not_found' });
        const workbook = await openingHerdTemplate();
        response.writeHead(200, {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': 'attachment; filename="opening-herd-template.xlsx"',
          'Cache-Control': 'private, no-store'
        });
        response.end(workbook);
        return;
      }
      if (request.method === 'GET' && path === '/api/opening-herd/export') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const farmId = url.searchParams.get('farmId');
        const result = url.searchParams.get('scope') === 'active' ? await listDailyHerd(database, user.id, farmId) : await
        listOpeningHerd(database, user.id, farmId);
        if (result.error) return send(response, 404, { error: 'not_found' });
        const workbook = await openingHerdExportWorkbook(result.animals);
        response.writeHead(200, {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': 'attachment; filename="alhadeera-herd.xlsx"',
          'Cache-Control': 'private, no-store'
        });
        response.end(workbook);
        return;
      }
      if (request.method === 'GET' && path === '/api/opening-herd/qr') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const { animal } = await readDailyAnimal(database, user.id, url.searchParams.get('farmId'), url.searchParams.get('animalId'));
        if (!animal) return send(response, 404, { error: 'not_found' });
        const svg = await QRCode.toString(`ALHADEERA:ANIMAL:${animal.id}`, {
          type: 'svg', errorCorrectionLevel: 'M', margin: 1, width: 512,
          color: { dark: '#000000', light: '#FFFFFFFF' }
        });
        response.writeHead(200, { 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'private, no-store' });
        response.end(svg);
        return;
      }
      if (request.method === 'GET' && path === '/api/pens/qr') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const pen = await getPen(database, user.id, url.searchParams.get('farmId'), url.searchParams.get('penId'));
        if (!pen) return send(response, 404, { error: 'not_found' });
        const svg = await QRCode.toString(`ALHADEERA:PEN:${pen.id}`, {
          type: 'svg', errorCorrectionLevel: 'H', margin: 4, width: 1024,
          color: { dark: '#10261B', light: '#FFFFFFFF' }
        });
        response.writeHead(200, { 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'private, no-store' });
        response.end(svg);
        return;
      }
      if(request.method==='GET'&&path==='/api/upload-limits'){if(!user)return send(response,401,{error:'unauthorized'});return send(response,200,await recordImageLimits(database));}
      if (request.method === 'GET' && path === '/api/maps-config') {
        // This is the website-restricted browser key, needed to select a location before approval.
        if (!user&&!(pilot&&config.registrationMode==='approval')) return send(response, 401, { error: 'unauthorized' });
        let key = config.googleMapsApiKey;
        if (!key && config.googleMapsKeyPath) {
          try {key = (await readFile(config.googleMapsKeyPath, 'utf8')).trim();}
          catch (error) {if (error.code !== 'ENOENT') throw error;}
        }
        key=await mapsConfig(database,config.admin??{},config.publicOrigin??'http://'+request.headers.host,key);
        if (!key) return send(response, 503, { error: 'maps_not_configured' });
        return send(response, 200, { apiKey: key });
      }
      if (request.method !== 'POST') return send(response, 404, { error: 'not_found' });
      if (!mutationAllowed(request)) return send(response, 403, { error: 'forbidden' });
      if (pilot && request.headers.origin !== config.publicOrigin) return send(response, 403, { error: 'forbidden' });
      if (path === '/api/opening-herd/qr-batch') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const body = await bodyJson(request, 64 * 1024);
        const farmId = typeof body.farmId === 'string' ? body.farmId.trim() : '';
        const requestedIds = Array.isArray(body.animalIds)
          ? [...new Set(body.animalIds.filter((id) => typeof id === 'string' && id.trim()).map((id) => id.trim()))].slice(0, 400)
          : [];
        if (!farmId || !requestedIds.length) return send(response, 400, { error: 'invalid_request' });
        const herd = await listDailyHerd(database, user.id, farmId);
        if (herd.error) return send(response, 404, { error: 'not_found' });
        const byId = new Map(herd.animals.map((a) => [a.id, a]));
        const items = [];
        for (const id of requestedIds) {
          const animal = byId.get(id);
          if (!animal) continue;
          const svg = await QRCode.toString(`ALHADEERA:ANIMAL:${animal.id}`, {
            type: 'svg', errorCorrectionLevel: 'M', margin: 1, width: 512,
            color: { dark: '#000000', light: '#FFFFFFFF' }
          });
          items.push({ id: animal.id, code: animal.code, svg });
        }
        return send(response, 200, { items }, { 'Cache-Control': 'private, no-store' });
      }
      if (path === '/api/opening-herd/import/preview' || path === '/api/opening-herd/import/commit') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const farmId = url.searchParams.get('farmId');
        if (!(await openingHerdOwner(database, user.id, farmId))) return send(response, 404, { error: 'not_found' });
        if (!['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/octet-stream'].includes(request.headers['content-type'])) {
          return send(response, 415, { error: 'invalid_file_type' });
        }
        const parsed = await parseOpeningHerdWorkbook(await bodyWorkbook(request,(await recordImageLimits(database)).excelBytes), database, farmId);
        if (parsed.error) return send(response, 400, parsed);
        const validation = await validateOpeningRows(database, user.id, farmId, parsed.rows);
        if (validation.error) return send(response, validation.error === 'head_limit_reached' ? 409 : 400, validation);
        if (path.endsWith('/preview')) return send(response, 200, {
          total: parsed.rows.length, valid: validation.normalized.length, errors: validation.errors,
          unassigned: validation.normalized.filter((item) => !item.penId).length
        });
        if (validation.errors.length) return send(response, 400, { error: 'invalid_rows', errors: validation.errors });
        const result = await importOpeningAnimals(database, user.id, farmId, parsed.rows, parsed.sha256);
        if (!result.error) invalidateTaskSync(database, farmId);
        return send(response, result.error === 'already_imported' || result.error === 'head_limit_reached' ? 409 :
        result.error ? 400 : 201, result);
      }
      const imageForm = path === '/api/herd/bcs' || path === '/api/animal-care/events';
      const largeForm = path.startsWith('/api/production/') || path === '/api/herd/pen-audit' || path === '/api/herd/mating-programs' || path === '/api/herd/cost-allocations';
      const input = await bodyJson(request, imageForm ? 1_420_000 : largeForm ? 256 * 1024 : undefined);
      if (user && typeof input.farmId === 'string' && path!=='/api/subscription/checkout') {
        const access = await pilotFarmAccess(database, user.id, input.farmId);
        if (access === 'read_only' && path !== '/api/farm-support' || access === 'stopped') {
          return send(response, 403, { error: access === 'stopped' ? 'subscription_stopped' : 'subscription_read_only' });
        }
        invalidateTaskSync(database, input.farmId);
      }
      if(path==='/api/subscription/checkout'){
        if(!user)return send(response,401,{error:'unauthorized'});
        const key='subscription-choice:'+user.id,now=Date.now(),attempt=limits.get(key)??{count:0,until:now+60000};
        if(attempt.until<=now){attempt.count=0;attempt.until=now+60000;}if(attempt.count>=10)return send(response,429,{error:'too_many_attempts'});attempt.count++;limits.set(key,attempt);
        const result=await createSubscriptionCheckout(database,user.id,input);
        return send(response,result.error==='not_found'?404:result.error?409:201,result,{'Cache-Control':'private, no-store'});
      }
      if (['/api/farm-support/reply','/api/farm-support/grant','/api/farm-support/revoke'].includes(path)) {
        if(!user)return send(response,401,{error:'unauthorized'});
        const result=path.endsWith('/reply')?await replyFarmSupport(database,user.id,input):path.endsWith('/grant')?await createSupportGrant(database,{userId:user.id},input):await revokeSupportGrant(database,{userId:user.id},input);
        return send(response,result.error==='not_found'?404:result.error==='support_case_changed'?409:result.error?400:200,result);
      }
      if (path === '/api/farm-support') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await createFarmSupportCase(database, user.id, input);
        return send(response, result.error === 'not_found' ? 404 : result.error === 'support_case_changed' ? 409 :
        result.error === 'too_many_attempts' ? 429 : result.error ? 400 : 201, result);
      }
      if (path === '/api/team/invitations/resolve') {
        const result = await resolveTeamInvitation(database, input?.token);
        return send(response, result.error ? 404 : 200, result);
      }
      if (path === '/api/farm-finance/expense') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await recordFarmExpense(database, user.id, input ?? {});
        return send(response, result.error === 'not_found' ? 404 : result.error === 'farm_expense_changed' ? 409 : result.error ? 400 : 200, result);
      }
      if (path === '/api/herd/cost-allocations') {
        if (!user) return send(response, 401, {error: 'unauthorized'});
        const result = await allocateAnimalExpense(database, user.id, input ?? {});
        return send(response, result.error === 'not_found' ? 404 : result.error === 'animal_cost_allocation_changed' ? 409 : result.error ? 400 : 200,
          result, {'Cache-Control': 'private, no-store'});
      }
      if (path === '/api/farm-finance/recurrence/stop') {
        if (!user) return send(response,401,{error:'unauthorized'});
        const result = await stopFarmExpenseRecurrence(database,user.id,input ?? {});
        return send(response,result.error==='not_found'?404:result.error?400:200,result);
      }
      if (path === '/api/farms/cleaning-standards') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await saveCleaningStandards(database, user.id, input ?? {});
        if (!result.error) await syncScheduledFarmTasks(database, input.farmId, undefined, { force: true });
        return send(response, result.error === 'not_found' ? 404 : result.error === 'cleaning_standards_changed' ? 409 : result.error ? 400 : 200, result);
      }
      if (path === '/api/farms/routine-standards') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await saveRoutineStandards(database, user.id, input ?? {});
        if (!result.error) await syncScheduledFarmTasks(database, input.farmId, undefined, { force: true });
        return send(response, result.error === 'not_found' ? 404 : result.error === 'routine_standards_changed' ? 409 : result.error ? 400 : 200, result);
      }
      if (path === '/api/farm-tasks/field-key') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await fieldTaskKey(database, user.id, input?.farmId);
        return send(response, result.error ? 404 : 200, result);
      }
      if (path === '/api/farm-tasks/field-report') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await submitFieldReport(database, user.id, input ?? {});
        return send(response, result.error === 'not_found' ? 404 : result.error === 'field_report_changed' ? 409 : result.error ? 400 : 201, result);
      }
      if (path === '/api/farm-tasks/inspection-issues/resolve') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await resolveInspectionIssue(database, user.id, input ?? {});
        return send(response, result.error === 'not_found' ? 404 : result.error ? 400 : 200, result);
      }
      if (['/api/farm-tasks/assign', '/api/farm-tasks/change', '/api/farm-tasks/program'].includes(path)) {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        if (typeof input?.farmId !== 'string') return send(response, 400, { error: 'invalid_farm_task' });
        const handle = path.endsWith('/assign') ? assignFarmTask : path.endsWith('/program') ? updateCleaningProgram : changeFarmTask;
        const result = await handle(database, user.id, input);
        return send(response, result.error === 'not_found' ? 404 : result.error === 'farm_task_changed' ? 409 : result.error ? 400 : 200, result);
      }
      if (herdActions.has(path)) {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        if (typeof input?.farmId !== 'string') return send(response, 400, { error: 'invalid_farm' });
        const result = await herdActions.get(path)(database, user.id, input);
        const conflicts = ['stale_animal', 'quarantine_not_ready', 'head_limit_reached', 'audit_changed', 'farm_task_changed', 'care_operation_changed', 'death_pen_unavailable', 'program_overlap', 'program_ineligible', 'program_close_kin', 'pen_close_kin'];
        return send(response, result.error === 'not_found' ? 404 : conflicts.includes(result.error) ? 409 : result.error ? 400 : 200, result);
      }
      if (feedStockActions.has(path)) {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        if (typeof input?.farmId !== 'string') return send(response, 400, { error: 'invalid_stock_operation' });
        const result = await feedStockActions.get(path)(database, user.id, input);
        return send(response, result.error === 'not_found' ? 404 : ['stock_operation_changed', 'feed_stock_shortage'].includes(result.error) ? 409 : result.error ? 400 : 200, result);
      }
      if (productionStockActions.has(path)) {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        if (typeof input?.farmId !== 'string') return send(response, 400, { error: 'invalid_production_operation' });
        const result = await productionStockActions.get(path)(database, user.id, input);
        const conflicts = ['production_stock_changed', 'duplicate_product_name', 'conversion_has_movements', 'head_limit_reached', 'output_below_moved', 'customer_phone_exists',
        'reservation_changed', 'reservation_expired', 'reservation_balance_unsettled', 'sale_return_changed', 'sale_return_package_already_returned',
        'sale_return_quarantine_required', 'sale_return_stock_blocked', 'sale_return_window_ended', 'product_repack_blocked', 'product_repack_quantity_mismatch'];
        return send(response, result.error === 'not_found' ? 404 : conflicts.includes(result.error) ? 409 : result.error ? 400 : 200, result);
      }
      if (path === '/api/production/milk') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await saveMilking(database, user.id, input);
        return send(response, result.error === 'not_found' ? 404 : result.error === 'invalid_milking' ? 400 : result.error ? 409 : 201, result);
      }
      if (path === '/api/production/manure' || path === '/api/production/manure/standards') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const save = path.endsWith('/standards') ? saveManureStandards : saveManureCollection;
        const result = await save(database, user.id, input);
        return send(response, result.error === 'not_found' ? 404 : result.error === 'manure_conflict' ? 409 : result.error ? 400 : 201, result);
      }
      if (path === '/api/production/conversions') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await confirmProductionConversion(database, user.id, input);
        return send(response, result.error === 'not_found' ? 404 : result.error === 'invalid_conversion' ? 400 : result.error ? 409 : 201, result);
      }
      if (path === '/api/animal-placement') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await updateAnimalPlacement(database, user.id, input);
        const conflicts = ['stale_animal', 'isolation_locked', 'pen_close_kin'];
        return send(response, result.error === 'not_found' ? 404 : conflicts.includes(result.error) ? 409 : result.error ? 400 : 200, result);
      }
      if (['/api/animal-care/events', '/api/animal-care/vaccinations', '/api/animal-care/vaccinations/change'].includes(path)) {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const action = path.endsWith('/change') ? changeVaccinationAppointment :
        path.endsWith('/events') ? saveAnimalCareEvent : scheduleVaccination;
        const result = await action(database, user.id, input);
        const conflict = ['care_rest_active', 'care_cycle_open', 'care_stock_shortage', 'care_lot_mismatch', 'care_close_kin',
        'care_not_in_mating', 'care_pregnancy_required', 'care_release_blocked', 'vaccination_exists', 'vaccination_confirmed',
        'dose_record_changed', 'dose_record_duplicate', 'vaccination_cancelled', 'vaccination_changed', 'care_correction_linked', 'care_stock_unlinked'];
        const successStatus = path.endsWith('/change') ? 200 : 201;
        return send(response, result.error === 'not_found' ? 404 : conflict.includes(result.error) ? 409 : result.error ? 400 : successStatus, result);
      }
      if (path === '/api/animal-care/vet-visits') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await requestVetVisit(database, user.id, input, config.admin?await mailer.available('vet')?(message)=>mailer.send('vet',message,{farmId:input.farmId}):null:config.sendVetMail??sendPurchaseMail);
        return send(response, result.error === 'not_found' ? 404 : result.error ? 400 : 200, result);
      }
      if (path === '/api/alerts/quick-vet-request') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const vetSender = config.admin
          ? (await mailer.available('vet') ? (message) => mailer.send('vet', message, { farmId: input?.farmId }) : null)
          : (config.sendVetMail ?? sendPurchaseMail);
        const proto = String(request.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
        const host = String(request.headers['x-forwarded-host'] || request.headers.host || '').split(',')[0].trim();
        const origin = config.publicOrigin || (host ? `${proto}://${host}` : '');
        const result = await quickRequestVisitingVet(database, user.id, input, { sendMail: vetSender, publicOrigin: origin });
        return send(response, result.error === 'not_found' ? 404 : result.error ? 400 : 200, result);
      }
      if (path === '/api/alerts/quick-feed-order') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const orderSender = config.admin
          ? (await mailer.available('purchase') ? (message) => mailer.send('purchase', message, { farmId: input?.farmId }) : null)
          : sendPurchaseMail;
        const result = await quickOrderFeed(database, user.id, input, {
          sendMail: orderSender,
          generatePdf: renderPdf ? generatePdf : null,
        });
        return send(response, result.error === 'not_found' ? 404 : result.error ? 400 : 201, result);
      }
      if (path === '/api/procurement/orders/send') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const document = await purchaseDocument(database, user.id, input?.farmId, input?.orderId);
        if (!document) return send(response, 404, { error: 'not_found' });
        if (!document.recipient || !(config.admin?await mailer.available('purchase'):Boolean(sendPurchaseMail))) {
          return send(response, 409, { error: !document.recipient ? 'no_email' : 'not_configured' });
        }
        let pdf;
        try {pdf = await generatePdf(document);}
        catch {return send(response, 503, { error: 'purchase_pdf_unavailable' });}
        const deliveryStatus = await deliverPurchaseOrder(database, document, pdf, config.admin?(message)=>mailer.send('purchase',message,{farmId:input.farmId}):sendPurchaseMail);
        return send(response, 200, { deliveryStatus });
      }
      if (purchaseActions.has(path)) {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        if (!input || typeof input !== 'object') return send(response, 400, { error: 'invalid_body' });
        const result = await purchaseActions.get(path)(database, user.id, input);
        if (path === '/api/procurement/orders' && !result.error) {
          const document = await purchaseDocument(database, user.id, input.farmId, result.id);
          result.orderNumber = document.details.orderNumber;
          result.deliveryStatus = !document.recipient ? 'no_email' : !(config.admin?await mailer.available('purchase'):Boolean(sendPurchaseMail)) ? 'not_configured' : 'pending';
          if (renderPdf || document.pdf) {
            let pdf;
            try {pdf = await generatePdf(document);} catch {result.pdfUnavailable = true;}
            if (pdf && result.deliveryStatus === 'pending') {
              result.deliveryStatus = await deliverPurchaseOrder(database, document, pdf, config.admin?(message)=>mailer.send('purchase',message,{farmId:input.farmId}):sendPurchaseMail);
            }
          }
        }
        const updatingRecord = path === '/api/procurement/suppliers' && input.supplierId !== undefined ||
        path === '/api/procurement/materials' && input.materialId !== undefined;
        const status = result.error === 'not_found' ? 404 : result.error ? 400 : updatingRecord ? 200 : 201;
        return send(response, status, result);
      }
      if (path === '/api/feed/items' || path === '/api/feed/batches' ||
      path === '/api/feed/rations' || path === '/api/feed/rations/stop') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = path === '/api/feed/items' ? await createFeedItem(database, user.id, input) :
        path === '/api/feed/batches' ? await addFeedBatch(database, user.id, input) :
        path === '/api/feed/rations' ? await saveFeedRation(database, user.id, input) : await
        stopFeedRation(database, user.id, input);
        if (!result.error && path.startsWith('/api/feed/rations')) await syncScheduledFarmTasks(database, input.farmId, undefined, { force: true });
        return send(response, result.error === 'not_found' ? 404 :
        ['item_exists', 'ration_exists', 'batch_already_used'].includes(result.error) ? 409 :
        result.error ? 400 : path.endsWith('/stop') || path === '/api/feed/batches' && input.batchId ? 200 : 201, result);
      }
      if (path === '/api/auth/register') {
        if (!config.localDemo && !pilot) return send(response, 503, { error: 'registration_unavailable' });
        if (config.localDemo) {
          const result = await register(database, input);
          return send(response, result.error ? 400 : 201, result);
        }
        const email = normalizeEmail(input.email);
        const inviteId = await findPilotInvite(database, input.pilotToken, email);
        const team = input.teamToken ? (await resolveTeamInvitation(database, input.teamToken)).invitation : null;
        if (!email || !inviteId && !(team?.contactMethod === 'email' && team.contact === email)) {
          return send(response, 403, { error: 'invitation_required' });
        }
        const key = `register:${request.socket.remoteAddress}:${email}`;
        const attempts = limits.get(key) ?? { count: 0, until: Date.now() + 15 * 60_000 };
        if (attempts.until < Date.now()) {attempts.count = 0;attempts.until = Date.now() + 15 * 60_000;}
        if (attempts.count >= 5) return send(response, 429, { error: 'too_many_attempts' });
        attempts.count += 1;
        limits.set(key, attempts);
        const result = await register(database, { ...input, email, phone: null }, { pilotInviteId: inviteId });
        if (result.error) return send(response, 400, result);
        const { verificationToken, ...publicResult } = result;
        return send(response, 201, { ...publicResult, verificationSent: await sendVerification(email, verificationToken) });
      }
      if(path==='/api/auth/registration-request'){
        if((!pilot&&!config.localDemo)||config.registrationMode!=='approval')return send(response,404,{error:'not_found'});
        // The HTTPS proxy overwrites this header. Never trust it on a non-pilot listener.
        const client=pilot&&isIP(request.headers['x-forwarded-for']??'')?request.headers['x-forwarded-for']:request.socket.remoteAddress;
        const key=`approval-register:${client}`,now=Date.now();
        const attempts=limits.get(key)??{count:0,until:now+15*60000};
        if(attempts.until<now){attempts.count=0;attempts.until=now+15*60000;}
        if(attempts.count>=5)return send(response,429,{error:'too_many_attempts'});
        attempts.count++;limits.set(key,attempts);
        if(input.google === true && (!google || user))return send(response,403,{error:'forbidden'});
        const {cookies,...result}=input.google===true?await google.register(request,input):await requestPilotRegistration(database,input);
        return send(response,result.error?400:201,result,cookies?{'Set-Cookie':cookies}:{});
      }
      if (path === '/api/auth/google/claim') {
        if (!config.localDemo || !google) return send(response, 404, { error: 'not_found' });
        const cookies = consumeGoogleHandoff(input.handoff);
        if (!cookies) return send(response, 400, { error: 'google_sign_in_expired' });
        return send(response, 200, { ok: true }, { 'Set-Cookie': cookies });
      }
      if (path === '/api/auth/google/start' || path === '/api/auth/google/link' || path === '/api/auth/google/complete') {
        if (!google || user) return send(response, 404, { error: 'not_found' });
        const operation = path.endsWith('/link') ? 'link' : path.endsWith('/complete') ? 'complete' : 'start';
        if (!googleAttempt(request, operation)) return send(response, 429, { error: 'too_many_attempts' });
        if (operation === 'start') {
          const { url: authorization, cookies } = await google.start(request);
          return send(response, 200, { url: authorization }, { 'Set-Cookie': cookies });
        }
        if (operation === 'complete') {
          if (!config.localDemo) return send(response, 404, { error: 'not_found' });
          const result = await google.completeLocal(request, input.displayName);
          if (result.error) return send(response, 400, { error: result.error });
          return send(response, 201, { user: result.user }, { 'Set-Cookie': [...result.cookies, sessionCookie(result.token, secureCookie)] });
        }
        await enforceFarmMemberInactivity(database);
        const result = await google.link(request, input.password);
        if (result.error) return send(response, 403, { error: result.error });
        return send(response, 200, { user: result.user }, { 'Set-Cookie': [...result.cookies, sessionCookie(result.token, true)] });
      }
      if (path === '/api/auth/verify') {
        const key = `verify:${request.socket.remoteAddress}:${String(input.userId ?? '').slice(0, 36)}`;
        const attempts = limits.get(key) ?? { count: 0, until: Date.now() + 15 * 60_000 };
        if (attempts.until < Date.now()) {attempts.count = 0;attempts.until = Date.now() + 15 * 60_000;}
        if (attempts.count >= 5) return send(response, 429, { error: 'too_many_attempts' });
        const verified = await verifyAccount(database, input.userId, input.token);
        attempts.count += 1;
        limits.set(key, attempts);
        if (verified) limits.delete(key);
        if (!verified) return send(response, 400, { verified: false, error: 'invalid_verification' });
        const session = await createVerifiedSession(database, input.userId);
        if (!session) return send(response, 403, { verified: false, error: 'account_inactive' });
        return send(response, 200, { verified: true, user: session.user }, { 'Set-Cookie': sessionCookie(session.token, secureCookie) });
      }
      if (path === '/api/auth/verify/renew') {
        if (!config.localDemo && !pilot) return send(response, 503, { error: 'verification_renewal_unavailable' });
        const key = `renew:${request.socket.remoteAddress}:${String(input.userId ?? '').slice(0, 36)}`;
        const attempts = limits.get(key) ?? { count: 0, until: Date.now() + 15 * 60_000 };
        if (attempts.until < Date.now()) {attempts.count = 0;attempts.until = Date.now() + 15 * 60_000;}
        if (attempts.count >= 3) return send(response, 429, { error: 'too_many_attempts' });
        attempts.count += 1;
        limits.set(key, attempts);
        const email = pilot && typeof input.userId === 'string' ?
        (await database.prepare('SELECT email FROM users WHERE id=?').get(input.userId))?.email : null;
        if (!config.localDemo && !email) return send(response, 400, { error: 'invalid_verification' });
        const result = await renewVerification(database, input.userId);
        if (config.localDemo || result.error) return send(response, result.error ? 400 : 200, result);
        return send(response, 200, { verificationExpiresAt: result.verificationExpiresAt,
          verificationSent: await sendVerification(email, result.verificationToken) });
      }
      if (path === '/api/auth/password-reset/request') {
        if (!config.localDemo && !pilot) return send(response, 503, { error: 'reset_unavailable' });
        const key = `reset:${request.socket.remoteAddress}`;
        const attempts = limits.get(key) ?? { count: 0, until: Date.now() + 15 * 60_000 };
        if (attempts.until < Date.now()) {attempts.count = 0;attempts.until = Date.now() + 15 * 60_000;}
        if (attempts.count >= 5) return send(response, 429, { error: 'too_many_attempts' });
        attempts.count += 1;
        limits.set(key, attempts);
        if (config.localDemo) return send(response, 200, { accepted: true, resetToken: await requestPasswordReset(database, input.identifier) });
        const email = normalizeEmail(input.identifier);
        const resetToken = email ? await requestPasswordReset(database, email) : null;
        if (resetToken) {
          const link = new URL('/login', config.publicOrigin);
          link.hash = new URLSearchParams({ reset: resetToken });
          const language=await userContentLanguage(database,{email}),template=await operationalContent(database,'mail_reset',language,{resetLink:link.href,expiresAt:language==='en'?'15 minutes':'15 دقيقة'});
          void (await sendAccountMessage(email,template.title,template.text));
        }
        return send(response, 200, { accepted: true });
      }
      if (path === '/api/auth/password-reset/confirm') {
        if (!config.localDemo && !pilot) return send(response, 503, { error: 'reset_unavailable' });
        const changed = await resetPassword(database, input.token, input.password);
        return send(response, changed ? 200 : 400, { changed, ...(!changed ? { error: 'invalid_reset_token' } : {}) });
      }
      if (path === '/api/auth/login') {
        const identifier = input.identifier ?? input.email;
        const key = `${request.socket.remoteAddress}:${String(identifier ?? '').toLowerCase()}`;
        const attempts = limits.get(key) ?? { count: 0, until: Date.now() + 15 * 60_000 };
        if (attempts.until < Date.now()) {attempts.count = 0;attempts.until = Date.now() + 15 * 60_000;}
        if (attempts.count >= 8) return send(response, 429, { error: 'too_many_attempts' });
        const result = await login(database, identifier, input.password)??(config.registrationMode==='approval'?await pendingPilotLogin(database,identifier,input.password):null);
        if (!result) {attempts.count += 1;limits.set(key, attempts);return send(response, 401, { error: 'invalid_credentials' });}
        if (result.error) {attempts.count++;limits.set(key,attempts);return send(response, 403, result);}
        limits.delete(key);
        return send(response, 200, { user: result.user }, { 'Set-Cookie': sessionCookie(result.token, secureCookie) });
      }
      if (path === '/api/auth/logout') {
        if (token) await revokeSession(database, token);
        const session = clearSessionCookie(secureCookie);
        return send(response, 200, { ok: true }, { 'Set-Cookie': google ? [session, ...await google.clear(request)] : session });
      }
      if (path === '/api/farms') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        if (!config.localDemo && (!pilot || !(await canCreatePilotFarm(database, user.id)))) {
          return send(response, 403, { error: 'farm_creation_unavailable' });
        }
        const result = await createFarm(database, user.id, input,{trialIdentityKey:config.trialIdentityKey??process.env.ALHADEERA_TRIAL_HMAC_KEY});
        return send(response, result.error === 'farm_already_exists' ? 409 : result.error ? 400 : 201, result);
      }
      if (path === '/api/farms/profile') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await updateFarmProfile(database, user.id, input);
        return send(response, result.error ? result.error === 'not_found' ? 404 : 400 : 200, result);
      }
      if (path === '/api/farms/tax-settings') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await updateFarmTaxSettings(database, user.id, input);
        return send(response, result.error ? result.error === 'not_found' ? 404 : 400 : 200, result);
      }
      if (path === '/api/farms/pen-space-standards') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await updateFarmPenSpaceStandards(database, user.id, input);
        return send(response, result.error ? result.error === 'not_found' ? 404 : 400 : 200, result);
      }
      if (path === '/api/farms/sacrifice-age') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await saveSacrificeAge(database, user.id, input);
        return send(response, result.error === 'not_found' ? 404 : result.error === 'sacrifice_age_changed' ? 409 : result.error ? 400 : 200, result);
      }
      if (path === '/api/farms/sale-readiness-standards') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await saveSaleReadinessStandards(database, user.id, input);
        return send(response, result.error === 'not_found' ? 404 : result.error === 'sale_readiness_changed' ? 409 : result.error ? 400 : 200, result);
      }
      if(['/api/farms/stage-standards','/api/farms/stage-reviews/acknowledge'].includes(path)){
        if(!user)return send(response,401,{error:'unauthorized'});
        const result=await (path.endsWith('acknowledge')?acknowledgeStageReview:saveStageStandards)(database,user.id,input);
        return send(response,result.error==='not_found'?404:result.error==='stage_standard_changed'?409:result.error?400:200,result);
      }
      if (path === '/api/farms/care-standards') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await saveCareStandards(database, user.id, input);
        if (!result.error && input?.farmId) invalidateTaskSync(database, input.farmId);
        const status = result.error === 'not_found' ? 404 : result.error === 'care_standards_conflict' ? 409 : result.error ? 400 : 200;
        return send(response, status, result);
      }
      if (path === '/api/farms/seasonal-care-complete') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await completeSeasonalCareTask(database, user.id, input);
        if (!result.error && input?.farmId) invalidateTaskSync(database, input.farmId);
        const status = result.error === 'not_found' ? 404 : result.error ? 400 : 200;
        return send(response, status, result);
      }
      if (path === '/api/farms/setup') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await updateFarmSetup(database, user.id, input);
        return send(response, result.error === 'not_found' ? 404 :
        result.error === 'setup_incomplete' ? 409 : result.error ? 400 : 200, result);
      }
      if(['/api/farms/retention/accept','/api/farms/retention/hold','/api/farms/retention/refresh'].includes(path)){
        if(!user)return send(response,401,{error:'unauthorized'});
        const result=path.endsWith('/accept')?await acceptRetentionPolicy(database,user.id,input):path.endsWith('/hold')?await changeRetentionHold(database,user.id,input):
          (await readRetention(database,user.id,{farmId:input.farmId})).error?{error:'not_found'}:await syncFarmRetention(database,input.farmId);
        return send(response,result.error==='not_found'?404:result.error==='retention_changed'?409:result.error?400:200,result);
      }
      if (path === '/api/sites/location') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await updateSiteLocation(database, user.id, input);
        return send(response, result.error ? result.error === 'not_found' ? 404 : 400 : 200, result);
      }
      if (path === '/api/team/invitations') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const deliverByEmail = pilot && input.contactMethod === 'email';
        const result = await createTeamInvitation(database, user.id, input, config.localDemo || deliverByEmail);
        if (!result.error && deliverByEmail) {
          const link = new URL('/join-team.html', config.publicOrigin);
          link.hash = new URLSearchParams({ token: result.token });
          if (!(await sendAccountMessage(normalizeEmail(input.contact), 'دعوة للانضمام إلى فريق مزرعة في الحظيرة', `افتح الرابط لمراجعة الدعوة وقبولها.\n${link.href}`))) {
            await revokeTeamInvitation(database, user.id, input.farmId, result.id);
            return send(response, 503, { error: 'invitation_delivery_failed' });
          }
          return send(response, 201, { id: result.id, expiresAt: result.expiresAt, sent: true });
        }
        return send(response, ['invite_pending', 'already_member', 'user_limit_reached'].includes(result.error) ? 409 :
        result.error === 'not_found' ? 404 : result.error === 'delivery_not_configured' ? 503 :
        result.error ? 400 : 201, result);
      }
      if (path === '/api/team/invitations/accept') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await acceptTeamInvitation(database, user.id, input.token);
        return send(response, ['already_member', 'user_limit_reached'].includes(result.error) ? 409 :
        result.error === 'not_found' ? 404 : result.error === 'contact_mismatch' ? 403 :
        result.error ? 400 : 200, result);
      }
      if (path === '/api/team/invitations/revoke') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await revokeTeamInvitation(database, user.id, input.farmId, input.invitationId);
        return send(response, result.error ? 404 : 200, result);
      }
      if (path === '/api/team/members/update') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await updateTeamMember(database, user.id, input);
        return send(response, result.error === 'owner_locked' ? 403 :
        result.error === 'not_found' ? 404 : result.error ? 400 : 200, result);
      }
      if (path === '/api/team/members/status') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await setTeamMemberStatus(database, user.id, input);
        return send(response, result.error === 'owner_locked' ? 403 :
        result.error === 'not_found' ? 404 :
        result.error === 'user_limit_reached' ? 409 : result.error ? 400 : 200, result);
      }
      if (path === '/api/pens') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await createPen(database, user.id, input);
        return send(response, result.error === 'pen_name_exists' ? 409 : result.error === 'not_found' ? 404 : result.error ? 400 : 201, result);
      }
      if (path === '/api/pens/update') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await updatePen(database, user.id, input);
        return send(response, result.error === 'not_found' ? 404 :
        result.error === 'pen_name_exists' || result.error === 'pen_has_incompatible_animals' ? 409 :
        result.error ? 400 : 200, result);
      }
      if (path === '/api/pens/delete') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await deletePen(database, user.id, input);
        return send(response, result.error === 'not_found' ? 404 : result.error === 'pen_occupied' ? 409 : result.error ? 400 : 200, result);
      }
      if (path === '/api/opening-herd') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await createOpeningAnimal(database, user.id, input);
        return send(response, result.error === 'head_limit_reached' ? 409 :
        ['not_found', 'pen_not_found'].includes(result.error) ? 404 :
        result.error === 'subscription_inactive' ? 403 : result.error ? 400 : 201, result);
      }
      if (path === '/api/opening-herd/batch') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await createOpeningAnimalBatch(database, user.id, input);
        return send(response, result.error === 'head_limit_reached' ? 409 :
        ['not_found', 'pen_not_found', 'site_not_found'].includes(result.error) ? 404 :
        result.error === 'subscription_inactive' ? 403 : result.error ? 400 : 201, result);
      }
      if (path === '/api/opening-herd/update') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await updateOpeningAnimal(database, user.id, input);
        return send(response, result.error === 'stale_animal' ? 409 :
        ['not_found', 'pen_not_found', 'site_not_found'].includes(result.error) ? 404 :
        result.error ? 400 : 200, result);
      }
      if (path === '/api/pen-intake/confirm') {
        if (!user) return send(response, 401, { error: 'unauthorized' });
        const result = await confirmPenIntake(database, user.id, input);
        return send(response, result.error === 'not_found' ? 404 :
        result.error === 'already_assigned' || result.error === 'animal_changed' ? 409 :
        result.error ? 400 : 200, result);
      }
      return send(response, 404, { error: 'not_found' });
    } catch (error) {
      if (error instanceof SyntaxError || ['body_too_large', 'invalid_body', 'file_too_large'].includes(error.message)) {
        return send(response, error.message === 'file_too_large' ? 413 : 400,
        { error: error.message === 'file_too_large' ? 'file_too_large' : 'invalid_body' });
      }
      // Database errors can contain statement values; keep them out of request logs.
      console.error('Request failed', /^[A-Z0-9]{5}$/.test(error.code??'')?error.code:error.name);
      return send(response, 500, { error: 'server_error' });
    }
  });
  server.operationalMonitor=monitor;server.platformMailer=mailer;server.serviceRunner=serviceRunner;server.retentionMaintenance=retentionMaintenance;
  server.once('close',()=>void retentionMaintenance.stop().catch(()=>console.error('Retention maintenance shutdown failed.')));
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = await readConfig();
  let database = openDatabase(config.databaseUrl,{schema:config.databaseSchema});
  try {
    await prepareRuntimeDatabase(database,config);
  } catch (error) {
    if (!config.closedPilot && !database.isEmbedded) {
      console.warn(`[Alhadeera] Configured PostgreSQL unreachable (${error.code ?? error.message}); falling back to embedded PostgreSQL (PGlite).`);
      await database.close().catch(() => {});
      database = openEmbeddedPostgres(config.databaseSchema);
      await prepareRuntimeDatabase(database, { ...config, migrateOnStart: true });
    } else {
      throw error;
    }
  }
  try{await initializeTrialProtection(database,config.trialIdentityKey);}catch{console.error('Initial trial protection unavailable; new free trials are disabled until configuration is restored.');}
  if (config.localDemo && !config.closedPilot) {
    try {
      await ensureLocalDemoFarm(database, config);
    } catch (error) {
      console.warn(`[Alhadeera] Demo seed warning (${error.message}).`);
    }
    try {
      await restoreEmbeddedPlatformAdminState(database, config.admin);
    } catch (error) {
      console.warn(`[Alhadeera] Platform admin state restore warning (${error.message}).`);
    }
  }
  const server = createServer(database, config);
  server.listen(config.port, config.host, () => console.log(`Alhadeera local app: http://${config.host}:${config.port}/`));
  const refreshTasks = () => server.operationalMonitor.runJob('farm_tasks',60000,async () => {
    let failed=0;
    for (const farm of await database.prepare(`SELECT DISTINCT farm_id AS id FROM animals WHERE status='active' AND current_pen_id IS NOT NULL
      UNION SELECT farm_id FROM farm_cleaning_cursors UNION SELECT farm_id FROM feed_rations WHERE active=1`).all()) {
      try {await syncScheduledFarmTasks(database, farm.id, undefined, { force: true });} catch {failed++;console.error('Scheduled farm tasks could not refresh.');}
    }
    return {failed};
  }).catch(()=>console.error('Scheduled farm task maintenance failed.'));
  await refreshTasks();
  const taskTimer = setInterval(refreshTasks, 60_000);taskTimer.unref();
  const refreshServices=()=>server.operationalMonitor.runJob('platform_services',60000,()=>server.serviceRunner.run()).catch(()=>console.error('Service checks failed.'));
  const refreshAudit=()=>server.operationalMonitor.runJob('platform_audit',3600000,()=>maintainPlatformAudit(database)).catch(()=>console.error('Audit maintenance failed.'));
  refreshServices();refreshAudit();const serviceTimer=setInterval(refreshServices,60000),auditTimer=setInterval(refreshAudit,3600000);serviceTimer.unref();auditTimer.unref();server.once('close',()=>{clearInterval(serviceTimer);clearInterval(auditTimer);});
  const refreshMail=()=>server.operationalMonitor.runJob('platform_mail',60000,()=>server.platformMailer.run()).catch(()=>console.error('Platform mail maintenance failed.'));
  await refreshMail();const mailTimer=setInterval(refreshMail,60000);mailTimer.unref();
  let renewalRun;
  const refreshRenewals=()=>renewalRun??(renewalRun=server.operationalMonitor.runJob('renewals',30*60000,async()=>{await enforcePlatformInactivity(database); await expireSupportSessions(database);await syncRenewalNotices(database);})
    .catch(()=>console.error('Subscription renewal notices could not refresh.')).finally(()=>{renewalRun=null;}));
  await refreshRenewals();
  const renewalTimer=setInterval(refreshRenewals,30*60_000);renewalTimer.unref();
  await server.retentionMaintenance.start().catch(()=>console.error('Retention maintenance failed.'));
  let weatherRun;
  const refreshWeather = async () => {
    if (weatherRun) return;
    weatherRun = server.operationalMonitor.runJob('weather',5*60000,async()=>refreshFarmWeather(database, await serviceKey(database,config.admin??{},'weather',config.weatherApiKey))).
    catch(() => console.error('Weather update could not complete.')).finally(() => {weatherRun = null;});
  };
  await refreshWeather();
  const weatherTimer = setInterval(refreshWeather, 5 * 60_000);
  weatherTimer.unref();
  const shutdown = () => {
    clearInterval(taskTimer);clearInterval(mailTimer);
    clearInterval(renewalTimer);
    clearInterval(weatherTimer);
    server.close(async () => {
      await Promise.allSettled([weatherRun,renewalRun,server.retentionMaintenance.stop()]);
      await database.close().catch(() => {});
      process.exit(0);
    });
    server.closeAllConnections?.();
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}
