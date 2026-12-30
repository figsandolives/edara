// «محادثات الواتساب»: شاشة كاملة بشكل الواتساب لكل رسائل رقم زيتون الحقيقية (الحملة، الزبون، زيتون، الموظف).
// البيانات من /admin/chats وتتحدث لحالها كل ١٠ ثواني. للقراءة بس: ما ترسل شي للزبون.
window.createChatsView = function ({ view, request, isOpen }) {
  const esc = value => escapeHtml(value);
  const DAY = 86400000, REFRESH_MS = 10000, LOCALE = "ar-KW-u-nu-latn";
  const kuwaitDay = (at = Date.now()) => new Date(at + 3 * 3600000).toISOString().slice(0, 10);
  const FIRST_DAY = "2026-12-23"; // أول يوم انحفظت فيه المحادثات
  const clockText = at => new Date(at).toLocaleTimeString(LOCALE, { timeZone: "Asia/Kuwait", hour: "numeric", minute: "2-digit" });
  const relativeDay = at => kuwaitDay(at) === kuwaitDay() ? "اليوم" : kuwaitDay(at) === kuwaitDay(Date.now() - DAY) ? "أمس" : "";
  const dayText = at => relativeDay(at) || new Date(at).toLocaleDateString(LOCALE, { timeZone: "Asia/Kuwait", weekday: "long", day: "numeric", month: "long" });
  const listTime = at => relativeDay(at) === "اليوم" ? clockText(at) : relativeDay(at) || new Date(at).toLocaleDateString(LOCALE, { timeZone: "Asia/Kuwait", day: "numeric", month: "numeric" });
  const WHO = { customer: "الزبون", zaytoon: "زيتون", campaign: "حملة", staff: "الموظف" };
  const KIND = { image: "صورة", audio: "رسالة صوتية", video: "فيديو", sticker: "ملصق", document: "ملف", location: "موقع", contact: "جهة اتصال", reaction: "تفاعل" };
  const CAMPAIGN = { intro: "رسالة التعريف", delivery_prices: "أسعار التوصيل" };
  const FILTERS = [["all", "الكل"], ["replied", "كتبوا لنا"], ["waiting", "آخرها من الزبون"], ["silent", "ما ردوا على الحملة"]];
  const RANGES = [["today", "اليوم"], ["yesterday", "أمس"], ["week", "آخر 7 أيام"], ["month", "آخر 30 يوم"]];
  const icon = path => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
  const ICONS = {
    back: icon("M5 12h14M13 6l6 6-6 6"), close: icon("M6 6l12 12M18 6L6 18"), image: icon("M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9h.01"),
    audio: icon("M12 4a2.5 2.5 0 0 1 2.5 2.5v5a2.5 2.5 0 0 1-5 0v-5A2.5 2.5 0 0 1 12 4zM6 11a6 6 0 0 0 12 0M12 17v3"), file: icon("M7 3h7l4 4v14H7zM14 3v4h4")
  };
  const rangeOf = kind => { const today = kuwaitDay(); return kind === "yesterday" ? [kuwaitDay(Date.now() - DAY), kuwaitDay(Date.now() - DAY)] : kind === "week" ? [kuwaitDay(Date.now() - 6 * DAY), today] : kind === "month" ? [kuwaitDay(Date.now() - 29 * DAY), today] : [today, today]; };
  let [from, to] = rangeOf("month"), search = "", filter = "all", selectedId = null, data = null, error = "", timer = 0, ticket = 0, painted = "", canGoBack = true;

  const lastOf = chat => chat.messages[chat.messages.length - 1];
  const wrote = chat => chat.messages.some(message => message.from === "customer");
  const TESTS = { all: () => true, replied: wrote, waiting: chat => lastOf(chat).from === "customer" && lastOf(chat).kind !== "reaction", silent: chat => !wrote(chat) && chat.messages.some(message => message.from === "campaign") };
  const action = message => message.from === "campaign" ? `زيتون أرسل الحملة${CAMPAIGN[message.campaign] ? ` (${CAMPAIGN[message.campaign]})` : ""}`
    : message.from === "customer" ? "الزبون رد" : message.from === "staff" ? "الموظف رد من الجوال" : "زيتون رد";
  const content = message => [KIND[message.kind] ? `[${KIND[message.kind]}]` : "", message.text, message.note ? `(${message.note})` : ""].filter(Boolean).join(" ");
  const nameOf = chat => chat.name || (chat.phone ? chat.phone : "بدون اسم");
  const phoneOf = chat => chat.phone || "الرقم مخفي من واتساب";
  const matches = chat => {
    const q = search.trim().toLowerCase();
    return !q || chat.phone.includes(q) || chat.name.toLowerCase().includes(q) || chat.messages.some(message => String(message.text || "").toLowerCase().includes(q));
  };
  const shown = () => (data?.chats || []).filter(chat => TESTS[filter](chat) && matches(chat));
  const current = () => (data?.chats || []).find(chat => chat.id === selectedId);

  // تنسيق الواتساب: *عريض* _مائل_ ~مشطوب~ والروابط. النص يتأمّن أول، فما ينقرا منه أي كود.
  const rich = text => esc(String(text || "")).split(/(https?:\/\/[^\s<]+)/).map((part, index) => index % 2
    ? `<a href="${part}" target="_blank" rel="noopener noreferrer" dir="ltr">${part}</a>`
    : part.replace(/(^|[\s(])\*([^*\n]+)\*/g, "$1<strong>$2</strong>").replace(/(^|[\s(])_([^_\n]+)_/g, "$1<em>$2</em>").replace(/(^|[\s(])~([^~\n]+)~/g, "$1<s>$2</s>")).join("");
  const avatar = chat => {
    const letter = [...String(chat.name || "").trim()].find(char => /\p{L}/u.test(char)) || "؟";
    const tone = [...String(chat.id)].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 6;
    return `<span class="wa-avatar tone-${tone}" aria-hidden="true">${esc(letter)}</span>`;
  };
  function bubble(message, previous) {
    const label = KIND[message.kind], joined = previous && previous.from === message.from && message.at - previous.at < 5 * 60000 && kuwaitDay(previous.at) === kuwaitDay(message.at);
    const tag = message.from === "campaign" ? `رسالة حملة${CAMPAIGN[message.campaign] ? ` · ${CAMPAIGN[message.campaign]}` : ""}` : message.from === "staff" ? "الموظف من الجوال" : message.from === "zaytoon" ? "زيتون" : "";
    const media = label ? `<span class="wa-media">${ICONS[message.kind] || ICONS.file}<span>${esc(label)}${message.note ? `<small dir="auto">${esc(message.note)}</small>` : ""}</span></span>` : "";
    const time = `<time>${esc(clockText(message.at))}</time>`;
    return `<div class="wa-bubble is-${esc(message.from)}${joined ? " is-joined" : ""}">${tag && !joined ? `<b class="wa-tag">${esc(tag)}</b>` : ""}${media}${message.text ? `<p dir="auto">${rich(message.text)}</p>` : ""}${!label && message.note ? `<p dir="auto">${esc(message.note)}</p>` : ""}${time}</div>`;
  }
  function threadBody(chat) {
    let day = "";
    return chat.messages.map((message, index) => {
      const key = kuwaitDay(message.at), line = key === day ? "" : `<p class="wa-day"><span>${esc(dayText(message.at))}</span></p>`;
      day = key;
      return line + bubble(message, chat.messages[index - 1]);
    }).join("");
  }
  function listMarkup() {
    if (error) return `<p class="wa-note is-error">${esc(error)}</p>`;
    if (!data) return `<div class="wa-skeleton" aria-label="جاري التحميل">${"<i></i>".repeat(7)}</div>`;
    const list = shown();
    if (!list.length) return `<p class="wa-note">${search ? "ما لقيت شي بهالبحث." : filter !== "all" ? "ما في محادثات بهالقائمة." : "ما في محادثات بهالتاريخ."}</p>`;
    return list.map(chat => {
      const last = lastOf(chat);
      return `<button type="button" class="wa-chat" data-chat="${esc(chat.id)}" ${chat.id === selectedId ? 'aria-current="true"' : ""}>${avatar(chat)}
        <span class="wa-chat-name" dir="auto">${esc(nameOf(chat))}</span><time>${esc(listTime(last.at))}</time>
        <span class="wa-chat-last" dir="auto">${last.from === "customer" ? "" : `${WHO[last.from] || ""}: `}${esc(content(last)).replace(/[*\s]+/g, " ").slice(0, 160)}</span>
        ${TESTS.waiting(chat) ? '<i class="wa-dot" title="آخر رسالة من الزبون"></i>' : ""}</button>`;
    }).join("");
  }
  function countsMarkup() {
    const c = data?.counts; if (!c) return "";
    return [["العملاء", c.customers], ["ردود الزباين", c.fromCustomers], ["ردود زيتون", c.fromZaytoon], ["وصلتهم الحملة", c.campaignCustomers], ["ردوا على الحملة", c.campaignReplied]]
      .map(([label, value]) => `<span><b>${Number(value).toLocaleString("en")}</b>${label}</span>`).join("");
  }
  const rangeLabel = () => RANGES.find(([kind]) => rangeOf(kind).join() === [from, to].join())?.[1] || (from === to ? from : `${from} ← ${to}`);

  function paintThread(jump) {
    const host = view.querySelector("#waThread"), chat = current(); if (!host) return;
    view.querySelector(".wa-app").classList.toggle("has-open", Boolean(chat));
    const signature = chat ? `${chat.id}|${chat.messages.length}|${lastOf(chat).at}|${chat.name}` : `none|${Boolean(data)}`;
    if (!jump && signature === painted) return;
    painted = signature;
    if (!chat) { host.innerHTML = `<div class="wa-empty"><strong>اختر محادثة من القائمة</strong><p>الرسائل هني للقراءة بس.</p></div>`; return; }
    const old = host.querySelector(".wa-messages"), pinned = jump || !old || old.scrollHeight - old.scrollTop - old.clientHeight < 90, top = old?.scrollTop || 0;
    host.innerHTML = `<header class="wa-thread-head"><button type="button" class="wa-icon wa-thread-back" data-wa="back" aria-label="رجوع للمحادثات">${ICONS.back}</button>${avatar(chat)}
        <div><strong dir="auto">${esc(nameOf(chat))}</strong><small><bdi>${esc(phoneOf(chat))}</bdi> · ${chat.messages.length} رسالة</small></div>
        ${chat.phone ? '<button type="button" class="wa-text-button" data-wa="copy">نسخ الرقم</button>' : ""}</header>
      <div class="wa-messages" tabindex="0" aria-label="رسائل المحادثة">${threadBody(chat)}</div>
      <footer class="wa-foot">للقراءة بس · الرد من جوال رقم زيتون</footer>`;
    const box = host.querySelector(".wa-messages");
    box.scrollTop = pinned ? box.scrollHeight : top;
  }
  function paint(jump) {
    const list = view.querySelector("#waList"); if (!list) return;
    const top = list.scrollTop, focused = document.activeElement?.dataset?.chat;
    list.innerHTML = listMarkup(); list.scrollTop = jump === "list" ? 0 : top;
    if (focused !== undefined) [...list.querySelectorAll("[data-chat]")].find(item => item.dataset.chat === focused)?.focus({ preventScroll: true });
    view.querySelector("#waFilters").innerHTML = FILTERS.map(([id, label]) => `<button type="button" data-filter="${id}" aria-pressed="${id === filter}">${label}${data ? ` <b>${data.chats.filter(TESTS[id]).length}</b>` : ""}</button>`).join("");
    view.querySelector("#waCounts").innerHTML = countsMarkup();
    view.querySelector("#waRange").textContent = rangeLabel();
    view.querySelector("#waLive").textContent = error ? "" : !data ? "جاري التحميل…" : to >= kuwaitDay() ? `مباشر · ${clockText(Date.now())}` : "";
    view.querySelectorAll("[data-ak='chats-excel'],[data-ak='chats-print']").forEach(button => { button.disabled = !shown().length; });
    view.querySelectorAll("[data-range]").forEach(button => button.setAttribute("aria-pressed", String(rangeOf(button.dataset.range).join() === [from, to].join())));
    paintThread(jump === "thread");
  }
  async function load(quiet) {
    const mine = ++ticket;
    if (!quiet) { data = null; error = ""; paint("list"); }
    try { const result = await request(`/admin/chats?from=${from}&to=${to}`); if (mine !== ticket) return; data = result; error = ""; }
    catch (problem) { if (mine !== ticket) return; if (!quiet || !data) error = problem.message; }
    // بالشاشة العريضة نفتح أحدث محادثة كتب فيها زبون، مثل الواتساب على الكمبيوتر.
    if (!quiet && !current()) selectedId = matchMedia("(min-width:861px)").matches ? (shown().find(wrote) || shown()[0])?.id ?? null : null;
    paint(quiet ? "" : "thread");
  }
  function render({ back = true } = {}) {
    canGoBack = back; painted = "";
    view.closest("dialog").classList.add("is-chats");
    view.innerHTML = `<div class="wa-app">
      <section class="wa-side" aria-label="المحادثات">
        <header class="wa-side-head">${canGoBack ? `<button type="button" class="wa-icon" data-ak="list" aria-label="رجوع لمفاتيح API">${ICONS.back}</button>` : ""}<div><h2>محادثات الواتساب</h2><small id="waLive" role="status"></small></div><button type="button" class="wa-icon" data-ak="close" aria-label="إغلاق">${ICONS.close}</button></header>
        <div class="wa-tools"><input type="search" id="chatsSearch" placeholder="ابحث بالاسم أو الرقم أو نص الرسالة" aria-label="ابحث بالاسم أو الرقم أو نص الرسالة" value="${esc(search)}">
          <details class="wa-period"><summary><span>الفترة والتقرير</span><b id="waRange"></b></summary><div>
            <div class="wa-chips">${RANGES.map(([id, label]) => `<button type="button" data-range="${id}">${label}</button>`).join("")}</div>
            <div class="wa-dates"><label>من تاريخ<input type="date" id="chatsFrom" min="${FIRST_DAY}" value="${from}"></label><label>إلى تاريخ<input type="date" id="chatsTo" min="${FIRST_DAY}" value="${to}"></label></div>
            <div class="wa-counts" id="waCounts"></div>
            <div class="wa-dates"><button type="button" class="wa-text-button" data-ak="chats-excel">تحميل التقرير (Excel)</button><button type="button" class="wa-text-button" data-ak="chats-print">طباعة / PDF</button></div></div></details>
          <div class="wa-chips" id="waFilters"></div></div>
        <div class="wa-list" id="waList"></div>
      </section>
      <section class="wa-thread" id="waThread" aria-label="المحادثة المفتوحة"></section></div>`;
    load();
    clearInterval(timer);
    timer = setInterval(() => {
      if (!isOpen()) return stop();
      if (!document.hidden && data && to >= kuwaitDay()) load(true);
    }, REFRESH_MS);
  }
  function stop() { clearInterval(timer); ticket++; view.closest("dialog").classList.remove("is-chats"); }

  const cell = value => { const text = String(value ?? ""); return `"${(/^[=+\-@\t\r]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`; };
  function excel() {
    const rows = [["التاريخ", "الوقت", "اسم العميل", "رقم الهاتف", "المرسل", "النوع", "نص الرسالة"]];
    shown().forEach(chat => chat.messages.forEach(message => rows.push([kuwaitDay(message.at), new Date(message.at).toLocaleTimeString("en-GB", { timeZone: "Asia/Kuwait" }), chat.name, chat.phone, WHO[message.from] || message.from, message.from === "campaign" ? CAMPAIGN[message.campaign] || "حملة" : KIND[message.kind] || "نص", [message.text, message.note ? `(${message.note})` : ""].filter(Boolean).join(" ")])));
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([`\ufeff${rows.map(row => row.map(cell).join(",")).join("\r\n")}`], { type: "text/csv;charset=utf-8" }));
    link.download = `محادثات-زيتون-${from}${to === from ? "" : `_${to}`}.csv`;
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  }
  function print() {
    const frame = document.createElement("iframe");
    frame.className = "ch-print"; frame.setAttribute("aria-hidden", "true");
    document.body.append(frame);
    const doc = frame.contentDocument;
    doc.open();
    doc.write(`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>محادثات زيتون ${from}${to === from ? "" : ` إلى ${to}`}</title><style>
      @page{size:A4;margin:14mm}body{font:500 12px/1.7 -apple-system,"SF Arabic","Segoe UI",Tahoma,sans-serif;color:#18352a;margin:0}h1{font-size:19px;margin:0}
      .c{margin:4px 0 14px}.c span{margin-inline-end:14px}section{border-top:1px solid #b9c6bf;padding:9px 0}h2{font-size:14px;margin:0 0 5px;break-after:avoid}
      .m{margin:0 0 6px;break-inside:avoid}.m b{display:block;font-size:11px;color:#4b6358}.m p{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}</style></head><body>
      <h1>محادثات زيتون</h1><div>${from === to ? from : `من ${from} إلى ${to}`}</div><div class="c">${countsMarkup().replace(/<\/b>/g, "</b> ")}</div>
      ${shown().map(chat => `<section><h2><bdi>${esc(nameOf(chat))}</bdi> · <bdi>${esc(phoneOf(chat))}</bdi></h2>${chat.messages.map(message => `<div class="m"><b>${esc(action(message))} · ${kuwaitDay(message.at)} · ${esc(clockText(message.at))}</b><p dir="auto">${esc(content(message))}</p></div>`).join("")}</section>`).join("")}
      </body></html>`);
    doc.close();
    frame.contentWindow.addEventListener("afterprint", () => setTimeout(() => frame.remove(), 500));
    setTimeout(() => { frame.contentWindow.focus(); frame.contentWindow.print(); }, 200);
  }

  view.addEventListener("click", async event => {
    const range = event.target.closest("[data-range]"), chat = event.target.closest("[data-chat]"), pick = event.target.closest("[data-filter]"), tool = event.target.closest("[data-wa]");
    if (chat) { selectedId = chat.dataset.chat; return paint("thread"); }
    if (pick) { filter = pick.dataset.filter; return paint("list"); }
    if (tool?.dataset.wa === "back") { const id = selectedId; selectedId = null; paint(); return [...view.querySelectorAll("[data-chat]")].find(item => item.dataset.chat === id)?.focus(); }
    if (tool?.dataset.wa === "copy") { try { await navigator.clipboard.writeText(current().phone); toast("تم نسخ الرقم"); } catch { window.prompt("انسخ الرقم", current().phone); } return; }
    if (!range) return;
    [from, to] = rangeOf(range.dataset.range);
    view.querySelector("#chatsFrom").value = from; view.querySelector("#chatsTo").value = to;
    load();
  });
  view.addEventListener("change", event => {
    if (event.target.id !== "chatsFrom" && event.target.id !== "chatsTo") return;
    if (!event.target.value) { event.target.value = event.target.id === "chatsFrom" ? from : to; return; }
    if (event.target.id === "chatsFrom") { from = event.target.value; if (to < from) to = from; } else { to = event.target.value; if (from > to) from = to; }
    view.querySelector("#chatsFrom").value = from; view.querySelector("#chatsTo").value = to;
    load();
  });
  view.addEventListener("input", event => { if (event.target.id === "chatsSearch") { search = event.target.value; paint("list"); } });
  return { render, excel, print, stop };
};
