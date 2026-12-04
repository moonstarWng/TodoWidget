import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import SettingsApp from "./SettingsApp";
import "./styles.css";

const settingsMode = window.location.hash.startsWith("#settings");

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {settingsMode ? <SettingsApp /> : <App />}
  </React.StrictMode>
);
