import { apiFetch } from "./client";

const imagePath = "/media/report-images";

export type StagedReportImage = {
  imageId: string;
  fileName: string;
  mimeType: "image/png" | "image/jpeg";
  sizeBytes: number;
  previewUrl: string;
  expiresAt: string;
};

export function uploadReportImage(file: File, signal?: AbortSignal): Promise<StagedReportImage> {
  const body = new FormData();
  body.append("file", file);
  return apiFetch<StagedReportImage>(imagePath, { method: "POST", body, signal });
}

export function reportImagePreviewUrl(imageId: string): string {
  return "/api/v1" + imagePath + "/" + encodeURIComponent(imageId);
}

export function uploadActivityImage(file: File, signal?: AbortSignal): Promise<StagedReportImage> {
  const body = new FormData();
  body.append("file", file);
  return apiFetch("/media/activity-images", { method: "POST", body, signal });
}

export function activityImagePreviewUrl(imageId: string): string {
  return "/api/v1/media/activity-images/" + encodeURIComponent(imageId);
}

export function uploadThreadImage(ticketId: string, file: File, signal?: AbortSignal) {
  const body = new FormData();
  body.append("file", file);
  return apiFetch<StagedReportImage>(`/tickets/${encodeURIComponent(ticketId)}/thread/images`, {
    method: "POST",
    body,
    signal,
  });
}
