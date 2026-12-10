// restaurant-twins.js — نسخة المطعم المنفصلة من الأغلفة.
// الغلاف الأصلي (للمخبز) فيه sites: "bakery" | "restaurant" | "both".
// لما يكون للمطعم أو للاثنين، ينبني له غلاف توأم (twinOf = id الأصل، catalogType = restaurant)
// فيه نسخ مستقلة من أقسام المخبز ومنتجاتها (id يبدأ بـ rt-). أقسام المطعم الأصلية ما تنسخ.
// الأغلفة والأقسام وترتيب المنتجات فيها مستقلة بين المخبز والمطعم، وطلب أي نسخة = طلب مطعم.
// بيانات المنتج نفسه (الاسم، السعر، الصور، الوصف، الخيارات…) مشتركة: تعديلها بأي جهة يوصل للثانية (syncProductTwins).
// نفس الملف يشتغل في الإدارة (window.RestaurantTwins) وفي سكربت النقل على السيرفر (require).
(function (root) {
  const PREFIX = "rt-";
  const twinId = id => `${PREFIX}${id}`;
  const clone = value => JSON.parse(JSON.stringify(value));
  const isRestaurant = entry => entry?.catalogType === "restaurant";
  const same = (a, b) => String(a) === String(b);

  // وين يطلع الغلاف: الأصل حسب sites، والتوأم أو غلاف المطعم الخاص = المطعم.
  function coverSites(cover) {
    if (!cover) return "bakery";
    if (cover.twinOf || isRestaurant(cover)) return "restaurant";
    return cover.sites === "restaurant" || cover.sites === "both" ? cover.sites : "bakery";
  }
  function twinOfCover(catalog, coverId) {
    return (catalog.covers || []).find(cover => same(cover.twinOf, coverId)) || null;
  }
  // غلاف المطعم يطلع في موقع المطعم؟ التوأم يتبع إعداد الأصل (لو صار «للمخبز» يختفي بدون ما ينحذف).
  function restaurantCoverShown(catalog, cover) {
    if (!cover || !(cover.twinOf || isRestaurant(cover))) return false;
    if (!cover.twinOf) return true;
    const original = (catalog.covers || []).find(item => same(item.id, cover.twinOf));
    return !original || coverSites(original) !== "bakery";
  }
  function bakeryCoverShown(cover) {
    return Boolean(cover) && !cover.twinOf && !isRestaurant(cover) && coverSites(cover) !== "restaurant";
  }

  function ensureRestaurantTwin(catalog, coverId) {
    const covers = catalog.covers || (catalog.covers = []);
    const cover = covers.find(item => same(item.id, coverId));
    if (!cover || cover.twinOf || isRestaurant(cover)) return null;
    const existing = twinOfCover(catalog, coverId);
    if (existing) return existing;
    const categories = catalog.categories || (catalog.categories = []);
    const headings = catalog.headings || (catalog.headings = []);
    const products = catalog.products || (catalog.products = []);
    const stats = { categories: 0, products: 0, headings: 0 };

    function mapCategory(id) {
      const category = categories.find(item => same(item.id, id));
      if (!category) return null;
      if (isRestaurant(category)) return String(category.id);
      const copyId = twinId(category.id);
      if (!categories.some(item => same(item.id, copyId))) {
        categories.push({ ...clone(category), id: copyId, catalogType: "restaurant", twinOf: String(category.id) });
        stats.categories += 1;
        products.filter(item => same(item.category, category.id)).forEach(item => {
          const productCopyId = twinId(item.id);
          if (products.some(entry => same(entry.id, productCopyId))) return;
          const copy = { ...clone(item), id: productCopyId, category: copyId, catalogType: "restaurant", twinOf: String(item.id) };
          delete copy.isNew; delete copy.newOrder;
          products.push(copy);
          stats.products += 1;
        });
      }
      return copyId;
    }
    function mapProduct(id) {
      const item = products.find(entry => same(entry.id, id));
      if (!item) return null;
      if (isRestaurant(item) || isRestaurant(categories.find(category => same(category.id, item.category)))) return String(item.id);
      mapCategory(item.category);
      return products.some(entry => same(entry.id, twinId(item.id))) ? twinId(item.id) : null;
    }
    function mapHeading(id) {
      const heading = headings.find(item => same(item.id, id));
      if (!heading) return null;
      if (isRestaurant(heading)) return String(heading.id);
      const copyId = twinId(heading.id);
      if (!headings.some(item => same(item.id, copyId))) {
        const mapList = list => (Array.isArray(list) ? list : []).map(mapCategory).filter(Boolean);
        headings.push({ ...clone(heading), id: copyId, catalogType: "restaurant", twinOf: String(heading.id), categoryIds: mapList(heading.categoryIds), subheadings: (heading.subheadings || []).map(group => ({ ...clone(group), categoryIds: mapList(group.categoryIds) })) });
        stats.headings += 1;
      }
      return copyId;
    }

    const twin = { ...clone(cover), id: twinId(cover.id), twinOf: String(cover.id), catalogType: "restaurant" };
    delete twin.sites;
    // عروض الغلاف (منتجات افتراضية للمخبز) ما تنتقل للنسخة.
    if (Array.isArray(twin.offers)) twin.offers = [];
    twin.items = (cover.items || []).map(item => ({ type: item.type, id: item.type === "heading" ? mapHeading(item.id) : mapCategory(item.id) })).filter(item => item.id);
    twin.products = (cover.products || []).map(entry => ({ ...clone(entry), productId: mapProduct(entry.productId) })).filter(entry => entry.productId);
    twin.helperProductIds = (cover.helperProductIds || []).map(mapProduct).filter(Boolean);
    const categoryKey = id => categories.some(item => same(item.id, id)) ? (mapCategory(id) || String(id)) : String(id);
    twin.sectionOrder = (cover.sectionOrder || []).map(categoryKey);
    twin.productOrder = Object.fromEntries(Object.entries(cover.productOrder || {}).map(([key, ids]) => [categoryKey(key), (ids || []).map(id => mapProduct(id) || String(id))]));
    if (Array.isArray(cover.imagePages)) twin.imagePages = clone(cover.imagePages).map(page => ({ ...page, categoryId: page.categoryId ? categoryKey(page.categoryId) : page.categoryId, regions: (page.regions || []).map(region => ({ ...region, productId: mapProduct(region.productId) || region.productId })) }));
    const index = covers.findIndex(item => same(item.id, cover.id));
    covers.splice(index + 1, 0, twin);
    twin.twinStats = stats;
    return twin;
  }

  // أول مرة: أصناف المطعم الحالية (المفعّلة) تبقى ظاهرة بكل خياراتها، والنسخ الجديدة مطفية لين تختارها.
  function defaultRestaurantSelection(catalog) {
    const restaurantSections = new Set((catalog.categories || []).filter(category => isRestaurant(category) && !category.twinOf && category.active !== false).map(category => String(category.id)));
    const selected = {};
    (catalog.products || []).forEach(item => {
      if (item.active !== false && restaurantSections.has(String(item.category)) && !item.twinOf) selected[String(item.id)] = { steps: [] };
    });
    return { products: selected, updatedAt: Date.now() };
  }

  // بيانات المنتج المشتركة بين المخبز والمطعم. الباقي (القسم، الترتيب، الإظهار، المخزون، «جديد») لكل موقع بروحه.
  const SHARED_PRODUCT_FIELDS = ["name", "nameEn", "description", "descriptionEn", "badgeAr", "badgeEn", "image", "images", "price", "originalPrice", "options", "preparation", "minimumOrder", "offer", "info"];
  const sharedKey = product => JSON.stringify(SHARED_PRODUCT_FIELDS.map(field => product?.[field] ?? null));
  function copyShared(from, to) {
    SHARED_PRODUCT_FIELDS.forEach(field => { if (from[field] === undefined) delete to[field]; else to[field] = clone(from[field]); });
  }
  // قبل الحفظ: أي منتج انعدل (مقارنة بآخر نسخة محفوظة) تنتقل بياناته المشتركة لنسخته الثانية.
  // لو انعدل الاثنين بنفس الحفظة، المخبز (الأصل) يغلب. يرجّع عدد المنتجات اللي تحدثت.
  function syncProductTwins(products, baseProducts) {
    const byId = new Map((products || []).map(item => [String(item.id), item]));
    const base = new Map((baseProducts || []).map(item => [String(item.id), item]));
    let updated = 0;
    (products || []).forEach(twin => {
      if (!twin?.twinOf) return;
      const original = byId.get(String(twin.twinOf));
      if (!original || sharedKey(original) === sharedKey(twin)) return;
      const originalChanged = !base.has(String(original.id)) || sharedKey(base.get(String(original.id))) !== sharedKey(original);
      const twinChanged = base.has(String(twin.id)) && sharedKey(base.get(String(twin.id))) !== sharedKey(twin);
      if (twinChanged && !originalChanged) copyShared(twin, original); else copyShared(original, twin);
      updated += 1;
    });
    return updated;
  }

  const api = { PREFIX, SHARED_PRODUCT_FIELDS, syncProductTwins, twinId, coverSites, twinOfCover, restaurantCoverShown, bakeryCoverShown, ensureRestaurantTwin, defaultRestaurantSelection };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.RestaurantTwins = api;
})(typeof window !== "undefined" ? window : globalThis);
