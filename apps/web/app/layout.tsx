import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { cookies } from "next/headers";
import "./globals.css";
import "./styles/board.css";
import "./styles/controls.css";
import "./styles/catalog.css";
import "./styles/entry.css";
import "./styles/finance.css";
import "./styles/management.css";
import "./styles/assistant.css";
import "./styles/layout.css";
import "./design-system.css";
import "./responsive.css";
import "./workspace.css";
import "./work-record-motion.css";
import "./interaction-motion.css";
import { StandaloneToolbar } from "./workspace-menu";
import { WorkRecordFeedbackProvider } from "./work-record-feedback";
import { DecisionProvider } from "./decision-dialog";
import { DEFAULT_LOCALE, isAppLocale, LOCALE_COOKIE } from "../lib/locale";
import { LanguageProvider } from "./language-provider";
import { NetworkStatus } from "./network-status";
import { ScrollBoundaryGuard } from "./scroll-boundary-guard";
import { isPortfolioDemo } from "../lib/demo-mode";
import { DemoBanner } from "./demo-banner";

export const metadata: Metadata = {
  title: "Massage note",
  description: "按摩店记工与财务管理系统 / Massage work-record and finance management",
  applicationName: "Massage note",
  icons: {
    icon: [
      { url: `${process.env.NEXT_PUBLIC_APP_BASE_PATH ?? ""}/app-icon.svg`, type: "image/svg+xml" },
    ],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#f3f6f8",
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const buildLocale = isPortfolioDemo ? "en-US" : process.env.MASSAGE_NOTE_STATIC_LOCALE;
  const savedLocale = buildLocale ?? (await cookies()).get(LOCALE_COOKIE)?.value;
  const initialLocale = isAppLocale(savedLocale) ? savedLocale : DEFAULT_LOCALE;
  return (
    <html lang={initialLocale} suppressHydrationWarning={isPortfolioDemo}>
      <body>
        <LanguageProvider initialLocale={initialLocale}>
          <DecisionProvider>
            {isPortfolioDemo && <DemoBanner />}
            <StandaloneToolbar />
            <NetworkStatus />
            <ScrollBoundaryGuard />
            <WorkRecordFeedbackProvider>{children}</WorkRecordFeedbackProvider>
          </DecisionProvider>
        </LanguageProvider>
      </body>
    </html>
  );
}
