#!/usr/bin/env node
/**
 * Syncs D:/ajy/personal/code/antigravity/lab-remote/share/ouro-visual-guide/index.html
 * into blog/ouro-visual-guide.html with unified homepage header/footer, light/dark theme tokens,
 * and zero-runtime precompiled scoped CSS (stripping the 430 KB Tailwind JIT runtime).
 */

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

const DEFAULT_SRC = "D:/ajy/personal/code/antigravity/lab-remote/share/ouro-visual-guide/index.html";
const srcPath = process.argv[2] ? path.resolve(process.argv[2]) : DEFAULT_SRC;
const outPath = path.join(ROOT_DIR, "blog", "ouro-visual-guide.html");

if (!fs.existsSync(srcPath)) {
  console.error("Source file not found:", srcPath);
  process.exit(1);
}

const raw = fs.readFileSync(srcPath, "utf8").replace(/\r\n/g, "\n");

// 1. Extract the custom <style> block right before </head> (lines ~110-141)
const styleBlocks = [...raw.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => m[1]);
const customAuthorCss = styleBlocks[styleBlocks.length - 1] || "";

// 2. Extract body content: from <div id="tabs" ...> through closing </div> before <script>
const bodyMatch = raw.match(/<body[^>]*>([\s\S]*?)<script>([\s\S]*?)<\/script>\s*<\/body>/);
if (!bodyMatch) {
  throw new Error("Could not parse <body> and <script> from source HTML");
}
const rawBodyHtml = bodyMatch[1];
const rawScriptJs = bodyMatch[2].trim();

// Extract from <div id="tabs"...> to the last </section> inside the outer wrapper
const tabsIdx = rawBodyHtml.indexOf('<div id="tabs"');
const lastSecEnd = rawBodyHtml.lastIndexOf("</section>");
if (tabsIdx === -1 || lastSecEnd === -1) {
  throw new Error("Could not locate #tabs and <section data-tab> blocks");
}
const guideInnerHtml = rawBodyHtml.slice(tabsIdx, lastSecEnd + "</section>".length).trim();

// 3. Collect every distinct class token used in guideInnerHtml + rawScriptJs
const NON_TW_CUSTOM = new Set([
  "b", "btn", "c1", "c2", "c3", "c4", "c5", "card", "ce", "cell", "cn",
  "core-st", "dash", "emb-pick", "fbox", "fnode", "fsvg",
  "hc-cell", "hc-pick", "hd-pick", "hlr", "hlt", "hlw", "hr-pick",
  "ln", "m", "mp-pick", "oc-pick", "on", "or-pick",
  "pill", "pill-on", "qp-pick", "t2-st", "tab-on", "u_lcnt", "ut-pick"
]);
for (const m of customAuthorCss.matchAll(/\.([a-zA-Z_][a-zA-Z0-9_-]*)/g)) {
  NON_TW_CUSTOM.add(m[1]);
}

function collectUsedClasses(...sources) {
  const set = new Set();
  for (const src of sources) {
    for (const m of src.matchAll(/class(?:Name)?\s*=\s*(['"`])([\s\S]*?)\1/g)) {
      let val = m[2];
      for (const inner of val.matchAll(/\$\{([^}]+)\}/g)) {
        for (const q of inner[1].matchAll(/['"]([^'"]+)['"]/g)) {
          q[1].split(/\s+/).filter(Boolean).forEach((t) => set.add(t));
        }
      }
      val = val.replace(/\$\{[^}]+\}/g, " ");
      val.split(/\s+/).filter(Boolean).forEach((t) => set.add(t));
    }
  }
  return [...set].sort();
}

function escapeCssSelector(cls) {
  return cls.replace(/([!:\[\]()%.\/])/g, "\\$1");
}

const SPACING = {
  "0": "0px",
  "0.5": "0.125rem",
  "1": "0.25rem",
  "1.5": "0.375rem",
  "2": "0.5rem",
  "2.5": "0.625rem",
  "3": "0.75rem",
  "3.5": "0.875rem",
  "4": "1rem",
  "5": "1.25rem",
  "6": "1.5rem",
  "7": "1.75rem",
  "8": "2rem",
  "9": "2.25rem",
  "10": "2.5rem",
  "11": "2.75rem",
  "12": "3rem",
  "14": "3.5rem",
  "16": "4rem",
  "24": "6rem",
  "32": "8rem"
};

function resolveSpacing(val) {
  if (SPACING[val]) return SPACING[val];
  if (/^\d+(\.\d+)?$/.test(val)) return `${Number(val) * 0.25}rem`;
  if (/^\[(.+)\]$/.test(val)) return val.slice(1, -1);
  return null;
}

function compileUtilityRule(token) {
  if (NON_TW_CUSTOM.has(token)) return null;

  let media = null;
  let core = token;
  if (core.startsWith("sm:")) {
    media = "@media (min-width: 640px)";
    core = core.slice(3);
  } else if (core.startsWith("md:")) {
    media = "@media (min-width: 768px)";
    core = core.slice(3);
  } else if (core.startsWith("lg:")) {
    media = "@media (min-width: 1024px)";
    core = core.slice(3);
  }

  let imp = "";
  if (core.startsWith("!")) {
    imp = " !important";
    core = core.slice(1);
  }

  const sel = `.ouro-guide .${escapeCssSelector(token)}`;
  let decl = null;
  let customSel = null;

  // Layout & Flexbox & Grid
  const STATIC = {
    "antialiased": "-webkit-font-smoothing: antialiased",
    "flex": "display: flex",
    "inline-block": "display: inline-block",
    "grid": "display: grid",
    "flex-1": "flex: 1 1 0%",
    "flex-col": "flex-direction: column",
    "flex-wrap": "flex-wrap: wrap",
    "items-baseline": "align-items: baseline",
    "items-center": "align-items: center",
    "items-end": "align-items: flex-end",
    "items-start": "align-items: flex-start",
    "justify-between": "justify-content: space-between",
    "justify-center": "justify-content: center",
    "justify-end": "justify-content: flex-end",
    "w-full": "width: 100%",
    "h-full": "height: 100%",
    "min-w-0": "min-width: 0px",
    "mx-auto": "margin-left: auto; margin-right: auto",
    "ml-auto": "margin-left: auto",
    "overflow-hidden": "overflow: hidden",
    "overflow-x-auto": "overflow-x: auto",
    "whitespace-nowrap": "white-space: nowrap",
    "align-middle": "vertical-align: middle",
    "relative": "position: relative",
    "cursor-pointer": "cursor: pointer",
    "opacity-50": "opacity: 0.5",
    "text-left": "text-align: left",
    "text-center": "text-align: center",
    "text-right": "text-align: right",
    "text-xs": "font-size: 0.75rem; line-height: 1rem",
    "text-sm": "font-size: 0.875rem; line-height: 1.25rem",
    "text-lg": "font-size: 1.125rem; line-height: 1.75rem",
    "text-xl": "font-size: 1.25rem; line-height: 1.75rem",
    "text-2xl": "font-size: 1.5rem; line-height: 2rem",
    "font-normal": "font-weight: 400",
    "font-medium": "font-weight: 500",
    "font-semibold": "font-weight: 600",
    "font-bold": "font-weight: 700",
    "font-mono": 'font-family: "Cascadia Mono", ui-monospace, SFMono-Regular, Consolas, monospace; font-variant-numeric: tabular-nums',
    "tracking-tight": "letter-spacing: -0.025em",
    "leading-none": "line-height: 1",
    "leading-tight": "line-height: 1.25",
    "leading-snug": "line-height: 1.375",
    "leading-normal": "line-height: 1.5",
    "leading-5": "line-height: 1.25rem",
    "leading-6": "line-height: 1.5rem",
    "leading-7": "line-height: 1.75rem",
    "leading-relaxed": "line-height: 1.65",
    "leading-loose": "line-height: 2",
    "shrink-0": "flex-shrink: 0",
    "italic": "font-style: italic",
    "underline": "text-decoration-line: underline",
    "line-through": "text-decoration-line: line-through",
    "uppercase": "text-transform: uppercase",
    "rounded-sm": "border-radius: 0.125rem",
    "rounded": "border-radius: 0.375rem",
    "rounded-md": "border-radius: 0.425rem",
    "rounded-lg": "border-radius: 0.55rem",
    "rounded-xl": "border-radius: 0.75rem",
    "rounded-full": "border-radius: 9999px",
    "border": "border-width: 1px; border-style: solid; border-color: var(--border)",
    "border-t": "border-top-width: 1px; border-top-style: solid; border-top-color: var(--border)",
    "border-b": "border-bottom-width: 1px; border-bottom-style: solid; border-bottom-color: var(--border)",
    "border-dashed": "border-style: dashed",
    "border-collapse": "border-collapse: collapse",
    "transition-colors": "transition: color 0.15s ease, background-color 0.15s ease, border-color 0.15s ease",
    "bg-[var(--background)]": "background-color: var(--background)",
    "bg-[var(--card)]": "background-color: var(--card)",
    "text-[var(--foreground)]": "color: var(--foreground)",
    "text-[var(--muted-foreground)]": "color: var(--muted-foreground)",
    "border-[var(--border)]": "border-color: var(--border)",
    "border-[var(--chart-1)]": "border-color: var(--chart-1)",
    "border-[var(--chart-2)]": "border-color: var(--chart-2)",
    "border-[var(--chart-3)]": "border-color: var(--chart-3)",
    "border-[var(--warning)]": "border-color: var(--warning)",
    "accent-[var(--primary)]": "accent-color: var(--primary)"
  };

  if (STATIC[core]) {
    decl = STATIC[core]
      .split(";")
      .map((d) => d.trim() + imp)
      .join("; ");
  } else if (core === "divide-y") {
    customSel = `${sel} > * + *`;
    decl = `border-top-width: 1px; border-top-style: solid; border-top-color: var(--border)`;
  } else if (core === "divide-[var(--border)]") {
    customSel = `${sel} > * + *`;
    decl = `border-color: var(--border)`;
  } else if (core.startsWith("space-y-")) {
    const sp = resolveSpacing(core.slice(8));
    if (sp) {
      customSel = `${sel} > * + *`;
      decl = `margin-top: ${sp}${imp}`;
    }
  } else if (/^grid-cols-(\d+)$/.test(core)) {
    const n = core.match(/^grid-cols-(\d+)$/)[1];
    decl = `grid-template-columns: repeat(${n}, minmax(0, 1fr))${imp}`;
  } else if (/^grid-cols-\[(.+)\]$/.test(core)) {
    const tpl = core.match(/^grid-cols-\[(.+)\]$/)[1].replace(/_/g, " ");
    decl = `grid-template-columns: ${tpl}${imp}`;
  } else if (/^gap-(x-|y-)?(.+)$/.test(core)) {
    const [, axis, val] = core.match(/^gap-(x-|y-)?(.+)$/);
    const sp = resolveSpacing(val);
    if (sp) {
      const prop = axis === "x-" ? "column-gap" : axis === "y-" ? "row-gap" : "gap";
      decl = `${prop}: ${sp}${imp}`;
    }
  } else if (/^(p|px|py|pt|pb|pl|pr|m|mt|mb|ml|mr)-(.+)$/.test(core)) {
    const [, dir, val] = core.match(/^(p|px|py|pt|pb|pl|pr|m|mt|mb|ml|mr)-(.+)$/);
    const sp = resolveSpacing(val);
    if (sp) {
      const MAP = {
        p: ["padding"],
        px: ["padding-left", "padding-right"],
        py: ["padding-top", "padding-bottom"],
        pt: ["padding-top"],
        pb: ["padding-bottom"],
        pl: ["padding-left"],
        pr: ["padding-right"],
        m: ["margin"],
        mt: ["margin-top"],
        mb: ["margin-bottom"],
        ml: ["margin-left"],
        mr: ["margin-right"]
      };
      decl = MAP[dir].map((p) => `${p}: ${sp}${imp}`).join("; ");
    }
  } else if (/^(w|h)-(.+)$/.test(core)) {
    const [, wh, val] = core.match(/^(w|h)-(.+)$/);
    const prop = wh === "w" ? "width" : "height";
    const sp = resolveSpacing(val);
    if (sp) {
      decl = `${prop}: ${sp}${imp}`;
    }
  } else if (/^(min-w|max-w|min-h|max-h)-\[(.+)\]$/.test(core)) {
    const [, kind, val] = core.match(/^(min-w|max-w|min-h|max-h)-\[(.+)\]$/);
    const PMAP = { "min-w": "min-width", "max-w": "max-width", "min-h": "min-height", "max-h": "max-height" };
    decl = `${PMAP[kind]}: ${val}${imp}`;
  } else if (/^text-\[([0-9.]+px)\]$/.test(core)) {
    const px = core.match(/^text-\[([0-9.]+px)\]$/)[1];
    decl = `font-size: ${px}${imp}`;
  }

  if (!decl) {
    throw new Error(`Unhandled Tailwind class token: '${token}'`);
  }

  const rule = `${customSel || sel} { ${decl}; }`;
  return { media, rule };
}

const usedTokens = collectUsedClasses(guideInnerHtml, rawScriptJs);
const baseRules = [];
const mediaBuckets = new Map();

for (const tok of usedTokens) {
  const res = compileUtilityRule(tok);
  if (!res) continue;
  if (!res.media) {
    baseRules.push(res.rule);
  } else {
    if (!mediaBuckets.has(res.media)) mediaBuckets.set(res.media, []);
    mediaBuckets.get(res.media).push("  " + res.rule);
  }
}

const mediaCss = [...mediaBuckets.entries()]
  .map(([mq, rules]) => `${mq} {\n${rules.join("\n")}\n}`)
  .join("\n");

// Scope the author's custom <style> block cleanly inside .ouro-guide
const scopedAuthorCss = customAuthorCss
  .trim()
  .split("\n")
  .map((line) => {
    const t = line.trim();
    if (!t) return "";
    const braceIdx = t.indexOf("{");
    if (braceIdx === -1) return "    " + t;
    const rawSels = t.slice(0, braceIdx).trim();
    const rest = t.slice(braceIdx);
    const scopedSels = rawSels
      .split(",")
      .map((s) => `.ouro-guide ${s.trim()}`)
      .join(", ");
    return `    ${scopedSels} ${rest}`;
  })
  .join("\n");

const finalHtml = `<!doctype html>
<html lang="zh-CN" data-lang-en="zh-CN" data-lang-zh="zh-CN" data-title-en="Ouro 详解 · Blog · Jinyang An" data-title-zh="Ouro 详解 · 博客 · 安锦阳">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="description" content="Ouro 循环语言模型（arXiv 2510.25741）源码级结构、RoPE 与双归一化、退出门、两阶段训练、预填充与解码 KV-Cache 及深度外推交互式详解。" />
  <meta name="author" content="Jinyang An (安锦阳)" />
  <meta name="theme-color" content="#f8f9fc" media="(prefers-color-scheme: light)" />
  <meta name="theme-color" content="#0b1120" media="(prefers-color-scheme: dark)" />
  <meta property="og:type" content="article" />
  <meta property="og:title" content="Ouro 详解 · Jinyang An (安锦阳)" />
  <meta property="og:description" content="Ouro (Looped Language Model) 源码级结构、退出门、两阶段训练、预填充与解码 KV-Cache 交互式详解。" />
  <meta property="og:url" content="https://jarv1sx.github.io/blog/ouro-visual-guide.html" />
  <link rel="canonical" href="https://jarv1sx.github.io/blog/ouro-visual-guide.html" />
  <link rel="icon" href="../assets/favicon.svg" type="image/svg+xml" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans+SC:wght@400;500;600&amp;display=swap" media="print" onload="this.media='all'" />
  <script>
    (() => {
      try {
        const savedTheme = localStorage.getItem("site_theme");
        const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
        if (savedTheme === "dark" || (!savedTheme && prefersDark)) {
          document.documentElement.dataset.theme = "dark";
        }
      } catch (_) {}
    })();
  </script>
  <link rel="stylesheet" href="../assets/site.css" />
  <script src="../assets/site.js" defer></script>
  <title>Ouro 详解 · Blog · Jinyang An</title>
  <style>
    .shell-wide {
      width: min(1260px, calc(100% - 44px));
      margin-inline: auto;
    }
    @media (max-width: 680px) {
      .shell-wide {
        width: calc(100% - 28px);
      }
    }

    .ouro-guide {
      --background: var(--surface-subtle);
      --foreground: var(--ink);
      --card: var(--surface);
      --border: var(--line-strong);
      --card-border: var(--line);
      --muted-foreground: var(--ink-muted);
      --primary: var(--blue);
      --primary-foreground: #ffffff;
      --warning: #e59a0c;
      --success: var(--green);
      --error: var(--red);
      --chart-1: var(--blue);
      --chart-2: var(--green);
      --chart-3: var(--purple);
      --chart-4: #d97706;
      --chart-5: var(--red);
      color: var(--ink);
      font-size: 15px;
      line-height: 1.65;
    }
    html[data-theme="dark"] .ouro-guide {
      --primary-foreground: #0b1120;
      --warning: #fbbf24;
      --chart-4: #fbbf24;
    }

    .ouro-lead {
      font-size: 14.8px;
      color: var(--ink-secondary);
      line-height: 1.68;
      margin-top: 12px;
    }
    .ouro-lead math {
      font-size: 1.05em;
    }

    /* Reset button/table/svg defaults expected by guide components */
    .ouro-guide button {
      font-family: inherit;
      color: inherit;
      background: var(--surface);
      cursor: pointer;
    }
    .ouro-guide svg {
      display: block;
      height: auto;
    }
    .ouro-guide table {
      border-collapse: collapse;
    }
    .ouro-guide th,
    .ouro-guide td {
      padding: 4px 6px;
      vertical-align: top;
    }
    .ouro-guide input[type="number"] {
      color: var(--ink);
      font-size: 13.5px;
    }
    .ouro-guide #benchRows tr {
      transition: background-color 0.14s ease;
    }
    .ouro-guide #benchRows tr:hover {
      background: var(--surface-subtle);
    }

    /* Author's Component Styles (scoped) */
${scopedAuthorCss}

    /* Harmonize cards, top tabs, and buttons with homepage aesthetic */
    .ouro-guide .card {
      background: var(--surface);
      border: 1px solid var(--line);
      border-radius: var(--radius);
      box-shadow: 0 2px 10px rgba(15, 23, 42, 0.02);
    }
    .ouro-guide #tabs {
      margin-bottom: 18px;
    }
    .ouro-guide #tabs > button {
      border-radius: 999px;
      font-size: 13.5px;
      font-weight: 550;
      padding: 6px 15px;
      background: var(--surface);
      color: var(--ink-secondary);
      border: 1px solid var(--line-strong);
    }
    .ouro-guide #tabs > button:hover {
      border-color: var(--blue);
      color: var(--blue);
    }
    .ouro-guide #tabs > button.tab-on {
      background: var(--blue-soft);
      color: var(--blue);
      border-color: var(--blue) !important;
      font-weight: 650;
    }
    .ouro-guide .btn:hover:not(:disabled):not(.tab-on) {
      border-color: var(--blue);
      color: var(--blue);
    }

    /* Precompiled Scoped Utility Rules (100% coverage, 0 KB runtime JS) */
    ${baseRules.join("\n    ")}
${mediaCss}
  </style>
</head>
<body id="top">
  <a class="skip-link" href="#main" data-i18n="skip_content">Skip to content</a>

  <svg width="0" height="0" style="position:absolute" aria-hidden="true">
    <defs>
      <marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
        <path d="M0,0 L10,5 L0,10 z" style="fill:var(--ink-muted)" />
      </marker>
    </defs>
  </svg>

  <header class="site-header">
    <div class="shell-wide header-inner">
      <a class="wordmark" href="../index.html" aria-label="Jinyang An, back to homepage">
        <span class="identity-mark" aria-hidden="true"><i></i><i></i><i></i></span>
        <span>Jinyang An</span>
      </a>
      <div class="nav-group">
        <nav aria-label="Primary navigation">
          <a href="../index.html" data-i18n="nav_home">Home</a>
          <a href="../index.html#research" data-i18n="nav_research">Research</a>
          <a href="../index.html#projects" data-i18n="nav_projects">Projects</a>
          <a href="index.html" class="active" data-i18n="nav_blog">Blog</a>
          <a href="../index.html#contact" data-i18n="nav_contact">Contact</a>
        </nav>
        <div class="header-controls">
          <button type="button" class="ctrl-btn" id="lang-toggle" aria-label="Switch to Chinese">中文</button>
          <button type="button" class="ctrl-btn icon-btn" id="theme-toggle" aria-label="Toggle dark mode" title="Toggle color theme">
            <span aria-hidden="true" id="theme-icon">☾</span>
          </button>
        </div>
      </div>
    </div>
  </header>

  <main id="main" class="shell-wide">
    <article class="article-wrap-wide">
      <a class="post-back" href="index.html" data-i18n="back_blog">← Back to Blog</a>

      <header class="post-header">
        <h1>Ouro 详解</h1>
        <div class="blog-card-meta">
          <span class="tag-badge" data-label-en="AI &amp; ML" data-label-zh="人工智能">AI &amp; ML</span>
          <time datetime="2026-12-31">2026.12.31</time>
          <span data-label-en="Interactive Guide" data-label-zh="交互式图解">Interactive Guide</span>
          <span class="tag-badge">arXiv:2510.25741</span>
          <span class="tag-badge">1.4B：24 层 × 4 步</span>
          <span class="tag-badge">2.6B：48 层 × 4 步</span>
          <span class="tag-badge">预训练 7.7T tokens</span>
        </div>
        <p class="ouro-lead">
          同一组 Transformer 层循环执行 <math><mrow><mi>T</mi><mo>=</mo><mn>4</mn></mrow></math> 次，每步均可输出，由退出门按累计概率 <math><mrow><mtext>CDF</mtext><mo>(</mo><mi>t</mi><mo>)</mo><mo>≥</mo><mi>q</mi></mrow></math> 决定停止步数。点击下方模块、流图节点或参数按钮，可查看源码级精确子层算子、张量维度变换与交互对照。
        </p>
      </header>

      <div class="ouro-guide">
${guideInnerHtml}
      </div>
    </article>
  </main>

  <footer class="shell-wide footer-inner">
    <p>© 2026 Jinyang An (安锦阳)</p>
    <p class="footer-motif" aria-hidden="true"><i></i><i></i><i></i></p>
    <a href="#top" data-i18n="back_top">Back to top ↑</a>
  </footer>

  <script>
${rawScriptJs}
  </script>
</body>
</html>
`;

// Verify JS syntax before writing
new vm.Script(rawScriptJs, { filename: "ouro-guide-script.js" });

fs.writeFileSync(outPath, finalHtml, "utf8");
const kb = (fs.statSync(outPath).size / 1024).toFixed(1);
console.log(`✅ Synced ${srcPath} -> ${outPath}`);
console.log(`   Compiled ${usedTokens.length} class tokens (${baseRules.length} base + ${[...mediaBuckets.values()].reduce((a, b) => a + b.length, 0)} responsive rules), output size: ${kb} KB`);
