import React, { useState } from "react";

import { Database } from "lucide-react";
import { Link, navigate } from "raviger";

import FacilitySelector from "@/components/shared/FacilitySelector";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useMasterDataAvailability } from "@/hooks/useMasterDataAvailability";
import { cn } from "@/lib/utils";

export type ImportTabId =
  | "users"
  | "departments"
  | "link-users"
  | "locations"
  | "charge-item-definition"
  | "product-knowledge"
  | "product"
  | "observation-definition"
  | "activity-definition"
  | "valuesets"
  | "specimen-definitions";

interface ImportsLayoutProps {
  activeTab: ImportTabId;
  children: React.ReactNode;
}

interface ImportNavItem {
  id: ImportTabId;
  label: string;
  /** Key in the master data repo's index.json, when it can hold a dataset */
  datasetKey?: string;
}

/** Grouped and ordered so dependencies come first (e.g. users before link users). */
const NAV_GROUPS: { label: string; items: ImportNavItem[] }[] = [
  {
    label: "Instance",
    items: [
      { id: "users", label: "Users" },
      { id: "valuesets", label: "Value sets" },
      {
        id: "product-knowledge",
        label: "Product knowledge",
        datasetKey: "product-knowledge",
      },
    ],
  },
  {
    label: "Facility setup",
    items: [
      { id: "departments", label: "Departments" },
      { id: "locations", label: "Locations" },
      { id: "link-users", label: "Link users" },
    ],
  },
  {
    label: "Catalog",
    items: [
      { id: "charge-item-definition", label: "Charge item definitions" },
      {
        id: "specimen-definitions",
        label: "Specimen definitions",
        datasetKey: "specimen-definition",
      },
      {
        id: "observation-definition",
        label: "Observation definitions",
        datasetKey: "observation-definition",
      },
      {
        id: "activity-definition",
        label: "Activity definitions",
        datasetKey: "activity-definition",
      },
      { id: "product", label: "Product" },
    ],
  },
];

const importPath = (id: ImportTabId) => `/admin/import/${id}`;

/** Imports that never use a facility, so the selector is hidden. */
const NO_FACILITY_TABS: ImportTabId[] = ["users", "valuesets"];
/** Imports that work with or without a facility. */
const OPTIONAL_FACILITY_TABS: ImportTabId[] = ["product-knowledge"];

export default function ImportsLayout({
  activeTab,
  children,
}: ImportsLayoutProps) {
  const [selectedFacilityId, setSelectedFacilityId] = useState<string>("");
  const { availability } = useMasterDataAvailability();

  const showFacility = !NO_FACILITY_TABS.includes(activeTab);
  const requiresFacility =
    showFacility && !OPTIONAL_FACILITY_TABS.includes(activeTab);
  const canRenderContent = !requiresFacility || Boolean(selectedFacilityId);
  const content = React.isValidElement(children)
    ? React.cloneElement(
        children as React.ReactElement<{ facilityId?: string }>,
        { facilityId: selectedFacilityId || undefined },
      )
    : children;

  let step = 0;
  const numbered = NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.map((item) => ({ ...item, step: ++step })),
  }));
  const activeLabel = numbered
    .flatMap((group) => group.items)
    .find((item) => item.id === activeTab)?.label;

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8 md:grid md:grid-cols-[15rem_minmax(0,1fr)] md:gap-8">
      <nav aria-label="Imports" className="hidden md:block">
        <h2 className="px-2 text-sm font-semibold text-foreground">Imports</h2>
        {numbered.map((group) => (
          <div key={group.label} className="mt-4">
            <h3 className="px-2 pb-1 text-xs text-muted-foreground">
              {group.label}
            </h3>
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const isActive = item.id === activeTab;
                const hasDataset =
                  item.datasetKey && availability[item.datasetKey];
                return (
                  <li key={item.id}>
                    <Link
                      href={importPath(item.id)}
                      aria-current={isActive ? "page" : undefined}
                      className={cn(
                        "flex items-center gap-2 rounded-md px-2 py-1.5 text-sm transition-colors",
                        isActive
                          ? "bg-primary/10 font-medium text-primary"
                          : "text-muted-foreground hover:bg-muted hover:text-foreground",
                      )}
                    >
                      <span className="w-4 shrink-0 text-xs tabular-nums opacity-70">
                        {item.step}
                      </span>
                      <span className="truncate">{item.label}</span>
                      {hasDataset && (
                        <Database
                          className="ml-auto size-3.5 shrink-0 opacity-70"
                          aria-label="Master dataset available"
                        />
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
        {/* Below md the side nav collapses into a grouped dropdown. */}
        <div className="md:hidden">
          <Select
            value={activeTab}
            onValueChange={(value) =>
              navigate(importPath(value as ImportTabId))
            }
          >
            <SelectTrigger className="w-full" aria-label="Import type">
              <SelectValue>{activeLabel}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {numbered.map((group) => (
                <SelectGroup key={group.label}>
                  <SelectLabel>{group.label}</SelectLabel>
                  {group.items.map((item) => (
                    <SelectItem key={item.id} value={item.id}>
                      {item.step}. {item.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              ))}
            </SelectContent>
          </Select>
        </div>

        {showFacility && (
          <div className="space-y-1.5">
            <FacilitySelector
              value={selectedFacilityId}
              onSelect={setSelectedFacilityId}
            />
          </div>
        )}

        {!canRenderContent ? (
          <div className="rounded-md border border-dashed border-border bg-background p-6 text-sm text-muted-foreground">
            Select a facility to start importing data.
          </div>
        ) : (
          content
        )}
      </div>
    </div>
  );
}
