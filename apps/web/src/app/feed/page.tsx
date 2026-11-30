import { Suspense } from "react";
import PublicFeedScreen from "@/features/public-feed/screens/PublicFeedScreen";
import { ReportLoading } from "@/features/reports/components/ReporterAccess";

export default function Page() {
  return (
    <Suspense fallback={<ReportLoading />}>
      <PublicFeedScreen />
    </Suspense>
  );
}
