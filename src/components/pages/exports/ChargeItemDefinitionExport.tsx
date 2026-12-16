import { monetaryComponentRef } from "@/components/pages/ChargeItemDefinition/utils";
import ExportCard from "@/components/shared/ExportCard";
import type { ChargeItemDefinitionRead } from "@/types/billing/chargeItemDefinition/chargeItemDefinition";
import chargeItemDefinitionApi from "@/types/billing/chargeItemDefinition/chargeItemDefinitionApi";
import { stripFacilitySlugPrefix } from "@/Utils/export";

interface ChargeItemDefinitionExportProps {
  facilityId?: string;
}

const CSV_HEADERS = [
  "title",
  "slug_value",
  "description",
  "purpose",
  "price",
  "category",
  "mrp",
  "purchase_price",
  "tax_codes",
  "discount_codes",
];

export default function ChargeItemDefinitionExport({
  facilityId,
}: ChargeItemDefinitionExportProps) {
  if (!facilityId) return null;

  return (
    <ExportCard<ChargeItemDefinitionRead>
      title="Export Charge Item Definitions"
      description="Export all charge item definitions as a CSV file matching the import format."
      queryKey={["charge-item-definition", facilityId]}
      route={chargeItemDefinitionApi.listChargeItemDefinition}
      pathParams={{ facilityId }}
      csvHeaders={CSV_HEADERS}
      mapRow={(item) => {
        const components = item.price_components ?? [];
        const basePrice =
          components.find((pc) => pc.monetary_component_type === "base")
            ?.amount ?? "";
        const informational = (code: string) =>
          components.find(
            (pc) =>
              pc.monetary_component_type === "informational" &&
              pc.code?.code === code,
          )?.amount ?? "";
        const refs = (type: string) =>
          components
            .filter((pc) => pc.monetary_component_type === type)
            .map(monetaryComponentRef)
            .join(";");
        const slugValue = stripFacilitySlugPrefix(
          item.slug_config?.slug_value ?? item.slug ?? "",
        );
        return [
          item.title ?? "",
          slugValue,
          item.description ?? "",
          item.purpose ?? "",
          String(basePrice),
          item.category?.title ?? "",
          String(informational("mrp")),
          String(informational("purchase_price")),
          refs("tax"),
          refs("discount"),
        ];
      }}
      filename={`charge_item_definitions_export_${facilityId}.csv`}
      enabled={Boolean(facilityId)}
    />
  );
}
