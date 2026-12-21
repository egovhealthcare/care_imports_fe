import { Database } from "lucide-react";
import React from "react";

import {
  exportPath,
  importPath,
  RESOURCE_ICONS,
} from "@/components/pages/dataPaths";
import { EXPORT_TAB_IDS } from "@/components/pages/exports/ExportsLayout";
import FacilitySelector from "@/components/shared/FacilitySelector";
import SideNavLayout from "@/components/shared/SideNavLayout";
import { useMasterDataAvailability } from "@/hooks/useMasterDataAvailability";
import { useSelectedFacility } from "@/hooks/useSelectedFacility";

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
  /** Set on a facility's own data page: fixes the facility and hides instance imports */
  facilityId?: string;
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

/**
 * A facility's own data page: no instance-only imports, and product knowledge
 * (facility-scoped there) heads the catalog since products depend on it.
 */
const FACILITY_NAV_GROUPS = NAV_GROUPS.filter(
  (group) => group.label !== "Instance",
).map((group) =>
  group.label === "Catalog"
    ? {
        ...group,
        items: [
          NAV_GROUPS[0].items.find((item) => item.id === "product-knowledge")!,
          ...group.items,
        ],
      }
    : group,
);

export const FACILITY_IMPORT_TAB_IDS = FACILITY_NAV_GROUPS.flatMap((group) =>
  group.items.map((item) => item.id),
);

/** Imports that never use a facility, so the selector is hidden. */
const NO_FACILITY_TABS: ImportTabId[] = ["users", "valuesets"];
/** Imports that work with or without a facility. */
const OPTIONAL_FACILITY_TABS: ImportTabId[] = ["product-knowledge"];

export default function ImportsLayout({
  activeTab,
  facilityId,
  children,
}: ImportsLayoutProps) {
  const [pickedFacilityId, setSelectedFacilityId] = useSelectedFacility();
  const selectedFacilityId = facilityId ?? pickedFacilityId;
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

  const groups = (facilityId ? FACILITY_NAV_GROUPS : NAV_GROUPS).map(
    (group) => ({
      label: group.label,
      items: group.items.map((item) => ({
        id: item.id,
        label: item.label,
        href: importPath(item.id, facilityId),
        icon: RESOURCE_ICONS[item.id],
        badge: item.datasetKey && availability[item.datasetKey] && (
          <Database
            className="size-3.5"
            aria-label="Master dataset available"
          />
        ),
      })),
    }),
  );

  const exportTab =
    EXPORT_TAB_IDS.find((id) => id === activeTab) ??
    (facilityId ? "departments" : "users");
  const modes = [
    { label: "Import", href: importPath(activeTab, facilityId), active: true },
    {
      label: "Export",
      href: exportPath(exportTab, facilityId),
      active: false,
    },
  ];

  return (
    <SideNavLayout
      title="Data"
      groups={groups}
      activeId={activeTab}
      modes={modes}
    >
      {showFacility && !facilityId && (
        <FacilitySelector
          value={selectedFacilityId}
          onSelect={setSelectedFacilityId}
        />
      )}
      {!canRenderContent ? (
        <div className="rounded-md border border-dashed border-border bg-background p-6 text-sm text-muted-foreground">
          Select a facility to start importing data.
        </div>
      ) : (
        content
      )}
    </SideNavLayout>
  );
}
