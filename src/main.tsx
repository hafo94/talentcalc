import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { ErrorBoundary } from "./ui/feedback/ErrorBoundary";
import { initUrlSync } from "./state/urlSync";
import "./styles/tokens.css";
import "./styles/global.css";

initUrlSync();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary name="the app" scope="app">
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
