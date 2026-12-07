const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const DRAFT_KEY = "figsOlivesStoreAdminDraftV2";
const DB_NAME = "figsOlivesStoreAssets";
const DB_STORE = "assets";
const ADMIN_EMAILS = new Set(["sultan.figsolives@gmail.com", "figsandolives.kw@gmail.com"]);
const API_BASE = "https://162-35-27-249.sslip.io/platform-api";
// جلسة الإدارة تنحفظ في localStorage (تبقى بين التبويبات وبعد إغلاق المتصفح) وتتجدد وهي مفتوحة.
// نسخة التدريب لها مفتاح منفصل عشان ما تختلط جلسة المتدرب بجلسة المدير في نفس المتصفح.
const adminSessionKey = (training = window.TRAINING_MODE) => training ? "figsTrainingSession" : "figsAdminSession";
function readStoredAdminToken() {
  try { return localStorage.getItem(adminSessionKey()) || sessionStorage.getItem("figsAdminSession") || ""; } catch { return ""; }
}
function storeAdminToken(token, training = window.TRAINING_MODE) {
  if (training === Boolean(window.TRAINING_MODE)) adminToken = token || "";
  try {
    if (token) localStorage.setItem(adminSessionKey(training), token); else localStorage.removeItem(adminSessionKey(training));
    sessionStorage.removeItem("figsAdminSession");
  } catch {}
}
function adminTokenClaims(token = adminToken) {
  try { return JSON.parse(atob(String(token).split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))) || {}; } catch { return {}; }
}
const adminTokenExpired = (token = adminToken) => !token || !(Number(adminTokenClaims(token).exp) * 1000 > Date.now() + 5000);
let adminToken = readStoredAdminToken();
// true بعد ما يدخل المدير وينفتح الكتالوج: من هني أي انتهاء للجلسة يفتح نافذة الدخول فوراً
// ويوقف الطلب لين يدخل، وبعدها يكمل نفس الطلب بالجلسة الجديدة (ما يضيع شي).
let adminSignedIn = false;
async function adminRequest(path, options = {}) {
  if (adminSignedIn && adminTokenExpired()) await requireAdminRelogin();
  const send = () => fetch(`${API_BASE}${path}`, { ...options, headers: { Accept: "application/json", ...(options.headers || {}), ...(adminToken ? { Authorization: `Bearer ${adminToken}` } : {}) } });
  let response = await send();
  if (response.status === 401 && adminSignedIn) { await requireAdminRelogin(); response = await send(); }
  if (response.status === 401) throw new Error("انتهت جلسة الإدارة؛ سجّل الدخول مرة أخرى");
  return response;
}
async function uploadPlatformAsset(path, blob) {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  const response = await adminRequest("/admin/assets", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path, data: btoa(binary) }) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.url) throw new Error(result.error || "تعذر رفع الصورة إلى الخادم");
  return result.url;
}
const DEFAULT_APPEARANCE = Object.freeze({
  heroImage: "",
  heroPositionX: 50,
  heroPositionY: 50,
  heroTextColor: "#18352a",
  badgeBackgroundColor: "#ffffff",
  badgeTextColor: "#18352a",
  heroTitle: "أكل صحي بطعم\nيستحق التكرار",
  heroBadges: ["مكونات طبيعية", "تحضير يومي", "دفع آمن"]
});

let categories = [];
let headings = [];
// الأغلفة: تنعرض في المنصة كصفحات مستقلة (?cover=). منطقها في covers-admin.js
let covers = [];
// الشريط المتحرك أعلى المنصة. منطقه في strip-admin.js
let qualityStrip = null;
let newArrivalsEnabled = true;
let precautionQuestions = []; // الأسئلة الاحترازية (precautions-admin.js)
let restaurantEnabled = true;
let products = [];
let deliveryAreas = [];
let appearance = { ...DEFAULT_APPEARANCE };
let catalogAppearances = { bakery: normalizeAppearance(), restaurant: normalizeAppearance() };
let siteCategories = [];
let siteProducts = [];
let customers = [];
let editingImages = [];
let pendingImageDeletes = new Set();
let openCategories = new Set();
let openHeadings = new Set();
let openSubheadings = new Set();
let selectedUnassignedProducts = new Set();
let editingHeadingId = "";
let editingSubheadings = [];
let toastTimer;
let syncTimer;
let catalogSave = Promise.resolve();
let currentAdmin = null;
let catalogRef = null;
let customersRef = null;
let visitorPresenceRef = null;
let visitorPresence = [];
let availabilityNotifications = [];
let advertisement = { enabled: false, image: "", size: "square", targetType: "product", productId: "", link: "" };
let productFilters = [];
let editingProductFilterId = "";
let filterProductSearch = "";
let pendingFilterSelections = new Map();
let filterStepProductId = "";
let filterStepIndex = 0;
let availabilityNotificationsRef = null;
let assignTargetCategoryId = "";
let pendingDeleteCategoryId = "";
let currentView = "catalog";
let salesSelectedProductId = "";
let salesInvoiceRecord = null;
let ignoreRemoteUntil = 0;
let productSearch = "";
let activeCatalogType = "bakery";
let toastPreparationMigrationComplete = false;
let breadSizeOptionsMigrationComplete = false;
let productOptionIdsIsolationMigrationComplete = false;
let catalogMergeOrderMigrationComplete = false;
const assetUrls = new Map();

function normalizeDeliveryAreas(value) {
  const source = Array.isArray(value) ? value : [];
  return source.map((area, index) => {
    const nameAr = clean(area.nameAr || area.name);
    const nameEn = clean(area.nameEn || area.nameEnglish || area.name) || nameAr;
    return {
      id: clean(area.id) || `area-${Date.now()}-${index}`,
      nameAr,
      nameEn,
      name: nameAr,
      price: Math.max(0, Number(area.price) || 0),
      // سعر التوصيل لفواتير المطعم؛ فارغ = نفس سعر المخبز.
      ...(area.restaurantPrice !== "" && area.restaurantPrice != null && Number.isFinite(Number(area.restaurantPrice)) && Number(area.restaurantPrice) >= 0 ? { restaurantPrice: Number(area.restaurantPrice) } : {}),
      order: Number(area.order) || index + 1
    };
  }).filter(area => area.nameAr).sort((a, b) => a.order - b.order)
    .map((area, index) => ({ ...area, order: index + 1 }));
}

function toast(message) {
  const element = $("#toast");
  element.textContent = message;
  element.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => element.classList.remove("show"), 2200);
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function clean(value) {
  return String(value || "").trim();
}

function catalogTypeOf(entry) {
  return entry?.catalogType === "restaurant" ? "restaurant" : "bakery";
}

// Bakery and restaurant categories are managed in one list; restaurant ones are
// marked in red. activeCatalogType now only selects which storefront look is edited.
function scopedCategories() {
  return categories;
}

function normalizeEnglishDigits(value) {
  return String(value ?? "").replace(/[٠-٩]/g, digit => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit))).replace(/[۰-۹]/g, digit => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit))).replace(/\D/g, "");
}

function normalizePreparation(value) {
  const first = Math.max(1, Math.min(999, Number(normalizeEnglishDigits(value?.first)) || 2));
  const unit = value?.unit === "day" ? "day" : "hour";
  const hasSecond = value?.hasSecond === true && Number(normalizeEnglishDigits(value?.second)) > 0;
  return { first, unit, hasSecond, second: hasSecond ? Math.min(999, Number(normalizeEnglishDigits(value.second))) : null, secondUnit: value?.secondUnit === "day" ? "day" : unit };
}

function isToastProduct(product) {
  const category = categories.find(item => item.id === product.category);
  return [product.category, category?.nameAr, category?.nameEn, product.name, product.nameEn]
    .filter(Boolean).join(" ").toLocaleLowerCase().includes("toast") || String(product.name || "").includes("توست");
}

function setToastPreparation() {
  products.filter(isToastProduct).forEach(product => {
    product.preparation = { first: 1, unit: "day", hasSecond: true, second: 2, secondUnit: "day" };
  });
}

function setBreadSizeOptions() {
  const targets = ["خبز القمح الكامل السادة", "خبز الشعير الكامل السادة", "خبز الشوفان بحبة البركة", "خبز الشوفان الكامل السادة", "خبز التين والزيتون", "خبز الكركم", "خبز الشمندر", "خبز الخضار", "خبز الحبوب العشرة"];
  const sizes = [
    { id: "regular", nameAr: "الحجم العادي (٣ حبات)", nameEn: "Regular size (3 pieces)", price: 1, preparation: { first: 2, unit: "hour" } },
    { id: "small", nameAr: "الحجم الصغير (١٢ حبة)", nameEn: "Small size (12 pieces)", price: 4, preparation: { first: 1, unit: "day" } },
    { id: "mini", nameAr: "الحجم الميني (١٢ حبة)", nameEn: "Mini size (12 pieces)", price: 3, preparation: { first: 1, unit: "day" } },
    { id: "bite", nameAr: "حجم اللقمة (١٢ حبة)", nameEn: "Bite size (12 pieces)", price: 2, preparation: { first: 1, unit: "day" } }
  ];
  products.filter(product => targets.some(name => product.name.includes(name))).forEach(product => {
    product.name = product.name.replace(/\s*\(?\s*[٣3]\s*(?:حبات|حبة|خبزات)\s*\)?/g, "").replace(/\s*-\s*$/g, "").trim();
    product.nameEn = product.nameEn.replace(/\s*\(?\s*3\s*(?:pieces|pcs)\s*\)?/ig, "").replace(/\s*-\s*$/g, "").trim();
    product.price = 0;
    product.options = { enabled: true, required: true, multiple: false, priceBased: true, items: sizes.map(size => ({ ...size, preparation: normalizePreparation(size.preparation) })) };
  });
}

function normalizeProductOptions(value) {
  if (!value || typeof value !== "object") return null;
  // Selection flows have their own multi-step schema.  They must survive
  // catalog saves even though they intentionally do not use `options.items`.
  if (value.selectionFlow?.enabled === true && Array.isArray(value.selectionFlow.steps)) {
    return { enabled: true, selectionFlow: clone(value.selectionFlow) };
  }
  const nestedEnabled = value.nestedEnabled === true;
  const thirdLevelEnabled = nestedEnabled && value.thirdLevelEnabled === true;
  const priceBased = value.priceBased === true || nestedEnabled;
  const items = (Array.isArray(value.items) ? value.items : []).map((item, index) => ({
    id: clean(item.id) || `option-${index + 1}`,
    nameAr: clean(item.nameAr || item.name),
    nameEn: clean(item.nameEn || item.nameAr || item.name),
    price: priceBased ? Math.max(0, Number(item.price) || 0) : 0,
    originalPrice: priceBased ? Math.max(0, Number(item.originalPrice) || 0) : 0,
    preparation: item.preparation ? normalizePreparation(item.preparation) : null,
    image: clean(item.image),
    minimumOrder: value.minimumPerOptionEnabled === true ? normalizeMinimumOrder(item.minimumOrder) : null,
    subOptions: (Array.isArray(item.subOptions) ? item.subOptions : []).map((subOption, subIndex) => ({
      id: clean(subOption.id) || `sub-option-${index + 1}-${subIndex + 1}`,
      nameAr: clean(subOption.nameAr || subOption.name),
      nameEn: clean(subOption.nameEn || subOption.nameAr || subOption.name),
      price: Math.max(0, Number(subOption.price) || 0),
      subOptions: (Array.isArray(subOption.subOptions) ? subOption.subOptions : []).map((thirdOption, thirdIndex) => ({
        id: clean(thirdOption.id) || `third-option-${index + 1}-${subIndex + 1}-${thirdIndex + 1}`,
        nameAr: clean(thirdOption.nameAr || thirdOption.name),
        nameEn: clean(thirdOption.nameEn || thirdOption.nameAr || thirdOption.name),
        price: Math.max(0, Number(thirdOption.price) || 0)
      })).filter(thirdOption => thirdOption.nameAr && thirdOption.nameEn)
    })).filter(subOption => subOption.nameAr && subOption.nameEn)
  })).filter(item => item.nameAr && item.nameEn);
  const multiple = value.multiple === true;
  const stages = thirdLevelEnabled ? 3 : nestedEnabled ? 2 : 1;
  const multipleStep = Math.min(stages, Math.max(1, Number(value.multipleStep) || 1));
  const quantityStep = Math.min(stages, Math.max(1, Number(value.quantityStep) || 1));
  return value.enabled !== false && items.length ? { enabled: true, required: nestedEnabled || value.required === true, multiple, multipleStep, maxSelections: multiple ? Math.max(1, Number(value.maxSelections) || items.length) : 1, titleAr: clean(value.titleAr), titleEn: clean(value.titleEn), priceBased, preparationEnabled: value.preparationEnabled === true, imagesEnabled: value.imagesEnabled === true, nestedEnabled, thirdLevelEnabled, minimumPerOptionEnabled: value.minimumPerOptionEnabled === true, optionQuantityEnabled: value.optionQuantityEnabled === true, detailsLine: value.detailsLine === true, quantityStep, items } : null;
}

const minimumOrderUnits = new Set(["dozen", "piece", "bowl", "bag", "kilo", "bottle"]);
function normalizeMinimumOrder(value) {
  if (!value || value.enabled === false) return null;
  const quantity = Math.max(1, Math.min(99, Math.floor(Number(value.quantity) || 1)));
  const unit = minimumOrderUnits.has(value.unit) ? value.unit : "piece";
  return { enabled: true, quantity, unit };
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[character]));
}

function validHexColor(value, fallback) {
  return /^#[0-9a-f]{6}$/i.test(String(value || "")) ? String(value).toLowerCase() : fallback;
}

function validPercent(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(100, Math.max(0, number)) : fallback;
}

function validAppearanceText(value, fallback, maxLength) {
  const text = String(value ?? "").trim().slice(0, maxLength);
  return text || fallback;
}

function normalizeAppearance(value = {}) {
  let heroImage = "";
  try {
    const candidate = new URL(String(value.heroImage || ""));
    if (candidate.protocol === "https:") heroImage = candidate.href;
  } catch {
    heroImage = "";
  }
  return {
    heroImage,
    heroPositionX: validPercent(value.heroPositionX, DEFAULT_APPEARANCE.heroPositionX),
    heroPositionY: validPercent(value.heroPositionY, DEFAULT_APPEARANCE.heroPositionY),
    heroTextColor: validHexColor(value.heroTextColor, DEFAULT_APPEARANCE.heroTextColor),
    badgeBackgroundColor: validHexColor(value.badgeBackgroundColor, DEFAULT_APPEARANCE.badgeBackgroundColor),
    badgeTextColor: validHexColor(value.badgeTextColor, DEFAULT_APPEARANCE.badgeTextColor),
    heroTitle: validAppearanceText(value.heroTitle, DEFAULT_APPEARANCE.heroTitle, 120),
    heroBadges: DEFAULT_APPEARANCE.heroBadges.map((fallback, index) => validAppearanceText(value.heroBadges?.[index], fallback, 45))
  };
}

function normalizeCatalogAppearances(value = {}) {
  const catalogs = value?.catalogs;
  if (catalogs && typeof catalogs === "object") {
    return { bakery: normalizeAppearance(catalogs.bakery), restaurant: normalizeAppearance(catalogs.restaurant) };
  }
  // Existing shared settings become the starting point for both catalogues.
  const legacy = normalizeAppearance(value);
  return { bakery: { ...legacy, heroBadges: [...legacy.heroBadges] }, restaurant: { ...legacy, heroBadges: [...legacy.heroBadges] } };
}

function catalogAppearancePayload() {
  return {
    catalogs: {
      bakery: normalizeAppearance(catalogAppearances.bakery),
      restaurant: normalizeAppearance(catalogAppearances.restaurant)
    }
  };
}

function normalizeAdvertisement(value = {}) {
  const targetType = value.targetType === "link" ? "link" : "product";
  return { enabled: value.enabled === true, image: clean(value.image), size: ["square", "portrait", "landscape"].includes(value.size) ? value.size : "square", targetType, productId: clean(value.productId), link: clean(value.link) };
}

// إيقاف الإعلان إجراء فوري؛ لا ننتظر زر الحفظ كي لا يعود الإعلان عند تحديث الصفحة.
async function disableAdvertisementImmediately() {
  advertisement = { ...normalizeAdvertisement(advertisement), enabled: false };
  try { await saveToالخادم(); $("#saveState").textContent = "تم إيقاف الإعلان وحفظه"; }
  catch (error) { toast(error.message || "تعذر حفظ إيقاف الإعلان"); }
}
function setCloudStatus(message, type = "") {
  const arrivalsStatus = $("#newArrivalsStatus");
  if (arrivalsStatus) arrivalsStatus.textContent = message;
  const status = $("#cloudStatus");
  if (!status) return;
  status.classList.toggle("connected", type === "connected");
  status.classList.toggle("error", type === "error");
  const label = $("span", status);
  if (label) label.textContent = message;
}

function normalizeData() {
  categories = categories
    .map((category, index) => ({
      id: clean(category.id) || `category-${Date.now()}-${index}`,
      nameAr: clean(category.nameAr || category.name) || "قسم جديد",
      nameEn: clean(category.nameEn || category.id) || "New category",
      catalogType: catalogTypeOf(category),
      // نسخة المطعم من قسم مخبز (restaurant-twins.js).
      ...(clean(category.twinOf) ? { twinOf: clean(category.twinOf) } : {}),
      active: category.active !== false,
      sectionImage: clean(category.sectionImage),
      ...(["grid", "list"].includes(category.productLayout) ? { productLayout: category.productLayout } : {}),
      order: Number(category.order) || index + 1
    }))
    .sort((a, b) => Number(a.order) - Number(b.order))
    .map((category, index) => ({ ...category, order: index + 1 }));

  products = products.map((product, index) => {
    const images = (Array.isArray(product.images) ? product.images : [product.image]).filter(Boolean);
    return {
      ...product,
      id: String(product.id || `P${Date.now()}${index}`),
      name: clean(product.name),
      nameEn: clean(product.nameEn),
      badgeAr: clean(product.badgeAr),
      badgeEn: clean(product.badgeEn),
      description: clean(product.description),
      descriptionEn: clean(product.descriptionEn),
      category: clean(product.category),
      catalogType: catalogTypeOf(product),
      active: product.active !== false,
      availability: { status: ["sold_out", "unavailable"].includes(product.availability?.status) ? product.availability.status : "available", cycleId: String(product.availability?.cycleId || "") },
      price: Number(product.price) || 0,
      originalPrice: Number(product.originalPrice) > 0 ? Number(product.originalPrice) : 0,
      inventory: { enabled: product.inventory?.enabled === true, quantity: Math.max(0, Math.floor(Number(product.inventory?.quantity) || 0)) },
      images,
      image: images[0] || "",
      options: normalizeProductOptions(product.options),
      preparation: normalizePreparation(product.preparation),
      order: Number(product.order) || index + 1
    };
  });
  // The server decides whether an order is a restaurant order from the products'
  // catalogType, so every product always follows the type of its category.
  const categoryTypes = new Map(categories.map(category => [category.id, category.catalogType]));
  products.forEach(product => { if (categoryTypes.has(product.category)) product.catalogType = categoryTypes.get(product.category); });
  categories.forEach((category) => normalizeProductOrder(category.id));
  normalizeProductOrder("");
  productFilters = (Array.isArray(productFilters) ? productFilters : []).map((filter, index) => ({
    id: clean(filter.id) || `filter-${Date.now()}-${index}`,
    nameAr: clean(filter.nameAr || filter.name) || "فلتر جديد",
    nameEn: clean(filter.nameEn) || clean(filter.nameAr || filter.name) || "New filter",
    products: (Array.isArray(filter.products) ? filter.products : []).map(entry => ({
      productId: String(entry?.productId || entry?.id || entry || ""),
      firstStepId: clean(entry?.firstStepId),
      optionIds: [...new Set(Array.isArray(entry?.optionIds) ? entry.optionIds.map(String) : [])],
      steps: (Array.isArray(entry?.steps) ? entry.steps : []).map(step => ({ stepId: String(step?.stepId || step?.id || ""), optionIds: [...new Set(Array.isArray(step?.optionIds) ? step.optionIds.map(String) : [])] })).filter(step => step.stepId)
    })).filter(entry => products.some(product => String(product.id) === entry.productId)),
    order: Number(filter.order) || index + 1
  })).sort((a, b) => a.order - b.order).map((filter, index) => ({ ...filter, order: index + 1 }));
}

// Older copied products can have identical option IDs. IDs are used by the
// storefront's selection state, so they must be unique per product.
function isolateProductOptionIds() {
  let changedProducts = 0;
  products.forEach(product => {
    const items = product?.options?.items;
    if (!Array.isArray(items) || !items.length) return;
    const token = String(product.id).replace(/[^a-zA-Z0-9_-]/g, "-");
    let changed = false;
    items.forEach((option, optionIndex) => {
      if (!option || typeof option !== "object") return;
      const optionId = `option-${token}-${optionIndex + 1}`;
      if (option.id !== optionId) { option.id = optionId; changed = true; }
      (Array.isArray(option.subOptions) ? option.subOptions : []).forEach((subOption, subIndex) => {
        if (!subOption || typeof subOption !== "object") return;
        const subOptionId = `sub-option-${token}-${optionIndex + 1}-${subIndex + 1}`;
        if (subOption.id !== subOptionId) { subOption.id = subOptionId; changed = true; }
        (Array.isArray(subOption.subOptions) ? subOption.subOptions : []).forEach((thirdOption, thirdIndex) => {
          if (!thirdOption || typeof thirdOption !== "object") return;
          const thirdOptionId = `third-option-${token}-${optionIndex + 1}-${subIndex + 1}-${thirdIndex + 1}`;
          if (thirdOption.id !== thirdOptionId) { thirdOption.id = thirdOptionId; changed = true; }
        });
      });
    });
    if (changed) changedProducts++;
  });
  return changedProducts;
}

function normalizeProductOrder(categoryId) {
  products
    .filter((product) => product.category === categoryId)
    .sort((a, b) => Number(a.order) - Number(b.order))
    .forEach((product, index) => {
      product.order = index + 1;
    });
}

async function fetchFirst(paths) {
  for (const path of paths) {
    try {
      const response = await fetch(path, { cache: "no-store" });
      if (response.ok) return await response.json();
    } catch {
      // Try the next path. This supports both the workspace and GitHub layouts.
    }
  }
  throw new Error("تعذر تحميل ملف البيانات");
}

function openAssetDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(DB_STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function putAsset(path, blob) {
  const database = await openAssetDatabase();
  await new Promise((resolve, reject) => {
    const transaction = database.transaction(DB_STORE, "readwrite");
    transaction.objectStore(DB_STORE).put(blob, path);
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error);
  });
  database.close();
}

async function getAsset(path) {
  const database = await openAssetDatabase();
  const result = await new Promise((resolve, reject) => {
    const request = database.transaction(DB_STORE).objectStore(DB_STORE).get(path);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  database.close();
  return result;
}

async function clearAssets() {
  const database = await openAssetDatabase();
  await new Promise((resolve, reject) => {
    const transaction = database.transaction(DB_STORE, "readwrite");
    transaction.objectStore(DB_STORE).clear();
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error);
  });
  database.close();
}

async function resolveAsset(path) {
  if (!path?.startsWith("product-images/")) return path || "";
  if (assetUrls.has(path)) return assetUrls.get(path);
  const blob = await getAsset(path).catch(() => null);
  if (!blob) return path;
  const url = URL.createObjectURL(blob);
  assetUrls.set(path, url);
  return url;
}

async function loadFallbackData() {
  const [productsData, categoriesData, areasData] = await Promise.all([
    fetchFirst(["../products.json", "../منصة الطلبات/products.json", "products.json"]),
    fetchFirst(["../categories.json", "../منصة الطلبات/categories.json", "categories.json"]),
    fetchFirst(["../منصة الطلبات/delivery-areas.json", "delivery-areas.json"])
  ]);
  siteProducts = productsData;
  siteCategories = categoriesData;
  deliveryAreas = normalizeDeliveryAreas(areasData);
}

let catalogBaseVersion = null;
let catalogConflict = false;
function applyRemoteCatalog(catalog) {
  catalogBaseVersion = catalog?.version ?? null;
  catalogConflict = false;
  products = Array.isArray(catalog?.products) ? catalog.products : [];
  categories = Array.isArray(catalog?.categories) ? catalog.categories : [];
  headings = Array.isArray(catalog?.headings) ? catalog.headings : [];
  covers = typeof normalizeAdminCovers === "function" ? normalizeAdminCovers(catalog?.covers) : (Array.isArray(catalog?.covers) ? catalog.covers : []);
  qualityStrip = catalog?.qualityStrip && typeof catalog.qualityStrip === "object" ? catalog.qualityStrip : null;
  newArrivalsEnabled = catalog?.newArrivalsEnabled !== false;
  precautionQuestions = typeof normalizePrecautionQuestions === "function" ? normalizePrecautionQuestions(catalog?.precautionQuestions) : (Array.isArray(catalog?.precautionQuestions) ? catalog.precautionQuestions : []);
  if (typeof renderStripSettings === "function") renderStripSettings();
  restaurantEnabled = catalog?.restaurantEnabled !== false;
  $("#restaurantEnabled").checked = restaurantEnabled;
  $("#restaurantEnabledLabel").textContent = restaurantEnabled ? "مفعّل" : "مغلق";
  deliveryAreas = normalizeDeliveryAreas(catalog?.deliveryAreas);
  catalogAppearances = normalizeCatalogAppearances(catalog?.appearance);
  advertisement = normalizeAdvertisement(catalog?.advertisement);
  productFilters = Array.isArray(catalog?.productFilters) ? catalog.productFilters : [];
  appearance = catalogAppearances[activeCatalogType];
  siteProducts = clone(products);
  siteCategories = clone(categories);
  normalizeData();
  render();
  renderDeliveryAreas();
  renderAppearanceSettings();
}

// One-time move after merging the two lists: the bakery categories (and their
// headings) keep their order at the top and the restaurant categories follow
// them. Headings get the order of the category after them, so they keep their
// place when normalizeData renumbers the categories 1..N.
function migrateMergedCatalogOrder() {
  const byOrder = (a, b) => Number(a.item.order) - Number(b.item.order) || (a.kind === "heading" ? -1 : 1);
  const entries = [...categories.map(item => ({ kind: "category", item })), ...headings.map(item => ({ kind: "heading", item }))];
  const ordered = [
    ...entries.filter(entry => catalogTypeOf(entry.item) === "bakery").sort(byOrder),
    ...entries.filter(entry => catalogTypeOf(entry.item) === "restaurant").sort(byOrder)
  ];
  let categoryOrder = 0;
  ordered.forEach(entry => { entry.item.order = entry.kind === "category" ? ++categoryOrder : categoryOrder + 1; });
  catalogMergeOrderMigrationComplete = true;
  render();
  markDirty("تم ترتيب أقسام المخبز أولاً ثم أقسام المطعم — جارٍ الحفظ");
}

// الحفظ يرسل الكتالوج كله، فما نسمح فيه إلا بعد ما ينزل الكتالوج الحقيقي من الخادم.
let catalogLoaded = false;
function isValidRemoteCatalog(catalog) {
  return Boolean(catalog && typeof catalog === "object" && Array.isArray(catalog.products) && Array.isArray(catalog.categories) && Array.isArray(catalog.headings));
}

async function loadData() {
  if (!currentAdmin) throw new Error("سجّل الدخول بحساب الإدارة أولاً");
  catalogLoaded = false;
  const response = await adminRequest("/admin/catalog");
  const remoteCatalog = await response.json().catch(() => null);
  if (!response.ok) throw new Error(remoteCatalog?.error || "تعذر تحميل الكتالوج");
  // لو وصل الكتالوج ناقص (نت ضعيف) لا نعرض صفحة فاضية ولا نحفظها فوق المنتجات.
  if (!isValidRemoteCatalog(remoteCatalog)) throw new Error("ما وصل الكتالوج كامل من الخادم؛ حدّث الصفحة");
  applyRemoteCatalog(remoteCatalog);
  applyCatalogFlags(remoteCatalog);
  catalogBasePayload = buildCatalogPayload();
  catalogLoaded = true;
  $("#saveState").textContent = "تم تحميل آخر نسخة من الخادم";
  restoreCatalogDraft(remoteCatalog);
  if (!catalogMergeOrderMigrationComplete) migrateMergedCatalogOrder();
  loadCustomers();
  loadVisitorPresence();
  loadAvailabilityNotifications();
}

// تعديلات ما وصلت الخادم (انقطعت الجلسة أو انعادت الصفحة): نرجعها فوق آخر نسخة ونحفظها.
function restoreCatalogDraft(remoteCatalog) {
  const draft = readCatalogDraft();
  const count = catalogChangeCount(draft?.changes);
  if (!count) { clearCatalogDraft(); return; }
  const when = new Date(draft.savedAt || Date.now()).toLocaleString("ar-KW", { dateStyle: "medium", timeStyle: "short" });
  if (!confirm(`عندك تعديلات ما انحفظت في الخادم (آخر تعديل: ${when}).\n\nموافق = ترجع التعديلات وتنحفظ الحين.\nإلغاء = تنمسح التعديلات وتبقى آخر نسخة من الخادم.`)) {
    try { localStorage.setItem(`${catalogDraftKey()}:discarded`, JSON.stringify(draft)); } catch {}
    clearCatalogDraft();
    return;
  }
  applyChangesOnRemote(remoteCatalog, draft.changes);
  markDirty("جارٍ حفظ تعديلاتك المسترجعة…");
  toast("رجعت تعديلاتك — جارٍ حفظها");
}

// «الزوار الآن» صارت لوحة مباشرة في live-visitors.js (تقرا من الخادم كل 5 ثواني).
function renderLiveVisitors() {
  window.LiveVisitors?.render();
}

function loadVisitorPresence() {
  window.LiveVisitors?.start();
}

// العملاء وطلباتهم من الخادم (/admin/customers). تنعاد كل ما تنفتح صفحة العملاء إذا صار لها أكثر من دقيقة.
let customersLoadedAt = 0;
let customersLoading = null;
function loadCustomers({ force = false } = {}) {
  if (customersLoading) return customersLoading;
  if (!force && customersLoadedAt && Date.now() - customersLoadedAt < 60000) return Promise.resolve();
  if (!customers.length && $("#customerList")) $("#customerList").innerHTML = `<div class="empty customer-empty">يجيب العملاء من الخادم…</div>`;
  customersLoading = adminRequest("/admin/customers")
    .then(async response => {
      if (!response.ok) throw new Error(`تعذر جلب العملاء (${response.status})`);
      const list = await response.json();
      customers = Array.isArray(list) ? list : [];
      customersLoadedAt = Date.now();
    })
    .catch(error => {
      if ($("#customerList")) $("#customerList").innerHTML = `<div class="empty customer-empty">${escapeHtml(error.message || "تعذر جلب العملاء")}. حدّث الصفحة وجرّب مرة ثانية.</div>`;
      throw error;
    })
    .then(() => { renderCustomers(); renderProductSales(); })
    .catch(() => undefined)
    .finally(() => { customersLoading = null; });
  return customersLoading;
}

function categoryProducts(categoryId) {
  return products
    .filter((product) => product.category === categoryId)
    .sort((a, b) => Number(a.order) - Number(b.order));
}

function unassignedProducts() {
  const categoryIds = new Set(categories.map(category => category.id));
  return products
    .filter(product => !product.category || !categoryIds.has(product.category))
    .sort((a, b) => Number(a.order) - Number(b.order));
}

function toggleButton(kind, id, active) {
  const label = active ? "مفعّل" : "غير مفعّل";
  return `<button type="button" class="status-toggle ${active ? "active" : ""}" data-toggle-${kind}="${escapeHtml(id)}" aria-pressed="${active}" title="تغيير حالة الظهور"><i></i><span>${label}</span></button>`;
}

function availabilityButtons(product) {
  const status = product.availability?.status || "available";
  const enabled = status !== "available";
  return `<span class="availability-actions">${enabled ? `<select data-availability-select="${escapeHtml(product.id)}" aria-label="حالة النفاد"><option value="sold_out" ${status === "sold_out" ? "selected" : ""}>نفذت الكمية</option><option value="unavailable" ${status === "unavailable" ? "selected" : ""}>غير متوفر</option></select>` : ""}<button type="button" class="status-toggle ${enabled ? "active" : ""}" data-toggle-availability="${escapeHtml(product.id)}" aria-pressed="${enabled}" title="تفعيل أو إيقاف حالة نفاد المنتج"><i></i><span>نفاد الكمية</span></button></span>`;
}

function newArrivalToggle(product) {
  return `<button type="button" class="status-toggle ${product.isNew === true ? "active" : ""}" data-toggle-new-arrival="${escapeHtml(product.id)}" aria-pressed="${product.isNew === true}"><i></i><span>جديد</span></button>`;
}

function orderedNewArrivals() {
  return products.filter(product => product.isNew === true)
    .sort((a, b) => (Number(a.newOrder) || Infinity) - (Number(b.newOrder) || Infinity));
}

function renderNewArrivalsAdmin() {
  const items = orderedNewArrivals();
  const visibleSections = new Set(categories.filter(category => category.active
    && (restaurantEnabled || catalogTypeOf(category) !== "restaurant")).map(category => category.id));
  $("#newArrivalsEmpty").classList.toggle("hidden", Boolean(items.length));
  $("#newArrivalsList").innerHTML = items.map((product, index) => {
    const id = escapeHtml(product.id);
    const image = imageSource(product);
    const visible = product.active && visibleSections.has(product.category);
    return `<li data-new-arrival-id="${id}">
      ${image ? `<img src="${escapeHtml(image)}" alt="" loading="lazy">` : ""}
      <div class="new-arrival-name"><strong>${escapeHtml(product.name || product.nameEn || product.id)}</strong>${visible ? "" : "<small>مخفي في المتجر</small>"}</div>
      <div class="new-arrival-actions">
        <button type="button" data-new-arrival-move="up" aria-label="تحريك للأعلى" ${index === 0 ? "disabled" : ""}>↑</button>
        <button type="button" data-new-arrival-move="down" aria-label="تحريك للأسفل" ${index === items.length - 1 ? "disabled" : ""}>↓</button>
        <button type="button" class="delete" data-toggle-new-arrival="${id}">إلغاء «جديد»</button>
      </div>
    </li>`;
  }).join("");
  hydrateRenderedImages();
}

function changeNewArrivals(items) {
  items.forEach((product, index) => { product.newOrder = index + 1; });
  markDirty();
  render();
  if ($("#assignProductsDialog").open) renderUnassignedProducts();
  if ($("#newArrivalsDialog").open) renderNewArrivalsAdmin();
}

$("#newArrivalsPage")?.addEventListener("click", () => {
  if (!catalogLoaded || !adminToken) return;
  renderNewArrivalsAdmin();
  $("#newArrivalsEnabled").checked = newArrivalsEnabled;
  $("#newArrivalsDialog").showModal();
});
// إخفاء أو إظهار شريط «جديدنا» كله في المتجر (المنتجات تبقى معلّمة «جديد»).
$("#newArrivalsEnabled")?.addEventListener("change", event => {
  newArrivalsEnabled = event.target.checked;
  markDirty(newArrivalsEnabled ? "جارٍ إظهار شريط «جديدنا»…" : "جارٍ إخفاء شريط «جديدنا»…");
});

document.addEventListener("click", event => {
  const toggle = event.target.closest("[data-toggle-new-arrival]");
  const move = event.target.closest("[data-new-arrival-move]");
  if ((!toggle && !move) || !catalogLoaded || !adminToken) return;
  const items = orderedNewArrivals();
  const id = toggle?.dataset.toggleNewArrival || move.closest("[data-new-arrival-id]").dataset.newArrivalId;
  const product = products.find(item => item.id === id);
  if (!product) return;
  if (toggle) {
    const enabling = product.isNew !== true;
    product.isNew = enabling;
    if (enabling) items.push(product);
    else delete product.newOrder;
    changeNewArrivals(items.filter(item => item.isNew === true));
    const list = $("#newArrivalsList");
    if ($("#newArrivalsDialog").open) {
      const nextRow = list.children[Math.min(items.indexOf(product), list.children.length - 1)];
      (nextRow?.querySelector("[data-toggle-new-arrival]") || $("#newArrivalsDialog .icon-btn")).focus();
    } else {
      const container = $("#assignProductsDialog").open ? $("#unassignedProductList") : $("#categoryList");
      [...container.querySelectorAll("[data-toggle-new-arrival]")].find(button => button.dataset.toggleNewArrival === id)?.focus({ preventScroll: true });
    }
    return;
  }
  const index = items.indexOf(product);
  const direction = move.dataset.newArrivalMove;
  const next = index + (direction === "up" ? -1 : 1);
  if (index < 0 || next < 0 || next >= items.length) return;
  [items[index], items[next]] = [items[next], items[index]];
  changeNewArrivals(items);
  const row = $("#newArrivalsList").children[next];
  (row.querySelector(`[data-new-arrival-move="${direction}"]:enabled`) || row.querySelector("[data-new-arrival-move]:enabled")).focus();
});

function imageSource(product) {
  const source = product.images?.[0] || product.image || "";
  return assetUrls.get(source) || source;
}

function productMatchesSearch(product) {
  const query = productSearch.trim().toLocaleLowerCase();
  if (!query) return true;
  return [product.name, product.nameEn, product.description, product.descriptionEn]
    .filter(Boolean).join(" ").toLocaleLowerCase().includes(query);
}

function render() {
  normalizeData();
  deliveryAreas = normalizeDeliveryAreas(deliveryAreas);
  const currentCategories = scopedCategories();
  const currentCategoryIds = new Set(currentCategories.map(category => category.id));
  $("#categoryCount").textContent = currentCategories.length;
  $("#productCount").textContent = products.filter(product => currentCategoryIds.has(product.category)).length;
  const hasSearch = Boolean(productSearch.trim());
  const currentHeadings = headings.slice().sort((a, b) => Number(a.order) - Number(b.order)).filter(item => typeof coverEntryVisible !== "function" || coverEntryVisible("heading", item.id));
  const linkedCategoryIds = new Set(headings.flatMap(item => [...(item.categoryIds || []), ...(item.subheadings || []).flatMap(group => group.categoryIds || [])]));
  const categoryCardMarkup = (category, treeContext = null) => {
    const list = categoryProducts(category.id).filter(productMatchesSearch);
    if (hasSearch && list.length) openCategories.add(category.id);
    if (hasSearch && !list.length) return "";
    const treeData = treeContext ? ` data-tree-heading-id="${escapeHtml(treeContext.headingId)}" data-tree-group-index="${treeContext.groupIndex}"` : "";
    const order = treeContext ? "" : ` style="order:${category.active ? (Number(category.order) || 0) : 100000 + (Number(category.order) || 0)}"`;
    const restaurantCategory = catalogTypeOf(category) === "restaurant";
    return `<article class="category-card ${treeContext ? "nested-category-card" : ""} ${restaurantCategory ? "restaurant-category" : ""} ${openCategories.has(category.id) ? "open" : ""} ${category.active ? "" : "inactive"}" data-category-id="${escapeHtml(category.id)}"${treeData}${order}><div class="category-head"><span class="drag-handle" data-drag-kind="category" data-drag-id="${escapeHtml(category.id)}" title="اسحب لتغيير الترتيب">⠿</span><div class="category-copy"><strong>${escapeHtml(category.nameAr)}${restaurantCategory ? ` <span class="catalog-type-badge">مطعم</span>` : ""}</strong><small>${escapeHtml(category.nameEn)}</small></div><span class="count-badge">${list.length} منتج</span><div class="category-actions">${toggleButton("category", category.id, category.active)}<button data-add-product="${escapeHtml(category.id)}">إضافة منتج</button><button data-duplicate-category="${escapeHtml(category.id)}">نسخ</button><button data-edit-category="${escapeHtml(category.id)}">تعديل</button><button class="delete" data-delete-category="${escapeHtml(category.id)}">حذف</button></div><span class="chevron">⌄</span></div><div class="products">${list.length ? list.map(product => `<div class="product-row ${product.active ? "" : "inactive"}" data-product-id="${escapeHtml(product.id)}" data-category-id="${escapeHtml(category.id)}"><span class="drag-handle" data-drag-kind="product" data-drag-id="${escapeHtml(product.id)}" data-drag-category="${escapeHtml(category.id)}" title="اسحب لتغيير الترتيب">⠿</span><div class="product-main"><img src="${escapeHtml(imageSource(product))}" alt="" loading="lazy"><div class="product-copy"><strong>${escapeHtml(product.name || "منتج بلا اسم")}</strong><small>${escapeHtml(product.nameEn || "No English name")}</small></div></div><span class="price">${Number(product.price).toFixed(3)} د.ك</span>${product.inventory?.enabled ? `<span class="count-badge">المخزون: ${Number(product.inventory.quantity || 0)}</span>` : ""}<div class="product-actions">${toggleButton("product", product.id, product.active)}${availabilityButtons(product)}${newArrivalToggle(product)}<button data-duplicate-product="${escapeHtml(product.id)}">تكرار</button><button data-edit-product="${escapeHtml(product.id)}">تعديل</button><button class="remove-from-category" data-remove-product-category="${escapeHtml(product.id)}" title="إزالة المنتج من القسم فقط">−</button><button class="delete" data-delete-product="${escapeHtml(product.id)}">حذف</button></div></div>`).join("") : `<div class="empty">لا توجد منتجات في هذا القسم</div>`}</div></article>`;
  };
  const headingMarkup = currentHeadings.map(item => {
    const subheadings = Array.isArray(item.subheadings) ? item.subheadings : [];
    const nestedCount = subheadings.reduce((total, group) => total + (group.categoryIds || []).length, 0) + (item.categoryIds || []).length;
    const expanded = openHeadings.has(item.id);
    const nestedMarkup = subheadings.map((group, index) => {
      const key = `${item.id}:${group.id || index}`;
      const groupExpanded = openSubheadings.has(key);
      const linked = (group.categoryIds || []).map(id => currentCategories.find(category => category.id === id)).filter(Boolean);
      return `<section class="tree-subheading ${groupExpanded ? "open" : ""}"><div class="tree-subheading-head" data-subheading-toggle="${escapeHtml(key)}"><span class="tree-chevron">⌄</span><div><strong>${escapeHtml(group.nameAr || "عنوان فرعي")}</strong><small>${escapeHtml(group.nameEn || "")}</small></div><span class="count-badge">${linked.length} قسم</span><div class="tree-actions"><button type="button" data-move-tree-subheading="${escapeHtml(item.id)}" data-tree-subheading-index="${index}" data-direction="up">↑</button><button type="button" data-move-tree-subheading="${escapeHtml(item.id)}" data-tree-subheading-index="${index}" data-direction="down">↓</button></div></div>${groupExpanded ? `<div class="tree-category-list">${linked.map(category => categoryCardMarkup(category, { headingId: item.id, groupIndex: index })).join("") || `<div class="empty">لا توجد أقسام داخل هذا العنوان</div>`}</div>` : ""}</section>`;
    }).join("");
    const directLinked = (item.categoryIds || []).map(id => currentCategories.find(category => category.id === id)).filter(Boolean);
    const directMarkup = directLinked.length ? `<div class="tree-category-list">${directLinked.map(category => categoryCardMarkup(category, { headingId: item.id, groupIndex: "direct" })).join("")}</div>` : "";
    return `<article class="category-card heading-card ${expanded ? "open" : ""}" data-heading-id="${escapeHtml(item.id)}" style="order:${Number(item.order) || 0}"><div class="category-head" data-heading-toggle="${escapeHtml(item.id)}"><span class="drag-handle" data-drag-kind="heading" data-drag-id="${escapeHtml(item.id)}" title="اسحب لتغيير الترتيب">⠿</span><div class="category-copy"><strong>${escapeHtml(item.nameAr)}</strong><small>${escapeHtml(item.nameEn)}</small></div><span class="count-badge">${nestedCount} قسم مرتبط</span><div class="category-actions"><button data-move-heading="${escapeHtml(item.id)}" data-direction="up">↑</button><button data-move-heading="${escapeHtml(item.id)}" data-direction="down">↓</button><button data-link-heading="${escapeHtml(item.id)}">ربط</button></div><span class="chevron">⌄</span></div>${expanded ? `<div class="heading-tree">${nestedMarkup}${directMarkup}</div>` : ""}</article>`;
  }).join("");
  const categoryMarkup = headingMarkup + currentCategories.filter(category => !linkedCategoryIds.has(category.id) && (typeof coverEntryVisible !== "function" || coverEntryVisible("category", category.id))).map(category => categoryCardMarkup(category)).join("");
  $("#categoryList").innerHTML = categoryMarkup || (hasSearch ? `<div class="empty">لا توجد منتجات تطابق «${escapeHtml(productSearch)}»</div>` : `<div class="empty">لا توجد أقسام بعد</div>`);

  hydrateRenderedImages();
  if (typeof renderCoversPanel === "function") renderCoversPanel();
}

function renderAppearanceSettings(preserveTextInput = false) {
  const preview = $("#heroImagePreview");
  if (!preview) return;
  $("#heroPositionX").value = String(appearance.heroPositionX);
  $("#heroPositionY").value = String(appearance.heroPositionY);
  $("#heroPositionXValue").textContent = `${Math.round(appearance.heroPositionX)}%`;
  $("#heroPositionYValue").textContent = `${Math.round(appearance.heroPositionY)}%`;
  preview.classList.toggle("empty", !appearance.heroImage);
  preview.style.backgroundImage = appearance.heroImage
    ? `linear-gradient(rgba(8, 28, 20, .38), rgba(8, 28, 20, .38)), url(${JSON.stringify(appearance.heroImage)})`
    : "";
  preview.style.backgroundPosition = `${appearance.heroPositionX}% ${appearance.heroPositionY}%`;
  preview.innerHTML = appearance.heroImage
    ? `<span>معاينة الصورة في الجهة اليمنى من الواجهة</span>`
    : `<span>لم تتم إضافة صورة للواجهة</span>`;
}

async function optimizeAndUploadHero(file) {
  if (!file?.type?.startsWith("image/")) throw new Error("اختر ملف صورة صالحاً");
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 2000 / bitmap.width, 1400 / bitmap.height);
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d").drawImage(bitmap, 0, 0, bitmap.width, bitmap.height, 0, 0, width, height);
  bitmap.close();
  const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/webp", .86));
  if (!blob) throw new Error("تعذر تجهيز صورة الواجهة");
  return uploadPlatformAsset(`orderingPlatform/catalog/appearance/hero-${Date.now()}.webp`, blob);
}

function deleteStoredAppearanceImage(_url) {}

async function uploadHeroImage(file) {
  if (!file || !currentAdmin) return;
  const input = $("#heroImageInput");
  const previousImage = appearance.heroImage;
  input.disabled = true;
  $("#saveState").textContent = "جارٍ تجهيز ورفع صورة الواجهة إلى الخادم…";
  try {
    appearance.heroImage = await optimizeAndUploadHero(file);
    renderAppearanceSettings();
    await saveToالخادم();
    if (previousImage && previousImage !== appearance.heroImage) deleteStoredAppearanceImage(previousImage);
    toast("تم حفظ الصورة — حدد الجزء الظاهر من أدوات الموضع");
  } catch (error) {
    appearance.heroImage = previousImage;
    renderAppearanceSettings();
    toast(error.message || "تعذر رفع صورة الواجهة");
  } finally {
    input.disabled = false;
    input.value = "";
  }
}

async function removeHeroImage() {
  if (!appearance.heroImage) return toast("لا توجد صورة لحذفها");
  const previousImage = appearance.heroImage;
  appearance.heroImage = "";
  renderAppearanceSettings();
  try {
    await saveToالخادم();
    deleteStoredAppearanceImage(previousImage);
    toast("تم حذف صورة الواجهة");
  } catch {
    appearance.heroImage = previousImage;
    renderAppearanceSettings();
  }
}

async function hydrateRenderedImages() {
  for (const image of $$(".product-main img,.unassigned-product img,#newArrivalsList img")) {
    const source = image.getAttribute("src");
    if (!source?.startsWith("product-images/")) continue;
    image.src = await resolveAsset(source);
  }
}

function markDirty(message = "جارٍ حفظ التعديلات في الخادم…") {
  catalogDirtySeq += 1;
  $("#saveState").textContent = message;
  setCloudStatus("جارٍ الحفظ…");
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => saveToالخادم().catch(reportSaveFailure), 650);
}

function saveToالخادم() {
  clearTimeout(syncTimer);
  const save = catalogSave.then(writeCatalog);
  catalogSave = save.catch(() => {});
  return save;
}

function buildCatalogPayload() {
  normalizeData();
  return {
    categories: categories.map((category, index) => ({ ...category, order: index + 1 })), headings, restaurantEnabled,
    products: downloadableProducts(), deliveryAreas: deliveryAreas.map((area, index) => ({ ...area, name: area.nameAr, order: index + 1 })),
    appearance: catalogAppearancePayload(), advertisement: normalizeAdvertisement(advertisement), productFilters, covers, precautionQuestions, newArrivalsEnabled, ...(qualityStrip ? { qualityStrip } : {}),
    ...(toastPreparationMigrationComplete ? { toastPreparationMigrationV1: true } : {}),
    ...(breadSizeOptionsMigrationComplete ? { breadSizeOptionsMigrationV1: true } : {}),
    ...(productOptionIdsIsolationMigrationComplete ? { productOptionIdsIsolationV1: true } : {}),
    ...(catalogMergeOrderMigrationComplete ? { catalogMergeOrderV1: true } : {})
  };
}

// ── التعديلات اللي ما انحفظت ──
// نحفظ «الفرق» بين آخر نسخة من الخادم وتعديلاتك (المنتجات/الأقسام/... اللي تغيّرت فقط) في هذا الجهاز
// قبل كل حفظ. لو انقطع الحفظ أو انعادت الصفحة، الفرق يرجع فوق آخر نسخة من الخادم بدون ما يمسح
// تعديلات غيرك. ونفس الشي لو أحد حفظ من جهاز ثاني في نفس الوقت (تعارض 409).
const CATALOG_COLLECTIONS = ["categories", "headings", "products", "deliveryAreas", "productFilters", "covers", "precautionQuestions"];
const catalogDraftKey = () => `${DRAFT_KEY}${window.TRAINING_MODE ? ":training" : ""}:changes-v2`;
let catalogBasePayload = null;
let catalogDirtySeq = 0;
function diffCatalogPayload(base, next) {
  const changes = { collections: {}, values: {}, unset: [] };
  for (const key of CATALOG_COLLECTIONS) {
    const beforeList = Array.isArray(base?.[key]) ? base[key] : [];
    const afterList = Array.isArray(next?.[key]) ? next[key] : [];
    const before = new Map(beforeList.map(item => [String(item.id), item]));
    const afterIds = new Set(afterList.map(item => String(item.id)));
    // عنصر جديد ينحفظ كامل؛ عنصر موجود ينحفظ منه بس الحقول اللي تغيّرت (عشان ما نمسح تعديل غيرك على نفس العنصر).
    const upserts = afterList.flatMap(item => {
      const old = before.get(String(item.id));
      if (!old) return [{ id: item.id, item }];
      const patch = {}; const unset = [];
      for (const field of new Set([...Object.keys(old), ...Object.keys(item)])) {
        if (JSON.stringify(old[field]) === JSON.stringify(item[field])) continue;
        if (item[field] === undefined) unset.push(field); else patch[field] = item[field];
      }
      return Object.keys(patch).length || unset.length ? [{ id: item.id, patch, unset }] : [];
    });
    const removed = [...before.keys()].filter(id => !afterIds.has(id));
    const reordered = beforeList.map(item => String(item.id)).filter(id => afterIds.has(id)).join("\n") !== afterList.map(item => String(item.id)).filter(id => before.has(id)).join("\n");
    if (upserts.length || removed.length || reordered) changes.collections[key] = { upserts, removed, ...(reordered ? { order: afterList.map(item => String(item.id)) } : {}) };
  }
  for (const key of new Set([...Object.keys(base || {}), ...Object.keys(next || {})])) {
    if (CATALOG_COLLECTIONS.includes(key) || JSON.stringify(base?.[key]) === JSON.stringify(next?.[key])) continue;
    if (next?.[key] === undefined) changes.unset.push(key); else changes.values[key] = next[key];
  }
  return changes;
}
const catalogChangeCount = changes => Object.values(changes?.collections || {}).reduce((sum, change) => sum + change.upserts.length + change.removed.length + (change.order ? 1 : 0), 0) + Object.keys(changes?.values || {}).length + (changes?.unset?.length || 0);
function applyCatalogChanges(remote, changes) {
  const merged = clone(remote);
  for (const [key, change] of Object.entries(changes?.collections || {})) {
    const removed = new Set((change.removed || []).map(String));
    const remoteList = (Array.isArray(merged[key]) ? merged[key] : []).filter(item => !removed.has(String(item.id)));
    const byId = new Map(remoteList.map(item => [String(item.id), item]));
    const remoteOrder = remoteList.map(item => String(item.id));
    (change.upserts || []).forEach(upsert => {
      const id = String(upsert.id);
      if (upsert.item) { byId.set(id, upsert.item); return; }
      const current = byId.get(id);
      if (!current) return; // انحذف من جهاز ثاني
      const next = { ...current, ...upsert.patch };
      (upsert.unset || []).forEach(field => { delete next[field]; });
      byId.set(id, next);
    });
    let order;
    if (change.order) {
      const local = new Set(change.order);
      order = [...change.order, ...remoteOrder.filter(id => !local.has(id))];
    } else {
      const known = new Set(remoteOrder);
      order = [...remoteOrder, ...(change.upserts || []).filter(upsert => upsert.item).map(upsert => String(upsert.id)).filter(id => !known.has(id))];
    }
    merged[key] = [...new Set(order)].filter(id => byId.has(id)).map(id => byId.get(id));
  }
  Object.assign(merged, clone(changes?.values || {}));
  (changes?.unset || []).forEach(key => { delete merged[key]; });
  return merged;
}
function readCatalogDraft() {
  try { const draft = JSON.parse(localStorage.getItem(catalogDraftKey()) || "null"); return draft?.changes ? draft : null; } catch { return null; }
}
function writeCatalogDraft(payload = buildCatalogPayload()) {
  if (!catalogBasePayload) return;
  const changes = diffCatalogPayload(catalogBasePayload, payload);
  try {
    if (catalogChangeCount(changes)) localStorage.setItem(catalogDraftKey(), JSON.stringify({ changes, baseVersion: catalogBaseVersion, savedAt: new Date().toISOString() }));
    else localStorage.removeItem(catalogDraftKey());
  } catch {}
}
function clearCatalogDraft() { try { localStorage.removeItem(catalogDraftKey()); } catch {} }
function applyCatalogFlags(catalog) {
  toastPreparationMigrationComplete = catalog.toastPreparationMigrationV1 === true;
  breadSizeOptionsMigrationComplete = catalog.breadSizeOptionsMigrationV1 === true;
  productOptionIdsIsolationMigrationComplete = catalog.productOptionIdsIsolationV1 === true;
  catalogMergeOrderMigrationComplete = catalog.catalogMergeOrderV1 === true;
}
// يحط تعديلات (changes) فوق نسخة الخادم (remote) ويعرضها في الصفحة، والأساس يصير نسخة الخادم.
function applyChangesOnRemote(remote, changes) {
  applyRemoteCatalog(remote);
  applyCatalogFlags(remote);
  catalogBasePayload = buildCatalogPayload();
  const merged = applyCatalogChanges(catalogBasePayload, changes);
  applyRemoteCatalog({ ...merged, version: remote.version });
  applyCatalogFlags(merged);
}
async function fetchRemoteCatalog() {
  const response = await adminRequest("/admin/catalog");
  const remote = await response.json().catch(() => null);
  if (!response.ok) throw new Error(remote?.error || "تعذر تحميل الكتالوج");
  if (!isValidRemoteCatalog(remote)) throw new Error("ما وصل الكتالوج كامل من الخادم؛ حدّث الصفحة");
  return remote;
}

async function writeCatalog() {
  if (!currentAdmin || !adminToken) throw new Error("سجّل الدخول بحساب الإدارة أولاً");
  if (!catalogLoaded) throw new Error("الكتالوج ما تحمّل من الخادم؛ حدّث الصفحة قبل الحفظ");
  const seq = catalogDirtySeq;
  // منتج المخبز ونسخته في المطعم: الاسم والسعر والصور والوصف والخيارات تبقى نفسها بالاثنين.
  if (window.RestaurantTwins && catalogBasePayload && window.RestaurantTwins.syncProductTwins(products, catalogBasePayload.products)) render();
  let payload = buildCatalogPayload();
  writeCatalogDraft(payload);
  $("#saveState").textContent = "جارٍ الحفظ في الخادم…";
  const put = () => adminRequest("/admin/catalog", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ baseVersion: catalogBaseVersion, ...payload }) });
  let response = await put();
  let result = await response.json().catch(() => ({}));
  if (response.status === 409 && /تغيّرت/.test(result.error || "")) {
    // أحد حفظ من جهاز ثاني: نجيب آخر نسخة ونحط تعديلاتك فوقها (اللي غيّرته انت بس) ونحفظ مرة ثانية.
    $("#saveState").textContent = "المتجر تغيّر من جهاز ثاني — جارٍ دمج تعديلاتك مع آخر نسخة…";
    const changes = diffCatalogPayload(catalogBasePayload, payload);
    applyChangesOnRemote(await fetchRemoteCatalog(), changes);
    payload = buildCatalogPayload();
    writeCatalogDraft(payload);
    response = await put();
    result = await response.json().catch(() => ({}));
  }
  if (!response.ok || !result.ok) { setCloudStatus("فشل الحفظ", "error"); throw new Error(result.error || "تعذر الحفظ"); }
  catalogBaseVersion = result.version ?? catalogBaseVersion;
  catalogBasePayload = clone(payload);
  if (seq === catalogDirtySeq) clearCatalogDraft(); else writeCatalogDraft();
  siteCategories = clone(categories); siteProducts = clone(products);
  $("#saveState").textContent = "تم الحفظ في الخادم"; setCloudStatus("متصل ومحفوظ", "connected");
}
// الحفظ ما يفشل بصمت: نعرض السبب. التعديلات تبقى في الصفحة وفي هذا الجهاز، وترجع لو انعادت الصفحة.
function reportSaveFailure(error) {
  const message = error?.message || "تعذر الحفظ";
  setCloudStatus("فشل الحفظ", "error");
  $("#saveState").textContent = `لم يتم الحفظ: ${message} — تعديلاتك محفوظة في هذا الجهاز`;
  toast(`لم يتم الحفظ: ${message}`);
  if (/انتهت جلسة|سجّل الدخول/.test(message) && adminSignedIn) requireAdminRelogin().then(() => saveToالخادم()).then(() => toast("تم حفظ تعديلاتك")).catch(reportSaveFailure);
}
function saveDraft() {
  saveToالخادم().then(() => toast("تم الحفظ في الخادم")).catch(reportSaveFailure);
}

function renderDeliveryAreas() {
  const list = $("#deliveryAreaList");
  if (!list) return;
  const query = clean($("#deliveryAreaSearch")?.value).toLocaleLowerCase();
  const filtered = deliveryAreas.filter(area => [area.nameAr, area.nameEn].some(name => name.toLocaleLowerCase().includes(query)));
  $("#deliveryAreaCount").textContent = deliveryAreas.length;
  list.innerHTML = filtered.length ? filtered.map(area => `
    <article class="delivery-area-card" data-delivery-area-id="${escapeHtml(area.id)}">
      <div class="delivery-area-names"><strong>${escapeHtml(area.nameAr)}</strong><small dir="ltr">${escapeHtml(area.nameEn)}</small></div>
      <div class="delivery-area-prices">
        <label class="delivery-area-price">🥖 توصيل المخبز د.ك<input type="number" min="0" step="0.001" value="${Number(area.price).toFixed(3)}" data-delivery-area-price="${escapeHtml(area.id)}"></label>
        <label class="delivery-area-price restaurant">🍽️ توصيل المطعم د.ك<input type="number" min="0" step="0.001" value="${area.restaurantPrice != null ? Number(area.restaurantPrice).toFixed(3) : ""}" placeholder="${Number(area.price).toFixed(3)}" data-delivery-area-restaurant-price="${escapeHtml(area.id)}"></label>
      </div>
      <div class="delivery-area-actions"><button class="secondary" data-edit-delivery-area="${escapeHtml(area.id)}">تعديل الاسم</button><button class="delete" data-delete-delivery-area="${escapeHtml(area.id)}">حذف</button></div>
    </article>`).join("") : `<div class="empty">لا توجد مناطق مطابقة للبحث</div>`;
}

function openDeliveryAreaDialog(area = null) {
  $("#deliveryAreaDialogTitle").textContent = area ? "تعديل منطقة" : "إضافة منطقة";
  $("#deliveryAreaId").value = area?.id || "";
  $("#deliveryAreaNameAr").value = area?.nameAr || "";
  $("#deliveryAreaNameEn").value = area?.nameEn || "";
  $("#deliveryAreaPrice").value = area?.price ?? "";
  $("#deliveryAreaRestaurantPrice").value = area?.restaurantPrice ?? "";
  $("#deliveryAreaDialog").showModal();
}

function saveDeliveryArea(event) {
  event.preventDefault();
  const id = clean($("#deliveryAreaId").value);
  const nameAr = clean($("#deliveryAreaNameAr").value);
  const nameEn = clean($("#deliveryAreaNameEn").value);
  const price = Number($("#deliveryAreaPrice").value);
  if (!nameAr || !nameEn || !Number.isFinite(price) || price < 0) return;
  const restaurantRaw = clean($("#deliveryAreaRestaurantPrice").value);
  const restaurantPrice = restaurantRaw === "" ? null : Number(restaurantRaw);
  if (restaurantPrice != null && (!Number.isFinite(restaurantPrice) || restaurantPrice < 0)) return;
  const next = { id: id || `area-${Date.now().toString(36)}`, nameAr, nameEn, name: nameAr, price, ...(restaurantPrice != null ? { restaurantPrice } : {}), order: id ? deliveryAreas.find(area => area.id === id)?.order : deliveryAreas.length + 1 };
  const index = deliveryAreas.findIndex(area => area.id === id);
  if (index >= 0) deliveryAreas[index] = next; else deliveryAreas.push(next);
  deliveryAreas = normalizeDeliveryAreas(deliveryAreas);
  $("#deliveryAreaDialog").close();
  renderDeliveryAreas();
  markDirty("تم تعديل مناطق التوصيل — جارٍ الحفظ");
}

function showDeliveryAreasView() {
  currentView = "deliveryAreas";
  $$(`[data-admin-view='catalog']`).forEach(element => element.classList.add("hidden"));
  $("#customersView").classList.add("hidden");
  $("#deliveryAreasView").classList.remove("hidden");
  $("#liveVisitorsView").classList.add("hidden");
  $("#productSalesView").classList.add("hidden");
  $("#customersPage").classList.remove("active");
  $("#deliveryAreasPage").classList.add("active");
  $("#addProduct").classList.add("hidden");
  $("#addCategory").classList.add("hidden");
  renderDeliveryAreas();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function showLiveVisitorsView() {
  currentView = "liveVisitors";
  $$("[data-admin-view='catalog']").forEach(element => element.classList.add("hidden"));
  $("#customersView").classList.add("hidden");
  $("#deliveryAreasView").classList.add("hidden");
  $("#liveVisitorsView").classList.remove("hidden");
  $("#productSalesView").classList.add("hidden");
  $("#customersPage").classList.remove("active");
  $("#deliveryAreasPage").classList.remove("active");
  $("#liveVisitorsPage").classList.add("active");
  $("#addProduct").classList.add("hidden");
  $("#addCategory").classList.add("hidden");
  window.LiveVisitors?.start();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

async function resetDraft() {
  if (!confirm("هل تريد إلغاء التعديلات المحلية وإعادة تحميل آخر نسخة من الخادم؟")) return;
  localStorage.removeItem(DRAFT_KEY);
  clearTimeout(syncTimer);
  clearCatalogDraft();
  clearAssets().catch(() => undefined);
  assetUrls.forEach((url) => URL.revokeObjectURL(url));
  assetUrls.clear();
  const response = await adminRequest("/admin/catalog");
  const catalog = await response.json().catch(() => null);
  if (!response.ok) return toast(catalog?.error || "تعذر تحميل بيانات الخادم");
  if (!isValidRemoteCatalog(catalog)) return toast("ما وصل الكتالوج كامل من الخادم؛ حدّث الصفحة");
  applyRemoteCatalog(catalog);
  applyCatalogFlags(catalog);
  catalogBasePayload = buildCatalogPayload();
  catalogLoaded = true;
  openCategories.clear();
  $("#saveState").textContent = "تم تحميل آخر نسخة من الخادم";
  toast("تمت إعادة التحميل");
}

function openCategoryDialog(category = null) {
  $("#categoryDialogTitle").textContent = category ? "تعديل القسم" : "إضافة قسم جديد";
  $("#categoryId").value = category?.id || "";
  $("#categoryNameAr").value = category?.nameAr || "";
  $("#categoryNameEn").value = category?.nameEn || "";
  $("#categoryCatalogType").value = category ? catalogTypeOf(category) : "bakery";
  $("#categoryProductLayout").value = ["grid", "list"].includes(category?.productLayout) ? category.productLayout : "";
  $("#categorySectionImageUrl").value = category?.sectionImage || "";
  $("#categorySectionImage").value = "";
  renderCategorySectionImagePreview(category?.sectionImage || "");
  $("#categoryDialog").showModal();
  setTimeout(() => $("#categoryNameAr").focus(), 30);
}

function renderCategorySectionImagePreview(url) {
  const preview = $("#categorySectionImagePreview");
  const remove = $("#removeCategorySectionImage");
  preview.src = url || "";
  preview.classList.toggle("hidden", !url);
  remove.classList.toggle("hidden", !url);
}

async function optimizeAndUploadCategorySectionImage(file, categoryId) {
  if (!file?.type?.startsWith("image/")) throw new Error("اختر صورة PNG أو صورة صالحة");
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / bitmap.width, 900 / bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/webp", .86));
  if (!blob) throw new Error("تعذر تجهيز الصورة التوضيحية");
  const safeId = String(categoryId || "new-category").replace(/[^a-zA-Z0-9_-]/g, "-");
  return uploadPlatformAsset(`orderingPlatform/catalog/categories/${safeId}/section-${Date.now()}.webp`, blob);
}

async function saveCategory(event) {
  event.preventDefault();
  const existingId = $("#categoryId").value;
  const nameAr = clean($("#categoryNameAr").value);
  const nameEn = clean($("#categoryNameEn").value);
  if (!nameAr || !nameEn) return toast("اكتب اسم القسم باللغتين");
  const catalogType = $("#categoryCatalogType").value === "restaurant" ? "restaurant" : "bakery";
  const productLayout = ["grid", "list"].includes($("#categoryProductLayout").value) ? $("#categoryProductLayout").value : "";
  const id = existingId || `category-${Date.now().toString(36)}`;
  const storedImage = existingId ? clean(categories.find(item => item.id === existingId)?.sectionImage) : "";
  const previousImage = clean($("#categorySectionImageUrl").value);
  const imageFile = $("#categorySectionImage").files?.[0];
  let sectionImage = previousImage;
  if (imageFile) {
    try {
      $("#saveState").textContent = "جارٍ تجهيز ورفع الصورة التوضيحية…";
      sectionImage = await optimizeAndUploadCategorySectionImage(imageFile, id);
    } catch (error) {
      toast(error.message || "تعذر رفع الصورة التوضيحية");
      return;
    }
  }
  if (existingId) {
    const category = categories.find((item) => item.id === existingId);
    if (category) Object.assign(category, { nameAr, nameEn, sectionImage, catalogType, productLayout });
  } else {
    categories.push({ id, nameAr, nameEn, sectionImage, catalogType, productLayout, active: true, order: categories.length + 1 });
    openCategories.add(id);
  }
  $("#categoryDialog").close();
  markDirty();
  render();
  if (storedImage && storedImage !== sectionImage) deleteStoredAppearanceImage(storedImage);
  toast(existingId ? "تم تعديل القسم" : "تمت إضافة القسم");
}

function deleteStoredProductImages(product) {
  for (const imageUrl of product.images || []) {
  }
}

function requestDeleteCategory(categoryId) {
  const category = categories.find((item) => item.id === categoryId);
  if (!category) return;
  const count = categoryProducts(categoryId).length;
  if (!count) {
    if (!confirm(`هل تريد حذف قسم «${category.nameAr}»؟`)) return;
    categories = categories.filter((item) => item.id !== categoryId);
    openCategories.delete(categoryId);
    markDirty();
    render();
    toast("تم حذف القسم");
    return;
  }
  pendingDeleteCategoryId = categoryId;
  $("#deleteCategoryMessage").textContent = `قسم «${category.nameAr}» يحتوي على ${count} منتج. اختر هل تريد الاحتفاظ بهذه المنتجات بدون قسم أم حذفها نهائياً.`;
  $("#deleteCategoryDialog").showModal();
}

function deleteCategory(categoryId, deleteProducts) {
  const affected = categoryProducts(categoryId);
  if (deleteProducts) {
    affected.forEach(deleteStoredProductImages);
    products = products.filter(product => product.category !== categoryId);
  } else {
    affected.forEach((product, index) => {
      product.category = "";
      product.order = unassignedProducts().length + index + 1;
    });
  }
  categories = categories.filter((item) => item.id !== categoryId);
  openCategories.delete(categoryId);
  normalizeProductOrder("");
  pendingDeleteCategoryId = "";
  $("#deleteCategoryDialog").close();
  markDirty();
  render();
  toast(deleteProducts ? "تم حذف القسم ومنتجاته" : "تم حذف القسم والاحتفاظ بمنتجاته بدون قسم");
}

function fillCategorySelect(selectedId = "") {
  $("#productCategory").innerHTML = `<option value="">بدون قسم</option>` + scopedCategories().map((category) =>
    `<option value="${escapeHtml(category.id)}" ${category.id === selectedId ? "selected" : ""}>${escapeHtml(category.nameAr)} — ${escapeHtml(category.nameEn)}</option>`
  ).join("");
}

function renderUnassignedProducts() {
  const query = clean($("#assignProductSearch").value).toLowerCase();
  const available = unassignedProducts().filter(product =>
    !query || `${product.name} ${product.nameEn} ${product.id}`.toLowerCase().includes(query)
  );
  $("#assignSelectionCount").textContent = selectedUnassignedProducts.size;
  $("#confirmAssignProducts").disabled = selectedUnassignedProducts.size === 0;
  $("#unassignedProductList").innerHTML = available.length ? available.map(product => `
    <div class="unassigned-product ${selectedUnassignedProducts.has(product.id) ? "selected" : ""} ${product.active ? "" : "inactive"}">
      <input type="checkbox" value="${escapeHtml(product.id)}" aria-label="اختيار ${escapeHtml(product.name || product.id)}" ${selectedUnassignedProducts.has(product.id) ? "checked" : ""}>
      <img src="${escapeHtml(imageSource(product))}" alt="" loading="lazy">
      <span><strong>${escapeHtml(product.name || "منتج بلا اسم")}</strong><small>${escapeHtml(product.nameEn || product.id)}</small></span>
      <b>${Number(product.price).toFixed(3)} د.ك</b>
      ${toggleButton("unassigned-product", product.id, product.active)}
      ${newArrivalToggle(product)}
    </div>
  `).join("") : `<div class="empty">لا توجد منتجات غير مضافة إلى قسم${query ? " تطابق البحث" : ""}</div>`;
  hydrateRenderedImages();
}

function openAssignProductsDialog(categoryId) {
  const category = categories.find(item => item.id === categoryId);
  if (!category) return;
  assignTargetCategoryId = categoryId;
  selectedUnassignedProducts = new Set();
  $("#assignProductsTitle").textContent = `إضافة منتجات إلى قسم ${category.nameAr}`;
  $("#assignProductSearch").value = "";
  renderUnassignedProducts();
  $("#assignProductsDialog").showModal();
  setTimeout(() => $("#assignProductSearch").focus(), 30);
}

function assignProductsToCategory(event) {
  event.preventDefault();
  if (!assignTargetCategoryId || !selectedUnassignedProducts.size) return;
  let nextOrder = categoryProducts(assignTargetCategoryId).length + 1;
  products.forEach(product => {
    if (!selectedUnassignedProducts.has(product.id)) return;
    product.category = assignTargetCategoryId;
    product.order = nextOrder++;
  });
  openCategories.add(assignTargetCategoryId);
  assignTargetCategoryId = "";
  selectedUnassignedProducts.clear();
  $("#assignProductsDialog").close();
  markDirty();
  render();
  toast("تمت إضافة المنتجات إلى القسم");
}

function removeProductFromCategory(productId) {
  const product = products.find(item => item.id === productId);
  if (!product?.category) return;
  const oldCategory = product.category;
  product.category = "";
  product.order = unassignedProducts().length + 1;
  normalizeProductOrder(oldCategory);
  normalizeProductOrder("");
  markDirty();
  render();
  toast("تمت إزالة المنتج من القسم مع الاحتفاظ به");
}

async function openProductDialog(product = null, categoryId = "") {
  $("#productDialogTitle").textContent = product ? "تعديل المنتج" : "إضافة منتج جديد";
  $("#productId").value = product?.id || "";
  fillCategorySelect(product?.category || categoryId || categories[0]?.id || "");
  $("#productPrice").value = product ? Number(product.price).toFixed(3) : "0.000";
  $("#productSalePrice").setCustomValidity("");
  $("#productSalePrice").value = product?.originalPrice > Number(product?.price || 0) ? Number(product.price).toFixed(3) : "";
  if (product?.originalPrice > Number(product?.price || 0)) $("#productPrice").value = Number(product.originalPrice).toFixed(3);
  $("#productNameAr").value = product?.name || "";
  $("#productNameEn").value = product?.nameEn || "";
  $("#productBadgeAr").value = product?.badgeAr || "";
  $("#productBadgeEn").value = product?.badgeEn || "";
  $("#productDescriptionAr").value = product?.description || "";
  $("#productDescriptionEn").value = product?.descriptionEn || "";
  const preparation = normalizePreparation(product?.preparation);
  $("#productPreparationFirst").value = preparation.first;
  $("#productPreparationUnit").value = preparation.unit;
  $("#productPreparationTwoPeriods").checked = preparation.hasSecond;
  $("#productPreparationSecond").value = preparation.second || "";
  $("#productPreparationSecondUnit").value = preparation.secondUnit;
  renderPreparationFields();
  const options = normalizeProductOptions(product?.options);
  const minimumOrder = normalizeMinimumOrder(product?.minimumOrder);
  $("#productMinimumOrderEnabled").checked = Boolean(minimumOrder);
  $("#productMinimumOrderQuantity").value = minimumOrder?.quantity || 1;
  $("#productMinimumOrderUnit").value = minimumOrder?.unit || "dozen";
  renderMinimumOrderFields();
  $("#productInventoryEnabled").checked = product?.inventory?.enabled === true;
  $("#productInventoryQuantity").value = Math.max(0, Math.floor(Number(product?.inventory?.quantity) || 0));
  renderInventoryFields();
  editingSelectionFlow = product?.options?.selectionFlow?.enabled === true ? clone(product.options.selectionFlow) : null;
  $("#productOptionsEnabled").checked = Boolean(options || editingSelectionFlow);
  $("#productOptionsRequired").checked = options?.required === true;
  $("#productOptionsMultiple").checked = options?.multiple === true;
  $("#productOptionsPriceBased").checked = options?.priceBased === true;
  $("#productOptionsPreparationEnabled").checked = options?.preparationEnabled === true;
  $("#productOptionsImagesEnabled").checked = options?.imagesEnabled === true;
  $("#productOptionsNestedEnabled").checked = options?.nestedEnabled === true;
  $("#productOptionsThirdLevelEnabled").checked = options?.thirdLevelEnabled === true;
  $("#productOptionsMinimumEnabled").checked = options?.minimumPerOptionEnabled === true;
  $("#productOptionsQuantityEnabled").checked = options?.optionQuantityEnabled === true;
  $("#productOptionsDetailsLine").checked = options?.detailsLine === true;
  $("#productOptionsTitleAr").value = options?.titleAr || "";
  $("#productOptionsTitleEn").value = options?.titleEn || "";
  $("#productOptionsMaxSelections").value = options?.maxSelections || 2;
  $("#productOptionsMultipleStep").value = options?.multipleStep || 1;
  $("#productOptionsQuantityStep").value = options?.quantityStep || 1;
  editingProductOptions = options?.items ? clone(options.items) : [];
  // عناصر نافذة المنتج السابق تبقى في DOM إلى أن نرسم المنتج الجديد.
  // لا تزامن منها هنا، وإلا تُنسخ أسعار/خيارات المنتج السابق فوق المنتج
  // الذي فُتح الآن. التزامن مطلوب فقط أثناء تعديل المنتج نفسه.
  renderProductOptions(false);
  editingImages = [...(product?.images || [product?.image].filter(Boolean))];
  pendingImageDeletes = new Set();
  $("#imageUrl").value = "";
  await renderImageEditor();
  $("#productDialog").showModal();
  setTimeout(() => $("#productNameAr").focus(), 30);
}

let editingProductOptions = [];
let editingSelectionFlow = null;
const optionsClipboardKey = "figs-and-olives-product-options-clipboard";
let copiedProductOptions = (() => {
  try { return JSON.parse(localStorage.getItem(optionsClipboardKey) || "null"); } catch { return null; }
})();
const subOptionsClipboardKey = "figs-and-olives-sub-options-clipboard";
let copiedSubOptions = (() => {
  try {
    const saved = JSON.parse(localStorage.getItem(subOptionsClipboardKey) || "null");
    return Array.isArray(saved) ? saved : null;
  } catch { return null; }
})();
const cloneOptions = value => JSON.parse(JSON.stringify(value));
let pastedOptionSequence = 0;
function cloneOptionsForProduct(value, productId = "") {
  const copied = cloneOptions(value);
  // لا يجوز أن تحتفظ النسخة بمعرّفات المنتج المصدر، حتى عند نسخ المنتج
  // كاملاً أو نسخ تسلسل الخيارات؛ كل منتج يملك بنية مستقلة تماماً.
  if (!copied || typeof copied !== "object") return copied;
  // المنتج معروف عند التكرار والحفظ. أما عند اللصق داخل نافذة التعديل
  // فنستخدم طابعاً مؤقتاً، ثم نستبدله بمعرّفات هذا المنتج عند الحفظ.
  const owner = String(productId || `${Date.now().toString(36)}-${++pastedOptionSequence}`).replace(/[^a-zA-Z0-9_-]/g, "-");
  const assignIds = (items, prefix) => (Array.isArray(items) ? items : []).map((item, index) => {
    const id = `${prefix}-${owner}-${index + 1}`;
    return {
      ...item,
      id,
      subOptions: assignIds(item?.subOptions, `${id}-sub-option`)
    };
  });
  copied.items = assignIds(copied.items, "option");
  // تسلسل الاختيارات له بنية مختلفة عن items، لكنه يحتاج العزل نفسه
  // عند تكرار منتج مُعدّ بتسلسل.
  if (Array.isArray(copied.selectionFlow?.steps)) {
    copied.selectionFlow.steps = copied.selectionFlow.steps.map((step, stepIndex) => ({
      ...step,
      items: assignIds(step.items, `flow-option-${stepIndex + 1}`)
    }));
  }
  return copied;
}
function updateOptionsClipboardButton() {
  const button = $("#pasteProductOptions");
  if (button) button.disabled = !copiedProductOptions;
}
function cloneSubOptionsForParent(value, parentIndex) {
  const stamp = `${Date.now().toString(36)}-${++pastedOptionSequence}`;
  return cloneOptions(Array.isArray(value) ? value : []).map((subOption, subIndex) => ({
    ...subOption,
    id: `sub-option-${stamp}-${parentIndex + 1}-${subIndex + 1}`,
    subOptions: (Array.isArray(subOption.subOptions) ? subOption.subOptions : []).map((thirdOption, thirdIndex) => ({
      ...thirdOption,
      id: `third-option-${stamp}-${parentIndex + 1}-${subIndex + 1}-${thirdIndex + 1}`
    }))
  }));
}
function syncEditingProductOptions() {
  editingProductOptions.forEach((option, index) => {
    const nameAr = $(`[data-option-ar="${index}"]`);
    const nameEn = $(`[data-option-en="${index}"]`);
    const price = $(`[data-option-price="${index}"]`);
    const preparation = $(`[data-option-prep="${index}"]`);
    const preparationUnit = $(`[data-option-prep-unit="${index}"]`);
    if (nameAr) option.nameAr = nameAr.value;
    if (nameEn) option.nameEn = nameEn.value;
    if (price) option.price = Math.max(0, Number(price.value) || 0);
    const originalPrice = $(`[data-option-original-price="${index}"]`);
    if (originalPrice) option.originalPrice = Math.max(0, Number(originalPrice.value) || 0);
    if (preparation) option.preparation = normalizePreparation({ first: preparation.value, unit: preparationUnit?.value });
    const minimumQuantity = $(`[data-option-minimum-quantity="${index}"]`);
    const minimumUnit = $(`[data-option-minimum-unit="${index}"]`);
    if (minimumQuantity) option.minimumOrder = normalizeMinimumOrder({ quantity: minimumQuantity.value, unit: minimumUnit?.value });
    option.subOptions = Array.isArray(option.subOptions) ? option.subOptions : [];
    option.subOptions.forEach((subOption, subIndex) => {
      const subNameAr = $(`[data-sub-option-ar="${index}-${subIndex}"]`);
      const subNameEn = $(`[data-sub-option-en="${index}-${subIndex}"]`);
      const subPrice = $(`[data-sub-option-price="${index}-${subIndex}"]`);
      if (subNameAr) subOption.nameAr = subNameAr.value;
      if (subNameEn) subOption.nameEn = subNameEn.value;
      if (subPrice) subOption.price = Math.max(0, Number(subPrice.value) || 0);
      subOption.subOptions = Array.isArray(subOption.subOptions) ? subOption.subOptions : [];
      subOption.subOptions.forEach((thirdOption, thirdIndex) => {
        const thirdNameAr = $(`[data-third-option-ar="${index}-${subIndex}-${thirdIndex}"]`);
        const thirdNameEn = $(`[data-third-option-en="${index}-${subIndex}-${thirdIndex}"]`);
        const thirdPrice = $(`[data-third-option-price="${index}-${subIndex}-${thirdIndex}"]`);
        if (thirdNameAr) thirdOption.nameAr = thirdNameAr.value;
        if (thirdNameEn) thirdOption.nameEn = thirdNameEn.value;
        if (thirdPrice) thirdOption.price = Math.max(0, Number(thirdPrice.value) || 0);
      });
    });
  });
}
function renderProductOptions(syncFromForm = true) {
  // بعد الحذف أو اللصق تتغير فهارس المصفوفة، بينما عناصر الشاشة القديمة
  // ما زالت تحمل الفهارس السابقة؛ لذلك لا نقرأها مرة أخرى في تلك اللحظة.
  if (syncFromForm) syncEditingProductOptions();
  const enabled = $("#productOptionsEnabled").checked;
  const priceBased = $("#productOptionsPriceBased").checked;
  const preparationEnabled = $("#productOptionsPreparationEnabled").checked;
  const imagesEnabled = $("#productOptionsImagesEnabled").checked;
  const nestedEnabled = $("#productOptionsNestedEnabled").checked;
  const thirdLevelEnabled = nestedEnabled && $("#productOptionsThirdLevelEnabled").checked;
  const minimumPerOptionEnabled = $("#productOptionsMinimumEnabled").checked;
  const stages = thirdLevelEnabled ? 3 : nestedEnabled ? 2 : 1;
  const stageChoices = Array.from({ length: stages }, (_, index) => `<option value="${index + 1}">المرحلة ${index + 1}</option>`).join("");
  $("#productOptionsThirdLevelSetting").classList.toggle("hidden", !enabled || !nestedEnabled);
  $("#productOptionsStageSettings").classList.toggle("hidden", !enabled || stages === 1 || (!$("#productOptionsMultiple").checked && !$("#productOptionsQuantityEnabled").checked));
  $("#productOptionsMultipleStageWrap").classList.toggle("hidden", !enabled || stages === 1 || !$("#productOptionsMultiple").checked);
  $("#productOptionsQuantityStageWrap").classList.toggle("hidden", !enabled || stages === 1 || !$("#productOptionsQuantityEnabled").checked);
  [$("#productOptionsMultipleStep"), $("#productOptionsQuantityStep")].forEach(select => {
    const wanted = Math.min(stages, Math.max(1, Number(select.value) || 1));
    select.innerHTML = stageChoices;
    select.value = String(wanted);
  });
  $("#productOptionsBody").classList.toggle("hidden", !enabled);
  $("#productOptionsMultipleSettings").classList.toggle("hidden", !enabled || !$("#productOptionsMultiple").checked || nestedEnabled);
  $("#productPrice").disabled = enabled && priceBased;
  $("#productSalePrice").disabled = enabled && priceBased;
  if (enabled && priceBased) $("#productPrice").value = "0.000";
  const container = $("#productOptionItems");
  if (editingSelectionFlow) {
    $("#productPrice").disabled = true;
    $("#productSalePrice").disabled = true;
    container.innerHTML = `<div class="notice"><div>✓</div><p>هذا المنتج مُعدّ بتسلسل: نوع العجينة ثم الحجم والكمية ثم الحشوات. سيتم الاحتفاظ بهذه الإعدادات عند حفظ المنتج.</p></div>`;
    return;
  }
  container.innerHTML = editingProductOptions.length ? editingProductOptions.map((option, index) => `
    <div class="option-item" data-option-index="${index}">
      <label>اسم الخيار بالعربي<input data-option-ar="${index}" value="${escapeHtml(option.nameAr || "")}" maxlength="80"></label>
      <label>اسم الخيار بالإنجليزي<input data-option-en="${index}" value="${escapeHtml(option.nameEn || "")}" maxlength="80" dir="ltr"></label>
      ${priceBased ? `<label>السعر د.ك<input data-option-price="${index}" type="number" min="0" step="0.001" value="${Number(option.price || 0).toFixed(3)}" dir="ltr"></label><label>السعر قبل الخصم د.ك<input data-option-original-price="${index}" type="number" min="0" step="0.001" value="${Number(option.originalPrice || 0) ? Number(option.originalPrice).toFixed(3) : ""}" placeholder="بدون خصم" dir="ltr"></label>` : ""}
      ${preparationEnabled ? `<label class="option-preparation">وقت التحضير<input data-option-prep="${index}" type="text" inputmode="numeric" maxlength="3" value="${option.preparation?.first || 2}" dir="ltr"><select data-option-prep-unit="${index}"><option value="hour" ${option.preparation?.unit !== "day" ? "selected" : ""}>ساعة</option><option value="day" ${option.preparation?.unit === "day" ? "selected" : ""}>يوم</option></select></label>` : ""}
      ${imagesEnabled ? `<label class="option-image">صورة الخيار${option.image ? `<img src="${escapeHtml(option.image)}" alt="صورة الخيار">` : ""}<span class="file-button">اختيار صورة من الجهاز<input data-option-image-file="${index}" type="file" accept="image/*"></span></label>` : ""}
      ${minimumPerOptionEnabled ? `<label class="option-minimum">أقل كمية للخيار<input data-option-minimum-quantity="${index}" type="number" min="1" max="99" step="1" value="${Number(option.minimumOrder?.quantity || 1)}" inputmode="numeric" dir="ltr"><select data-option-minimum-unit="${index}"><option value="dozen" ${option.minimumOrder?.unit === "dozen" ? "selected" : ""}>درزن</option><option value="piece" ${option.minimumOrder?.unit === "piece" ? "selected" : ""}>حبة</option><option value="bowl" ${option.minimumOrder?.unit === "bowl" ? "selected" : ""}>ماعون</option><option value="bag" ${option.minimumOrder?.unit === "bag" ? "selected" : ""}>كيس</option><option value="kilo" ${option.minimumOrder?.unit === "kilo" ? "selected" : ""}>كيلو</option><option value="bottle" ${option.minimumOrder?.unit === "bottle" ? "selected" : ""}>بطل</option></select></label>` : ""}
      <button type="button" data-remove-option="${index}" aria-label="حذف الخيار">×</button>
      ${nestedEnabled ? `<section class="sub-options" data-sub-options="${index}"><div class="sub-options-head"><strong>خيارات مرتبطة بـ «${escapeHtml(option.nameAr || "هذا الخيار") }»</strong><div><button type="button" data-add-sub-option="${index}">＋ إضافة خيار</button><button type="button" data-copy-sub-options="${index}" ${(option.subOptions || []).length ? "" : "disabled"}>نسخ الخيارات</button><button type="button" data-paste-sub-options="${index}" ${copiedSubOptions?.length ? "" : "disabled"}>لصق الخيارات</button></div></div>${(option.subOptions || []).length ? option.subOptions.map((subOption, subIndex) => `<div class="sub-option-item"><label>اسم الخيار بالعربي<input data-sub-option-ar="${index}-${subIndex}" value="${escapeHtml(subOption.nameAr || "")}" maxlength="80"></label><label>اسم الخيار بالإنجليزي<input data-sub-option-en="${index}-${subIndex}" value="${escapeHtml(subOption.nameEn || "")}" maxlength="80" dir="ltr"></label><label>السعر د.ك<input data-sub-option-price="${index}-${subIndex}" type="number" min="0" step="0.001" value="${Number(subOption.price || 0).toFixed(3)}" dir="ltr"></label><button type="button" data-remove-sub-option="${index}-${subIndex}" aria-label="حذف الخيار الفرعي">×</button>${thirdLevelEnabled ? `<section class="third-options"><div class="sub-options-head"><strong>خيارات مرتبطة بـ «${escapeHtml(subOption.nameAr || "هذا الخيار") }»</strong><button type="button" data-add-third-option="${index}-${subIndex}">＋ إضافة خيار</button></div>${(subOption.subOptions || []).length ? subOption.subOptions.map((thirdOption, thirdIndex) => `<div class="sub-option-item"><label>اسم الخيار بالعربي<input data-third-option-ar="${index}-${subIndex}-${thirdIndex}" value="${escapeHtml(thirdOption.nameAr || "")}" maxlength="80"></label><label>اسم الخيار بالإنجليزي<input data-third-option-en="${index}-${subIndex}-${thirdIndex}" value="${escapeHtml(thirdOption.nameEn || "")}" maxlength="80" dir="ltr"></label><label>السعر د.ك<input data-third-option-price="${index}-${subIndex}-${thirdIndex}" type="number" min="0" step="0.001" value="${Number(thirdOption.price || 0).toFixed(3)}" dir="ltr"></label><button type="button" data-remove-third-option="${index}-${subIndex}-${thirdIndex}" aria-label="حذف الخيار من المرحلة الثالثة">×</button></div>`).join("") : `<p class="sub-options-empty">أضف خياراً واحداً للمرحلة الثالثة.</p>`}</section>` : ""}</div>`).join("") : `<p class="sub-options-empty">أضف خياراً فرعياً واحداً على الأقل لهذا الخيار.</p>`}</section>` : ""}
    </div>`).join("") : `<div class="empty">أضف خياراً واحداً على الأقل</div>`;
  updateOptionsClipboardButton();
}

function readProductOptions() {
  if (!$("#productOptionsEnabled").checked) return null;
  if (editingSelectionFlow) return { enabled: true, selectionFlow: clone(editingSelectionFlow) };
  const minimumPerOptionEnabled = $("#productOptionsMinimumEnabled").checked;
  const items = editingProductOptions.map((option, index) => ({
    id: option.id || `option-${Date.now()}-${index}`,
    nameAr: clean($(`[data-option-ar="${index}"]`)?.value),
    nameEn: clean($(`[data-option-en="${index}"]`)?.value),
    price: Math.max(0, Number($(`[data-option-price="${index}"]`)?.value) || 0),
    originalPrice: Math.max(0, Number($(`[data-option-original-price="${index}"]`)?.value) || 0),
    preparation: $("#productOptionsPreparationEnabled").checked ? normalizePreparation({ first: $(`[data-option-prep="${index}"]`)?.value, unit: $(`[data-option-prep-unit="${index}"]`)?.value }) : null,
    image: clean(option.image),
    minimumOrder: minimumPerOptionEnabled ? normalizeMinimumOrder({ quantity: $(`[data-option-minimum-quantity="${index}"]`)?.value, unit: $(`[data-option-minimum-unit="${index}"]`)?.value }) : null,
    subOptions: (option.subOptions || []).map((subOption, subIndex) => ({
      id: subOption.id || `sub-option-${Date.now()}-${index}-${subIndex}`,
      nameAr: clean($(`[data-sub-option-ar="${index}-${subIndex}"]`)?.value ?? subOption.nameAr),
      nameEn: clean($(`[data-sub-option-en="${index}-${subIndex}"]`)?.value ?? subOption.nameEn),
      price: Math.max(0, Number($(`[data-sub-option-price="${index}-${subIndex}"]`)?.value ?? subOption.price) || 0),
      subOptions: (subOption.subOptions || []).map((thirdOption, thirdIndex) => ({
        id: thirdOption.id || `third-option-${Date.now()}-${index}-${subIndex}-${thirdIndex}`,
        nameAr: clean($(`[data-third-option-ar="${index}-${subIndex}-${thirdIndex}"]`)?.value ?? thirdOption.nameAr),
        nameEn: clean($(`[data-third-option-en="${index}-${subIndex}-${thirdIndex}"]`)?.value ?? thirdOption.nameEn),
        price: Math.max(0, Number($(`[data-third-option-price="${index}-${subIndex}-${thirdIndex}"]`)?.value ?? thirdOption.price) || 0)
      }))
    }))
  })).filter(option => option.nameAr || option.nameEn);
  if (!items.length || items.some(option => !option.nameAr || !option.nameEn)) {
    toast("أكمل اسم كل خيار بالعربي والإنجليزي");
    return undefined;
  }
  const priceBased = $("#productOptionsPriceBased").checked;
  const nestedEnabled = $("#productOptionsNestedEnabled").checked;
  const thirdLevelEnabled = nestedEnabled && $("#productOptionsThirdLevelEnabled").checked;
  if (nestedEnabled && items.some(option => !option.subOptions.length || option.subOptions.some(subOption => !subOption.nameAr || !subOption.nameEn))) {
    toast("أضف اسماً عربياً وإنجليزياً لخيار فرعي واحد على الأقل تحت كل خيار رئيسي");
    return undefined;
  }
  if (thirdLevelEnabled && items.some(option => option.subOptions.some(subOption => !subOption.subOptions.length || subOption.subOptions.some(thirdOption => !thirdOption.nameAr || !thirdOption.nameEn)))) {
    toast("أضف اسماً عربياً وإنجليزياً لخيار واحد على الأقل في المرحلة الثالثة");
    return undefined;
  }
  const multiple = $("#productOptionsMultiple").checked;
  const stages = thirdLevelEnabled ? 3 : nestedEnabled ? 2 : 1;
  const multipleStep = Math.min(stages, Math.max(1, Number($("#productOptionsMultipleStep").value) || 1));
  const quantityStep = Math.min(stages, Math.max(1, Number($("#productOptionsQuantityStep").value) || 1));
  const maxSelections = Math.max(1, Math.min(99, Number(normalizeEnglishDigits($("#productOptionsMaxSelections").value)) || items.length));
  if (multiple && (!clean($("#productOptionsTitleAr").value) || !clean($("#productOptionsTitleEn").value))) {
    toast("اكتب عنوان الخيارات بالعربي والإنجليزي");
    return undefined;
  }
  return { enabled: true, required: nestedEnabled || $("#productOptionsRequired").checked, multiple, multipleStep, maxSelections, titleAr: multiple ? clean($("#productOptionsTitleAr").value) : "", titleEn: multiple ? clean($("#productOptionsTitleEn").value) : "", priceBased: nestedEnabled || priceBased, preparationEnabled: $("#productOptionsPreparationEnabled").checked, imagesEnabled: $("#productOptionsImagesEnabled").checked, nestedEnabled, thirdLevelEnabled, minimumPerOptionEnabled, optionQuantityEnabled: $("#productOptionsQuantityEnabled").checked, detailsLine: $("#productOptionsDetailsLine").checked, quantityStep, items };
}

function renderMinimumOrderFields() {
  $("#productMinimumOrderBody").classList.toggle("hidden", !$("#productMinimumOrderEnabled").checked);
}

function renderInventoryFields() {
  $("#productInventoryBody").classList.toggle("hidden", !$("#productInventoryEnabled").checked);
}

function readInventory() {
  if (!$("#productInventoryEnabled").checked) return { enabled: false, quantity: 0 };
  return { enabled: true, quantity: Math.max(0, Math.floor(Number(normalizeEnglishDigits($("#productInventoryQuantity").value)) || 0)) };
}

function readMinimumOrder() {
  if (!$("#productMinimumOrderEnabled").checked) return null;
  return normalizeMinimumOrder({ quantity: $("#productMinimumOrderQuantity").value, unit: $("#productMinimumOrderUnit").value });
}

function renderPreparationFields() {
  $("#productPreparationSecondWrap").classList.toggle("hidden", !$("#productPreparationTwoPeriods").checked);
}

function readPreparation() {
  const first = Number(normalizeEnglishDigits($("#productPreparationFirst").value));
  const hasSecond = $("#productPreparationTwoPeriods").checked;
  const second = Number(normalizeEnglishDigits($("#productPreparationSecond").value));
  if (!first || (hasSecond && !second)) {
    toast("اكتب وقت التحضير بالأرقام");
    return undefined;
  }
  return normalizePreparation({ first, unit: $("#productPreparationUnit").value, hasSecond, second, secondUnit: $("#productPreparationSecondUnit").value });
}

async function renderImageEditor() {
  const container = $("#imageList");
  if (!editingImages.length) {
    container.innerHTML = `<div class="empty">لم تتم إضافة صور بعد</div>`;
    return;
  }
  const cards = [];
  for (const [index, source] of editingImages.entries()) {
    cards.push(`
      <article class="image-item ${index === 0 ? "primary-image" : ""}" data-image-index="${index}">
        ${index === 0 ? `<span class="primary-label">الرئيسية</span>` : ""}
        <img src="${escapeHtml(await resolveAsset(source))}" alt="">
        <small>${escapeHtml(source)}</small>
        <div>
          ${index ? `<button type="button" data-primary-image="${index}">اجعلها رئيسية</button>` : ""}
          <button type="button" class="delete" data-remove-image="${index}">حذف</button>
        </div>
      </article>
    `);
  }
  container.innerHTML = cards.join("");
}

async function optimizeImage(file, productId) {
  const bitmap = await createImageBitmap(file);
  const maxSide = 1400;
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/webp", .82));
  if (!blob) throw new Error("تعذر تجهيز الصورة");
  const safeId = String(productId || "new").replace(/[^a-zA-Z0-9_-]/g, "-");
  const filename = `${safeId}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.webp`;
  const storagePath = `orderingPlatform/catalog/products/${safeId}/${filename}`;
  return uploadPlatformAsset(storagePath, blob);
}

async function addImageFiles(files) {
  if (!files.length) return;
  const productId = $("#productId").value || "new-product";
  $("#saveState").textContent = "جارٍ ضغط الصور ورفعها إلى الخادم…";
  try {
    for (const file of files) {
      if (!file.type.startsWith("image/")) continue;
      editingImages.push(await optimizeImage(file, productId));
    }
    await renderImageEditor();
    markDirty("تم رفع الصور — جارٍ حفظ المنتج");
    toast("تم رفع الصور إلى الخادم بصيغة WebP");
  } catch (error) {
    toast(error.message);
  }
}

function addImageUrl() {
  const value = clean($("#imageUrl").value);
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol)) throw new Error();
    editingImages.push(url.href);
    $("#imageUrl").value = "";
    renderImageEditor();
  } catch {
    toast("اكتب رابط صورة صحيحاً");
  }
}

function saveProduct(event) {
  event.preventDefault();
  const existingId = $("#productId").value;
  // أنشئ معرّف المنتج قبل تجهيز خياراته حتى تكون كل معرّفات الخيارات
  // مرتبطة بهذا المنتج فقط، لا بالمنتج الذي نُسخت منه.
  const productId = existingId || `P${Date.now()}`;
  const categoryId = $("#productCategory").value;
  const name = clean($("#productNameAr").value);
  const nameEn = clean($("#productNameEn").value);
  const originalPrice = Number($("#productPrice").value);
  const salePriceField = $("#productSalePrice");
  const salePriceText = salePriceField.value.trim();
  const salePrice = salePriceText === "" ? null : Number(salePriceText);
  const price = salePrice === null ? originalPrice : salePrice;
  const options = readProductOptions();
  if (options === undefined) return;
  const preparation = readPreparation();
  if (preparation === undefined) return;
  if (!options?.priceBased && salePrice !== null && salePrice >= originalPrice) {
    const message = originalPrice === 0
      ? "إذا كان هذا سعر البيع العادي، اكتبه في «السعر الأصلي» واترك «سعر العرض» فارغاً."
      : "سعر العرض يجب أن يكون أقل من السعر الأصلي.";
    salePriceField.setCustomValidity(window.adminT?.(message) || message);
    salePriceField.reportValidity();
    return;
  }
  if (!name || !nameEn || (!options?.priceBased && (!Number.isFinite(price) || price < 0 || !Number.isFinite(originalPrice) || originalPrice < 0))) {
    return toast("أكمل الاسم العربي والإنجليزي والسعر");
  }
  const payload = {
    category: categoryId,
    catalogType: categoryId ? catalogTypeOf(categories.find(category => category.id === categoryId)) : activeCatalogType,
    name,
    nameEn,
    badgeAr: clean($("#productBadgeAr").value),
    badgeEn: clean($("#productBadgeEn").value),
    price: options?.priceBased ? 0 : Number(price.toFixed(3)),
    originalPrice: options?.priceBased || salePrice === null ? 0 : Number(originalPrice.toFixed(3)),
    description: clean($("#productDescriptionAr").value),
    descriptionEn: clean($("#productDescriptionEn").value),
    images: [...editingImages],
    image: editingImages[0] || "",
    // لا نحتفظ أبداً بمرجع الخيارات المفتوح في نافذة التعديل. كل منتج
    // يستلم نسخة بيانات مستقلة ومعرّفات تخصه، بما فيها الخيارات الفرعية.
    options: options ? cloneOptionsForProduct(options, productId) : null,
    preparation,
    minimumOrder: readMinimumOrder(),
    inventory: readInventory()
  };
  if (existingId) {
    const product = products.find((item) => item.id === existingId);
    if (product) Object.assign(product, payload);
  } else {
    products.push({ id: productId, ...payload, active: true, order: categoryProducts(categoryId).length + 1 });
    if (categoryId) openCategories.add(categoryId);
  }
  categories.forEach((category) => normalizeProductOrder(category.id));
  normalizeProductOrder("");
  for (const imageUrl of pendingImageDeletes) {
  }
  pendingImageDeletes.clear();
  $("#productDialog").close();
  markDirty();
  render();
  toast(existingId ? "تم تعديل المنتج" : "تمت إضافة المنتج");
}

function duplicateProduct(productId) {
  const source = products.find(product => product.id === productId);
  if (!source) return;
  const siblings = categoryProducts(source.category);
  const sourceIndex = siblings.findIndex(product => product.id === source.id);
  const insertOrder = sourceIndex < 0 ? siblings.length + 1 : sourceIndex + 2;
  products.forEach(product => {
    if (product.category === source.category && Number(product.order) >= insertOrder) product.order = Number(product.order) + 1;
  });
  const copy = clone(source);
  copy.id = `P${Date.now()}`;
  delete copy.isNew;
  delete copy.newOrder;
  copy.options = cloneOptionsForProduct(source.options, copy.id);
  copy.order = insertOrder;
  copy.name = `${source.name} (نسخة)`;
  copy.nameEn = `${source.nameEn || source.name} (Copy)`;
  products.push(copy);
  openCategories.add(source.category);
  normalizeProductOrder(source.category);
  markDirty("تم تكرار المنتج — جارٍ الحفظ في الخادم");
  render();
  toast("تم تكرار المنتج أسفل المنتج الأصلي");
}

function duplicateCategory(categoryId) {
  const source = categories.find(category => category.id === categoryId);
  if (!source) return;
  const catalogType = catalogTypeOf(source);
  const sourceProducts = categoryProducts(source.id);
  const insertOrder = Number(source.order) + 1;
  categories.forEach(category => {
    if (Number(category.order) >= insertOrder) category.order = Number(category.order) + 1;
  });
  const copyId = `category-${Date.now().toString(36)}`;
  categories.push({ ...clone(source), id: copyId, order: insertOrder });
  sourceProducts.forEach((product, index) => {
    const copy = clone(product);
    copy.id = `P${Date.now().toString(36)}${index}`;
    delete copy.isNew;
    delete copy.newOrder;
    copy.options = cloneOptionsForProduct(product.options, copy.id);
    copy.category = copyId;
    copy.order = Number(product.order) || index + 1;
    products.push(copy);
  });
  openCategories.add(copyId);
  markDirty("تم نسخ القسم بكل محتوياته — جارٍ الحفظ في الخادم");
  render();
  toast("تمت إضافة النسخة تحت القسم مباشرة");
}

function deleteProduct(productId) {
  const product = products.find((item) => item.id === productId);
  if (!product || !confirm(`هل تريد حذف المنتج «${product.name}»؟`)) return;
  deleteStoredProductImages(product);
  products = products.filter((item) => item.id !== productId);
  normalizeProductOrder(product.category);
  markDirty();
  render();
  toast("تم حذف المنتج");
}

function toggleCategoryActive(categoryId) {
  const category = categories.find(item => item.id === categoryId);
  if (!category) return;
  category.active = category.active === false;
  markDirty();
  render();
  toast(category.active ? "تم تفعيل القسم ومنتجاته في منصة البيع" : "تم إخفاء القسم ومنتجاته من منصة البيع");
}

function toggleProductActive(productId) {
  const product = products.find(item => item.id === productId);
  if (!product) return;
  product.active = product.active === false;
  markDirty();
  render();
  if ($("#assignProductsDialog")?.open) renderUnassignedProducts();
  toast(product.active ? "تم تفعيل المنتج" : "تم إخفاء المنتج من منصة البيع");
}

function setProductAvailability(productId, status, enabled = true) {
  const product = products.find(item => item.id === productId);
  if (!product) return;
  const next = enabled ? status : "available";
  product.availability = { status: next, cycleId: next === "available" ? String(product.availability?.cycleId || Date.now()) : String(product.availability?.status === "available" ? Date.now() : (product.availability?.cycleId || Date.now())) };
  markDirty(); render();
  toast(next === "available" ? "المنتج متوفر الآن — سيبدأ إرسال التنبيهات" : (next === "sold_out" ? "تم تفعيل حالة: نفذت الكمية" : "تم تفعيل حالة: غير متوفر"));
}

function adminDate(value) {
  if (!value) return "غير متوفر";
  const date = new Date(Number(value) || value);
  if (Number.isNaN(date.getTime())) return "غير متوفر";
  return date.toLocaleString("ar-KW", { dateStyle: "medium", timeStyle: "short" });
}

function customerOrderTotal(customer) {
  return (customer.orders || []).reduce((sum, order) => sum + Number(order.total || 0), 0);
}

function renderCustomers() {
  if (!$("#customerList")) return;
  const query = clean($("#customerSearch")?.value).toLowerCase();
  const ordered = customers.slice().sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0));
  const filtered = ordered.filter(customer =>
    !query || `${customer.name || ""} ${customer.phone || ""} ${customer.uid}`.toLowerCase().includes(query)
  );
  $("#customerCount").textContent = customers.length;
  $("#customerOrderCount").textContent = customers.reduce((sum, customer) => sum + (customer.orders || []).length, 0);
  $("#customerList").innerHTML = filtered.length ? filtered.map(customer => {
    const addressCount = (customer.addresses || []).length;
    const orderCount = (customer.orders || []).length;
    return `<article class="customer-card">
      <div class="customer-avatar">${escapeHtml((customer.name || "ع").trim().charAt(0) || "ع")}</div>
      <div class="customer-copy"><strong>${escapeHtml(customer.name || "عميل بدون اسم")}</strong><span dir="ltr">${escapeHtml(customer.phone || "—")}</span><small>آخر تحديث: ${escapeHtml(adminDate(customer.updatedAt))}</small></div>
      <div class="customer-metrics"><span><b>${orderCount}</b> طلب</span><span><b>${addressCount}</b> عنوان</span><span><b>${customerOrderTotal(customer).toFixed(3)}</b> د.ك</span></div>
      <button class="primary" data-view-customer="${escapeHtml(customer.uid)}">عرض التفاصيل</button>
    </article>`;
  }).join("") : `<div class="empty customer-empty">${customers.length ? "لا يوجد عميل يطابق البحث" : "لا يوجد عملاء مسجلون حتى الآن"}</div>`;
}

function customerAddressHtml(address) {
  return `<article><strong>${escapeHtml(address.areaName || "عنوان")}</strong><p>${escapeHtml(address.details || "لا توجد تفاصيل")}</p>${Number.isFinite(Number(address.price)) ? `<small>سعر التوصيل: ${Number(address.price).toFixed(3)} د.ك</small>` : ""}</article>`;
}

function customerOrderHtml(order) {
  const items = Array.isArray(order.items) ? order.items : Object.values(order.items || {});
  return `<article class="customer-order">
    <div class="customer-order-head"><span><strong>${escapeHtml(order.orderId || "طلب")}</strong><small>${escapeHtml(adminDate(order.createdAt))}</small></span><b>${Number(order.total || 0).toFixed(3)} د.ك</b></div>
    <div class="customer-order-meta"><span>${order.mode === "pickup" ? "استلام" : "توصيل"}</span><span>${escapeHtml(order.status || "مدفوع")}</span><span>${escapeHtml(order.areaName || order.branchId || "")}</span></div>
    ${items.length ? `<div class="customer-order-items">${items.map(item => `<span><b>${escapeHtml(item.nameAr || item.nameEn || item.id || "منتج")}</b><small>الكمية ${Number(item.quantity || 0)} — ${Number(item.total || 0).toFixed(3)} د.ك</small></span>`).join("")}</div>` : ""}
  </article>`;
}

function openCustomerDetails(uid) {
  const customer = customers.find(item => item.uid === uid);
  if (!customer) return;
  const addresses = customer.addresses || [];
  const orders = (customer.orders || []).slice().sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
  const cartEntries = Object.entries(customer.cart || {}).filter(([, quantity]) => Number(quantity) > 0);
  const cartCount = cartEntries.reduce((sum, [, quantity]) => sum + Number(quantity || 0), 0);
  $("#customerDialogTitle").textContent = customer.name || "تفاصيل العميل";
  $("#customerDetails").innerHTML = `
    <section class="customer-profile">
      <div class="customer-avatar large">${escapeHtml((customer.name || "ع").trim().charAt(0) || "ع")}</div>
      <div><h3>${escapeHtml(customer.name || "عميل بدون اسم")}</h3><strong dir="ltr">${escapeHtml(customer.phone || "—")}</strong><small>آخر تحديث: ${escapeHtml(adminDate(customer.updatedAt))}</small></div>
    </section>
    <div class="customer-summary">
      <span><b>${orders.length}</b> طلب</span><span><b>${addresses.length}</b> عنوان</span><span><b>${cartCount}</b> منتج في السلة</span><span><b>${customerOrderTotal(customer).toFixed(3)}</b> د.ك إجمالي الطلبات</span>
    </div>
    <section class="customer-detail-section"><h3>معلومات الحساب</h3><dl><div><dt>رقم الهاتف</dt><dd dir="ltr">${escapeHtml(customer.phone || "—")}</dd></div><div><dt>معرّف الحساب</dt><dd dir="ltr">${escapeHtml(customer.uid)}</dd></div></dl></section>
    <section class="customer-detail-section"><h3>السلة الحالية</h3><div class="customer-order-items current-cart">${cartEntries.length ? cartEntries.map(([productId, quantity]) => {
      const item = products.find(product => String(product.id) === String(productId));
      return `<span><b>${escapeHtml(item?.name || productId)}</b><small>الكمية ${Number(quantity)}</small></span>`;
    }).join("") : `<div class="empty">السلة فارغة</div>`}</div></section>
    <section class="customer-detail-section"><h3>العناوين</h3><div class="customer-addresses">${addresses.length ? addresses.map(customerAddressHtml).join("") : `<div class="empty">لا توجد عناوين محفوظة</div>`}</div></section>
    <section class="customer-detail-section"><h3>الطلبات</h3><div class="customer-orders">${orders.length ? orders.map(customerOrderHtml).join("") : `<div class="empty">لا توجد طلبات سابقة</div>`}</div></section>`;
  $("#customerDialog").showModal();
}

function productSaleItems(order) {
  return Array.isArray(order?.items) ? order.items : Object.values(order?.items || {});
}

function productMatchesSaleItem(product, item) {
  if (!product || !item) return false;
  if (String(item.id || item.productId || "") === String(product.id)) return true;
  const itemNames = [item.nameAr, item.nameEn, item.name].filter(Boolean).map(value => clean(value).toLocaleLowerCase());
  return itemNames.some(name => name === clean(product.name).toLocaleLowerCase() || name === clean(product.nameEn).toLocaleLowerCase());
}

function productSalesRecords(product) {
  if (!product) return [];
  return customers.flatMap(customer => (customer.orders || []).flatMap(order => productSaleItems(order)
    .filter(item => productMatchesSaleItem(product, item))
    .map(item => ({ customer, order, item })))).sort((a, b) => Number(b.order.createdAt || 0) - Number(a.order.createdAt || 0));
}

function salesDateRangeIncludes(value) {
  const timestamp = Number(value || 0);
  if (!timestamp) return false;
  const from = $("#productSalesDateFrom")?.value;
  const to = $("#productSalesDateTo")?.value;
  if (from && timestamp < new Date(`${from}T00:00:00`).getTime()) return false;
  if (to && timestamp > new Date(`${to}T23:59:59.999`).getTime()) return false;
  return true;
}

function renderProductSalesResults(query = $("#productSalesSearch")?.value || "") {
  const results = $("#productSalesResults");
  if (!results) return;
  const normalizedQuery = clean(query).toLocaleLowerCase();
  if (!normalizedQuery) { results.classList.add("hidden"); results.innerHTML = ""; return; }
  const matching = products.filter(product => `${product.name || ""} ${product.nameEn || ""}`.toLocaleLowerCase().includes(normalizedQuery)).slice(0, 20);
  results.innerHTML = matching.length ? matching.map(product => `<button type="button" class="product-sales-result" role="option" data-product-sales-choice="${escapeHtml(product.id)}"><img src="${escapeHtml(imageSource(product))}" alt=""><span><b>${escapeHtml(product.name || "—")}</b><small>${escapeHtml(product.nameEn || "—")}</small></span></button>`).join("") : `<div class="empty">لا توجد منتجات مطابقة.</div>`;
  results.classList.remove("hidden");
}

function renderProductSales() {
  const selected = products.find(product => String(product.id) === String(salesSelectedProductId));
  const selection = $("#productSalesSelected");
  const list = $("#productSalesList");
  if (!selection || !list) return;
  if (!selected) {
    selection.textContent = "اختر منتجاً لعرض مبيعاته.";
    list.innerHTML = `<tr><td colspan="6" class="empty">اختر منتجاً أولاً.</td></tr>`;
    return;
  }
  selection.innerHTML = `<strong>${escapeHtml(selected.name)}</strong><span dir="ltr"> — ${escapeHtml(selected.nameEn || "")}</span>`;
  const records = productSalesRecords(selected).filter(record => salesDateRangeIncludes(record.order.createdAt));
  list.innerHTML = records.length ? records.map((record, index) => `<tr><td><strong>${escapeHtml(record.order.orderId || record.order.id || "—")}</strong></td><td>${escapeHtml(record.customer.name || record.order.customerName || "عميل بدون اسم")}</td><td dir="ltr">${escapeHtml(record.customer.phone || record.order.phone || "—")}</td><td>${escapeHtml(adminDate(record.order.createdAt))}</td><td>${Number(record.item.quantity || 0)}</td><td><button type="button" class="secondary" data-view-sales-invoice="${index}">عرض الفاتورة</button></td></tr>`).join("") : `<tr><td colspan="6" class="empty">لا توجد مبيعات لهذا المنتج ضمن الفترة المحددة.</td></tr>`;
  list._salesRecords = records;
}

function openSalesInvoice(record) {
  if (!record) return;
  salesInvoiceRecord = record;
  const { customer, order } = record;
  const items = productSaleItems(order);
  $("#salesInvoiceTitle").textContent = `الفاتورة ${order.orderId || order.id || ""}`;
  $("#salesInvoiceDetails").innerHTML = `<div class="sales-invoice-summary"><span><b>العميل</b><small>${escapeHtml(customer.name || order.customerName || "—")}</small></span><span><b>رقم الهاتف</b><small dir="ltr">${escapeHtml(customer.phone || order.phone || "—")}</small></span><span><b>تاريخ الطلب</b><small>${escapeHtml(adminDate(order.createdAt))}</small></span></div><section class="customer-detail-section"><h3>تفاصيل المنتجات</h3><div class="customer-order-items">${items.length ? items.map(item => `<span><b>${escapeHtml(item.nameAr || item.nameEn || item.id || "منتج")}</b><small>الكمية ${Number(item.quantity || 0)} — ${Number(item.total || 0).toFixed(3)} د.ك</small></span>`).join("") : `<div class="empty">لا توجد منتجات في هذه الفاتورة.</div>`}</div></section><section class="customer-detail-section"><h3>إجمالي الفاتورة</h3><div class="customer-summary"><span><b>${Number(order.subtotal || order.total || 0).toFixed(3)}</b>قيمة المنتجات</span><span><b>${Number(order.deliveryFee || 0).toFixed(3)}</b>التوصيل</span><span><b>${Number(order.total || 0).toFixed(3)}</b>د.ك الإجمالي</span></div></section>`;
  $("#salesInvoiceDialog").showModal();
}

const FILTER_STUFFED_BREAD_STEPS = [
  { id: "dough", titleAr: "اختر نوع العجينة", items: [["dough-wheat","بالقمح الكامل والخميرة الطبيعية"],["dough-rice","بالرز الأبيض الخالي من الجلوتين"],["dough-almond","بطحين اللوز لنظام الكيتو"],["dough-barley","بالشعير الكامل والخميرة الطبيعية"]].map(([id,nameAr]) => ({id,nameAr})) },
  { id: "size", titleAr: "اختر الحجم والكمية", items: [["regular12","صغير عادي (١٢ خبزة = ٢٤ قطعة)"],["mini12","حجم ميني (١٢ خبزة)"],["bite12","حجم لقمة (١٢ خبزة)"]].map(([id,nameAr]) => ({id,nameAr})) },
  { id: "fillings", titleAr: "اختر الحشوات", items: [["eggplant","باذنجان"],["indian-chilli-potatoes","بطاط هندية حارة"],["potatoes-carrots","بطاط وجزر وبازلاء"],["sprouted-fava-beans","فول مبرعم"],["spinach","سبانخ"],["mushroom","مشروم"],["yellow-squash","قرع أصفر"],["sprouted-falafel","فلافل مبرعمة"],["fermented-muhammara","محمرة مخمرة"],["purslane","بربير"],["organic-plain-eggs","بيض عضوي سادة"],["organic-eggs-cheese","بيض عضوي مع الجبن"],["organic-eggs-spinach","بيض عضوي مع السبانخ"]].map(([id,nameAr]) => ({id,nameAr})) }
];
function filterProductSteps(product) {
  if (!product || typeof product !== "object") return [];
  if (String(product?.id) === "9227") return clone(FILTER_STUFFED_BREAD_STEPS);
  const flow = product?.options?.selectionFlow;
  if (flow?.enabled && Array.isArray(flow.steps)) return flow.steps.filter(step => Array.isArray(step.items) && step.items.length).map((step, index) => {
    let items = step.items.filter(Boolean);
    // حشوات الفطاير تتلقى تعديلات برمجية في واجهة الطلب؛ نعرض النسخة ذاتها هنا.
    if (/فطاير|فطائر|fatayer/i.test(`${product.name || ""} ${product.nameEn || ""}`) && /fillings|حشوات/i.test(`${step.id || ""} ${step.titleAr || ""} ${step.titleEn || ""}`)) {
      items = items.filter(option => !/mushroom|مشروم/i.test(`${option.id || ""} ${option.nameAr || ""} ${option.nameEn || ""}`));
      [
        { id: "akkawi-cheese-paprika", nameAr: "جبن عكاوي بالبابريكا", nameEn: "Akkawi cheese with paprika" },
        { id: "cheddar-cheese", nameAr: "جبن الشيدر", nameEn: "Cheddar cheese" }
      ].forEach(extra => {
        if (!items.some(option => String(option?.id) === extra.id || `${option?.nameAr || ""} ${option?.nameEn || ""}`.toLowerCase() === `${extra.nameAr} ${extra.nameEn}`.toLowerCase())) items = [...items, { ...extra, groupAr: "الحشوات الغنية", groupEn: "Rich fillings" }];
      });
    }
    return { id: String(step.id || `step-${index + 1}`), titleAr: step.titleAr || "الخيارات", items };
  });
  const options = product?.options;
  if (!options?.enabled || !Array.isArray(options.items) || !options.items.length) return [];
  const items = options.items.filter(Boolean);
  if (!items.length) return [];
  const first = { id: "options", titleAr: options.titleAr || "الخيارات الأساسية", items };
  if (!options.nestedEnabled) return [first];
  const subOptions = items.flatMap(option => (option.subOptions || []).filter(Boolean).map(sub => ({ ...sub, id: `${option.id}::${sub.id}`, parentId: String(option.id) })));
  return subOptions.length ? [first, { id: "subOptions", titleAr: "الخيارات المرتبطة", items: subOptions }] : [first];
}

function productFilterById(id = editingProductFilterId) { return productFilters.find(filter => filter.id === id) || null; }

function renderProductFilters() {
  const host = $("#productFiltersList");
  if (!host) return;
  host.innerHTML = productFilters.length ? productFilters.map(filter => {
    const count = filter.products.length;
    return `<article class="product-filter-card"><div><span class="eyebrow">${count} منتج محدد</span><h2>${escapeHtml(filter.nameAr)}</h2><p dir="ltr">${escapeHtml(filter.nameEn)}</p></div><div class="filter-card-actions"><button class="secondary" data-open-product-filter="${escapeHtml(filter.id)}">فتح الفلتر</button><button class="danger" data-delete-product-filter="${escapeHtml(filter.id)}">حذف</button></div></article>`;
  }).join("") : `<div class="empty">لا توجد فلاتر بعد. اضغط «إضافة فلتر جديد» للبدء.</div>`;
}

function renderProductFilterDetail() {
  const filter = productFilterById();
  if (!filter) return showAdminView("filters");
  $("#productFilterDetailTitle").textContent = filter.nameAr;
  $("#productFilterDetailHint").textContent = filter.nameEn;
  $("#filterSelectedCount").textContent = `${filter.products.length} منتج محدد`;
  const host = $("#productFilterSelectedList");
  host.innerHTML = filter.products.length ? filter.products.map(entry => {
    const item = products.find(product => String(product.id) === entry.productId);
    if (!item) return "";
    const steps = filterProductSteps(item);
    const chosen = steps.map(step => { const selected = entry.steps?.find(value => value.stepId === step.id)?.optionIds || (step.id === entry.firstStepId ? entry.optionIds : []); return selected.length ? `${step.titleAr}: ${step.items.filter(option => selected.includes(String(option.id))).map(option => option.nameAr || option.nameEn).join("، ")}` : ""; }).filter(Boolean).join(" · ") || "بدون خيارات ثابتة";
    return `<article class="filter-selected-product"><img src="${escapeHtml(imageSource(item))}" alt=""><div><h3>${escapeHtml(item.name)}</h3><p>${escapeHtml(chosen || "كل الخيارات")}</p><strong>${Number(item.price || 0).toFixed(3)} د.ك</strong></div><button class="icon-btn" data-remove-filter-product="${escapeHtml(item.id)}" aria-label="حذف">×</button></article>`;
  }).join("") : `<div class="empty">لم تُحدد منتجات لهذا الفلتر بعد.</div>`;
}

function renderFilterProductsDialog() {
  const host = $("#filterProductsGrid");
  const query = clean(filterProductSearch).toLowerCase();
  const list = products.filter(Boolean).filter(product => !query || `${product.name || ""} ${product.nameEn || ""}`.toLowerCase().includes(query));
  $("#filterProductsSelectionCount").textContent = `${pendingFilterSelections.size} منتج محدد`;
  host.innerHTML = list.map(product => {
    const selection = pendingFilterSelections.get(String(product.id));
    const checked = Boolean(selection);
    const steps = filterProductSteps(product);
    return `<article class="filter-product-picker ${checked ? "selected" : ""}"><label class="filter-product-main"><input type="checkbox" data-filter-product="${escapeHtml(product.id)}" ${checked ? "checked" : ""}><img src="${escapeHtml(imageSource(product))}" alt=""><span><b>${escapeHtml(product.name)}</b><small dir="ltr">${escapeHtml(product.nameEn)}</small><strong>${Number(product.price || 0).toFixed(3)} د.ك</strong></span></label>${checked && steps.length ? `<button type="button" class="secondary filter-product-options-button" data-edit-filter-product-options="${escapeHtml(product.id)}">تحديد الخيارات (${steps.length} ${steps.length === 1 ? "صفحة" : "صفحات"})</button>` : ""}</article>`;
  }).join("") || `<div class="empty">لا توجد نتائج مطابقة.</div>`;
}

function filterStepSelection(entry, stepId) {
  return entry?.steps?.find(step => step.stepId === stepId)?.optionIds || (entry?.firstStepId === stepId ? entry.optionIds || [] : []);
}

function filterStepItems(product, step, entry) {
  if (step.id !== "subOptions") return step.items;
  const primaryIds = filterStepSelection(entry, "options");
  return step.items.filter(option => primaryIds.includes(String(option.parentId)));
}

function openFilterOptionSteps(productId) {
  const item = products.find(product => String(product.id) === String(productId));
  const steps = filterProductSteps(item);
  if (!item || !steps.length) return;
  const id = String(item.id);
  const entry = pendingFilterSelections.get(id) || { productId: id, firstStepId: "", optionIds: [], steps: [] };
  entry.steps = steps.map(step => ({ stepId: step.id, optionIds: filterStepSelection(entry, step.id) }));
  entry.firstStepId = steps[0]?.id || "";
  entry.optionIds = filterStepSelection(entry, entry.firstStepId);
  pendingFilterSelections.set(id, entry);
  filterStepProductId = id;
  filterStepIndex = 0;
  renderFilterOptionStep();
  $("#filterOptionStepsDialog").showModal();
}

function renderFilterOptionStep() {
  const item = products.find(product => String(product.id) === filterStepProductId);
  const steps = filterProductSteps(item);
  const entry = pendingFilterSelections.get(filterStepProductId);
  const step = steps[filterStepIndex];
  if (!item || !entry || !step) return $("#filterOptionStepsDialog").close();
  const choices = filterStepItems(item, step, entry);
  const selected = new Set(filterStepSelection(entry, step.id));
  $("#filterStepProgress").textContent = `الخطوة ${filterStepIndex + 1} من ${steps.length}`;
  $("#filterStepProductName").textContent = item.name;
  $("#filterStepTitle").textContent = step.titleAr || "اختر الخيارات التي تريد إظهارها";
  // «اختيار الكل» أول خانة في كل صفحة خيارات (للفلاتر والأغلفة المفلترة).
  const chosenCount = choices.filter(option => selected.has(String(option.id))).length;
  const selectAll = choices.length > 1 ? `<label class="filter-step-choice filter-step-all"><input type="checkbox" data-filter-step-all ${chosenCount === choices.length ? "checked" : ""}><span><b>اختيار الكل</b><small>${chosenCount} من ${choices.length} محدد</small></span></label>` : "";
  $("#filterStepChoices").innerHTML = choices.length ? selectAll + choices.map(option => `<label class="filter-step-choice"><input type="checkbox" data-filter-step-option value="${escapeHtml(option.id)}" ${selected.has(String(option.id)) ? "checked" : ""}><span><b>${escapeHtml(option.nameAr || option.name || option.id)}</b>${option.nameEn ? `<small>${escapeHtml(option.nameEn)}</small>` : ""}</span></label>`).join("") : `<div class="empty">لا توجد خيارات مرتبطة بالاختيارات السابقة في هذه الصفحة.</div>`;
  const allBox = $("#filterStepChoices [data-filter-step-all]");
  if (allBox) allBox.indeterminate = chosenCount > 0 && chosenCount < choices.length;
  $("#filterStepBack").classList.toggle("hidden", filterStepIndex === 0);
  $("#filterStepNext").textContent = filterStepIndex === steps.length - 1 ? "تم" : "التالي";
}

function openProductFilterDialog(filter = null) {
  $("#productFilterDialogTitle").textContent = filter ? "تعديل الفلتر" : "إضافة فلتر جديد";
  $("#productFilterId").value = filter?.id || "";
  $("#productFilterNameAr").value = filter?.nameAr || "";
  $("#productFilterNameEn").value = filter?.nameEn || "";
  $("#productFilterDialog").showModal();
}

function showAdminView(view) {
  currentView = ["customers", "availability", "advertisement", "filters", "filterDetail", "productSales"].includes(view) ? view : "catalog";
  $$("[data-admin-view='catalog']").forEach(element => element.classList.toggle("hidden", currentView !== "catalog"));
  $("#customersView").classList.toggle("hidden", currentView !== "customers");
  $("#availabilityNotificationsView").classList.toggle("hidden", currentView !== "availability");
  $("#advertisementView").classList.toggle("hidden", currentView !== "advertisement");
  $("#productFiltersView").classList.toggle("hidden", currentView !== "filters");
  $("#productFilterDetailView").classList.toggle("hidden", currentView !== "filterDetail");
  $("#productSalesView").classList.toggle("hidden", currentView !== "productSales");
  $("#deliveryAreasView").classList.add("hidden");
  $("#liveVisitorsView").classList.add("hidden");
  $("#customersPage").classList.toggle("active", currentView === "customers");
  $("#availabilityNotificationsPage").classList.toggle("active", currentView === "availability");
  $("#advertisementPage").classList.toggle("active", currentView === "advertisement");
  $("#productFiltersPage").classList.toggle("active", currentView === "filters" || currentView === "filterDetail");
  $("#productSalesPage").classList.toggle("active", currentView === "productSales");
  $("#deliveryAreasPage").classList.remove("active");
  $("#liveVisitorsPage").classList.remove("active");
  $("#addProduct").classList.toggle("hidden", currentView !== "catalog");
  $("#addCategory").classList.toggle("hidden", currentView !== "catalog");
  if (currentView === "customers") { renderCustomers(); loadCustomers(); }
  if (currentView === "productSales") loadCustomers();
  if (currentView === "availability") { openAvailabilityDetail(""); renderAvailabilityNotifications(); loadAvailabilityNotifications(); }
  if (currentView === "advertisement") renderAdvertisementEditor();
  if (currentView === "filters") renderProductFilters();
  if (currentView === "filterDetail") renderProductFilterDetail();
  if (currentView === "productSales") renderProductSales();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function renderAdvertisementEditor() {
  const value = normalizeAdvertisement(advertisement);
  $("#advertisementEnabled").checked = value.enabled;
  $("#advertisementSize").value = value.size;
  $("#advertisementTargetType").value = value.targetType;
  $("#advertisementLink").value = value.link;
  $("#advertisementProduct").value = value.productId;
  const selectedProduct = products.find(item => item.id === value.productId);
  $("#advertisementProductSearch").value = selectedProduct?.name || "";
  renderAdvertisementProductResults($("#advertisementProductSearch").value);
  $("#advertisementPreview").src = value.image || "";
  $("#advertisementPreview").classList.toggle("hidden", !value.image);
  $("#advertisementProductWrap").classList.toggle("hidden", value.targetType !== "product");
  $("#advertisementLinkWrap").classList.toggle("hidden", value.targetType !== "link");
}

function renderAdvertisementProductResults(query = "") {
  const normalized = clean(query).toLocaleLowerCase();
  const result = $("#advertisementProductResults");
  if (!normalized) { result.innerHTML = ""; return; }
  const matches = products.filter(item => [item.name, item.nameEn].join(" ").toLocaleLowerCase().includes(normalized)).slice(0, 12);
  result.innerHTML = matches.length ? matches.map(item => `<button type="button" data-advertisement-product-choice="${escapeHtml(item.id)}" style="display:flex;align-items:center;gap:10px;width:100%;text-align:right;border:1px solid #dfe8e2;background:white;border-radius:12px;padding:8px;margin-top:6px"><img src="${escapeHtml(imageSource(item))}" alt="" style="width:46px;height:46px;border-radius:9px;object-fit:cover"><span><b>${escapeHtml(item.name)}</b><small>${escapeHtml(item.nameEn)}</small></span></button>`).join("") : `<small>لا توجد نتائج مطابقة</small>`;
}

let availabilityDetailProductId = "";

async function loadAvailabilityNotifications() {
  try {
    const response = await adminRequest("/admin/availability-notifications");
    const entries = await response.json().catch(() => []);
    if (!response.ok) throw new Error(entries.error || "تعذر تحميل التبليغات");
    availabilityNotifications = Array.isArray(entries) ? entries : [];
  } catch (error) {
    console.error(error);
    toast(error.message || "تعذر تحميل التبليغات");
  }
  renderAvailabilityNotifications();
}

async function availabilityAction(path, body) {
  const response = await adminRequest(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "تعذر تنفيذ العملية");
  return result;
}

function availabilityGroups() {
  const groups = new Map();
  for (const entry of availabilityNotifications) {
    const id = String(entry.productId);
    if (!groups.has(id)) groups.set(id, { productId: id, productName: entry.productName || products.find(item => String(item.id) === id)?.name || id, available: entry.productAvailable, entries: [] });
    groups.get(id).entries.push(entry);
  }
  return [...groups.values()].map(group => ({ ...group, sent: group.entries.filter(entry => entry.status === "sent").length, latest: Math.max(...group.entries.map(entry => entry.createdAt || 0)) }))
    .sort((a, b) => (a.sent === a.entries.length) - (b.sent === b.entries.length) || b.latest - a.latest);
}

const availabilityStatusLabel = { sent: "تم الإرسال", failed: "فشل الإرسال", sending: "جارٍ الإرسال", pending: "لم يُرسل" };
const formatAvailabilityDate = value => value ? new Date(Number(value)).toLocaleString("ar-KW-u-nu-latn", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";

function renderAvailabilityNotifications() {
  const list = $("#availabilityNotificationsList"); if (!list) return;
  const groups = availabilityGroups();
  const sent = availabilityNotifications.filter(entry => entry.status === "sent").length;
  $("#availabilityWaitingCount").textContent = availabilityNotifications.length - sent;
  $("#availabilitySentCount").textContent = sent;
  list.innerHTML = groups.length ? groups.map(group => {
    const done = group.sent === group.entries.length, waiting = group.entries.length - group.sent;
    return `<article class="availability-tile ${done ? "is-sent" : "is-waiting"}" data-availability-product="${escapeHtml(group.productId)}" tabindex="0" role="button">
      <div class="availability-tile-top"><span class="availability-dot"></span><span class="availability-tile-state">${done ? "تم الإرسال" : "لم يُرسل"}</span>
        <button type="button" class="availability-tile-menu" data-availability-menu aria-label="خيارات">⋮</button>
        <div class="availability-tile-popover hidden"><button type="button" data-availability-delete="${escapeHtml(group.productId)}">حذف قائمة التبليغ</button></div></div>
      <strong>${escapeHtml(group.productName)}</strong>
      <div class="availability-tile-count"><b>${group.entries.length}</b><span>طلب إبلاغ</span></div>
      <small>${done ? `أُرسل للجميع` : `${waiting} بانتظار · ${group.sent} تم`} · ${group.available ? "المنتج متوفر" : "غير متوفر"}</small>
    </article>`;
  }).join("") : `<div class="empty">لا توجد طلبات إبلاغ حالياً</div>`;
  if (availabilityDetailProductId) renderAvailabilityDetail();
}

function openAvailabilityDetail(productId) {
  availabilityDetailProductId = String(productId || "");
  $("#availabilityOverview").classList.toggle("hidden", Boolean(availabilityDetailProductId));
  $("#availabilityDetail").classList.toggle("hidden", !availabilityDetailProductId);
  if (availabilityDetailProductId) renderAvailabilityDetail();
  window.scrollTo({ top: 0 });
}

function renderAvailabilityDetail() {
  const group = availabilityGroups().find(item => item.productId === availabilityDetailProductId);
  if (!group) return openAvailabilityDetail("");
  const waiting = group.entries.length - group.sent;
  $("#availabilityDetailTitle").textContent = group.productName;
  $("#availabilityDetailSummary").textContent = `${group.entries.length} طلب إبلاغ · ${group.sent} تم الإرسال · ${waiting} لم يُرسل · ${group.available ? "المنتج متوفر الآن" : "المنتج غير متوفر حالياً"}`;
  $("#availabilitySendNow").classList.toggle("hidden", !(waiting && group.available));
  $("#availabilitySendNow").textContent = `إرسال واتساب للمتبقين (${waiting})`;
  $("#availabilityDetailRows").innerHTML = group.entries.map((entry, index) => `<tr>
    <td>${index + 1}</td><td><b>${escapeHtml(entry.name || "عميل")}</b></td>
    <td><a dir="ltr" href="https://wa.me/965${encodeURIComponent(entry.phone || "")}" target="_blank" rel="noopener">${escapeHtml(entry.phone || "")}</a></td>
    <td>${escapeHtml(entry.address || "—")}</td><td>${escapeHtml(group.productName)}</td>
    <td>${escapeHtml(formatAvailabilityDate(entry.createdAt))}</td>
    <td><span class="availability-status ${entry.status === "sent" ? "is-sent" : "is-waiting"}">${availabilityStatusLabel[entry.status] || "لم يُرسل"}</span>${entry.sentAt ? `<small>${escapeHtml(formatAvailabilityDate(entry.sentAt))}</small>` : ""}</td>
  </tr>`).join("");
}

function availabilityReportRows() {
  const entries = availabilityDetailProductId ? availabilityNotifications.filter(entry => String(entry.productId) === availabilityDetailProductId) : availabilityGroups().flatMap(group => group.entries);
  return entries.map((entry, index) => [index + 1, entry.name || "عميل", entry.phone || "", entry.address || "", entry.productName || "", formatAvailabilityDate(entry.createdAt), availabilityStatusLabel[entry.status] || "لم يُرسل"]);
}
const availabilityReportHeaders = ["#", "اسم الزبون", "رقم الهاتف", "العنوان", "اسم المنتج", "تاريخ ووقت الطلب", "الحالة"];
function availabilityReportTitle() {
  const group = availabilityGroups().find(item => item.productId === availabilityDetailProductId);
  return group ? `طلبات الإبلاغ - ${group.productName}` : "طلبات الإبلاغ - جميع المنتجات";
}

// Builds a real .xlsx (right-to-left, styled header) with the JSZip already on the page.
async function downloadAvailabilityExcel() {
  const rows = availabilityReportRows(), title = availabilityReportTitle();
  const xml = value => String(value ?? "").replace(/[<>&"]/g, char => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[char]);
  const column = index => String.fromCharCode(65 + index);
  const cell = (ref, value, style) => typeof value === "number" ? `<c r="${ref}" s="${style}"><v>${value}</v></c>` : `<c r="${ref}" t="inlineStr" s="${style}"><is><t xml:space="preserve">${xml(value)}</t></is></c>`;
  const sheetRows = [
    `<row r="1" ht="30" customHeight="1">${cell("A1", title, 1)}</row>`,
    `<row r="2">${cell("A2", `تاريخ التقرير: ${formatAvailabilityDate(Date.now())} · عدد الطلبات: ${rows.length}`, 2)}</row>`,
    `<row r="4" ht="24" customHeight="1">${availabilityReportHeaders.map((header, index) => cell(`${column(index)}4`, header, 3)).join("")}</row>`,
    ...rows.map((row, rowIndex) => `<row r="${rowIndex + 5}">${row.map((value, index) => cell(`${column(index)}${rowIndex + 5}`, value, index === 6 ? (value === "تم الإرسال" ? 5 : 6) : 4)).join("")}</row>`)
  ].join("");
  const widths = [6, 24, 16, 40, 34, 22, 16];
  const zip = new JSZip();
  zip.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`);
  zip.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  zip.file("xl/workbook.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="طلبات الإبلاغ" sheetId="1" r:id="rId1"/></sheets></workbook>`);
  zip.file("xl/_rels/workbook.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);
  zip.file("xl/styles.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="5"><font><sz val="11"/><name val="Arial"/></font><font><b/><sz val="16"/><color rgb="FF173F32"/><name val="Arial"/></font><font><sz val="10"/><color rgb="FF708078"/><name val="Arial"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Arial"/></font><font><b/><sz val="11"/><name val="Arial"/></font></fonts><fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF173F32"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE5F4E9"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF9E3E3"/></patternFill></fill></fills><borders count="2"><border/><border><left style="thin"><color rgb="FFD9DEDB"/></left><right style="thin"><color rgb="FFD9DEDB"/></right><top style="thin"><color rgb="FFD9DEDB"/></top><bottom style="thin"><color rgb="FFD9DEDB"/></bottom></border></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="7"><xf/><xf fontId="1" applyFont="1"/><xf fontId="2" applyFont="1"/><xf fontId="3" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf><xf borderId="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf fontId="4" fillId="3" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf><xf fontId="4" fillId="4" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`);
  zip.file("xl/worksheets/sheet1.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView rightToLeft="1" workbookViewId="0"><pane ySplit="4" topLeftCell="A5" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths.map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`).join("")}</cols><sheetData>${sheetRows}</sheetData><mergeCells count="2"><mergeCell ref="A1:G1"/><mergeCell ref="A2:G2"/></mergeCells></worksheet>`);
  const blob = await zip.generateAsync({ type: "blob", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `${title}.xlsx`;
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 2000);
}

// Opens a print-ready report; the browser's "Save as PDF" produces the file.
function downloadAvailabilityPdf() {
  const rows = availabilityReportRows(), title = availabilityReportTitle();
  const report = window.open("", "_blank");
  if (!report) return alert("اسمح بالنوافذ المنبثقة لتحميل التقرير");
  report.document.write(`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
  <link href="https://fonts.googleapis.com/css2?family=Noto+Kufi+Arabic:wght@400;700;800&display=swap" rel="stylesheet">
  <style>@page{size:A4 landscape;margin:14mm}@media screen{body{padding:28px}}*{box-sizing:border-box}body{margin:0;font-family:"Noto Kufi Arabic",Arial,sans-serif;color:#19231f;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  header{display:flex;align-items:center;justify-content:space-between;padding-bottom:14px;margin-bottom:16px;border-bottom:3px solid #173f32}header div{display:flex;align-items:center;gap:12px}header img{width:58px;height:58px;object-fit:contain}
  h1{margin:0;font-size:20px;color:#173f32}p{margin:3px 0 0;color:#708078;font-size:11px}.meta{text-align:left;font-size:11px;color:#708078}
  table{width:100%;border-collapse:collapse;font-size:11px}th{background:#173f32;color:#fff;padding:9px 8px;text-align:right;font-weight:800}td{padding:8px;border-bottom:1px solid #e3e8e5;vertical-align:top}tr:nth-child(even) td{background:#f7f9f8}
  .s{display:inline-block;padding:3px 9px;border-radius:999px;font-weight:800;font-size:10px}.ok{background:#e5f4e9;color:#1c6a3a}.no{background:#f9e3e3;color:#b43e3e}footer{margin-top:14px;font-size:10px;color:#708078;text-align:center}</style></head><body>
  <header><div><img src="https://figsolives.online/logo.png" alt=""><div style="display:block"><h1>${escapeHtml(title)}</h1><p>مخبز التين والزيتون</p></div></div><div class="meta">تاريخ التقرير: ${escapeHtml(formatAvailabilityDate(Date.now()))}<br>عدد الطلبات: ${rows.length}</div></header>
  <table><thead><tr>${availabilityReportHeaders.map(header => `<th>${header}</th>`).join("")}</tr></thead><tbody>${rows.map(row => `<tr>${row.map((value, index) => `<td${index === 2 ? ' dir="ltr" style="text-align:right"' : ""}>${index === 6 ? `<span class="s ${value === "تم الإرسال" ? "ok" : "no"}">${escapeHtml(value)}</span>` : escapeHtml(value)}</td>`).join("")}</tr>`).join("")}</tbody></table>
  <footer>figsolives.online</footer><script>document.fonts.ready.then(()=>setTimeout(()=>print(),300));<\/script></body></html>`);
  report.document.close();
}

function clearDropLines() {
  $$(".drop-before,.drop-after").forEach((element) => element.classList.remove("drop-before", "drop-after"));
}

function dropPosition(event, element) {
  const rectangle = element.getBoundingClientRect();
  return event.clientY < rectangle.top + rectangle.height / 2 ? "before" : "after";
}

function reorderCategory(sourceId, targetId, position) {
  const sourceIndex = categories.findIndex((category) => category.id === sourceId);
  let targetIndex = categories.findIndex((category) => category.id === targetId);
  if (sourceIndex < 0 || targetIndex < 0 || sourceId === targetId) return;
  const [source] = categories.splice(sourceIndex, 1);
  targetIndex = categories.findIndex((category) => category.id === targetId);
  categories.splice(position === "after" ? targetIndex + 1 : targetIndex, 0, source);
  categories.forEach((category, index) => category.order = index + 1);
}

function reorderProduct(sourceId, targetId, categoryId, position) {
  const ordered = categoryProducts(categoryId);
  const sourceIndex = ordered.findIndex((product) => product.id === sourceId);
  let targetIndex = ordered.findIndex((product) => product.id === targetId);
  if (sourceIndex < 0 || targetIndex < 0 || sourceId === targetId) return;
  const [source] = ordered.splice(sourceIndex, 1);
  targetIndex = ordered.findIndex((product) => product.id === targetId);
  ordered.splice(position === "after" ? targetIndex + 1 : targetIndex, 0, source);
  ordered.forEach((product, index) => product.order = index + 1);
}

function reorderHeading(sourceId, targetId, position) {
  const ordered = headings.slice().sort((a, b) => Number(a.order) - Number(b.order));
  const sourceIndex = ordered.findIndex(item => item.id === sourceId);
  if (sourceIndex < 0 || sourceId === targetId) return;
  const [source] = ordered.splice(sourceIndex, 1);
  const targetIndex = ordered.findIndex(item => item.id === targetId);
  if (targetIndex < 0) return;
  ordered.splice(position === "after" ? targetIndex + 1 : targetIndex, 0, source);
  ordered.forEach((item, index) => item.order = index + 1);
}

function reorderCatalogEntry(sourceKind, sourceId, targetKind, targetId, position) {
  const entries = [
    ...scopedCategories().map(item => ({ kind: "category", item })),
    ...headings.slice().map(item => ({ kind: "heading", item }))
  ].sort((a, b) => Number(a.item.order) - Number(b.item.order) || (a.kind === "heading" ? -1 : 1));
  const sourceIndex = entries.findIndex(entry => entry.kind === sourceKind && entry.item.id === sourceId);
  if (sourceIndex < 0) return;
  const [source] = entries.splice(sourceIndex, 1);
  const targetIndex = entries.findIndex(entry => entry.kind === targetKind && entry.item.id === targetId);
  if (targetIndex < 0) return;
  entries.splice(position === "after" ? targetIndex + 1 : targetIndex, 0, source);
  entries.forEach((entry, index) => entry.item.order = index + 1);
}

async function importJson(files) {
  if (!files.length) return;
  try {
    for (const file of files) {
      const data = JSON.parse(await file.text());
      if (!Array.isArray(data)) throw new Error(`${file.name} ليس قائمة JSON`);
      if (!data.length) continue;
      if ("price" in data[0] || "category" in data[0]) products = data;
      else if ("nameAr" in data[0] || "nameEn" in data[0]) categories = data;
    }
    normalizeData();
    openCategories.clear();
    render();
    markDirty("تم الاستيراد — جارٍ الحفظ في الخادم");
    toast("تم استيراد الملفات");
  } catch (error) {
    toast(`فشل الاستيراد: ${error.message}`);
  } finally {
    $("#importData").value = "";
  }
}

function downloadableProducts() {
  return products
    .slice()
    .sort((a, b) => {
      const categoryDifference = categories.findIndex((category) => category.id === a.category)
        - categories.findIndex((category) => category.id === b.category);
      return categoryDifference || Number(a.order) - Number(b.order);
    })
    .map((product) => ({
      ...product,
      price: Number(Number(product.price).toFixed(3)),
      images: (product.images || []).filter(Boolean),
      image: product.images?.[0] || product.image || ""
    }));
}

function downloadBlob(blob, filename) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

async function exportData() {
  normalizeData();
  const exportProducts = downloadableProducts();
  const exportCategories = categories.map((category, index) => ({ ...category, order: index + 1 }));
  const exportDeliveryAreas = normalizeDeliveryAreas(deliveryAreas);
  $("#saveState").textContent = "جارٍ تجهيز النسخة الاحتياطية…";
  try {
    if (!window.JSZip) throw new Error("تعذر تحميل أداة ZIP");
    const zip = new JSZip();
    zip.file("products.json", JSON.stringify(exportProducts, null, 2) + "\n");
    zip.file("categories.json", JSON.stringify(exportCategories, null, 2) + "\n");
    zip.file("appearance.json", JSON.stringify(catalogAppearancePayload(), null, 2) + "\n");
    zip.file("delivery-areas.json", JSON.stringify(exportDeliveryAreas, null, 2) + "\n");
    const referencedAssets = [...new Set(exportProducts.flatMap((product) => product.images || []))]
      .filter((path) => path.startsWith("product-images/"));
    for (const path of referencedAssets) {
      const blob = await getAsset(path);
      if (blob) zip.file(path, blob);
    }
    zip.file("تعليمات.txt", [
      "هذه نسخة احتياطية من بيانات منصة البيع المحفوظة في الخادم.",
      "يمكن استيراد الملفين لاحقاً من لوحة الإدارة عند الحاجة.",
      "روابط الصور تشير إلى الخادم Storage ولا تحتاج إلى نسخ مجلد صور."
    ].join("\n"));
    downloadBlob(await zip.generateAsync({ type: "blob", compression: "DEFLATE" }), "نسخة-احتياطية-منصة-البيع.zip");
    $("#saveState").textContent = "تم تنزيل النسخة الاحتياطية";
    toast("تم تجهيز النسخة الاحتياطية");
  } catch (error) {
    downloadBlob(new Blob([JSON.stringify(exportProducts, null, 2)], { type: "application/json" }), "products.json");
    downloadBlob(new Blob([JSON.stringify(exportCategories, null, 2)], { type: "application/json" }), "categories.json");
    $("#saveState").textContent = "تم تنزيل ملفات JSON بدون ZIP";
    toast(error.message);
  }
}

// الرمز ينكتب في خانة داخل الصفحة (بدل نافذة المتصفح) عشان يشتغل في كل المتصفحات.
async function loginAdminWithCode(code) {
  const response = await fetch(`${API_BASE}/auth/employee`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ code }) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.sessionToken) throw new Error(result.error || "تعذر تسجيل الدخول");
  return result;
}
async function signInAdmin(event) {
  event?.preventDefault();
  const button = $("#adminGoogleLogin");
  const code = clean($("#adminCodeInput")?.value);
  if (!code) { $("#adminAuthMessage").textContent = "اكتب رمز الإدارة"; $("#adminCodeInput")?.focus(); return; }
  button.disabled = true; $("#adminAuthMessage").textContent = "جارٍ تسجيل الدخول…";
  try {
    const result = await loginAdminWithCode(code);
    // رمز المتدرب يفتح نسخة التدريب دائماً، حتى لو دخل من رابط الإدارة العادي.
    if (result.employee?.role === "trainee" && !window.TRAINING_MODE) { storeAdminToken(result.sessionToken, true); location.replace(`${location.pathname}?training`); return; }
    storeAdminToken(result.sessionToken);
    $("#adminCodeInput").value = "";
    currentAdmin = result.employee || { role: "manager" };
    await loadData();
    $("#adminAuthGate").classList.add("hidden"); $("#adminSignOut").classList.remove("hidden");
    $("#adminAuthMessage").textContent = "";
    adminSignedIn = true;
    refreshAdminSession();
    setCloudStatus("متصل ومحفوظ", "connected");
  } catch (error) { $("#adminAuthMessage").textContent = error.message || "تعذر تسجيل الدخول"; }
  finally { button.disabled = false; }
}

// ── انتهاء الجلسة وتجديدها ──
// الجلسة تتجدد كل ساعة دام الصفحة مفتوحة وفيها استخدام (تصير صالحة ٧ أيام من آخر تجديد).
// لو انتهت لأي سبب، تنفتح نافذة الدخول فوق كل شي فوراً وما تقدر تعدل لين تدخل الرمز؛
// الصفحة وتعديلاتك (وحتى النافذة المفتوحة مثل تعديل منتج) تبقى مثل ما هي، وأي حفظ معلّق يكمل بعد الدخول.
const ADMIN_REFRESH_AFTER_MS = 60 * 60 * 1000;
let adminLastActivity = Date.now();
let adminRefreshing = null;
let adminRelogin = null;
["pointerdown", "keydown", "input", "wheel", "touchstart"].forEach(type => document.addEventListener(type, () => { adminLastActivity = Date.now(); }, { capture: true, passive: true }));
async function refreshAdminSession() {
  if (adminRefreshing || !adminToken || adminTokenExpired()) return adminRefreshing;
  const token = adminToken;
  adminRefreshing = (async () => {
    try {
      const response = await fetch(`${API_BASE}/auth/employee/refresh`, { method: "POST", headers: { Accept: "application/json", Authorization: `Bearer ${token}` } });
      const result = await response.json().catch(() => ({}));
      if (response.ok && result.sessionToken && adminToken === token) storeAdminToken(result.sessionToken);
      else if (response.status === 401 && adminSignedIn && adminToken === token) requireAdminRelogin();
    } catch {} // النت مقطوع: نحاول مرة ثانية بعدين
    finally { adminRefreshing = null; }
  })();
  return adminRefreshing;
}
function checkAdminSession() {
  if (!adminSignedIn) return;
  if (adminTokenExpired()) { requireAdminRelogin(); return; }
  const issuedAt = Number(adminTokenClaims().iat) * 1000 || 0;
  if (Date.now() - issuedAt > ADMIN_REFRESH_AFTER_MS && Date.now() - adminLastActivity < ADMIN_REFRESH_AFTER_MS) refreshAdminSession();
}
setInterval(checkAdminSession, 20 * 1000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) checkAdminSession(); });
window.addEventListener("focus", checkAdminSession);
// تبويب ثاني جدّد الجلسة أو دخل من جديد: نستخدم نفس الجلسة هني بعد.
window.addEventListener("storage", event => {
  if (event.key !== adminSessionKey() || !event.newValue || event.newValue === adminToken) return;
  adminToken = event.newValue;
  if (adminRelogin && !adminTokenExpired()) finishAdminRelogin();
});

function sessionDialogElement() {
  let dialog = $("#adminSessionDialog");
  if (dialog) return dialog;
  dialog = document.createElement("dialog");
  dialog.id = "adminSessionDialog";
  dialog.className = "admin-session-dialog";
  dialog.innerHTML = `<div class="admin-auth-card">
      <div class="brand-mark">ز</div>
      <span class="eyebrow">انتهت الجلسة</span>
      <h2>سجّل الدخول من جديد</h2>
      <p>تعديلاتك ما ضاعت — باقية في الصفحة ومحفوظة في هذا الجهاز. أدخل الرمز وتكمل من نفس المكان وتنحفظ على طول.</p>
      <form class="admin-code-form" id="adminSessionForm" autocomplete="off">
        <label for="adminSessionCode">${window.TRAINING_MODE ? "رمز المتدرب" : "رمز الإدارة"}</label>
        <input id="adminSessionCode" type="password" inputmode="numeric" autocomplete="current-password" required placeholder="اكتب الرمز">
        <button class="primary" type="submit">دخول ومتابعة</button>
      </form>
      <small id="adminSessionMessage" role="alert"></small>
    </div>`;
  document.body.append(dialog);
  dialog.addEventListener("cancel", event => event.preventDefault()); // Esc ما يسكّرها
  dialog.querySelector("form").addEventListener("submit", async event => {
    event.preventDefault();
    const button = dialog.querySelector("button");
    const message = dialog.querySelector("#adminSessionMessage");
    const code = clean(dialog.querySelector("#adminSessionCode").value);
    if (!code) return;
    button.disabled = true; message.textContent = "جارٍ تسجيل الدخول…";
    try {
      const result = await loginAdminWithCode(code);
      if (result.employee?.role === "trainee" && !window.TRAINING_MODE) throw new Error("هذا رمز المتدرب — أدخل رمز الإدارة");
      storeAdminToken(result.sessionToken);
      currentAdmin = result.employee || currentAdmin;
      dialog.querySelector("#adminSessionCode").value = "";
      message.textContent = "";
      finishAdminRelogin();
      refreshAdminSession();
    } catch (error) { message.textContent = error.message || "تعذر تسجيل الدخول"; }
    finally { button.disabled = false; }
  });
  return dialog;
}
// ترجع وعد يتحقق لما المدير يدخل من جديد. كل الطلبات اللي تنتظر تكمل بعده.
function requireAdminRelogin() {
  if (adminRelogin) return adminRelogin.promise;
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  adminRelogin = { promise, resolve };
  setCloudStatus("انتهت الجلسة — سجّل الدخول", "error");
  const dialog = sessionDialogElement();
  if (dialog.open) dialog.close();
  dialog.showModal(); // فوق أي نافذة مفتوحة (تعديل منتج، غلاف...)
  dialog.querySelector("#adminSessionCode").focus();
  return promise;
}
function finishAdminRelogin() {
  const pending = adminRelogin;
  adminRelogin = null;
  const dialog = $("#adminSessionDialog");
  if (dialog?.open) dialog.close();
  setCloudStatus("متصل ومحفوظ", "connected");
  pending?.resolve();
}

async function initializeAdmin() {
  $("#adminCodeForm").addEventListener("submit", signInAdmin);
  $("#adminSignOut").addEventListener("click", () => {
    adminSignedIn = false; storeAdminToken(""); currentAdmin = null;
    $("#adminAuthGate").classList.remove("hidden"); $("#adminSignOut").classList.add("hidden"); setCloudStatus("يلزم تسجيل الدخول");
  });
  // تعديلات معلّقة ما لحقت تنحفظ قبل إغلاق الصفحة تنكتب في الجهاز.
  window.addEventListener("pagehide", () => { if (catalogLoaded) writeCatalogDraft(); });
  if (adminToken && adminTokenExpired()) storeAdminToken("");
  if (adminToken) {
    currentAdmin = { role: "manager" };
    try {
      await loadData();
      $("#adminAuthGate").classList.add("hidden"); $("#adminSignOut").classList.remove("hidden");
      adminSignedIn = true;
      refreshAdminSession();
      setCloudStatus("متصل ومحفوظ", "connected");
    } catch (error) {
      storeAdminToken("");
      $("#adminAuthMessage").textContent = /انتهت جلسة/.test(error?.message || "") ? "انتهت الجلسة — أدخل الرمز من جديد" : (error?.message || "");
    }
  }
}

$("#addCategory").addEventListener("click", () => openCategoryDialog());
$("#addHeading").addEventListener("click", () => { $("#headingNameAr").value = ""; $("#headingNameEn").value = ""; $("#headingDialog").showModal(); });
$("#headingForm").addEventListener("submit", event => { event.preventDefault(); const nameAr = clean($("#headingNameAr").value), nameEn = clean($("#headingNameEn").value); if (!nameAr || !nameEn) return toast("اكتب اسم العنوان باللغتين"); headings.push({ id: `heading-${Date.now().toString(36)}`, nameAr, nameEn, catalogType: activeCatalogType, order: Math.max(0, ...scopedCategories().map(item => Number(item.order) || 0), ...headings.slice().map(item => Number(item.order) || 0)) + 1, categoryIds: [], subheadings: [] }); $("#headingDialog").close(); markDirty(); render(); });
$("#headingLinkForm").addEventListener("submit", event => { event.preventDefault(); const heading = headings.find(item => item.id === editingHeadingId); if (!heading) return; const hasSubheadings = $("#enableSubheadings").checked; heading.subheadings = hasSubheadings ? editingSubheadings : []; heading.categoryIds = hasSubheadings ? [] : $$("#headingCategoryChoices input:checked").map(input => input.value); $("#headingLinkDialog").close(); markDirty(); render(); toast("تم ربط الأقسام بالعنوان"); });
function renderSubheadingColumns() { $("#subheadingColumns").innerHTML = editingSubheadings.map((subheading, index) => { const selected = (subheading.categoryIds || []).map(id => scopedCategories().find(category => category.id === id)).filter(Boolean); return `<section class="subheading-column"><header><span>${escapeHtml(subheading.nameAr)}</span><span><button type="button" data-move-subheading="${index}" data-subdirection="up">↑</button><button type="button" data-move-subheading="${index}" data-subdirection="down">↓</button><button type="button" data-remove-subheading="${index}">×</button></span></header><strong>ترتيب الأقسام المختارة</strong>${selected.map((category, categoryIndex) => `<div class="subheading-sort-row"><span>${escapeHtml(category.nameAr)}</span><button type="button" data-move-subcategory="${index}" data-category-direction="up" data-category-index="${categoryIndex}">↑</button><button type="button" data-move-subcategory="${index}" data-category-direction="down" data-category-index="${categoryIndex}">↓</button></div>`).join("")}${scopedCategories().map(category => `<label><input type="checkbox" value="${escapeHtml(category.id)}" ${(subheading.categoryIds || []).includes(category.id) ? "checked" : ""} data-subheading-category="${index}"> ${escapeHtml(category.nameAr)}</label>`).join("")}</section>`; }).join(""); }
$("#enableSubheadings").addEventListener("change", event => { $("#subheadingEditor").classList.toggle("hidden", !event.target.checked); $("#directHeadingLink").classList.toggle("hidden", event.target.checked); });
$("#openHeadingSections").addEventListener("click", () => $("#headingCategoryChoices").classList.remove("hidden"));
$("#addSubheading").addEventListener("click", () => { const nameAr = clean($("#subheadingNameAr").value), nameEn = clean($("#subheadingNameEn").value); if (!nameAr || !nameEn) return toast("اكتب اسم العنوان الفرعي باللغتين"); editingSubheadings.push({ id: `subheading-${Date.now().toString(36)}`, nameAr, nameEn, categoryIds: [] }); $("#subheadingNameAr").value=""; $("#subheadingNameEn").value=""; renderSubheadingColumns(); });
$("#subheadingColumns").addEventListener("change", event => { const input = event.target.closest("[data-subheading-category]"); if (!input) return; const subheading = editingSubheadings[Number(input.dataset.subheadingCategory)]; if (!subheading) return; const id = input.value; subheading.categoryIds = subheading.categoryIds || []; subheading.categoryIds = input.checked ? [...new Set([...subheading.categoryIds, id])] : subheading.categoryIds.filter(item => item !== id); });
$("#subheadingColumns").addEventListener("click", event => { const categoryMove = event.target.closest("[data-move-subcategory]"); if (categoryMove) { const subheading = editingSubheadings[Number(categoryMove.dataset.moveSubcategory)], index = Number(categoryMove.dataset.categoryIndex), next = index + (categoryMove.dataset.categoryDirection === "up" ? -1 : 1); if (subheading && next >= 0 && next < subheading.categoryIds.length) [subheading.categoryIds[index], subheading.categoryIds[next]] = [subheading.categoryIds[next], subheading.categoryIds[index]]; renderSubheadingColumns(); return; } const move = event.target.closest("[data-move-subheading]"); if (move) { const index = Number(move.dataset.moveSubheading), next = index + (move.dataset.subdirection === "up" ? -1 : 1); if (next >= 0 && next < editingSubheadings.length) [editingSubheadings[index], editingSubheadings[next]] = [editingSubheadings[next], editingSubheadings[index]]; renderSubheadingColumns(); return; } const button = event.target.closest("[data-remove-subheading]"); if (!button) return; editingSubheadings.splice(Number(button.dataset.removeSubheading), 1); renderSubheadingColumns(); });
$("#catalogScope").addEventListener("change", event => {
  activeCatalogType = event.target.value === "restaurant" ? "restaurant" : "bakery";
  appearance = catalogAppearances[activeCatalogType];
  productSearch = "";
  $("#productSearch").value = "";
  render();
  renderAppearanceSettings();
});
$("#restaurantEnabled").addEventListener("change", event => { restaurantEnabled = event.target.checked; $("#restaurantEnabledLabel").textContent = restaurantEnabled ? "مفعّل" : "مغلق"; markDirty("تم تعديل ظهور أصناف المطعم — جارٍ الحفظ"); });
$("#productSearch").addEventListener("input", event => { productSearch = event.target.value; render(); });
$("#addProduct").addEventListener("click", () => openProductDialog());
function setMoreActionsOpen(open) {
  $("#moreActionsMenu").classList.toggle("hidden", !open);
  $("#moreActionsTrigger").setAttribute("aria-expanded", String(open));
}
$("#moreActionsTrigger").addEventListener("click", event => { event.stopPropagation(); setMoreActionsOpen($("#moreActionsMenu").classList.contains("hidden")); });
$("#moreActionsMenu").addEventListener("click", () => setMoreActionsOpen(false));
document.addEventListener("click", event => { if (!event.target.closest(".more-actions")) setMoreActionsOpen(false); });
$("#customersPage").addEventListener("click", () => showAdminView("customers"));
$("#availabilityNotificationsPage").addEventListener("click", () => showAdminView("availability"));
$("#advertisementPage").addEventListener("click", () => showAdminView("advertisement"));
$("#productFiltersPage").addEventListener("click", () => showAdminView("filters"));
$("#productSalesPage").addEventListener("click", () => showAdminView("productSales"));
$("#backFromProductSales").addEventListener("click", () => showAdminView("catalog"));
$("#productSalesSearch").addEventListener("input", event => renderProductSalesResults(event.target.value));
$("#productSalesSearch").addEventListener("focus", event => { if (event.target.value) renderProductSalesResults(event.target.value); });
$("#productSalesResults").addEventListener("click", event => {
  const choice = event.target.closest("[data-product-sales-choice]");
  if (!choice) return;
  const product = products.find(item => String(item.id) === String(choice.dataset.productSalesChoice));
  if (!product) return;
  salesSelectedProductId = product.id;
  $("#productSalesSearch").value = product.name || product.nameEn || "";
  $("#productSalesResults").classList.add("hidden");
  renderProductSales();
});
$("#productSalesDateFrom").addEventListener("change", renderProductSales);
$("#productSalesDateTo").addEventListener("change", renderProductSales);
$("#productSalesList").addEventListener("click", event => {
  const button = event.target.closest("[data-view-sales-invoice]");
  if (!button) return;
  openSalesInvoice($("#productSalesList")._salesRecords?.[Number(button.dataset.viewSalesInvoice)]);
});
$("#backFromSalesInvoice").addEventListener("click", () => $("#salesInvoiceDialog").close());
$("#backFromProductFilters").addEventListener("click", () => showAdminView("catalog"));
$("#backFromProductFilterDetail").addEventListener("click", () => showAdminView("filters"));
$("#addProductFilter").addEventListener("click", () => openProductFilterDialog());
$("#editProductFilter").addEventListener("click", () => openProductFilterDialog(productFilterById()));
$("#productFilterForm").addEventListener("submit", event => {
  event.preventDefault();
  const id = clean($("#productFilterId").value);
  const nameAr = clean($("#productFilterNameAr").value), nameEn = clean($("#productFilterNameEn").value);
  if (!nameAr || !nameEn) return toast("اكتب اسم الفلتر باللغتين");
  if (id) {
    const filter = productFilterById(id);
    if (filter) Object.assign(filter, { nameAr, nameEn });
  } else {
    const filter = { id: `filter-${Date.now().toString(36)}`, nameAr, nameEn, products: [], order: productFilters.length + 1 };
    productFilters.push(filter);
    editingProductFilterId = filter.id;
  }
  $("#productFilterDialog").close(); markDirty();
  showAdminView(editingProductFilterId ? "filterDetail" : "filters");
});
$("#productFiltersList").addEventListener("click", event => {
  const open = event.target.closest("[data-open-product-filter]");
  if (open) { editingProductFilterId = open.dataset.openProductFilter; return showAdminView("filterDetail"); }
  const remove = event.target.closest("[data-delete-product-filter]");
  if (!remove || !confirm("حذف هذا الفلتر فقط؟ لن تتغير المنتجات.")) return;
  productFilters = productFilters.filter(filter => filter.id !== remove.dataset.deleteProductFilter); markDirty(); renderProductFilters();
});
$("#addProductsToFilter").addEventListener("click", () => {
  const filter = productFilterById(); if (!filter) return;
  filterProductSearch = ""; $("#filterProductSearch").value = "";
  pendingFilterSelections = new Map(filter.products.map(entry => [entry.productId, clone(entry)]));
  renderFilterProductsDialog(); $("#filterProductsDialog").showModal();
});
$("#filterProductSearch").addEventListener("input", event => { filterProductSearch = event.target.value; renderFilterProductsDialog(); });
$("#filterProductsGrid").addEventListener("change", event => {
  const productInput = event.target.closest("[data-filter-product]");
  if (productInput) {
    const item = products.find(product => String(product.id) === productInput.dataset.filterProduct);
    if (!item) return;
    const steps = filterProductSteps(item);
    if (productInput.checked) {
      pendingFilterSelections.set(String(item.id), { productId: String(item.id), firstStepId: steps[0]?.id || "", optionIds: [], steps: steps.map(step => ({ stepId: step.id, optionIds: [] })) });
      renderFilterProductsDialog();
      if (steps.length) openFilterOptionSteps(item.id);
      return;
    }
    else pendingFilterSelections.delete(productInput.dataset.filterProduct);
    return renderFilterProductsDialog();
  }
});
$("#filterProductsGrid").addEventListener("click", event => {
  const button = event.target.closest("[data-edit-filter-product-options]");
  if (button) openFilterOptionSteps(button.dataset.editFilterProductOptions);
});
$("#filterStepChoices").addEventListener("change", event => {
  const input = event.target.closest("[data-filter-step-option], [data-filter-step-all]");
  if (!input) return;
  const entry = pendingFilterSelections.get(filterStepProductId);
  const item = products.find(product => String(product.id) === filterStepProductId);
  const step = filterProductSteps(item)[filterStepIndex];
  if (!entry || !step) return;
  const current = new Set(filterStepSelection(entry, step.id));
  if (input.matches("[data-filter-step-all]")) {
    const visibleIds = filterStepItems(item, step, entry).map(option => String(option.id));
    visibleIds.forEach(id => input.checked ? current.add(id) : current.delete(id));
  } else input.checked ? current.add(input.value) : current.delete(input.value);
  const saved = entry.steps.find(value => value.stepId === step.id);
  if (saved) saved.optionIds = [...current];
  if (step.id === "options") {
    const linked = entry.steps.find(value => value.stepId === "subOptions");
    if (linked) linked.optionIds = linked.optionIds.filter(value => current.has(String(value).split("::")[0]));
  }
  entry.optionIds = filterStepSelection(entry, entry.firstStepId);
  pendingFilterSelections.set(entry.productId, entry);
  renderFilterOptionStep();
});
$("#filterStepBack").addEventListener("click", () => { if (filterStepIndex > 0) { filterStepIndex--; renderFilterOptionStep(); } });
$("#filterStepNext").addEventListener("click", () => {
  const item = products.find(product => String(product.id) === filterStepProductId);
  const steps = filterProductSteps(item);
  const entry = pendingFilterSelections.get(filterStepProductId);
  const step = steps[filterStepIndex];
  const choices = filterStepItems(item, step, entry);
  if (choices.length && !filterStepSelection(entry, step.id).length) return toast(`حدد خياراً واحداً على الأقل في «${step.titleAr || "هذه الصفحة"}»`);
  if (filterStepIndex < steps.length - 1) { filterStepIndex++; return renderFilterOptionStep(); }
  $("#filterOptionStepsDialog").close();
  renderFilterProductsDialog();
});
$("#saveFilterProducts").addEventListener("click", () => {
  const filter = productFilterById(); if (!filter) return;
  for (const entry of pendingFilterSelections.values()) {
    const product = products.find(item => String(item.id) === entry.productId);
    for (const step of filterProductSteps(product)) {
      if (filterStepItems(product, step, entry).length && !filterStepSelection(entry, step.id).length) return toast(`أكمل خيارات المنتج «${product.name}» قبل الحفظ`);
    }
  }
  filter.products = [...pendingFilterSelections.values()]; $("#filterProductsDialog").close(); markDirty(); renderProductFilterDetail();
});
$("#productFilterSelectedList").addEventListener("click", event => {
  const button = event.target.closest("[data-remove-filter-product]"); if (!button) return;
  const filter = productFilterById(); if (!filter) return;
  filter.products = filter.products.filter(entry => entry.productId !== button.dataset.removeFilterProduct); markDirty(); renderProductFilterDetail();
});
$("#backFromAdvertisement").addEventListener("click", () => showAdminView("catalog"));
$("#advertisementTargetType").addEventListener("change", renderAdvertisementEditor);
$("#advertisementEnabled").addEventListener("change", event => {
  if (!event.target.checked) {
    disableAdvertisementImmediately();
    toast("تم إيقاف الإعلان وحفظه فوراً");
  }
});
$("#advertisementProductSearch").addEventListener("input", event => { $("#advertisementProduct").value = ""; renderAdvertisementProductResults(event.target.value); });
$("#advertisementProductResults").addEventListener("click", event => { const choice = event.target.closest("[data-advertisement-product-choice]"); if (!choice) return; const product = products.find(item => item.id === choice.dataset.advertisementProductChoice); $("#advertisementProduct").value = product?.id || ""; $("#advertisementProductSearch").value = product?.name || ""; $("#advertisementProductResults").innerHTML = product ? `<div style="display:flex;align-items:center;gap:10px;padding:8px"><img src="${escapeHtml(imageSource(product))}" alt="" style="width:46px;height:46px;border-radius:9px;object-fit:cover"><b>${escapeHtml(product.name)}</b></div>` : ""; });
$("#advertisementImage").addEventListener("change", async event => { const file = event.target.files?.[0]; if (!file) return; try { advertisement.image = await optimizeImage(file, "advertisement"); renderAdvertisementEditor(); toast("تم رفع صورة الإعلان"); } catch (error) { toast(error.message || "تعذر رفع الصورة"); } });
$("#advertisementForm").addEventListener("submit", event => { event.preventDefault(); advertisement = { ...normalizeAdvertisement(advertisement), enabled: $("#advertisementEnabled").checked, size: $("#advertisementSize").value, targetType: $("#advertisementTargetType").value, productId: $("#advertisementProduct").value, link: clean($("#advertisementLink").value) }; if (advertisement.enabled && !advertisement.image) return toast("أضف صورة الإعلان أولاً"); if (advertisement.enabled && advertisement.targetType === "product" && !advertisement.productId) return toast("اختر المنتج المطلوب"); if (advertisement.enabled && advertisement.targetType === "link" && !advertisement.link) return toast("أدخل الرابط المطلوب"); markDirty("جارٍ حفظ الإعلان…"); toast("تم حفظ الإعلان"); });
$("#availabilityNotificationsList").addEventListener("click", async event => {
  const menuButton = event.target.closest("[data-availability-menu]");
  if (menuButton) {
    event.stopPropagation();
    const popover = menuButton.nextElementSibling, wasHidden = popover.classList.contains("hidden");
    $$(".availability-tile-popover").forEach(item => item.classList.add("hidden"));
    popover.classList.toggle("hidden", !wasHidden);
    return;
  }
  const deleteButton = event.target.closest("[data-availability-delete]");
  if (deleteButton) {
    event.stopPropagation();
    const group = availabilityGroups().find(item => item.productId === deleteButton.dataset.availabilityDelete);
    if (!confirm(`حذف قائمة التبليغ لمنتج «${group?.productName || ""}» (${group?.entries.length || 0} طلب)؟ لا يمكن التراجع.`)) return;
    deleteButton.disabled = true;
    try { await availabilityAction("/admin/availability-notifications/remove-product", { productId: deleteButton.dataset.availabilityDelete }); await loadAvailabilityNotifications(); toast("تم حذف قائمة التبليغ"); }
    catch (error) { deleteButton.disabled = false; alert(error.message); }
    return;
  }
  const tile = event.target.closest("[data-availability-product]");
  if (tile) openAvailabilityDetail(tile.dataset.availabilityProduct);
});
$("#availabilityNotificationsList").addEventListener("keydown", event => {
  const tile = event.target.closest("[data-availability-product]");
  if (tile && event.target === tile && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); openAvailabilityDetail(tile.dataset.availabilityProduct); }
});
document.addEventListener("click", () => $$(".availability-tile-popover").forEach(item => item.classList.add("hidden")));
$("#availabilityDetailBack").addEventListener("click", () => openAvailabilityDetail(""));
$("#availabilitySendNow").addEventListener("click", async event => {
  const button = event.currentTarget;
  if (!confirm("إرسال رسالة واتساب لكل عميل لم يُرسل له بعد؟")) return;
  button.disabled = true; button.textContent = "جارٍ الإرسال…";
  try { const result = await availabilityAction("/admin/availability-notifications/send", { productId: availabilityDetailProductId }); toast(`تم الإرسال: ${result.sent}${result.failed ? ` · فشل: ${result.failed}` : ""}`); }
  catch (error) { alert(error.message); }
  button.disabled = false;
  await loadAvailabilityNotifications();
});
$$("[data-availability-export]").forEach(button => button.addEventListener("click", () => button.dataset.availabilityExport === "xlsx" ? downloadAvailabilityExcel().catch(error => alert(error.message)) : downloadAvailabilityPdf()));
$("#backFromAvailabilityNotifications").addEventListener("click", () => showAdminView("catalog"));
$("#backToCatalog").addEventListener("click", () => showAdminView("catalog"));
$("#liveVisitorsPage").addEventListener("click", showLiveVisitorsView);
$("#backFromLiveVisitors").addEventListener("click", () => showAdminView("catalog"));
$("#deliveryAreasPage").addEventListener("click", showDeliveryAreasView);
$("#backFromDeliveryAreas").addEventListener("click", () => showAdminView("catalog"));
$("#addDeliveryArea").addEventListener("click", () => openDeliveryAreaDialog());
$("#deliveryAreaForm").addEventListener("submit", saveDeliveryArea);
$("#deliveryAreaSearch").addEventListener("input", renderDeliveryAreas);
$("#deliveryAreaList").addEventListener("click", event => {
  const editButton = event.target.closest("[data-edit-delivery-area]");
  if (editButton) return openDeliveryAreaDialog(deliveryAreas.find(area => area.id === editButton.dataset.editDeliveryArea));
  const deleteButton = event.target.closest("[data-delete-delivery-area]");
  if (!deleteButton) return;
  const area = deliveryAreas.find(item => item.id === deleteButton.dataset.deleteDeliveryArea);
  if (!area || !confirm(`حذف منطقة ${area.nameAr}؟`)) return;
  deliveryAreas = deliveryAreas.filter(item => item.id !== area.id);
  renderDeliveryAreas();
  markDirty("تم حذف منطقة التوصيل — جارٍ الحفظ");
});
$("#deliveryAreaList").addEventListener("change", event => {
  const restaurantInput = event.target.closest("[data-delivery-area-restaurant-price]");
  if (restaurantInput) {
    const area = deliveryAreas.find(item => item.id === restaurantInput.dataset.deliveryAreaRestaurantPrice);
    if (!area) return;
    const raw = clean(restaurantInput.value);
    if (raw === "") delete area.restaurantPrice;
    else {
      const value = Number(raw);
      if (!Number.isFinite(value) || value < 0) return renderDeliveryAreas();
      area.restaurantPrice = value;
    }
    return markDirty("تم تعديل سعر توصيل المطعم — جارٍ الحفظ");
  }
  const input = event.target.closest("[data-delivery-area-price]");
  if (!input) return;
  const area = deliveryAreas.find(item => item.id === input.dataset.deliveryAreaPrice);
  const price = Number(input.value);
  if (!area || !Number.isFinite(price) || price < 0) return renderDeliveryAreas();
  area.price = price;
  markDirty("تم تعديل سعر التوصيل — جارٍ الحفظ");
});
$("#customerSearch").addEventListener("input", renderCustomers);
$("#customerList").addEventListener("click", event => {
  const button = event.target.closest("[data-view-customer]");
  if (button) openCustomerDetails(button.dataset.viewCustomer);
});
$("#categoryForm").addEventListener("submit", saveCategory);
$("#categorySectionImage").addEventListener("change", event => {
  const file = event.target.files?.[0];
  if (!file) return;
  renderCategorySectionImagePreview(URL.createObjectURL(file));
});
$("#removeCategorySectionImage").addEventListener("click", () => {
  $("#categorySectionImageUrl").value = "";
  $("#categorySectionImage").value = "";
  renderCategorySectionImagePreview("");
});
$("#productForm").addEventListener("submit", saveProduct);
for (const field of [$("#productPrice"), $("#productSalePrice")]) {
  field.addEventListener("input", () => $("#productSalePrice").setCustomValidity(""));
}
$("#productInventoryEnabled").addEventListener("change", renderInventoryFields);
$("#assignProductsForm").addEventListener("submit", assignProductsToCategory);
$("#assignProductSearch").addEventListener("input", renderUnassignedProducts);
$("#unassignedProductList").addEventListener("change", event => {
  const input = event.target.closest("input[type='checkbox']");
  if (!input) return;
  if (input.checked) selectedUnassignedProducts.add(input.value);
  else selectedUnassignedProducts.delete(input.value);
  renderUnassignedProducts();
});
$("#unassignedProductList").addEventListener("click", event => {
  const button = event.target.closest("[data-toggle-unassigned-product]");
  if (button) toggleProductActive(button.dataset.toggleUnassignedProduct);
});
$("#deleteCategoryKeepProducts").addEventListener("click", () => {
  if (pendingDeleteCategoryId) deleteCategory(pendingDeleteCategoryId, false);
});
$("#deleteCategoryWithProducts").addEventListener("click", () => {
  if (pendingDeleteCategoryId) deleteCategory(pendingDeleteCategoryId, true);
});
document.querySelectorAll("[data-close-dialog]").forEach((button) => {
  button.addEventListener("click", () => {
    const dialog = document.getElementById(button.dataset.closeDialog);
    if (dialog?.open) dialog.close();
  });
});
$("#saveDraft").addEventListener("click", saveDraft);
$("#saveAppearance").addEventListener("click", () => {
  saveToالخادم().then(() => toast("تم حفظ مظهر الواجهة في الخادم")).catch(() => undefined);
});
$("#heroImageInput").addEventListener("change", event => uploadHeroImage(event.target.files?.[0]));
$("#removeHeroImage").addEventListener("click", removeHeroImage);
["heroPositionX", "heroPositionY"].forEach(id => {
  $(`#${id}`).addEventListener("input", event => {
    appearance[id] = validPercent(event.target.value, DEFAULT_APPEARANCE[id]);
    renderAppearanceSettings();
  });
  $(`#${id}`).addEventListener("change", () => markDirty("تم تعديل موضع صورة الواجهة — جارٍ الحفظ"));
});
$("#resetData").addEventListener("click", resetDraft);
$("#exportData").addEventListener("click", exportData);
$("#importData").addEventListener("change", (event) => importJson([...event.target.files]));
$("#productImages").addEventListener("change", (event) => {
  addImageFiles([...event.target.files]);
  event.target.value = "";
});
$("#addImageUrl").addEventListener("click", addImageUrl);
$("#productOptionsEnabled").addEventListener("change", renderProductOptions);
$("#productMinimumOrderEnabled").addEventListener("change", renderMinimumOrderFields);
$("#productMinimumOrderQuantity").addEventListener("input", event => { event.target.value = normalizeEnglishDigits(event.target.value); });
$("#productPreparationTwoPeriods").addEventListener("change", renderPreparationFields);
["productPreparationFirst", "productPreparationSecond"].forEach(id => $("#" + id).addEventListener("input", event => { event.target.value = normalizeEnglishDigits(event.target.value); }));
$("#productOptionsPriceBased").addEventListener("change", event => {
  if (event.target.checked) $("#productOptionsRequired").checked = true;
  renderProductOptions();
});
$("#productOptionsMultiple").addEventListener("change", renderProductOptions);
$("#productOptionsMaxSelections").addEventListener("input", event => { event.target.value = normalizeEnglishDigits(event.target.value); });
$("#productOptionsPreparationEnabled").addEventListener("change", renderProductOptions);
$("#productOptionsImagesEnabled").addEventListener("change", renderProductOptions);
$("#productOptionsNestedEnabled").addEventListener("change", event => {
  if (event.target.checked) {
    $("#productOptionsRequired").checked = true;
    $("#productOptionsMultiple").checked = false;
    $("#productOptionsPriceBased").checked = true;
  }
  renderProductOptions();
});
$("#productOptionsThirdLevelEnabled").addEventListener("change", event => {
  if (event.target.checked) {
    $("#productOptionsNestedEnabled").checked = true;
    $("#productOptionsRequired").checked = true;
    $("#productOptionsPriceBased").checked = true;
  }
  renderProductOptions();
});
$("#productOptionsMinimumEnabled").addEventListener("change", event => {
  if (event.target.checked) $("#productOptionsQuantityEnabled").checked = true;
  renderProductOptions();
});
$("#productOptionsQuantityEnabled").addEventListener("change", renderProductOptions);
$("#productOptionsMultipleStep").addEventListener("change", renderProductOptions);
$("#productOptionsQuantityStep").addEventListener("change", renderProductOptions);
$("#copyProductOptions").addEventListener("click", () => {
  const options = readProductOptions();
  if (!options) return toast("فعّل خيارات المنتج وأضف خياراً واحداً على الأقل لنسخها");
  if (options === undefined) return;
  copiedProductOptions = cloneOptions(options);
  localStorage.setItem(optionsClipboardKey, JSON.stringify(copiedProductOptions));
  updateOptionsClipboardButton();
  toast("تم نسخ الخيارات بكل إعداداتها");
});
$("#pasteProductOptions").addEventListener("click", () => {
  if (!copiedProductOptions) return;
  const options = cloneOptionsForProduct(copiedProductOptions);
  $("#productOptionsEnabled").checked = true;
  $("#productOptionsRequired").checked = options.required === true;
  $("#productOptionsMultiple").checked = options.multiple === true;
  $("#productOptionsPriceBased").checked = options.priceBased === true;
  $("#productOptionsPreparationEnabled").checked = options.preparationEnabled === true;
  $("#productOptionsImagesEnabled").checked = options.imagesEnabled === true;
  $("#productOptionsNestedEnabled").checked = options.nestedEnabled === true;
  $("#productOptionsThirdLevelEnabled").checked = options.thirdLevelEnabled === true;
  $("#productOptionsMinimumEnabled").checked = options.minimumPerOptionEnabled === true;
  $("#productOptionsQuantityEnabled").checked = options.optionQuantityEnabled === true;
  $("#productOptionsDetailsLine").checked = options.detailsLine === true;
  $("#productOptionsTitleAr").value = options.titleAr || "";
  $("#productOptionsTitleEn").value = options.titleEn || "";
  $("#productOptionsMaxSelections").value = options.maxSelections || 2;
  $("#productOptionsMultipleStep").value = options.multipleStep || 1;
  $("#productOptionsQuantityStep").value = options.quantityStep || 1;
  editingSelectionFlow = null;
  editingProductOptions = options.items || [];
  renderProductOptions();
  toast("تم لصق الخيارات — احفظ المنتج لإتمام التغيير");
});
$("#addProductOption").addEventListener("click", () => {
  editingSelectionFlow = null;
  editingProductOptions.push({ id: `option-${Date.now()}-${editingProductOptions.length}`, nameAr: "", nameEn: "", price: 0, preparation: { first: 2, unit: "hour", hasSecond: false, second: null, secondUnit: "hour" }, subOptions: [] });
  renderProductOptions();
});
$("#productOptionItems").addEventListener("click", event => {
  const addSubButton = event.target.closest("[data-add-sub-option]");
  const addThirdButton = event.target.closest("[data-add-third-option]");
  const copySubButton = event.target.closest("[data-copy-sub-options]");
  const pasteSubButton = event.target.closest("[data-paste-sub-options]");
  const removeSubButton = event.target.closest("[data-remove-sub-option]");
  const removeThirdButton = event.target.closest("[data-remove-third-option]");
  if (addThirdButton) {
    syncEditingProductOptions();
    const [optionIndex, subIndex] = addThirdButton.dataset.addThirdOption.split("-").map(Number);
    const subOption = editingProductOptions[optionIndex]?.subOptions?.[subIndex];
    if (!subOption) return;
    subOption.subOptions = Array.isArray(subOption.subOptions) ? subOption.subOptions : [];
    subOption.subOptions.push({ id: `third-option-${Date.now()}-${subOption.subOptions.length}`, nameAr: "", nameEn: "", price: 0 });
    return renderProductOptions(false);
  }
  if (addSubButton) {
    syncEditingProductOptions();
    const option = editingProductOptions[Number(addSubButton.dataset.addSubOption)];
    option.subOptions = Array.isArray(option.subOptions) ? option.subOptions : [];
    option.subOptions.push({ id: `sub-option-${Date.now()}-${option.subOptions.length}`, nameAr: "", nameEn: "", price: 0, subOptions: [] });
    return renderProductOptions(false);
  }
  if (copySubButton) {
    syncEditingProductOptions();
    const option = editingProductOptions[Number(copySubButton.dataset.copySubOptions)];
    if (!option?.subOptions?.length) return toast("أضف خياراً فرعياً واحداً على الأقل لنسخها");
    copiedSubOptions = cloneOptions(option.subOptions);
    localStorage.setItem(subOptionsClipboardKey, JSON.stringify(copiedSubOptions));
    renderProductOptions(false);
    return toast("تم نسخ الخيارات الفرعية بكل إعداداتها");
  }
  if (pasteSubButton) {
    if (!copiedSubOptions?.length) return toast("انسخ الخيارات الفرعية أولاً ثم الصقها هنا");
    syncEditingProductOptions();
    const optionIndex = Number(pasteSubButton.dataset.pasteSubOptions);
    const option = editingProductOptions[optionIndex];
    if (!option) return;
    option.subOptions = Array.isArray(option.subOptions) ? option.subOptions : [];
    option.subOptions.push(...cloneSubOptionsForParent(copiedSubOptions, optionIndex));
    renderProductOptions(false);
    return toast("تم لصق الخيارات الفرعية داخل الخيار المرتبط");
  }
  if (removeSubButton) {
    syncEditingProductOptions();
    const [optionIndex, subIndex] = removeSubButton.dataset.removeSubOption.split("-").map(Number);
    editingProductOptions[optionIndex]?.subOptions?.splice(subIndex, 1);
    return renderProductOptions(false);
  }
  if (removeThirdButton) {
    syncEditingProductOptions();
    const [optionIndex, subIndex, thirdIndex] = removeThirdButton.dataset.removeThirdOption.split("-").map(Number);
    editingProductOptions[optionIndex]?.subOptions?.[subIndex]?.subOptions?.splice(thirdIndex, 1);
    return renderProductOptions(false);
  }
  const button = event.target.closest("[data-remove-option]");
  if (!button) return;
  syncEditingProductOptions();
  editingProductOptions.splice(Number(button.dataset.removeOption), 1);
  renderProductOptions(false);
});
$("#productOptionItems").addEventListener("change", async event => {
  const input = event.target.closest("[data-option-image-file]");
  const file = input?.files?.[0];
  if (!input || !file) return;
  const index = Number(input.dataset.optionImageFile);
  try {
    editingProductOptions[index].image = await optimizeImage(file, $("#productId").value || "new-product");
    renderProductOptions();
  } catch (error) { toast(error.message || "تعذر رفع الصورة"); }
});
$("#productOptionItems").addEventListener("input", event => {
  const input = event.target.closest("[data-option-prep]");
  if (input) input.value = normalizeEnglishDigits(input.value);
});

$("#imageList").addEventListener("click", (event) => {
  const removeButton = event.target.closest("[data-remove-image]");
  const primaryButton = event.target.closest("[data-primary-image]");
  if (removeButton) {
    const [removed] = editingImages.splice(Number(removeButton.dataset.removeImage), 1);
    if (removed) pendingImageDeletes.add(removed);
    renderImageEditor();
  }
  if (primaryButton) {
    const [selected] = editingImages.splice(Number(primaryButton.dataset.primaryImage), 1);
    editingImages.unshift(selected);
    renderImageEditor();
  }
});

$("#categoryList").addEventListener("click", (event) => {
  const linkHeadingButton = event.target.closest("[data-link-heading]");
  const moveHeadingButton = event.target.closest("[data-move-heading]");
  const addProductButton = event.target.closest("[data-add-product]");
  const duplicateCategoryButton = event.target.closest("[data-duplicate-category]");
  const editCategoryButton = event.target.closest("[data-edit-category]");
  const deleteCategoryButton = event.target.closest("[data-delete-category]");
  const toggleCategoryButton = event.target.closest("[data-toggle-category]");
  const duplicateProductButton = event.target.closest("[data-duplicate-product]");
  const editProductButton = event.target.closest("[data-edit-product]");
  const deleteProductButton = event.target.closest("[data-delete-product]");
  const toggleProductButton = event.target.closest("[data-toggle-product]");
  const availabilityButton = event.target.closest("[data-toggle-availability]");
  const moveTreeSubheadingButton = event.target.closest("[data-move-tree-subheading]");
  const moveTreeCategoryButton = event.target.closest("[data-move-tree-category]");
  const treeCategoryToggle = event.target.closest("[data-tree-category-toggle]");
  if (availabilityButton) { const product = products.find(item => item.id === availabilityButton.dataset.toggleAvailability); return setProductAvailability(product?.id, product?.availability?.status === "unavailable" ? "unavailable" : "sold_out", product?.availability?.status === "available"); }
  const removeProductButton = event.target.closest("[data-remove-product-category]");
  if (moveTreeSubheadingButton) {
    const heading = headings.find(item => item.id === moveTreeSubheadingButton.dataset.moveTreeSubheading);
    const list = heading?.subheadings || [];
    const index = Number(moveTreeSubheadingButton.dataset.treeSubheadingIndex);
    const next = index + (moveTreeSubheadingButton.dataset.direction === "up" ? -1 : 1);
    if (next >= 0 && next < list.length) { [list[index], list[next]] = [list[next], list[index]]; markDirty(); render(); }
    return;
  }
  if (moveTreeCategoryButton) {
    const heading = headings.find(item => item.id === moveTreeCategoryButton.dataset.moveTreeCategory);
    const group = heading?.subheadings?.[Number(moveTreeCategoryButton.dataset.treeGroupIndex)];
    const list = group?.categoryIds || [];
    const index = Number(moveTreeCategoryButton.dataset.treeCategoryIndex);
    const next = index + (moveTreeCategoryButton.dataset.direction === "up" ? -1 : 1);
    if (next >= 0 && next < list.length) { [list[index], list[next]] = [list[next], list[index]]; markDirty(); render(); }
    return;
  }
  if (moveHeadingButton) { const heading = headings.find(item => item.id === moveHeadingButton.dataset.moveHeading); const list = [...scopedCategories().map(item => ({ type: "category", item })), ...headings.slice().map(item => ({ type: "heading", item }))].sort((a, b) => Number(a.item.order) - Number(b.item.order) || (a.type === "heading" ? -1 : 1)); const index = list.findIndex(item => item.type === "heading" && item.item.id === heading?.id); const next = index + (moveHeadingButton.dataset.direction === "up" ? -1 : 1); if (heading && next >= 0 && next < list.length) { const target = list[next]; heading.order = target.type === "category" ? Number(target.item.order) + (moveHeadingButton.dataset.direction === "up" ? -0.5 : 0.5) : target.item.order; markDirty(); render(); } return; }
  if (linkHeadingButton) { const heading = headings.find(item => item.id === linkHeadingButton.dataset.linkHeading); if (!heading) return; editingHeadingId = heading.id; editingSubheadings = Array.isArray(heading.subheadings) ? JSON.parse(JSON.stringify(heading.subheadings)) : []; $("#headingLinkTitle").textContent = heading.nameAr; $("#enableSubheadings").checked = editingSubheadings.length > 0; $("#subheadingEditor").classList.toggle("hidden", !editingSubheadings.length); $("#directHeadingLink").classList.toggle("hidden", Boolean(editingSubheadings.length)); $("#headingCategoryChoices").classList.add("hidden"); $("#headingCategoryChoices").innerHTML = scopedCategories().map(category => `<label class="heading-category-choice"><input type="checkbox" value="${escapeHtml(category.id)}" ${(heading.categoryIds || []).includes(category.id) ? "checked" : ""}><span>${escapeHtml(category.nameAr)} <small>${escapeHtml(category.nameEn)}</small></span></label>`).join(""); renderSubheadingColumns(); $("#headingLinkDialog").showModal(); return; }
  if (addProductButton) return openAssignProductsDialog(addProductButton.dataset.addProduct);
  if (duplicateCategoryButton) return duplicateCategory(duplicateCategoryButton.dataset.duplicateCategory);
  if (editCategoryButton) return openCategoryDialog(categories.find((category) => category.id === editCategoryButton.dataset.editCategory));
  if (deleteCategoryButton) return requestDeleteCategory(deleteCategoryButton.dataset.deleteCategory);
  if (toggleCategoryButton) return toggleCategoryActive(toggleCategoryButton.dataset.toggleCategory);
  if (duplicateProductButton) return duplicateProduct(duplicateProductButton.dataset.duplicateProduct);
  if (editProductButton) return openProductDialog(products.find((product) => product.id === editProductButton.dataset.editProduct));
  if (deleteProductButton) return deleteProduct(deleteProductButton.dataset.deleteProduct);
  if (toggleProductButton) return toggleProductActive(toggleProductButton.dataset.toggleProduct);
  if (removeProductButton) return removeProductFromCategory(removeProductButton.dataset.removeProductCategory);
  if (event.target.closest("button,.drag-handle")) return;
  if (treeCategoryToggle) {
    const id = treeCategoryToggle.dataset.treeCategoryToggle;
    openCategories.has(id) ? openCategories.delete(id) : openCategories.add(id);
    render();
    return;
  }
  const headingToggle = event.target.closest("[data-heading-toggle]");
  if (headingToggle) {
    const id = headingToggle.dataset.headingToggle;
    openHeadings.has(id) ? openHeadings.delete(id) : openHeadings.add(id);
    render();
    return;
  }
  const subheadingToggle = event.target.closest("[data-subheading-toggle]");
  if (subheadingToggle) {
    const id = subheadingToggle.dataset.subheadingToggle;
    openSubheadings.has(id) ? openSubheadings.delete(id) : openSubheadings.add(id);
    render();
    return;
  }
  const header = event.target.closest(".category-head");
  if (!header) return;
  const categoryCard = header.closest(".category-card");
  if (categoryCard?.classList.contains("heading-card")) return;
  const id = categoryCard?.dataset.categoryId;
  if (!id) return;
  openCategories.has(id) ? openCategories.delete(id) : openCategories.add(id);
  header.closest(".category-card").classList.toggle("open", openCategories.has(id));
});

$("#categoryList").addEventListener("change", event => {
  const select = event.target.closest("[data-availability-select]");
  if (!select) return;
  setProductAvailability(select.dataset.availabilitySelect, select.value, true);
});

// Pointer-based sorting (mouse, touch and pen). The dragged card follows the
// pointer, its neighbours slide aside to show where it will land, and the page
// scrolls by itself near the top or bottom edge. Cards are placed with CSS
// `order`, so the visual order is read from their positions, not the DOM.
function sortGroupFor(kind, source) {
  if (kind === "product") return $$(`.product-row[data-category-id="${CSS.escape(source.dataset.categoryId || "")}"]`, source.parentElement);
  if (source.dataset.treeHeadingId) return $$(`.category-card[data-tree-heading-id="${CSS.escape(source.dataset.treeHeadingId)}"][data-tree-group-index="${CSS.escape(source.dataset.treeGroupIndex)}"]`, source.parentElement);
  return $$(":scope > .category-card", $("#categoryList"));
}

function applyReorder(state, target, position) {
  if (state.kind === "category" && state.treeHeadingId) {
    const heading = headings.find(item => item.id === state.treeHeadingId);
    const ids = state.treeGroupIndex === "direct"
      ? heading?.categoryIds
      : heading?.subheadings?.[Number(state.treeGroupIndex)]?.categoryIds;
    const sourceIndex = ids?.indexOf(state.id);
    const targetIndex = ids?.indexOf(target.dataset.categoryId);
    if (sourceIndex >= 0 && targetIndex >= 0) {
      ids.splice(sourceIndex, 1);
      const insertAt = ids.indexOf(target.dataset.categoryId) + (position === "after" ? 1 : 0);
      ids.splice(insertAt, 0, state.id);
    }
  } else if (state.kind === "category" || state.kind === "heading") {
    reorderCatalogEntry(state.kind, state.id, target.classList.contains("heading-card") ? "heading" : "category", target.dataset.headingId || target.dataset.categoryId, position);
  } else {
    reorderProduct(state.id, target.dataset.productId, state.categoryId, position);
  }
}

let sortState = null;

function sortPageY(clientY) { return clientY + window.scrollY; }

function updateSortPositions() {
  const state = sortState;
  const offset = sortPageY(state.clientY) - state.startPageY;
  state.source.style.transform = `translate3d(0, ${offset}px, 0)`;
  const center = state.sourceTop + state.sourceHeight / 2 + offset;
  let index = state.sourceIndex;
  state.items.forEach((item, itemIndex) => {
    if (itemIndex === state.sourceIndex) return;
    let shift = 0;
    if (itemIndex < state.sourceIndex && center < item.center) { shift = state.shift; index = Math.min(index, itemIndex); }
    if (itemIndex > state.sourceIndex && center > item.center) { shift = -state.shift; index = Math.max(index, itemIndex); }
    if (item.shift !== shift) { item.shift = shift; item.element.style.transform = shift ? `translate3d(0, ${shift}px, 0)` : ""; }
  });
  state.index = index;
}

function autoScrollSort() {
  if (!sortState?.active) return;
  const headerBottom = $(".topbar")?.getBoundingClientRect().bottom || 0;
  const edge = 90, y = sortState.clientY;
  let speed = 0;
  if (y < headerBottom + edge) speed = -Math.ceil((headerBottom + edge - y) / 5);
  else if (y > window.innerHeight - edge) speed = Math.ceil((y - (window.innerHeight - edge)) / 5);
  // "instant": the page uses smooth scrolling, which would lag behind the pointer.
  if (speed) { window.scrollBy({ top: Math.max(-24, Math.min(24, speed)), behavior: "instant" }); updateSortPositions(); }
  sortState.frame = requestAnimationFrame(autoScrollSort);
}

function beginSort() {
  const state = sortState;
  state.active = true;
  const ordered = sortGroupFor(state.kind, state.source)
    .map(element => ({ element, rect: element.getBoundingClientRect() }))
    .sort((a, b) => a.rect.top - b.rect.top);
  state.sourceIndex = ordered.findIndex(item => item.element === state.source);
  state.index = state.sourceIndex;
  state.items = ordered.map(({ element, rect }) => ({ element, center: sortPageY(rect.top) + rect.height / 2, height: rect.height, shift: 0 }));
  const sourceRect = ordered[state.sourceIndex].rect;
  const neighbour = ordered[state.sourceIndex + 1] || ordered[state.sourceIndex - 1];
  const gap = neighbour ? Math.max(0, neighbour.rect.top > sourceRect.top ? neighbour.rect.top - sourceRect.bottom : sourceRect.top - neighbour.rect.bottom) : 0;
  state.sourceTop = sortPageY(sourceRect.top);
  state.sourceHeight = sourceRect.height;
  state.gap = gap;
  state.shift = sourceRect.height + gap;
  state.items.forEach(item => item.element.classList.add("sort-sibling"));
  state.source.classList.remove("sort-sibling");
  state.source.classList.add("sort-dragging");
  document.body.classList.add("is-sorting");
  state.frame = requestAnimationFrame(autoScrollSort);
}

function finishSort(cancelled = false) {
  const state = sortState;
  if (!state) return;
  sortState = null;
  cancelAnimationFrame(state.frame);
  state.handle.releasePointerCapture?.(state.pointerId);
  if (!state.active) return;
  const moved = !cancelled && state.index !== state.sourceIndex;
  const cleanup = () => {
    document.body.classList.remove("is-sorting");
    state.items.forEach(item => { item.element.classList.remove("sort-sibling", "sort-dragging", "sort-settling"); item.element.style.transform = ""; });
  };
  if (!moved) {
    state.source.classList.add("sort-settling");
    state.items.forEach(item => { item.element.style.transform = ""; });
    setTimeout(cleanup, 180);
    return;
  }
  // Glide the card into the gap, then save and redraw in the new order.
  const passed = state.items.slice(Math.min(state.index, state.sourceIndex), Math.max(state.index, state.sourceIndex) + 1).filter(item => item.element !== state.source);
  const landing = (state.index > state.sourceIndex ? 1 : -1) * passed.reduce((total, item) => total + item.height + state.gap, 0);
  state.source.classList.add("sort-settling");
  state.source.style.transform = `translate3d(0, ${landing}px, 0)`;
  const target = state.items[state.index].element;
  setTimeout(() => {
    applyReorder(state, target, state.index > state.sourceIndex ? "after" : "before");
    cleanup();
    markDirty();
    render();
    toast("تم تحديث الترتيب");
  }, 180);
}

$("#categoryList").addEventListener("dragstart", event => { if (event.target.closest("[data-drag-kind]")) event.preventDefault(); });

$("#categoryList").addEventListener("pointerdown", event => {
  const handle = event.target.closest("[data-drag-kind]");
  if (!handle || event.button !== 0 || sortState) return;
  const kind = handle.dataset.dragKind;
  const source = kind === "product" ? handle.closest(".product-row") : handle.closest(".category-card");
  if (!source) return;
  event.preventDefault();
  handle.setPointerCapture?.(event.pointerId);
  sortState = {
    kind, handle, source, pointerId: event.pointerId,
    id: handle.dataset.dragId,
    categoryId: handle.dataset.dragCategory || "",
    treeHeadingId: source.dataset.treeHeadingId || "",
    treeGroupIndex: source.dataset.treeGroupIndex || "",
    startClientY: event.clientY, clientY: event.clientY, startPageY: sortPageY(event.clientY), active: false
  };
});

window.addEventListener("pointermove", event => {
  if (!sortState || event.pointerId !== sortState.pointerId) return;
  sortState.clientY = event.clientY;
  if (!sortState.active) {
    if (Math.abs(event.clientY - sortState.startClientY) < 4) return;
    beginSort();
  }
  event.preventDefault();
  updateSortPositions();
}, { passive: false });

window.addEventListener("pointerup", event => { if (sortState && event.pointerId === sortState.pointerId) finishSort(); });
window.addEventListener("pointercancel", event => { if (sortState && event.pointerId === sortState.pointerId) finishSort(true); });
window.addEventListener("keydown", event => { if (event.key === "Escape" && sortState?.active) finishSort(true); });

initializeAdmin();
setInterval(renderLiveVisitors, 10000);
