// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { LiveSessionProvider } from "@/features/auth/LiveSession";
import CampusMapScreen from "@/features/map/screens/CampusMapScreen";
import PublicFeedScreen from "@/features/public-feed/screens/PublicFeedScreen";
import PublicProfileScreen from "@/features/public-feed/screens/PublicProfileScreen";
import CreateReportScreen from "@/features/reports/screens/CreateReportScreen";
import PublicReportDetailScreen from "@/features/reports/screens/PublicReportDetailScreen";
import TicketDetailScreen from "@/features/tickets/screens/TicketDetailScreen";
import type { PublicReport, PublicTicket } from "@/lib/api/publicTickets";

const navigation = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), query: "" }));
vi.mock("next/navigation", () => ({
  useRouter: () => navigation,
  useSearchParams: () => new URLSearchParams(navigation.query),
}));
vi.mock("@/lib/store/PrototypeStore", () => ({
  usePrototype: () => ({ state: null, user: null, demoAvailable: false }),
}));
vi.mock("@/features/map", () => ({
  CampusMapPicker: () => null,
  CampusMap: ({
    pins = [],
    onSelect,
  }: {
    pins?: { id: string; label: string }[];
    onSelect?: (id: string) => void;
  }) =>
    pins.map((pin) => (
      <button key={pin.id} onClick={() => onSelect?.(pin.id)}>
        Marker: {pin.label}
      </button>
    )),
}));

const stamp = "2026-11-29T08:00:00Z";
const location = {
  locationId: null,
  locationName: "Campus Gate",
  lat: 13.85,
  lng: 100.56,
  detailNote: null,
};
const image = {
  id: "image",
  fileName: "photo.png",
  previewUrl: "/api/v1/media/activity-images/image",
  mimeType: "image/png" as const,
  sizeBytes: 20,
  sortOrder: 0,
};
const report: PublicReport = {
  id: "report",
  reportNumber: "RPT-2026-00001",
  ticketNumber: "TKT-2026-00001",
  title: "Broken lamp",
  aiGeneratedTitle: null,
  description: "No lighting",
  location,
  locationName: location.locationName,
  reporterUsername: "new_name",
  submittedAt: stamp,
  thumbnailUrl: null,
  images: [],
};
const ticket: PublicTicket = {
  id: "ticket-id",
  ticketNumber: report.ticketNumber,
  title: "Gate lighting",
  summary: "Lighting issue",
  status: "IN_PROGRESS",
  severity: "HIGH",
  categoryId: "cat",
  categoryName: "Electrical",
  location,
  departments: [],
  reportCount: 1,
  affectedCount: 0,
  thumbnailUrl: null,
  confirmedAt: stamp,
  resolvedAt: null,
  resolutionSummary: null,
  category: { id: "cat", name: "Electrical" },
  reports: [report],
  viewerHasMarkedAffected: false,
  viewerCanManageAsReviewer: false,
  viewerCanOperateAsDepartment: false,
  feedbackAggregate: null,
  publicActivities: [
    {
      id: "event",
      actorRole: "DEPARTMENT_STAFF",
      departmentId: "dept",
      departmentName: "Repairs",
      type: "DEPARTMENT_ACTION",
      oldStatus: "IN_PROGRESS",
      newStatus: "IN_PROGRESS",
      summary: "Inspected gate",
      createdAt: stamp,
      evidenceImages: [image],
    },
  ],
};
const pagination = { page: 1, pageSize: 25, totalItems: 1, totalPages: 1 };
const publicPath = "/api/v1/public";
const ticketURL = publicPath + "/tickets/" + ticket.ticketNumber;
function fetchWith(handler: (path: string, options: RequestInit) => Response, auth = false) {
  const fetch = vi.fn(async (path: string, options: RequestInit) => {
    if (path === "/api/v1/me")
      return auth
        ? Response.json({ id: "viewer", username: "viewer", roles: ["REPORTER"], isActive: true })
        : new Response(null, { status: 401 });
    if (path === publicPath + "/master-data")
      return Response.json({ categories: [], departments: [], locations: [] });
    return handler(path, options);
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}
function open(node: ReactNode) {
  return render(<LiveSessionProvider>{node}</LiveSessionProvider>);
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  navigation.query = "";
});

it("shows the guest Feed, carries filters to the Map, and navigates from a live marker", async () => {
  const fetch = fetchWith((path) =>
    Response.json({
      items: path.includes("/map") ? [{ ...ticket, ...location }] : [ticket],
      pagination,
    }),
  );
  const feed = open(<PublicFeedScreen />);
  await screen.findByRole("link", { name: ticket.title });
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Campus Gate" } });
  await waitFor(() =>
    expect(fetch.mock.calls.some(([path]) => path.includes("q=Campus+Gate"))).toBe(true),
  );
  const map = screen.getByRole("link", { name: "แผนที่ปัญหา" }).getAttribute("href");
  navigation.query = map?.split("?")[1] ?? "";
  feed.unmount();
  open(<CampusMapScreen />);
  fireEvent.click(await screen.findByRole("button", { name: "Marker: Gate lighting" }));
  expect(navigation.push).toHaveBeenCalledWith("/tickets/" + ticket.ticketNumber);
  const mapURL = fetch.mock.calls.find(([path]) =>
    path.startsWith(publicPath + "/tickets/map"),
  )?.[0];
  expect(mapURL).toContain("q=Campus+Gate");
  expect(mapURL).not.toContain("pageSize");
});

it("renders guest ticket evidence, confirmed report details, and the current public profile", async () => {
  fetchWith((path) => {
    if (path === ticketURL) return Response.json(ticket);
    if (path.includes("/reports/")) return Response.json(report);
    return Response.json({
      username: report.reporterUsername,
      items: [report],
      pagination,
      confirmedReportCount: 1,
    });
  });
  const detail = open(<TicketDetailScreen ticketNumber={ticket.ticketNumber} />);
  await screen.findByText("Inspected gate");
  const evidence = screen
    .getAllByRole("img")
    .find((item) => item.getAttribute("src") === image.previewUrl);
  expect(evidence).toBeTruthy();
  expect(screen.getByRole("link", { name: /ฉันได้รับผลกระทบ/ }).getAttribute("href")).toMatch(
    /^\/login\?/,
  );
  detail.unmount();
  const detailReport = open(<PublicReportDetailScreen reportNumber={report.reportNumber} />);
  expect((await screen.findByRole("link", { name: "@new_name" })).getAttribute("href")).toBe(
    "/u/new_name",
  );
  detailReport.unmount();
  open(<PublicProfileScreen username="NEW_NAME" />);
  await screen.findByRole("heading", { name: "@new_name" });
  expect(screen.getByRole("link", { name: "Broken lamp" }).getAttribute("href")).toBe(
    "/reports/" + report.reportNumber,
  );
});

it("uses the server count when a signed-in viewer marks and unmarks the Ticket", async () => {
  fetchWith((path, options) => {
    if (path === ticketURL) return Response.json(ticket);
    const marked = options.method === "PUT";
    return Response.json({ ticketId: ticket.id, marked, affectedCount: marked ? 2 : 1 });
  }, true);
  open(<TicketDetailScreen ticketNumber={ticket.ticketNumber} />);
  fireEvent.click(await screen.findByRole("button", { name: /ฉันได้รับผลกระทบ/ }));
  fireEvent.click(await screen.findByRole("button", { name: /ยกเลิกการระบุว่าได้รับผลกระทบ.*2/ }));
  await screen.findByRole("button", { name: /ฉันได้รับผลกระทบ.*1/ });
});

it("submits the resolved live Ticket UUID as an advisory target", async () => {
  const fetch = fetchWith((path) => {
    if (path === ticketURL) return Response.json(ticket);
    if (path === "/api/v1/media/report-images")
      return Response.json({ ...image, imageId: image.id });
    return Response.json({ id: report.id, reportNumber: report.reportNumber });
  }, true);
  open(<CreateReportScreen targetId={ticket.ticketNumber} />);
  await screen.findByText(new RegExp(ticket.ticketNumber));
  fireEvent.change(screen.getByLabelText("หัวข้อรายงาน"), {
    target: { value: "Another broken lamp" },
  });
  fireEvent.change(screen.getByLabelText("รายละเอียดปัญหา"), {
    target: { value: "Two replacements needed at the gate." },
  });
  fireEvent.change(screen.getByLabelText("รูปภาพประกอบ"), {
    target: { files: [new File(["photo"], "photo.png", { type: "image/png" })] },
  });
  await screen.findByAltText("photo.png");
  fireEvent.click(screen.getByRole("button", { name: "ส่งรายงาน" }));
  await waitFor(() => {
    const request = fetch.mock.calls.find(([path]) => path === "/api/v1/reports");
    expect(request).toBeDefined();
    expect(JSON.parse(request?.[1].body as string)).toMatchObject({
      requestedTargetTicketId: ticket.id,
      locationName: location.locationName,
      imageIds: [image.id],
    });
  });
});
