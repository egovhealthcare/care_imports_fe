import type { LucideIcon } from "lucide-react";
import { Link, navigate } from "raviger";
import type { ReactNode } from "react";

import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SCOPE_CLASS } from "@/lib/scope";
import { cn } from "@/lib/utils";

export interface SideNavItem {
  id: string;
  label: string;
  href: string;
  icon?: LucideIcon;
  /** Small marker after the label, e.g. a dataset icon */
  badge?: ReactNode;
}

export interface SideNavMode {
  label: string;
  href: string;
  active: boolean;
}

export interface SideNavGroup {
  label: string;
  items: SideNavItem[];
}

interface SideNavLayoutProps {
  title: string;
  groups: SideNavGroup[];
  activeId: string;
  /** Segmented switch above the nav, e.g. Import / Export */
  modes?: SideNavMode[];
  children: ReactNode;
}

function ModeSwitch({ modes }: { modes: SideNavMode[] }) {
  return (
    <div className="flex gap-0.5 rounded-md bg-muted p-0.5">
      {modes.map((mode) => (
        <Link
          key={mode.label}
          href={mode.href}
          aria-current={mode.active ? "page" : undefined}
          className={cn(
            "flex-1 rounded-[calc(var(--radius-md)-2px)] px-2 py-1 text-center text-sm transition-colors",
            mode.active
              ? "bg-background font-medium text-foreground shadow-xs"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {mode.label}
        </Link>
      ))}
    </div>
  );
}

/**
 * Page layout with a grouped side nav; below md the nav collapses into a
 * grouped dropdown above the content.
 */
export default function SideNavLayout({
  title,
  groups,
  activeId,
  modes,
  children,
}: SideNavLayoutProps) {
  const allItems = groups.flatMap((group) => group.items);
  const activeItem = allItems.find((item) => item.id === activeId);

  return (
    // The scope must be an ancestor: scoped utilities don't match it.
    <div className={SCOPE_CLASS}>
      <div className="mx-auto w-full max-w-6xl px-4 py-8 lg:grid lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-8">
        <nav aria-label={title} className="hidden lg:block">
          <h2 className="px-2 text-sm font-semibold text-foreground">
            {title}
          </h2>
          {modes && (
            <div className="mt-3">
              <ModeSwitch modes={modes} />
            </div>
          )}
          {groups.map((group) => (
            <div key={group.label} className="mt-4">
              <h3 className="px-2 pb-1 text-xs text-muted-foreground">
                {group.label}
              </h3>
              <ul className="space-y-0.5">
                {group.items.map((item) => {
                  const isActive = item.id === activeId;
                  return (
                    <li key={item.id}>
                      <Link
                        href={item.href}
                        aria-current={isActive ? "page" : undefined}
                        className={cn(
                          "flex items-center gap-2 rounded-md px-2 py-1.5 text-sm transition-colors",
                          isActive
                            ? "bg-primary/10 font-medium text-primary"
                            : "text-muted-foreground hover:bg-muted hover:text-foreground",
                        )}
                      >
                        {item.icon && (
                          <item.icon className="size-4 shrink-0" aria-hidden />
                        )}
                        <span className="truncate">{item.label}</span>
                        {item.badge && (
                          <span className="ml-auto shrink-0 opacity-70">
                            {item.badge}
                          </span>
                        )}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        <div className="min-w-0 space-y-6">
          <div className="space-y-3 lg:hidden">
            {modes && <ModeSwitch modes={modes} />}
            <Select
              value={activeId}
              onValueChange={(value) => {
                const item = allItems.find((i) => i.id === value);
                if (item) navigate(item.href);
              }}
            >
              <SelectTrigger className="w-full" aria-label={title}>
                <SelectValue>{activeItem?.label}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {groups.map((group) => (
                  <SelectGroup key={group.label}>
                    <SelectLabel>{group.label}</SelectLabel>
                    {group.items.map((item) => (
                      <SelectItem key={item.id} value={item.id}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                ))}
              </SelectContent>
            </Select>
          </div>
          {children}
        </div>
      </div>
    </div>
  );
}
