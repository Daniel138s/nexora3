import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Providers } from "./providers";
import "./globals.css";
import "./product-refresh-v12.css";
import "./product-refresh-v13.css";
import "./product-refresh-v14.css";
import "./product-refresh-v15.css";
import "./product-refresh-v16.css";
import "./product-refresh-v17.css";
import "./product-refresh-v18.css";
import "./product-refresh-v19.css";
import "./product-refresh-v20.css";
import "./product-refresh-v21.css";
import "./product-refresh-v22.css";
import "./product-refresh-v23.css";
import "./chat-motion.css";
import "./product-refresh-v24.css";
import "./product-refresh-v25.css";

export const metadata: Metadata = {
  title: { default: "NEXORA", template: "%s · NEXORA" },
  description: "Turn big goals into a realistic plan, then follow it through.",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#f7f7f9" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" dir="ltr" data-scroll-behavior="smooth" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=Vazirmatn:wght@100..900&display=swap" rel="stylesheet" />
        <script
          dangerouslySetInnerHTML={{
            __html: `try { const locale = localStorage.getItem("nexora-locale-v18") || "en"; document.documentElement.lang = locale; document.documentElement.dir = locale === "fa" ? "rtl" : "ltr"; document.documentElement.dataset.locale = locale; const mode = localStorage.getItem("nexora-theme-mode-v18") || "light"; const dark = mode === "dark" || (mode === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches); document.documentElement.dataset.theme = dark ? "dark" : "light"; document.documentElement.dataset.themeMode = mode; document.documentElement.style.colorScheme = dark ? "dark" : "light"; } catch { document.documentElement.dataset.theme = "light"; }`,
          }}
        />
      </head>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
