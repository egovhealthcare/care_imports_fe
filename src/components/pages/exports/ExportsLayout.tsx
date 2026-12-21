import React from "react";

import {
  exportPath,
  importPath,
  RESOURCE_ICONS,
} from "@/components/pages/dataPaths";
import FacilitySelector from "@/components/shared/FacilitySelector";
import SideNavLayout, {
  type SideNavGroup,
} from "@/components/shared/SideNavLayout";
import { useSelectedFacility } from "@/hooks/useSelectedFacility";

export type ExportTabId =
  | "users"
  | "departments"
  | "locations"
  | "charge-item-definition"
  | "product-knowledge"
  | "product"
  | "observation-definition"
  | "activity-definition"
  | "specimen-definitions"
  | "valuesets";

interface ExportsLayoutProps {
  activeTab: ExportTabId;
  /** Set on a facility's own data page: fixes the facility and hides instance exports */
  facilityId?: string;
  children: React.ReactNode;
}

const item = (id: ExportTabId, label: string) => ({
  id,
  label,
  href: exportPath(id),
  icon: RESOURCE_ICONS[id],
});

/** A facility's own data page: same layout as its imports nav. */
const FACILITY_NAV_GROUPS = (facilityId: string): SideNavGroup[] =>
  NAV_GROUPS.filter((group) => group.label !== "Instance").map((group) => ({
    ...group,
    items: [
      ...(group.label === "Catalog"
        ? [item("product-knowledge", "Product knowledge")]
        : []),
      ...group.items,
    ].map((i) => ({ ...i, href: exportPath(i.id as ExportTabId, facilityId) })),
  }));

/** Same grouping as the imports nav. */
const NAV_GROUPS: SideNavGroup[] = [
  {
    label: "Instance",
    items: [
      item("users", "Users"),
      item("valuesets", "Value sets"),
      item("product-knowledge", "Product knowledge"),
    ],
  },
  {
    label: "Facility setup",
    items: [item("departments", "Departments"), item("locations", "Locations")],
  },
  {
    label: "Catalog",
    items: [
      item("charge-item-definition", "Charge item definitions"),
      item("specimen-definitions", "Specimen definitions"),
      item("observation-definition", "Observation definitions"),
      item("activity-definition", "Activity definitions"),
      item("product", "Products"),
    ],
  },
];

export const EXPORT_TAB_IDS = NAV_GROUPS.flatMap((group) =>
  group.items.map((item) => item.id as ExportTabId),
);

export const FACILITY_EXPORT_TAB_IDS = FACILITY_NAV_GROUPS("").flatMap(
  (group) => group.items.map((item) => item.id as ExportTabId),
);

/** Exports that never use a facility, so the selector is hidden. */
const NO_FACILITY_TABS: ExportTabId[] = ["users", "valuesets"];
/** Exports that work with or without a facility. */
const OPTIONAL_FACILITY_TABS: ExportTabId[] = ["product-knowledge"];

export default function ExportsLayout({
  activeTab,
  facilityId,
  children,
}: ExportsLayoutProps) {
  const [pickedFacilityId, setSelectedFacilityId] = useSelectedFacility();
  const selectedFacilityId = facilityId ?? pickedFacilityId;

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

  const modes = [
    // Every exportable resource can also be imported
    { label: "Import", href: importPath(activeTab, facilityId), active: false },
    { label: "Export", href: exportPath(activeTab, facilityId), active: true },
  ];

  return (
    <SideNavLayout
      title="Data"
      groups={facilityId ? FACILITY_NAV_GROUPS(facilityId) : NAV_GROUPS}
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
          Select a facility to start exporting data.
        </div>
      ) : (
        content
      )}
    </SideNavLayout>
  );
}
