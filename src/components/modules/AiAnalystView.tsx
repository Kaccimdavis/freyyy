"use client";

import { ScreenshotAnalyzePanel } from "@/components/modules/ScreenshotAnalyzePanel";
import type { ReactNode } from "react";
import type { NavTab } from "@/components/ui/primitives";

export function AiAnalystView({
  navigation,
}: {
  timezone: string;
  onNavigate: (tab: NavTab) => void;
  navigation?: ReactNode;
}) {
  return (
    <div className="space-y-4">
      <ScreenshotAnalyzePanel />
      {navigation}
    </div>
  );
}
