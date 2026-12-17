import {
  pkColumnGroupCells,
  pkCsvHeaders,
} from "@/components/pages/ProductKnowledge/utils";
import ExportCard from "@/components/shared/ExportCard";
import type { ProductKnowledgeBase } from "@/types/inventory/productKnowledge/productKnowledge";
import productKnowledgeApi from "@/types/inventory/productKnowledge/productKnowledgeApi";
import { MAX_COLUMN_GROUPS } from "@/Utils/columnGroups";
import {
  stripFacilitySlugPrefix,
  stripInstanceSlugPrefix,
} from "@/Utils/export";

interface ProductKnowledgeExportProps {
  facilityId?: string;
}

const CSV_HEADERS = pkCsvHeaders(MAX_COLUMN_GROUPS);

export default function ProductKnowledgeExport({
  facilityId,
}: ProductKnowledgeExportProps) {
  return (
    <ExportCard<ProductKnowledgeBase>
      title="Export Product Knowledge"
      description="Export all product knowledge as a CSV file matching the import format."
      queryKey={["product-knowledge", facilityId]}
      route={productKnowledgeApi.listProductKnowledge}
      queryParams={facilityId ? { facility: facilityId } : undefined}
      csvHeaders={CSV_HEADERS}
      mapRow={(item) => {
        const slug = facilityId
          ? stripFacilitySlugPrefix(
              item.slug_config?.slug_value ?? item.slug ?? "",
            )
          : stripInstanceSlugPrefix(
              item.slug_config?.slug_value ?? item.slug ?? "",
            );
        const routes = item.definitional?.intended_routes ?? [];
        const routeCodes = routes.map((r) => r.code ?? "").join(",");
        const routeDisplays = routes.map((r) => r.display ?? "").join(",");

        return [
          item.category?.title ?? "",
          slug,
          item.name ?? "",
          item.product_type ?? "",
          item.code?.display ?? "",
          item.code?.code ?? "",
          item.base_unit?.display ?? "",
          item.definitional?.dosage_form?.display ?? "",
          item.definitional?.dosage_form?.code ?? "",
          routeCodes,
          routeDisplays,
          item.alternate_identifier ?? "",
          item.status ?? "",
          ...pkColumnGroupCells(
            item.names,
            item.storage_guidelines,
            MAX_COLUMN_GROUPS,
          ),
        ];
      }}
      filename={`product_knowledge_export_${facilityId ? facilityId : "instance"}.csv`}
    />
  );
}
