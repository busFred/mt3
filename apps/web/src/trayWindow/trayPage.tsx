import "../i18n/initializeI18n";
import React from "react";
import ReactDOM from "react-dom/client";

import "@fontsource-variable/inter";
import "../fonts/selawik/selawik.css";
import "../index.css";

import { startClientAppearance, whenInterfaceFontReady } from "../clientAppearance";
import { SharedTooltipProvider } from "../components/ui/shared-tooltip";
import { ensureClientSettingsHydrated } from "../hooks/useSettings";
import { subscribeTheme } from "../hooks/useTheme";
import { I18nProvider } from "../i18n/I18nProvider";
import { startI18n, whenLocaleReady } from "../i18n/runtime";
import { syncDocumentElectronPlatformClasses } from "../lib/windowControlsOverlay";
import { TrayWindow } from "./TrayWindow";

// The app's look without the app: no router, no connections and none of its services.
syncDocumentElectronPlatformClasses(navigator.platform);
startI18n();
startClientAppearance();
subscribeTheme(() => {});

export const startup = Promise.all([
  ensureClientSettingsHydrated().catch(() => undefined),
  whenLocaleReady(),
])
  .then(whenInterfaceFontReady)
  .then(() => {
    ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
      <React.StrictMode>
        <I18nProvider>
          <SharedTooltipProvider>
            <TrayWindow />
          </SharedTooltipProvider>
        </I18nProvider>
      </React.StrictMode>,
    );
  });
