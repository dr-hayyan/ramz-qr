# رَمْز — Ramz QR

مولّد رموز QR ديناميكية: الرمز يُطبع مرة واحدة، ووجهته تُغيَّر متى شئت من الحساب.
مجاني بالكامل، بلا إعلانات وبلا تتبّع.

Dynamic QR codes: print the code once, change its destination any time from your
account. Free, no ads, no tracking.

## كيف يعمل

```
الهاتف يمسح الرمز  ->  https://<worker>/<code>  ->  302  ->  الرابط الحالي
```

* `public/` — الواجهة (Cloudflare Pages). رسم الرمز يتم في المتصفح، بلا أي خدمة خارجية.
* `worker/` — Worker صغير: تسجيل/دخول، إدارة الرموز، والتحويل 302. يخزّن كل شيء في KV.
* لا يُسجَّل أي مسح ولا أي زيارة: التحويل لا يكتب شيئًا.

## الحساب وكلمة المرور

كلمة المرور لا تُرسل إلى الخادم أبدًا. المتصفح يشتقّ منها مفتاحًا بـ PBKDF2-SHA256
(310,000 دورة، الملح = اسم المستخدم)، ويُرسل المفتاح فقط. الخادم يضيف ملحًا عشوائيًا
ويخزّن SHA-256 له. بهذا لا يفيد تسريب قاعدة البيانات في الدخول، والدخول كله يبقى داخل
حدود الخطة المجانية لـ Workers (10ms CPU لكل طلب).

## التشغيل محليًا

```bash
npm install
node dev/server.mjs      # http://localhost:8787  (حساب تجريبي: demo / demo1234)
```

`dev/server.mjs` يشغّل كود الـ Worker الحقيقي على KV في الذاكرة، ويخدم `public/`.

## النشر

1) إنشاء قاعدة KV:

```bash
npx wrangler kv namespace create QR_KV
```

2) ضع المعرّف في `wrangler.toml`، ثم:

```bash
npx wrangler deploy
```

3) اضبط في `wrangler.toml` قيمة `ALLOWED_ORIGINS` على نطاق الواجهة (مثل
   `https://ramz.pages.dev`)، و`SITE_URL` على نفس النطاق.

4) الواجهة على Cloudflare Pages: مشروع من هذا المستودع، ومجلد النشر `public`.
   ثم ضع رابط الـ Worker في `public/config.js`:

```js
window.RAMZ_CONFIG = { apiBase: "https://ramz-qr-api.<account>.workers.dev", shortBase: "https://ramz-qr-api.<account>.workers.dev" };
```

## الخطة المجانية

* Workers: 100,000 طلب/يوم — كل مسح = طلب واحد، وكل عملية في الحساب = طلب واحد.
* KV: 100,000 قراءة/يوم و1,000 كتابة/يوم — الكتابة تحدث فقط عند إنشاء رمز أو تعديله.
* Pages: نشر ثابت بلا حدود عملية.

## ملاحظات

* الرابط القصير `/<code>` لا يُخزَّن مؤقتًا (`no-store`)، فتغيير الوجهة يسري على أول مسح.
* حد أقصى 200 رمز لكل حساب، وحد لمحاولات الدخول (30 محاولة/15 دقيقة لكل IP).
* الرابط يجب أن يبدأ بـ http/https؛ تُرفض `javascript:` وما شابه.
