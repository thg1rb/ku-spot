import { BackButton } from "@/components/shared/BackButton";
import { PageFrame } from "@/components/shared/Controls";
import { EmptyState } from "@/components/shared/EmptyState";
import Screen from "@/features/tickets/screens/TicketDetailScreen";

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ ticketNumber: string }>;
  searchParams: Promise<{ view?: string | string[] }>;
}) {
  const [{ ticketNumber }, { view }] = await Promise.all([params, searchParams]);
  if (view === "live") {
    return (
      <PageFrame>
        <BackButton href="/my-reports" label="กลับรายงานของฉัน" />
        <EmptyState title="รายละเอียดเรื่องนี้ยังไม่เปิดให้ดูในหน้าสาธารณะ">
          <p translate="no">{ticketNumber}</p>
        </EmptyState>
      </PageFrame>
    );
  }
  return <Screen ticketNumber={ticketNumber} />;
}
