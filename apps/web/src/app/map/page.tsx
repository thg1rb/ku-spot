import { Suspense } from "react";
import CampusMapScreen from "@/features/map/screens/CampusMapScreen";
import { ReportLoading } from "@/features/reports/components/ReporterAccess";

export default function Page() {
  return (
    <Suspense fallback={<ReportLoading />}>
      <CampusMapScreen />
    </Suspense>
  );
}
