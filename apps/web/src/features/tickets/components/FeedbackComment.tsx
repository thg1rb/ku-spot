import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

export function FeedbackComment({
  formId,
  comment,
  charCount,
  commentHint,
  commentDescription,
  pending,
  onChange,
}: {
  formId: string;
  comment: string;
  charCount: number;
  commentHint: boolean;
  commentDescription: string;
  pending: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Label htmlFor={formId + "-comment"}>ความคิดเห็นเพิ่มเติม (ถ้ามี)</Label>
        <span
          id={formId + "-count"}
          className={cn(
            "text-xs text-muted-foreground tabular-nums",
            charCount > 2000 && "text-destructive",
          )}
        >
          {charCount.toLocaleString("en-US")}/2,000
        </span>
      </div>
      <Textarea
        id={formId + "-comment"}
        value={comment}
        disabled={pending}
        placeholder="แบ่งปันรายละเอียดเพิ่มเติมเพื่อช่วยให้หน่วยงานปรับปรุงการดำเนินงาน..."
        aria-invalid={charCount > 2000 || comment.includes("\0")}
        aria-describedby={commentDescription}
        onChange={(event) => onChange(event.target.value)}
      />
      {commentHint && (
        <p id={formId + "-comment-hint"} className="text-xs font-medium text-muted-foreground">
          หากสะดวก ช่วยเล่าสั้น ๆ ว่ามีอะไรที่ควรปรับปรุง
        </p>
      )}
    </div>
  );
}
