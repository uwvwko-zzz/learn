# 学习笔记站点

一个纯静态的笔记阅读站点，基于 GitHub Pages 部署，无需构建步骤。

## 🔗 在线访问

**网站地址：<https://uwvwko-zzz.github.io/learn/>**

仓库地址：<https://github.com/uwvwko-zzz/learn>

## 本地预览

不能直接双击 `index.html`（浏览器会拦截 `fetch` 本地文件）。需要起一个本地服务器：

```bash
cd D:\desktop\learn
python -m http.server 8000
```

然后打开 <http://localhost:8000>。

## 新增笔记

在 `assets/app.js` 顶部的 `DOCS` 数组里加一项：

```js
const DOCS = [
  { path: "仿真基础入门/仿真基础入门_重构版.md", title: "仿真基础入门", icon: "📘" },
  { path: "你的文件夹/新笔记.md", title: "新笔记标题", icon: "📗" },
];
```

侧边栏文档列表和页面路由会自动更新。

## 部署到 GitHub Pages

1. 提交并推送到 GitHub：

   ```bash
   git add .
   git commit -m "add static notes site"
   git push origin master
   ```

2. 进入仓库 **Settings → Pages**
3. **Build and deployment → Source** 选择 `Deploy from a branch`
4. Branch 选 `master`，目录选 `/ (root)`，保存
5. 等待几分钟，访问 `https://uwvwko-zzz.github.io/learn/`

## 技术栈

- **marked.js**：Markdown 渲染（CDN）
- **KaTeX**：数学公式渲染（CDN），自动识别 `$...$` / `$$...$$`
- **DOMPurify**：HTML 净化（CDN）
- 原生 HTML/CSS/JS，无框架、无构建
- 功能：文档切换、章节目录、搜索（⌘K/Ctrl+K）、深浅主题、阅读进度、移动端适配
