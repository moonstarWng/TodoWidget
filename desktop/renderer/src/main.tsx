import React from "react";
import ReactDOM from "react-dom/client";
import "./styles.css";

const hash = window.location.hash;

/**
 * 按窗口类型只加载对应的页面代码，便签/设置这些窗口不用把整个前端都解析一遍。
 */
function loadRoot() {
  if (hash.startsWith("#view/")) return import("./ViewApp");
  if (hash.startsWith("#theme")) return import("./ThemeApp");
  if (hash.startsWith("#note/")) return import("./NoteApp");
  if (hash.startsWith("#settings")) return import("./SettingsApp");
  if (hash.startsWith("#manage")) return import("./ManagerApp");
  if (hash.startsWith("#gantt")) return import("./GanttApp");
  return import("./App");
}

loadRoot().then(({ default: Root }) => {
  ReactDOM.createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
      <Root />
    </React.StrictMode>
  );
});
