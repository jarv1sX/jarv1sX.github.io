(() => {
  const dict = {
    zh: {
      page_title: "安锦阳 (Jinyang An) · 个人主页",
      skip_content: "跳至主要内容",
      nav_home: "主页",
      nav_about: "关于",
      nav_research: "研究",
      nav_projects: "项目",
      nav_blog: "博客",
      nav_exp: "经历",
      nav_contact: "联系",
      eyebrow: "安徽大学 · 人工智能学院",
      bio_1: "我是安徽大学人工智能学院硕士研究生。",
      bio_2: "我的研究兴趣聚焦于 <span class='blue'>神经网络量化</span>、<span class='purple'>低比特校准稳定性</span> 与 <span class='red'>高效推理</span>。",
      bio_prev: "读研前，我曾于理想汽车车控 OS 团队担任操作系统工程师，本科毕业于河北师范大学软件工程专业。",
      link_email: "邮箱",
      link_papers: "研究工作",
      link_code: "项目与开源",
      link_blog: "个人博客",
      portrait_caption: "人工智能学院 · 中国合肥",
      sec_research: "论文与研究手稿",
      sec_research_sub: "正式发表论文将随研究进展持续更新",
      fig1_cap: "单点离群值引起的步长膨胀与精度坍塌",
      p1_status: "工作手稿 · 2026",
      p1_title: "低比特神经网络量化中的校准敏感性：范围估计、样本规模与离群值故障分析",
      p1_summary: "基于 870 组确定性受控实验（675 组嵌套清洁校准、180 组单点故障注入与 15 组基准）及分布无关的阈值坍塌充分条件，分析嵌套校准集扩大为何会降低 W4A2 最大值校准精度，并揭示单个放大 32 倍的校准激活如何使 W4A4 最大值校准准确率跌至 9.89%，而 99.9% 分位数与网格 MSE 估计分别保持 95.89% 与 94.72%。",
      p1_tag1: "870 组受控实验",
      p1_tag2: "激活校准分析",
      pub_placeholder: "同行评审会议与期刊论文 —— 待后续发表后补充。",
      sec_projects: "项目与开源",
      sec_projects_sub: "开源小工具，后续科研项目代码将逐步补充于此",
      sw_type: "浏览器自动化脚本工具",
      sw_desc: "面向 Gemini Web 的轻量级浏览器脚本，用于自动确认 MCP 与工具调用弹窗，支持设置页路由自动静默、Shadow DOM / Trusted Types 兼容与零依赖 Node.js 单元测试。",
      proj_placeholder: "科研课题开源代码与工程项目 —— 待后续完成后补充。",
      sec_updates: "动态",
      news_1: "开源 <a href='https://github.com/jarv1sX/gemini-auto-permit' target='_blank' rel='noopener'>gemini-auto-permit</a>，配套零依赖 Node.js 自动化验证测试。",
      news_2: "完成低比特激活校准敏感性与单点离群值故障受控实验研究（共 870 组确定性评测）。",
      news_3: "进入安徽大学人工智能学院攻读硕士学位。",
      sec_honors: "过往荣誉",
      honor_1: "<strong>季度绩效 Excellent</strong>（组内前二）· 理想汽车车控 OS 团队, 2022",
      honor_2: "<strong>全国总决赛三等奖</strong>、河北赛区一等奖 · 蓝桥杯 C/C++ 程序设计大赛, 2019",
      honor_3: "<strong>河北省二等奖</strong> · 河北省大学生程序设计竞赛 (HBCPC), 2019",
      sec_edu: "教育与工作经历",
      edu_1_date: "2026 — 至今",
      edu_1_title: "人工智能 硕士研究生",
      edu_1_desc: "安徽大学 · 人工智能学院<br />研究方向：神经网络量化",
      edu_2_title: "操作系统工程师",
      edu_2_desc: "理想汽车 · 车控 OS 团队<br />基于英飞凌 TC397 MCU 研发符合 ISO 26262 要求的 AUTOSAR CP 通信栈，并开发基于 Python 的 DBC 配置代码生成工具。",
      edu_3_title: "软件工程 本科",
      edu_3_desc: "河北师范大学 · 软件学院<br />主修 C/C++、Linux 系统与网络编程、数据结构算法及计算机体系结构。",
      sec_contact: "联系方式",
      contact_msg: "欢迎通过邮件进行学术交流与探讨。",
      copy_email: "复制",
      copied_email: "已复制",
      back_top: "返回顶部 ↑",
      blog_eyebrow: "笔记与分享",
      blog_title: "博客",
      blog_sub: "记录学习笔记、技术思考与日常分享。",
      cat_all: "全部",
      cat_db: "数据库",
      post_dbs_chars: "约 15,400 字",
      read_more: "阅读全文 →",
      blog_empty_cat: "该分类下暂无文章。",
      back_blog: "← 返回博客列表",
      toc_title: "目录"
    },
    en: {
      page_title: "Jinyang An (安锦阳) · Personal Homepage",
      copy_email: "Copy",
      copied_email: "Copied"
    }
  };

  const enSnapshot = {};
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    enSnapshot["t:" + el.dataset.i18n] = el.textContent;
  });
  document.querySelectorAll("[data-i18n-html]").forEach((el) => {
    enSnapshot["h:" + el.dataset.i18nHtml] = el.innerHTML;
  });

  const rootEl = document.documentElement;
  const defaultEnTitle = rootEl.dataset.titleEn || document.title || dict.en.page_title;
  const defaultZhTitle = rootEl.dataset.titleZh || dict.zh.page_title;

  const langBtn = document.getElementById("lang-toggle");
  const themeBtn = document.getElementById("theme-toggle");
  const themeIcon = document.getElementById("theme-icon");
  const copyBtn = document.getElementById("copy-email");

  let currentLang = "en";
  try {
    currentLang = localStorage.getItem("site_lang") || "en";
  } catch (_) {}

  function applyLang(lang) {
    const isZh = lang === "zh";
    rootEl.lang = isZh ? (rootEl.dataset.langZh || "zh-CN") : (rootEl.dataset.langEn || "en");
    document.title = isZh ? defaultZhTitle : defaultEnTitle;

    document.querySelectorAll("[data-i18n]").forEach((el) => {
      const key = el.dataset.i18n;
      if (isZh && dict.zh[key]) {
        el.textContent = dict.zh[key];
      } else if (!isZh && enSnapshot["t:" + key]) {
        el.textContent = enSnapshot["t:" + key];
      }
    });

    document.querySelectorAll("[data-i18n-html]").forEach((el) => {
      const key = el.dataset.i18nHtml;
      if (isZh && dict.zh[key]) {
        el.innerHTML = dict.zh[key];
      } else if (!isZh && enSnapshot["h:" + key]) {
        el.innerHTML = enSnapshot["h:" + key];
      }
    });

    document.querySelectorAll("[data-label-zh]").forEach((el) => {
      const nextText = isZh ? el.dataset.labelZh : el.dataset.labelEn;
      if (nextText) el.textContent = nextText;
    });

    if (langBtn) {
      langBtn.textContent = isZh ? "EN" : "中文";
      langBtn.setAttribute("aria-label", isZh ? "Switch to English" : "切换为中文");
    }

    currentLang = lang;
    try {
      localStorage.setItem("site_lang", lang);
    } catch (_) {}
  }

  if (currentLang === "zh") {
    applyLang("zh");
  }

  if (langBtn) {
    langBtn.addEventListener("click", () => {
      applyLang(currentLang === "en" ? "zh" : "en");
    });
  }

  function syncThemeUI() {
    const isDark = rootEl.dataset.theme === "dark";
    if (themeIcon) {
      themeIcon.textContent = isDark ? "☀" : "☾";
    }
    if (themeBtn) {
      themeBtn.setAttribute("aria-label", isDark ? "Switch to light mode" : "Switch to dark mode");
    }
  }

  syncThemeUI();

  if (themeBtn) {
    themeBtn.addEventListener("click", () => {
      const nextDark = rootEl.dataset.theme !== "dark";
      if (nextDark) {
        rootEl.dataset.theme = "dark";
      } else {
        delete rootEl.dataset.theme;
      }
      try {
        localStorage.setItem("site_theme", nextDark ? "dark" : "light");
      } catch (_) {}
      syncThemeUI();
    });
  }

  if (copyBtn) {
    let copyTimer = null;
    copyBtn.addEventListener("click", async () => {
      const email = copyBtn.dataset.email || "xixihahaplayer@163.com";
      try {
        await navigator.clipboard.writeText(email);
        copyBtn.textContent = currentLang === "zh" ? dict.zh.copied_email : dict.en.copied_email;
        copyBtn.classList.add("copied");
        clearTimeout(copyTimer);
        copyTimer = setTimeout(() => {
          copyBtn.textContent = currentLang === "zh" ? dict.zh.copy_email : dict.en.copy_email;
          copyBtn.classList.remove("copied");
        }, 1800);
      } catch (_) {
        window.location.href = "mailto:" + email;
      }
    });
  }

  // Blog Category Filter (on /blog/)
  const filterChips = document.querySelectorAll(".filter-chip[data-filter]");
  if (filterChips.length) {
    const cards = document.querySelectorAll(".blog-card[data-cat]");
    const emptyMsg = document.getElementById("blog-empty");
    filterChips.forEach((chip) => {
      chip.addEventListener("click", () => {
        const cat = chip.dataset.filter;
        filterChips.forEach((c) => c.classList.remove("active"));
        chip.classList.add("active");
        let visibleCount = 0;
        cards.forEach((card) => {
          const show = cat === "all" || card.dataset.cat === cat;
          card.style.display = show ? "" : "none";
          if (show) visibleCount++;
        });
        if (emptyMsg) {
          emptyMsg.style.display = visibleCount === 0 ? "block" : "none";
        }
      });
    });
  }

  // Article Floating TOC (on /blog/*.html)
  const tocRoot = document.getElementById("tocRoot");
  const tocList = document.getElementById("tocList");
  const tocPinBtn = document.getElementById("tocPinBtn");
  const tocTrigger = document.getElementById("tocTrigger");
  const articleBody = document.querySelector(".article-body");

  if (tocRoot && tocList && articleBody) {
    const headings = articleBody.querySelectorAll("h1, h2, h3");
    const items = [];
    const tocItems = [];

    headings.forEach((h, i) => {
      const text = h.textContent.trim();
      if (!text) return;
      const id = h.id || "sec-" + i;
      h.id = id;
      items.push({ id, text, level: h.tagName.toLowerCase(), el: h });
    });

    if (items.length === 0) {
      tocRoot.style.display = "none";
    } else {
      items.forEach((item) => {
        const a = document.createElement("a");
        a.className = "toc-item level-" + item.level;
        a.href = "#" + item.id;
        a.textContent = item.text;
        a.addEventListener("click", (e) => {
          e.preventDefault();
          item.el.scrollIntoView({ behavior: "smooth", block: "start" });
          history.replaceState(null, "", "#" + item.id);
        });
        tocList.appendChild(a);
        tocItems.push({ el: a, heading: item.el });
      });

      const pinSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M16 12V4h1a1 1 0 0 0 0-2H7a1 1 0 1 0 0 2h1v8l-2.5 5h13l-2.5-5z"/><circle cx="12" cy="19" r="2.5"/></svg>';

      function togglePin() {
        tocRoot.classList.toggle("pinned");
        if (!tocPinBtn) return;
        if (tocRoot.classList.contains("pinned")) {
          tocPinBtn.title = "Unpin / 取消固定";
          tocPinBtn.innerHTML = "×";
          tocPinBtn.style.fontWeight = "700";
          tocPinBtn.style.fontSize = "15px";
        } else {
          tocPinBtn.title = "Pin / 固定目录";
          tocPinBtn.innerHTML = pinSvg;
          tocPinBtn.style.fontWeight = "";
          tocPinBtn.style.fontSize = "";
        }
      }

      if (tocPinBtn) {
        tocPinBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          togglePin();
        });
      }
      if (tocTrigger) {
        tocTrigger.addEventListener("click", (e) => {
          e.stopPropagation();
          togglePin();
        });
      }

      let ticking = false;
      function updateActive() {
        const scrollPos = window.scrollY + 110;
        let activeIdx = -1;
        for (let i = items.length - 1; i >= 0; i--) {
          if (items[i].el.offsetTop <= scrollPos) {
            activeIdx = i;
            break;
          }
        }
        tocItems.forEach((t, i) => {
          t.el.classList.toggle("active", i === activeIdx);
        });
        if (tocRoot.classList.contains("pinned") && activeIdx >= 0) {
          const panel = document.getElementById("tocPanel");
          const activeItem = tocItems[activeIdx].el;
          if (panel && activeItem) {
            const panelRect = panel.getBoundingClientRect();
            const itemRect = activeItem.getBoundingClientRect();
            if (itemRect.bottom > panelRect.bottom - 10 || itemRect.top < panelRect.top + 10) {
              panel.scrollTo({ top: activeItem.offsetTop - panel.clientHeight / 2, behavior: "smooth" });
            }
          }
        }
        ticking = false;
      }

      window.addEventListener("scroll", () => {
        if (!ticking) {
          requestAnimationFrame(updateActive);
          ticking = true;
        }
      }, { passive: true });

      updateActive();
    }
  }
})();
