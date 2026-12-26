# الحظيرة — نسخة كود الإنتاج

نسخة مستقلة من ملفات الإصدار المنشور، أُعدّت في 27 نوفمبر 2026 لحفظ الكود ونقل الاستضافة.

- الإصدار: `2026-11-23T17-01-03-120Z-72fb85fa5c`.
- إصدار مخطط قاعدة البيانات الموافق: **84**.
- جميع ملفات المصدر الـ319 تطابق بصمات SHA-256 في `release-manifest.json`.
- هذه نسخة من ملفات التشغيل المنشورة؛ لا تتضمن أدوات التطوير والاختبارات غير المضمّنة في الإصدار.

## المحتويات

الكود الخلفي والواجهة وصفحة الهبوط والأصول والخطوط، ملفات تعريف ترحيلات PostgreSQL، قفل الاعتماديات، وقوالب النشر العامة. ملفات SQL هنا تعريفات وترحيلات كود؛ لا تحتوي نسخة من سجلات المزارع.

قاعدة البيانات والمرفقات وإعدادات التشغيل الفعلية والمفاتيح وكلمات المرور محفوظة في النسخة المشفّرة المنفصلة. لا تضع هذه الملفات أو `node_modules` أو محتويات `app/var` في Git.

## الاستخدام عند النقل

تحتاج المنصة Node.js 24 أو أحدث وPostgreSQL 18، وعلى خادم Linux تحتاج Caddy وChrome وخطوط العربية لإنشاء PDF. الاعتماديات مثبتة بالإصدارات المحددة في `app/package-lock.json`؛ يمكن تثبيتها من مجلد `app` بواسطة:

```sh
npm ci --omit=dev --omit=optional --ignore-scripts
```

اتبع دليل الاستعادة المسلّم خارج المستودع لاستعادة بيانات الإنتاج ومفاتيحه الأصلية قبل تشغيل الخدمة. لا تشغّل أوامر التهيئة أو إنشاء مفاتيح جديدة على قاعدة مستعادة. يحتوي `deploy/closed-pilot/README.md` توثيق النشر الأصلي؛ اسم pilot تاريخي ويشير هنا إلى منصة الإنتاج.

الفرع الاحتياطي لا يتضمن ملفات GitHub Actions ولا يغيّر الفرع الرئيسي.

## English

Code-only snapshot of the deployed Alhadeera release. Each of the 319 deployed source files is verified against the release manifest. Database contents, attachments, operational configuration, private keys, dependency installations, and prior Git history are excluded. Restore the separate encrypted backup using the supplied recovery guide for a hosting migration.
