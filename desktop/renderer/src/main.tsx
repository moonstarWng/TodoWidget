import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import ManagerApp from "./ManagerApp";
import NoteApp from "./NoteApp";
import SettingsApp from "./SettingsApp";
import ViewApp from "./ViewApp";
import "./styles.css";

const hash = window.location.hash;
const settingsMode = hash.startsWith("#settings");
const managerMode = hash.startsWith("#manage");
const noteMode = hash.startsWith("#note/");
const viewMode = hash.startsWith("#view/");

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {viewMode ? (
      <ViewApp />
    ) : noteMode ? (
      <NoteApp />
    ) : settingsMode ? (
      <SettingsApp />
    ) : managerMode ? (
      <ManagerApp />
    ) : (
      <App />
    )}
  </React.StrictMode>
);
