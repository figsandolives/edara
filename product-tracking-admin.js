// «متابعة المنتجات»: كل المنتجات بقائمة وحدة مع بحث وفلتر للموقوفة،
// والتفعيل/التعديل من نفس الصفحة (يستعمل نفس دوال script.js فيحفظ بالخادم مثل الكتالوج).
(() => {
  const dialog = $("#productTrackingDialog");
  if (!dialog) return;
  let trackingFilter = "all";
  let trackingSearch = "";

  // بالإنجليزي نعرض الاسم الإنجليزي (ولو ناقص نرجع للعربي)
  const isEnglish = () => { try { return localStorage.getItem("adminLang") === "en"; } catch { return false; } };
  const pick = (ar, en) => (isEnglish() ? (en || ar) : (ar || en)) || "";
  const sectionOf = product => categories.find(category => category.id === product.category);
  const isStopped = product => product.active === false;
  const isUnavailable = product => (product.availability?.status || "available") !== "available";
  const isSectionHidden = product => sectionOf(product)?.active === false;
  const FILTERS = {
    all: () => true,
    // «الموقوفة» = المعروضة بالموقع لكن عليها نفاد الكمية / غير متوفر
    stopped: isUnavailable
  };

  // المنتجات المعروضة في الموقع = اللي داخل الأغلفة فقط
  // (أقسام الغلاف أو أقسام عناوينه، ومنتجات الغلاف المفلتر).
  function coverProductIds() {
    const ids = new Set();
    const categoryIds = new Set();
    for (const cover of (typeof covers !== "undefined" ? covers : [])) {
      if (cover.filtered) { (cover.products || []).forEach(entry => ids.add(String(entry.productId))); continue; }
      for (const item of cover.items || []) {
        if (item.type === "heading") {
          const heading = headings.find(entry => String(entry.id) === String(item.id));
          [...(heading?.categoryIds || []), ...(heading?.subheadings || []).flatMap(group => group.categoryIds || [])].forEach(id => categoryIds.add(String(id)));
        } else categoryIds.add(String(item.id));
      }
    }
    products.forEach(product => { if (categoryIds.has(String(product.category))) ids.add(String(product.id)); });
    // ونستبعد المنتج غير المفعّل أو اللي قسمه مخفي (ما يظهر بالموقع أصلاً)
    for (const id of [...ids]) {
      const product = products.find(item => String(item.id) === id);
      if (!product || isStopped(product) || !sectionOf(product) || isSectionHidden(product)) ids.delete(id);
    }
    return ids;
  }

  function matchesSearch(product) {
    const query = trackingSearch.trim().toLocaleLowerCase();
    if (!query) return true;
    const section = sectionOf(product);
    return [product.name, product.nameEn, product.id, section?.nameAr, section?.nameEn]
      .filter(Boolean).join(" ").toLocaleLowerCase().includes(query);
  }

  function renderProductTracking() {
    const inCovers = coverProductIds();
    const searched = products.filter(product => inCovers.has(String(product.id)) && matchesSearch(product));
    for (const button of $$("[data-tracking-filter]", dialog)) {
      const key = button.dataset.trackingFilter;
      button.classList.toggle("active", key === trackingFilter);
      button.setAttribute("aria-pressed", key === trackingFilter);
      $("b", button).textContent = searched.filter(FILTERS[key]).length;
    }
    const list = searched.filter(FILTERS[trackingFilter])
      // الموقوفة أولاً ثم حسب القسم والترتيب
      .sort((a, b) => (isUnavailable(b) - isUnavailable(a))
        || (Number(sectionOf(a)?.order) || 9999) - (Number(sectionOf(b)?.order) || 9999)
        || (Number(a.order) || 0) - (Number(b.order) || 0));
    $("#productTrackingEmpty").classList.toggle("hidden", Boolean(list.length));
    $("#productTrackingList").innerHTML = list.map(product => {
      const id = escapeHtml(product.id);
      const section = sectionOf(product);
      const image = imageSource(product);
      const status = product.availability?.status;
      const tags = isUnavailable(product) ? `<span class="tracking-tag stopped">${status === "unavailable" ? "غير متوفر" : "نفذت الكمية"}</span>` : "";
      return `<li class="${isUnavailable(product) ? "inactive" : ""}" data-tracking-product="${id}">
        ${image ? `<img src="${escapeHtml(image)}" alt="" loading="lazy">` : `<span class="tracking-noimg"></span>`}
        <div class="tracking-name"><strong>${escapeHtml(pick(product.name, product.nameEn) || product.id)}</strong><small>${escapeHtml(pick(section?.nameAr, section?.nameEn))} · ${Number(product.price || 0).toFixed(3)} ${isEnglish() ? "KWD" : "د.ك"}</small>${tags ? `<div class="tracking-tags">${tags}</div>` : ""}</div>
        <div class="tracking-actions">
          ${availabilityButtons(product)}
          <button type="button" data-tracking-edit="${id}">تعديل</button>
        </div>
      </li>`;
    }).join("");
  }
  window.renderProductTracking = renderProductTracking;

  $("#productTrackingPage")?.addEventListener("click", () => {
    if (!catalogLoaded || !adminToken) return toast("انتظر تحميل الكتالوج أولاً");
    renderProductTracking();
    dialog.showModal();
    $("#productTrackingSearch").focus();
  });
  $("#productTrackingSearch").addEventListener("input", event => { trackingSearch = event.target.value; renderProductTracking(); });
  dialog.addEventListener("click", event => {
    const filter = event.target.closest("[data-tracking-filter]");
    if (filter) { trackingFilter = filter.dataset.trackingFilter; return renderProductTracking(); }
    const toggle = event.target.closest("[data-toggle-tracking-product]");
    if (toggle) { toggleProductActive(toggle.dataset.toggleTrackingProduct); return renderProductTracking(); }
    const availability = event.target.closest("[data-toggle-availability]");
    if (availability) {
      const product = products.find(item => item.id === availability.dataset.toggleAvailability);
      if (!product) return;
      setProductAvailability(product.id, product.availability?.status === "unavailable" ? "unavailable" : "sold_out", product.availability?.status === "available");
      return renderProductTracking();
    }
    const showSection = event.target.closest("[data-tracking-show-section]");
    if (showSection) {
      const section = categories.find(item => item.id === showSection.dataset.trackingShowSection);
      if (section && confirm(`إظهار القسم «${section.nameAr}» وكل منتجاته المفعّلة في المتجر؟`)) toggleCategoryActive(section.id);
      return renderProductTracking();
    }
    const edit = event.target.closest("[data-tracking-edit]");
    if (edit) openProductDialog(products.find(item => item.id === edit.dataset.trackingEdit));
  });
  dialog.addEventListener("change", event => {
    const select = event.target.closest("[data-availability-select]");
    if (!select) return;
    setProductAvailability(select.dataset.availabilitySelect, select.value, true);
    renderProductTracking();
  });
  // لما يتغير زر اللغة نعيد رسم الأسماء باللغة الجديدة
  document.addEventListener("click", event => { if (event.target.closest("[data-lang-toggle]") && dialog.open) setTimeout(renderProductTracking); });
  // بعد حفظ/إغلاق نافذة تعديل المنتج نحدّث القائمة
  $("#productDialog")?.addEventListener("close", () => { if (dialog.open) renderProductTracking(); });
})();
