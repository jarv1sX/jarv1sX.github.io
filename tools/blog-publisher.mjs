#!/usr/bin/env node
/**
 * Zero-dependency Markdown Blog Publisher (GUI Studio + CLI)
 * Usage:
 *   GUI: node tools/blog-publisher.mjs [gui] [optional-file.md]
 *   CLI: node tools/blog-publisher.mjs publish <file.md> [--slug xxx] [--category Notes] [--category-zh 随笔] [--date YYYY-MM-DD] [--push]
 */

import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { execFile, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
const BLOG_DIR = path.join(ROOT_DIR, "blog");
const POSTS_JSON = path.join(BLOG_DIR, "posts.json");
const SITEMAP_XML = path.join(ROOT_DIR, "sitemap.xml");

const CATEGORY_PRESETS = {
  Quantization: "模型量化",
  "AI & ML": "人工智能",
  Systems: "系统工程",
  Database: "数据库",
  Notes: "学习笔记",
  Life: "随笔分享"
};

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function todayISO() {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function formatDotDate(isoDate) {
  return String(isoDate || todayISO()).trim().replace(/-/g, ".");
}

function slugify(input, fallbackDate) {
  const raw = String(input || "").trim().toLowerCase();
  const ascii = raw
    .normalize("NFKD")
    .replace(/[^\x00-\x7F]/g, " ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (ascii.length >= 3) return ascii.slice(0, 64);
  // Deterministic short hash for pure Chinese titles
  let h = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const hex = (h >>> 0).toString(36).slice(0, 6);
  const prefix = (fallbackDate || todayISO()).replace(/-/g, "");
  return `post-${prefix}-${hex}`;
}

function parseFrontMatter(rawMd) {
  const normalized = rawMd.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const match = normalized.match(/^---\n([\s\S]*?)\n---\n?/);
  if (!match) return { meta: {}, body: normalized };

  const meta = {};
  for (const line of match[1].split("\n")) {
    const idx = line.indexOf(":");
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    let val = line.slice(idx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (key) meta[key] = val;
  }
  return { meta, body: normalized.slice(match[0].length) };
}

function countVisibleChars(mdBody) {
  const stripped = mdBody
    .replace(/```[\s\S]*?```/g, (m) => m.replace(/```\w*\n?/g, ""))
    .replace(/!\[[^\]]*\]\([^)]+\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[#>*_`~-]/g, "")
    .replace(/\s+/g, "");
  return Math.max(stripped.length, 1);
}

function extractTitleAndCleanBody(body, explicitTitle) {
  const lines = body.split("\n");
  let firstNonEmpty = 0;
  while (firstNonEmpty < lines.length && !lines[firstNonEmpty].trim()) {
    firstNonEmpty++;
  }
  if (firstNonEmpty < lines.length) {
    const h1Match = lines[firstNonEmpty].match(/^#\s+(.+)$/);
    if (h1Match) {
      const detected = h1Match[1].trim();
      const rest = [...lines.slice(0, firstNonEmpty), ...lines.slice(firstNonEmpty + 1)].join("\n").trim();
      return {
        title: explicitTitle || detected,
        body: rest
      };
    }
  }
  return { title: explicitTitle || "Untitled Post", body: body.trim() };
}

function extractAutoExcerpt(mdBody) {
  const clean = mdBody
    .replace(/```[\s\S]*?```/g, "")
    .replace(/\$\$[\s\S]*?\$\$/g, "")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#") && !l.startsWith("![") && !l.startsWith("|") && !l.startsWith("---") && !l.startsWith("> [!"));
  const joined = clean
    .slice(0, 3)
    .join(" ")
    .replace(/!\[[^\]]*\]\([^)]+\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_`~>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return joined.length > 135 ? joined.slice(0, 132) + "..." : joined;
}

/**
 * Full Markdown -> HTML converter with code/math protection and local image resolution
 */
function compileMarkdown(mdSource, opts = {}) {
  const { resolveImage = (src) => src } = opts;
  const tokens = [];
  let hasMath = false;

  const stash = (html) => {
    const id = `\x00TOK_${tokens.length}_\x00`;
    tokens.push(html);
    return id;
  };
  const unstash = (str) => str.replace(/\x00TOK_(\d+)_\x00/g, (_, idx) => tokens[Number(idx)]);

  let text = mdSource.replace(/\r\n/g, "\n");

  // 1. Fenced code blocks ```lang ... ``` or ~~~lang ... ~~~
  text = text.replace(/^(```|~~~)([^\n`~]*)\n([\s\S]*?)^\1[ \t]*$/gm, (_, _fence, langRaw, code) => {
    const lang = langRaw.trim().split(/\s+/)[0] || "";
    const badge = lang ? `<span class="code-lang-badge">${escapeHtml(lang)}</span>` : "";
    const cls = lang ? ` class="language-${escapeHtml(lang)}"` : "";
    return stash(`<pre>${badge}<code${cls}>${escapeHtml(code.replace(/\n$/, ""))}</code></pre>`);
  });

  // 2. Display math $$ ... $$
  text = text.replace(/\$\$([\s\S]+?)\$\$/g, (_, expr) => {
    hasMath = true;
    return stash(`<div class="math-display">$$${escapeHtml(expr)}$$</div>`);
  });

  function renderInline(line) {
    let s = line;

    // Inline code `...`
    s = s.replace(/`([^`\n]+)`/g, (_, code) => stash(`<code>${escapeHtml(code)}</code>`));

    // Inline math $...$ (must not start/end with space, avoids $100 prices)
    s = s.replace(/(^|[^\\$])\$(?!\s)([^$\n]+?)(?<!\s)\$/g, (_, pre, expr) => {
      hasMath = true;
      return pre + stash(`<span class="math-inline">$${escapeHtml(expr)}$</span>`);
    });

    // Raw HTML <u>...</u> & <img ...> preservation
    s = s.replace(/<img\s+([^>]*?)src=["']([^"']+)["']([^>]*)>/gi, (_, before, src, after) => {
      const finalSrc = resolveImage(src);
      return stash(`<img ${before}src="${escapeHtml(finalSrc)}"${after}>`);
    });
    s = s.replace(/<u>([\s\S]*?)<\/u>/gi, (_, inner) => {
      return stash(`<u>${renderInline(inner)}</u>`);
    });
    s = s.replace(/<br\s*\/?>/gi, () => stash("<br />"));

    // Escape remaining raw HTML characters
    s = escapeHtml(s);

    // Markdown Images ![alt](src "title")
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;([^&]*)&quot;)?\)/g, (_, alt, rawSrc, title) => {
      const finalSrc = resolveImage(rawSrc);
      const titleAttr = title ? ` title="${title}"` : "";
      return stash(`<img loading="lazy" decoding="async" src="${escapeHtml(finalSrc)}" alt="${alt}"${titleAttr} />`);
    });

    // Markdown Links [label](href)
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, href) => {
      const isExt = /^https?:\/\//i.test(href);
      const extAttr = isExt ? ` target="_blank" rel="noopener"` : "";
      return stash(`<a href="${href}"${extAttr}>${unstash(label)}</a>`);
    });

    // Bold / Italic / Strikethrough
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/__([^_]+)__/g, "<strong>$1</strong>");
    s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
    s = s.replace(/~~([^~]+)~~/g, "<del>$1</del>");

    return unstash(s);
  }

  const lines = text.split("\n");
  const out = [];
  let i = 0;

  function isTableSep(line) {
    return /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?$/.test(line.trim());
  }

  function splitTableRow(line) {
    let row = line.trim();
    if (row.startsWith("|")) row = row.slice(1);
    if (row.endsWith("|")) row = row.slice(0, -1);
    return row.split("|").map((c) => c.trim());
  }

  function parseList(startIdx) {
    const listMatch = (l) => l.match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
    const first = listMatch(lines[startIdx]);
    const baseIndent = first[1].length;
    const isOrdered = /\d+\./.test(first[2]);
    const tag = isOrdered ? "ol" : "ul";
    const html = [`<${tag}>`];
    let idx = startIdx;

    while (idx < lines.length) {
      const line = lines[idx];
      if (!line.trim()) {
        idx++;
        continue;
      }
      const m = listMatch(line);
      if (!m || m[1].length < baseIndent) break;

      if (m[1].length > baseIndent) {
        const nested = parseList(idx);
        const lastLi = html.pop();
        if (lastLi && lastLi.endsWith("</li>")) {
          html.push(lastLi.slice(0, -5) + "\n" + nested.html + "</li>");
        } else {
          if (lastLi) html.push(lastLi);
          html.push(nested.html);
        }
        idx = nested.nextIdx;
        continue;
      }

      let itemContent = m[3];
      const taskMatch = itemContent.match(/^\[([ xX])\]\s+(.*)$/);
      if (taskMatch) {
        const checked = taskMatch[1].toLowerCase() === "x" ? " checked" : "";
        html.push(`<li class="task-item"><input type="checkbox" disabled${checked} />${renderInline(taskMatch[2])}</li>`);
      } else {
        html.push(`<li>${renderInline(itemContent)}</li>`);
      }
      idx++;
    }

    html.push(`</${tag}>`);
    return { html: html.join("\n"), nextIdx: idx };
  }

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Stashed block token on its own line (fenced code / display math)
    if (/^\x00TOK_\d+_\x00$/.test(trimmed)) {
      out.push(unstash(trimmed));
      i++;
      continue;
    }

    // Heading #..######
    const hMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (hMatch) {
      const level = hMatch[1].length;
      out.push(`<h${level}>${renderInline(hMatch[2].trim())}</h${level}>`);
      i++;
      continue;
    }

    // Horizontal rule
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      out.push("<hr />");
      i++;
      continue;
    }

    // GFM Table
    if (trimmed.includes("|") && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      const headers = splitTableRow(trimmed);
      const aligns = splitTableRow(lines[i + 1]).map((cell) => {
        if (cell.startsWith(":") && cell.endsWith(":")) return "center";
        if (cell.endsWith(":")) return "right";
        return "left";
      });
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().includes("|") && lines[i].trim() !== "") {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      const thHtml = headers
        .map((h, c) => `<th style="text-align:${aligns[c] || "left"}">${renderInline(h)}</th>`)
        .join("");
      const bodyHtml = rows
        .map((r) => `<tr>${headers.map((_, c) => `<td style="text-align:${aligns[c] || "left"}">${renderInline(r[c] || "")}</td>`).join("")}</tr>`)
        .join("\n");
      out.push(`<div class="table-wrap"><table><thead><tr>${thHtml}</tr></thead><tbody>${bodyHtml}</tbody></table></div>`);
      continue;
    }

    // Blockquote & GFM Alerts (> [!NOTE] etc.)
    if (trimmed.startsWith(">")) {
      const qLines = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        qLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i++;
      }
      const alertMatch = qLines[0].match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/i);
      if (alertMatch) {
        const kind = alertMatch[1].toLowerCase();
        const title = alertMatch[2] || alertMatch[1].toUpperCase();
        const rest = qLines.slice(1).filter(Boolean).map(renderInline).join("<br />");
        out.push(`<div class="md-alert md-alert-${kind}"><div class="md-alert-title">${escapeHtml(title)}</div><p>${rest}</p></div>`);
      } else {
        const inner = qLines.join("\n").split(/\n{2,}/).map((p) => `<p>${renderInline(p.replace(/\n/g, "<br />"))}</p>`).join("");
        out.push(`<blockquote>${inner}</blockquote>`);
      }
      continue;
    }

    // Lists
    if (/^(\s*)([-*+]|\d+\.)\s+/.test(line)) {
      const parsed = parseList(i);
      out.push(parsed.html);
      i = parsed.nextIdx;
      continue;
    }

    // Paragraph
    const pLines = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^\x00TOK_\d+_\x00$/.test(lines[i].trim()) &&
      !/^(#{1,6})\s+/.test(lines[i].trim()) &&
      !/^(?:-{3,}|\*{3,}|_{3,})$/.test(lines[i].trim()) &&
      !lines[i].trim().startsWith(">") &&
      !/^(\s*)([-*+]|\d+\.)\s+/.test(lines[i]) &&
      !(lines[i].trim().includes("|") && i + 1 < lines.length && isTableSep(lines[i + 1]))
    ) {
      pLines.push(lines[i].trim());
      i++;
    }
    out.push(`<p>${renderInline(pLines.join("\n")).replace(/\n/g, " ")}</p>`);
  }

  return { html: unstash(out.join("\n")), hasMath };
}

function loadPosts() {
  if (!fs.existsSync(POSTS_JSON)) return [];
  try {
    return JSON.parse(fs.readFileSync(POSTS_JSON, "utf8"));
  } catch (_) {
    return [];
  }
}

function savePosts(posts) {
  const sorted = [...posts].sort((a, b) => String(b.date).localeCompare(String(a.date)));
  fs.mkdirSync(BLOG_DIR, { recursive: true });
  fs.writeFileSync(POSTS_JSON, JSON.stringify(sorted, null, 2) + "\n", "utf8");
  return sorted;
}

function buildPostHtml({ slug, title, date, category, categoryZh, chars, excerpt, articleHtml, hasMath }) {
  const dotDate = formatDotDate(date);
  const charsEn = `~${Number(chars).toLocaleString("en-US")} chars`;
  const charsZh = `约 ${Number(chars).toLocaleString("en-US")} 字`;
  const safeTitle = escapeHtml(title);
  const safeExcerpt = escapeHtml(excerpt || title);
  const catEn = escapeHtml(category || "Notes");
  const catZh = escapeHtml(categoryZh || CATEGORY_PRESETS[category] || category || "笔记");

  const katexHead = hasMath
    ? `  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css" crossorigin="anonymous" />
  <script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.js" crossorigin="anonymous"></script>
  <script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/contrib/auto-render.min.js" crossorigin="anonymous"
    onload="renderMathInElement(document.querySelector('.article-body'),{delimiters:[{left:'$$',right:'$$',display:true},{left:'$',right:'$',display:false}],throwOnError:false});"></script>\n`
    : "";

  return `<!doctype html>
<html lang="zh-CN" data-lang-en="zh-CN" data-lang-zh="zh-CN" data-title-en="${safeTitle} · Blog · Jinyang An" data-title-zh="${safeTitle} · 博客 · 安锦阳">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="description" content="${safeExcerpt}" />
  <meta name="author" content="Jinyang An (安锦阳)" />
  <meta name="theme-color" content="#f8f9fc" media="(prefers-color-scheme: light)" />
  <meta name="theme-color" content="#0b1120" media="(prefers-color-scheme: dark)" />
  <meta property="og:type" content="article" />
  <meta property="og:title" content="${safeTitle} · Jinyang An (安锦阳)" />
  <meta property="og:description" content="${safeExcerpt}" />
  <meta property="og:url" content="https://jarv1sx.github.io/blog/${escapeHtml(slug)}.html" />
  <link rel="canonical" href="https://jarv1sx.github.io/blog/${escapeHtml(slug)}.html" />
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
${katexHead}  <script src="../assets/site.js" defer></script>
  <title>${safeTitle} · Blog · Jinyang An</title>
</head>
<body id="top">
  <a class="skip-link" href="#main" data-i18n="skip_content">Skip to content</a>

  <header class="site-header">
    <div class="shell header-inner">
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

  <main id="main" class="shell">
    <article class="article-wrap">
      <a class="post-back" href="index.html" data-i18n="back_blog">← Back to Blog</a>

      <header class="post-header">
        <h1>${safeTitle}</h1>
        <div class="blog-card-meta">
          <span class="tag-badge" data-label-en="${catEn}" data-label-zh="${catZh}">${catEn}</span>
          <time datetime="${escapeHtml(date)}">${escapeHtml(dotDate)}</time>
          <span data-label-en="${charsEn}" data-label-zh="${charsZh}">${charsEn}</span>
        </div>
      </header>

      <div class="article-body">
${articleHtml}
      </div>
    </article>

    <aside class="toc-root" id="tocRoot" aria-label="Table of contents">
      <div class="toc-trigger" id="tocTrigger" title="Table of Contents / 目录"></div>
      <div class="toc-panel" id="tocPanel">
        <div class="toc-panel-header">
          <span class="toc-panel-title" data-i18n="toc_title">Contents</span>
          <button type="button" class="toc-pin-btn" id="tocPinBtn" title="Pin / 固定目录">
            <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M16 12V4h1a1 1 0 0 0 0-2H7a1 1 0 1 0 0 2h1v8l-2.5 5h13l-2.5-5z"/><circle cx="12" cy="19" r="2.5"/></svg>
          </button>
        </div>
        <nav class="toc-list" id="tocList" aria-label="Article sections"></nav>
      </div>
    </aside>
  </main>

  <footer class="shell footer-inner">
    <p>© 2026 Jinyang An (安锦阳)</p>
    <p class="footer-motif" aria-hidden="true"><i></i><i></i><i></i></p>
    <a href="#top" data-i18n="back_top">Back to top ↑</a>
  </footer>
</body>
</html>
`;
}

function categoryDotClass(catKey) {
  if (catKey.includes("quant") || catKey.includes("life")) return "red";
  if (catKey.includes("data") || catKey.includes("sys")) return "purple";
  if (catKey.includes("note")) return "green";
  return "";
}

function rebuildBlogIndexAndSitemap(posts) {
  const sorted = savePosts(posts);

  // Collect distinct categories & counts
  const catMap = new Map();
  for (const p of sorted) {
    const key = (p.category || "Notes").toLowerCase().replace(/[^a-z0-9]+/g, "-");
    if (!catMap.has(key)) {
      catMap.set(key, {
        en: p.category || "Notes",
        zh: p.categoryZh || CATEGORY_PRESETS[p.category] || p.category || "笔记",
        count: 0
      });
    }
    catMap.get(key).count++;
  }

  const filterButtons = [
    `          <button type="button" class="filter-chip active" data-filter="all"><span data-i18n="cat_all">All</span><span class="chip-count">${sorted.length}</span></button>`,
    ...[...catMap.entries()].map(
      ([key, info]) =>
        `          <button type="button" class="filter-chip" data-filter="${escapeHtml(key)}"><span data-label-en="${escapeHtml(info.en)}" data-label-zh="${escapeHtml(info.zh)}">${escapeHtml(info.en)}</span><span class="chip-count">${info.count}</span></button>`
    )
  ].join("\n");

  const cardsHtml =
    sorted.length === 0
      ? `        <p class="placeholder-note" data-label-en="No posts published yet." data-label-zh="暂无已发布文章。">No posts published yet.</p>`
      : sorted
          .map((p) => {
            const catKey = (p.category || "Notes").toLowerCase().replace(/[^a-z0-9]+/g, "-");
            const dotCls = categoryDotClass(catKey);
            const catEn = escapeHtml(p.category || "Notes");
            const catZh = escapeHtml(p.categoryZh || CATEGORY_PRESETS[p.category] || p.category || "笔记");
            const kChars = p.chars >= 1000 ? `${(p.chars / 1000).toFixed(1)}k` : String(p.chars || 0);
            const charsEn = p.metaEn ? escapeHtml(p.metaEn) : `${kChars} chars`;
            const charsZh = p.metaZh ? escapeHtml(p.metaZh) : `约 ${kChars} 字`;
            const dotDate = formatDotDate(p.date);
            const titleZh = escapeHtml(p.title);
            const titleEn = escapeHtml(p.titleEn || p.title);
            const excerptZh = escapeHtml(p.excerpt || "");
            const excerptEn = escapeHtml(p.excerptEn || p.excerpt || "");
            return `        <article class="blog-card" data-cat="${escapeHtml(catKey)}">
          <a class="blog-row-link" href="${escapeHtml(p.slug)}.html">
            <div class="blog-rail-left">
              <time class="blog-date" datetime="${escapeHtml(p.date)}">${escapeHtml(dotDate)}</time>
              <span class="blog-cat-tag">
                <i class="cat-dot${dotCls ? " " + dotCls : ""}" aria-hidden="true"></i>
                <span data-label-en="${catEn}" data-label-zh="${catZh}">${catEn}</span>
              </span>
            </div>
            <div class="blog-main">
              <h2 data-label-en="${titleEn}" data-label-zh="${titleZh}">${titleEn}</h2>
              <p class="blog-card-excerpt" data-label-en="${excerptEn}" data-label-zh="${excerptZh}">${excerptEn}</p>
            </div>
            <div class="blog-rail-right">
              <span data-label-en="${charsEn}" data-label-zh="${charsZh}">${charsEn}</span>
              <span class="blog-arrow" aria-hidden="true">→</span>
            </div>
          </a>
        </article>`;
          })
          .join("\n\n");

  const indexHtml = `<!doctype html>
<html lang="en" data-title-en="Blog · Jinyang An (安锦阳)" data-title-zh="博客 · 安锦阳 (Jinyang An)">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="description" content="Study notes, technical reflections, and occasional sharing by Jinyang An (安锦阳)." />
  <meta name="author" content="Jinyang An (安锦阳)" />
  <meta name="theme-color" content="#f8f9fc" media="(prefers-color-scheme: light)" />
  <meta name="theme-color" content="#0b1120" media="(prefers-color-scheme: dark)" />
  <meta property="og:type" content="website" />
  <meta property="og:title" content="Blog · Jinyang An (安锦阳)" />
  <meta property="og:description" content="Study notes, technical reflections, and occasional sharing." />
  <meta property="og:url" content="https://jarv1sx.github.io/blog/" />
  <link rel="canonical" href="https://jarv1sx.github.io/blog/" />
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
  <title>Blog · Jinyang An (安锦阳)</title>
</head>
<body id="top">
  <a class="skip-link" href="#main" data-i18n="skip_content">Skip to content</a>

  <header class="site-header">
    <div class="shell header-inner">
      <a class="wordmark" href="../index.html" aria-label="Jinyang An, back to homepage">
        <span class="identity-mark" aria-hidden="true"><i></i><i></i><i></i></span>
        <span>Jinyang An</span>
      </a>
      <div class="nav-group">
        <nav aria-label="Primary navigation">
          <a href="../index.html" data-i18n="nav_home">Home</a>
          <a href="../index.html#research" data-i18n="nav_research">Research</a>
          <a href="../index.html#projects" data-i18n="nav_projects">Projects</a>
          <a href="index.html" class="active" aria-current="page" data-i18n="nav_blog">Blog</a>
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

  <main id="main" class="shell">
    <section class="page-hero" aria-labelledby="blog-heading">
      <div class="blog-hero-bar">
        <div>
          <p class="eyebrow" data-i18n="blog_eyebrow">Notes &amp; Sharing</p>
          <h1 id="blog-heading" data-i18n="blog_title">Blog</h1>
          <p class="page-subtitle" data-i18n="blog_sub">
            Study notes, technical reflections, and occasional thoughts.
          </p>
        </div>

        <div class="filter-bar" role="group" aria-label="Filter posts by category">
${filterButtons}
        </div>
      </div>
    </section>

    <section class="blog-section" aria-label="Blog posts">
      <div class="blog-list">
${cardsHtml}
      </div>

      <p id="blog-empty" class="placeholder-note" style="display: none" data-i18n="blog_empty_cat">
        No posts in this category yet.
      </p>
    </section>
  </main>

  <footer class="shell footer-inner">
    <p>© 2026 Jinyang An (安锦阳)</p>
    <p class="footer-motif" aria-hidden="true"><i></i><i></i><i></i></p>
    <a href="#top" data-i18n="back_top">Back to top ↑</a>
  </footer>
</body>
</html>
`;

  fs.writeFileSync(path.join(BLOG_DIR, "index.html"), indexHtml, "utf8");

  const sitemapUrls = [
    `  <url>\n    <loc>https://jarv1sx.github.io/</loc>\n    <changefreq>monthly</changefreq>\n    <priority>1.0</priority>\n  </url>`,
    `  <url>\n    <loc>https://jarv1sx.github.io/blog/</loc>\n    <changefreq>weekly</changefreq>\n    <priority>0.8</priority>\n  </url>`,
    ...sorted.map(
      (p) =>
        `  <url>\n    <loc>https://jarv1sx.github.io/blog/${escapeHtml(p.slug)}.html</loc>\n    <changefreq>yearly</changefreq>\n    <priority>0.6</priority>\n  </url>`
    )
  ].join("\n");

  const sitemapContent = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${sitemapUrls}\n</urlset>\n`;
  fs.writeFileSync(SITEMAP_XML, sitemapContent, "utf8");
}

function publishPost({ markdown, sourceDir, title, slug, date, category, categoryZh, excerpt, gitPush }) {
  const { meta, body: rawBody } = parseFrontMatter(markdown);
  const extracted = extractTitleAndCleanBody(rawBody, title || meta.title);
  const finalTitle = extracted.title;
  const finalDate = (date || meta.date || todayISO()).slice(0, 10);
  const finalSlug = (slug || meta.slug || slugify(finalTitle, finalDate))
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!finalSlug || finalSlug === "index") {
    throw new Error("URL 文件名 (slug) 不能为空且不能为 index");
  }

  const finalCat = (category || meta.category || "Notes").trim();
  const finalCatZh = (categoryZh || meta.categoryZh || CATEGORY_PRESETS[finalCat] || finalCat).trim();
  const finalExcerpt = (excerpt || meta.excerpt || extractAutoExcerpt(extracted.body)).trim();
  const chars = countVisibleChars(extracted.body);

  const copiedImages = [];
  const imgDestDir = path.join(BLOG_DIR, "images", finalSlug);

  const { html: articleHtml, hasMath } = compileMarkdown(extracted.body, {
    resolveImage(rawSrc) {
      const decoded = decodeURIComponent(rawSrc).replace(/^file:\/\/\/?/i, "");
      if (/^(?:https?:|data:)/i.test(rawSrc)) return rawSrc;
      const candidate = path.isAbsolute(decoded)
        ? decoded
        : sourceDir
        ? path.resolve(sourceDir, decoded)
        : null;
      if (candidate && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        fs.mkdirSync(imgDestDir, { recursive: true });
        const base = path.basename(candidate);
        const destPath = path.join(imgDestDir, base);
        fs.copyFileSync(candidate, destPath);
        copiedImages.push(`images/${finalSlug}/${base}`);
        return `images/${finalSlug}/${base}`;
      }
      return rawSrc;
    }
  });

  const postHtml = buildPostHtml({
    slug: finalSlug,
    title: finalTitle,
    date: finalDate,
    category: finalCat,
    categoryZh: finalCatZh,
    chars,
    excerpt: finalExcerpt,
    articleHtml,
    hasMath
  });

  const postFilePath = path.join(BLOG_DIR, `${finalSlug}.html`);
  fs.writeFileSync(postFilePath, postHtml, "utf8");

  const posts = loadPosts().filter((p) => p.slug !== finalSlug);
  posts.push({
    slug: finalSlug,
    title: finalTitle,
    date: finalDate,
    category: finalCat,
    categoryZh: finalCatZh,
    chars,
    excerpt: finalExcerpt
  });
  rebuildBlogIndexAndSitemap(posts);

  let gitOutput = "";
  if (gitPush) {
    const runGit = (args) =>
      execFileSync("git", args, { cwd: ROOT_DIR, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    runGit(["add", "blog", "sitemap.xml"]);
    const status = runGit(["status", "--porcelain", "blog", "sitemap.xml"]);
    if (status) {
      const commitOut = runGit(["commit", "-m", `blog: publish ${finalTitle}`]);
      const pushOut = runGit(["push"]);
      gitOutput = [commitOut, pushOut].filter(Boolean).join("\n");
    } else {
      gitOutput = "没有检测到新的文件变动，无需重复提交。";
    }
  }

  return {
    slug: finalSlug,
    title: finalTitle,
    filePath: postFilePath,
    copiedImages,
    gitOutput
  };
}

function deletePost(slug) {
  if (!slug || slug === "index") throw new Error("Invalid slug");
  const htmlPath = path.join(BLOG_DIR, `${slug}.html`);
  const imgDir = path.join(BLOG_DIR, "images", slug);
  if (fs.existsSync(htmlPath)) fs.unlinkSync(htmlPath);
  if (fs.existsSync(imgDir)) fs.rmSync(imgDir, { recursive: true, force: true });
  const remaining = loadPosts().filter((p) => p.slug !== slug);
  rebuildBlogIndexAndSitemap(remaining);
  return remaining;
}

function inspectMarkdown(markdown, filePath) {
  const { meta, body } = parseFrontMatter(markdown);
  const baseName = filePath ? path.basename(filePath, path.extname(filePath)) : "";
  const extracted = extractTitleAndCleanBody(body, meta.title || baseName);
  const date = (meta.date || todayISO()).slice(0, 10);
  const category = meta.category || "Notes";
  const categoryZh = meta.categoryZh || CATEGORY_PRESETS[category] || category;
  const slug = meta.slug || slugify(baseName || extracted.title, date);
  const excerpt = meta.excerpt || extractAutoExcerpt(extracted.body);
  return {
    title: extracted.title,
    slug,
    date,
    category,
    categoryZh,
    excerpt,
    markdown,
    sourceDir: filePath ? path.dirname(path.resolve(filePath)) : ""
  };
}

// ======================= GUI STUDIO SERVER =======================

function buildStudioHtml(initialPayload) {
  const initialJson = JSON.stringify(initialPayload || null).replace(/</g, "\\u003c");
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Blog Publisher Studio · 安锦阳个人主页</title>
  <link rel="icon" href="/assets/favicon.svg" type="image/svg+xml" />
  <link rel="stylesheet" href="/assets/site.css" />
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css" crossorigin="anonymous" />
  <script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.js" crossorigin="anonymous"></script>
  <script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/contrib/auto-render.min.js" crossorigin="anonymous"></script>
  <style>
    body { overflow: hidden; height: 100vh; display: flex; flex-direction: column; }
    .studio-bar {
      display: flex; align-items: center; justify-content: space-between;
      padding: 0 22px; height: 54px; background: var(--surface);
      border-bottom: 1px solid var(--line-strong); flex-shrink: 0;
    }
    .studio-brand { display: flex; align-items: center; gap: 10px; font-weight: 700; font-size: 15px; }
    .studio-actions { display: flex; align-items: center; gap: 10px; }
    .btn {
      font-family: inherit; font-size: 13.2px; font-weight: 600;
      border-radius: 8px; padding: 7px 14px; cursor: pointer;
      border: 1px solid var(--line-strong); background: var(--surface); color: var(--ink);
      display: inline-flex; align-items: center; gap: 6px; transition: all 0.15s ease;
    }
    .btn:hover { border-color: var(--blue); color: var(--blue); }
    .btn-primary { background: var(--blue); color: #fff; border-color: var(--blue); }
    .btn-primary:hover { opacity: 0.92; color: #fff; }
    .btn-danger { color: var(--red); border-color: rgba(190,18,60,0.28); }
    .btn-danger:hover { background: var(--red-soft); border-color: var(--red); color: var(--red); }
    .btn:disabled { opacity: 0.55; cursor: not-allowed; }
    .studio-grid {
      flex: 1; display: grid; grid-template-columns: 470px minmax(0, 1fr);
      min-height: 0;
    }
    .left-pane {
      border-right: 1px solid var(--line-strong); background: var(--surface);
      display: flex; flex-direction: column; min-height: 0; padding: 16px 18px; gap: 12px;
    }
    .drop-zone {
      border: 1.5px dashed var(--line-strong); border-radius: 10px;
      padding: 11px 14px; background: var(--surface-subtle);
      display: flex; align-items: center; justify-content: space-between; gap: 10px;
      font-size: 13px; color: var(--ink-secondary);
    }
    .drop-zone.dragover { border-color: var(--blue); background: var(--blue-soft); }
    .form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 9px 10px; }
    .field { display: flex; flex-direction: column; gap: 3px; }
    .field.full { grid-column: 1 / -1; }
    .field label {
      font-size: 11.5px; font-weight: 600; color: var(--ink-muted);
      display: flex; justify-content: space-between; align-items: center;
    }
    .field input, .field select, .field textarea {
      font-family: inherit; font-size: 13.2px; color: var(--ink);
      background: var(--bg); border: 1px solid var(--line-strong);
      border-radius: 7px; padding: 6px 9px; width: 100%;
    }
    .field input:focus, .field textarea:focus { outline: 2px solid var(--blue); border-color: transparent; }
    .md-editor-wrap { flex: 1; display: flex; flex-direction: column; min-height: 0; gap: 4px; }
    .md-editor-wrap label { font-size: 11.5px; font-weight: 600; color: var(--ink-muted); display: flex; justify-content: space-between; }
    #md-input {
      flex: 1; resize: none; font-family: "Cascadia Mono", Consolas, monospace;
      font-size: 13px; line-height: 1.6; padding: 10px 12px;
      border-radius: 8px; border: 1px solid var(--line-strong);
      background: var(--bg); color: var(--ink);
    }
    .right-pane { display: flex; flex-direction: column; min-height: 0; background: var(--bg); }
    .tab-bar {
      display: flex; align-items: center; justify-content: space-between;
      padding: 8px 24px; border-bottom: 1px solid var(--line); background: var(--surface-subtle);
    }
    .tabs { display: flex; gap: 6px; }
    .tab-btn {
      font-size: 12.8px; font-weight: 600; padding: 5px 12px; border-radius: 6px;
      border: none; background: transparent; color: var(--ink-muted); cursor: pointer;
    }
    .tab-btn.active { background: var(--surface); color: var(--blue); box-shadow: 0 1px 3px rgba(0,0,0,0.06); }
    .preview-scroll { flex: 1; overflow-y: auto; padding: 28px 36px 64px; }
    .preview-box { max-width: 720px; margin: 0 auto; background: var(--surface); border: 1px solid var(--line); border-radius: 14px; padding: 28px 34px; }
    .status-toast {
      font-size: 12.8px; padding: 8px 12px; border-radius: 8px;
      background: var(--blue-soft); color: var(--blue); display: none;
      white-space: pre-wrap; word-break: break-all; max-height: 92px; overflow-y: auto;
    }
    .status-toast.error { background: var(--red-soft); color: var(--red); }
    .status-toast.ok { background: var(--green-soft); color: var(--green); }
    .manage-list { max-width: 720px; margin: 0 auto; display: flex; flex-direction: column; gap: 12px; }
    .manage-item {
      display: flex; align-items: center; justify-content: space-between; gap: 16px;
      padding: 16px 20px; background: var(--surface); border: 1px solid var(--line); border-radius: 12px;
    }
    .mini-link { font-size: 11.5px; color: var(--blue); cursor: pointer; font-weight: 500; background: none; border: none; }
    .mini-link:hover { text-decoration: underline; }
  </style>
</head>
<body>
  <header class="studio-bar">
    <div class="studio-brand">
      <span class="identity-mark" aria-hidden="true"><i></i><i></i><i></i></span>
      <span>一键发博客工作台</span>
      <span class="handle-pill">jarv1sX.github.io</span>
    </div>
    <div class="studio-actions">
      <a class="btn" href="/blog/index.html" target="_blank">查看本地博客页 ↗</a>
      <button type="button" class="btn" id="btn-save-local">💾 仅生成到本地</button>
      <button type="button" class="btn btn-primary" id="btn-publish-push">🚀 一键生成并推送 GitHub</button>
    </div>
  </header>

  <div class="studio-grid">
    <aside class="left-pane">
      <div class="drop-zone" id="drop-zone">
        <span id="file-label">支持将 .md 文件拖入此处，或点击右侧选择文件（自动识别本地配图）</span>
        <button type="button" class="btn" id="btn-pick-md" style="flex-shrink:0">📂 选择 .md 文件</button>
      </div>

      <div id="status-box" class="status-toast"></div>

      <div class="form-grid">
        <div class="field full">
          <label for="f-title">文章标题 (Title)</label>
          <input id="f-title" type="text" placeholder="例如：PTQ 校准敏感性实验笔记" />
        </div>
        <div class="field">
          <label for="f-slug">网页文件名 (Slug)</label>
          <input id="f-slug" type="text" placeholder="例如：ptq-calib-notes" />
        </div>
        <div class="field">
          <label for="f-date">发布日期</label>
          <input id="f-date" type="date" />
        </div>
        <div class="field">
          <label for="f-cat">分类 (英文标识)</label>
          <input id="f-cat" type="text" list="cat-presets" placeholder="Notes / Quantization" value="Notes" />
          <datalist id="cat-presets">
            <option value="Quantization"></option>
            <option value="AI & ML"></option>
            <option value="Systems"></option>
            <option value="Database"></option>
            <option value="Notes"></option>
            <option value="Life"></option>
          </datalist>
        </div>
        <div class="field">
          <label for="f-cat-zh">分类 (中文名)</label>
          <input id="f-cat-zh" type="text" placeholder="学习笔记 / 模型量化" value="学习笔记" />
        </div>
        <div class="field full">
          <label for="f-excerpt">
            <span>列表摘要 (Excerpt)</span>
            <button type="button" class="mini-link" id="btn-auto-excerpt">从正文自动提取</button>
          </label>
          <textarea id="f-excerpt" rows="2" placeholder="显示在博客列表卡片上的简短摘要..."></textarea>
        </div>
      </div>

      <div class="md-editor-wrap">
        <label for="md-input">
          <span>Markdown 正文（支持代码块、表格、公式 $...$ / $$...$$、本地相对路径图片）</span>
          <span id="source-dir-hint" style="font-family:monospace;font-weight:400"></span>
        </label>
        <textarea id="md-input" placeholder="# 在这里粘贴或编写 Markdown，或者直接选择本地写好的 .md 文件..."></textarea>
      </div>
    </aside>

    <main class="right-pane">
      <div class="tab-bar">
        <div class="tabs">
          <button type="button" class="tab-btn active" data-tab="preview">实时同款网页预览</button>
          <button type="button" class="tab-btn" data-tab="manage">已发布文章管理 (<span id="post-count">0</span>)</button>
        </div>
        <span id="preview-url-hint" style="font-family:Cascadia Mono,monospace;font-size:12px;color:var(--ink-muted)">blog/post.html</span>
      </div>

      <div class="preview-scroll" id="pane-preview">
        <div class="preview-box">
          <header class="post-header">
            <h1 id="pv-title">文章标题预览</h1>
            <div class="blog-card-meta">
              <span class="tag-badge" id="pv-cat">Notes</span>
              <time id="pv-date"></time>
              <span id="pv-chars">0 字</span>
            </div>
          </header>
          <div class="article-body" id="pv-body">
            <p style="color:var(--ink-muted)">选择本地 <code>.md</code> 文件或在左侧输入内容后，此处将实时渲染最终网页效果。</p>
          </div>
        </div>
      </div>

      <div class="preview-scroll" id="pane-manage" style="display:none">
        <div class="manage-list" id="manage-list"></div>
      </div>
    </main>
  </div>

  <script>
    const PRESETS = {
      "Quantization": "模型量化",
      "AI & ML": "人工智能",
      "Systems": "系统工程",
      "Database": "数据库",
      "Notes": "学习笔记",
      "Life": "随笔分享"
    };

    const fTitle = document.getElementById("f-title");
    const fSlug = document.getElementById("f-slug");
    const fDate = document.getElementById("f-date");
    const fCat = document.getElementById("f-cat");
    const fCatZh = document.getElementById("f-cat-zh");
    const fExcerpt = document.getElementById("f-excerpt");
    const mdInput = document.getElementById("md-input");
    const statusBox = document.getElementById("status-box");
    const sourceDirHint = document.getElementById("source-dir-hint");

    let currentSourceDir = "";
    fDate.value = new Date().toISOString().slice(0, 10);

    function showStatus(msg, kind = "") {
      statusBox.style.display = "block";
      statusBox.className = "status-toast " + kind;
      statusBox.innerHTML = msg;
    }

    fCat.addEventListener("input", () => {
      if (PRESETS[fCat.value.trim()]) {
        fCatZh.value = PRESETS[fCat.value.trim()];
      }
      schedulePreview();
    });

    function fillPayload(data) {
      if (!data) return;
      fTitle.value = data.title || "";
      fSlug.value = data.slug || "";
      fDate.value = data.date || new Date().toISOString().slice(0, 10);
      fCat.value = data.category || "Notes";
      fCatZh.value = data.categoryZh || PRESETS[fCat.value] || fCat.value;
      fExcerpt.value = data.excerpt || "";
      mdInput.value = data.markdown || "";
      currentSourceDir = data.sourceDir || "";
      sourceDirHint.textContent = currentSourceDir ? ("图片基准目录: " + currentSourceDir) : "";
      schedulePreview();
    }

    let previewTimer = null;
    function schedulePreview() {
      clearTimeout(previewTimer);
      previewTimer = setTimeout(runPreview, 140);
    }

    async function runPreview() {
      document.getElementById("preview-url-hint").textContent = "blog/" + (fSlug.value.trim() || "post") + ".html";
      document.getElementById("pv-title").textContent = fTitle.value.trim() || "未命名文章";
      document.getElementById("pv-cat").textContent = fCat.value.trim() || "Notes";
      document.getElementById("pv-date").textContent = (fDate.value || "").replace(/-/g, ".");
      try {
        const res = await fetch("/api/preview", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            markdown: mdInput.value,
            title: fTitle.value,
            sourceDir: currentSourceDir
          })
        });
        const data = await res.json();
        document.getElementById("pv-chars").textContent = "约 " + Number(data.chars || 0).toLocaleString() + " 字";
        const pvBody = document.getElementById("pv-body");
        pvBody.innerHTML = data.html || '<p style="color:var(--ink-muted)">（正文为空）</p>';
        if (data.hasMath && window.renderMathInElement) {
          window.renderMathInElement(pvBody, {
            delimiters: [
              { left: "$$", right: "$$", display: true },
              { left: "$", right: "$", display: false }
            ],
            throwOnError: false
          });
        }
      } catch (_) {}
    }

    [fTitle, fSlug, fDate, fCatZh, mdInput].forEach((el) => el.addEventListener("input", schedulePreview));

    document.getElementById("btn-auto-excerpt").addEventListener("click", async () => {
      const res = await fetch("/api/inspect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ markdown: mdInput.value })
      });
      const data = await res.json();
      fExcerpt.value = data.excerpt || "";
      if (!fTitle.value.trim() && data.title) fTitle.value = data.title;
      if (!fSlug.value.trim() && data.slug) fSlug.value = data.slug;
      schedulePreview();
    });

    document.getElementById("btn-pick-md").addEventListener("click", async () => {
      const btn = document.getElementById("btn-pick-md");
      btn.disabled = true;
      btn.textContent = "正在打开文件窗口...";
      try {
        const res = await fetch("/api/pick-file", { method: "POST" });
        const data = await res.json();
        if (data.picked) {
          document.getElementById("file-label").textContent = "已加载: " + data.filePath;
          fillPayload(data);
          showStatus("已读取本地 Markdown 文件，可直接预览或一键发布。", "ok");
        }
      } catch (err) {
        showStatus("打开文件选择器失败: " + err.message, "error");
      } finally {
        btn.disabled = false;
        btn.textContent = "📂 选择 .md 文件";
      }
    });

    // Drag and drop .md file
    const dropZone = document.getElementById("drop-zone");
    ["dragenter", "dragover"].forEach((ev) => {
      window.addEventListener(ev, (e) => { e.preventDefault(); dropZone.classList.add("dragover"); });
    });
    ["dragleave", "drop"].forEach((ev) => {
      window.addEventListener(ev, (e) => { e.preventDefault(); dropZone.classList.remove("dragover"); });
    });
    window.addEventListener("drop", async (e) => {
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (!file) return;
      const text = await file.text();
      const res = await fetch("/api/inspect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ markdown: text, fileName: file.name })
      });
      const data = await res.json();
      document.getElementById("file-label").textContent = "已拖入: " + file.name + "（若含本地相对路径配图，建议用右侧“选择 .md 文件”按钮或把 .md 拖到 bat 图标上）";
      fillPayload(data);
    });

    async function doPublish(gitPush) {
      if (!mdInput.value.trim()) {
        showStatus("请先选择 .md 文件或输入 Markdown 正文。", "error");
        return;
      }
      const btnLocal = document.getElementById("btn-save-local");
      const btnPush = document.getElementById("btn-publish-push");
      btnLocal.disabled = true;
      btnPush.disabled = true;
      showStatus(gitPush ? "正在生成网页并推送到 GitHub Pages..." : "正在生成本地网页并更新博客列表...");

      try {
        const res = await fetch("/api/publish", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            markdown: mdInput.value,
            sourceDir: currentSourceDir,
            title: fTitle.value.trim(),
            slug: fSlug.value.trim(),
            date: fDate.value,
            category: fCat.value.trim(),
            categoryZh: fCatZh.value.trim(),
            excerpt: fExcerpt.value.trim(),
            gitPush
          })
        });
        const data = await res.json();
        if (!res.ok || data.error) throw new Error(data.error || "发布失败");
        fSlug.value = data.slug;
        const imgMsg = data.copiedImages.length ? ("，自动拷贝配图 " + data.copiedImages.length + " 张") : "";
        const linkHtml = ' <a href="/blog/' + data.slug + '.html" target="_blank" style="text-decoration:underline;font-weight:700">点此查看生成的文章页 ↗</a>';
        if (gitPush) {
          showStatus("✅ 已生成并推送至 GitHub（约 30~60 秒后线上生效" + imgMsg + "）！" + linkHtml + (data.gitOutput ? "\\n" + data.gitOutput : ""), "ok");
        } else {
          showStatus("✅ 已生成到本地 blog/" + data.slug + ".html 并更新列表" + imgMsg + "！" + linkHtml, "ok");
        }
        loadManageList();
      } catch (err) {
        showStatus("❌ " + err.message, "error");
      } finally {
        btnLocal.disabled = false;
        btnPush.disabled = false;
      }
    }

    document.getElementById("btn-save-local").addEventListener("click", () => doPublish(false));
    document.getElementById("btn-publish-push").addEventListener("click", () => doPublish(true));

    // Tabs & Manage List
    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        const isPreview = btn.dataset.tab === "preview";
        document.getElementById("pane-preview").style.display = isPreview ? "" : "none";
        document.getElementById("pane-manage").style.display = isPreview ? "none" : "";
        if (!isPreview) loadManageList();
      });
    });

    async function loadManageList() {
      const res = await fetch("/api/posts");
      const posts = await res.json();
      document.getElementById("post-count").textContent = posts.length;
      const box = document.getElementById("manage-list");
      if (!posts.length) {
        box.innerHTML = '<p class="placeholder-note">当前暂无已发布文章。</p>';
        return;
      }
      box.innerHTML = posts.map((p) => (
        '<div class="manage-item">' +
          '<div>' +
            '<div style="font-weight:650;font-size:15.5px;margin-bottom:4px"><a href="/blog/' + p.slug + '.html" target="_blank" style="color:var(--blue)">' + p.title + ' ↗</a></div>' +
            '<div style="font-size:12.5px;color:var(--ink-muted);font-family:Cascadia Mono,monospace">' + p.date + ' · ' + p.category + ' (' + (p.categoryZh || '') + ') · blog/' + p.slug + '.html</div>' +
          '</div>' +
          '<button type="button" class="btn btn-danger" data-del="' + p.slug + '">删除</button>' +
        '</div>'
      )).join("");

      box.querySelectorAll("[data-del]").forEach((b) => {
        b.addEventListener("click", async () => {
          const slug = b.dataset.del;
          if (!confirm("确定要从本地删除文章 blog/" + slug + ".html 并更新列表吗？")) return;
          await fetch("/api/delete", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ slug })
          });
          loadManageList();
          showStatus("已删除 blog/" + slug + ".html 并同步更新列表（如需同步线上，可随后推送 Git）。", "ok");
        });
      });
    }

    const INITIAL = ${initialJson};
    if (INITIAL) {
      document.getElementById("file-label").textContent = "已加载启动文件: " + (INITIAL.filePath || "");
      fillPayload(INITIAL);
    } else {
      runPreview();
    }
    loadManageList();
  </script>
</body>
</html>`;
}

function pickMarkdownFileWindows() {
  return new Promise((resolve, reject) => {
    const psScript = `
Add-Type -AssemblyName System.Windows.Forms
$f = New-Object System.Windows.Forms.OpenFileDialog
$f.Title = '选择要发布的 Markdown (.md) 文章'
$f.Filter = 'Markdown Files (*.md;*.markdown)|*.md;*.markdown|All Files (*.*)|*.*'
$dummy = New-Object System.Windows.Forms.Form
$dummy.TopMost = $true
if ($f.ShowDialog($dummy) -eq [System.Windows.Forms.DialogResult]::OK) {
  [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
  Write-Output $f.FileName
}
`;
    execFile(
      "powershell.exe",
      ["-NoProfile", "-STA", "-Command", psScript],
      { encoding: "utf8", timeout: 120000 },
      (err, stdout) => {
        if (err) return reject(err);
        resolve(stdout.trim());
      }
    );
  });
}

function startGuiServer(initialMdPath) {
  let initialPayload = null;
  if (initialMdPath && fs.existsSync(initialMdPath)) {
    const abs = path.resolve(initialMdPath);
    const md = fs.readFileSync(abs, "utf8");
    initialPayload = { ...inspectMarkdown(md, abs), filePath: abs };
  }

  const MIME = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".woff2": "font/woff2",
    ".json": "application/json; charset=utf-8"
  };

  function readJsonBody(req) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
        } catch (e) {
          reject(e);
        }
      });
      req.on("error", reject);
    });
  }

  const server = http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url, "http://127.0.0.1");
      const pathname = urlObj.pathname;

      if (req.method === "GET" && pathname === "/studio") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(buildStudioHtml(initialPayload));
        return;
      }

      if (req.method === "GET" && pathname === "/api/posts") {
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify(loadPosts()));
        return;
      }

      if (req.method === "GET" && pathname === "/api/local-image") {
        const imgPath = urlObj.searchParams.get("path");
        if (imgPath && fs.existsSync(imgPath) && fs.statSync(imgPath).isFile()) {
          const ext = path.extname(imgPath).toLowerCase();
          res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
          fs.createReadStream(imgPath).pipe(res);
          return;
        }
        res.writeHead(404);
        res.end("Not found");
        return;
      }

      if (req.method === "POST" && pathname === "/api/pick-file") {
        const pickedPath = await pickMarkdownFileWindows();
        if (!pickedPath) {
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ picked: false }));
          return;
        }
        const md = fs.readFileSync(pickedPath, "utf8");
        const inspected = inspectMarkdown(md, pickedPath);
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ picked: true, filePath: pickedPath, ...inspected }));
        return;
      }

      if (req.method === "POST" && pathname === "/api/inspect") {
        const body = await readJsonBody(req);
        const inspected = inspectMarkdown(body.markdown || "", body.fileName || "");
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify(inspected));
        return;
      }

      if (req.method === "POST" && pathname === "/api/preview") {
        const body = await readJsonBody(req);
        const { body: rawBody } = parseFrontMatter(body.markdown || "");
        const extracted = extractTitleAndCleanBody(rawBody, body.title);
        const chars = countVisibleChars(extracted.body);
        const { html, hasMath } = compileMarkdown(extracted.body, {
          resolveImage(rawSrc) {
            if (/^(?:https?:|data:|\/)/i.test(rawSrc)) return rawSrc;
            const decoded = decodeURIComponent(rawSrc).replace(/^file:\/\/\/?/i, "");
            const candidate = path.isAbsolute(decoded)
              ? decoded
              : body.sourceDir
              ? path.resolve(body.sourceDir, decoded)
              : null;
            if (candidate && fs.existsSync(candidate)) {
              return `/api/local-image?path=${encodeURIComponent(candidate)}`;
            }
            return `/blog/${rawSrc}`;
          }
        });
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ html, chars, hasMath }));
        return;
      }

      if (req.method === "POST" && pathname === "/api/publish") {
        const body = await readJsonBody(req);
        const result = publishPost(body);
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify(result));
        return;
      }

      if (req.method === "POST" && pathname === "/api/delete") {
        const body = await readJsonBody(req);
        const remaining = deletePost(body.slug);
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: true, posts: remaining }));
        return;
      }

      // Serve local static files from ROOT_DIR for previewing /assets/ and /blog/
      const safeRel = path.normalize(decodeURIComponent(pathname)).replace(/^(\.\.[/\\])+/, "");
      let diskPath = path.join(ROOT_DIR, safeRel);
      if (fs.existsSync(diskPath) && fs.statSync(diskPath).isDirectory()) {
        diskPath = path.join(diskPath, "index.html");
      }
      if (fs.existsSync(diskPath) && fs.statSync(diskPath).isFile()) {
        const ext = path.extname(diskPath).toLowerCase();
        res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
        fs.createReadStream(diskPath).pipe(res);
        return;
      }

      res.writeHead(302, { Location: "/studio" });
      res.end();
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: err.message || String(err) }));
    }
  });

  server.listen(0, "127.0.0.1", () => {
    const port = server.address().port;
    const url = `http://127.0.0.1:${port}/studio`;
    console.log(`\n==================================================`);
    console.log(`  Blog Publisher Studio 已启动: ${url}`);
    console.log(`  关闭此终端窗口即可退出发稿程序。`);
    console.log(`==================================================\n`);
    if (process.platform === "win32") {
      execFile("cmd.exe", ["/c", "start", "", url]);
    }
  });
}

// ======================= CLI ENTRYPOINT =======================

const args = process.argv.slice(2);
const cmd = args[0] || "gui";

if (cmd === "publish") {
  const mdFile = args[1];
  if (!mdFile || !fs.existsSync(mdFile)) {
    console.error("用法: node tools/blog-publisher.mjs publish <path/to/post.md> [--slug xxx] [--category Notes] [--category-zh 学习笔记] [--date YYYY-MM-DD] [--push]");
    process.exit(1);
  }
  const getFlag = (name) => {
    const idx = args.indexOf(name);
    return idx !== -1 && args[idx + 1] ? args[idx + 1] : undefined;
  };
  const abs = path.resolve(mdFile);
  const md = fs.readFileSync(abs, "utf8");
  const res = publishPost({
    markdown: md,
    sourceDir: path.dirname(abs),
    title: getFlag("--title"),
    slug: getFlag("--slug"),
    date: getFlag("--date"),
    category: getFlag("--category"),
    categoryZh: getFlag("--category-zh"),
    excerpt: getFlag("--excerpt"),
    gitPush: args.includes("--push")
  });
  console.log(`✅ 已生成文章: ${res.filePath}`);
  if (res.copiedImages.length) {
    console.log(`🖼️  已拷贝本地配图: ${res.copiedImages.length} 张`);
  }
  if (res.gitOutput) {
    console.log(`🚀 Git 推送结果:\n${res.gitOutput}`);
  }
} else if (cmd === "rebuild") {
  rebuildBlogIndexAndSitemap(loadPosts());
  console.log("✅ 已重新同步 blog/index.html 与 sitemap.xml");
} else if (cmd === "delete") {
  const slug = args[1];
  deletePost(slug);
  console.log(`✅ 已删除 blog/${slug}.html 并同步更新列表`);
} else if (cmd === "gui") {
  startGuiServer(args[1]);
} else if (fs.existsSync(cmd)) {
  // Dragged a .md file directly as first argument
  startGuiServer(cmd);
} else {
  startGuiServer();
}
