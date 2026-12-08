// =============================================================
// Hi B Store - دالة Edge لحماية تسجيل دخول المدير (تُنفَّذ على الخادم)
// سياسة الحظر التدريجي:
//   - بعد محاولتين فاشلتين  -> الحظر عند المحاولة الثالثة لمدة 1 دقيقة
//   - بعد 5 فاشلة إضافية    -> الحظر لمدة 30 دقيقة
//   - بعد 8 فاشلة إضافية    -> الحظر لمدة 60 دقيقة
// المفتاح: البريد الإلكتروني (تحديث الصفحة أو تغيير المتصفح لا يتجاوز الحظر)
// النشر: Supabase Dashboard -> Edge Functions -> Create function -> اسمها login
// ثم أضف الأسرار (Secrets): SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_ANON_KEY
// =============================================================

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY  = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY     = Deno.env.get("SUPABASE_ANON_KEY")!;

const anon = createClient(SUPABASE_URL, ANON_KEY);
const admin = createClient(SUPABASE_URL, SERVICE_KEY);

// عتبات الحظر: [عدد المحاولات الفاشلة المتراكمة, مدة الحظر بالدقائق]
const TIERS: [number, number][] = [[3, 1], [5, 30], [8, 60]];

function lockMinutesFor(failCount: number): number {
  let minutes = 0;
  for (const [fails, lock] of TIERS) if (failCount >= fails) minutes = lock;
  return minutes;
}

serve(async (req) => {
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "method_not_allowed" }), { status: 405 });
  }

  let email = "", password = "";
  try {
    const body = await req.json();
    email = String(body.email || "").trim().toLowerCase();
    password = String(body.password || "");
  } catch {
    return new Response(JSON.stringify({ error: "bad_request" }), { status: 400 });
  }

  if (!email || !password) {
    return new Response(JSON.stringify({ error: "بيانات الدخول ناقصة" }), { status: 400 });
  }

  // 1) هل الحساب محظور حاليًا؟ (يفحص الخادم، لا الواجهة)
  const { data: lock } = await admin
    .from("login_lockouts")
    .select("fail_count, locked_until")
    .eq("identifier", email)
    .maybeSingle();

  const now = new Date();
  if (lock?.locked_until && new Date(lock.locked_until) > now) {
    const remain = Math.ceil((new Date(lock.locked_until).getTime() - now.getTime()) / 1000);
    return new Response(
      JSON.stringify({
        error: "الحساب مقفل مؤقتًا بسبب محاولات فاشلة",
        retry_after_seconds: remain,
        locked: true,
      }),
      { status: 429, headers: { "Content-Type": "application/json" } }
    );
  }

  // 2) محاولة المصادقة الحقيقية عبر Supabase Auth
  const { data: authData, error: authError } = await anon.auth.signInWithPassword({
    email, password,
  });

  // 3) فشلت المحاولة -> زيادة العداد وتطبيق الحظر التدريجي
  if (authError || !authData.session) {
    const newCount = (lock?.fail_count ?? 0) + 1;
    const minutes = lockMinutesFor(newCount);

    await admin.from("login_attempts").insert({ identifier: email, success: false });

    if (minutes > 0) {
      const until = new Date(Date.now() + minutes * 60 * 1000).toISOString();
      await admin.from("login_lockouts").upsert({
        identifier: email,
        fail_count: newCount,
        locked_until: until,
        updated_at: now.toISOString(),
      });
      const msg = minutes === 1
        ? "يرجى الانتظار دقيقة قبل إعادة المحاولة."
        : `تم إيقاف المحاولات مؤقتًا. يرجى الانتظار ${minutes} دقيقة.`;
      return new Response(
        JSON.stringify({ error: msg, retry_after_seconds: minutes * 60, locked: true }),
        { status: 429, headers: { "Content-Type": "application/json" } }
      );
    }

    return new Response(
      JSON.stringify({ error: "بيانات الدخول غير صحيحة", fail_count: newCount }),
      { status: 401, headers: { "Content-Type": "application/json" } }
    );
  }

  // 4) نجاح: هل المستخدم مدير فعلًا؟
  const { data: adminRow } = await admin
    .from("admin_users")
    .select("role")
    .eq("id", authData.session.user.id)
    .maybeSingle();

  if (!adminRow) {
    // مستخدم عادي نجح بتسجيل الدخول لكنه ليس مديرًا -> لا يدخل اللوحة
    await admin.from("login_attempts").insert({ identifier: email, success: true });
    return new Response(
      JSON.stringify({ error: "هذا الحساب غير مصرح له بالوصول إلى لوحة الإدارة" }),
      { status: 403, headers: { "Content-Type": "application/json" } }
    );
  }

  // 5) نجاح + مدير: تصفير العداد (إعادة الضبط بعد دخول ناجح)
  await admin.from("login_lockouts").delete().eq("identifier", email);
  await admin.from("login_attempts").insert({ identifier: email, success: true });

  return new Response(
    JSON.stringify({
      session: {
        access_token: authData.session.access_token,
        refresh_token: authData.session.refresh_token,
        expires_at: authData.session.expires_at,
      },
      user: { email: authData.session.user.email, role: adminRow.role },
    }),
    { status: 200, headers: { "Content-Type": "application/json" } }
  );
});
