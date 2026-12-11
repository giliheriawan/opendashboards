import type { Metadata } from "next";
import localFont from "next/font/local";

import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { SITE_URL } from "@/lib/site";

import "./globals.css";

const inter = localFont({
  src: [
    { path: "./(marketing)/fonts/InterDisplay-Regular.woff2", weight: "400" },
    { path: "./(marketing)/fonts/InterDisplay-Medium.woff2", weight: "500" },
    { path: "./(marketing)/fonts/InterDisplay-SemiBold.woff2", weight: "600" },
  ],
  variable: "--font-app-sans",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: "OpenDashboards", template: "%s · OpenDashboards" },
  description:
    "Connect PostHog or Postgres and describe what you want to see. OpenDashboards builds live dashboards from your data, and you refine them by chatting.",
  applicationName: "OpenDashboards",
  openGraph: { type: "website", siteName: "OpenDashboards" },
  twitter: { card: "summary_large_image" },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${inter.variable} h-full antialiased`}>
      <body className="h-full">
        <TooltipProvider>{children}</TooltipProvider>
        <Toaster theme="light" position="bottom-right" />
      </body>
    </html>
  );
}
