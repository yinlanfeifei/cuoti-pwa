/* ============================================================
 * 错题本 PWA —— 主逻辑 app.js
 * 数据结构 / 本地存储 / 路由 / 页面渲染 / AI对接 / WorkBuddy同步
 * 说明：图片经 canvas 压缩后以 dataURL 存 localStorage（单张约100-300KB），
 *       如需更大容量可升级为 IndexedDB（结构预留见注释）。
 * ============================================================ */

/* ---------- 1. 科目与教材配置 ---------- */
const SUBJECTS = [
  { id: "yuwen",   name: "语文", version: "人教版" },
  { id: "shuxue",  name: "数学", version: "北师大版" },
  { id: "yingyu",  name: "英语", version: "人教版" },
  { id: "wuli",    name: "物理", version: "苏教版" },
  { id: "daofa",   name: "道法", version: "人教版" },
  { id: "lishi",   name: "历史", version: "人教版" },
  { id: "shengwu", name: "生物", version: "人教版" }
];
const subjectById = (id) => SUBJECTS.find((s) => s.id === id) || { name: id, version: "" };

/* 掌握标记：0未掌握 1待巩固 2已掌握 */
const MASTERY = [
  { value: 0, label: "未掌握", cls: "red" },
  { value: 1, label: "待巩固", cls: "yellow" },
  { value: 2, label: "已掌握", cls: "green" }
];
const masteryLabel = (v) => (MASTERY.find((m) => m.value === v) || MASTERY[0]).label;
const masteryCls   = (v) => (MASTERY.find((m) => m.value === v) || MASTERY[0]).cls;

/* ---------- 2. 本地存储层（localStorage 封装，可平滑替换为 IndexedDB） ---------- */
const Store = {
  KEY: "cuoti_records_v1",
  read()  { try { return JSON.parse(localStorage.getItem(this.KEY)) || []; } catch { return []; } },
  write(records) { localStorage.setItem(this.KEY, JSON.stringify(records)); },
  add(rec)    { const r = this.read(); r.unshift(rec); this.write(r); },
  update(rec) { const r = this.read(); const i = r.findIndex((x) => x.id === rec.id); if (i >= 0) { r[i] = rec; this.write(r); } },
  remove(id)  { this.write(this.read().filter((x) => x.id !== id)); },
  get(id)     { return this.read().find((x) => x.id === id); }
};

/* ---------- 3. 全局状态 ---------- */
let state = {
  records: Store.read(),
  pendingImage: null,   /* 待识别图片 dataURL */
  aiResult: null,       /* AI 返回的标准化结果 */
  quizQueue: [],        /* 复习抽题队列 */
  quizCurrent: null
};

/* ---------- 4. 工具函数 ---------- */
const $  = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const today = () => new Date().toISOString().slice(0, 10);

/* 设置读写（WorkBuddy API 地址、AI 接口地址） */
const getSetting = (k, dflt = "") => localStorage.getItem("cuoti_cfg_" + k) ?? dflt;
const setSetting = (k, v) => localStorage.setItem("cuoti_cfg_" + k, v);

/* ---------- 5. 图片压缩：手机原图几 MB，压到长边1000px、JPEG 0.7 ---------- */
function compressImage(dataUrl, maxSide = 1000, quality = 0.7) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      let { width: w, height: h } = img;
      const scale = Math.min(1, maxSide / Math.max(w, h));
      w = Math.round(w * scale); h = Math.round(h * scale);
      const canvas = document.createElement("canvas");
      canvas.width = w; canvas.height = h;
      canvas.getContext("2d").drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL("image/jpeg", quality));
    };
    img.onerror = () => resolve(dataUrl); /* 压缩失败就用原图 */
    img.src = dataUrl;
  });
}

function readFileAsDataURL(file) {
  return new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(fr.result);
    fr.onerror = rej;
    fr.readAsDataURL(file);
  });
}

/* ---------- 6. 弹窗 ---------- */
function showLoading(text = "AI 识别中，请稍候…") {
  $("#dialog").innerHTML = `<div class="dialog"><h3>${esc(text)}</h3><div class="spinner"></div></div>`;
  $("#overlay").classList.add("show");
}
function showDialog(html) {
  $("#dialog").innerHTML = `<div class="dialog">${html}</div>`;
  $("#overlay").classList.add("show");
}
function closeDialog() { $("#overlay").classList.remove("show"); }

/* ---------- 7. AI 识别对接 ----------
 * 流程：把压缩后的图片发给配置的 AI 接口（默认 Kimi/Moonshot 视觉接口），
 * 返回 JSON 后解析。若未配置接口，进入手动录入模式（学生可自行核对）。
 * 提示词模板见随附《Kimi错题识别专用提示词.md》。
 * ------------------------------------------------ */
async function callAIForRecognition(imageDataUrl, manualSubject) {
  const apiUrl  = getSetting("ai_api", "");
  const apiKey  = getSetting("ai_key", "");
  const prompt  = getSetting("ai_prompt", DEFAULT_AI_PROMPT);

  if (!apiUrl || !apiKey) return null; /* 未配置 → 手动录入 */

  const body = {
    model: getSetting("ai_model", "moonshot-v1-8k-vision-preview"),
    messages: [{
      role: "system",
      content: prompt /* 系统提示词：固定输出格式，见配套提示词文档 */
    }, {
      role: "user",
      content: [
        { type: "image_url", image_url: { url: imageDataUrl } }, /* dataURL 直接传入 */
        { type: "text", text: "请识别这道错题。科目提示：" + (subjectById(manualSubject).name || "未知") }
      ]
    }],
    temperature: 0.2,
    response_format: { type: "json_object" } /* 强制 JSON，方便导入 */
  };

  const resp = await fetch(apiUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + apiKey },
    body: JSON.stringify(body)
  });
  if (!resp.ok) throw new Error("AI 接口错误：" + resp.status);
  const data = await resp.json();
  /* 解析模型返回：兼容 choices[0].message.content 为 JSON 字符串 */
  const content = data.choices?.[0]?.message?.content ?? "";
  try { return JSON.parse(content); }
  catch { /* 模型偶尔多输出说明文字，尝试截取第一个 { 到最后一个 } */
    const m = content.match(/\{[\s\S]*\}/);
    if (m) return JSON.parse(m[0]);
    throw new Error("AI 返回格式无法解析");
  }
}

/* ---------- 8. WorkBuddy 数据同步 ----------
 * 字段与 WorkBuddy 表格一一对应：
 * 编号/科目/教材版本/章节知识点/原题图片链接/原题文本/学生错解/
 * 正确解析/错因/变式题内容/变式题答案/录入日期/掌握标记/复习次数
 * 接口约定（在 WorkBuddy 中建立 Webhook/API 端点后填入设置页）：
 *   POST {wbUrl}/api/records        → 写入单条
 *   GET  {wbUrl}/api/records        → 拉取全部（返回 {records:[...]})
 *   PUT  {wbUrl}/api/records/{id}   → 更新（掌握标记/复习次数变化时）
 * ------------------------------------------------ */
function recordToWorkBuddy(rec) {
  /* 图片链接：本地 dataURL 无法跨端引用，这里上传后返回的链接优先，否则留空 */
  return {
    "编号": rec.id,
    "科目": subjectById(rec.subject).name,
    "教材版本": subjectById(rec.subject).version,
    "章节知识点": rec.knowledge || "",
    "原题图片链接": rec.imageUrl || "",
    "原题文本": rec.question || "",
    "学生错解": rec.wrongAnswer || "",
    "正确解析": rec.analysis || "",
    "错因": rec.reason || "",
    "变式题内容": (rec.variants || []).map((v, i) => `变式${i + 1}：${v.q}`).join("\n"),
    "变式题答案": (rec.variants || []).map((v, i) => `变式${i + 1}答案：${v.a}`).join("\n"),
    "录入日期": rec.date,
    "掌握标记": masteryLabel(rec.mastery),
    "复习次数": rec.reviewCount || 0
  };
}

async function syncToWorkBuddy(rec) {
  const wbUrl = getSetting("wb_url", "");
  if (!wbUrl) throw new Error("未配置 WorkBuddy 地址（设置页填写）");
  const exists = await fetch(`${wbUrl}/api/records/${rec.id}`, { method: "HEAD" }).then(() => true).catch(() => false);
  const resp = await fetch(exists ? `${wbUrl}/api/records/${rec.id}` : `${wbUrl}/api/records`, {
    method: exists ? "PUT" : "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(recordToWorkBuddy(rec))
  });
  if (!resp.ok) throw new Error("WorkBuddy 同步失败：" + resp.status);
}

async function fetchFromWorkBuddy() {
  const wbUrl = getSetting("wb_url", "");
  if (!wbUrl) throw new Error("未配置 WorkBuddy 地址（设置页填写）");
  const resp = await fetch(`${wbUrl}/api/records`);
  if (!resp.ok) throw new Error("WorkBuddy 读取失败：" + resp.status);
  const data = await resp.json();
  return data.records || [];
}

/* WorkBuddy 记录 → 本地记录（读取回本地时做反向映射） */
function workBuddyToRecord(row) {
  const subj = SUBJECTS.find((s) => s.name === row["科目"])?.id || "yuwen";
  const variants = [];
  const qs = String(row["变式题内容"] || "").split("\n").filter(Boolean);
  const as = String(row["变式题答案"] || "").split("\n").filter(Boolean);
  qs.forEach((q, i) => variants.push({ q: q.replace(/^变式\d+：/, ""), a: (as[i] || "").replace(/^变式\d+答案：/, "") }));
  return {
    id: String(row["编号"] || uid()),
    subject: subj,
    knowledge: row["章节知识点"] || "",
    imageUrl: row["原题图片链接"] || "",
    question: row["原题文本"] || "",
    wrongAnswer: row["学生错解"] || "",
    analysis: row["正确解析"] || "",
    reason: row["错因"] || "",
    variants,
    date: row["录入日期"] || today(),
    mastery: Math.max(0, MASTERY.findIndex((m) => m.label === row["掌握标记"])),
    reviewCount: Number(row["复习次数"]) || 0,
    synced: true
  };
}

/* ---------- 9. 路由 ---------- */
const ROUTES = ["home", "add", "library", "quiz", "settings"];
function navigate(hash) { location.hash = "#" + hash; }
function handleRoute() {
  const hash = (location.hash || "#home").slice(1);
  const page = ROUTES.includes(hash) ? hash : "home";
  /* 切换页面显隐 + 底部导航高亮 */
  document.querySelectorAll(".page").forEach((p) => p.classList.toggle("active", p.id === "page-" + page));
  document.querySelectorAll("nav.bottom-nav button").forEach((b) => b.classList.toggle("active", b.dataset.route === page));
  ({ home: renderHome, add: renderAdd, library: renderLibrary, quiz: renderQuiz, settings: renderSettings })[page]();
  window.scrollTo(0, 0);
}
window.addEventListener("hashchange", handleRoute);

/* ---------- 10. 首页：科目入口 + 统计 ---------- */
function subjectStats(subjId) {
  const list = state.records.filter((r) => r.subject === subjId);
  return { total: list.length, todo: list.filter((r) => r.mastery < 2).length };
}
function renderHome() {
  $("#page-home").innerHTML = `
    <div class="summary-bar">
      <div class="cell"><b>${state.records.length}</b><span>错题总数</span></div>
      <div class="cell"><b>${state.records.filter((r) => r.mastery < 2).length}</b><span>待复习</span></div>
      <div class="cell"><b>${state.records.filter((r) => r.mastery === 2).length}</b><span>已掌握</span></div>
    </div>
    <div class="subject-grid">
      ${SUBJECTS.map((s) => {
        const st = subjectStats(s.id);
        return `<div class="subject-card" data-subject="${s.id}">
          <h3>${s.name}</h3><div class="ver">${s.version}</div>
          <div class="stats">
            <span>错题 <b class="total">${st.total}</b></span>
            <span>待复习 <b class="todo">${st.todo}</b></span>
          </div>
        </div>`;
      }).join("")}
    </div>`;
  /* 点击科目卡片 → 进错题库并带上科目筛选 */
  document.querySelectorAll(".subject-card").forEach((el) => {
    el.onclick = () => { sessionStorage.setItem("lib_subject", el.dataset.subject); navigate("library"); };
  });
}

/* ---------- 11. 拍照录入页 ---------- */
function renderAdd() {
  $("#page-add").innerHTML = `
    <div class="card">
      <label class="field" style="margin-top:0">科目（AI 识别会以此作为提示）</label>
      <select id="add-subject">${SUBJECTS.map((s) => `<option value="${s.id}">${s.name}（${s.version}）</option>`).join("")}</select>
    </div>
    <div class="upload-box" id="btn-camera">
      <div class="big">📷</div><p>拍照录入错题（调用摄像头）</p>
      <input type="file" id="file-camera" accept="image/*" capture="environment">
    </div>
    <div style="height:12px"></div>
    <div class="upload-box" style="border-color:#9ab5aa" id="btn-album">
      <div class="big">🖼️</div><p>从相册选择错题图片</p>
      <input type="file" id="file-album" accept="image/*">
    </div>
    <img class="preview-img" id="img-preview" style="display:none">
    <button class="btn block" id="btn-recognize" style="display:none;margin-top:14px">开始 AI 识别</button>
    <div id="ai-form" style="display:none"></div>`;

  const camInput = $("#file-camera"), albInput = $("#file-album");
  camInput.onchange = () => handleFile(camInput.files[0]);
  albInput.onchange = () => handleFile(albInput.files[0]);
  $("#btn-camera").onclick = () => camInput.click();
  $("#btn-album").onclick = () => albInput.click();
}

/* 选好图片：压缩 → 预览 → 显示识别按钮 */
async function handleFile(file) {
  if (!file) return;
  showLoading("图片处理中…");
  const raw = await readFileAsDataURL(file);
  state.pendingImage = await compressImage(raw);
  closeDialog();
  $("#img-preview").src = state.pendingImage;
  $("#img-preview").style.display = "block";
  $("#btn-recognize").style.display = "block";
  /* 绑定识别按钮 */
  $("#btn-recognize").onclick = startRecognition;
}

/* 识别主流程：优先 AI → 失败/未配置 → 手动录入 */
async function startRecognition() {
  const subj = $("#add-subject").value;
  showLoading("AI 识别中，请稍候…");
  let result = null;
  try { result = await callAIForRecognition(state.pendingImage, subj); }
  catch (e) { closeDialog(); showDialog(`<h3>AI 识别失败</h3><p style="font-size:.85rem;color:#7a8a83">${esc(e.message)}</p><button class="btn block" onclick="closeDialog();renderManualForm()">手动录入</button>`); return; }
  closeDialog();
  if (!result) { renderManualForm(); return; } /* 未配置 AI → 手动录入 */
  state.aiResult = result;
  renderAiConfirmForm(result);
}

/* AI 识别结果确认页：字段可微调，确认后入库 + 同步 WorkBuddy */
function renderAiConfirmForm(r) {
  const subjId = SUBJECTS.find((s) => s.name === (r.subject || "").replace(/\s/g, ""))?.id || $("#add-subject").value;
  const variants = Array.isArray(r.variants) ? r.variants.slice(0, 3) : [];
  $("#ai-form").style.display = "block";
  $("#ai-form").innerHTML = `
    <div class="card" style="margin-top:14px">
      <h3 style="font-size:1rem;color:var(--primary);margin-bottom:8px">✅ 识别完成，请核对（可直接修改）</h3>
      <label class="field">科目</label>
      <select id="f-subject">${SUBJECTS.map((s) => `<option value="${s.id}" ${s.id === subjId ? "selected" : ""}>${s.name}（${s.version}）</option>`).join("")}</select>
      <label class="field">章节知识点</label><input type="text" id="f-knowledge" value="${esc(r.knowledge || "")}">
      <label class="field">原题</label><textarea id="f-question" rows="3">${esc(r.question || "")}</textarea>
      <label class="field">学生错解</label><textarea id="f-wrong" rows="2">${esc(r.wrongAnswer || "")}</textarea>
      <label class="field">正确答案与解析</label><textarea id="f-analysis" rows="4">${esc(r.analysis || "")}</textarea>
      <label class="field">错因归类</label><input type="text" id="f-reason" value="${esc(r.reason || "")}">
      <label class="field">变式题（自动带出，可修改）</label>
      ${variants.map((v, i) => `
        <textarea id="f-vq${i}" rows="2" placeholder="变式${i + 1}题干">${esc(v.q || v.question || "")}</textarea>
        <textarea id="f-va${i}" rows="1" placeholder="变式${i + 1}参考答案" style="margin-top:4px">${esc(v.a || v.answer || "")}</textarea>`).join("")}
      <div class="btn-row">
        <button class="btn block" id="btn-save-ai">保存错题</button>
      </div>
      <div class="sync-status" id="sync-msg"></div>
    </div>`;
  $("#btn-save-ai").onclick = () => {
    const rec = buildRecordFromForm(subjId);
    saveRecord(rec);
  };
}

/* 手动录入表单（AI 不可用时的兜底，字段与 AI 版完全一致） */
function renderManualForm() {
  $("#btn-recognize").style.display = "none";
  $("#ai-form").style.display = "block";
  $("#ai-form").innerHTML = `
    <div class="card" style="margin-top:14px">
      <h3 style="font-size:1rem;color:var(--primary);margin-bottom:8px">📝 手动录入</h3>
      <label class="field">章节知识点</label><input type="text" id="f-knowledge">
      <label class="field">原题</label><textarea id="f-question" rows="3"></textarea>
      <label class="field">学生错解</label><textarea id="f-wrong" rows="2"></textarea>
      <label class="field">正确答案与解析</label><textarea id="f-analysis" rows="4"></textarea>
      <label class="field">错因归类</label><input type="text" id="f-reason" placeholder="如：概念不清 / 计算失误 / 审题偏差">
      <label class="field">变式题 1</label><textarea id="f-vq0" rows="2"></textarea><textarea id="f-va0" rows="1" placeholder="参考答案"></textarea>
      <label class="field">变式题 2</label><textarea id="f-vq1" rows="2"></textarea><textarea id="f-va1" rows="1" placeholder="参考答案"></textarea>
      <div class="btn-row"><button class="btn block" id="btn-save-ai">保存错题</button></div>
      <div class="sync-status" id="sync-msg"></div>
    </div>`;
  $("#btn-save-ai").onclick = () => saveRecord(buildRecordFromForm($("#add-subject").value));
}

/* 从表单收集字段 → 构造标准化记录 → 入库 → 同步 */
function buildRecordFromForm(defaultSubj) {
  const variants = [];
  for (let i = 0; i < 3; i++) {
    const q = ($("#f-vq" + i)?.value || "").trim();
    const a = ($("#f-va" + i)?.value || "").trim();
    if (q) variants.push({ q, a });
  }
  return {
    id: uid(),
    subject: $("#f-subject")?.value || defaultSubj,
    knowledge: $("#f-knowledge").value.trim(),
    question: $("#f-question").value.trim(),
    wrongAnswer: $("#f-wrong").value.trim(),
    analysis: $("#f-analysis").value.trim(),
    reason: $("#f-reason").value.trim(),
    variants,
    imageData: state.pendingImage,   /* 本地压缩图（离线可看） */
    imageUrl: "",                    /* 若部署了图床上传，可在此填链接 */
    date: today(),
    mastery: 0,
    reviewCount: 0,
    synced: false
  };
}

async function saveRecord(rec) {
  Store.add(rec);
  state.records = Store.read();
  const msg = $("#sync-msg");
  msg.className = "sync-status";
  msg.textContent = "正在同步 WorkBuddy…";
  try { await syncToWorkBuddy(rec); rec.synced = true; Store.update(rec); state.records = Store.read();
        msg.className = "sync-status ok"; msg.textContent = "✓ 已保存并同步 WorkBuddy"; }
  catch (e) { msg.className = "sync-status err"; msg.textContent = "本地已保存；WorkBuddy 同步失败：" + esc(e.message); }
  setTimeout(() => navigate("library"), 900);
}

/* ---------- 12. 错题库页：筛选 + 搜索 + 列表 + 详情 ---------- */
const libFilter = { subject: "", mastery: "", dateFrom: "", dateTo: "", keyword: "" };

function renderLibrary() {
  /* 支持从首页科目卡片带参进入 */
  const pre = sessionStorage.getItem("lib_subject");
  if (pre) { libFilter.subject = pre; sessionStorage.removeItem("lib_subject"); }

  $("#page-library").innerHTML = `
    <div class="filter-bar">
      <div class="row">
        <select id="flt-subject">
          <option value="">全部科目</option>
          ${SUBJECTS.map((s) => `<option value="${s.id}" ${libFilter.subject === s.id ? "selected" : ""}>${s.name}</option>`).join("")}
        </select>
        <select id="flt-mastery">
          <option value="">全部掌握度</option>
          ${MASTERY.map((m) => `<option value="${m.value}" ${libFilter.mastery === String(m.value) ? "selected" : ""}>${m.label}</option>`).join("")}
        </select>
      </div>
      <div class="row">
        <input type="text" id="flt-keyword" placeholder="搜索题干关键词…" value="${esc(libFilter.keyword)}">
      </div>
      <div class="row">
        <input type="date" id="flt-from" value="${libFilter.dateFrom}" style="margin-top:0">
        <input type="date" id="flt-to" value="${libFilter.dateTo}" style="margin-top:0">
      </div>
    </div>
    <div id="lib-list"></div>`;

  /* 绑定筛选器（变动即刷新） */
  $("#flt-subject").onchange = (e) => { libFilter.subject = e.target.value; renderLibList(); };
  $("#flt-mastery").onchange = (e) => { libFilter.mastery = e.target.value; renderLibList(); };
  $("#flt-keyword").oninput  = (e) => { libFilter.keyword = e.target.value; renderLibList(); };
  $("#flt-from").onchange = (e) => { libFilter.dateFrom = e.target.value; renderLibList(); };
  $("#flt-to").onchange   = (e) => { libFilter.dateTo = e.target.value; renderLibList(); };
  renderLibList();
}

function filteredRecords() {
  return state.records.filter((r) => {
    if (libFilter.subject && r.subject !== libFilter.subject) return false;
    if (libFilter.mastery !== "" && r.mastery !== Number(libFilter.mastery)) return false;
    if (libFilter.dateFrom && r.date < libFilter.dateFrom) return false;
    if (libFilter.dateTo && r.date > libFilter.dateTo) return false;
    if (libFilter.keyword && !(r.question || "").includes(libFilter.keyword)) return false;
    return true;
  });
}

function renderLibList() {
  const list = filteredRecords();
  const box = $("#lib-list");
  if (!list.length) { box.innerHTML = `<div class="empty">暂无符合条件的错题<br><br><button class="btn" onclick="navigate('add')">去拍照录入</button></div>`; return; }
  box.innerHTML = list.map((r) => `
    <div class="mistake-item" data-id="${r.id}">
      <img class="thumb" src="${esc(r.imageData || "icons/icon-192.png")}">
      <div class="info">
        <div class="q">${esc(r.question || "（无题干）")}</div>
        <div class="meta">
          ${subjectById(r.subject).name} · ${esc(r.knowledge || "未标注知识点")} · ${r.date} · 复习${r.reviewCount}次
          <span class="badge ${masteryCls(r.mastery)}">${masteryLabel(r.mastery)}</span>
        </div>
      </div>
    </div>`).join("");
  box.querySelectorAll(".mistake-item").forEach((el) => {
    el.onclick = () => showDetail(el.dataset.id);
  });
}

/* 单条错题详情：原图 / 原题 / 错解 / 解析 / 变式题 / 掌握标记 */
function showDetail(id) {
  const r = Store.get(id);
  if (!r) return;
  $("#page-library").innerHTML = `
    <button class="btn secondary" onclick="renderLibrary()">← 返回列表</button>
    <div class="card" style="margin-top:12px">
      ${r.imageData ? `<img src="${esc(r.imageData)}" style="width:100%;border-radius:10px">` : ""}
      <div class="detail-block"><h4>科目 / 教材</h4><div class="content">${subjectById(r.subject).name} · ${subjectById(r.subject).version}</div></div>
      <div class="detail-block"><h4>章节知识点</h4><div class="content">${esc(r.knowledge || "—")}</div></div>
      <div class="detail-block"><h4>原题</h4><div class="content">${esc(r.question)}</div></div>
      <div class="detail-block"><h4>学生错解</h4><div class="content" style="color:var(--red)">${esc(r.wrongAnswer || "—")}</div></div>
      <div class="detail-block"><h4>正确答案与解析</h4><div class="content">${esc(r.analysis)}</div></div>
      <div class="detail-block"><h4>错因归类</h4><div class="content">${esc(r.reason || "—")}</div></div>
      <div class="detail-block"><h4>变式练习（点"显示答案"核对）</h4>
        ${(r.variants || []).map((v, i) => `
          <div class="variant-item" id="var-${i}">
            <b>变式${i + 1}：</b>${esc(v.q)}
            <div class="ans"><b>参考答案：</b>${esc(v.a)}</div>
            <button class="btn secondary" style="margin-top:6px;padding:6px 12px;font-size:.78rem" onclick="document.getElementById('var-${i}').classList.toggle('show')">显示/隐藏答案</button>
          </div>`).join("") || '<div class="content" style="color:#7a8a83">无变式题</div>'}
      </div>
      <div class="detail-block"><h4>掌握标记（已复习 ${r.reviewCount} 次）</h4>
        <div class="mark-row">
          ${MASTERY.map((m) => `<button class="m${m.value}" data-v="${m.value}">${m.label}</button>`).join("")}
        </div>
      </div>
      <div class="btn-row">
        <button class="btn danger" id="btn-del">删除此题</button>
      </div>
    </div>`;
  /* 掌握标记：更新 + 复习次数+1 + 同步 WorkBuddy */
  document.querySelectorAll(".mark-row button").forEach((b) => {
    b.onclick = async () => {
      r.mastery = Number(b.dataset.v);
      r.reviewCount = (r.reviewCount || 0) + 1;
      Store.update(r); state.records = Store.read();
      try { await syncToWorkBuddy(r); r.synced = true; Store.update(r); } catch {}
      showDetail(id); /* 刷新本页 */
    };
  });
  $("#btn-del").onclick = () => {
    if (confirm("确定删除这道错题吗？")) { Store.remove(id); state.records = Store.read(); renderLibrary(); }
  };
}

/* ---------- 13. 复习模式：随机抽题 → 隐藏答案做题 → 核对 → 打掌握标记 ---------- */
function renderQuiz() {
  const todo = state.records.filter((r) => r.mastery < 2);
  $("#page-quiz").innerHTML = `
    <div class="card quiz-card" id="quiz-box">
      <p class="subject-tag">待复习 ${todo.length} 道</p>
      <h3 style="margin:12px 0 6px">随机抽题复习</h3>
      <p style="font-size:.85rem;color:var(--text-dim);line-height:1.7">
        规则：优先抽取"未掌握"，其次"待巩固"；<br>做完点击"核对答案"，再给自己打掌握标记。</p>
      <button class="btn block" id="btn-start-quiz" ${todo.length ? "" : "disabled style='opacity:.5'"}>开始抽题</button>
    </div>`;
  $("#btn-start-quiz")?.addEventListener("click", startQuiz);
}

function pickNext() {
  /* 未掌握优先，其次待巩固；组内随机 */
  const pickFrom = (m) => state.records.filter((r) => r.mastery === m);
  const pool = pickFrom(0).length ? pickFrom(0) : pickFrom(1);
  if (!pool.length) return null;
  return pool[Math.floor(Math.random() * pool.length)];
}

function startQuiz() {
  state.quizCurrent = pickNext();
  if (!state.quizCurrent) { renderQuiz(); return; }
  renderQuizCard(state.quizCurrent);
}

function renderQuizCard(r) {
  $("#quiz-box").innerHTML = `
    <span class="badge ${masteryCls(r.mastery)}">${masteryLabel(r.mastery)}</span>
    <span class="badge" style="background:var(--primary)">${subjectById(r.subject).name}</span>
    <div class="question">${esc(r.question)}</div>
    <button class="btn block" id="btn-reveal">✓ 做完啦，核对答案</button>
    <div class="hidden-answer">
      <div class="detail-block"><h4>正确答案与解析</h4><div class="content">${esc(r.analysis)}</div></div>
      <div class="detail-block"><h4>错因提醒</h4><div class="content">${esc(r.reason || "—")}</div></div>
      ${(r.variants || []).map((v, i) => `
        <div class="variant-item" id="qv-${i}">
          <b>变式${i + 1}：</b>${esc(v.q)}
          <div class="ans"><b>参考答案：</b>${esc(v.a)}</div>
          <button class="btn secondary" style="margin-top:6px;padding:6px 12px;font-size:.78rem" onclick="document.getElementById('qv-${i}').classList.toggle('show')">显示/隐藏答案</button>
        </div>`).join("")}
    </div>
    <div class="mark-row" id="mark-row" style="display:none">
      ${MASTERY.map((m) => `<button class="m${m.value}" data-v="${m.value}">${m.label}</button>`).join("")}
    </div>
    <div class="btn-row" style="display:none" id="next-row">
      <button class="btn secondary block" id="btn-quit">结束复习</button>
      <button class="btn block" id="btn-next">下一题</button>
    </div>`;
  $("#btn-reveal").onclick = () => {
    $("#quiz-box").classList.add("revealed");
    $("#btn-reveal").style.display = "none";
    $("#mark-row").style.display = "flex";
    $("#next-row").style.display = "flex";
  };
  document.querySelectorAll("#mark-row button").forEach((b) => {
    b.onclick = async () => {
      r.mastery = Number(b.dataset.v);
      r.reviewCount = (r.reviewCount || 0) + 1;
      Store.update(r); state.records = Store.read();
      try { await syncToWorkBuddy(r); r.synced = true; Store.update(r); } catch {}
      alert("已标记：" + masteryLabel(r.mastery));
    };
  });
  $("#btn-next").onclick = startQuiz;
  $("#btn-quit").onclick = renderQuiz;
}

/* ---------- 14. 设置页：接口配置 + WorkBuddy 读取 + PWA 安装 ---------- */
function renderSettings() {
  $("#page-settings").innerHTML = `
    <div class="card">
      <h3 style="font-size:1rem;color:var(--primary);margin-bottom:8px">🤖 AI 识别接口（Kimi / Moonshot）</h3>
      <label class="field" style="margin-top:0">API 地址</label>
      <input type="text" id="cfg-ai-url" placeholder="https://api.moonshot.cn/v1/chat/completions" value="${esc(getSetting("ai_api", "https://api.moonshot.cn/v1/chat/completions"))}">
      <label class="field">API Key</label>
      <input type="text" id="cfg-ai-key" placeholder="sk-..." value="${esc(getSetting("ai_key", ""))}">
      <label class="field">模型</label>
      <input type="text" id="cfg-ai-model" value="${esc(getSetting("ai_model", "moonshot-v1-8k-vision-preview"))}">
      <p style="font-size:.75rem;color:var(--text-dim);margin-top:8px">Key 仅保存在本机浏览器，不会上传。未配置时录入走手动模式。</p>
    </div>
    <div class="card">
      <h3 style="font-size:1rem;color:var(--primary);margin-bottom:8px">🗂 WorkBuddy 工作台</h3>
      <label class="field" style="margin-top:0">WorkBuddy API 地址</label>
      <input type="text" id="cfg-wb-url" placeholder="https://你的workbuddy实例地址" value="${esc(getSetting("wb_url", ""))}">
      <div class="btn-row">
        <button class="btn secondary" id="btn-wb-pull" style="flex:1">从 WorkBuddy 拉取</button>
      </div>
      <div class="sync-status" id="wb-status"></div>
    </div>
    <div class="card">
      <h3 style="font-size:1rem;color:var(--primary);margin-bottom:8px">📲 安装到手机桌面</h3>
      <p style="font-size:.85rem;line-height:1.8">
        iPhone：Safari 打开本页 → 分享按钮 →「添加到主屏幕」。<br>
        安卓 Chrome：菜单 →「安装应用」/「添加到主屏幕」。<br>
        <span style="color:var(--text-dim)">需通过 HTTPS 访问才能调用摄像头并安装。</span></p>
      <button class="btn secondary block" id="btn-install" style="display:none;margin-top:8px">立即安装</button>
    </div>
    <button class="btn block" id="btn-save-cfg">保存设置</button>`;

  $("#btn-save-cfg").onclick = () => {
    setSetting("ai_api", $("#cfg-ai-url").value.trim());
    setSetting("ai_key", $("#cfg-ai-key").value.trim());
    setSetting("ai_model", $("#cfg-ai-model").value.trim());
    setSetting("wb_url", $("#cfg-wb-url").value.trim());
    alert("设置已保存");
  };

  $("#btn-wb-pull").onclick = async () => {
    const st = $("#wb-status");
    setSetting("wb_url", $("#cfg-wb-url").value.trim());
    st.className = "sync-status"; st.textContent = "正在拉取…";
    try {
      const rows = await fetchFromWorkBuddy();
      /* 合并策略：以 WorkBuddy 为准覆盖同编号记录 */
      const local = Store.read();
      const localIds = new Set(local.map((r) => r.id));
      const merged = [...rows.map(workBuddyToRecord).filter((r) => !localIds.has(r.id)), ...local];
      Store.write(merged); state.records = merged;
      st.className = "sync-status ok";
      st.textContent = `✓ 拉取完成，共 ${rows.length} 条（新增 ${merged.length - local.length} 条）`;
    } catch (e) { st.className = "sync-status err"; st.textContent = esc(e.message); }
  };

  /* PWA 安装提示（Android Chrome 提供 beforeinstallprompt） */
  if (window.deferredInstallPrompt) {
    const btn = $("#btn-install");
    btn.style.display = "block";
    btn.onclick = async () => { window.deferredInstallPrompt.prompt(); await window.deferredInstallPrompt.userChoice; window.deferredInstallPrompt = null; btn.style.display = "none"; };
  }
}

/* ---------- 15. AI 默认提示词（与随附《Kimi错题识别专用提示词.md》一致） ---------- */
const DEFAULT_AI_PROMPT = `你是初中错题识别助手。收到错题照片后，只输出一个 JSON 对象，不要任何多余文字或寒暄。JSON 字段：subject(科目中文名)、knowledge(教材章节和知识点)、question(原题完整文本)、wrongAnswer(学生写错的答案,没有则空字符串)、analysis(标准答案+详细解析)、reason(错因归类,如概念不清/审题偏差/计算失误/记忆不牢/答题不规范)、variants(数组,2-3道与原题同考点同难度且不超出初二进度的变式题,每项含q和a两个字段,a为参考答案)。`;

/* ---------- 16. 启动：注册 Service Worker + 全局安装事件 + 路由 ---------- */
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); window.deferredInstallPrompt = e; });

if ("serviceWorker" in navigator) {
  /* 注意：仅 HTTPS 或 localhost 下 SW 才会生效 */
  window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js"));
}
document.addEventListener("DOMContentLoaded", handleRoute);
