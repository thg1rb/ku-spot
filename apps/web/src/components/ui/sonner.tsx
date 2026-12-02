"use client";

import { Toaster as Sonner, type ToasterProps } from "sonner";
import {
  CircleCheckIcon,
  InfoIcon,
  TriangleAlertIcon,
  OctagonXIcon,
  Loader2Icon,
  XIcon,
  type LucideIcon,
} from "lucide-react";
import { cn } from "cn";

function toastIcon(Icon: LucideIcon, className?: string) {
  return (
    <span
      aria-hidden="true"
      className="campus-toast-icon grid size-7 shrink-0 place-items-center rounded-md"
    >
      <Icon className={cn("size-4", className)} />
    </span>
  );
}

const icons = {
  success: toastIcon(CircleCheckIcon),
  info: toastIcon(InfoIcon),
  warning: toastIcon(TriangleAlertIcon),
  error: toastIcon(OctagonXIcon),
  loading: toastIcon(Loader2Icon, "motion-safe:animate-spin"),
  close: <XIcon aria-hidden="true" className="size-4" />,
};

function Toaster({ className, toastOptions, ...props }: ToasterProps) {
  return (
    <Sonner
      position="top-right"
      offset={{ top: 76, right: 20 }}
      mobileOffset={{ top: 72, left: 16, right: 16 }}
      closeButton
      duration={4000}
      visibleToasts={4}
      gap={10}
      containerAriaLabel="การแจ้งเตือน"
      {...props}
      theme="light"
      className={cn("campus-toaster", className)}
      icons={{ ...icons, ...props.icons }}
      toastOptions={{
        closeButtonAriaLabel: "ปิดการแจ้งเตือน",
        ...toastOptions,
        classNames: {
          ...toastOptions?.classNames,
          toast: cn("campus-toast", toastOptions?.classNames?.toast),
        },
      }}
    />
  );
}

export { Toaster };
