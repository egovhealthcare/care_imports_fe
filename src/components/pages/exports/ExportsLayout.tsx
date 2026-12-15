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
  children: React.ReactNode;
}

const item = (id: ExportTabId, label: string) => ({
  id,
  label,
  href: exportPath(id),
  icon: RESOURCE_ICONS[id],
});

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

/** Exports that never use a facility, so the selector is hidden. */
const NO_FACILITY_TABS: ExportTabId[] = ["users", "valuesets"];
/** Exports that work with or without a facility. */
const OPTIONAL_FACILITY_TABS: ExportTabId[] = ["product-knowledge"];

export default function ExportsLayout({
  activeTab,
  children,
}: ExportsLayoutProps) {
  const [selectedFacilityId, setSelectedFacilityId] = useSelectedFacility();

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
    { label: "Import", href: importPath(activeTab), active: false },
    { label: "Export", href: exportPath(activeTab), active: true },
  ];

  return (
    <SideNavLayout
      title="Data"
      groups={NAV_GROUPS}
      activeId={activeTab}
      modes={modes}
    >
      {showFacility && (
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
