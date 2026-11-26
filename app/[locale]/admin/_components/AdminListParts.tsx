"use client";

/**
 * Small pieces shared by the admin list pages (drills, assignments, review
 * rooms): stat tiles that act as filters, and a date cell that formats in
 * the viewer's locale and time zone after hydration.
 */

import * as React from "react";
import Card from "@mui/material/Card";
import CardActionArea from "@mui/material/CardActionArea";
import CardContent from "@mui/material/CardContent";
import Typography from "@mui/material/Typography";
import { formatDateTime } from "./adminData";

export type AdminStatColor = "default" | "warning" | "error" | "info" | "success";

const COLOR_MAP: Record<AdminStatColor, string> = {
  default: "text.primary",
  warning: "warning.main",
  error: "error.main",
  info: "info.main",
  success: "success.main",
};

export function AdminStatCard({
  label,
  value,
  color = "default",
  onClick,
  active = false,
}: {
  label: string;
  value: number | string;
  color?: AdminStatColor;
  onClick?: () => void;
  active?: boolean;
}) {
  const content = (
    <CardContent sx={{ p: 1.5, "&:last-child": { pb: 1.5 } }}>
      <Typography variant="h5" color={COLOR_MAP[color]} fontWeight={600}>
        {value}
      </Typography>
      <Typography variant="caption" color="text.secondary">
        {label}
      </Typography>
    </CardContent>
  );
  return (
    <Card
      variant="outlined"
      sx={{
        height: "100%",
        borderWidth: active ? 2 : 1,
        borderColor: active ? "primary.main" : "divider",
      }}
    >
      {onClick ? (
        <CardActionArea onClick={onClick} aria-pressed={active} sx={{ height: "100%" }}>
          {content}
        </CardActionArea>
      ) : (
        content
      )}
    </Card>
  );
}

/** True after the first client render (avoids SSR/locale hydration mismatches). */
export function useMounted(): boolean {
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => setMounted(true), []);
  return mounted;
}

export function AdminDate({ value }: { value: string | null | undefined }) {
  const mounted = useMounted();
  return <>{mounted ? formatDateTime(value) : "…"}</>;
}
