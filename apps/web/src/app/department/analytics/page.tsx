import { IBM_Plex_Mono, IBM_Plex_Sans_Thai } from "next/font/google";
import Screen from "@/features/department/screens/DepartmentAnalyticsScreen";

const thai = IBM_Plex_Sans_Thai({
  subsets: ["thai", "latin"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
});

const mono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  display: "swap",
  variable: "--font-ibm-plex-mono",
});

export default function DepartmentAnalyticsPage() {
  return (
    <div
      className={`${thai.className} ${mono.variable} [--campus-font-mono:var(--font-ibm-plex-mono),monospace]`}
    >
      <Screen />
    </div>
  );
}
