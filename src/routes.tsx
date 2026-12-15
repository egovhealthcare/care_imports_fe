import { Redirect } from "raviger";
import type { ReactNode } from "react";

import ActivityDefinitionImport from "@/components/pages/ActivityDefinition/ActivityDefinitionImport";
import ChargeItemDefinitionImport from "@/components/pages/ChargeItemDefinition/ChargeItemDefinitionImport";
import { exportPath, importPath } from "@/components/pages/dataPaths";
import DepartmentImport from "@/components/pages/Departments/DepartmentImport";
import ActivityDefinitionExport from "@/components/pages/exports/ActivityDefinitionExport";
import ChargeItemDefinitionExport from "@/components/pages/exports/ChargeItemDefinitionExport";
import DepartmentExport from "@/components/pages/exports/DepartmentExport";
import ExportsLayout, {
  ExportTabId,
} from "@/components/pages/exports/ExportsLayout";
import LocationExport from "@/components/pages/exports/LocationExport";
import ObservationDefinitionExport from "@/components/pages/exports/ObservationDefinitionExport";
import ProductExport from "@/components/pages/exports/ProductExport";
import ProductKnowledgeExport from "@/components/pages/exports/ProductKnowledgeExport";
import SpecimenDefinitionExport from "@/components/pages/exports/SpecimenDefinitionExport";
import UsersExport from "@/components/pages/exports/UsersExport";
import ValueSetExport from "@/components/pages/exports/ValueSetExport";
import ImportsLayout, { ImportTabId } from "@/components/pages/ImportsLayout";
import LinkUsersImport from "@/components/pages/LinkUsersImport";
import LocationImport from "@/components/pages/Location/LocationImport";
import ObservationDefinitionImport from "@/components/pages/ObservationDefinition/ObservationDefinitionImport";
import ProductImport from "@/components/pages/Product/ProductImport";
import ProductKnowledgeImport from "@/components/pages/ProductKnowledge/ProductKnowledgeImport";
import SpecimenDefinitionImport from "@/components/pages/SpecimenDefinition/SpecimenDefinitionImport";
import UsersImportPage from "@/components/pages/Users/UsersImport";
import ValueSetImport from "@/components/pages/ValueSet/ValueSetImport";

const importPages: Record<ImportTabId, () => ReactNode> = {
  users: () => <UsersImportPage />,
  departments: () => <DepartmentImport />,
  "link-users": () => <LinkUsersImport />,
  locations: () => <LocationImport />,
  "charge-item-definition": () => <ChargeItemDefinitionImport />,
  "product-knowledge": () => <ProductKnowledgeImport />,
  product: () => <ProductImport />,
  "observation-definition": () => <ObservationDefinitionImport />,
  "activity-definition": () => <ActivityDefinitionImport />,
  valuesets: () => <ValueSetImport />,
  "specimen-definitions": () => <SpecimenDefinitionImport />,
};

const exportPages: Record<ExportTabId, () => ReactNode> = {
  users: () => <UsersExport />,
  departments: () => <DepartmentExport />,
  locations: () => <LocationExport />,
  "charge-item-definition": () => <ChargeItemDefinitionExport />,
  "product-knowledge": () => <ProductKnowledgeExport />,
  product: () => <ProductExport />,
  "observation-definition": () => <ObservationDefinitionExport />,
  "activity-definition": () => <ActivityDefinitionExport />,
  "specimen-definitions": () => <SpecimenDefinitionExport />,
  valuesets: () => <ValueSetExport />,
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
