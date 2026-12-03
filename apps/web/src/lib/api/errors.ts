import { ApiError } from "./client";

const resourceNames = {
  ticket: "รายละเอียดเรื่อง",
  report: "รายงาน",
  feed: "รายการปัญหา",
  profile: "โปรไฟล์",
  department: "รายการงานของหน่วยงาน",
  analytics: "ข้อมูลสถิติ",
  filters: "ข้อมูลตัวกรอง",
};

export type LoadErrorResource = keyof typeof resourceNames;

const errorStatuses: Partial<Record<string, number>> = {
  INTERNAL_ERROR: 500,
  SERVICE_UNAVAILABLE: 503,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  ADMIN_NON_OPERATIONAL: 403,
  SEPARATION_OF_DUTIES_VIOLATION: 403,
};

export function loadErrorMessage(error: unknown, resource: LoadErrorResource) {
  const name = resourceNames[resource];
  const fallback = `ไม่สามารถโหลด${name}ได้`;
  if (error instanceof ApiError) {
    const status = [500, 502, 503, 504, 401, 403].includes(error.status)
      ? error.status
      : errorStatuses[error.code];
    switch (status) {
      case 500:
      case 502:
      case 503:
      case 504:
        return `${fallback} เนื่องจากระบบไม่พร้อมใช้งานชั่วคราว กรุณารอสักครู่แล้วลองอีกครั้ง`;
      case 401:
        return `${fallback} เซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง`;
      case 403:
        return `คุณไม่มีสิทธิ์เข้าถึง${name}`;
    }
  }
  return `${fallback} กรุณาลองอีกครั้ง`;
}
