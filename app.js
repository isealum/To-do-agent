/* 待办提醒 Agent - PWA 逻辑（全部在手机浏览器本地运行） */

/* ---------- 常量与存储 ---------- */
var API_BASE = "https://api.deepseek.com";
var MODEL = "deepseek-chat";

function getKey() { return localStorage.getItem("ds_api_key") || ""; }
function getSendKey() { return localStorage.getItem("ds_sendkey") || ""; }
function getComputerAddr() { return localStorage.getItem("computer_addr") || ""; }

function getRelayAddr() {
  var a = (localStorage.getItem("relay_addr") || "").trim().replace(/\/+$/, "");
  if (a && !/^https?:\/\//i.test(a)) a = "https://" + a;
  return a;
}
function saveRelay(v) { localStorage.setItem("relay_addr", (v || "").trim()); }

function getNtfyTopic() {
  var t = localStorage.getItem("ntfy_topic") || "";
  if (!t) {
    t = "todo-" + Math.random().toString(36).slice(2, 10);
    localStorage.setItem("ntfy_topic", t);
  }
  return t;
}

function sendNtfy(text, at, title) {
  var topic = getNtfyTopic();
  if (!topic) return Promise.resolve(false);
  if (at) {
    var headers = {};
    if (title) headers["X-Title"] = title;
    headers["X-At"] = String(at);
    return fetch("https://ntfy.sh/" + topic, {
      method: "POST", mode: "cors", headers: headers, body: text
    }).then(function (r) { return r.ok; }).catch(function () { return false; });
  } else {
    return fetch("https://ntfy.sh/" + topic, {
      method: "POST", mode: "no-cors", body: text
    }).then(function () { return true; }).catch(function () { return false; });
  }
}

function scheduleNtfyReminder(t) {
  if (!getNtfyTopic()) return;
  var rt = parseReminderTime(t.due_date, t.due_time_hint);
  if (!rt || rt.getTime() <= Date.now()) return;
  var relay = getRelayAddr();
  if (relay) {
    fetch(relay.replace(/\/+$/, ""), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ topic: getNtfyTopic(), text: formatReminder(t), at: Math.floor(rt.getTime() / 1000) })
    }).catch(function () {});
  } else {
    sendNtfy(formatReminder(t), Math.floor(rt.getTime() / 1000), "🔔 " + (t.action || "提醒"));
  }
}

function supportsTimetrigger() {
  return typeof TimestampTrigger !== "undefined";
}

function scheduleLocalNotification(t) {
  if (!("Notification" in window)) return;
  if (Notification.permission !== "granted") return;
  if (!supportsTimetrigger()) return;
  var rt = parseReminderTime(t.due_date, t.due_time_hint);
  if (!rt || rt.getTime() <= Date.now()) return;
  navigator.serviceWorker.ready.then(function (reg) {
    try {
      reg.showNotification("🔔 " + (t.action || "提醒"), {
        body: formatReminder(t),
        tag: t.uid || "todo",
        icon: "icon-192.png",
        vibrate: [200, 100, 200],
        silent: false,
        showTrigger: new TimestampTrigger(rt.getTime())
      }).catch(function () {});
    } catch (e) {}
  });
}

function rescheduleAllLocal() {
  if (!supportsTimetrigger()) return;
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  loadTodos().forEach(function (t) { scheduleLocalNotification(t); });
}

function testLocalTrigger() {
  if (!("Notification" in window) || Notification.permission !== "granted") { alert("请先允许通知"); return; }
  if (!supportsTimetrigger()) { alert("此浏览器不支持 TimestampTrigger"); return; }
  var ts = Date.now() + 60000;
  navigator.serviceWorker.getRegistration().then(function (reg) {
    if (!reg) { alert("Service Worker 没注册/激活，无法用本地定时通知（确认用 https 打开且 sw.js 已部署）"); return; }
    reg.showNotification("⏰ 本地定时测试", {
      body: "如果约 60 秒后收到，说明本地定时通知可用",
      icon: "icon-192.png",
      vibrate: [200, 100, 200],
      silent: false,
      showTrigger: new TimestampTrigger(ts)
    }).then(function () {
      alert("已预约：约 60 秒后触发（" + new Date(ts).toLocaleTimeString() + "）。请锁屏等待");
    }).catch(function (e) {
      alert("预约失败：" + e.message);
    });
  });
}

function testNtfy() {
  var topic = document.getElementById("ntfy_topic").value.trim();
  if (!topic) { alert("请先填主题名"); return; }
  localStorage.setItem("ntfy_topic", topic);
  var relay = getRelayAddr();
  if (!relay) {
    sendNtfy("✅ ntfy 测试消息：收到说明配置成功！", null, null).then(function (ok) {
      alert(ok ? "已发送！去 ntfy App 里看看" : "发送失败，请检查网络或主题名");
    });
    return;
  }
  var base = relay.replace(/\/+$/, "");
  var at = Math.floor(Date.now() / 1000) + 60;
  var p1 = fetch(base, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ topic: topic, text: "✅ 测试1：立即消息（走中继）", at: null })
  }).then(function (r) { return r.json(); });
  var p2 = fetch(base, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ topic: topic, text: "⏰ 测试2：60秒后定时（走中继）", at: at })
  }).then(function (r) { return r.json(); });
  Promise.all([p1, p2]).then(function (arr) {
    alert("中继返回：\n1) 立即：" + JSON.stringify(arr[0]) + "\n2) 定时：" + JSON.stringify(arr[1]) + "\n\n请观察：立即那条应马上收到；定时那条应 60 秒后收到（不是马上）");
  }).catch(function (e) {
    alert("中继请求失败：" + e.message);
  });
}
function genUid() { return "t" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 7); }
function loadTodos() {
  try {
    var arr = JSON.parse(localStorage.getItem("todos") || "[]");
    var changed = false;
    arr.forEach(function (t) { if (!t.uid) { t.uid = genUid(); changed = true; } });
    if (changed) saveTodos(arr);
    return arr;
  } catch (e) { return []; }
}
function saveTodos(t) { localStorage.setItem("todos", JSON.stringify(t)); }
function loadNotified() { try { return new Set(JSON.parse(localStorage.getItem("notified") || "[]")); } catch (e) { return new Set(); } }
function saveNotified(s) { localStorage.setItem("notified", JSON.stringify(Array.from(s))); }

/* ---------- 调 DeepSeek ---------- */
async function chat(messages) {
  var key = getKey();
  if (!key || key.indexOf("在这里") >= 0) throw new Error("请先在上方设置里填写 API Key");
  var resp = await fetch(API_BASE + "/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Authorization": "Bearer " + key },
    body: JSON.stringify({ model: MODEL, messages: messages, response_format: { type: "json_object" }, temperature: 0 })
  });
  if (!resp.ok) {
    var t = await resp.text();
    throw new Error("HTTP " + resp.status + " " + t.slice(0, 200));
  }
  var data = await resp.json();
  return data.choices[0].message.content;
}

/* ---------- Prompt（照搬 Python 版） ---------- */
var EXTRACT_PROMPT = `你是「提取 Agent」。你的唯一职责：把用户转发的消息原文，翻译成结构化待办清单 json。
规则：
- 只提取原文里明确出现的信息，不要脑补、不要补全没写的细节、不要判断对错。
- 具体日期要解析出来（例如"明天"要按系统给出的"今天日期"换算成具体日期）；没有明确日期就写 null。
- 模糊的时间表达（如"下周找个时间"）不要硬造日期，而是写进对应待办的 ambiguities 里。
- constraints 的 type 只允许这四种：前置条件 / 排除条件 / 携带物 / 其他。
- 最终输出必须是一个合法 json 对象，结构如下：
{
  "todos": [
    {
      "id": "todo-1",
      "action": "要做什么",
      "due_date": "2026-12-05",
      "due_time_hint": "下午3点前",
      "constraints": [{"type": "前置条件", "content": "..."}],
      "ambiguities": ["..."]
    }
  ]
}`;

var VERIFY_PROMPT = `你是「核验 Agent」。你的唯一职责：对照消息原文，找出"提取 Agent"漏掉的约束或未标注的歧义。

工作方法（像人工质检一样，严格执行）：
1. 先把原文里提到的每一件"具体要做/要注意的事"逐条列成一张清单。包括：
   - 动作型事项，例如"订个位置""整理进度文档"——它们对主待办来说就是前置条件，属于约束，不要因为像"动作"就跳过；
   - 排除/携带类，例如"别用旧模板""带身份证"。
2. 拿着这张清单，逐条到"提取结果"里找对应：
   - 找不到 → 遗漏；
   - 找到了但写得含糊、丢了关键内容（例如只写"会前完成"，没写"完成什么：整理进度文档"）→ 也按遗漏，按原文补全。
3. 原文里没说清的点（时间/地点/对象模糊，如"老地方""具体几点没定"），提取结果没标出的 → 归到 missed_ambiguities。

规则（严格遵守）：
- 只输出遗漏项，绝不重写、绝不重复已经有的内容；如果已经完整就输出空数组。
- missed_constraints 每条带 todo_id（用提取结果里已有的 id），type 只能是：前置条件 / 排除条件 / 携带物 / 其他。
- 最终输出必须是一个合法 json 对象，结构如下：
{
  "missed_constraints": [{"todo_id": "todo-1", "type": "前置条件", "content": "..."}],
  "missed_ambiguities": [{"todo_id": "todo-2", "content": "..."}]
}`;

/* ---------- 提取 / 核验 / 合并 ---------- */
function todayLocal() {
  var d = new Date();
  var m = String(d.getMonth() + 1).padStart(2, "0");
  var day = String(d.getDate()).padStart(2, "0");
  return d.getFullYear() + "-" + m + "-" + day;
}

async function extract(message) {
  var today = todayLocal();
  var raw = await chat([
    { role: "system", content: EXTRACT_PROMPT + "\n今天日期是 " + today + "。" },
    { role: "user", content: message }
  ]);
  return JSON.parse(raw);
}

async function verify(message, ext) {
  var raw = await chat([
    { role: "system", content: VERIFY_PROMPT },
    { role: "user", content: JSON.stringify({ "原文": message, "提取结果": ext }) }
  ]);
  return JSON.parse(raw);
}

function merge(ext, ver) {
  var todos = ext.todos || [];
  var byId = {};
  todos.forEach(function (t) { byId[t.id] = t; });
  (ver.missed_constraints || []).forEach(function (m) {
    var t = byId[m.todo_id];
    if (t) { (t.constraints = t.constraints || []).push({ type: m.type, content: m.content }); }
  });
  (ver.missed_ambiguities || []).forEach(function (m) {
    var t = byId[m.todo_id];
    if (t) { (t.ambiguities = t.ambiguities || []).push(m.content); }
  });
  return ext;
}

/* ---------- 时间解析（照搬 Python 版） ---------- */
var CN_DIGIT = { "零": 0, "一": 1, "二": 2, "两": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9, "十": 10 };
function cnInt(s) {
  s = (s || "").trim();
  if (!s) return null;
  if (s.indexOf("十") >= 0) {
    var parts = s.split("十");
    var tens = parts[0] ? (CN_DIGIT[parts[0]] == null ? 1 : CN_DIGIT[parts[0]]) : 1;
    var ones = parts[1] ? (CN_DIGIT[parts[1]] == null ? 0 : CN_DIGIT[parts[1]]) : 0;
    return tens * 10 + ones;
  }
  return CN_DIGIT[s] == null ? null : CN_DIGIT[s];
}
function extractHour(hint) {
  var m = (hint || "").match(/(\d{1,2})\s*[:：点]/);
  if (m) return parseInt(m[1], 10);
  m = (hint || "").match(/([零一二两三四五六七八九十]+)点/);
  if (m) return cnInt(m[1]);
  return null;
}
function extractMinute(hint) {
  hint = hint || "";
  if (hint.indexOf("半") >= 0) return 30;
  var after = hint.indexOf("点") >= 0 ? hint.split("点").pop() : "";
  var m = after.match(/(\d{1,2})/);
  if (m) return parseInt(m[1], 10);
  m = after.match(/([零一二两三四五六七八九十]+)分?/);
  if (m) return cnInt(m[1]) || 0;
  m = hint.match(/[:：](\d{1,2})/);
  if (m) return parseInt(m[1], 10);
  return 0;
}
function parseReminderTime(dueDate, hint) {
  if (!dueDate) return null;
  var d = new Date(dueDate + "T00:00:00");
  if (isNaN(d.getTime())) return null;
  var hour = extractHour(hint) == null ? 9 : extractHour(hint);
  var minute = extractMinute(hint);
  if (/(下午|晚上|中午)/.test(hint || "") && hour < 12) hour += 12;
  d.setHours(hour, minute, 0, 0);
  return d;
}

/* ---------- 提醒 ---------- */
function todoKey(t) { return [t.action || "", t.due_date || "", t.due_time_hint || ""].join("|"); }

function formatReminder(t) {
  var lines = ["🔔 提醒：" + (t.action || "(无标题)")];
  var due = [t.due_date || "", t.due_time_hint || ""].filter(Boolean);
  if (due.length) lines.push("时间：" + due.join(" "));
  var cons = t.constraints || [];
  if (cons.length) {
    lines.push("注意事项：");
    cons.forEach(function (c) { lines.push("- [" + (c.type || "其他") + "] " + c.content); });
  }
  var ambs = t.ambiguities || [];
  if (ambs.length) {
    lines.push("待确认：");
    ambs.forEach(function (a) { lines.push("- " + a); });
  }
  return lines.join("\n");
}

function sendWechat(title, desp) {
  var key = getSendKey();
  if (!key || key.indexOf("在这里") >= 0) return;
  var body = "title=" + encodeURIComponent(title) + "&desp=" + encodeURIComponent(desp);
  try {
    fetch("https://sctapi.ftqq.com/" + key + ".send", {
      method: "POST",
      mode: "no-cors",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body
    });
  } catch (e) {}
}

function checkReminders() {
  var todos = loadTodos();
  var notified = loadNotified();
  var now = new Date();
  todos.forEach(function (t) {
    var k = todoKey(t);
    if (notified.has(k)) return;
    var rt = parseReminderTime(t.due_date, t.due_time_hint);
    if (rt && now >= rt) {
      notified.add(k);
      showReminder(t);
    }
  });
  saveNotified(notified);
}

function showReminder(t) {
  var text = formatReminder(t);
  showBanner(text);
  if ("Notification" in window && Notification.permission === "granted") {
    try { new Notification("🔔 " + (t.action || "提醒"), { body: text }); } catch (e) {}
  }
  sendWechat("🔔 " + (t.action || "提醒"), text);
}

/* ---------- UI ---------- */
function esc(s) { s = String(s == null ? "" : s); return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }

function renderTodo(t) {
  var cons = (t.constraints || []).map(function (c) { return '<span class="tag">' + esc(c.type) + '：' + esc(c.content) + '</span>'; }).join("");
  var ambs = (t.ambiguities || []).map(function (a) { return '<div class="amb">⚠️ ' + esc(a) + '</div>'; }).join("");
  return '<div class="todo"><div class="todo-top"><b>' + esc(t.action) + '</b><span><button class="edit" onclick="openEdit(\'' + t.uid + '\')">编辑</button><button class="del" onclick="delTodo(\'' + t.uid + '\')">删除</button></span></div><div class="meta">' + (t.due_date || "") + " " + (t.due_time_hint || "") + '</div><div>' + cons + '</div>' + ambs + '</div>';
}

async function doExtract() {
  var msg = document.getElementById("msg").value.trim();
  if (!msg) { alert("请先粘贴消息"); return; }
  var btn = document.getElementById("btn");
  btn.disabled = true; btn.textContent = "提取中…";
  try {
    var ext = await extract(msg);
    var ver = await verify(msg, ext);
    var merged = merge(ext, ver);
    var newTodos = merged.todos || [];
    newTodos.forEach(function (t) { t.uid = genUid(); });
    var todos = loadTodos().concat(newTodos);
    saveTodos(todos);
    ensureNotifyPermission();
    newTodos.forEach(function (t) { scheduleNtfyReminder(t); scheduleLocalNotification(t); });
    var list = (merged.todos || []).map(renderTodo).join("") || '<div class="empty">没有识别到待办</div>';
    document.getElementById("result").innerHTML = '<div class="card"><h2 style="margin:0 0 8px">刚提取的结果</h2>' + list + '</div>';
    document.getElementById("msg").value = "";
    loadTodosUI();
    checkReminders();
  } catch (e) {
    alert("失败：" + e.message);
  } finally {
    btn.disabled = false; btn.textContent = "提取待办";
  }
}

function loadTodosUI() {
  var todos = loadTodos();
  document.getElementById("todos").innerHTML = todos.length ? todos.map(renderTodo).join("") : '<div class="empty">暂无待办</div>';
}

function delTodo(uid) {
  saveTodos(loadTodos().filter(function (t) { return t.uid !== uid; }));
  loadTodosUI();
}

function clearTodos() {
  if (!confirm("确定清空全部待办吗？")) return;
  saveTodos([]);
  loadTodosUI();
  document.getElementById("result").innerHTML = "";
}

var _editingUid = null;
var _editingTodo = null;

function openEdit(uid) {
  var t = null;
  loadTodos().forEach(function (x) { if (x.uid === uid) t = x; });
  if (!t) return;
  _editingUid = uid;
  _editingTodo = JSON.parse(JSON.stringify(t));
  document.getElementById("e-action").value = t.action || "";
  document.getElementById("e-date").value = t.due_date || "";
  document.getElementById("e-time").value = t.due_time_hint || "";
  renderEditLists();
  document.getElementById("modal").style.display = "flex";
}

function renderEditLists() {
  var cons = (_editingTodo.constraints || []).map(function (c, i) {
    return '<div class="row-item"><span>' + esc(c.type) + '：' + esc(c.content) + '</span><button class="del" onclick="delConstraint(' + i + ')">✕</button></div>';
  }).join("");
  document.getElementById("e-cons").innerHTML = cons || '<div class="empty">暂无约束</div>';
  var ambs = (_editingTodo.ambiguities || []).map(function (a, i) {
    return '<div class="row-item"><span>⚠️ ' + esc(a) + '</span><button class="del" onclick="delAmbiguity(' + i + ')">✕</button></div>';
  }).join("");
  document.getElementById("e-ambs").innerHTML = ambs || '<div class="empty">暂无歧义</div>';
}

function addConstraint() {
  var type = document.getElementById("e-ctype").value;
  var content = document.getElementById("e-ccontent").value.trim();
  if (!content) { alert("请输入约束内容"); return; }
  _editingTodo.constraints = _editingTodo.constraints || [];
  _editingTodo.constraints.push({ type: type, content: content });
  document.getElementById("e-ccontent").value = "";
  renderEditLists();
}

function delConstraint(i) {
  _editingTodo.constraints.splice(i, 1);
  renderEditLists();
}

function addAmbiguity() {
  var content = document.getElementById("e-amb").value.trim();
  if (!content) { alert("请输入歧义内容"); return; }
  _editingTodo.ambiguities = _editingTodo.ambiguities || [];
  _editingTodo.ambiguities.push(content);
  document.getElementById("e-amb").value = "";
  renderEditLists();
}

function delAmbiguity(i) {
  _editingTodo.ambiguities.splice(i, 1);
  renderEditLists();
}

function saveEdit() {
  _editingTodo.action = document.getElementById("e-action").value.trim() || "(无标题)";
  _editingTodo.due_date = document.getElementById("e-date").value.trim() || null;
  _editingTodo.due_time_hint = document.getElementById("e-time").value.trim() || null;
  var todos = loadTodos().map(function (t) { return t.uid === _editingUid ? _editingTodo : t; });
  saveTodos(todos);
  scheduleNtfyReminder(_editingTodo);
  scheduleLocalNotification(_editingTodo);
  closeEdit();
  loadTodosUI();
}

function closeEdit() {
  document.getElementById("modal").style.display = "none";
  _editingUid = null;
  _editingTodo = null;
}

function ensureNotifyPermission() {
  if (!("Notification" in window)) return;
  if (Notification.permission === "granted" || Notification.permission === "denied") return;
  try {
    Notification.requestPermission().then(function () {}).catch(function () {});
  } catch (e) {}
}

function enableNotify() {
  if (!("Notification" in window)) {
    alert("此浏览器不支持通知（需要 https 网址或安装版）");
    return;
  }
  if (Notification.permission === "granted") { alert("通知已开启 ✓"); rescheduleAllLocal(); return; }
  if (Notification.permission === "denied") {
    alert("通知权限之前被拒绝了，需要手动开启：\n点地址栏左侧的图标（锁/设置）→ 权限/网站设置 → 通知 → 允许\n然后刷新页面。");
    return;
  }
  Notification.requestPermission().then(function (p) {
    if (p === "granted") { alert("已开启通知 ✓"); rescheduleAllLocal(); }
    else if (p === "denied") alert("通知权限被拒绝了，需要手动开启：\n点地址栏左侧的图标（锁/设置）→ 权限/网站设置 → 通知 → 允许\n然后刷新页面。");
    else alert("没有允许通知（弹框可能被关了）。再点一次，或到网站设置里允许通知。");
  });
}

function syncToComputer(mode) {
  var addr = document.getElementById("computer").value.trim();
  if (!addr) { alert("请先填电脑地址"); return; }
  addr = addr.replace(/\/+$/, "");
  localStorage.setItem("computer_addr", addr);
  var todos = loadTodos();
  if (!todos.length) { alert("没有待办可同步"); return; }
  var names = { append: "追加", update: "修改", replace: "覆盖" };
  fetch(addr + "/sync", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ todos: todos, mode: mode })
  }).then(function (r) { return r.json(); }).then(function (d) {
    if (d.ok) alert(names[mode] + "同步成功！电脑上现在共 " + d.total + " 条待办");
    else alert("同步失败：" + (d.error || "未知错误"));
  }).catch(function () {
    alert("同步失败：连不上电脑。请确认电脑地址正确、电脑在运行 phone_sync.py、且手机和电脑同一 WiFi");
  });
}

function saveKey() {
  var k = document.getElementById("apikey").value.trim();
  var sk = document.getElementById("sendkey").value.trim();
  if (!k) { alert("请输入 AI 的 Key"); return; }
  localStorage.setItem("ds_api_key", k);
  if (sk) localStorage.setItem("ds_sendkey", sk);
  document.getElementById("keyStatus").textContent = sk ? "已保存 Key + SendKey ✓" : "已保存 Key ✓";
}

function showBanner(text) {
  var b = document.getElementById("banner");
  b.textContent = "🔔 " + text;
  b.style.display = "block";
  setTimeout(function () { b.style.display = "none"; }, 10000);
}

/* ---------- 启动 ---------- */
function boot() {
  document.getElementById("apikey").value = getKey();
  document.getElementById("sendkey").value = getSendKey();
  document.getElementById("computer").value = getComputerAddr();
  document.getElementById("ntfy_topic").value = getNtfyTopic();
  document.getElementById("relay_addr").value = getRelayAddr();
  if (getKey()) document.getElementById("keyStatus").textContent = "已保存 Key ✓";
  if ("serviceWorker" in navigator) { navigator.serviceWorker.register("sw.js").catch(function () {}); }
  loadTodosUI();
  document.getElementById("ver").textContent = "PWA v1.14 · 本地定时+震动版";
  var tsEl = document.getElementById("triggerStatus");
  if (tsEl) tsEl.textContent = "本地定时通知（TimestampTrigger）：" + (typeof TimestampTrigger !== "undefined" ? "✅ 支持" : "❌ 不支持（可试 chrome://flags 开启）");
  if (loadTodos().length > 0) ensureNotifyPermission();
  rescheduleAllLocal();
  checkReminders();
  setInterval(checkReminders, 30000);
}
boot();
