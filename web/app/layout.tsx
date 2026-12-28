import type { Metadata } from "next";
import { PreferencesProvider } from "@/components/Preferences";
import "./globals.css";

const PREFS_BOOT = `(function(){try{var root=document.documentElement;root.dataset.theme="dark";root.dataset.locale="en";root.lang="en";}catch(e){}})();`;

export const viewport={width:"device-width",initialScale:1,viewportFit:"cover"};

export const metadata: Metadata = {
  title: "Fleet Dispatch",
  description: "Live Pune dispatch console for drivers, orders, and assignments.",
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "48x48" },
      { url: "/favicon.svg", type: "image/svg+xml" },
      { url: "/favicon-96x96.png", sizes: "96x96", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png" }],
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="dark" data-locale="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: PREFS_BOOT }} />
      </head>
      <body suppressHydrationWarning>
        <PreferencesProvider>{children}</PreferencesProvider>
      </body>
    </html>
  );
}
