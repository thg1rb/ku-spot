// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { bangkhen, sriracha } from "./campus-fixtures";
import { selectOption } from "./select-option";
import type { ReactNode } from "react";
import { LiveSessionProvider } from "@/features/auth/LiveSession";
import CampusMapScreen from "@/features/map/screens/CampusMapScreen";
import PublicFeedScreen from "@/features/public-feed/screens/PublicFeedScreen";
import PublicProfileScreen from "@/features/public-feed/screens/PublicProfileScreen";
import CreateReportScreen from "@/features/reports/screens/CreateReportScreen";
import PublicReportDetailScreen from "@/features/reports/screens/PublicReportDetailScreen";
import TicketDetailScreen from "@/features/tickets/screens/TicketDetailScreen";
import { multiIncompletePinPalette, ticketPinPalettes } from "@/features/map/mapMarkers";
import type { PublicReport, PublicTicket } from "@/lib/api/publicTickets";
import type { Role } from "@/types/domain";

const notices = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock("sonner", () => ({ toast: notices }));

const navigation = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), query: "" }));
vi.mock("next/navigation", () => ({
  useRouter: () => navigation,
  useSearchParams: () => new URLSearchParams(navigation.query),
}));
vi.mock("@/features/map", () => ({
  CampusMapPicker: () => null,
  CampusMap: ({
    pins = [],
    onSelect,
  }: {
    pins?: { id: string; label: string; color?: string; count?: number }[];
    onSelect?: (id: string) => void;
  }) =>
    pins.map((pin) => (
      <button
        key={pin.id}
        data-color={pin.color}
        data-count={pin.count}
        onClick={() => onSelect?.(pin.id)}
      >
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
  viewerCanSubmitFeedback: false,
  viewerFeedback: null,
  publicActivities: [
    {
      id: "ticket-update",
      actorRole: "REVIEWER",
      departmentId: null,
      departmentName: null,
      type: "TICKET_UPDATED",
      oldStatus: null,
      newStatus: null,
      summary: "อัปเดตข้อมูลเรื่อง (หมวดหมู่ปัญหา)",
      createdAt: stamp,
      evidenceImages: [],
    },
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
const publicPath = "/api/v1/campus";
const ticketURL = publicPath + "/tickets/" + ticket.ticketNumber;
function fetchWith(
  handler: (path: string, options: RequestInit) => Response,
  auth: boolean | (() => boolean) = false,
  campuses?: import("@/types/domain").Campus[],
  roles: Role[] = ["REPORTER"],
) {
  const fetch = vi.fn(async (path: string, options: RequestInit) => {
    if (path === "/api/v1/me")
      return (function signedInResponse() {
        if (typeof auth === "function" ? auth() : auth)
          return Response.json({
            id: "viewer",
            username: "viewer",
            roles,
            isActive: true,
            campusId: campuses?.[0]?.id,
          });
        return new Response(null, { status: 401 });
      })();
    if (path === publicPath + "/master-data")
      return Response.json({ campuses, categories: [], departments: [], locations: [] });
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

it("renders feed loading skeleton and full ticket card metadata on /feed", async () => {
  const pending = Promise.withResolvers<Response>();
  fetchWith(() => pending.promise as unknown as Response, true);
  open(<PublicFeedScreen />);
  expect(screen.getByRole("heading", { name: "รายการปัญหาในมหาวิทยาลัย" })).toBeTruthy();
  expect(screen.getByText("มหาวิทยาลัยเกษตรศาสตร์")).toBeTruthy();
  expect((await screen.findByRole("link", { name: /แจ้งปัญหา/ })).getAttribute("href")).toBe(
    "/reports/new",
  );
  expect(screen.getByRole("status").textContent).toContain("กำลังโหลดรายการปัญหา");
  pending.resolve(Response.json({ items: [ticket], pagination }));
  const cardLink = await screen.findByRole("link", { name: ticket.title });
  expect(cardLink.closest(".xl\\:grid-cols-5")).toBeTruthy();
  expect(screen.getByText(ticket.ticketNumber)).toBeTruthy();
  expect(screen.getByText(ticket.categoryName)).toBeTruthy();
  expect(screen.getByText(location.locationName)).toBeTruthy();
  expect(screen.getByText(/1 รายงาน · 0 ผู้ได้รับผลกระทบ/)).toBeTruthy();
});

const bangkhenTicket = { ...ticket, campusId: bangkhen.id };

function fetchMap(handler: Parameters<typeof fetchWith>[0]) {
  return fetchWith(handler, false, [bangkhen]);
}

it("carries the current search and filters between the Feed and Map headers", async () => {
  const activeFilters = {
    campusId: bangkhen.id,
    status: "IN_PROGRESS,RESOLVED",
    severity: "HIGH",
    dateFrom: "2026-11-01",
    dateTo: "2026-11-30",
  };
  const expectedParams = { ...activeFilters, q: "Campus Gate" };
  navigation.query = new URLSearchParams(activeFilters).toString();
  const mapThumb = "/api/v1/media/report-images/map-cover";
  const secondMarker = {
    ...bangkhenTicket,
    ...location,
    id: "ticket-id-2",
    ticketNumber: "TKT-2026-00002",
    title: "Bench broken",
    status: "RESOLVED" as const,
    lat: 13.851,
    lng: 100.561,
    thumbnailUrl: null,
  };
  const fetch = fetchWith(
    (path) =>
      Response.json(
        path.includes("/map")
          ? {
              items: [{ ...bangkhenTicket, ...location, thumbnailUrl: mapThumb }, secondMarker],
              totalItems: 2,
              truncated: false,
            }
          : { items: [ticket], pagination },
      ),
    true,
    [bangkhen],
  );
  const feed = open(<PublicFeedScreen />);
  await screen.findByRole("link", { name: ticket.title });
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "  Campus Gate  " } });
  const toMap = within(screen.getByRole("banner"))
    .getByRole("link", { name: "แผนที่ปัญหา" })
    .getAttribute("href")!;
  const [mapPath, mapQuery] = toMap.split("?");
  expect(mapPath).toBe("/map");
  expect(mapQuery).toContain("q=Campus+Gate");
  expect(Object.fromEntries(new URLSearchParams(mapQuery))).toEqual(expectedParams);
  await waitFor(() =>
    expect(fetch.mock.calls.some(([path]) => path.includes("q=Campus+Gate"))).toBe(true),
  );
  feed.unmount();
  navigation.query = mapQuery;
  open(<CampusMapScreen />);
  const firstPin = await screen.findByRole("button", { name: "Marker: Gate lighting" });
  const mapHeader = within(screen.getByRole("banner"));
  expect(mapHeader.getByRole("link", { name: "รายการปัญหา" }).getAttribute("href")).toBe(
    `/feed?${mapQuery}`,
  );
  expect(mapHeader.getByRole("link", { name: "แจ้งปัญหา" }).getAttribute("href")).toBe(
    "/reports/new",
  );
  expect(firstPin.getAttribute("data-color")).toBe(ticketPinPalettes.IN_PROGRESS.color);
  fireEvent.click(firstPin);
  const preview = within(await screen.findByRole("region", { name: ticket.title }));
  expect(preview.getByRole("img", { name: `ภาพประกอบ ${ticket.title}` }).getAttribute("src")).toBe(
    mapThumb,
  );
  expect(preview.getByText(ticket.ticketNumber)).toBeTruthy();
  expect(preview.getByText(ticket.categoryName)).toBeTruthy();
  expect(preview.getByText(location.locationName)).toBeTruthy();
  expect(preview.getByText(/1 รายงาน/)).toBeTruthy();
  expect(preview.getByRole("link", { name: "ดูรายละเอียดเรื่อง" }).getAttribute("href")).toBe(
    "/tickets/" + ticket.ticketNumber,
  );
  const secondPin = screen.getByRole("button", { name: "Marker: Bench broken" });
  expect(secondPin.getAttribute("data-color")).toBe(ticketPinPalettes.RESOLVED.color);
  fireEvent.click(secondPin);
  const fallbackPreview = within(await screen.findByRole("region", { name: secondMarker.title }));
  expect(fallbackPreview.queryByRole("img")).toBeNull();
  expect(navigation.push).not.toHaveBeenCalled();
  const mapURL = fetch.mock.calls.find(([path]) =>
    path.startsWith(publicPath + "/tickets/map"),
  )?.[0];
  expect(mapURL).toBe(`${publicPath}/tickets/map?${mapQuery}`);
  expect(screen.queryByText(/แสดงหมุดล่าสุด/)).toBeNull();
});

it.each<Role>(["ADMINISTRATOR", "CAMPUS_ADMINISTRATOR", "REVIEWER", "DEPARTMENT_STAFF"])(
  "allows %s to switch modes without a report submission link",
  async (role) => {
    fetchWith(() => Response.json({ items: [ticket], pagination }), true, [bangkhen], [role]);
    open(<PublicFeedScreen />);
    const header = within(screen.getByRole("banner"));
    await waitFor(() => expect(header.queryByRole("link", { name: "แจ้งปัญหา" })).toBeNull());
    expect(header.getByRole("link", { name: "แผนที่ปัญหา" }).getAttribute("href")).toMatch(/^\/map\?/);
  },
);

it("colors multi-ticket location pins by shared status, green when all resolved, and yellow when mixed", async () => {
  fetchMap(() =>
    Response.json({
      items: [
        {
          ...bangkhenTicket,
          ...location,
          id: "t1",
          ticketNumber: "TKT-2026-00010",
          title: "Mixed 1",
          status: "RESOLVED",
          thumbnailUrl: "/api/v1/media/report-images/img-1",
        },
        {
          ...bangkhenTicket,
          ...location,
          id: "t2",
          ticketNumber: "TKT-2026-00011",
          title: "Mixed 2",
          status: "CONFIRMED",
          thumbnailUrl: "/api/v1/media/report-images/img-2",
        },
        {
          ...bangkhenTicket,
          ...location,
          id: "t3",
          ticketNumber: "TKT-2026-00012",
          title: "Done 1",
          locationName: "Library",
          lat: 13.852,
          lng: 100.562,
          status: "RESOLVED",
          thumbnailUrl: null,
        },
        {
          ...bangkhenTicket,
          ...location,
          id: "t4",
          ticketNumber: "TKT-2026-00013",
          title: "Done 2",
          locationName: "Library",
          lat: 13.852,
          lng: 100.562,
          status: "RESOLVED",
          thumbnailUrl: null,
        },
        {
          ...bangkhenTicket,
          ...location,
          id: "t5",
          ticketNumber: "TKT-2026-00014",
          title: "Confirmed 1",
          locationName: "Canteen",
          lat: 13.853,
          lng: 100.563,
          status: "CONFIRMED",
          thumbnailUrl: null,
        },
        {
          ...bangkhenTicket,
          ...location,
          id: "t6",
          ticketNumber: "TKT-2026-00015",
          title: "Confirmed 2",
          locationName: "Canteen",
          lat: 13.853,
          lng: 100.563,
          status: "CONFIRMED",
          thumbnailUrl: null,
        },
      ],
      totalItems: 6,
      truncated: false,
    }),
  );
  open(<CampusMapScreen />);
  const legend = within(await screen.findByRole("list", { name: "คำอธิบายสีหมุดบนแผนที่" }));
  expect(legend.getByText("ยืนยันแล้ว")).toBeTruthy();
  expect(legend.getByText("กำลังดำเนินการ")).toBeTruthy();
  expect(legend.getByText("แก้ไขเสร็จแล้ว (ทั้งหมด)")).toBeTruthy();
  expect(legend.queryByText("รอข้อมูลเพิ่มเติม")).toBeNull();
  const mixedPin = screen.getByRole("button", { name: "Marker: Campus Gate (2 เรื่อง)" });
  const resolvedPin = screen.getByRole("button", { name: "Marker: Library (2 เรื่อง)" });
  const confirmedPin = screen.getByRole("button", { name: "Marker: Canteen (2 เรื่อง)" });
  expect(mixedPin.getAttribute("data-color")).toBe(multiIncompletePinPalette.color);
  expect(resolvedPin.getAttribute("data-color")).toBe(ticketPinPalettes.RESOLVED.color);
  expect(confirmedPin.getAttribute("data-color")).toBe(ticketPinPalettes.CONFIRMED.color);
  fireEvent.click(mixedPin);
  const groupRegion = within(await screen.findByRole("region", { name: /Campus Gate/ }));
  expect(groupRegion.getByRole("img", { name: "ภาพประกอบ Mixed 1" }).getAttribute("src")).toBe(
    "/api/v1/media/report-images/img-1",
  );
  expect(groupRegion.getByRole("img", { name: "ภาพประกอบ Mixed 2" }).getAttribute("src")).toBe(
    "/api/v1/media/report-images/img-2",
  );
});

it("shows a truncation notice on the map when results exceed the 500-marker cap", async () => {
  fetchMap(() =>
    Response.json({
      items: [{ ...bangkhenTicket, ...location }],
      totalItems: 501,
      truncated: true,
    }),
  );
  open(<CampusMapScreen />);
  await screen.findByText(/แสดงหมุดล่าสุด 1 จากทั้งหมด 501 เรื่อง/);
  expect(screen.getByText("(501)")).toBeTruthy();
});

it("renders campus ticket evidence, confirmed report details, and the current public profile", async () => {
  const pendingTicket = Promise.withResolvers<Response>();
  let holdTicket = true;
  fetchWith((path) => {
    if (path === ticketURL)
      return holdTicket ? (pendingTicket.promise as unknown as Response) : Response.json(ticket);
    if (path.includes("/reports/")) return Response.json(report);
    return Response.json({
      username: report.reporterUsername,
      items: [report],
      pagination,
      confirmedReportCount: 1,
    });
  });
  const detail = open(<TicketDetailScreen ticketNumber={ticket.ticketNumber} />);
  expect(screen.getByText("กำลังโหลดรายละเอียดเรื่อง…")).toBeTruthy();
  holdTicket = false;
  pendingTicket.resolve(Response.json(ticket));
  await screen.findByText("Inspected gate");
  expect(screen.queryByText("ความเสี่ยงด้านความปลอดภัย")).toBeNull();
  expect(screen.queryByText(/คะแนนความเสี่ยง/)).toBeNull();
  expect(screen.getByText("อัปเดตข้อมูลเรื่อง (หมวดหมู่ปัญหา)")).toBeTruthy();
  expect(screen.getByRole("heading", { name: ticket.title })).toBeTruthy();
  expect(screen.getByText(ticket.categoryName)).toBeTruthy();
  const evidence = screen
    .getAllByRole("img")
    .find((item) => item.getAttribute("src") === image.previewUrl);
  expect(evidence).toBeTruthy();
  expect(screen.getByRole("button", { name: /ฉันได้รับผลกระทบ/ })).toBeTruthy();
  detail.unmount();
  const pendingReport = Promise.withResolvers<Response>();
  let holdReport = true;
  fetchWith((path) => {
    if (path === ticketURL) return Response.json(ticket);
    if (path.includes("/reports/"))
      return holdReport ? (pendingReport.promise as unknown as Response) : Response.json(report);
    return Response.json({
      username: report.reporterUsername,
      items: [report],
      pagination,
      confirmedReportCount: 1,
    });
  });
  const detailReport = open(<PublicReportDetailScreen reportNumber={report.reportNumber} />);
  expect(screen.getByText("กำลังโหลดรายละเอียดรายงาน…")).toBeTruthy();
  holdReport = false;
  pendingReport.resolve(
    Response.json({ ...report, location: { ...report.location, detailNote: "หน้าลิฟต์" } }),
  );
  expect((await screen.findByRole("link", { name: "@new_name" })).getAttribute("href")).toBe(
    "/u/new_name",
  );
  expect(screen.getByRole("heading", { name: report.title })).toBeTruthy();
  expect(screen.getAllByText(report.reportNumber).length).toBeGreaterThanOrEqual(2);
  expect(screen.getByText(/หน้าลิฟต์/)).toBeTruthy();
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
  expect(await screen.findByRole("button", { name: /ฉันได้รับผลกระทบ.*1/ })).toHaveProperty(
    "disabled",
    false,
  );
});

it("defaults a targeted report to the ticket campus and clears the pin and hint on a switch", async () => {
  const home = {
    id: "bkn",
    code: "BKN",
    nameTh: "วิทยาเขตบางเขน",
    nameEn: "Bangkhen Campus",
    centerLat: 13.8476,
    centerLng: 100.5696,
    minLat: 13.839,
    maxLat: 13.858,
    minLng: 100.557,
    maxLng: 100.58,
    defaultZoom: 15,
    isActive: true,
  };
  const sriracha = {
    ...home,
    id: "src",
    code: "SRC",
    nameTh: "วิทยาเขตศรีราชา",
    nameEn: "Sriracha Campus",
    centerLat: 13.12089,
    centerLng: 100.9194,
    minLat: 13.1149,
    maxLat: 13.1261,
    minLng: 100.9172,
    maxLng: 100.9237,
  };
  const fetch = fetchWith(
    (path) => {
      if (path === ticketURL)
        return Response.json({
          ...ticket,
          campusId: sriracha.id,
          location: { ...ticket.location, lat: sriracha.centerLat, lng: sriracha.centerLng },
        });
      return Response.json({ id: report.id });
    },
    true,
    [home, sriracha],
  );
  open(<CreateReportScreen targetId={ticket.ticketNumber} />);
  const campus = await screen.findByRole<HTMLSelectElement>("combobox", { name: "วิทยาเขต" });
  expect(campus.value).toBe(sriracha.id);
  expect(screen.getByText(/หากบันทึกฉบับร่าง/)).toBeTruthy();
  fireEvent.change(campus, { target: { value: home.id } });
  expect(screen.queryByText(/หากบันทึกฉบับร่าง/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "บันทึกฉบับร่าง" }));
  await waitFor(() => {
    const request = fetch.mock.calls.find(([path]) => path === "/api/v1/reports/drafts");
    expect(JSON.parse(request?.[1].body as string)).toMatchObject({
      campusId: home.id,
      locationId: null,
      lat: null,
      lng: null,
    });
  });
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
  expect(screen.getByText(/หากบันทึกฉบับร่าง/)).toBeTruthy();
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

it.each([
  [409, "TICKET_IS_FINAL", /เรื่องนี้แก้ไขเสร็จแล้ว/],
  [401, "UNAUTHENTICATED", /เซสชันหมดอายุ/],
] as const)("recovers when marking affected returns %s", async (status, code, message) => {
  let failed = false;
  const fetch = fetchWith(
    (path) => {
      if (path.endsWith("/affected")) {
        failed = true;
        return Response.json(
          { error: { code, message: code, details: {}, requestId: "test" } },
          { status },
        );
      }
      return Response.json({
        ...ticket,
        status: failed && status === 409 ? "RESOLVED" : ticket.status,
      });
    },
    () => !failed || status !== 401,
  );
  open(<TicketDetailScreen ticketNumber={ticket.ticketNumber} />);
  fireEvent.click(await screen.findByRole("button", { name: /ฉันได้รับผลกระทบ/ }));
  await waitFor(() => expect(notices.error).toHaveBeenCalledWith(expect.stringMatching(message)));
  if (status === 409) {
    const button = await screen.findByRole<HTMLButtonElement>("button", { name: /ฉันได้รับผลกระทบ/ });
    expect(button.disabled).toBe(true);
    expect(fetch.mock.calls.filter(([path]) => path === ticketURL).length).toBeGreaterThan(1);
  } else {
    await waitFor(() =>
      expect(fetch.mock.calls.filter(([path]) => path === "/api/v1/me")).toHaveLength(2),
    );
  }
});

it("detaches a newly resolved target without losing entered fields or staged evidence", async () => {
  const submissions: unknown[] = [];
  fetchWith((path, options) => {
    if (path === ticketURL) return Response.json(ticket);
    if (path === "/api/v1/media/report-images")
      return Response.json({ ...image, imageId: image.id });
    submissions.push(JSON.parse(options.body as string));
    if (submissions.length === 1)
      return Response.json(
        {
          error: { code: "TICKET_IS_FINAL", message: "Resolved", details: {}, requestId: "test" },
        },
        { status: 409 },
      );
    return Response.json({ id: report.id, reportNumber: report.reportNumber });
  }, true);
  open(<CreateReportScreen targetId={ticket.ticketNumber} />);
  const title = "Another broken lamp";
  const description = "Two replacements needed at the gate.";
  fireEvent.change(await screen.findByLabelText("หัวข้อรายงาน"), { target: { value: title } });
  fireEvent.change(screen.getByLabelText("รายละเอียดปัญหา"), { target: { value: description } });
  fireEvent.change(screen.getByLabelText("รูปภาพประกอบ"), {
    target: { files: [new File(["photo"], "photo.png", { type: "image/png" })] },
  });
  await screen.findByAltText("photo.png");
  fireEvent.click(screen.getByRole("button", { name: "ส่งรายงาน" }));
  fireEvent.click(await screen.findByRole("button", { name: "ส่งเป็นรายงานใหม่" }));
  expect(screen.getByDisplayValue(title)).toBeTruthy();
  expect(screen.getByDisplayValue(description)).toBeTruthy();
  expect(screen.getByAltText("photo.png")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "ส่งรายงาน" }));
  await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/my-reports"));
  expect(submissions).toEqual([
    expect.objectContaining({
      requestedTargetTicketId: ticket.id,
      title,
      description,
      imageIds: [image.id],
    }),
    expect.objectContaining({
      requestedTargetTicketId: null,
      title,
      description,
      imageIds: [image.id],
      locationName: location.locationName,
    }),
  ]);
});

it("hides private thread controls and errors for an ineligible Reviewer", async () => {
  const denied = vi.fn(() =>
    Response.json(
      { error: { code: "THREAD_ACCESS_DENIED", message: "Thread access denied" } },
      { status: 403 },
    ),
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string) => {
      if (path === "/api/v1/me") {
        return Response.json({
          id: "reviewer",
          username: "reviewer",
          roles: ["REPORTER", "REVIEWER"],
          isActive: true,
        });
      }
      if (path === ticketURL) return Response.json({ ...ticket, status: "WAITING_INFORMATION" });
      if (path === "/api/v1/tickets/ticket-id/thread") return denied();
      return new Response(null, { status: 404 });
    }),
  );
  open(<TicketDetailScreen ticketNumber={ticket.ticketNumber} />);
  await waitFor(() => expect(denied).toHaveBeenCalledOnce());
  expect(screen.queryByRole("region", { name: "ช่องทางขอข้อมูลเพิ่มเติม" })).toBeNull();
  expect(screen.queryByText("ไม่สามารถโหลดบทสนทนาได้")).toBeNull();
});

it("scrolls to a thread email target after the private panel loads", async () => {
  window.history.replaceState(null, "", "/tickets/" + ticket.ticketNumber + "#thread");
  const scroll = vi.fn();
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: scroll,
  });
  try {
    fetchWith((path) => {
      if (path === ticketURL) return Response.json({ ...ticket, status: "WAITING_INFORMATION" });
      expect(path).toBe("/api/v1/tickets/ticket-id/thread");
      return Response.json({
        ticketStatus: "WAITING_INFORMATION",
        canView: true,
        canPost: true,
        messages: [],
      });
    }, true);
    open(<TicketDetailScreen ticketNumber={ticket.ticketNumber} />);
    const panel = await screen.findByRole("region", { name: "ช่องทางขอข้อมูลเพิ่มเติม" });
    expect(panel.closest("#thread")).toBeTruthy();
    await waitFor(() => expect(scroll.mock.contexts).toContain(panel.closest("#thread")));
  } finally {
    Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
    window.history.replaceState(null, "", "/");
  }
});

it("shows only satisfaction summaries for ineligible campus users on resolved ticket detail", async () => {
  const dimension = { satisfiedCount: 3, dissatisfiedCount: 1, satisfactionRate: 75 };
  fetchWith(() =>
    Response.json({
      ...ticket,
      status: "RESOLVED",
      resolvedAt: ticket.confirmedAt,
      resolutionSummary: "Replaced the gate light",
      feedbackAggregate: {
        count: 4,
        ...dimension,
        dimensions: {
          speed: dimension,
          quality: dimension,
          communication: dimension,
          overall: dimension,
        },
      },
    }),
  );
  open(<TicketDetailScreen ticketNumber={ticket.ticketNumber} />);
  expect(await screen.findByText("75% พอใจ")).toBeTruthy();
  expect(screen.getByRole("heading", { name: ticket.title })).toBeTruthy();
  expect(screen.getByText("Replaced the gate light")).toBeTruthy();
  expect(screen.getByText("พอใจ 3 จาก 4 ผู้ประเมิน")).toBeTruthy();
  expect(screen.queryByText("สาเหตุความไม่พอใจที่พบบ่อย")).toBeNull();
  expect(screen.queryByLabelText("ความคิดเห็นเพิ่มเติม (ถ้ามี)")).toBeNull();
});

it("recovers from a Ticket detail outage with retry and a feed link", async () => {
  let unavailable = true;
  fetchWith((path) => {
    if (path !== ticketURL) throw new Error(`Unexpected request ${path}`);
    return unavailable
      ? Response.json(
          {
            error: {
              code: "INTERNAL_ERROR",
              message: "private database error",
              requestId: "ticket-request-id",
            },
          },
          { status: 500 },
        )
      : Response.json(ticket);
  });
  open(<TicketDetailScreen ticketNumber={ticket.ticketNumber} />);
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("ไม่สามารถโหลดรายละเอียดเรื่องได้");
  expect(alert.textContent).toContain("ระบบไม่พร้อมใช้งานชั่วคราว");
  expect(alert.textContent).not.toMatch(/รายงาน|private database error/);
  expect(screen.getByText("ticket-request-id").tagName).toBe("CODE");
  expect(screen.getByRole("link", { name: "กลับรายการปัญหา" }).getAttribute("href")).toBe("/feed");
  unavailable = false;
  fireEvent.click(screen.getByRole("button", { name: "ลองอีกครั้ง" }));
  expect(await screen.findByRole("heading", { name: ticket.title })).toBeTruthy();
});

it("shows the Ticket not-found state with a feed link", async () => {
  fetchWith(() => new Response(null, { status: 404 }));
  open(<TicketDetailScreen ticketNumber={ticket.ticketNumber} />);
  expect(await screen.findByText("ไม่พบเรื่องที่ระบุ")).toBeTruthy();
  expect(screen.getByRole("link", { name: "กลับรายการปัญหา" }).getAttribute("href")).toBe("/feed");
  expect(screen.queryByRole("button", { name: "ลองอีกครั้ง" })).toBeNull();
});

it("hydrates URL filters and resets to the first page when the feed filters change", async () => {
  navigation.query = "severity=HIGH&status=RESOLVED,unknown";
  const fetch = fetchWith((path) => {
    const query = new URL(path, "http://localhost").searchParams;
    return Response.json({
      items: [ticket],
      pagination: { ...pagination, page: Number(query.get("page")), totalItems: 60, totalPages: 3 },
    });
  });
  open(<PublicFeedScreen />);
  await screen.findByRole("link", { name: ticket.title });
  const lastQuery = () => {
    const paths = fetch.mock.calls.map(([path]) => path);
    const latest = paths.findLast((path) => path.startsWith(publicPath + "/tickets?"));
    return new URL(latest ?? "/", "http://localhost").searchParams;
  };
  expect(lastQuery().get("status")).toBe("RESOLVED");
  expect(lastQuery().get("severity")).toBe("HIGH");
  expect(lastQuery().get("pageSize")).toBe("25");

  fireEvent.click(screen.getByRole("button", { name: "หน้าถัดไป" }));
  await waitFor(() => expect(lastQuery().get("page")).toBe("2"));
  fireEvent.click(
    screen
      .getAllByRole("button", { name: /ตัวกรอง/ })
      .find((control) => control.hasAttribute("aria-expanded"))!,
  );
  fireEvent.click(screen.getByRole("button", { name: "ล้างตัวกรอง" }));
  await waitFor(() => {
    expect(lastQuery().get("page")).toBe("1");
    expect(lastQuery().has("severity")).toBe(false);
    expect(lastQuery().get("status")).toBe("CONFIRMED,IN_PROGRESS,WAITING_INFORMATION");
  });
});

it.each([false, true])(
  "clears integrated campus filters while keeping Map scoped (map=%s)",
  async (map) => {
    const fetch = fetchWith(
      (path) =>
        Response.json(
          path.includes("/map")
            ? { items: [], totalItems: 0, truncated: false }
            : { items: [], pagination },
        ),
      false,
      [bangkhen, sriracha],
    );
    open(<PublicFeedScreen mode={map ? "map" : "feed"} />);
    const bar = within(screen.getByRole("region", { name: "ค้นหาและกรองรายการ" }));
    fireEvent.click(bar.getAllByRole("button", { name: "ตัวกรอง" })[0]);
    await selectOption(await bar.findByRole("combobox", { name: "วิทยาเขต" }), sriracha.nameTh);
    await waitFor(() => expect(fetch.mock.calls.at(-1)?.[0]).toContain("campusId=src"));
    fireEvent.click(bar.getByRole("button", { name: "ล้างตัวกรอง" }));
    expect(bar.getByRole("combobox", { name: "วิทยาเขต" }).textContent).toBe(
      map ? sriracha.nameTh : bangkhen.nameTh,
    );
    if (map) {
      expect(
        fetch.mock.calls
          .filter(([path]) => path.includes("/tickets/map"))
          .every(([path]) => path.includes("campusId=")),
      ).toBe(true);
    } else {
      await waitFor(() => expect(fetch.mock.calls.at(-1)?.[0]).toContain("campusId=bkn"));
    }
  },
);

it("scopes public profile reports with its integrated toolbar and omits private identity", async () => {
  const fetch = fetchWith(
    () =>
      Response.json({
        username: report.reporterUsername,
        items: [],
        pagination,
        confirmedReportCount: 0,
        realName: "Secret Real Name",
        email: "secret@ku.th",
        avatarUrl: "/secret-avatar.png",
        department: "Secret Department",
        studentId: "Private student ID",
      }),
    true,
    [bangkhen, sriracha],
  );
  const view = open(<PublicProfileScreen username={report.reporterUsername} />);
  expect(await screen.findByRole("heading", { name: "@new_name" })).toBeTruthy();
  expect(view.container.textContent).not.toMatch(/Secret|secret@|Private student ID/);
  expect(view.container.querySelector('img[src="/secret-avatar.png"]')).toBeNull();
  const bar = within(screen.getByRole("region", { name: "รายงานที่ยืนยันแล้ว" }));
  await selectOption(await bar.findByRole("combobox", { name: "วิทยาเขต" }), sriracha.nameTh);
  await waitFor(() => expect(fetch.mock.calls.at(-1)?.[0]).toContain("campusId=src"));
  fireEvent.click(await screen.findByRole("button", { name: "ล้างตัวกรอง" }));
  await waitFor(() => expect(fetch.mock.calls.at(-1)?.[0]).not.toContain("campusId"));
});
