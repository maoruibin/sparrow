/* ===== 麻雀 Sparrow · landing page logic =====
   - 中英 i18n（默认英文，可切中文，记忆偏好）
   - 亮暗主题（跟随系统，可手动切，记忆偏好）
   - GitHub Release API 联动下载链接 + 版本号
   - 访客 OS 自动识别，高亮对应下载按钮
   - 社交分享（X / 复制链接）
*/

// ⚠️ 开源发布前确认 GitHub owner/repo，改这一处即可全局生效
const REPO = "maoruibin/sparrow";
const RELEASES_PAGE = `https://github.com/${REPO}/releases/latest`;
const API = `https://api.github.com/repos/${REPO}/releases/latest`;

// 蒲公英安卓下载页（手机端麻雀 MD，独立于桌面 GitHub Release）
const PGYER_ANDROID = "https://www.pgyer.com/maquemd-android";

// ===== i18n 文案 =====
const I18N = {
  en: {
    eyebrow: "麻雀 Sparrow · macOS + Windows",
    slogan: "It's just Markdown. Don't hire a deity.",
    lede: "A tiny, fast, local-first Markdown reader & editor. Under 10MB, boots in a blink — no account, no cloud, no telemetry.",
    macHint: "Apple Silicon · Intel",
    winHint: "x64 · no admin",
    gateHint: "Blocked by macOS on first launch? \"Cannot verify developer\" — right-click → Open; if \"damaged\", run in Terminal:",
    loading: "Fetching latest release…",
    star: "⭐ Star on GitHub",
    shareX: "Share on X",
    copyLink: "Copy link",
    copied: "Copied!",
    statSize: "Install size",
    statSizeSub: "Typora ~80MB · VS Code ~100MB+",
    statFast: "Startup wait",
    statFastSub: "Native Tauri binary, opens instantly",
    statFree: "Free forever",
    statFreeSub: "Open source · local-first · no telemetry",
    featuresTitle: "Tiny bird, fully loaded",
    f1t: "Reading first", f1d: "GFM tables, task lists, strikethrough, footnotes — beautifully set.",
    f2t: "Code highlight", f2d: "highlight.js, common languages, light/dark adaptive.",
    f3t: "Diagrams", f3d: "Mermaid lazy-loaded — only when you use it.",
    f4t: "Source editing", f4d: "CodeMirror 6, toggle read/edit with ⌘/Ctrl+E.",
    f5t: "File tree", f5d: "Drag a folder in, get a tree; right-click to create / rename / delete.",
    f6t: "Multi-tab", f6d: "Open many docs; reopen where you left off.",
    f7t: "Image hosting", f7d: "Paste / drag an image → upload to S3, or save locally.",
    f8t: "Big JSON included", f8d: ".txt / .json / .log / code — fold JSON trees, one-click pretty-print, search by path.",
    f9t: "Themes", f9d: "Light / dark / follow system, one click.",
    compareTitle: "Why Sparrow",
    ctaTitle: "Tools should lighten the load, not add to it.",
    ctaSub: "That's the answer. Stop shopping.",
    ctaBtn: "Download Sparrow",
    story: "A sparrow taps the window — dong, dong. The first bird to leave the Dong-Dong flock, it insisted on landing right on your desktop. Small thing, long flight.",
    releases: "Releases",
    mobileTag: "📱 Mobile · Sparrow MD",
    mobileTitle: "A tiny tool for your phone",
    mobileDesc: "Got a .md in a chat that won't open or reads like a mess? Sparrow MD does exactly one thing: open it from the share menu and it turns into clean, readable pages. No import, no sign-up.",
    mobileMeta: "Android · pocket reader",
    mobileQr: "On desktop? Scan to download",
    dlAndroid: "Download Android APK",
    cmpRows: [
      { label: "Install size", cells: ["~10MB", "~80MB", "~100MB+"] },
      { label: "Price", cells: ["Free", "Paid", "Free"] },
      { label: "Open source", cells: ["yes", "no", "yes"] },
      { label: "Startup", cells: ["Instant", "Fast", "Slow"] },
      { label: "Markdown ready", cells: ["yes", "yes", "needs plugin"] },
    ],
    vLineFail: "Get it on GitHub",
    vLineMac: "macOS",
    vLineWin: "Windows",
    vLineOther: "Other downloads",
  },
  zh: {
    eyebrow: "麻雀 Sparrow · macOS + Windows",
    slogan: "写个 Markdown，不用请尊佛。",
    lede: "极简、极速、本地优先的 Markdown 阅读器与编辑器。不到 10 兆，秒开，不要账号，不联网，不偷瞄你的东西。",
    macHint: "Apple Silicon · Intel",
    winHint: "x64 · 免管理员",
    gateHint: "macOS 首次打开被拦？提示「无法验证开发者」右键打开即可；提示「已损坏」时在终端执行",
    loading: "正在获取最新版本…",
    star: "⭐ 在 GitHub Star",
    shareX: "分享到 X",
    copyLink: "复制链接",
    copied: "已复制！",
    statSize: "安装体积",
    statSizeSub: "Typora ~80MB · VS Code ~100MB+",
    statFast: "启动等待",
    statFastSub: "原生 Tauri 二进制，点开就在",
    statFree: "永久免费",
    statFreeSub: "开源 · 本地优先 · 无遥测",
    featuresTitle: "一只小麻雀，全乎着呢",
    f1t: "阅读优先", f1d: "GFM 表格 / 任务列表 / 删除线 / 脚注，排版讲究。",
    f2t: "代码高亮", f2d: "highlight.js 常用语言，亮暗自适应。",
    f3t: "流程图", f3d: "Mermaid 懒加载，遇到才加载，不拖累启动。",
    f4t: "源码编辑", f4d: "CodeMirror 6，⌘/Ctrl+E 阅读编辑一键切。",
    f5t: "文件树", f5d: "拖文件夹进来就是目录树，右键新建 / 改名 / 删除。",
    f6t: "多标签", f6d: "同时开多个文档，重启接着上次的来。",
    f7t: "图床", f7d: "粘贴 / 拖拽图片 → 上传 S3 兼容存储，或存本地。",
    f8t: "大 JSON 也顺手", f8d: ".txt / .json / .log / 代码都能开；JSON 可折叠、一键格式化、按路径查找。",
    f9t: "主题", f9d: "亮 / 暗 / 跟随系统，一键切换。",
    compareTitle: "凭什么用麻雀",
    ctaTitle: "工具该轻，不该添堵。",
    ctaSub: "这就是答案，不用再选了。",
    ctaBtn: "下载麻雀 Sparrow",
    story: "麻雀啄窗，咚咚作响。这是咚咚家飞向 PC 桌面的第一只鸟——仓咚咚、听咚咚、梦咚咚都在云端，就它偏要落在你桌面上。小麻雀，飞得远。",
    releases: "下载",
    mobileTag: "📱 手机端 · 麻雀 MD",
    mobileTitle: "还有个手机小工具",
    mobileDesc: "微信、飞书里收到 .md 打不开、看不清？麻雀 MD 就干这一件事：分享菜单点进去，秒变清爽的阅读版式。不用导入、不用注册。",
    mobileMeta: "Android · 随身阅读小工具",
    mobileQr: "电脑上？扫码直达",
    dlAndroid: "下载 Android APK",
    cmpRows: [
      { label: "安装体积", cells: ["~10MB", "~80MB", "~100MB+"] },
      { label: "价格", cells: ["免费", "收费", "免费"] },
      { label: "开源", cells: ["yes", "no", "yes"] },
      { label: "启动", cells: ["秒开", "快", "慢"] },
      { label: "开箱即读", cells: ["yes", "yes", "需插件"] },
    ],
    vLineFail: "前往 GitHub 下载",
    vLineMac: "macOS",
    vLineWin: "Windows",
    vLineOther: "其他下载",
  },
};

let lang = localStorage.getItem("sparrow-lang") || "en";
let release = null; // { tag, macArm, macX64, winExe }

// ===== 应用 i18n =====
function applyLang() {
  const t = I18N[lang];
  document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const key = el.getAttribute("data-i18n");
    if (t[key] !== undefined) el.textContent = t[key];
  });
  // 语言切换按钮显示「另一语言」
  document.getElementById("lang-toggle").textContent = lang === "zh" ? "EN" : "中";
  renderCompare(t);
  renderVersionLine();
  buildShareX();
}

function renderCompare(t) {
  const body = document.getElementById("cmp-body");
  if (!body) return;
  body.innerHTML = t.cmpRows
    .map(
      (row) => `<tr><td>${row.label}</td>${row.cells
        .map((c) => {
          if (c === "yes") return '<td class="yes">✓</td>';
          if (c === "no") return '<td class="no">—</td>';
          return `<td>${c}</td>`;
        })
        .join("")}</tr>`
    )
    .join("");
}

// ===== 主题 =====
function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem("sparrow-theme", theme);
}

function initTheme() {
  const saved = localStorage.getItem("sparrow-theme");
  applyTheme(saved || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
}

// ===== GitHub Release 联动 =====
function bytesMB(n) {
  return n ? (n / 1048576).toFixed(1) + " MB" : "";
}

function matchAsset(name) {
  const n = name.toLowerCase();
  if (n.endsWith(".dmg")) {
    if (n.includes("aarch64") || n.includes("arm64")) return "macArm";
    if (n.includes("x64") || n.includes("x86_64")) return "macX64";
  }
  if (n.endsWith(".exe")) return "winExe";
  return null;
}

async function fetchRelease() {
  try {
    const res = await fetch(API, { headers: { Accept: "application/vnd.github+json" } });
    if (!res.ok) throw new Error(String(res.status));
    const data = await res.json();
    const assets = {};
    (data.assets || []).forEach((a) => {
      const k = matchAsset(a.name);
      if (k && !assets[k]) assets[k] = { url: a.browser_download_url, size: a.size, name: a.name };
    });
    release = { tag: data.tag_name || "", ...assets };
    applyReleaseLinks();
  } catch (e) {
    // 仓库未发布 / 限流 → 保持回退链接（releases 页），版本行给提示
    release = null;
  }
  renderVersionLine();
}

function applyReleaseLinks() {
  if (!release) return;
  const win = document.getElementById("dl-win");
  if (release.winExe) win.href = release.winExe.url;
  // macOS 有两个架构包，按钮统一指向 releases 页让用户自选 arm/intel
  // （JS 无法可靠区分 Apple Silicon / Intel）
}

function renderVersionLine() {
  const el = document.getElementById("version-line");
  const t = I18N[lang];
  if (!release) {
    el.innerHTML = `<a href="${RELEASES_PAGE}" target="_blank" rel="noopener">${t.vLineFail} →</a>`;
    return;
  }
  const parts = [`<span class="tag">${release.tag}</span>`];
  if (release.macArm || release.macX64)
    parts.push(`${t.vLineMac} ${bytesMB((release.macArm || release.macX64).size)}`);
  if (release.winExe) parts.push(`${t.vLineWin} ${bytesMB(release.winExe.size)}`);
  parts.push(`<a href="${RELEASES_PAGE}" target="_blank" rel="noopener">${t.vLineOther}</a>`);
  el.innerHTML = parts.join(" · ");
}

// ===== OS 识别高亮 =====
function detectOS() {
  const ua = navigator.userAgent || navigator.platform || "";
  // Android 优先判断（安卓 UA 也含 linux，但不含 mac/win）
  if (/android/i.test(ua)) document.getElementById("dl-android").classList.add("recommended");
  else if (/mac/i.test(ua)) document.getElementById("dl-mac").classList.add("recommended");
  else if (/win/i.test(ua)) document.getElementById("dl-win").classList.add("recommended");
}

// ===== 社交 =====
function buildShareX() {
  const text =
    lang === "zh"
      ? "麻雀 Sparrow — 写个 Markdown，不用请尊佛。不到 10MB 的极简 Markdown 编辑器，免费开源。"
      : "Sparrow — It's just Markdown. Don't hire a deity. A tiny, fast, free & open-source Markdown editor.";
  const url = `https://github.com/${REPO}`;
  document.getElementById("share-x").href =
    `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`;
}

function initCopyLink() {
  const btn = document.getElementById("copy-link");
  btn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(`https://github.com/${REPO}`);
      const orig = btn.textContent;
      btn.textContent = I18N[lang].copied;
      setTimeout(() => (btn.textContent = orig), 1500);
    } catch {}
  });
}

// ===== 导航滚动阴影 =====
function initNavScroll() {
  const nav = document.querySelector(".nav");
  const onScroll = () => nav.classList.toggle("scrolled", window.scrollY > 8);
  onScroll();
  window.addEventListener("scroll", onScroll, { passive: true });
}

// ===== 启动 =====
function init() {
  initTheme();
  applyLang();
  detectOS();
  document.getElementById("dl-android").href = PGYER_ANDROID;
  fetchRelease();
  initCopyLink();
  initNavScroll();

  document.getElementById("lang-toggle").addEventListener("click", () => {
    lang = lang === "zh" ? "en" : "zh";
    localStorage.setItem("sparrow-lang", lang);
    applyLang();
  });
  document.getElementById("theme-toggle").addEventListener("click", () => {
    const next =
      document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    applyTheme(next);
  });
}

document.addEventListener("DOMContentLoaded", init);
