/* ============ Hi B Store - المنطق المشترك للواجهة ============ */

// ---------- الإعدادات العامة ----------
let SETTINGS = {};
async function loadSettings() {
  try {
    const { data, error } = await supa.from("store_settings").select("key,value");
    if (error) throw error;
    SETTINGS = Object.fromEntries((data || []).map(r => [r.key, r.value]));
  } catch (e) {
    console.error("settings error", e);
  }
  applySettings();
}
function applySettings() {
  const name = SETTINGS.store_name || "هاي بي ستور";
  document.title = document.title.replace("هاي بي ستور", name) || name;
  document.querySelectorAll("[data-store-name]").forEach(el => el.textContent = name);
  document.querySelectorAll("[data-store-desc]").forEach(el => el.textContent = SETTINGS.description || "");
  const logo = document.getElementById("logoImg");
  if (logo && SETTINGS.logo_url) logo.src = SETTINGS.logo_url;
  const wa = SETTINGS.whatsapp || FALLBACK_WHATSAPP;
  document.querySelectorAll("[data-whatsapp-link]").forEach(el =>
    el.href = "https://wa.me/" + wa.replace(/\D/g, ""));
  document.querySelectorAll("[data-phone]").forEach(el => el.textContent = SETTINGS.phone || "");
}
const cur = () => SETTINGS.currency || "ر.ي";
const fmt = n => Number(n || 0).toLocaleString("ar-YE") + " " + cur();
const finalPrice = p => (p.sale_price != null ? p.sale_price : p.price);
const discountPct = p => p.sale_price != null ? Math.round((1 - p.sale_price / p.price) * 100) : 0;

// ---------- السلة (تُخزن في جهاز العميل) ----------
const CART_KEY = "hib_cart";
const getCart = () => JSON.parse(localStorage.getItem(CART_KEY) || "[]");
const saveCart = c => { localStorage.setItem(CART_KEY, JSON.stringify(c)); updateCartCount(); };
function updateCartCount() {
  const n = getCart().reduce((s, i) => s + i.qty, 0);
  document.querySelectorAll(".cart-count").forEach(el => el.textContent = n);
}
function addToCart(item) {
  const cart = getCart();
  const key = i => i.id + "|" + (i.color || "") + "|" + (i.size || "");
  const found = cart.find(i => key(i) === key(item));
  if (found) found.qty = Math.min(10, found.qty + item.qty);
  else cart.push(item);
  saveCart(cart);
  toast("تمت الإضافة إلى السلة");
}
function toast(msg) {
  let t = document.querySelector(".toast");
  if (!t) { t = document.createElement("div"); t.className = "toast"; document.body.appendChild(t); }
  t.textContent = msg; t.style.display = "block";
  clearTimeout(t._h); t._h = setTimeout(() => t.style.display = "none", 2200);
}

// ---------- المنتجات ----------
async function fetchProducts(opts = {}) {
  let q = supa.from("products").select("*, categories(name)").eq("active", true);
  if (opts.category) q = q.eq("category_id", opts.category);
  if (opts.featured) q = q.eq("is_featured", true);
  if (opts.new) q = q.eq("is_new", true);
  if (opts.onSale) q = q.not("sale_price", "is", null);
  if (opts.search) q = q.ilike("name", "%" + opts.search + "%");
  q = q.order("created_at", { ascending: false }).limit(opts.limit || 100);
  const { data, error } = await q;
  if (error) { console.error(error); return []; }
  return data || [];
}
async function fetchCategories() {
  const { data } = await supa.from("categories").select("*").order("sort_order");
  return data || [];
}

function productCard(p) {
  const img = (p.images && p.images[0]) || "";
  const disc = discountPct(p);
  const hasOptions = (Array.isArray(p.colors) && p.colors.length > 0) || (Array.isArray(p.sizes) && p.sizes.length > 0);
  return `
  <div class="p-card">
    <a href="product.html?id=${p.id}">
      <div class="p-img">
        ${disc ? `<span class="badge">خصم ${disc}%</span>` : p.is_new ? `<span class="badge new">جديد</span>` : p.is_featured ? `<span class="badge feat">الأكثر مبيعًا</span>` : ""}
        ${img ? `<img src="${img}" alt="${esc(p.name)}" loading="lazy">` : `<div class="empty">لا توجد صورة</div>`}
      </div>
    </a>
    <div class="p-body">
      <span class="p-cat">${p.categories?.name || ""}</span>
      <a href="product.html?id=${p.id}"><div class="p-name">${esc(p.name)}</div></a>
      <div class="p-price">${fmt(finalPrice(p))} ${p.sale_price != null ? `<span class="old">${fmt(p.price)}</span>` : ""}</div>
      ${hasOptions 
        ? `<a href="product.html?id=${p.id}" class="add-cart" style="display:block;text-align:center;text-decoration:none">اختر اللون والمقاس</a>`
        : `<button class="add-cart" onclick="quickAdd('${p.id}')">أضف إلى السلة</button>`
      }
    </div>
  </div>`;
}
const esc = s => String(s || "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

async function quickAdd(id) {
  const { data: p } = await supa.from("products").select("*").eq("id", id).single();
  if (!p) return;
  if (p.stock <= 0) return toast("نفدت الكمية من هذا المنتج");
  
  // إذا كان المنتج يحتوي على ألوان أو مقاسات، يوجه لصفحة المنتج لاختيارها
  if ((Array.isArray(p.colors) && p.colors.length > 0) || (Array.isArray(p.sizes) && p.sizes.length > 0)) {
    location.href = "product.html?id=" + p.id;
    return;
  }

  addToCart({ id: p.id, name: p.name, price: finalPrice(p), img: p.images?.[0] || "", qty: 1, color: "", size: "" });
}

// ---------- الهيكل المشترك (ترويسة + تذييل) ----------
function renderLayout(active) {
  const wa = SETTINGS.whatsapp || FALLBACK_WHATSAPP;
  const header = document.getElementById("siteHeader");
  if (header) header.innerHTML = `
  <div class="topbar"><div class="container">
    <span>توصيل داخل اليمن — الدفع عند الاستلام</span>
    <span>واتساب: <a data-whatsapp-link href="https://wa.me/${wa.replace(/\D/g,"")}" target="_blank">${SETTINGS.phone || ""}</a></span>
  </div></div>
  <div class="container navbar">
    <a href="index.html" class="logo">
      ${SETTINGS.logo_url ? `<img id="logoImg" src="${SETTINGS.logo_url}" alt="logo">` : `<span style="font-size:1.8rem">🛍️</span>`}
      <span data-store-name>هاي بي ستور</span>
    </a>
    <nav class="navlinks" id="navlinks">
      <a href="index.html" class="${active==='home'?'active':''}">الرئيسية</a>
      <a href="shop.html" class="${active==='shop'?'active':''}">المنتجات</a>
      <a href="index.html#cats">التصنيفات</a>
      <a href="index.html#offers">العروض</a>
      <a href="about.html" class="${active==='about'?'active':''}">من نحن</a>
      <a href="contact.html" class="${active==='contact'?'active':''}">تواصل معنا</a>
    </nav>
    <div class="nav-actions">
      <form class="searchbox" action="shop.html" method="get">
        <input type="search" name="q" placeholder="ابحث عن منتج..." aria-label="بحث">
        <button type="submit">🔍</button>
      </form>
      <a class="cart-btn" href="cart.html">🛒 السلة <span class="cart-count">0</span></a>
      <button class="burger" onclick="document.getElementById('navlinks').classList.toggle('open')">☰</button>
    </div>
  </div>`;
  const footer = document.getElementById("siteFooter");
  if (footer) footer.innerHTML = `
  <div class="container cols">
    <div><h4 data-store-name>هاي بي ستور</h4><p data-store-desc style="font-size:.92rem"></p></div>
    <div><h4>روابط سريعة</h4>
      <a href="index.html">الرئيسية</a><br><a href="shop.html">المنتجات</a><br>
      <a href="about.html">من نحن</a><br><a href="contact.html">تواصل معنا</a></div>
    <div><h4>تواصل معنا</h4>
      <p>الهاتف: <span data-phone></span></p>
      <p>العنوان: ${SETTINGS.address || "اليمن"}</p>
      ${SETTINGS.email ? `<p>البريد: ${SETTINGS.email}</p>` : ""}</div>
    <div><h4>تابعنا</h4>
      ${SETTINGS.facebook ? `<a href="${SETTINGS.facebook}" target="_blank">فيسبوك</a><br>` : ""}
      ${SETTINGS.instagram ? `<a href="${SETTINGS.instagram}" target="_blank">إنستغرام</a><br>` : ""}
      ${SETTINGS.tiktok ? `<a href="${SETTINGS.tiktok}" target="_blank">تيك توك</a><br>` : ""}
      ${SETTINGS.twitter ? `<a href="${SETTINGS.twitter}" target="_blank">إكس</a>` : ""}</div>
  </div>
  <div class="copyright">© ${new Date().getFullYear()} <span data-store-name>هاي بي ستور</span> — جميع الحقوق محفوظة</div>`;
}

// ---------- إتمام الطلب: حفظ في القاعدة أولًا ثم فتح واتساب ----------
async function placeOrder(customer, items) {
  const { data, error } = await supa.rpc("create_order", {
    p_customer: customer, p_items: items,
  });
  if (error) throw new Error(error.message);
  return data; // {order_id, total}
}

function buildWhatsAppMsg(orderId, customer, items, total) {
  const lines = items.map((i, n) => {
    const color = i.color || i.selectedColor || "—";
    const size = i.size || i.selectedSize || "—";
    return `${n + 1}) ${i.name}\n   الكمية: ${i.qty} | اللون: ${color} | المقاس: ${size}\n   السعر: ${fmt(i.price * i.qty)}`;
  });

  return `🛍️ طلب جديد من متجر ${SETTINGS.store_name || "هاي بي ستور"}
━━━━━━━━━━━━━━━
🧾 رقم الطلب: ${orderId}
👤 الاسم: ${customer.name}
📱 الهاتف: ${customer.phone}
🏙️ المدينة: ${customer.city || "—"}
📍 العنوان: ${customer.address}
${customer.notes ? "📝 ملاحظات: " + customer.notes : ""}
━━━━━━━━━━━━━━━
🛒 المنتجات:
${lines.join("\n")}
━━━━━━━━━━━━━━━
💰 الإجمالي: ${fmt(total)}`;
}

document.addEventListener("DOMContentLoaded", async () => {
  await loadSettings();
  renderLayout();
  updateCartCount();
});
