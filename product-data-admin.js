// «بيانات المنتجات»: جدول كامل لكل منتج: الاسم (عربي/إنجليزي)، المكونات (عربي/إنجليزي)، بلد المنشأ، القيم الغذائية.
// كل خانة تنكتب فيها مباشرة وتنحفظ بالخادم مثل باقي الكتالوج (product.info).
// المنتج اللي له قيم غذائية تصير صفحته في المتجر بتصميم صفحة القراقيش.
(() => {
  const dialog = $("#productDataDialog");
  const nutDialog = $("#productDataNutritionDialog");
  if (!dialog || !nutDialog) return;
  let filter = "all";
  let search = "";
  let editingId = null;

  const NUTRIENTS = [
    ["cal", "السعرات الحرارية", "kcal"],
    ["fat", "الدهون الكلية", "جم"],
    ["sat", "الدهون المشبعة", "جم"],
    ["trans", "الدهون المتحولة", "جم"],
    ["chol", "الكوليسترول", "ملجم"],
    ["na", "الصوديوم", "ملجم"],
    ["carb", "الكربوهيدرات", "جم"],
    ["fib", "الألياف", "جم"],
    ["sug", "السكريات", "جم"],
    ["pro", "البروتين", "جم"]
  ];
  const DEFAULT_ORIGIN = { originAr: "الكويت", originEn: "Kuwait" };

  // الأرقام العربية/الفارسية → إنجليزية، والفاصلة العربية → نقطة، وما نخلي غير رقم ونقطة وحدة
  function toEnglishNumber(value) {
    let text = String(value ?? "")
      .replace(/[٠-٩]/g, d => d.charCodeAt(0) - 0x0660)
      .replace(/[۰-۹]/g, d => d.charCodeAt(0) - 0x06F0)
      .replace(/[٫,،]/g, ".")
      .replace(/[^\d.]/g, "");
    const dot = text.indexOf(".");
    if (dot !== -1) text = text.slice(0, dot + 1) + text.slice(dot + 1).replace(/\./g, "");
    return text;
  }

  const isTwin = product => String(product.id).startsWith(window.RestaurantTwins?.PREFIX || "rt-");
  const sectionOf = product => categories.find(category => category.id === product.category);
  const hasNutrition = product => Boolean(product.info?.n && Number.isFinite(Number(product.info.n.cal)));
  const isComplete = product => hasNutrition(product) && Boolean(product.info?.ingAr?.trim());

  // فقط المنتجات المفعّلة والمعروضة بالموقع (داخل الأغلفة، والمنتج وقسمه مفعّلين)
  function listedProducts() {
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
    // المنتجات اللي لها خيارات (السمبوسة، الفطاير…) نأجلها لين نلقى لها حل
    const hasOptions = product => {
      const o = product.options;
      if (!o || o.enabled === false) return false;
      const named = list => Array.isArray(list) && list.some(x => x && (x.nameAr || x.nameEn || (Array.isArray(x.items) && x.items.length)));
      return named(o.items) || named(o.steps);
    };
    const isShown = product => (ids.has(String(product.id)) || categoryIds.has(String(product.category)))
      && product.active !== false && sectionOf(product) && sectionOf(product).active !== false;
    // نسخة المطعم تشارك بيانات منتج المخبز، فنعرض الأصل مرة وحدة لو أي نسخة منهم معروضة
    const prefix = window.RestaurantTwins?.PREFIX || "rt-";
    const shownIds = new Set(products.filter(isShown).map(product => isTwin(product) ? String(product.id).slice(prefix.length) : String(product.id)));
    // السلال (سلة… أو قسم السلال) تتكون من منتجات ثانية، فما نطلب لها بيانات
    const isBasket = product => /سل[ةه](?=\s|$|\(|،)|سلال/.test(String(product.name || "")) || /سلال/.test(String(sectionOf(product)?.nameAr || ""));
    // أشياء مو أكل (الفخار، الصابون، الفازلين، المرطب، الزيوت العطرية، المر) ما لها مكونات ولا قيم غذائية
    const NON_FOOD_IDS = new Set(["53734", "53740"]);
    const isNonFood = product => /فخار/.test(String(sectionOf(product)?.nameAr || ""))
      || /صابون|فازلين|مرطب|(جرة|كوب|ماعون|قدر|صحن)[^،]*فخار/.test(String(product.name || ""))
      || NON_FOOD_IDS.has(String(product.id));
    return products.filter(product => !isTwin(product) && shownIds.has(String(product.id)) && !hasOptions(product) && !isBasket(product) && !isNonFood(product));
  }

  const FILTERS = {
    all: () => true,
    done: isComplete,
    missing: product => !isComplete(product)
  };

  function matches(product) {
    const query = search.trim().toLocaleLowerCase();
    if (!query) return true;
    return [product.name, product.nameEn, product.id, sectionOf(product)?.nameAr, product.info?.ingAr, product.info?.ingEn]
      .filter(Boolean).join(" ").toLocaleLowerCase().includes(query);
  }

  const fmt = value => {
    const number = Number(value);
    return Number.isFinite(number) ? String(Math.round(number * 10) / 10) : "";
  };

  function nutritionCell(product) {
    if (!hasNutrition(product)) return `<span class="pd-nut-empty">+ أضف القيم الغذائية</span>`;
    const n = product.info.n;
    const per = product.info.per === "ml" ? "مل" : "جم";
    const amount = Number(product.info.perAmount) > 0 ? fmt(product.info.perAmount) : "100";
    return `<span class="pd-nut-cal"><b>${fmt(n.cal)}</b> سعرة <small>لكل ${amount} ${per}</small></span>
      <span class="pd-nut-macros"><i class="c">كارب ${fmt(n.carb)}</i><i class="f">دهون ${fmt(n.fat)}</i><i class="p">بروتين ${fmt(n.pro)}</i></span>`;
  }

  const area = (id, field, value, placeholder, dir) =>
    `<textarea rows="1" data-pd-id="${escapeHtml(id)}" data-pd-field="${field}" placeholder="${escapeHtml(placeholder)}"${dir ? ` dir="${dir}"` : ""}>${escapeHtml(value || "")}</textarea>`;

  function render() {
    const all = listedProducts().filter(matches);
    for (const button of $$("[data-pd-filter]", dialog)) {
      const key = button.dataset.pdFilter;
      button.classList.toggle("active", key === filter);
      button.setAttribute("aria-pressed", key === filter);
      $("b", button).textContent = all.filter(FILTERS[key]).length;
    }
    const list = all.filter(FILTERS[filter])
      .sort((a, b) => (Number(sectionOf(a)?.order) || 9999) - (Number(sectionOf(b)?.order) || 9999) || (Number(a.order) || 0) - (Number(b.order) || 0));
    $("#productDataEmpty").classList.toggle("hidden", Boolean(list.length));
    $("#productDataRows").innerHTML = list.map(product => {
      const id = product.id;
      const info = product.info || {};
      const image = imageSource(product);
      return `<div class="pd-row${isComplete(product) ? " done" : ""}" role="row" data-pd-row="${escapeHtml(id)}">
        <div class="pd-cell pd-name" role="cell">
          ${image ? (image.startsWith("product-images/") ? `<img data-src="${escapeHtml(image)}" alt="" loading="lazy">` : `<img src="${escapeHtml(image)}" alt="" loading="lazy">`) : `<span class="pd-noimg"></span>`}
          <div>${area(id, "name", product.name, "اسم المنتج بالعربي")}${area(id, "nameEn", product.nameEn, "Product name in English", "ltr")}</div>
        </div>
        <div class="pd-cell" role="cell"><span class="pd-label">المكونات</span>${area(id, "info.ingAr", info.ingAr, "المكونات بالعربي")}</div>
        <div class="pd-cell" role="cell"><span class="pd-label">Ingredients</span>${area(id, "info.ingEn", info.ingEn, "Ingredients in English", "ltr")}</div>
        <div class="pd-cell pd-origin" role="cell"><span class="pd-label">بلد المنشأ</span>${area(id, "info.originAr", info.originAr ?? DEFAULT_ORIGIN.originAr, "بلد المنشأ")}${area(id, "info.originEn", info.originEn ?? DEFAULT_ORIGIN.originEn, "Country of origin", "ltr")}</div>
        <div class="pd-cell" role="cell"><button type="button" class="pd-nut" data-pd-nut="${escapeHtml(id)}">${nutritionCell(product)}</button></div>
      </div>`;
    }).join("");
    requestAnimationFrame(growAll);
    hydrateImages();
  }
  window.renderProductData = render;

  // المتصفحات الحديثة تكبّر الخانة لحالها (field-sizing)، وإلا نقيس كل الخانات دفعة وحدة
  const AUTO_SIZE = typeof CSS !== "undefined" && CSS.supports?.("field-sizing", "content");
  function grow(textarea) {
    if (AUTO_SIZE || !textarea.isConnected || !dialog.open) return;
    textarea.style.height = "auto";
    textarea.style.height = `${textarea.scrollHeight}px`;
  }
  function growAll() {
    if (AUTO_SIZE || !dialog.open) return;
    const areas = $$("#productDataRows textarea");
    areas.forEach(area => { area.style.height = "auto"; });
    const heights = areas.map(area => area.scrollHeight);
    areas.forEach((area, index) => { area.style.height = `${heights[index]}px`; });
  }
  // صور المنتجات المحفوظة بالخادم تحتاج رابطها الكامل
  async function hydrateImages() {
    if (typeof resolveAsset !== "function") return;
    for (const image of $$("#productDataRows img[data-src]")) {
      try { image.src = await resolveAsset(image.dataset.src); } catch {}
    }
  }

  const productById = id => products.find(item => String(item.id) === String(id));
  function ensureInfo(product) {
    if (!product.info || typeof product.info !== "object") product.info = { ...DEFAULT_ORIGIN };
    return product.info;
  }

  // الكتابة في أي خانة: نحدّث المنتج ونحفظ (markDirty يأجل الحفظ لين توقف الكتابة)
  dialog.addEventListener("input", event => {
    const textarea = event.target.closest("textarea[data-pd-field]");
    if (!textarea) return;
    grow(textarea);
    const product = productById(textarea.dataset.pdId);
    if (!product) return;
    const field = textarea.dataset.pdField;
    const value = textarea.value;
    if (field.startsWith("info.")) {
      const key = field.slice(5);
      const info = ensureInfo(product);
      if (value.trim()) info[key] = value; else delete info[key];
    } else {
      if (field === "name" && !value.trim()) return; // الاسم العربي ما ينمسح
      product[field] = value;
    }
    markDirty();
  });
  // بعد الخروج من الخانة نشيل المسافات الزايدة ونرسم الصف من جديد (العلامة «مكتمل»)
  dialog.addEventListener("focusout", event => {
    const textarea = event.target.closest("textarea[data-pd-field]");
    if (!textarea) return;
    const product = productById(textarea.dataset.pdId);
    if (!product) return;
    const field = textarea.dataset.pdField;
    const target = field.startsWith("info.") ? product.info : product;
    const key = field.startsWith("info.") ? field.slice(5) : field;
    if (target && typeof target[key] === "string" && target[key] !== target[key].trim()) {
      target[key] = target[key].trim();
      textarea.value = target[key];
      markDirty();
    }
    $(`[data-pd-row="${CSS.escape(product.id)}"]`, dialog)?.classList.toggle("done", isComplete(product));
  });

  dialog.addEventListener("click", event => {
    const filterButton = event.target.closest("[data-pd-filter]");
    if (filterButton) { filter = filterButton.dataset.pdFilter; return render(); }
    const nut = event.target.closest("[data-pd-nut]");
    if (nut) openNutrition(nut.dataset.pdNut);
  });

  // ── منبثق القيم الغذائية ──
  function openNutrition(id) {
    const product = productById(id);
    if (!product) return;
    editingId = id;
    const n = product.info?.n || {};
    $("#pdNutName").textContent = product.name || product.nameEn || id;
    $("#pdNutPer").value = product.info?.per === "ml" ? "ml" : "g";
    $("#pdNutAmount").value = Number(product.info?.perAmount) > 0 ? fmt(product.info.perAmount) : "100";
    $("#pdNutFields").innerHTML = NUTRIENTS.map(([key, label, unit]) => `
      <label class="pd-nut-field pd-k-${key}"><span>${label}</span>
        <span class="pd-nut-input"><input type="text" inputmode="decimal" autocomplete="off" dir="ltr" data-pd-n="${key}" value="${escapeHtml(n[key] ?? "") === "" ? "" : fmt(n[key])}" placeholder="0"><small>${unit}</small></span>
      </label>`).join("");
    $("#pdNutClear").hidden = !hasNutrition(product);
    nutDialog.showModal();
    setTimeout(() => $("[data-pd-n]", nutDialog)?.select(), 30);
  }

  // أي رقم ينكتب بالعربي يتحول على طول إنجليزي داخل الخانة
  nutDialog.addEventListener("input", event => {
    const input = event.target.closest("[data-pd-n], #pdNutAmount");
    if (!input) return;
    const fixed = toEnglishNumber(input.value);
    if (fixed !== input.value) {
      const caret = input.selectionStart;
      const diff = input.value.length - fixed.length;
      input.value = fixed;
      try { input.setSelectionRange(Math.max(0, caret - diff), Math.max(0, caret - diff)); } catch {}
    }
  });
  // Enter ينقل للخانة اللي بعدها، وبآخر خانة يحفظ
  nutDialog.addEventListener("keydown", event => {
    const input = event.target.closest("[data-pd-n]");
    if (!input || event.key !== "Enter") return;
    event.preventDefault();
    const inputs = $$("[data-pd-n]", nutDialog);
    const next = inputs[inputs.indexOf(input) + 1];
    if (next) next.select(); else saveNutrition();
  });

  function saveNutrition() {
    const product = productById(editingId);
    if (!product) return nutDialog.close();
    const values = {};
    let filled = 0;
    for (const input of $$("[data-pd-n]", nutDialog)) {
      const text = toEnglishNumber(input.value);
      if (text !== "" && text !== ".") { values[input.dataset.pdN] = Number(text); filled += 1; }
      else values[input.dataset.pdN] = 0;
    }
    if (!filled) { toast("اكتب رقم واحد على الأقل"); return; }
    const info = ensureInfo(product);
    info.n = values;
    info.per = $("#pdNutPer").value === "ml" ? "ml" : "g";
    const amount = Number(toEnglishNumber($("#pdNutAmount").value));
    if (amount > 0 && amount !== 100) info.perAmount = amount; else delete info.perAmount;
    markDirty();
    nutDialog.close();
    render();
    toast("تم حفظ القيم الغذائية");
  }
  $("#pdNutSave").addEventListener("click", saveNutrition);
  $("#pdNutClear").addEventListener("click", () => {
    const product = productById(editingId);
    if (!product?.info?.n) return;
    if (!confirm(`مسح القيم الغذائية لـ «${product.name}»؟ صفحته بالمتجر ترجع للتصميم العادي.`)) return;
    delete product.info.n;
    delete product.info.per;
    delete product.info.perAmount;
    markDirty();
    nutDialog.close();
    render();
  });

  $("#productDataPage")?.addEventListener("click", () => {
    if (!catalogLoaded || !adminToken) return toast("انتظر تحميل الكتالوج أولاً");
    dialog.showModal();
    render();
    $(".pd-table", dialog).scrollTop = 0;
  });
  $("#productDataSearch").addEventListener("input", event => { search = event.target.value; render(); });
  window.FigsProductData = { toEnglishNumber };
})();
