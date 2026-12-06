import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";

import App from "./App";
import { AuthProvider } from "./auth/AuthProvider";
import { I18nProvider } from "./i18n/I18nProvider";
import { loadRuntimeConfig } from "./services/runtimeConfig";
import "./styles.css";

const container = document.getElementById("root");

if (!container) {
  throw new Error("Root element #root was not found in index.html");
}

// Load the deployment's runtime configuration (backend URL, tenant) before the
// app renders, so the first API call already targets the right backend. The
// loader never throws: a missing file falls back to the build-time URL.
await loadRuntimeConfig();

createRoot(container).render(
  <StrictMode>
    <BrowserRouter>
      <I18nProvider>
        <AuthProvider>
          <App />
        </AuthProvider>
      </I18nProvider>
    </BrowserRouter>
  </StrictMode>,
);
