const $ = selector => document.querySelector(selector);
// Reports read from the platform server with the admin panel's own sign-in
// (same browser tab session), so opening them from the panel needs no new login.
const API_BASE = "https://162-35-27-249.sslip.io/platform-api";
const REPORTS_REFRESH_MS = 60000;
let adminToken = (() => { try { return localStorage.getItem("figsAdminSession") || sessionStorage.getItem("figsAdminSession") || ""; } catch { return ""; } })();
let reportsTimer = null;
const KUWAIT_TZ = "Asia/Kuwait";
let events = [], orders = [], catalogById = new Map(), activeDetail = "", detailRows = [];
const selectedCartKeys = new Set();

const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
const timestamp = value => {
  const numeric = Number(value);
  if (Number.isFinite(numeric) && numeric > 0) return numeric;
  const parsed = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
};
const eventTime = event => timestamp(event?.createdAt);
// لا نعتمد صيغة المتصفح المختصرة للتاريخ؛ بعض المتصفحات كانت تُرجع اليوم التالي
// داخل حقل التاريخ، فيظهر التقرير بأصفار رغم وجود بيانات في اليوم الصحيح.
const localDay = value => {
  const safeTime = timestamp(value);
  if (!safeTime) return "";
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: KUWAIT_TZ, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(safeTime));
  const read = type => parts.find(part => part.type === type)?.value || "";
  return `${read("year")}-${read("month")}-${read("day")}`;
};
const dateTime = value => { const safeTime = timestamp(value); return safeTime ? new Date(safeTime).toLocaleString("ar-KW", { dateStyle: "medium", timeStyle: "short", timeZone: KUWAIT_TZ }) : "—"; };
const displayDate = value => String(value || "").split("-").reverse().join("-");
const money = value => `${Number(value || 0).toFixed(3)} د.ك`;
const arabicProductName = product => String(product?.name || product?.nameAr || product?.nameEn || "").trim();
const latinDigits = value => String(value ?? "").replace(/[٠-٩]/g, digit => "0123456789"["٠١٢٣٤٥٦٧٨٩".indexOf(digit)]);

function range() { return { start: $("#reportStartDate").value, end: $("#reportEndDate").value }; }
function inRange(value) { const day = localDay(value); const { start, end } = range(); return Boolean(day && (!start || day >= start) && (!end || day <= end)); }
function rangeLabel() { const { start, end } = range(); return start === end ? `تقرير يوم ${displayDate(start)}` : `من ${displayDate(start)} إلى ${displayDate(end)}`; }
function metric(title, value, key, note) { return `<button class="report-card" data-metric="${key}" type="button"><span>${title}</span><strong>${value}</strong><small>${note}</small><b class="metric-arrow">←</b></button>`; }
function grouped(list, key, label) { const map = new Map(); list.forEach(event => { const name = event[key] || "غير محدد"; map.set(name, (map.get(name) || 0) + 1); }); return [...map].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([name, count], index) => `<div class="rank-row"><i>${index + 1}</i><span><b>${escapeHtml(name)}</b><small>${label}</small></span><strong>${count}</strong></div>`).join("") || '<div class="empty">لا توجد بيانات ضمن الفترة المختارة</div>'; }

function visitorRows() {
  // الزائر يُحسب مرة واحدة خلال الفترة من أي نشاط (زيارة، سلة، أو إتمام طلب).
  // بعض الزيارات القديمة لم تسجل حدث visit لكن سجلت السلة، لذلك لا نعتمد visit وحده.
  const activity = events.filter(event => event.visitorId && eventTime(event)).sort((a, b) => eventTime(a) - eventTime(b));
  const firstByVisitor = new Map(); activity.forEach(event => { if (!firstByVisitor.has(event.visitorId)) firstByVisitor.set(event.visitorId, event); });
  const unique = new Map(); activity.filter(event => inRange(eventTime(event))).forEach(event => unique.set(event.visitorId, event));
  return [...unique.values()].map(event => ({ ...event, isNew: firstByVisitor.get(event.visitorId) === event, registered: Boolean(event.customerName || event.phone) }));
}

function readableCartItems(items) {
  if (!Array.isArray(items) || !items.length || !catalogById.size) return null;
  const normalized = items.map(item => {
    const product = catalogById.get(String(item?.id || ""));
    const quantity = Math.max(0, Number(item?.quantity || 0));
    if (!product || !quantity) return null;
    return { id: String(item.id), name: arabicProductName(product), quantity, total: Math.max(0, Number(item?.total || 0)) };
  });
  return normalized.every(Boolean) ? normalized : null;
}

function cartRecords() {
  const cartEvents = events.filter(event => ["cart_created", "cart_updated"].includes(event.type)).sort((a, b) => eventTime(a) - eventTime(b));
  const records = new Map();
  cartEvents.forEach(event => {
    // السلة النشطة مرتبطة بالعميل، لا بلحظة الضغط على زر الإضافة.
    // لذلك لا ينشئ cart_created لاحق سجلاً آخر للعميل نفسه بعد تعديل أو تفريغ.
    const phone = String(event.phone || event.customer?.phone || "").replace(/\D/g, "");
    const key = phone ? `phone:${phone}` : (event.visitorId || `event-${eventTime(event)}`);
    const current = records.get(key);
    if (!current) records.set(key, { key, visitorId: event.visitorId || key, customerKey: key, created: event, latest: event });
    else {
      current.latest = event;
      // نحتفظ ببيانات العميل إن لم تكن موجودة في أول حركة قديمة.
      if (!current.created.phone && phone) current.created = { ...current.created, phone, customerName: event.customerName || event.customer?.name || current.created.customerName };
    }
  });
  const completed = events.filter(event => event.type === "checkout_complete");
  return [...records.values()].map(record => {
    const recordPhone = String(record.latest.phone || record.latest.customer?.phone || record.created.phone || record.created.customer?.phone || "").replace(/\D/g, "");
    const completedEvent = completed.find(event => eventTime(event) >= eventTime(record.created) && (event.visitorId === record.visitorId || (recordPhone && String(event.phone || event.customer?.phone || "").replace(/\D/g, "") === recordPhone)));
    const items = readableCartItems(record.latest.cartItems);
    const total = Number(record.latest.cartValue || 0) || (items || []).reduce((sum, item) => sum + item.total, 0);
    return { ...record, items, total, completed: Boolean(completedEvent), completedEvent };
  }).filter(record => record.items && (inRange(eventTime(record.created)) || inRange(eventTime(record.latest))));
}

function filteredCarts() {
  const filter = $("#cartStatusFilter").value;
  const query = latinDigits($("#cartSearch")?.value).trim().toLowerCase();
  const records = cartRecords().filter(record => {
    if (record.total < 5) return false;
    if (filter !== "all" && (filter === "completed" ? !record.completed : record.completed)) return false;
    if (!query) return true;
    const name = String(record.latest.customerName || record.latest.customer?.name || record.created.customerName || record.created.customer?.name || "").toLowerCase();
    const phone = latinDigits(record.latest.phone || record.latest.customer?.phone || record.created.phone || record.created.customer?.phone || "");
    return name.includes(query) || phone.includes(query);
  });
  const sort = $("#cartSort").value;
  const value = record => sort.startsWith("value") ? record.total : (sort.startsWith("created") ? eventTime(record.created) : eventTime(record.latest));
  return records.sort((a, b) => sort.endsWith("asc") ? value(a) - value(b) : value(b) - value(a));
}

function cartKey(record) { return `${record.visitorId}:${eventTime(record.created)}`; }
function productList(items) { return items.map(item => `<span><b>${escapeHtml(item.name)}</b><small>× ${Number(item.quantity)}</small></span>`).join(""); }

function renderCartRows(records) {
  const available = new Set(records.map(cartKey));
  [...selectedCartKeys].forEach(key => { if (!available.has(key)) selectedCartKeys.delete(key); });
  $("#remainingCarts").innerHTML = records.length ? records.map(record => {
    const key = cartKey(record), person = record.latest.customerName || record.created.customerName || "زائر غير مسجل";
    const phone = record.latest.phone || record.created.phone || "—";
    return `<tr><td><input class="cart-select" data-cart-key="${escapeHtml(key)}" type="checkbox" ${selectedCartKeys.has(key) ? "checked" : ""} aria-label="اختيار السلة"></td><td><b>${escapeHtml(person)}</b></td><td dir="ltr">${escapeHtml(phone)}</td><td><small class="date-stack"><b>الإنشاء:</b> ${dateTime(eventTime(record.created))}<br><b>آخر حركة:</b> ${dateTime(eventTime(record.latest))}</small></td><td><b>${money(record.total)}</b></td><td class="cart-products">${productList(record.items)}</td><td><span class="purchase-status ${record.completed ? "completed" : "pending"}" title="${record.completed ? "تم الشراء" : "لم يتم الشراء"}">${record.completed ? "✓" : "×"}</span></td></tr>`;
  }).join("") : '<tr><td colspan="7" class="empty-cell">لا توجد سلات قابلة للقراءة ضمن الفترة والفلاتر المحددة.</td></tr>';
  const selectAll = $("#selectAllCarts");
  selectAll.checked = Boolean(records.length) && records.every(record => selectedCartKeys.has(cartKey(record)));
  selectAll.indeterminate = records.some(record => selectedCartKeys.has(cartKey(record))) && !selectAll.checked;
  $("#selectedCartCount").textContent = `${selectedCartKeys.size} محدد`;
}

function render() {
  const visitors = visitorRows(), period = events.filter(event => inRange(eventTime(event))), carts = cartRecords(), displayed = filteredCarts();
  const newVisitors = visitors.filter(visitor => visitor.isNew), registered = visitors.filter(visitor => visitor.registered);
  const accounts = period.filter(event => event.type === "account_created");
  const invoices = orders.filter(order => inRange(order.paidAt || order.createdAt));
  const unfinished = carts.filter(record => !record.completed);
  $("#reportRange").textContent = rangeLabel();
  $("#visitorMetrics").innerHTML = [metric("إجمالي زوار الفترة", visitors.length, "allVisitors", "كل من دخل أو نفذ نشاطاً خلال الفترة"), metric("الزوار الجدد", newVisitors.length, "new", "أول نشاط مسجل لهم"), metric("العملاء المسجلون", registered.length, "registered", "لديهم اسم أو رقم هاتف")].join("");
  $("#purchaseMetrics").innerHTML = [metric("عدد السلات المنشأة", carts.length, "carts", "سلات قابلة للقراءة"), metric("عدد الفواتير", invoices.length, "invoices", "طلبات مدفوعة ومؤكدة"), metric("السلات المتبقية", unfinished.length, "unfinished", "غير مكتملة حتى الآن")].join("");
  renderCartRows(displayed);
  $("#topProducts").innerHTML = grouped(period.filter(event => event.type === "product_click"), "productName", "نقرة");
  $("#topCategories").innerHTML = grouped(period.filter(event => event.type === "category_click"), "categoryName", "نقرة");
}

function detailData(key) {
  const visitors = visitorRows(), carts = cartRecords();
  if (key === "allVisitors") return { title: "إجمالي زوار الفترة", rows: visitors };
  if (key === "registered") return { title: "العملاء المسجلون", rows: visitors.filter(item => item.registered) };
  if (key === "new") return { title: "الزوار الجدد", rows: visitors.filter(item => item.isNew) };
  if (key === "accounts") return { title: "الحسابات الجديدة", rows: events.filter(event => event.type === "account_created" && inRange(event)) };
  if (key === "carts") return { title: "السلات المنشأة", rows: carts.map(record => record.latest) };
  if (key === "unfinished") return { title: "السلات المتبقية غير المكتملة", rows: carts.filter(record => !record.completed).map(record => record.latest) };
  return { title: "الفواتير", rows: orders.filter(order => inRange(order.paidAt || order.createdAt)).map(order => ({ customerName: order.customerName, phone: order.phone, orderId: order.orderId, createdAt: order.paidAt || order.createdAt, items: order.items, total: order.total })) };
}

function showDetail(key) {
  const data = detailData(key); activeDetail = key; detailRows = data.rows;
  $("#detailBack").classList.add("hidden"); $("#detailTitle").textContent = data.title; $("#detailSubtitle").textContent = rangeLabel();
  $("#detailList").innerHTML = data.rows.length ? data.rows.map((row, index) => `<button class="detail-event" data-person="${index}" type="button"><span class="detail-avatar">${escapeHtml((row.customerName || "ز").charAt(0))}</span><span><b>${escapeHtml(row.customerName || "زائر غير مسجل")}</b><small dir="ltr">${escapeHtml(row.phone || "لا يوجد رقم هاتف")}</small><small>${dateTime(eventTime(row))}</small></span><strong>${escapeHtml(row.orderId || "عرض البيانات")} ←</strong></button>`).join("") : '<div class="empty">لا توجد بيانات ضمن الفترة المختارة.</div>';
  $("#reportDetail").showModal();
}

function showPerson(index) {
  const row = detailRows[Number(index)]; if (!row) return;
  $("#detailBack").classList.remove("hidden"); $("#detailTitle").textContent = row.customerName || "زائر غير مسجل"; $("#detailSubtitle").textContent = "بيانات الزيارة / السلة";
  const sourceItems = Array.isArray(row.cartItems || row.items) ? (row.cartItems || row.items) : [];
  const products = sourceItems.map(item => `<li>${escapeHtml(arabicProductName(catalogById.get(String(item.id))) || "صنف") } <b>× ${Number(item.quantity || 0)}</b></li>`).join("");
  $("#detailList").innerHTML = `<section class="person-page"><div><span>رقم الهاتف</span><b dir="ltr">${escapeHtml(row.phone || "لا يوجد")}</b></div><div><span>التاريخ والوقت</span><b>${dateTime(eventTime(row))}</b></div><div><span>رقم الفاتورة</span><b dir="ltr">${escapeHtml(row.orderId || "—")}</b></div>${products ? `<section><h3>المنتجات</h3><ul>${products}</ul></section>` : ""}</section>`;
}

function cartReportTitle() {
  const filter = $("#cartStatusFilter").value;
  return filter === "pending" ? "تقرير السلات غير المباعة" : filter === "completed" ? "تقرير السلات المباعة" : "تقرير السلات";
}

function cartReportPages(records) {
  // المنتجـات تُعرض في عمودين، فلا نقسم السلة إلا بعد امتلاء الصفحة فعلاً.
  const perPage = 30;
  return records.flatMap((record, index) => Array.from({ length: Math.max(1, Math.ceil(record.items.length / perPage)) }, (_, part) => ({ record, index, part, items: record.items.slice(part * perPage, (part + 1) * perPage) })));
}

function cartReportPageHtml(page, pageNumber, totalPages) {
  const { record, index, part, items } = page;
  const customer = record.latest.customerName || record.latest.customer?.name || record.created.customerName || record.created.customer?.name || "زائر غير مسجل";
  const phone = record.latest.phone || record.latest.customer?.phone || record.created.phone || record.created.customer?.phone || "—";
  const status = record.completed ? "✓" : "×";
  const products = items.map(item => `<li><span>${escapeHtml(item.name)}</span><b>× ${Number(item.quantity)}</b></li>`).join("");
  const continued = part ? `<small class="cart-pdf-continued">متابعة منتجات السلة رقم ${index + 1}</small>` : "";
  return `<section class="cart-pdf-page" dir="rtl"><header><div><small>مخبز التين والزيتون</small><h1>${escapeHtml(cartReportTitle())}</h1><p>من ${displayDate(range().start)} إلى ${displayDate(range().end)}</p></div><span class="cart-pdf-mark">ز</span></header><div class="cart-pdf-rule"></div><div class="cart-pdf-meta"><span><b>رقم السلة</b>${index + 1}</span><span><b>العميل</b>${escapeHtml(customer)}</span><span><b>الهاتف</b><i dir="ltr">${escapeHtml(latinDigits(phone))}</i></span><span class="cart-pdf-status ${record.completed ? "is-completed" : "is-pending"}"><b>حالة الشراء</b><strong>${status}</strong></span></div><div class="cart-pdf-times"><span>وقت الإنشاء: <b>${dateTime(eventTime(record.created))}</b></span><span>آخر حركة: <b>${dateTime(eventTime(record.latest))}</b></span></div>${continued}<section class="cart-pdf-products"><h2>المنتجات</h2><ul>${products}</ul></section><div class="cart-pdf-total"><span>إجمالي قيمة السلة</span><b>${money(record.total)}</b></div><footer><span>${escapeHtml(cartReportTitle())}</span><b>صفحة ${pageNumber} من ${totalPages}</b></footer></section>`;
}

async function downloadCartReport() {
  const records = filteredCarts().filter(record => selectedCartKeys.has(cartKey(record)));
  if (!records.length) return alert("اختر عميلًا واحدًا على الأقل لتحميل تقرير السلات.");
  const button = $("#downloadCartReport");
  if (!window.html2canvas || !window.jspdf?.jsPDF) return alert("تعذر تحميل أدوات إنشاء PDF.");
  button.disabled = true; button.textContent = "جارٍ تجهيز التقرير…";
  const pages = cartReportPages(records);
  const host = document.createElement("div"); host.className = "cart-pdf-host"; document.body.append(host);
  try {
    const { jsPDF } = window.jspdf, pdf = new jsPDF("p", "mm", "a4");
    for (let index = 0; index < pages.length; index++) {
      host.innerHTML = cartReportPageHtml(pages[index], index + 1, pages.length);
      const canvas = await html2canvas(host.firstElementChild, { scale: 2, backgroundColor: "#ffffff", useCORS: true, logging: false });
      if (index) pdf.addPage();
      pdf.addImage(canvas.toDataURL("image/jpeg", 0.98), "JPEG", 10, 10, 190, 277, undefined, "FAST");
    }
    pdf.save(`${cartReportTitle()} من ${displayDate(range().start)} إلى ${displayDate(range().end)}.pdf`);
  } catch (error) { console.error(error); alert("تعذر إنشاء التقرير. حاول مرة أخرى."); }
  finally { host.remove(); button.disabled = false; button.textContent = "تحميل تقرير السلات المحددة"; }
}

const today = localDay(Date.now()); $("#reportStartDate").value = today; $("#reportEndDate").value = today;
$("#reportStartDate").onchange = () => { if ($("#reportEndDate").value < $("#reportStartDate").value) $("#reportEndDate").value = $("#reportStartDate").value; render(); };
$("#reportEndDate").onchange = () => { if ($("#reportStartDate").value > $("#reportEndDate").value) $("#reportStartDate").value = $("#reportEndDate").value; render(); };
$("#cartStatusFilter").onchange = render;
$("#cartSort").onchange = render;
$("#cartSearch").oninput = event => { const normalized = latinDigits(event.target.value); if (event.target.value !== normalized) event.target.value = normalized; render(); };
$("#remainingCarts").onchange = event => { const checkbox = event.target.closest("[data-cart-key]"); if (!checkbox) return; checkbox.checked ? selectedCartKeys.add(checkbox.dataset.cartKey) : selectedCartKeys.delete(checkbox.dataset.cartKey); renderCartRows(filteredCarts()); };
$("#selectAllCarts").onchange = event => { filteredCarts().forEach(record => event.target.checked ? selectedCartKeys.add(cartKey(record)) : selectedCartKeys.delete(cartKey(record))); renderCartRows(filteredCarts()); };
$("#visitorMetrics").onclick = event => { const card = event.target.closest("[data-metric]"); if (card) showDetail(card.dataset.metric); };
$("#purchaseMetrics").onclick = event => { const card = event.target.closest("[data-metric]"); if (card) showDetail(card.dataset.metric); };
$("#detailList").onclick = event => { const item = event.target.closest("[data-person]"); if (item) showPerson(item.dataset.person); };
$("#detailBack").onclick = () => showDetail(activeDetail); $("#closeReportDetail").onclick = () => $("#reportDetail").close(); $("#downloadCartReport").onclick = downloadCartReport;
async function adminRequest(path) {
  const response = await fetch(`${API_BASE}${path}`, { headers: { Accept: "application/json", ...(adminToken ? { Authorization: `Bearer ${adminToken}` } : {}) }, cache: "no-store" });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(data.error || "تعذر تحميل التقارير"), { status: response.status });
  return data;
}

// Server events keep the customer and details nested; the report reads them flat.
const flatEvent = event => ({ ...(event.details || {}), type: event.type, visitorId: event.visitorId, createdAt: event.createdAt, customer: event.customer || null, customerName: event.customer?.name || "", phone: event.customer?.phone || "" });

async function loadReports() {
  try {
    const [catalog, serverEvents, serverOrders] = await Promise.all([adminRequest("/catalog"), adminRequest("/admin/analytics-events"), adminRequest("/admin/orders")]);
    catalogById = new Map((catalog.products || []).filter(Boolean).map(product => [String(product.id), product]));
    events = (Array.isArray(serverEvents) ? serverEvents : []).map(flatEvent);
    orders = Array.isArray(serverOrders) ? serverOrders : [];
    render();
  } catch (error) {
    if (error.status === 401 || error.status === 403) return showReportsGate("انتهت الجلسة؛ سجّل الدخول مرة أخرى");
    $("#visitorMetrics").innerHTML = '<div class="empty">تعذر تحميل التقارير.</div>';
  }
}

function showReportsGate(message = "") {
  clearInterval(reportsTimer); reportsTimer = null;
  adminToken = ""; try { localStorage.removeItem("figsAdminSession"); sessionStorage.removeItem("figsAdminSession"); } catch {}
  $("#adminAuthGate").classList.remove("hidden");
  $("#adminAuthMessage").textContent = message;
}

function startReports() {
  $("#adminAuthGate").classList.add("hidden");
  loadReports();
  clearInterval(reportsTimer);
  reportsTimer = setInterval(loadReports, REPORTS_REFRESH_MS);
}

$("#adminCodeForm").onsubmit = async event => {
  event.preventDefault();
  const button = event.submitter || $("#adminCodeForm button");
  const code = latinDigits($("#adminCode").value).trim();
  if (!code) return;
  button.disabled = true; $("#adminAuthMessage").textContent = "";
  try {
    const response = await fetch(`${API_BASE}/auth/employee`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ code }) });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.sessionToken) throw new Error(result.error || "تعذر تسجيل الدخول");
    adminToken = result.sessionToken; try { localStorage.setItem("figsAdminSession", adminToken); } catch {}
    $("#adminCode").value = "";
    startReports();
  } catch (error) { $("#adminAuthMessage").textContent = error.message || "تعذر تسجيل الدخول"; }
  finally { button.disabled = false; }
};

if (adminToken) startReports();
