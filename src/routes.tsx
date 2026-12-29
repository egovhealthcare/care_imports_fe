import { Redirect } from "raviger";
import type { ReactNode } from "react";

import { exportPath, importPath } from "@/components/pages/dataPaths";
import ExportsLayout, {
  ExportTabId,
  FACILITY_EXPORT_TAB_IDS,
} from "@/components/pages/exports/ExportsLayout";
import ImportsLayout, {
  FACILITY_IMPORT_TAB_IDS,
  ImportTabId,
} from "@/components/pages/ImportsLayout";
import { activityDefinition } from "@/resources/activityDefinition";
import { chargeItemDefinition } from "@/resources/chargeItemDefinition";
import { departments } from "@/resources/departments";
import ExportPage from "@/resources/ExportPage";
import ImportPage from "@/resources/ImportPage";
import { linkUsers } from "@/resources/linkUsers";
import { location } from "@/resources/location";
import { observationDefinition } from "@/resources/observationDefinition";
import { product } from "@/resources/product";
import { productKnowledge } from "@/resources/productKnowledge";
import { specimenDefinition } from "@/resources/specimenDefinition";
import { users } from "@/resources/users";
import { valueSet } from "@/resources/valueSet";

const importPages: Record<ImportTabId, () => ReactNode> = {
  users: () => <ImportPage spec={users} />,
  departments: () => <ImportPage spec={departments} />,
  "link-users": () => <ImportPage spec={linkUsers} />,
  locations: () => <ImportPage spec={location} />,
  "charge-item-definition": () => <ImportPage spec={chargeItemDefinition} />,
  "product-knowledge": () => <ImportPage spec={productKnowledge} />,
  product: () => <ImportPage spec={product} />,
  "observation-definition": () => <ImportPage spec={observationDefinition} />,
  "activity-definition": () => <ImportPage spec={activityDefinition} />,
  valuesets: () => <ImportPage spec={valueSet} />,
  "specimen-definitions": () => <ImportPage spec={specimenDefinition} />,
};

const exportPages: Record<ExportTabId, () => ReactNode> = {
  users: () => <ExportPage spec={users} />,
  departments: () => <ExportPage spec={departments} />,
  locations: () => <ExportPage spec={location} />,
  "charge-item-definition": () => <ExportPage spec={chargeItemDefinition} />,
  "product-knowledge": () => <ExportPage spec={productKnowledge} />,
  product: () => <ExportPage spec={product} />,
  "observation-definition": () => <ExportPage spec={observationDefinition} />,
  "activity-definition": () => <ExportPage spec={activityDefinition} />,
  "specimen-definitions": () => <ExportPage spec={specimenDefinition} />,
  valuesets: () => <ExportPage spec={valueSet} />,
};

const routes = {
  "/admin/data": () => <Redirect to={importPath("users")} />,
  "/admin/data/import": () => <Redirect to={importPath("users")} />,
  "/admin/data/export": () => <Redirect to={exportPath("users")} />,
  ...Object.fromEntries(
    Object.entries(importPages).map(([id, page]) => [
      importPath(id as ImportTabId),
      () => (
        <ImportsLayout activeTab={id as ImportTabId}>{page()}</ImportsLayout>
      ),
    ]),
  ),
  ...Object.fromEntries(
    Object.entries(exportPages).map(([id, page]) => [
      exportPath(id as ExportTabId),
      () => (
        <ExportsLayout activeTab={id as ExportTabId}>{page()}</ExportsLayout>
      ),
    ]),
  ),

  // A facility's own data page, linked from its Settings menu: facility-level items only
  "/facility/:facilityId/settings/data": ({
    facilityId,
  }: {
    facilityId: string;
  }) => <Redirect to={importPath("departments", facilityId)} />,
  "/facility/:facilityId/settings/data/import/:tab": ({
    facilityId,
    tab,
  }: {
    facilityId: string;
    tab: ImportTabId;
  }) =>
    FACILITY_IMPORT_TAB_IDS.includes(tab) ? (
      <ImportsLayout activeTab={tab} facilityId={facilityId}>
        {importPages[tab]()}
      </ImportsLayout>
    ) : (
      <Redirect to={importPath("departments", facilityId)} />
    ),
  "/facility/:facilityId/settings/data/export/:tab": ({
    facilityId,
    tab,
  }: {
    facilityId: string;
    tab: ExportTabId;
  }) =>
    FACILITY_EXPORT_TAB_IDS.includes(tab) ? (
      <ExportsLayout activeTab={tab} facilityId={facilityId}>
        {exportPages[tab]()}
      </ExportsLayout>
    ) : (
      <Redirect to={exportPath("departments", facilityId)} />
    ),

  // Old URLs, before imports and exports shared one page
  "/admin/import": () => <Redirect to={importPath("users")} />,
  "/admin/import/:tab": ({ tab }: { tab: string }) => (
    <Redirect to={`/admin/data/import/${tab}`} />
  ),
  "/admin/export": () => <Redirect to={exportPath("users")} />,
  "/admin/export/:tab": ({ tab }: { tab: string }) => (
    <Redirect to={`/admin/data/export/${tab}`} />
  ),
};

export default routes;
