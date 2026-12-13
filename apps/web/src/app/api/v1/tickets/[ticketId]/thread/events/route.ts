import { proxyAPI } from "@/lib/api/proxy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: RouteContext<"/api/v1/tickets/[ticketId]/thread/events">,
) {
  const { ticketId } = await context.params;
  return proxyAPI(request, ["tickets", ticketId, "thread", "events"], true);
}
