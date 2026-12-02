"use client";

import Link from "next/link";
import {
  ArrowRight,
  Bot,
  Building2,
  ClipboardCheck,
  LayoutGrid,
  LockKeyhole,
  MapPinned,
  ShieldCheck,
} from "lucide-react";
import { ErrorNotice } from "@/components/shared/Controls";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { getBrowserLoginUrl } from "@/lib/api/identity";
import { platformName, platformTagline } from "@/lib/brand";
import { usePrototype } from "@/lib/store/PrototypeStore";
import { useLiveSession } from "../LiveSession";
import { oauthErrorMessage } from "../authErrors";
import {
  accountChooserPath,
  authLink,
  googleSignInLabel,
  publicFeedPath,
  safeReturnPath,
} from "../authRoutes";
import { GoogleMark } from "../components/GoogleMark";
import { LoginTicketPreview } from "../components/LoginTicketPreview";
import { useAuthRedirect } from "../useAuthRedirect";

const capabilities = [
  {
    icon: Bot,
    title: "ช่วยจัดกลุ่มเรื่องซ้ำ",
    text: "วิเคราะห์และเชื่อมโยงรายงานปัญหาเดียวกัน",
  },
  {
    icon: ClipboardCheck,
    title: "ติดตามได้ 4 สถานะ",
    text: "ตรวจสอบความคืบหน้าตั้งแต่รับเรื่องจนแก้ไขเสร็จ",
  },
  {
    icon: Building2,
    title: "ประสานหลายหน่วยงาน",
    text: "ติดตามความรับผิดชอบรายหน่วยงานในเรื่องเดียว",
  },
];

export default function LoginScreen({ next, error }: { next?: string; error?: string }) {
  const { user: demoUser } = usePrototype();
  const { session } = useLiveSession();
  const user = session.user ?? demoUser;
  const start = getBrowserLoginUrl(safeReturnPath(next));
  useAuthRedirect(error ? null : user, next);
  if (user && !error) return null;

  return (
    <div className="min-h-dvh bg-background">
      <div className="mx-auto grid min-h-dvh w-full max-w-[1200px] content-center items-center gap-8 px-4 py-6 sm:px-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(22rem,27rem)] lg:gap-12 lg:py-12">
        <section
          aria-label={`เกี่ยวกับ ${platformName}`}
          className="hidden min-w-0 gap-6 lg:order-1 lg:grid"
        >
          <div className="grid gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-md bg-primary text-primary-foreground">
                <MapPinned size={20} aria-hidden="true" />
              </span>
              <div className="grid min-w-0">
                <span className="text-base font-bold leading-tight text-foreground" translate="no">
                  {platformName}
                </span>
                <span lang="en" className="text-xs text-muted-foreground">
                  {platformTagline}
                </span>
              </div>
              <Badge variant="outline" data-tone="neutral" className="sm:ml-auto">
                มหาวิทยาลัยเกษตรศาสตร์ · วิทยาเขตบางเขน
              </Badge>
            </div>

            <div className="grid gap-2">
              <h2 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
                แจ้งปัญหาในวิทยาเขต ติดตามการแก้ไขได้ในที่เดียว
              </h2>
              <p className="max-w-xl text-sm leading-relaxed text-muted-foreground sm:text-base">
                แพลตฟอร์มรับแจ้ง คัดกรอง และติดตามผลการแก้ไขปัญหาทางกายภาพภายใน มก. บางเขน
                พร้อมเปิดเผยสถานะการทำงานอย่างโปร่งใส
              </p>
            </div>
          </div>

          <ul className="grid gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-3">
            {capabilities.map(({ icon: Icon, title, text }) => (
              <li key={title} className="grid content-start gap-1.5 bg-card p-3.5 sm:p-4">
                <div className="flex items-center gap-2 text-primary">
                  <Icon size={16} className="shrink-0" aria-hidden="true" />
                  <span className="text-sm font-semibold text-foreground">{title}</span>
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">{text}</p>
              </li>
            ))}
          </ul>

          <LoginTicketPreview />
        </section>

        <section
          aria-label="เข้าสู่ระบบ"
          className="order-1 mx-auto w-full max-w-md min-w-0 lg:order-2 lg:max-w-none"
        >
          <div className="overflow-hidden rounded-lg border border-border border-t-2 border-t-primary bg-card">
            <div className="grid gap-1.5 border-b border-border bg-muted/35 px-5 py-5 sm:px-6">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="grid size-7 shrink-0 place-items-center rounded-md bg-primary text-primary-foreground lg:hidden">
                    <MapPinned size={15} aria-hidden="true" />
                  </span>
                  <span className="text-xs font-semibold text-primary">KU Bangkhen Portal</span>
                </div>
                <Badge variant="outline" data-tone="success">
                  <ShieldCheck aria-hidden="true" />
                  @ku.th
                </Badge>
              </div>
              <h1 className="text-2xl font-semibold tracking-tight text-foreground">
                เข้าสู่ระบบ {platformName}
              </h1>
              <p className="text-sm leading-relaxed text-muted-foreground">
                สำหรับนิสิตและบุคลากรมหาวิทยาลัยเกษตรศาสตร์ รองรับเฉพาะบัญชี Google (@ku.th)
              </p>
            </div>

            <div className="grid gap-4 p-5 sm:p-6">
              {error && <ErrorNotice message={oauthErrorMessage(error)} />}

              <Button asChild className="group/sign-in min-h-12 w-full justify-between px-4">
                <a href={start}>
                  <span className="flex min-w-0 items-center gap-2.5">
                    <span className="grid size-7 shrink-0 place-items-center rounded-sm bg-white">
                      <GoogleMark />
                    </span>
                    <span>{googleSignInLabel}</span>
                  </span>
                  <ArrowRight
                    aria-hidden="true"
                    className="shrink-0 transition-transform duration-150 motion-safe:group-hover/sign-in:translate-x-0.5"
                  />
                </a>
              </Button>

              <ul className="grid gap-2 rounded-md border border-border bg-muted/30 px-3.5 py-3 text-xs text-muted-foreground">
                <li className="flex items-center gap-2">
                  <ShieldCheck size={14} className="shrink-0 text-primary" aria-hidden="true" />
                  <span>ยืนยันตัวตนด้วยบัญชีมหาวิทยาลัย @ku.th เท่านั้น</span>
                </li>
                <li className="flex items-center gap-2">
                  <LockKeyhole size={14} className="shrink-0 text-primary" aria-hidden="true" />
                  <span>แสดงเฉพาะชื่อผู้ใช้ต่อสาธารณะ ไม่เปิดเผยชื่อจริงหรืออีเมล</span>
                </li>
              </ul>

              <div className="flex items-center gap-3 text-xs text-muted-foreground">
                <Separator className="flex-1" />
                <span>หรือเข้าดูข้อมูลสาธารณะ</span>
                <Separator className="flex-1" />
              </div>

              <Button asChild variant="outline" className="min-h-11 w-full justify-center">
                <Link href={publicFeedPath} prefetch={false}>
                  <LayoutGrid aria-hidden="true" />
                  <span>เข้าชมรายการปัญหาสาธารณะ (ไม่ต้องเข้าสู่ระบบ)</span>
                </Link>
              </Button>

              {process.env.NODE_ENV === "development" && (
                <Button asChild variant="ghost" className="w-full justify-center text-xs">
                  <Link href={authLink(accountChooserPath, next)} prefetch={false}>
                    ทดลองใช้บัญชีจำลอง (สำหรับนักพัฒนา)
                  </Link>
                </Button>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
