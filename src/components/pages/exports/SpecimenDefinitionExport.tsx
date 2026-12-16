import ExportCard from "@/components/shared/ExportCard";
import type { SpecimenDefinitionRead } from "@/types/emr/specimenDefinition/specimenDefinition";
import specimenDefinitionApi from "@/types/emr/specimenDefinition/specimenDefinitionApi";
import { stripFacilitySlugPrefix } from "@/Utils/export";

interface SpecimenDefinitionExportProps {
  facilityId?: string;
}

const CSV_HEADERS = [
  "title",
  "slug_value",
  "description",
  "derived_from_uri",
  "status",
  "type_collected_system",
  "type_collected_code",
  "type_collected_display",
  "collection_system",
  "collection_code",
  "collection_display",
  "collection_quantity_value",
  "collection_quantity_unit_system",
  "collection_quantity_unit_code",
  "collection_quantity_unit_display",
  "collection_method_system",
  "collection_method_code",
  "collection_method_display",
  "collection_body_site_system",
  "collection_body_site_code",
  "collection_body_site_display",
  "patient_preparation_system",
  "patient_preparation_code",
  "patient_preparation_display",
  "is_derived",
  "preference",
  "single_use",
  "requirement",
  "retention_value",
  "retention_unit_system",
  "retention_unit_code",
  "retention_unit_display",
  "container_description",
  "container_capacity_value",
  "container_capacity_unit_system",
  "container_capacity_unit_code",
  "container_capacity_unit_display",
  "container_minimum_volume_quantity_value",
  "container_minimum_volume_quantity_unit_system",
  "container_minimum_volume_quantity_unit_code",
  "container_minimum_volume_quantity_unit_display",
  "container_minimum_volume_string",
  "container_cap_system",
  "container_cap_code",
  "container_cap_display",
  "container_preparation",
];

export default function SpecimenDefinitionExport({
  facilityId,
}: SpecimenDefinitionExportProps) {
  if (!facilityId) return null;

  return (
    <ExportCard<SpecimenDefinitionRead>
      title="Export Specimen Definitions"
      description="Export all specimen definitions as a CSV file matching the import format."
      queryKey={["specimen-definitions", facilityId]}
      route={specimenDefinitionApi.listSpecimenDefinitions}
      pathParams={{ facilityId }}
      csvHeaders={CSV_HEADERS}
      mapRow={(item) => {
        const tt = item.type_tested;
        const col = item.collection;
        const prep = item.patient_preparation ?? [];
        const minVol = tt?.container?.minimum_volume;
        return [
          item.title ?? "",
          stripFacilitySlugPrefix(
            item.slug_config?.slug_value ?? item.slug ?? "",
          ),
          item.description ?? "",
          item.derived_from_uri ?? "",
          item.status ?? "",
          item.type_collected?.system ?? "",
          item.type_collected?.code ?? "",
          item.type_collected?.display ?? "",
          col?.code?.system ?? "",
          col?.code?.code ?? "",
          col?.code?.display ?? "",
          col?.quantity?.value ?? "",
          col?.quantity?.unit?.system ?? "",
          col?.quantity?.unit?.code ?? "",
          col?.quantity?.unit?.display ?? "",
          col?.method?.system ?? "",
          col?.method?.code ?? "",
          col?.method?.display ?? "",
          col?.body_site?.system ?? "",
          col?.body_site?.code ?? "",
          col?.body_site?.display ?? "",
          prep.map((c) => c.system).join(","),
          prep.map((c) => c.code).join(","),
          prep.map((c) => c.display).join(","),
          tt?.is_derived != null ? String(tt.is_derived) : "",
          tt?.preference ?? "",
          tt?.single_use != null ? String(tt.single_use) : "",
          tt?.requirement ?? "",
          tt?.retention_time?.value ?? "",
          tt?.retention_time?.unit?.system ?? "",
          tt?.retention_time?.unit?.code ?? "",
          tt?.retention_time?.unit?.display ?? "",
          tt?.container?.description ?? "",
          tt?.container?.capacity?.value ?? "",
          tt?.container?.capacity?.unit?.system ?? "",
          tt?.container?.capacity?.unit?.code ?? "",
          tt?.container?.capacity?.unit?.display ?? "",
          minVol?.quantity?.value ?? "",
          minVol?.quantity?.unit?.system ?? "",
          minVol?.quantity?.unit?.code ?? "",
          minVol?.quantity?.unit?.display ?? "",
          minVol?.string ?? "",
          tt?.container?.cap?.system ?? "",
          tt?.container?.cap?.code ?? "",
          tt?.container?.cap?.display ?? "",
          tt?.container?.preparation ?? "",
        ];
      }}
      filename={`specimen_definitions_export_${facilityId}.csv`}
      enabled={Boolean(facilityId)}
    />
  );
}
