import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { isWindows } from "./lib/platform";
import "./styles/markdown.css";

// 平台 class：CSS 按 .platform-windows 分支（标题栏、字体渲染补偿等）
if (isWindows) {
  document.documentElement.classList.add("platform-windows");
  // 内置 MiSans（unicode-range 分片，浏览器只按需加载命中的分片）；
  // Mac 保持系统字体（-apple-system），不注入。
  for (const href of [
    "/fonts/misans/MiSans-Regular.min.css",
    "/fonts/misans/MiSans-Semibold.min.css",
  ]) {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = href;
    document.head.appendChild(link);
  }
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
