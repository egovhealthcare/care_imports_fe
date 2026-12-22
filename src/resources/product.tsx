import { format, parse as parseDate } from "date-fns";
import { useEffect, useState } from "react";

import { HttpError, request } from "@/apis/request";
import { LocationTreePicker } from "@/components/LocationTreePicker";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { MonetaryComponentType } from "@/types/base/monetaryComponent/monetaryComponent";
import { ResourceCategoryResourceType } from "@/types/base/resourceCategory/resourceCategory";
import {
  ChargeItemDefinitionStatus,
  type ChargeItemDefinitionBase,
  type ChargeItemDefinitionCreate,
} from "@/types/billing/chargeItemDefinition/chargeItemDefinition";
import chargeItemDefinitionApi from "@/types/billing/chargeItemDefinition/chargeItemDefinitionApi";
import { DeliveryOrderStatus } from "@/types/inventory/deliveryOrder/deliveryOrder";
import deliveryOrderApi from "@/types/inventory/deliveryOrder/deliveryOrderApi";
import {
  ProductStatusOptions,
  type ProductCreate,
  type ProductRead,
} from "@/types/inventory/product/product";
import productApi from "@/types/inventory/product/productApi";
import {
  ProductKnowledgeStatus,
  ProductKnowledgeType,
  type ProductKnowledgeBase,
  type ProductKnowledgeCreate,
} from "@/types/inventory/productKnowledge/productKnowledge";
import productKnowledgeApi from "@/types/inventory/productKnowledge/productKnowledgeApi";
import {
  SupplyDeliveryCondition,
  SupplyDeliveryStatus,
} from "@/types/inventory/supplyDelivery/supplyDelivery";
import supplyDeliveryApi from "@/types/inventory/supplyDelivery/supplyDeliveryApi";
import organizationApi from "@/types/organization/organizationApi";
import { sendBatch, writeRequest } from "@/Utils/batchWrites";
import { stripFacilitySlugPrefix } from "@/Utils/export";
import { batchFetchAll, normalize } from "@/Utils/importHelpers";
import { mutate } from "@/Utils/request/mutate";
import { upsertResourceCategories } from "@/Utils/resourceCategory";
import { runBatchedWrites } from "@/Utils/runBatchedWrites";
import { createSlug } from "@/Utils/slug";

import { mapInChunks } from "./pipeline";
import { column, opt, type CsvRecord, type ResourceSpec } from "./spec";

type Payload = Omit<ProductCreate, "product_knowledge">;

const TYPES = ["medication", "consumable"];
const DELIVERY_ORDER_SIZE = 100;

// A dependency is referenced by slug, or else by name (created when missing)
const ref = (slug: string, name: string) =>
  slug ? `slug:${slug}` : `name:${normalize(name)}`;
const pkRef = (r: CsvRecord) =>
  ref(r.product_knowledge_slug, r.product_knowledge_name || r.name);
const cidRef = (r: CsvRecord) =>
  r.charge_item_definition_slug || r.basePrice
    ? ref(
        r.charge_item_definition_slug,
        r.charge_item_definition_name || r.name,
      )
    : "";

function toIsoDate(value: string) {
  if (!value || /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = parseDate(value, "dd/MM/yyyy", new Date());
  return Number.isNaN(date.getTime()) ? undefined : format(date, "yyyy-MM-dd");
}

const number = (value: string) => (value ? Number(value) : undefined);

const packQuantity = (r: CsvRecord) =>
  (number(r.supplied_item_pack_quantity) ?? 0) *
  (number(r.supplied_item_pack_size) ?? 0);

// Blank inventoryQuantity is derived from the packs, as the backend does
const stockQuantity = (r: CsvRecord) =>
  r.inventoryQuantity || String(packQuantity(r) || 0);

function pkPayload(
  r: CsvRecord,
  slug: string,
  category: string,
  facilityId: string,
): ProductKnowledgeCreate {
  return {
    facility: facilityId,
    slug_value: slug,
    name: r.product_knowledge_name || r.name,
    status: ProductKnowledgeStatus.active,
    names: [],
    storage_guidelines: [],
    product_type: r.type as ProductKnowledgeType,
    base_unit: {
      system: "http://unitsofmeasure.org",
      code: "{count}",
      display: "count",
    },
    category,
    definitional: r.dosageFormCode
      ? {
          dosage_form: {
            system: "http://snomed.info/sct",
            code: r.dosageFormCode,
            display: r.dosageForm || r.dosageFormCode,
          },
          intended_routes: [],
          ingredients: [],
          nutrients: [],
          drug_characteristic: [],
        }
      : undefined,
  };
}

function cidPayload(
  r: CsvRecord,
  slug: string,
  category: string,
): ChargeItemDefinitionCreate {
  return {
    title: r.charge_item_definition_name || r.name,
    slug_value: slug,
    status: ChargeItemDefinitionStatus.active,
    can_edit_charge_item: true,
    discount_configuration: null,
    category,
    price_components: [
      {
        monetary_component_type: MonetaryComponentType.base,
        amount: r.basePrice,
      },
    ],
  };
}

const pkRefs = (pks: ProductKnowledgeBase[]) =>
  new Map(
    pks.flatMap((pk): [string, string][] => [
      [`slug:${pk.slug_config?.slug_value ?? pk.slug}`, pk.slug],
      [`name:${normalize(pk.name)}`, pk.slug],
    ]),
  );

const listPk = (queryParams: Record<string, string | boolean>) =>
  batchFetchAll<ProductKnowledgeBase>(
    productKnowledgeApi.listProductKnowledge,
    {
      queryParams,
    },
  );

const missingOn404 = (error: unknown) => {
  if (error instanceof HttpError && error.status === 404) return undefined;
  throw error;
};

// Above this many refs, listing all instance items is cheaper than looking each up
const INSTANCE_LOOKUP_LIMIT = 50;

/** Instance-level product knowledge for the refs a facility doesn't have; it is only linked, never changed */
async function instanceRefs(keys: string[]) {
  if (keys.length > INSTANCE_LOOKUP_LIMIT)
    return pkRefs(await listPk({ facility_is_null: true }));
  const found = await mapInChunks(
    keys,
    10,
    async (key): Promise<[string, string][]> => {
      const value = key.slice(5);
      if (key.startsWith("slug:")) {
        const pk = await request(productKnowledgeApi.retrieveProductKnowledge, {
          pathParams: { slug: `i-${value}` },
          silent: true,
        }).catch(missingOn404);
        return pk ? [[key, pk.slug]] : [];
      }
      // name search is fuzzy, so keep only an exact match
      const { results } = await request(
        productKnowledgeApi.listProductKnowledge,
        {
          queryParams: { facility_is_null: true, name: value, limit: 20 },
          silent: true,
        },
      );
      const pk = results.find((item) => normalize(item.name) === value);
      return pk ? [[key, pk.slug]] : [];
    },
  );
  return new Map(found.flat());
}

/** Finds each referenced dependency, creating the ones referenced by a name that doesn't exist yet */
async function resolve(
  rows: CsvRecord[],
  refOf: (r: CsvRecord) => string,
  facilityId: string,
  known: Map<string, string>,
  create: (r: CsvRecord, slug: string) => ReturnType<typeof writeRequest>,
) {
  const slugs = new Map<string, string>();
  const errors = new Map<string, string>();
  const missing = new Map<string, CsvRecord>();
  for (const r of rows) {
    const key = refOf(r);
    if (!key || slugs.has(key) || missing.has(key)) continue;
    if (known.has(key)) slugs.set(key, known.get(key)!);
    else if (key.startsWith("slug:"))
      slugs.set(key, `f-${facilityId}-${key.slice(5)}`);
    else missing.set(key, r);
  }
  const toCreate = [...missing.entries()];
  const requests = await Promise.all(
    toCreate.map(async ([key, r]) => create(r, await createSlug(key.slice(5)))),
  );
  const results = await runBatchedWrites(requests, sendBatch);
  results.forEach((result, k) => {
    const [key] = toCreate[k];
    if (result.ok) slugs.set(key, (result.data as { slug: string }).slug);
    else errors.set(key, result.reason);
  });
  return { slugs, errors };
}

function StockSetup({
  facilityId,
  options,
  onChange,
}: {
  facilityId?: string;
  options: Record<string, string>;
  onChange: (options: Record<string, string>) => void;
}) {
  const [suppliers, setSuppliers] = useState<{ id: string; name: string }[]>(
    [],
  );
  useEffect(() => {
    if (!facilityId) return;
    request(organizationApi.list, {
      pathParams: { facility_id: facilityId },
      queryParams: { limit: 500, org_type: "product_supplier" },
    })
      .then((r) => setSuppliers(r.results))
      .catch(() => setSuppliers([]));
  }, [facilityId]);

  return (
    <div className="flex flex-col gap-3 rounded border p-4">
      <p className="text-sm font-semibold">Stock (optional)</p>
      <p className="text-xs text-muted-foreground">
        Pick a destination location and supplier to add stock for rows with an
        inventoryQuantity.
      </p>
      <div className="flex flex-col gap-2 md:flex-row md:flex-wrap">
        <LocationTreePicker
          facilityId={facilityId!}
          value={options.location ?? ""}
          valueName={options.locationName ?? ""}
          onValueChange={(location, locationName) =>
            onChange({ ...options, location, locationName })
          }
          placeholder="Select location"
          className="w-full md:w-72"
        />
        <Select
          value={options.supplier ?? ""}
          onValueChange={(supplier) => onChange({ ...options, supplier })}
        >
          <SelectTrigger className="w-full md:w-72">
            <SelectValue placeholder="Select supplier" />
          </SelectTrigger>
          <SelectContent>
            {suppliers.map((s) => (
              <SelectItem key={s.id} value={s.id}>
                {s.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {!(options.location && options.supplier) && (
        <p className="text-xs text-amber-700">
          Without a location and supplier, products are created but stock is not
          added.
        </p>
      )}
    </div>
  );
}

async function addStock(
  created: { record: CsvRecord; id: string }[],
  facilityId: string,
  location: string,
  supplier: string,
) {
  const reasons: (string | undefined)[] = created.map(() => undefined);
  const stocked = created
    .map((item, k) => ({ ...item, k }))
    .filter((item) => Number(stockQuantity(item.record)) > 0);
  const today = new Date().toISOString().split("T")[0];

  for (let start = 0; start < stocked.length; start += DELIVERY_ORDER_SIZE) {
    const chunk = stocked.slice(start, start + DELIVERY_ORDER_SIZE);
    const name = `Product Import Batch ${start / DELIVERY_ORDER_SIZE + 1} — ${today}`;
    let order: { id: string };
    try {
      order = await mutate(deliveryOrderApi.createDeliveryOrder, {
        pathParams: { facilityId },
      })({
        name,
        status: DeliveryOrderStatus.pending,
        destination: location,
        supplier,
        note: "Automated delivery order from product import",
        extensions: {},
      });
    } catch (error) {
      const reason = `stock wasn't added: ${error instanceof Error ? error.message : "delivery order failed"}`;
      chunk.forEach((item) => (reasons[item.k] = reason));
      continue;
    }

    const results = await runBatchedWrites(
      chunk.map((item) =>
        writeRequest(supplyDeliveryApi.createSupplyDelivery, undefined, {
          status: SupplyDeliveryStatus.completed,
          supplied_item: item.id,
          supplied_item_quantity: stockQuantity(item.record),
          supplied_item_condition: SupplyDeliveryCondition.normal,
          order: order.id,
          extensions: {},
          total_purchase_price: number(item.record.total_purchase_price),
          supplied_item_pack_quantity: number(
            item.record.supplied_item_pack_quantity,
          ),
          supplied_item_pack_size: number(item.record.supplied_item_pack_size),
        }),
      ),
      sendBatch,
    );
    results.forEach((result, k) => {
      if (!result.ok)
        reasons[chunk[k].k] = `stock wasn't added: ${result.reason}`;
    });

    await mutate(deliveryOrderApi.updateDeliveryOrder, {
      pathParams: { facilityId, deliveryOrderId: order.id },
    })({
      id: order.id,
      name,
      status: DeliveryOrderStatus.completed,
      destination: location,
      note: "Completed via product import",
    }).catch(() => undefined); // the stock is in; the order just stays pending
  }
  return reasons;
}

export const product: ResourceSpec<ProductRead, Payload> = {
  name: "Product",
  plural: "Products",
  fileName: "products",
  description:
    "Upload a CSV to import products. Product knowledge and charge item definitions referenced by name are created when missing.",
  reviewNote:
    "Rows whose product knowledge and lot_number match an existing product update it, and get no new stock. Rows without a lot_number always create a product. Product knowledge marked (instance) is shared across facilities: it is linked, never changed.",

  required: ["name", "type"],
  optional: [
    "basePrice",
    "inventoryQuantity",
    "dosageForm",
    "dosageFormCode",
    "lot_number",
    "expiration_date",
    "standard_pack_size",
    "purchase_price",
    "product_knowledge_name",
    "charge_item_definition_name",
    "product_knowledge_slug",
    "charge_item_definition_slug",
    "total_purchase_price",
    "supplied_item_pack_quantity",
    "supplied_item_pack_size",
  ],
  review: [
    { header: "Name", value: column("name") },
    { header: "Type", value: column("type") },
    { header: "Price", value: ({ record }) => record.basePrice || "-" },
    { header: "Qty", value: ({ record }) => stockQuantity(record) },
    { header: "Lot", value: ({ record }) => record.lot_number || "-" },
    {
      header: "PK",
      value: ({ record }, { lookups }) =>
        (record.product_knowledge_slug ||
          record.product_knowledge_name ||
          record.name) +
        (lookups?.pkRefs.get(pkRef(record))?.startsWith("i-")
          ? " (instance)"
          : ""),
    },
  ],
  sample: [
    {
      name: "Paracetamol 500mg",
      type: "medication",
      basePrice: "12.5",
      inventoryQuantity: "100",
      dosageForm: "Tablet",
      dosageFormCode: "385055001",
      lot_number: "LOT-0001",
      expiration_date: "2027-12-31",
      standard_pack_size: "10",
      purchase_price: "8.50",
      product_knowledge_name: "Paracetamol",
      charge_item_definition_name: "Paracetamol Charge",
      total_purchase_price: "85",
      supplied_item_pack_quantity: "10",
      supplied_item_pack_size: "10",
    },
    {
      name: "Surgical Gloves",
      type: "consumable",
      inventoryQuantity: "250",
      product_knowledge_slug: "surgical-gloves-pk",
      charge_item_definition_slug: "surgical-gloves-cid",
    },
  ],
  setup: StockSetup,

  keyColumn: "lot_number",
  rowKey: (r) => (r.lot_number ? `${pkRef(r)}|${r.lot_number}` : ""),
  parse: (r) => {
    const errors: string[] = [];
    if (!r.name) errors.push("Name is required");
    if (!TYPES.includes(r.type)) {
      errors.push("Type must be 'medication' or 'consumable'");
    }
    if (!r.product_knowledge_name && !r.product_knowledge_slug) {
      errors.push(
        "Either product_knowledge_name or product_knowledge_slug is required",
      );
    }
    if (
      r.charge_item_definition_name &&
      !r.charge_item_definition_slug &&
      !r.basePrice
    ) {
      errors.push(
        "basePrice is required when charge_item_definition_name is provided without a slug",
      );
    }
    const expiration = toIsoDate(r.expiration_date);
    if (expiration === undefined) {
      errors.push("expiration_date must be YYYY-MM-DD or DD/MM/YYYY");
    }
    for (const field of [
      "inventoryQuantity",
      "standard_pack_size",
      "purchase_price",
      "total_purchase_price",
    ]) {
      const value = number(r[field]);
      if (value !== undefined && !(value >= 0)) {
        errors.push(`${field} must be a non-negative number`);
      }
    }
    for (const field of [
      "supplied_item_pack_quantity",
      "supplied_item_pack_size",
    ]) {
      const value = number(r[field]);
      if (value !== undefined && !(Number.isInteger(value) && value >= 1)) {
        errors.push(`${field} must be a whole number of at least 1`);
      }
    }
    if (r.dosageFormCode && !/^\d+$/.test(r.dosageFormCode)) {
      errors.push(
        "dosageFormCode must be a numeric SNOMED CT code (e.g. 385055001 for Tablet)",
      );
    }
    const packs = packQuantity(r);
    if (r.inventoryQuantity && packs && number(r.inventoryQuantity) !== packs) {
      errors.push(
        "inventoryQuantity must equal supplied_item_pack_quantity × supplied_item_pack_size (leave inventoryQuantity empty to derive it)",
      );
    }
    if (errors.length) return { errors };
    return {
      data: {
        status: ProductStatusOptions.active,
        extensions: {},
        batch: r.lot_number ? { lot_number: r.lot_number } : undefined,
        expiration_date: opt(expiration ?? ""),
        standard_pack_size: number(r.standard_pack_size),
        purchase_price: number(r.purchase_price),
      },
      errors,
    };
  },
  validate: async (rows, { facilityId }) => {
    const facility = pkRefs(
      await listPk({ facility: facilityId!, include_instance: false }),
    );
    const unresolved = [
      ...new Set(rows.map(({ record }) => pkRef(record))),
    ].filter((key) => !facility.has(key));
    // Facility items win over instance items with the same ref
    const refs = new Map([...(await instanceRefs(unresolved)), ...facility]);
    const errors = rows.flatMap(({ key, record }) => {
      if (refs.has(pkRef(record))) return [];
      if (record.product_knowledge_slug) {
        return [
          {
            key,
            reason: `Product knowledge not found: ${record.product_knowledge_slug}`,
          },
        ];
      }
      // dosageForm is only used when the row creates product knowledge
      if (record.dosageForm && !record.dosageFormCode) {
        return [
          {
            key,
            reason:
              "dosageForm needs a dosageFormCode: a SNOMED CT code from the Medication Form Codes valueset (e.g. 385055001 for Tablet)",
          },
        ];
      }
      return [];
    });
    return { errors, lookups: { pkRefs: refs } };
  },
  prepare: async (rows, { facilityId, lookups }) => {
    const records = rows.map((r) => r.record);
    const cids = await batchFetchAll<ChargeItemDefinitionBase>(
      chargeItemDefinitionApi.listChargeItemDefinition,
      { pathParams: { facilityId: facilityId! } },
    );
    const categories = async (
      resourceType: ResourceCategoryResourceType,
      names: string[],
      slugPrefix: string,
    ) => {
      const map = await upsertResourceCategories({
        facilityId: facilityId!,
        categories: names,
        resourceType,
        slugPrefix,
      });
      return (type: string) =>
        map.get(normalize(type === "medication" ? names[0] : names[1])) ?? "";
    };
    const [pkCategory, cidCategory] = await Promise.all([
      categories(
        ResourceCategoryResourceType.product_knowledge,
        ["Medicines", "Consumables"],
        "pk",
      ),
      categories(
        ResourceCategoryResourceType.charge_item_definition,
        ["Medications", "Consumables"],
        "cid",
      ),
    ]);

    const pk = await resolve(
      records,
      pkRef,
      facilityId!,
      lookups!.pkRefs,
      (r, slug) =>
        writeRequest(
          productKnowledgeApi.createProductKnowledge,
          undefined,
          pkPayload(r, slug, pkCategory(r.type), facilityId!),
        ),
    );
    const cid = await resolve(
      records,
      cidRef,
      facilityId!,
      new Map(cids.map((c) => [`name:${normalize(c.title)}`, c.slug])),
      (r, slug) =>
        writeRequest(
          chargeItemDefinitionApi.createChargeItemDefinition,
          { facilityId: facilityId! },
          cidPayload(r, slug, cidCategory(r.type)),
        ),
    );
    return {
      lookups: {
        pk: pk.slugs,
        pkErrors: pk.errors,
        cid: cid.slugs,
        cidErrors: cid.errors,
      },
    };
  },

  listRequest: ({ facilityId }) => ({
    route: productApi.listProduct,
    pathParams: { facilityId: facilityId! },
  }),
  matchKey: (r, { lookups }) =>
    r.lot_number ? `${lookups?.pk.get(pkRef(r))}|${r.lot_number}` : "",
  keyOf: (read) =>
    read.batch?.lot_number
      ? `${read.product_knowledge.slug}|${read.batch.lot_number}`
      : `${read.id}|`,
  toRecord: (read) => ({
    name: read.product_knowledge?.name ?? "",
    type: read.product_knowledge?.product_type ?? "",
    basePrice: String(
      read.charge_item_definition?.price_components?.find(
        (pc) => pc.monetary_component_type === MonetaryComponentType.base,
      )?.amount ?? "",
    ),
    inventoryQuantity: "",
    dosageForm:
      read.product_knowledge?.definitional?.dosage_form?.display ?? "",
    dosageFormCode:
      read.product_knowledge?.definitional?.dosage_form?.code ?? "",
    lot_number: read.batch?.lot_number ?? "",
    expiration_date: read.expiration_date ?? "",
    standard_pack_size: read.standard_pack_size?.toString() ?? "",
    purchase_price: read.purchase_price?.toString() ?? "",
    product_knowledge_name: read.product_knowledge?.name ?? "",
    charge_item_definition_name: read.charge_item_definition?.title ?? "",
    product_knowledge_slug: read.product_knowledge
      ? (read.product_knowledge.slug_config?.slug_value ??
        stripFacilitySlugPrefix(read.product_knowledge.slug))
      : "",
    charge_item_definition_slug: read.charge_item_definition
      ? stripFacilitySlugPrefix(read.charge_item_definition.slug)
      : "",
    // Delivery columns: not on the product
    total_purchase_price: "",
    supplied_item_pack_quantity: "",
    supplied_item_pack_size: "",
  }),
  write: ({ record, payload }, existing, { facilityId, lookups }) => {
    const pk = lookups?.pk.get(pkRef(record));
    if (!pk) {
      throw new Error(
        `Product knowledge wasn't created: ${lookups?.pkErrors.get(pkRef(record)) ?? "not found"}`,
      );
    }
    const cidKey = cidRef(record);
    const cid = cidKey ? lookups?.cid.get(cidKey) : undefined;
    if (cidKey && !cid) {
      throw new Error(
        `Charge item definition wasn't created: ${lookups?.cidErrors.get(cidKey) ?? "not found"}`,
      );
    }
    const body = {
      ...payload,
      product_knowledge: pk,
      charge_item_definition: cid,
    };
    return existing
      ? writeRequest(
          productApi.updateProduct,
          { facilityId: facilityId!, productId: existing.id },
          { ...body, id: existing.id },
        )
      : writeRequest(
          productApi.createProduct,
          { facilityId: facilityId! },
          body,
        );
  },
  finish: async (created, { facilityId, options }) =>
    options?.location && options.supplier
      ? addStock(created, facilityId!, options.location, options.supplier)
      : created.map(() => undefined),
};
