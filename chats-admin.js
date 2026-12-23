// «محادثات زيتون» داخل صفحة مفاتيح API: كل رسالة على رقم زيتون بوقتها (الحملة، رد الزبون، رد زيتون)،
// تتحدث لحالها، مع تقرير بأي تاريخ وتحميله Excel أو طباعته PDF. البيانات من /admin/chats.
window.createChatsView = function ({ view, header, request, isOpen }) {
  const esc = value => escapeHtml(value);
  const DAY = 86400000, REFRESH_MS = 10000;
  const kuwaitDay = (at = Date.now()) => new Date(at + 3 * 3600000).toISOString().slice(0, 10);
  const FIRST_DAY = "2026-12-23"; // أول يوم انحفظت فيه المحادثات
  const clockText = at => new Date(at).toLocaleTimeString("ar-KW", { timeZone: "Asia/Kuwait", hour: "numeric", minute: "2-digit" });
  const dayText = at => new Date(at).toLocaleDateString("ar-KW", { timeZone: "Asia/Kuwait", weekday: "long", day: "numeric", month: "long" });
  const WHO = { customer: "الزبون", zaytoon: "زيتون", campaign: "حملة", staff: "الموظف" };
  const KIND = { image: "صورة", audio: "رسالة صوتية", video: "فيديو", sticker: "ملصق", document: "ملف", location: "موقع", contact: "جهة اتصال", reaction: "تفاعل" };
  const CAMPAIGN = { intro: "رسالة التعريف", delivery_prices: "أسعار التوصيل" };
  let from = kuwaitDay(), to = kuwaitDay(), search = "", data = null, error = "", timer = 0, ticket = 0;
  const open = new Set();

  const action = message => message.from === "campaign" ? `زيتون أرسل الحملة${CAMPAIGN[message.campaign] ? ` (${CAMPAIGN[message.campaign]})` : ""}`
    : message.from === "customer" ? "الزبون رد" : message.from === "staff" ? "الموظف رد من الجوال" : "زيتون رد";
  const content = message => [KIND[message.kind] ? `[${KIND[message.kind]}]` : "", message.text, message.note ? `(${message.note})` : ""].filter(Boolean).join(" ");
  const nameOf = chat => chat.name || "بدون اسم";
  const phoneOf = chat => chat.phone || "الرقم مخفي من واتساب";
  const matches = chat => {
    const q = search.trim().toLowerCase();
    return !q || chat.phone.includes(q) || chat.name.toLowerCase().includes(q) || chat.messages.some(message => message.text.toLowerCase().includes(q));
  };
  const shown = () => (data?.chats || []).filter(matches);

  function timeline(chat) {
    let day = "";
    return chat.messages.map(message => {
      const today = dayText(message.at), line = today === day ? "" : `<p class="ch-day">${esc(today)}</p>`;
      day = today;
      return `${line}<div class="ch-msg is-${esc(message.from)}"><small>${esc(action(message))} · <time>${esc(clockText(message.at))}</time></small><p dir="auto">${esc(content(message))}</p></div>`;
    }).join("");
  }
  function listMarkup() {
    if (error) return `<p class="ak-empty ak-error">${esc(error)}</p>`;
    if (!data) return `<p class="ak-empty">جاري التحميل…</p>`;
    const list = shown();
    if (!list.length) return `<p class="ak-empty">${search ? "ما لقيت شي بهالبحث." : "ما في محادثات بهالتاريخ."}</p>`;
    return list.map(chat => {
      const last = chat.messages[chat.messages.length - 1];
      return `<details class="ch-chat" data-chat="${esc(chat.id)}" ${open.has(chat.id) ? "open" : ""}>
        <summary><span class="ch-top"><strong dir="auto">${esc(nameOf(chat))}</strong><time>${esc(clockText(last.at))}</time></span>
          <span class="ch-sub"><bdi>${esc(phoneOf(chat))}</bdi> · ${chat.messages.length} رسالة${chat.messages.some(message => message.from === "customer") ? ` · <b>رد</b>` : ""}</span>
          <span class="ch-last" dir="auto">${esc(`${WHO[last.from] || ""}: ${content(last)}`)}</span></summary>
        <div class="ch-line">${timeline(chat)}</div></details>`;
    }).join("");
  }
  function countsMarkup() {
    const c = data?.counts; if (!c) return "";
    return [["العملاء", c.customers], ["ردود الزباين", c.fromCustomers], ["ردود زيتون", c.fromZaytoon], ["وصلتهم الحملة", c.campaignCustomers], ["ردوا على الحملة", c.campaignReplied]]
      .map(([label, value]) => `<span><b>${Number(value).toLocaleString("en")}</b>${label}</span>`).join("");
  }
  function paint() {
    if (!view.querySelector("#chatsList")) return;
    view.querySelector("#chatsCounts").innerHTML = countsMarkup();
    view.querySelector("#chatsList").innerHTML = listMarkup();
    view.querySelector("#chatsLive").textContent = !data ? "" : to >= kuwaitDay() ? `● مباشر · آخر تحديث ${clockText(Date.now())}` : "";
    view.querySelectorAll("[data-ak='chats-excel'],[data-ak='chats-print']").forEach(button => { button.disabled = !shown().length; });
    view.querySelectorAll("[data-range]").forEach(button => button.classList.toggle("is-on", rangeOf(button.dataset.range).join() === [from, to].join()));
  }
  const rangeOf = kind => { const today = kuwaitDay(); return kind === "yesterday" ? [kuwaitDay(Date.now() - DAY), kuwaitDay(Date.now() - DAY)] : kind === "week" ? [kuwaitDay(Date.now() - 6 * DAY), today] : kind === "month" ? [kuwaitDay(Date.now() - 29 * DAY), today] : [today, today]; };

  async function load(quiet) {
    const mine = ++ticket;
    if (!quiet) { data = null; error = ""; paint(); }
    try { const result = await request(`/admin/chats?from=${from}&to=${to}`); if (mine !== ticket) return; data = result; error = ""; }
    catch (problem) { if (mine !== ticket) return; if (!quiet || !data) error = problem.message; }
    paint();
  }
  function render() {
    view.innerHTML = `${header("محادثات زيتون", true)}
      <div class="ch-range"><button type="button" data-range="today">اليوم</button><button type="button" data-range="yesterday">أمس</button><button type="button" data-range="week">آخر 7 أيام</button><button type="button" data-range="month">آخر 30 يوم</button></div>
      <div class="ch-dates"><label>من تاريخ<input type="date" id="chatsFrom" min="${FIRST_DAY}" value="${from}"></label><label>إلى تاريخ<input type="date" id="chatsTo" min="${FIRST_DAY}" value="${to}"></label></div>
      <input type="search" id="chatsSearch" placeholder="ابحث بالاسم أو الرقم أو نص الرسالة" value="${esc(search)}">
      <div class="ch-actions"><button type="button" class="primary" data-ak="chats-excel">تحميل التقرير (Excel)</button><button type="button" data-ak="chats-print">طباعة / PDF</button></div>
      <p class="ch-live" id="chatsLive"></p><div class="ch-counts" id="chatsCounts"></div><div class="ak-list" id="chatsList"></div>`;
    paint(); load();
    clearInterval(timer);
    timer = setInterval(() => {
      if (!isOpen()) return clearInterval(timer);
      if (!document.hidden && to >= kuwaitDay()) load(true);
    }, REFRESH_MS);
  }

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

  view.addEventListener("click", event => {
    const range = event.target.closest("[data-range]");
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
  view.addEventListener("input", event => { if (event.target.id === "chatsSearch") { search = event.target.value; paint(); } });
  // تبقى المحادثة مفتوحة بعد التحديث التلقائي.
  view.addEventListener("toggle", event => { const chat = event.target.dataset?.chat; if (chat === undefined || !event.target.isConnected) return; event.target.open ? open.add(chat) : open.delete(chat); }, true);
  return { render, excel, print, stop: () => clearInterval(timer) };
};
