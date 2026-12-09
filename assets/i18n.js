// ============ 双语切换（中 / EN）============
// 主页与项目详情页共用；语言选择记忆到 localStorage。
(function () {
  const root = document.documentElement;
  const nodes = [...document.querySelectorAll("[data-zh][data-en]")];

  function apply(lang) {
    root.setAttribute("lang", lang === "en" ? "en" : "zh-CN");
    root.setAttribute("data-lang", lang);
    nodes.forEach((el) => {
      // innerHTML 保留 <br> / <strong> 等结构
      el.innerHTML = lang === "en" ? el.dataset.en : el.dataset.zh;
    });
    document.querySelectorAll("[data-lang-label]").forEach((label) => {
      label.textContent = lang === "en" ? "中" : "EN";
    });
    // 标题也按语言切换（如果配置了 data-title-zh / data-title-en）
    if (root.dataset.titleZh && root.dataset.titleEn) {
      document.title = lang === "en" ? root.dataset.titleEn : root.dataset.titleZh;
    }
  }

  const saved = localStorage.getItem("site-lang");
  const initial = saved === "en" || saved === "zh" ? saved : "zh";
  // DOM 就绪后应用
  apply(initial);

  document.querySelectorAll("[data-lang-toggle]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = root.getAttribute("data-lang") === "en" ? "zh" : "en";
      apply(next);
      localStorage.setItem("site-lang", next);
    });
  });

  window.__siteLang = () => root.getAttribute("data-lang");
})();
