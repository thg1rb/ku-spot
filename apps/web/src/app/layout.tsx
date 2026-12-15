import type { Metadata } from "next";
import { Noto_Sans_Thai } from "next/font/google";
import { LiveSessionProvider } from "@/features/auth/LiveSession";
import { CampusOnboarding } from "@/features/auth/components/CampusPreference";
import { AppShell } from "@/components/shared/AppShell";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { platformName, platformTagline } from "@/lib/brand";
import "./globals.css";

const notoSansThai = Noto_Sans_Thai({
  subsets: ["thai", "latin"],
  variable: "--font-noto-sans-thai",
  display: "swap",
  weight: ["400", "500", "600", "700"],
});

export const metadata: Metadata = {
  robots: { index: false, follow: false },
  title: `${platformName} | มหาวิทยาลัยเกษตรศาสตร์`,
  description: `${platformName} — ${platformTagline} สำหรับมหาวิทยาลัยเกษตรศาสตร์`,
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="th" dir="ltr" className={notoSansThai.variable}>
      <body>
        <LiveSessionProvider>
          <TooltipProvider>
            <CampusOnboarding>
              <AppShell>{children}</AppShell>
            </CampusOnboarding>
            <Toaster />
          </TooltipProvider>
        </LiveSessionProvider>
      </body>
    </html>
  );
}
