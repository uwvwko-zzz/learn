# uwvwko 的个人主页与笔记站

一个仓库、两个入口，纯静态、无构建步骤，直接托管在 GitHub Pages。

- **个人主页（首页）**：https://uwvwko-zzz.github.io/learn/
- **学习笔记**：https://uwvwko-zzz.github.io/learn/notes/

## 目录结构

```
.
├── index.html              # 个人主页（首页）
├── assets/                 # 主页样式与脚本
├── notes/                  # 笔记站
│   ├── index.html          # 笔记站入口
│   ├── assets/             # 笔记站样式与脚本
│   └── 仿真基础入门/        # Markdown 笔记原文
└── README.md
```

## 本地预览

不能直接双击 `index.html`（浏览器会拦截 `fetch`），需要在本地起一个静态服务器：

```bash
cd D:\desktop\learn
python -m http.server 8000
```

然后打开：

- 主页：http://localhost:8000/
- 笔记：http://localhost:8000/notes/

## 更新方式

- 改主页文字/项目：编辑根目录 `index.html`
- 改笔记内容：编辑 `notes/仿真基础入门/` 下的 `.md` 文件
- 改完 `git add . && git commit && git push` 后，GitHub Pages 自动刷新

## 技术栈

- 主页：原生 HTML / CSS / JS
- 笔记站：marked.js + DOMPurify + KaTeX + 原生 HTML/CSS/JS
- 无 npm、无构建，推送即部署
