import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles.css";
import { installGlobalDiag, diag } from "./lib/diag";
import { BUILD, installUpdateCheck } from "./lib/version";

installGlobalDiag();
diag("build", BUILD);
installUpdateCheck();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
