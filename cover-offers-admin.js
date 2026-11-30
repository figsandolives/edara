// cover-offers-admin.js — فيديو الغلاف، غلاف التجربة، وعروض الغلاف (مثل «عروض الجمعة البيضاء»).
// يكمّل covers-admin.js بدون ما يغيّر منطقه:
// - cover.video / cover.videoPoster: فيديو MP4 يتكرر بدون توقف بدل صورة الغلاف.
// - cover.audience = "testers" + cover.testPhones: الغلاف يظهر لهالأرقام فقط (السيرفر يخفيه عن الباقي).
// - cover.offers: كل عرض مربوط بمنتج موجود بسعر عرض و«اشترِ X واحصل على Y مجاناً».
//   المنتج الأصلي خارج الغلاف يبقى بسعره؛ العرض سطر مستقل في السلة والفاتورة.

const COVER_VIDEO_MAX_BYTES = 8 * 1024 * 1024;
const AR_DIGITS_ADMIN = "٠١٢٣٤٥٦٧٨٩";
const arDigits = value => String(value).replace(/\d/g, d => AR_DIGITS_ADMIN[d]);

function cleanCoverOffer(raw) {
  const num = (value, fallback = 0) => { const n = Number(value); return Number.isFinite(n) ? n : fallback; };
  const count = (value, fallback) => { const n = Math.round(num(value, fallback)); return n >= 0 && n <= 99 ? n : fallback; };
  return {
    id: clean(raw?.id) || `of-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
    productId: clean(raw?.productId), active: raw?.active !== false,
    nameAr: clean(raw?.nameAr), nameEn: clean(raw?.nameEn),
    price: Math.max(0, Math.round(num(raw?.price) * 1000) / 1000),
    originalPrice: Math.max(0, Math.round(num(raw?.originalPrice) * 1000) / 1000),
    buy: count(raw?.buy, 1), get: count(raw?.get, 1),
    buyNoteAr: clean(raw?.buyNoteAr), getNoteAr: clean(raw?.getNoteAr),
    dealAr: clean(raw?.dealAr), dealEn: clean(raw?.dealEn)
  };
}
function coverOfferDealText(offer) {
  if (offer.dealAr) return offer.dealAr;
  if (!offer.get) return "";
  const part = (n, note) => `${arDigits(n)}${note ? ` ${note}` : ""}`;
  return `اشترِ ${part(offer.buy, offer.buyNoteAr)} واحصل على ${part(offer.get, offer.getNoteAr)} مجاناً`;
}
function coverExtras(raw) {
  return {
    video: clean(raw?.video), videoPoster: clean(raw?.videoPoster),
    innerVideo: clean(raw?.innerVideo), innerVideoPoster: clean(raw?.innerVideoPoster),
    glow: raw?.glow === true,
    audience: raw?.audience === "testers" ? "testers" : "all",
    productLayout: raw?.productLayout === "list" ? "list" : "grid",
    testPhones: (Array.isArray(raw?.testPhones) ? raw.testPhones : []).map(phone => String(phone).replace(/\D/g, "").slice(-8)).filter(phone => phone.length === 8),
    offers: (Array.isArray(raw?.offers) ? raw.offers : []).map(cleanCoverOffer)
  };
}

// ---- نحافظ على الحقول الجديدة عند قراءة الأغلفة ----
const baseNormalizeAdminCovers = normalizeAdminCovers;
normalizeAdminCovers = function (list) {
  const source = Array.isArray(list) ? list : [];
  return baseNormalizeAdminCovers(source).map((cover, index) => ({ ...cover, ...coverExtras(source[index]) }));
};
if (Array.isArray(covers) && covers.length) covers = covers.map(cover => ({ ...cover, ...coverExtras(cover) }));

// ---- عدد الأصناف: غلاف العروض = عدد العروض الشغالة ----
const baseCoverProductCount = coverProductCount;
coverProductCount = function (cover) {
  if (Array.isArray(cover?.offers) && cover.offers.length) return cover.offers.filter(offer => offer.active !== false && productById(offer.productId)).length;
  return baseCoverProductCount(cover);
};

// ---- بطاقة الغلاف: الفيديو بدل الصورة، وشارة «تجربة» ----
const baseAdminCoverTileMarkup = adminCoverTileMarkup;
adminCoverTileMarkup = function (cover, options = {}) {
  let markup = baseAdminCoverTileMarkup(cover, options);
  if (cover?.video) {
    const video = `<video class="cover-video" src="${escapeHtml(cover.video)}"${cover.videoPoster ? ` poster="${escapeHtml(cover.videoPoster)}"` : ""} muted autoplay loop playsinline preload="metadata"></video>`;
    markup = markup.replace(/<img [^>]*draggable="false">|<span class="cover-tile-empty">[^<]*<\/span>/, video)
      .replace('class="world-tile ', 'class="world-tile is-video ');
  }
  if (cover?.audience === "testers") markup = markup.replace(/<span class="world-tile-count">/, `<span class="cover-testers-badge">تجربة: ${escapeHtml((cover.testPhones || []).join("، ") || "بدون أرقام")}</span><span class="world-tile-count">`);
  return markup;
};

// ---- حقول النافذة ----
function coverOffersFieldsMarkup() {
  return `
  <div class="cover-image-field cover-video-field" id="coverVideoField">
    <strong>فيديو الغلاف <small>اختياري</small></strong>
    <small>MP4 بقياس الغلاف (1600 × 680 للحجم الكامل) وحجم حتى 8 ميجا. يتكرر بدون توقف مكان الصورة، والكتابة تكون داخل الفيديو نفسه. الموقع ينتظر الفيديو وقت التحميل قبل ما يعرض الأغلفة.</small>
    <div class="cover-video-actions">
      <label class="secondary cover-file-btn"><span id="coverVideoLabel">اختيار فيديو</span><input id="coverVideoInput" type="file" accept="video/mp4" hidden></label>
      <button type="button" class="secondary hidden" id="coverVideoRemove">إزالة الفيديو</button>
    </div>
    <small id="coverVideoStatus"></small>
  </div>
  <div class="cover-image-field cover-video-field" id="coverInnerVideoField">
    <strong>فيديو داخل الغلاف <small>اختياري</small></strong>
    <small>يظهر أعلى صفحة الغلاف بدل فيديو الغلاف، مثل حركة الشعار فقط ثم ثبات على الشعار ويتكرر. بدونه يظهر فيديو الغلاف نفسه.</small>
    <div class="cover-video-actions">
      <label class="secondary cover-file-btn"><span id="coverInnerVideoLabel">اختيار فيديو</span><input id="coverInnerVideoInput" type="file" accept="video/mp4" hidden></label>
      <button type="button" class="secondary hidden" id="coverInnerVideoRemove">إزالة الفيديو</button>
    </div>
    <small id="coverInnerVideoStatus"></small>
  </div>
  <label class="cover-layout-field">شكل المنتجات داخل الغلاف
    <select id="coverProductLayout"><option value="grid">٣ منتجات في السطر (المعتاد)</option><option value="list">كل منتج سطر (مثل العروض)</option></select>
    <small>في الهاتف. كل قسم يقدر يختار شكل غير من «تعديل القسم».</small>
  </label>
  <label class="cover-switch cover-glow-field"><input id="coverGlow" type="checkbox"> <span><b>إطار أخضر يومض حول الغلاف</b><small>يلفت النظر للغلاف في الصفحة الرئيسية، مثل غلاف العروض.</small></span></label>
  <div class="cover-audience-field">
    <label class="cover-switch"><input id="coverTesters" type="checkbox"> <span><b>تجربة: يظهر لأرقام محددة فقط</b><small>باقي العملاء ما يشوفون الغلاف ولا يقدرون يطلبون عروضه لين تطفي هالخيار (نشر للكل).</small></span></label>
    <label class="cover-test-phones hidden" id="coverTestPhonesWrap">أرقام التجربة <small>افصل بينها بفاصلة</small><input id="coverTestPhones" dir="ltr" placeholder="50203306"></label>
  </div>
  <div class="cover-offers-field">
    <div class="cover-offers-head"><div><strong>عروض الغلاف</strong><small>كل عرض مربوط بمنتج موجود في المنصة (نفس صورته وتوفره). سعر العرض يطبق داخل الغلاف فقط، والمنتج الأصلي خارج الغلاف يبقى بسعره.</small></div><button type="button" class="secondary" id="coverOfferAdd">+ إضافة عرض</button></div>
    <div class="cover-offers-list" id="coverOffersList"></div>
    <datalist id="coverOfferProducts"></datalist>
  </div>`;
}
function productLabel(product) { return `${product.name} — ${product.id}`; }
function productFromLabel(value) {
  const text = clean(value);
  const id = text.split(" — ").pop();
  return productById(id) || products.find(product => clean(product.name) === text) || null;
}
function renderCoverOffersList() {
  const list = $("#coverOffersList");
  if (!list || !coverDraft) return;
  const offers = coverDraft.offers || [];
  list.innerHTML = offers.length ? offers.map((offer, index) => {
    const product = productById(offer.productId);
    const image = product ? imageSource(product) : "";
    return `<article class="cover-offer-row${offer.active === false ? " is-off" : ""}" data-offer-index="${index}">
      <div class="cover-offer-photo">${image ? thumbImg(image) : "<span>اختر منتج</span>"}</div>
      <div class="cover-offer-fields">
        <label class="wide">المنتج<input list="coverOfferProducts" data-offer-field="product" value="${escapeHtml(product ? productLabel(product) : offer.productId)}" placeholder="اكتب اسم المنتج واختره"></label>
        <label class="wide">اسم العرض <small>اختياري، الافتراضي اسم المنتج</small><input data-offer-field="nameAr" value="${escapeHtml(offer.nameAr)}" placeholder="${escapeHtml(product?.name || "")}"></label>
        <label>سعر العرض<input type="number" min="0" step="0.001" data-offer-field="price" value="${offer.price || ""}"></label>
        <label>السعر قبل <small>مشطوب</small><input type="number" min="0" step="0.001" data-offer-field="originalPrice" value="${offer.originalPrice || ""}"></label>
        <label>اشترِ<input type="number" min="0" max="99" data-offer-field="buy" value="${offer.buy}"></label>
        <label>وصف المشترى <small>اختياري</small><input data-offer-field="buyNoteAr" value="${escapeHtml(offer.buyNoteAr)}" placeholder="مثال: مع الكوب"></label>
        <label>واحصل على (مجاناً)<input type="number" min="0" max="99" data-offer-field="get" value="${offer.get}"></label>
        <label>وصف المجاني <small>اختياري</small><input data-offer-field="getNoteAr" value="${escapeHtml(offer.getNoteAr)}" placeholder="مثال: بدون كوب"></label>
        <label class="wide">جملة العرض <small>اختياري، تتكوّن تلقائياً</small><input data-offer-field="dealAr" value="${escapeHtml(offer.dealAr)}" placeholder="${escapeHtml(coverOfferDealText({ ...offer, dealAr: "" }))}"></label>
        <p class="cover-offer-preview">${escapeHtml(coverOfferDealText(offer))}${offer.originalPrice > offer.price ? ` · <s>${offer.originalPrice.toFixed(3)}</s> ← <b>${offer.price.toFixed(3)} د.ك</b>` : offer.price ? ` · <b>${offer.price.toFixed(3)} د.ك</b>` : ""}</p>
      </div>
      <div class="cover-offer-actions">
        <label class="cover-offer-active"><input type="checkbox" data-offer-field="active" ${offer.active !== false ? "checked" : ""}> شغال</label>
        <button type="button" data-offer-move="-1" ${index ? "" : "disabled"} aria-label="لفوق">↑</button>
        <button type="button" data-offer-move="1" ${index < offers.length - 1 ? "" : "disabled"} aria-label="لتحت">↓</button>
        <button type="button" class="delete" data-offer-remove aria-label="حذف العرض">حذف</button>
      </div>
    </article>`;
  }).join("") : `<div class="empty">ما في عروض. الغلاف يشتغل عادي بالأقسام لين تضيف عرض.</div>`;
}
function syncCoverExtrasFields() {
  if (!coverDraft) return;
  const testers = coverDraft.audience === "testers";
  $("#coverTesters").checked = testers;
  $("#coverProductLayout").value = coverDraft.productLayout === "list" ? "list" : "grid";
  $("#coverGlow").checked = coverDraft.glow === true;
  $("#coverTestPhonesWrap").classList.toggle("hidden", !testers);
  $("#coverTestPhones").value = (coverDraft.testPhones || []).join("، ");
  $("#coverVideoStatus").textContent = coverDraft.video ? "الفيديو الحالي محفوظ" : "";
  $("#coverVideoLabel").textContent = coverDraft.video ? "تغيير الفيديو" : "اختيار فيديو";
  $("#coverVideoRemove").classList.toggle("hidden", !coverDraft.video);
  $("#coverInnerVideoStatus").textContent = coverDraft.innerVideo ? "الفيديو الحالي محفوظ" : "";
  $("#coverInnerVideoLabel").textContent = coverDraft.innerVideo ? "تغيير الفيديو" : "اختيار فيديو";
  $("#coverInnerVideoRemove").classList.toggle("hidden", !coverDraft.innerVideo);
  renderCoverOffersList();
}
function readTestPhones() {
  return [...new Set(String($("#coverTestPhones").value || "").replace(/[٠-٩]/g, d => AR_DIGITS_ADMIN.indexOf(d)).split(/[^\d]+/).map(phone => phone.slice(-8)).filter(phone => phone.length === 8))];
}

// صورة ثابتة من منتصف الفيديو (تطلع لحظة التحميل وكصورة الغلاف الاحتياطية).
async function coverVideoPoster(file, at = 0.15) {
  const url = URL.createObjectURL(file);
  try {
    const video = document.createElement("video");
    video.muted = true; video.playsInline = true; video.preload = "auto"; video.src = url;
    await new Promise((resolve, reject) => { video.onloadedmetadata = resolve; video.onerror = () => reject(new Error("تعذر قراءة الفيديو")); });
    video.currentTime = Math.min(Math.max(at > 0.5 ? 0 : 1, video.duration * at), Math.max(0, video.duration - 0.1));
    await new Promise(resolve => { video.onseeked = resolve; setTimeout(resolve, 4000); });
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 1600 / (video.videoWidth || 1600));
    canvas.width = Math.round((video.videoWidth || 1600) * scale); canvas.height = Math.round((video.videoHeight || 680) * scale);
    canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/webp", .84));
    if (!blob) throw new Error("تعذر تجهيز صورة الفيديو");
    return uploadPlatformAsset(`orderingPlatform/catalog/appearance/covers/${coverDraft.id}-poster-${Date.now()}.webp`, blob);
  } finally { URL.revokeObjectURL(url); }
}

(function mountCoverOffersAdmin() {
  const helpers = document.querySelector("#coverDialog .cover-helpers-field");
  if (!helpers) return;
  helpers.insertAdjacentHTML("beforebegin", coverOffersFieldsMarkup());

  const baseOpenCoverDialog = openCoverDialog;
  openCoverDialog = function (id = "") {
    baseOpenCoverDialog(id);
    Object.assign(coverDraft, coverExtras(coverDraft));
    $("#coverOfferProducts").innerHTML = products.filter(product => product.active !== false).map(product => `<option value="${escapeHtml(productLabel(product))}"></option>`).join("");
    $("#coverVideoInput").value = ""; $("#coverInnerVideoInput").value = "";
    syncCoverExtrasFields();
    renderCoverDialogPreview();
  };

  $("#coverTesters").addEventListener("change", event => {
    coverDraft.audience = event.target.checked ? "testers" : "all";
    if (event.target.checked && !(coverDraft.testPhones || []).length) coverDraft.testPhones = ["50203306"];
    syncCoverExtrasFields(); renderCoverDialogPreview();
  });
  $("#coverGlow").addEventListener("change", event => { coverDraft.glow = event.target.checked; });
  $("#coverProductLayout").addEventListener("change", event => { coverDraft.productLayout = event.target.value === "list" ? "list" : "grid"; });
  $("#coverTestPhones").addEventListener("change", () => { coverDraft.testPhones = readTestPhones(); syncCoverExtrasFields(); renderCoverDialogPreview(); });

  $("#coverVideoInput").addEventListener("change", async event => {
    const file = event.target.files?.[0];
    if (!file) return;
    const status = $("#coverVideoStatus");
    if (!/mp4$/i.test(file.type) && !/\.mp4$/i.test(file.name)) { status.textContent = "اختر فيديو بصيغة MP4"; return; }
    if (file.size > COVER_VIDEO_MAX_BYTES) { status.textContent = `حجم الفيديو ${(file.size / 1048576).toFixed(1)} ميجا. الحد 8 ميجا، اضغطه ثم ارفعه.`; return; }
    try {
      status.textContent = "جارٍ رفع الفيديو…";
      const video = await uploadPlatformAsset(`orderingPlatform/catalog/appearance/covers/${coverDraft.id}-video-${Date.now()}.mp4`, file);
      status.textContent = "جارٍ تجهيز صورة الفيديو…";
      const poster = await coverVideoPoster(file).catch(() => "");
      coverDraft.video = video;
      if (poster) { coverDraft.videoPoster = poster; if (!coverDraft.image) coverDraft.image = poster; }
      syncCoverExtrasFields();
      status.textContent = "تم رفع الفيديو";
      renderCoverDialogPreview();
    } catch (error) { status.textContent = error.message || "تعذر رفع الفيديو"; }
  });
  $("#coverInnerVideoInput").addEventListener("change", async event => {
    const file = event.target.files?.[0];
    if (!file) return;
    const status = $("#coverInnerVideoStatus");
    if (!/mp4$/i.test(file.type) && !/\.mp4$/i.test(file.name)) { status.textContent = "اختر فيديو بصيغة MP4"; return; }
    if (file.size > COVER_VIDEO_MAX_BYTES) { status.textContent = `حجم الفيديو ${(file.size / 1048576).toFixed(1)} ميجا. الحد 8 ميجا، اضغطه ثم ارفعه.`; return; }
    try {
      status.textContent = "جارٍ رفع الفيديو…";
      const video = await uploadPlatformAsset(`orderingPlatform/catalog/appearance/covers/${coverDraft.id}-inner-video-${Date.now()}.mp4`, file);
      // صورة آخر الفيديو (الشعار كامل) تطلع لحظة التحميل.
      const poster = await coverVideoPoster(file, 0.95).catch(() => "");
      coverDraft.innerVideo = video; coverDraft.innerVideoPoster = poster;
      syncCoverExtrasFields();
      status.textContent = "تم رفع الفيديو";
    } catch (error) { status.textContent = error.message || "تعذر رفع الفيديو"; }
  });
  $("#coverInnerVideoRemove").addEventListener("click", () => {
    if (!confirm("إزالة الفيديو داخل الغلاف؟ يرجع يظهر فيديو الغلاف نفسه.")) return;
    coverDraft.innerVideo = ""; coverDraft.innerVideoPoster = "";
    syncCoverExtrasFields();
  });
  $("#coverVideoRemove").addEventListener("click", () => {
    if (!confirm("إزالة فيديو الغلاف؟ يرجع الغلاف لصورته.")) return;
    coverDraft.video = ""; coverDraft.videoPoster = "";
    syncCoverExtrasFields(); renderCoverDialogPreview();
  });

  $("#coverOfferAdd").addEventListener("click", () => {
    coverDraft.offers = [...(coverDraft.offers || []), cleanCoverOffer({ buy: 1, get: 1 })];
    renderCoverOffersList();
    $("#coverOffersList .cover-offer-row:last-child input")?.focus();
  });
  const list = $("#coverOffersList");
  list.addEventListener("change", event => {
    const row = event.target.closest("[data-offer-index]"), field = event.target.dataset.offerField;
    if (!row || !field) return;
    const offer = coverDraft.offers[Number(row.dataset.offerIndex)];
    if (field === "product") {
      const product = productFromLabel(event.target.value);
      if (!product) { toast("اختر المنتج من القائمة"); return; }
      offer.productId = String(product.id);
      if (!offer.price && Number(product.price) > 0) offer.price = Number(product.price);
    } else if (field === "active") offer.active = event.target.checked;
    else if (["price", "originalPrice"].includes(field)) offer[field] = Math.max(0, Math.round((Number(event.target.value) || 0) * 1000) / 1000);
    else if (["buy", "get"].includes(field)) offer[field] = Math.min(99, Math.max(0, Math.round(Number(event.target.value) || 0)));
    else offer[field] = clean(event.target.value);
    renderCoverOffersList(); renderCoverDialogPreview();
  });
  list.addEventListener("click", event => {
    const row = event.target.closest("[data-offer-index]");
    if (!row) return;
    const index = Number(row.dataset.offerIndex);
    if (event.target.closest("[data-offer-remove]")) {
      if (!confirm("حذف هذا العرض؟")) return;
      coverDraft.offers.splice(index, 1);
    } else if (event.target.closest("[data-offer-move]")) {
      const target = index + Number(event.target.closest("[data-offer-move]").dataset.offerMove);
      if (target < 0 || target >= coverDraft.offers.length) return;
      [coverDraft.offers[index], coverDraft.offers[target]] = [coverDraft.offers[target], coverDraft.offers[index]];
    } else return;
    renderCoverOffersList(); renderCoverDialogPreview();
  });

  // يشتغل قبل حفظ covers-admin.js (capture): نتحقق من العروض ونكمّل الحقول.
  $("#coverForm").addEventListener("submit", event => {
    if (!coverDraft) return;
    coverDraft.testPhones = coverDraft.audience === "testers" ? readTestPhones() : coverDraft.testPhones || [];
    const offers = coverDraft.offers || [];
    const problem = offers.find(offer => !productById(offer.productId)) ? "في عرض بدون منتج، اختر المنتج من القائمة أو احذف العرض"
      : offers.find(offer => !(offer.price > 0)) ? "اكتب سعر العرض لكل عرض"
      : coverDraft.audience === "testers" && !coverDraft.testPhones.length ? "اكتب رقم تجربة واحد على الأقل"
      : offers.length && coverDraft.items.length ? "غلاف العروض ما يحتوي أقسام؛ طلّع الأقسام منه أول" : "";
    if (problem) { event.preventDefault(); event.stopImmediatePropagation(); toast(problem); return; }
    // غلاف فيديو: صورة الفيديو تكفي كصورة الغلاف.
    if (coverDraft.video && !coverDraft.image) coverDraft.image = coverDraft.videoPoster || "";
    if (coverDraft.video && coverImageMode() === "animated") $$("input[name='coverImageMode']").forEach(input => { input.checked = input.value === "photo"; });
  }, true);
})();
