"use client";

import React from "react";
import MuiLink, { type LinkProps } from "@mui/material/Link";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import AuthContext from "@/context/authContext";

export interface ProfileAvatarLinkProps
  extends Omit<LinkProps, "href" | "component"> {
  /** The profile's user ID, never its customizable avatar seed. */
  username?: string | null;
  displayName?: string | null;
}

export const ProfileAvatarLink = React.forwardRef<
  HTMLAnchorElement,
  ProfileAvatarLinkProps
>(function ProfileAvatarLink(
  { username, displayName, children, sx, onClick, onKeyDown, ...props },
  ref,
) {
  const t = useTranslations("common");
  const { user, session } = React.useContext(AuthContext) as {
    user?: { attributes?: { sub?: string } };
    session?: { idToken?: { payload?: Record<string, unknown> } };
  };
  // Profile pages are private to their student, so only your own avatar
  // links to a profile; anyone else's is shown without a link.
  const ownIds = [
    user?.attributes?.sub,
    session?.idToken?.payload?.["cognito:username"],
  ].filter(Boolean);
  const linkTo = username && ownIds.includes(username) ? username : null;
  return (
    <MuiLink
      {...props}
      ref={ref}
      component={linkTo ? Link : "a"}
      href={linkTo ? `/profile/${encodeURIComponent(linkTo)}` : undefined}
      {...(linkTo ? { prefetch: false } : {})}
      aria-label={
        linkTo
          ? t("navigation.userProfile", { name: displayName || linkTo })
          : undefined
      }
      color="inherit"
      underline="none"
      sx={[
        {
          display: "inline-flex",
          flexShrink: 0,
          borderRadius: "50%",
          "&:focus-visible": {
            outline: "2px solid",
            outlineColor: "primary.main",
            outlineOffset: 3,
          },
        },
        ...(Array.isArray(sx) ? sx : [sx]),
      ]}
      onClick={(event) => {
        event.stopPropagation();
        onClick?.(event);
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        onKeyDown?.(event);
      }}
    >
      {children}
    </MuiLink>
  );
});
