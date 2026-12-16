import { type SeverityDetails } from "@/lib/domain/severity";
export type Role =
  "REPORTER" | "REVIEWER" | "DEPARTMENT_STAFF" | "CAMPUS_ADMINISTRATOR" | "ADMINISTRATOR";

export type ReportStatus = "DRAFT" | "PENDING_REVIEW" | "CONFIRMED" | "REJECTED" | "CANCELLED";

export type TicketStatus = "CONFIRMED" | "IN_PROGRESS" | "WAITING_INFORMATION" | "RESOLVED";

export type ActiveTicketStatus = "CONFIRMED" | "IN_PROGRESS" | "WAITING_INFORMATION";

export type Severity = "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";

export type AIAnalysisStatus = "PENDING" | "COMPLETED" | "FAILED";

export type AIMatchDecision = "MATCHED" | "NO_MATCH";

export type FeedbackDimensionKey = "speed" | "quality" | "communication" | "overall";
export type FeedbackVerdict = "SATISFIED" | "DISSATISFIED";
export type FeedbackOperationalDimensionKey = Exclude<FeedbackDimensionKey, "overall">;
type FeedbackSpeedReason = "SLOW_REVIEW" | "SLOW_START" | "SLOW_RESOLUTION" | "OTHER";
type FeedbackQualityReason =
  "NOT_FIXED" | "UNTIDY_OR_UNSAFE" | "WRONG_LOCATION_OR_SCOPE" | "RECURRING_ISSUE" | "OTHER";
type FeedbackCommunicationReason =
  | "LACK_OF_UPDATES"
  | "UNCLEAR_SUMMARY"
  | "INSUFFICIENT_EVIDENCE"
  | "UNCLEAR_THREAD_COMMUNICATION"
  | "OTHER";
export type FeedbackReasons = {
  speed: FeedbackSpeedReason[];
  quality: FeedbackQualityReason[];
  communication: FeedbackCommunicationReason[];
};
export type FeedbackReasonCode = FeedbackReasons[FeedbackOperationalDimensionKey][number];

type FeedbackDimensionAggregate = {
  satisfiedCount: number;
  dissatisfiedCount: number;
  satisfactionRate: number | null;
};
export type FeedbackAggregate = {
  count: number;
  satisfiedCount: number;
  satisfactionRate: number | null;
  dimensions: Record<FeedbackDimensionKey, FeedbackDimensionAggregate>;
};
export type DissatisfactionReasonCount = {
  [Key in FeedbackOperationalDimensionKey]: {
    dimension: Key;
    reasonCode: FeedbackReasons[Key][number];
    count: number;
  };
}[FeedbackOperationalDimensionKey];
export type AnalyticsSatisfaction = FeedbackAggregate & {
  dissatisfactionReasons: DissatisfactionReasonCount[];
};

type AuthProvider = "GOOGLE";

export interface User {
  id: string;
  authProvider: AuthProvider;
  readonly providerSubjectId: string; // Private, immutable OIDC sub
  username: string; // Unique, mutable public identity (BR-AUTH-005..008)
  realName: string; // Private Google name claim (BR-AUTH-010)
  email: string; // Private university email for Major Event Emails
  emailVerified: boolean;
  hostedDomain: "ku.th";
  avatarUrl: string | null; // Private Google picture claim (BR-AUTH-010)
  roles: Role[]; // If contains ADMINISTRATOR, length MUST be 1 (BR-ROLE-002)
  departmentId: string | null; // Max 1 department (BR-ROLE-003); null unless DEPARTMENT_STAFF
  departmentName?: string | null;
  reviewerCampusId?: string | null;
  isActive: boolean;
  createdAt: string; // ISO 8601
}

export interface Category {
  id: string;
  name: string; // Thai display name
  description: string;
  isActive: boolean; // Soft-disable only; historical Tickets keep reading it
}

export interface Department {
  campusId?: string;
  id: string;
  name: string;
  responsibilityScope: string;
  isActive: boolean;
}

export type CampusLocationType =
  "BUILDING" | "COMMON_AREA" | "ROAD" | "ACTIVITY_PLAZA" | "SERVICE_POINT" | "LANDMARK";

export interface Campus {
  id: string;
  code: string;
  nameTh: string;
  nameEn: string;
  centerLat: number;
  centerLng: number;
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
  defaultZoom: number;
  isActive: boolean;
}

export interface CampusLocation {
  campusId?: string;
  id: string;
  name: string;
  type: CampusLocationType;
  lat: number;
  lng: number;
  isActive: boolean;
}

export interface ReportImage {
  id: string;
  fileName: string;
  mimeType: "image/png" | "image/jpeg"; // .png, .jpg, .jpeg only (BR-RPT-005)
  sizeBytes: number; // <= 10 * 1024 * 1024 (BR-RPT-004)
  url: string; // API-provided image URL
  alt: string;
}

export interface ReportLocation {
  locationId: string | null; // Optional link to CampusLocation master
  locationName: string; // Human-readable name inside KU Bangkhen
  detailNote?: string; // Optional floor/room/landmark note
  lat: number; // Mandatory Map Point (BR-RPT-002)
  lng: number; // Mandatory Map Point (BR-RPT-002)
}

interface TicketCandidateDraft {
  suggestedTitle: string;
  suggestedSummary: string;
  suggestedCategoryId: string;
  suggestedSeverity: Severity;
  recommendedDepartmentIds: string[];
}

export interface AIAnalysisRun {
  id: string;
  reportId: string;
  reportVersion: number;
  status: AIAnalysisStatus;
  isOutdated: boolean; // Set true whenever PENDING_REVIEW is edited (BR-RPT-010)
  suggestedCategoryId: string | null;
  categoryConfidence: number | null; // Integer 0..100 (%) (BR-AI-008)
  alternativeCategoryId: string | null;
  suggestedSeverity: Severity | null;
  severityRationale: string | null;
  recommendedDepartmentIds: string[];
  matchDecision: AIMatchDecision | null;
  candidateTicketId: string | null; // Active Ticket ID if MATCHED
  candidateSimilarity: number | null; // Integer 0..100 (%)
  similarCandidates?: { ticketId: string; similarity: number }[]; // Ranked scores in 0..100 (%), before rounding
  ticketCandidateDraft: TicketCandidateDraft | null; // Populated if NO_MATCH (BR-AI-005)
  errorMessage: string | null; // Populated if FAILED (BR-AI-020)
  createdAt: string;
}

export interface Report {
  campusId?: string;
  campusName?: string;
  id: string; // Internal primary key
  readonly reportNumber: string | null; // Assigned on first submission
  reporterId: string;
  status: ReportStatus;
  version: number; // Starts at 1, increments on every PENDING_REVIEW edit
  title: string; // User-authored concise title (1..200 chars required on Submit; optional in Draft)
  description: string;
  images: ReportImage[]; // 1..5 required on Submit (BR-RPT-003)
  location: ReportLocation | null; // Mandatory on Submit (BR-RPT-002)
  aiGeneratedTitle: string | null; // Optional AI rephrased/suggested title (or Reviewer override)
  requestedTargetTicketId: string | null; // Set when created via UC-RPT-005 (hint only, BR-RPT-015)
  ticketId: string | null; // Populated ONLY when status === 'CONFIRMED' (BR-GEN-005)
  rejectionReason: string | null; // Required when status === 'REJECTED' (BR-REV-007)
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
  submittedAt: string | null;
  updatedAt: string;
  cancelledAt: string | null;
}

export interface TicketDepartmentAssignment {
  departmentId: string;
  assignedAt: string;
  assignedBy: string;
  isCompleted: boolean; // Tracked per department (BR-DEP-001)
  completedAt: string | null;
  completedBy: string | null;
  completionNote: string | null;
}

export interface TicketAIReevaluation {
  severityDetails: SeverityDetails | null;
  id: string;
  ticketId: string;
  triggeredByReportId: string;
  ticketRevision?: number;
  status: AIAnalysisStatus;
  isOutdated?: boolean;
  suggestedTitle: string | null;
  suggestedSummary: string | null;
  suggestedSeverity: Severity | null;
  recommendedDepartmentIds: string[];
  rationale: string | null;
  modelVersion?: string | null;
  errorMessage?: string | null;
  isReviewed: boolean; // Reviewer must approve before changing Final Ticket Data (BR-AI-015)
  createdAt: string;
}

export interface Ticket {
  id: string; // Internal primary key
  readonly ticketNumber: string;
  title: string;
  summary: string;
  status: TicketStatus;
  categoryId: string;
  severity: Severity;
  location: ReportLocation; // Canonical location (from primary/first report, editable by Reviewer)
  departments: TicketDepartmentAssignment[]; // >= 1, NO primary dept, NO staff assignee
  confirmedBy: string;
  confirmedAt: string; // Used for default Public Feed sort DESC & Aging/Resolution Time
  resolvedAt: string | null;
  resolutionSummary: string | null;
  pendingReevaluation: TicketAIReevaluation | null;
  updatedAt: string;
}

type ThreadMessageType = "USER_MESSAGE" | "SESSION_OPENED" | "SESSION_CLOSED";

type ThreadImage = Pick<ReportImage, "id" | "fileName" | "mimeType" | "sizeBytes"> & {
  sortOrder: number;
  previewUrl: string;
};

export interface ThreadMessage {
  messageType: ThreadMessageType;
  images: ThreadImage[];
  id: string;
  ticketId: string;
  authorId: string;
  authorRole: "DEPARTMENT_STAFF" | "REPORTER";
  authorDepartmentId: string | null;
  body: string;
  createdAt: string;
}

export const publicActivityTypes = [
  "TICKET_CONFIRMED",
  "TICKET_UPDATED",
  "REPORT_ATTACHED",
  "REPORT_DETACHED",
  "STATUS_CHANGED",
  "DEPARTMENT_ADDED",
  "DEPARTMENT_REMOVED",
  "DEPARTMENT_ACTION",
  "DEPARTMENT_COMPLETED",
  "DEPARTMENT_COMPLETION_REVERTED",
  "AUTO_RESOLVED",
] as const;

export type PublicActivityType = (typeof publicActivityTypes)[number];

export interface PublicActivityEvent {
  id: string;
  ticketId: string;
  type: PublicActivityType;
  actorId: string | "SYSTEM";
  actorRole: Role | "SYSTEM";
  departmentId: string | null;
  oldStatus: TicketStatus | null;
  newStatus: TicketStatus | null;
  summary: string; // Public-safe Thai description
  evidenceImages: ReportImage[]; // Permitted operational evidence
  createdAt: string;
}

export interface FeedbackSubmission {
  id: string;
  ticketId: string;
  reporterId: string;
  ratings: Record<FeedbackDimensionKey, FeedbackVerdict>;
  reasons: FeedbackReasons;
  comment: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AuditLogEntry {
  id: string;
  entityType:
    "REPORT" | "TICKET" | "AI_RUN" | "USER" | "CATEGORY" | "DEPARTMENT" | "LOCATION" | "RETENTION";
  entityId: string;
  action: string;
  actorId: string | "SYSTEM" | "AI_SERVICE";
  actorRoles: (Role | "SYSTEM" | "AI_SERVICE")[];
  departmentId: string | null;
  details: Record<string, unknown>;
  createdAt: string;
}
