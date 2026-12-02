import type { FeedbackDimensionKey } from "../../types/domain";

export const feedbackDimensions: Record<FeedbackDimensionKey, string> = {
  speed: "ความรวดเร็วในการดำเนินการ",
  quality: "คุณภาพและความเรียบร้อยของการแก้ไข",
  communication: "ความชัดเจนในการสื่อสารและอัปเดตสถานะ",
  overall: "ความพึงพอใจโดยรวม",
};
export const feedbackKeys = Object.keys(feedbackDimensions) as FeedbackDimensionKey[];
