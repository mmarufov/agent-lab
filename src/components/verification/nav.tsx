"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  GitPullRequest,
  LayoutDashboard,
  LifeBuoy,
  SlidersHorizontal,
} from "lucide-react";

const items = [
  { href: "/verification", label: "Overview", Icon: LayoutDashboard },
  {
    href: "/verification/scenarios",
    label: "Scenario builder",
    Icon: SlidersHorizontal,
  },
  { href: "/verification/agent", label: "Support agent", Icon: LifeBuoy },
];

export function VerificationNav() {
  const pathname = usePathname();
  const isRun = !items.some((item) => item.href === pathname);
  return (
    <aside className="vf-sidebar">
      <div className="vf-nav-caption">Verification</div>
      <nav aria-label="Verification views">
        {items.map(({ href, label, Icon }) => (
          <Link
            key={href}
            href={href}
            aria-current={pathname === href ? "page" : undefined}
          >
            <Icon aria-hidden size={15} />
            {label}
          </Link>
        ))}
        {isRun && (
          <div className="vf-context-nav">
            <Link
              href={pathname.replace(/\/repair$/, "")}
              aria-current={!pathname.endsWith("/repair") ? "page" : undefined}
            >
              <Activity size={15} />
              Run detail
            </Link>
            <Link
              href={pathname.replace(/\/repair$/, "") + "/repair"}
              aria-current={pathname.endsWith("/repair") ? "page" : undefined}
            >
              <GitPullRequest size={15} />
              Repair workspace
            </Link>
          </div>
        )}
      </nav>
    </aside>
  );
}
