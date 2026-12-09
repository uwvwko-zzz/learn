// ============ 主题切换（记忆到 localStorage） ============
(function () {
  const root = document.documentElement;
  const saved = localStorage.getItem("site-theme");
  if (saved === "dark" || saved === "light") {
    root.setAttribute("data-theme", saved);
  } else if (window.matchMedia("(prefers-color-scheme: dark)").matches) {
    root.setAttribute("data-theme", "dark");
  }
  document.getElementById("theme-toggle")?.addEventListener("click", () => {
    const next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
    root.setAttribute("data-theme", next);
    localStorage.setItem("site-theme", next);
  });
})();

// ============ 阅读进度条 ============
(function () {
  const bar = document.getElementById("progress");
  function update() {
    const h = document.documentElement;
    const p = h.scrollHeight - h.clientHeight;
    bar.style.width = (p > 0 ? (h.scrollTop / p) * 100 : 0) + "%";
  }
  window.addEventListener("scroll", update, { passive: true });
  update();
})();

// ============ 滚动淡入 ============
(function () {
  const els = document.querySelectorAll(".reveal");
  if (!("IntersectionObserver" in window)) {
    els.forEach((e) => e.classList.add("visible"));
    return;
  }
  const io = new IntersectionObserver(
    (entries) => {
      entries.forEach((e) => {
        if (e.isIntersecting) {
          e.target.classList.add("visible");
          io.unobserve(e.target);
        }
      });
    },
    { threshold: 0.08 }
  );
  els.forEach((e) => io.observe(e));
})();

// ============ 导航高亮当前区块 ============
const navigation = [...document.querySelectorAll('.site-nav a[href^="#"]')];
if (navigation.length) {
  const sections = navigation.map((link) => document.getElementById(link.hash.slice(1)));
  const header = document.querySelector(".site-header");

  function updateNavigation() {
    const cutoff = header.offsetHeight + 40;
    const atBottom = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
    const current = atBottom ? sections.length - 1 : sections.findLastIndex(
      (section) => section.getBoundingClientRect().top <= cutoff
    );
    navigation.forEach((link, index) => {
      if (index === current) link.setAttribute("aria-current", "location");
      else link.removeAttribute("aria-current");
    });
  }

  window.addEventListener("scroll", updateNavigation, { passive: true });
  window.addEventListener("resize", updateNavigation);
  updateNavigation();
}

// ============ 首屏演示预览 ============
const heroVideo = document.getElementById("hero-video");
if (heroVideo && "IntersectionObserver" in window &&
    window.matchMedia("(prefers-reduced-motion: no-preference)").matches) {
  const preview = new IntersectionObserver(([entry]) => {
    if (entry.intersectionRatio < 0.6) return;
    preview.disconnect();
    heroVideo.play().catch(() => {});
  }, { threshold: 0.6 });
  preview.observe(heroVideo);
}

// ============ 复制邮箱 ============
async function copyEmail(email, button) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(email);
      return true;
    } catch {
      // Some browsers restrict Clipboard API access.
    }
  }

  const field = document.createElement("textarea");
  field.value = email;
  field.readOnly = true;
  field.style.cssText = "position:fixed;top:0;left:0;opacity:0";
  document.body.append(field);
  field.select();
  field.setSelectionRange(0, email.length);
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    field.remove();
    button.focus({ preventScroll: true });
  }
}

document.querySelectorAll("[data-copy-email]").forEach((button) => {
  const status = button.closest("section").querySelector(".email-copy-status");
  button.addEventListener("click", async () => {
    const email = button.dataset.copyEmail;
    status.textContent = "";
    const copied = await copyEmail(email, button);
    const en = window.__siteLang?.() === "en";
    status.textContent = copied
      ? (en ? `Copied: ${email}` : `已复制：${email}`)
      : (en ? `Please copy manually: ${email}` : `请手动复制：${email}`);
  });
});
