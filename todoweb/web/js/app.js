/* =========================================================
   待办清单 · H5 前端
   所有数据操作都通过 window.pywebview.api（Python 后端）走
   ========================================================= */
(() => {
  "use strict";

  const THEMES = [
    { id: "midnight", name: "午夜", colors: ["#5866e6", "#00b2ff"] },
    { id: "aurora", name: "极光", colors: ["#14aa96", "#3c78ff"] },
    { id: "sakura", name: "樱花", colors: ["#ff5a96", "#9660ff"] },
    { id: "mint", name: "薄荷", colors: ["#1ebe82", "#00a0be"] },
    { id: "ember", name: "余烬", colors: ["#dc5a28", "#ff963c"] },
  ];

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

  let data = null;
  let tab = "pending";
  let itemIndex = new Map();
  let selectedId = null;
  let editingId = null;
  let doneOpen = new Map();
  let bound = false;
  let toastTimer = null;
  let grip = null;

  // ---------------- 小工具 ----------------
  function esc(text) {
    return String(text ?? "").replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[ch]));
  }

  function pad(n) { return String(n).padStart(2, "0"); }

  function dayStr(d) {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function todayStr() { return dayStr(new Date()); }

  function yesterdayStr() {
    const d = new Date(Date.now() - 86400000);
    return dayStr(d);
  }

  function fmtDay(day) {
    if (!day) return "未知日期";
    if (day === todayStr()) return "今天 · " + day.slice(5);
    if (day === yesterdayStr()) return "昨天 · " + day.slice(5);
    return day;
  }

  function api() { return window.pywebview && window.pywebview.api; }

  function showToast(text) {
    const el = $("#toast");
    el.textContent = text;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 1600);
  }

  async function call(name, ...args) {
    const backend = api();
    if (!backend) { showToast("后端还没连上"); return null; }
    try {
      const result = await backend[name](...args);
      if (result && Array.isArray(result.lists)) {
        data = result;
        render();
      }
      return result;
    } catch (err) {
      console.error(name, err);
      showToast("操作失败");
      return null;
    }
  }

  // ---------------- 初始化 ----------------
  function boot() {
    if (api()) init();
    else window.addEventListener("pywebviewready", init, { once: true });
  }

  async function init() {
    if (bound) return;
    bound = true;
    try {
      data = await api().bootstrap();
    } catch (err) {
      console.error(err);
      showToast("数据加载失败");
      return;
    }
    const theme = (data.conf && data.conf.theme) || "midnight";
    document.body.dataset.theme = THEMES.some((t) => t.id === theme)
      ? theme : "midnight";
    tab = data.conf && data.conf.tab === "done" ? "done" : "pending";
    buildThemes();
    bindUi();
    render();
  }

  // ---------------- 渲染 ----------------
  function currentList() {
    if (!data) return null;
    return data.lists.find((l) => l.id === data.current) || data.lists[0] || null;
  }

  function indexItems(items) {
    for (const it of items) {
      itemIndex.set(it.id, it);
      indexItems(it.children || []);
    }
  }

  function render() {
    const list = currentList();
    if (!list) return;
    $("#listName").textContent = list.name;
    $("#listDot").style.background = list.color || "var(--accent)";
    $("#stat").textContent = `${data.counts.pending} 项未完成`;
    $("#pendingCount").textContent = data.counts.pending;
    $("#doneCount").textContent = data.counts.done;
    $$("#tabs .tab").forEach((b) => {
      b.classList.toggle("active", b.dataset.tab === tab);
    });

    itemIndex = new Map();
    indexItems(list.items);

    const box = $("#list");
    const scroll = box.scrollTop;
    box.innerHTML = "";
    const frag = document.createDocumentFragment();
    if (tab === "done") renderDone(frag, list.items);
    else renderPending(frag, list.items);
    box.appendChild(frag);
    if (!box.children.length) {
      const empty = document.createElement("div");
      empty.className = "empty";
      empty.textContent = tab === "done" ? "还没有已完成的任务" : "没有未完成的任务";
      box.appendChild(empty);
    }
    box.scrollTop = scroll;
    markSelected();
    markActiveTheme();
  }

  function rowEl(it, depth) {
    const kids = it.children || [];
    const hasKids = kids.length > 0;
    const row = document.createElement("div");
    row.className = "row"
      + (hasKids ? " group" : "")
      + (it.done ? " done" : "")
      + (it.id === selectedId ? " selected" : "");
    row.dataset.id = it.id;
    row.style.setProperty("--depth", depth);
    row.innerHTML = `
      <button class="chev${hasKids ? (it.open ? " open" : "") : " blank"}" data-act="open"></button>
      <button class="box${it.done ? " on" : ""}" data-act="toggle"></button>
      <span class="text" data-act="select">${esc(it.text)}</span>
      ${it.note ? '<span class="note" title="有便签">✎</span>' : ""}
      ${it.pinned ? '<span class="pin" title="置顶">📌</span>' : ""}
      ${hasKids ? `<span class="leaf">${it.leaf[0]}/${it.leaf[1]}</span>` : ""}
    `;
    return row;
  }

  function itemRows(it, depth) {
    const frag = document.createDocumentFragment();
    frag.appendChild(rowEl(it, depth));
    if (it.open && (it.children || []).length) {
      for (const kid of it.children) frag.appendChild(itemRows(kid, depth + 1));
    }
    return frag;
  }

  function renderPending(container, items) {
    for (const it of items) {
      if (it.done) continue;
      container.appendChild(itemRows(it, 0));
    }
  }

  // ---------------- 已完成：天/月/年三层收纳 ----------------
  function groupChild(pool, kind, key) {
    let node = pool.find((n) => n.kind === kind && n.key === key);
    if (!node) {
      node = { kind, key, items: [], children: [] };
      pool.push(node);
    }
    return node;
  }

  function groupDone(items) {
    const now = new Date();
    const thisMonth = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
    const thisYear = String(now.getFullYear());
    const tree = [];
    for (const it of items) {
      const raw = (it.completed || it.created || "").slice(0, 10);
      if (raw.length < 10) {
        groupChild(tree, "day", "未知").items.push(it);
        continue;
      }
      const month = raw.slice(0, 7);
      const year = raw.slice(0, 4);
      if (month === thisMonth) {
        groupChild(tree, "day", raw).items.push(it);
      } else if (year === thisYear) {
        const m = groupChild(tree, "month", month);
        groupChild(m.children, "day", raw).items.push(it);
      } else {
        const y = groupChild(tree, "year", year);
        const m = groupChild(y.children, "month", month);
        groupChild(m.children, "day", raw).items.push(it);
      }
    }
    return tree;
  }

  function groupCount(node) {
    let total = node.items.length;
    for (const c of node.children) total += groupCount(c);
    return total;
  }

  function groupLabel(node) {
    if (node.kind === "day") return fmtDay(node.key === "未知" ? "" : node.key);
    return node.key;
  }

  function groupOpen(node) {
    const gid = node.kind + ":" + node.key;
    if (doneOpen.has(gid)) return doneOpen.get(gid);
    return node.kind === "day";
  }

  function renderGroup(node, depth) {
    const frag = document.createDocumentFragment();
    const open = groupOpen(node);
    const head = document.createElement("div");
    head.className = "gsep";
    head.dataset.group = node.kind + ":" + node.key;
    head.style.setProperty("--depth", depth);
    head.innerHTML = `
      <span class="chev${open ? " open" : ""}"></span>
      <span class="gname">${esc(groupLabel(node))}</span>
      <span class="gcount">${groupCount(node)}</span>
    `;
    frag.appendChild(head);
    if (open) {
      for (const it of node.items) frag.appendChild(itemRows(it, depth + 1));
      for (const child of node.children) frag.appendChild(renderGroup(child, depth + 1));
    }
    return frag;
  }

  function renderDone(container, items) {
    const roots = items.filter((it) => it.done);
    roots.sort((a, b) => (b.completed || b.created || "")
      .localeCompare(a.completed || a.created || ""));
    for (const node of groupDone(roots)) container.appendChild(renderGroup(node, 0));
  }

  // ---------------- 列表事件 ----------------
  function markSelected() {
    $$("#list .row").forEach((row) => {
      row.classList.toggle("selected", row.dataset.id === selectedId);
    });
  }

  function beginEdit(itemId) {
    const row = $(`.row[data-id="${CSS.escape(itemId)}"]`);
    const item = itemIndex.get(itemId);
    if (!row || !item) return;
    const text = row.querySelector(".text");
    if (!text || row.querySelector(".edit")) return;
    const input = document.createElement("input");
    input.className = "edit";
    input.value = item.text;
    input.maxLength = 200;
    text.replaceWith(input);
    editingId = itemId;
    input.focus();
    input.select();
    let finished = false;
    const finish = async (save) => {
      if (finished) return;
      finished = true;
      editingId = null;
      const value = input.value.trim();
      if (save && value && value !== item.text) {
        await call("set_text", itemId, value);
      } else {
        render();
      }
    };
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") { e.preventDefault(); finish(true); }
      if (e.key === "Escape") { e.preventDefault(); finish(false); }
    });
    input.addEventListener("blur", () => finish(true));
    input.addEventListener("mousedown", (e) => e.stopPropagation());
  }

  function onListClick(e) {
    const group = e.target.closest(".gsep");
    if (group) {
      const key = group.dataset.group;
      const chev = group.querySelector(".chev");
      const isOpen = !!(chev && chev.classList.contains("open"));
      doneOpen.set(key, !isOpen);
      render();
      return;
    }
    const row = e.target.closest(".row");
    if (!row) return;
    const act = e.target.closest("[data-act]");
    const action = act && act.dataset.act;
    const item = itemIndex.get(row.dataset.id);
    if (action === "toggle") {
      call("toggle_item", row.dataset.id);
      return;
    }
    if (action === "open" && item) {
      call("set_open", item.id, !item.open);
      return;
    }
    selectedId = row.dataset.id;
    markSelected();
  }

  function showContext(itemId, x, y) {
    const item = itemIndex.get(itemId);
    if (!item) return;
    const menu = $("#ctxMenu");
    menu.innerHTML = `
      <button class="mi" data-cmd="child">加子项</button>
      <button class="mi" data-cmd="pin">${item.pinned ? "取消置顶" : "置顶"}</button>
      <button class="mi" data-cmd="edit">重命名</button>
      <div class="sep"></div>
      <button class="mi danger" data-cmd="delete">删除</button>
    `;
    menu.hidden = false;
    const w = menu.offsetWidth;
    const h = menu.offsetHeight;
    menu.style.left = Math.max(8, Math.min(x, innerWidth - w - 8)) + "px";
    menu.style.top = Math.max(8, Math.min(y, innerHeight - h - 8)) + "px";
    menu.onclick = async (e) => {
      const cmd = e.target.closest("[data-cmd]");
      if (!cmd) return;
      menu.hidden = true;
      const action = cmd.dataset.cmd;
      if (action === "child") {
        const result = await call("add_item", itemId);
        if (result && result.new_id) beginEdit(result.new_id);
      } else if (action === "pin") {
        call("toggle_pin", itemId);
      } else if (action === "edit") {
        beginEdit(itemId);
      } else if (action === "delete") {
        const question = (item.children || []).length
          ? `删除「${item.text}」及它的子项？` : `删除「${item.text}」？`;
        if (confirm(question)) call("delete_item", itemId);
      }
    };
  }

  // ---------------- 清单切换 ----------------
  function showListMenu() {
    const menu = $("#listMenu");
    const rows = data.lists.map((l) => `
      <button class="mi" data-list="${l.id}">
        <span class="dot" style="background:${l.color}"></span>
        ${esc(l.name)}
        ${l.id === data.current ? '<span class="check">✓</span>' : ""}
      </button>`).join("");
    menu.innerHTML = rows + `
      <div class="sep"></div>
      <button class="mi" data-cmd="new">＋ 新建清单</button>
      <button class="mi" data-cmd="rename">重命名当前清单</button>
      <button class="mi danger" data-cmd="delete">删除当前清单</button>
    `;
    const rect = $("#listBtn").getBoundingClientRect();
    menu.hidden = false;
    const w = menu.offsetWidth;
    const h = menu.offsetHeight;
    menu.style.left = Math.max(8, Math.min(rect.left, innerWidth - w - 8)) + "px";
    menu.style.top = Math.max(8, Math.min(rect.bottom + 6, innerHeight - h - 8)) + "px";
    menu.onclick = async (e) => {
      const listBtn = e.target.closest("[data-list]");
      if (listBtn) {
        menu.hidden = true;
        call("select_list", listBtn.dataset.list);
        return;
      }
      const cmd = e.target.closest("[data-cmd]");
      if (!cmd) return;
      menu.hidden = true;
      const action = cmd.dataset.cmd;
      if (action === "new") {
        const name = prompt("新清单的名字", "新清单");
        if (name && name.trim()) call("add_list", name.trim());
      } else if (action === "rename") {
        const list = currentList();
        if (!list) return;
        const name = prompt("重命名清单", list.name);
        if (name && name.trim()) call("rename_list", list.id, name.trim());
      } else if (action === "delete") {
        const list = currentList();
        if (!list) return;
        if (data.lists.length <= 1) { showToast("至少保留一个清单"); return; }
        if (confirm(`删除清单「${list.name}」？里面的任务会一起移走（30 天后彻底删除）`)) {
          call("delete_list", list.id);
        }
      }
    };
  }

  // ---------------- 设置 ----------------
  function buildThemes() {
    $("#themes").innerHTML = THEMES.map((t) => `
      <button class="theme-chip" data-theme="${t.id}">
        <span class="sw" style="background:linear-gradient(135deg, ${t.colors[0]}, ${t.colors[1]})"></span>
        <span class="tname">${t.name}</span>
      </button>
    `).join("");
  }

  function markActiveTheme() {
    const current = document.body.dataset.theme;
    $$("#themes .theme-chip").forEach((chip) => {
      chip.classList.toggle("active", chip.dataset.theme === current);
    });
  }

  function openSheet(open) {
    $("#sheetMask").hidden = !open;
  }

  // ---------------- 窗口尺寸 ----------------
  function startGrip(e) {
    e.preventDefault();
    grip = {
      x: e.clientX, y: e.clientY,
      w: window.innerWidth, h: window.innerHeight,
      last: 0,
    };
    try { $("#grip").setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
  }

  function onGripMove(e) {
    if (!grip) return;
    const now = performance.now();
    if (now - grip.last < 40) return;
    grip.last = now;
    const w = Math.round(grip.w + (e.clientX - grip.x));
    const h = Math.round(grip.h + (e.clientY - grip.y));
    if (api()) api().resize(w, h);
  }

  // ---------------- 事件绑定 ----------------
  function bindUi() {
    $$(".titlebar button").forEach((btn) => {
      btn.addEventListener("mousedown", (e) => e.stopPropagation());
    });

    $("#minBtn").addEventListener("click", () => api() && api().minimize());
    $("#hideBtn").addEventListener("click", () => api() && api().hide());

    $$("#tabs .tab").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (tab === btn.dataset.tab) return;
        tab = btn.dataset.tab;
        render();
        call("set_conf", { tab });
      });
    });

    $("#addBtn").addEventListener("click", async () => {
      if (tab !== "pending") {
        tab = "pending";
        await call("set_conf", { tab });
      }
      const result = await call("add_item", "");
      if (result && result.new_id) beginEdit(result.new_id);
    });
    $("#expandBtn").addEventListener("click", () => call("set_all_open", true));
    $("#collapseBtn").addEventListener("click", () => call("set_all_open", false));

    $("#settingsBtn").addEventListener("click", () => {
      markActiveTheme();
      openSheet(true);
    });
    $("#sheetClose").addEventListener("click", () => openSheet(false));
    $("#sheetMask").addEventListener("click", (e) => {
      if (e.target === $("#sheetMask")) openSheet(false);
    });
    $("#themes").addEventListener("click", (e) => {
      const chip = e.target.closest("[data-theme]");
      if (!chip) return;
      const id = chip.dataset.theme;
      document.body.dataset.theme = id;
      markActiveTheme();
      call("set_conf", { theme: id });
    });
    $("#openData").addEventListener("click", () => api() && api().open_data_dir());
    $("#aboutVersion").textContent = data.version ? "v" + data.version : "";

    $("#listBtn").addEventListener("click", (e) => {
      e.stopPropagation();
      showListMenu();
    });

    $("#list").addEventListener("click", onListClick);
    $("#list").addEventListener("dblclick", (e) => {
      const row = e.target.closest(".row");
      if (row && e.target.closest(".text")) beginEdit(row.dataset.id);
    });
    $("#list").addEventListener("contextmenu", (e) => {
      const row = e.target.closest(".row");
      if (!row) return;
      e.preventDefault();
      selectedId = row.dataset.id;
      markSelected();
      showContext(row.dataset.id, e.clientX, e.clientY);
    });

    document.addEventListener("click", (e) => {
      if (!e.target.closest("#listMenu") && !e.target.closest("#listBtn")) {
        $("#listMenu").hidden = true;
      }
      if (!e.target.closest("#ctxMenu")) $("#ctxMenu").hidden = true;
    });

    document.addEventListener("keydown", (e) => {
      if (editingId) return;
      if (e.key === "Escape") {
        $("#listMenu").hidden = true;
        $("#ctxMenu").hidden = true;
        openSheet(false);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "n") {
        e.preventDefault();
        $("#addBtn").click();
        return;
      }
      if (e.key === "F2" && selectedId) {
        e.preventDefault();
        beginEdit(selectedId);
        return;
      }
      if (e.key === "Delete" && selectedId) {
        const item = itemIndex.get(selectedId);
        if (!item) return;
        const question = (item.children || []).length
          ? `删除「${item.text}」及它的子项？` : `删除「${item.text}」？`;
        if (confirm(question)) call("delete_item", selectedId);
        return;
      }
      if (e.key === "F5" || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "r")) {
        e.preventDefault();
        if (api()) api().reload_ui();
      }
    });

    $("#grip").addEventListener("pointerdown", startGrip);
    window.addEventListener("pointermove", onGripMove);
    window.addEventListener("pointerup", () => { grip = null; });
  }

  boot();
})();
