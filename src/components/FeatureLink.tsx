import type { ReactNode } from "react";
import Link from "next/link";

export function FeatureLink({
  href,
  className,
  children,
}: {
  href: string;
  className?: string;
  children: ReactNode;
}) {
  if (process.env.NEXT_PUBLIC_APP_FEATURE) {
    return (
      <a href={href} className={className}>
        {children}
      </a>
    );
  }
  return (
    <Link href={href} className={className}>
      {children}
    </Link>
  );
}
