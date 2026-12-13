// =============================================================
// Hi B Store - إعدادات الاتصال بقاعدة البيانات
// 1) أنشئ مشروعًا في https://supabase.com (مجاني)
// 2) من Settings -> API انسخ Project URL و anon public key والصقهما هنا
// 3) مفتاح anon آمن للعرض العام لأن سياسات RLS تمنع أي تعديل من الزوار
//    (لا تضع أبدًا مفتاح service_role هنا — يبقى سرًا في الخادم فقط)
// =============================================================
const SUPABASE_URL = "https://rfoakmmlvupxheygwcea.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_VB0lxUyOrId1oJ6JOSI2HA_3JCo2XFp";

const supa = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// رقم واتساب احتياطي (يُستخدم فقط حتى تُحمَّل الإعدادات من القاعدة)
const FALLBACK_WHATSAPP = "967781240044";
