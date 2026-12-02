import Screen from "@/features/reviewer/screens/ReviewerMergeScreen";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ source?: string; target?: string }>;
}) {
  const { source, target } = await searchParams;
  return (
    <Screen
      initialSource={typeof source === "string" ? source : undefined}
      initialTarget={typeof target === "string" ? target : undefined}
    />
  );
}
