import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import NoteApp from "./NoteApp";
import SettingsApp from "./SettingsApp";
import "./styles.css";

const hash = window.location.hash;
const settingsMode = hash.startsWith("#settings");
const noteMode = hash.startsWith("#note/");

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {noteMode ? <NoteApp /> : settingsMode ? <SettingsApp /> : <App />}
  </React.StrictMode>
);
