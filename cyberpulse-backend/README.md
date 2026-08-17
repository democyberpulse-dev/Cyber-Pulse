# CyberPulse Backend (FastAPI)

Backend كامل مبني ليطابق تماماً عقد الـ API الموجود في الفرونت (`src/lib/api.ts`).
شغّل السيرفر وحدّد `VITE_API_URL`. ملاحظة: مع ميزة تفعيل الإيميل، الفرونت لازم
يتوقع رد `/register` الجديد (`{message, email}` بدل JWT مباشر) وصفحة
`/verify-email` — هذا موجود بالفعل بالفرونت الحالي.

## التشغيل محلياً

```bash
python -m venv .venv && source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env        # عدّل JWT_SECRET على الأقل
python seed.py              # اختياري: بيانات تجريبية
uvicorn app.main:app --reload --port 8000
```

ثم في الفرونت:

```
VITE_API_URL=http://localhost:8000
```

توثيق تفاعلي: http://localhost:8000/docs

## Docker

```bash
docker build -t cyberpulse-api .
docker run -p 8000:8000 --env-file .env cyberpulse-api
```

## الـ Endpoints

| Method | Path | الوصف |
|---|---|---|
| POST | `/api/auth/register` | إنشاء حساب (Student / Instructor) — يرسل إيميل تحقق، ما بيرجّع JWT مباشرة |
| POST | `/api/auth/login` | تسجيل دخول → JWT (403 إذا الحساب لسا ما انفعّل) |
| GET | `/api/auth/verify-email?token=` | تفعيل الحساب من رابط الإيميل → يحوّل لـ `/verify-email?status=...` بالفرونت |
| POST | `/api/auth/resend-verification` | إعادة إرسال إيميل التفعيل (رد عام دايماً، ما بيسرّب هل الإيميل مسجّل) |
| GET | `/api/auth/me` | بيانات المستخدم الحالي |
| PATCH | `/api/auth/me` | تحديث الملف الشخصي / إنهاء الـ onboarding |
| GET | `/api/auth/me/sessions` | سجل الدخول/الخروج الخاص بالمستخدم نفسه |
| POST | `/api/auth/logout` | تسجيل خروج |
| GET | `/api/auth/google` | بدء Google Sign-In |
| GET | `/api/auth/google/callback` | يرجّع للفرونت `/auth-callback?token=...` |
| GET | `/api/auth/github?token=` | ربط حساب GitHub للـ portfolio |
| GET | `/api/auth/github/callback` | يرجّع للفرونت بعد ربط GitHub (`github_status=`/`github_error=`) |
| POST | `/api/github/disconnect` | فك ربط GitHub (مو تحت `/api/auth`) |
| GET | `/api/quizzes?published_only=` | قائمة الكويزات |
| GET | `/api/quizzes/{id}` | كويز واحد |
| POST | `/api/quizzes` | إنشاء/تعديل كويز (Instructor) |
| DELETE | `/api/quizzes/{id}` | حذف كويز (Instructor) |
| POST | `/api/quizzes/{id}/submit` | تسليم إجابات + تصحيح تلقائي |
| GET | `/api/quizzes/{id}/submissions` | كل التسليمات (Instructor) |
| GET | `/api/quizzes/{id}/question-stats` | متوسط الوقت لكل سؤال (Instructor) |
| GET | `/api/quizzes/{id}/my-submission` | تسليم الطالب نفسه |
| GET | `/api/progress` | تقدّم الطالب بكل المختبرات |
| PUT | `/api/progress/{lab_id}` | حفظ/تحديث تقدّم مختبر |
| GET | `/api/dashboard` | إحصائيات لوحة الطالب |
| POST | `/api/mentor/ask` | AI Mentor (SSE streaming) — تلميحات متدرّجة حسب (challengeId, questionId) |
| GET | `/api/instructor/overview` | إحصائيات عامة للدكتور |
| GET | `/api/instructor/students` | جدول الطلاب + مؤشرات النزاهة |
| GET | `/api/instructor/students/{id}/sessions` | سجل دخول/خروج طالب معيّن (Instructor) |
| GET | `/api/instructor/students/{id}/hints` | استخدام التلميحات لطالب معيّن (Instructor) |
| GET | `/api/health` | فحص صحة السيرفر |

## المميزات المطبّقة

- **JWT Auth** مع bcrypt، وأدوار Student / Instructor محمية على مستوى الـ endpoint.
- **Email verification**: حساب جديد ما بيقدر يسجّل دخول (403) لحد ما يضغط رابط
  التفعيل المرسل بالإيميل عبر Resend (https://resend.com). بدون `RESEND_API_KEY` بالإعدادات، الرابط بينكتب باللوج
  بدل ما يُرسل فعلياً — مناسب للتطوير المحلي. حسابات Google OAuth تتفعّل تلقائياً
  (Google أصلاً بيتأكد من الإيميل).
- **Google OAuth** كامل (state + code exchange) يرجّع للفرونت بنفس رموز الأخطاء
  اللي بتتوقعها صفحة `/auth-callback` (`state_mismatch`, `no_code`, `config`...).
- **GitHub OAuth** لربط حساب الطالب لعرض الـ portfolio العام للشركات.
- **AI Detection** (`app/ai_detection.py`): سكور نزاهة أكاديمية 0-100 محسوب من
  سرعة الإجابة، انتظام التوقيت بين الأسئلة، ومقارنة وقت الطالب بوسيط الشعبة.
  شفّاف وقابل للشرح للدكتور، مش صندوق أسود.
- **Question-level time tracking**: `question_times` بتنبعت مع التسليم وبتنخزن
  وبتُستخدم في حساب الـ AI detection.
- **Adaptive AI Mentor**: مستوى المساعدة بيتدرّج حسب `hintsUsed`
  (تلميح مفاهيمي → توجيه → خطوات → شرح كامل)، مع بث SSE. بيشتغل بدون مفتاح
  OpenAI باستخدام تلميحات مدمجة، وبيستخدم الـ LLM لما تحط `OPENAI_API_KEY`.
- **Instructor analytics** محسوبة من بيانات حقيقية (مش mock).

## ملاحظات إنتاج

- بدّل `DATABASE_URL` لـ PostgreSQL بالإنتاج (`postgresql+psycopg://...`).
- `JWT_SECRET` لازم يكون عشوائي طويل ومخزّن كـ secret.
- الـ Docker labs المعزولة بتحتاج Docker daemon على السيرفر — الطبقة الحالية
  بتخزّن التقدّم والنتائج؛ تشغيل الحاويات بينضاف كخدمة منفصلة (runner) لأن
  تشغيلها لازم يكون على host فيه Docker socket، مش داخل الـ API نفسه.
