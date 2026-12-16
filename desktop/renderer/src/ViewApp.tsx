import { useEffect, useState } from "react";
import "./viewer.css";

const RAW = window.location.hash.replace(/^#view\//, "");
const REL_PATH = decodeURIComponent(RAW.split("?")[0]);
const SRC = `todo-asset://local/${REL_PATH.replace(/^\/+/, "")}`;
const FILE_NAME = REL_PATH.split("/").pop() || REL_PATH;

/**
 * 看图窗口：深色外框 + 右上角关闭 + 底部信息条，整窗可拖动，Esc 关闭。
 */
export default function ViewApp() {
  const [status, setStatus] = useState("加载中…");
  const [size, setSize] = useState("");

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        void window.todoApi?.closeWindow();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="viewer-frame drag">
      <div className="viewer-panel">
        <img
          className="viewer-img"
          src={SRC}
          alt={FILE_NAME}
          draggable={false}
          onLoad={(event) => {
            const img = event.currentTarget;
            setSize(`${img.naturalWidth} × ${img.naturalHeight}`);
            setStatus("");
          }}
          onError={() => setStatus("图片打不开了")}
        />
        <button
          className="viewer-close no-drag"
          title="关闭"
          onClick={() => { void window.todoApi?.closeWindow(); }}
        >
          ✕
        </button>
        {status ? <div className="viewer-status">{status}</div> : null}
      </div>
      <div className="viewer-info">
        <span className="viewer-name" title={FILE_NAME}>{FILE_NAME}</span>
        <span className="viewer-size">{size}</span>
      </div>
    </div>
  );
}
