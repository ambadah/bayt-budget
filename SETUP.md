# شغّله عند حالك

هذا الملف مكتوب عشان **وكيل ذكاء اصطناعي** (Claude Code أو ChatGPT) يقرأه ويعمل
الـ setup معك خطوة بخطوة. وإذا بدك تعمله بإيدك، هو مفهوم كما هو كمان.

النسخة اللي بتشغّلها **نسختك**: مشروع Firebase تبعك، بياناتك عندك، ما إلها علاقة
بأي نسخة تانية. ما في سيرفر مشترك وما في حساب بتشترك فيه مع حد.

**الوقت:** ١٥–٢٠ دقيقة، أكثرها تنقير بمتصفح.
**الكلفة:** صفر. كل اللي بينستعمل داخل الحد المجاني (Firebase Spark + Cloudflare).

### مين بيعمل setup ومين بس بينضمّ

في فرق مهم، وبيوفّر عليك الدليل كله إذا كنت التاني:

- **بيت جديد** — إنت وزوجتك/زوجك بدكم ميزانيتكم. اتبع هذا الملف كامل، والتاني
  بينضمّ لنسختك بالخطوة الجاي.
- **بتنضمّ لبيت موجود** — صاحب النسخة بيضيف إيميلك من داخل التطبيق
  (إعدادات → مين يقدر يستخدم الميزانية)، وبعدها بتفتح الرابط اللي بيبعتلك إياه
  وبتسجّل دخول بـ Google. **ما بتحتاج هذا الملف ولا مشروع Firebase ولا تنصيب شي.**

الأصحاب بياخدوا **نسخة مستقلة** مش حساب على نسختك: كل بيت ومشروع Firebase تبعه.
ما في سيرفر مشترك، وما حد بيشوف أرقام حد.

---

<!-- ─────────────────────────────────────────────────────────────────── -->
<!--  AGENT PROTOCOL — read this whole file before running anything.    -->
<!-- ─────────────────────────────────────────────────────────────────── -->

## Agent protocol

You are setting this app up on the user's machine. Read this section fully, then
work through **Steps 1–8** below in order.

**Reply to the user in the language they are speaking** (likely Arabic). Keep it
short — one line per step, not a lecture.

**Split of work.** Some steps need a browser and a Google login, so they are the
user's to do; the rest is yours.

| Marker | Who does it |
|---|---|
| 🧑 **إنت** | The user, in a browser. Tell them exactly what to click, then **stop and wait** for them to confirm or paste a value back. Do not guess the values. |
| 🤖 **الوكيل** | You, in the terminal. Run it, read the output, fix what breaks. |

**Hard rules.**

1. **Never invent Firebase config values.** `VITE_FB_API_KEY`, `VITE_FB_APP_ID`,
   and the project id come from the user's own Firebase console. If you do not
   have them, stop and ask. A plausible-looking fake key fails at runtime with a
   confusing error, which is worse than waiting.
2. **Never commit `.env`, `.firebaserc`, or `worker/.dev.vars`.** They are
   git-ignored for a reason. Do not `git add -f` them.
3. **Do not skip Step 5 (rules).** Without it Firestore denies every read and
   write, and the app looks broken for a reason that has nothing to do with the
   code.
4. **Verify, do not assume.** After Step 6, actually load the dev server and
   check the console for errors before telling the user it works. If you have
   browser or preview tooling, use it; otherwise ask the user what they see on
   screen and in the browser console.
5. **Stop on the first real failure.** Report the actual error text. Do not
   continue to the next step hoping it resolves itself.

**What done looks like:** the user signs in with Google, lands on the main
screen, adds one item, records one transaction, and it survives a page reload.
Anything less is not done.

---

## 1. Node 20 أو أحدث

🤖 **الوكيل**

```bash
node -v
```

لازم `v20` أو أعلى. إذا أقل أو الأمر مش موجود:

```bash
nvm install && nvm use      # يقرأ .nvmrc
```

> على بعض الأجهزة في نسخة Node قديمة متقدّمة بالـ `PATH` حتى بعد `nvm use`.
> إذا `node -v` ضلّ يوري رقم قديم، شغّل `nvm use` بنفس الـ shell اللي رح تشغّل
> فيه `npm run dev`، وما تعتمد على terminal تاني.

---

## 2. التثبيت

🤖 **الوكيل**

```bash
npm install
```

---

## 3. مشروع Firebase

🧑 **إنت** — هذا بالمتصفح، الوكيل ما بيقدر يعمله.

من [console.firebase.google.com](https://console.firebase.google.com):

1. **Add project** → أي اسم (مثلاً `bayt-<اسمك>`) → **بلا** Google Analytics.
2. **Build → Authentication** → Get started → Sign-in method → **Google** → Enable → Save.
3. **Build → Firestore Database** → Create database → اختر **production mode** →
   اختر أقرب location (ما بتنفع تتغيّر بعدين) → Enable.
4. **⚙️ Project settings** → General → نزّل لـ *Your apps* → أيقونة الويب `</>` →
   سجّل التطبيق بأي nickname → **بلا** Firebase Hosting الآن.
5. من *SDK setup and configuration* اختار **Config**. رح تشوف شي هيك:

   ```js
   const firebaseConfig = {
     apiKey: "AIza...",
     authDomain: "bayt-xxx.firebaseapp.com",
     projectId: "bayt-xxx",
     appId: "1:123...:web:abc..."
   };
   ```

**الصق هذا الكلام للوكيل كما هو.** الـ `apiKey` مش سرّ — بينزل مع صفحة الويب
بطبيعته. الحماية من `firestore.rules` مش من إخفائه (شوف *الأمان* في
[README](README.md)).

🤖 **الوكيل:** استنى هذه القيم. إذا المستخدم لصق الـ config، خذ `apiKey`
و `authDomain` و `projectId` و `appId` منه. إذا لصق صورة أو نص ناقص، اطلب الناقص
بالاسم. لا تكمّل بقيم من عندك.

---

## 4. ملف `.env`

🤖 **الوكيل**

```bash
cp .env.example .env
```

وبعدين املأه بالقيم من الخطوة ٣:

```
VITE_FB_API_KEY=AIza...
VITE_FB_AUTH_DOMAIN=bayt-xxx.firebaseapp.com
VITE_FB_PROJECT_ID=bayt-xxx
VITE_FB_APP_ID=1:123...:web:abc...
VITE_HOUSEHOLD_ID=bayt
VITE_ALLOWED_EMAILS=you@gmail.com,partner@gmail.com
VITE_RECEIPT_URL=
```

🧑 **إنت:** `VITE_ALLOWED_EMAILS` = إيميلات Google تبعك وتبع اللي رح تشاركه
الميزانية، **بأحرف صغيرة**، مفصولة بفاصلة.

> **ليش هذا السطر مهم:** مشروع Firebase تبعك بيقبل تسجيل دخول من أي حساب Google
> بالدنيا. اللي بيمنع الغريب من يقرأ بياناتك هو هذا السطر + القواعد. بلاه،
> المستند بينشأ أول مرة بلا قائمة دعوات.
>
> بيستعمل بس أول مرة بينشأ البيت. بعدها الدعوات من داخل التطبيق
> (إعدادات → مين يقدر يستخدم الميزانية) — مش بإعادة بناء.

`VITE_RECEIPT_URL` خلّيه فاضي. اختياري وبينتعامل معه بالخطوة ٨.

---

## 5. نشر القواعد — ما تتجاهلها

🤖 **الوكيل**

```bash
cp .firebaserc.example .firebaserc
```

وعدّل `default` لـ `projectId` تبع المستخدم. وبعدين:

```bash
npx firebase login          # يفتح المتصفح
npx firebase use <projectId>
npm run rules               # ينشر firestore.rules
```

🧑 **إنت:** `firebase login` بيفتح المتصفح — سجّل بنفس حساب Google اللي أنشأت
المشروع فيه.

> اخترنا production mode بالخطوة ٣، يعني Firestore هلأ بترفض كل شي. `npm run rules`
> بيستبدل الافتراضي بقواعد المشروع. بدونه رح تسجّل دخول وتشوف شاشة فاضية مع
> `permission-denied` بالـ console — والكود سليم.

---

## 6. شغّله

🤖 **الوكيل**

```bash
npm test         # اختبارات الحسابات — لازم كلها تنجح
npm run dev      # http://localhost:5173
```

افتح الصفحة وتأكد: ما في أخطاء بالـ console، وزر تسجيل الدخول بـ Google ظاهر.

🧑 **إنت:** سجّل دخول بـ Google → ضيف بند واحد → سجّل حركة وحدة → حدّث الصفحة
وتأكد إن الحركة ضلّت موجودة.

🤖 **الوكيل:** إذا المستخدم قال ما اشتغل، شوف *لو شي ما ضبط* تحت قبل ما تعدّل
أي كود. أغلب الفشل هنا إعدادات، مش كود.

---

## 7. النشر (عشان يشتغل على الجوال)

على `localhost` بيشتغل، بس التطبيق مقصود يكون على جوالك.

🤖 **الوكيل**

```bash
npm run deploy      # build + hosting + rules
```

🧑 **إنت**، بعد أول نشر — **خطوة لازمة:** Firebase console → Authentication →
Settings → **Authorized domains** → Add domain → `<projectId>.web.app`.
بدونها تسجيل الدخول بيفشل على الدومين المنشور (بس بيشتغل على localhost، وهذا
اللي بيخلّيها محيّرة).

وبعدين من جوالك، افتح `https://<projectId>.web.app` و**أضفه للشاشة الرئيسية** —
مش تجميل، وفي سبب تقني: [README → التثبيت على الجوال](README.md#التثبيت-على-الجوال).

---

## 8. قراءة الفواتير (اختياري — تجاهله بالأول)

التطبيق كامل بدونها: زر الكاميرا بيضل يرفق الصورة، بس ما بيقرأ منها. وإذا خلّيت
`VITE_RECEIPT_URL` فاضي، الزر ما بيظهر أبداً.

بتحتاج: حساب Cloudflare (مجاني) + مفتاح Anthropic API (بتدفع بالاستهلاك، ~٢ سنت
للفاتورة). التفاصيل في [README](README.md#قراءة-الفواتير-اختياري).

🤖 **الوكيل:** لا تبدأ هذه الخطوة إلا إذا المستخدم طلبها صراحةً. محتاجة حسابين
جديدين ومفتاح مدفوع، ومش من الـ setup الأساسي.

---

## لو شي ما ضبط

🤖 **الوكيل:** قابل اللي شافه المستخدم مع العمود الأول. أغلب هذه إعدادات، فلا
تعدّل كود قبل ما تستبعدها.

| اللي بتشوفه | السبب | الحل |
|---|---|---|
| شاشة فاضية + `permission-denied` بالـ console | القواعد ما انتشرت | `npm run rules` (الخطوة ٥) |
| `Missing or insufficient permissions` بعد تسجيل دخول ناجح | إيميلك مش بـ `invitedEmails` | شوف الصف اللي بعده |
| سجّلت دخول بس ما بتقرأ شي، والقواعد منشورة | البيت انشأ قبل ما تحطّ إيميلك بـ `VITE_ALLOWED_EMAILS` | من Firestore console: `households/<hid>` → ضيف إيميلك لمصفوفة `invitedEmails` بأحرف صغيرة |
| `auth/unauthorized-domain` | الدومين المنشور مش معتمد | Authentication → Settings → Authorized domains → ضيف `<projectId>.web.app` (الخطوة ٧) |
| `auth/configuration-not-found` | مزوّد Google مش مفعّل | Authentication → Sign-in method → Google → Enable (الخطوة ٣) |
| `Firebase: Error (auth/invalid-api-key)` | `VITE_FB_API_KEY` ناقص أو مقصوص | انسخه من الـ console مرة تانية. وتأكد إنك أعدت تشغيل `npm run dev` — Vite بيقرأ `.env` بس عند الإقلاع |
| عدّلت `.env` وما صار شي | نفس السبب | أوقف `npm run dev` وشغّله من جديد |
| `firebase: command not found` | `firebase-tools` محلي مش عالمي | استعمل `npx firebase ...` مش `firebase ...` |
| `HTTP Error: 403` وقت الـ deploy | داخل بحساب Google غلط، أو المشروع الغلط | `npx firebase logout && npx firebase login`، وبعدها `npx firebase use <projectId>` |
| التطبيق قديم على الجوال بعد النشر | service worker ماسك النسخة القديمة | سكّر التطبيق المثبّت كامل وافتحه. التحديث بيوصل لحاله بالإقلاع اللي بعده |
| زر المايك ما بيشتغل على iOS مثبّت | باگ WebKit، انحلّ بـ Safari 26 | استعمل مايك الكيبورد. التطبيق بيوجّهك لهناك لحاله |
| زر الكاميرا ما ظاهر | `VITE_RECEIPT_URL` فاضي | مقصود. شوف الخطوة ٨ |

---

## ملفات ما ترفعها أبداً

`.gitignore` بيغطّيهم، بس عشان تعرف ليش:

| الملف | ليش |
|---|---|
| `.env` | إعدادات مشروعك. مش سرّ بالمعنى الأمني، بس خاصة بك ومربكة لغيرك |
| `.firebaserc` | بيوجّه `firebase deploy` لمشروع معيّن. منسوخ من `.firebaserc.example` ومحلّي |
| `worker/.dev.vars` | **فيه مفتاح Anthropic.** هذا سرّ حقيقي |
| `.certs/`, `dist/`, `node_modules/` | مولّدة |
