import careConfig from "@careConfig";

import { request } from "@/apis/request";
import {
  TERMINOLOGY_SYSTEMS,
  ValueSetStatus,
  type ValueSetCreate,
  type ValueSetInclude,
  type ValueSetRead,
} from "@/types/valueSet/valueset";
import valueSetApi from "@/types/valueSet/valueSetApi";
import { writeRequest } from "@/Utils/batchWrites";
import { parseCsvText } from "@/Utils/csv";
import { isUrlSafeSlug } from "@/Utils/slug";

import { recordsFrom } from "./pipeline";
import type { CsvRecord, InputRow, ResourceSpec } from "./spec";

const REQUIRED = ["name", "slug", "compose_type", "system", "entry_type"];
const OPTIONAL = [
  "description",
  "code",
  "display",
  "filter_property",
  "filter_op",
  "filter_value",
];

const SYSTEMS: string[] = Object.values(TERMINOLOGY_SYSTEMS);
const OPERATORS = [
  "=",
  "is-a",
  "descendent-of",
  "is-not-a",
  "regex",
  "in",
  "not-in",
  "generalizes",
  "child-of",
  "descendent-leaf",
  "exists",
];

const sig = (system: string, code: string) => `${system}|${code}`;

function entryErrors(e: CsvRecord): string[] {
  const errors: string[] = [];
  if (!e.compose_type) errors.push("Missing compose_type");
  else if (!["include", "exclude"].includes(e.compose_type))
    errors.push(
      `Invalid compose_type "${e.compose_type}". Allowed: include, exclude`,
    );
  if (!e.system) errors.push("Missing system");
  else if (!SYSTEMS.includes(e.system))
    errors.push(`Invalid system "${e.system}". Allowed: ${SYSTEMS.join(", ")}`);
  if (!e.entry_type) errors.push("Missing entry_type");
  else if (!["concept", "filter"].includes(e.entry_type))
    errors.push(
      `Invalid entry_type "${e.entry_type}". Allowed: concept, filter`,
    );
  if (e.entry_type === "concept" && !e.code)
    errors.push("Missing code for concept entry");
  if (e.entry_type === "filter") {
    if (!e.filter_property)
      errors.push("Missing filter_property for filter entry");
    if (!e.filter_op) errors.push("Missing filter_op for filter entry");
    else if (!OPERATORS.includes(e.filter_op))
      errors.push(
        `Invalid op value "${e.filter_op}". Allowed values are ${JSON.stringify(OPERATORS)}`,
      );
    if (!e.filter_value) errors.push("Missing filter_value for filter entry");
  }
  return errors;
}

function toCompose(entries: CsvRecord[]) {
  const items = new Map<string, ValueSetInclude>();
  for (const e of entries) {
    const key = `${e.compose_type}|${e.system}`;
    let item = items.get(key);
    if (!item) {
      item = {
        system: e.system,
        concept: [],
        filter: [],
        version:
          e.system === TERMINOLOGY_SYSTEMS.SNOMED && careConfig.snomedUrl
            ? careConfig.snomedUrl
            : undefined,
      };
      items.set(key, item);
    }
    if (e.entry_type === "concept")
      item.concept!.push({ code: e.code, display: e.display });
    else
      item.filter!.push({
        property: e.filter_property,
        op: e.filter_op,
        value: e.filter_value,
      });
  }
  const of = (type: string) =>
    [...items].filter(([k]) => k.startsWith(`${type}|`)).map(([, v]) => v);
  return { include: of("include"), exclude: of("exclude") };
}

const entriesOf = (p: ValueSetCreate) =>
  [...p.compose.include, ...p.compose.exclude].reduce(
    (n, i) => n + (i.concept?.length ?? 0) + (i.filter?.length ?? 0),
    0,
  );

function toRows(vs: ValueSetRead): CsvRecord[] {
  const base = { name: vs.name, slug: vs.slug, description: vs.description };
  const rows = (items: ValueSetInclude[] | undefined, compose_type: string) =>
    (items ?? []).flatMap((item) => [
      ...(item.concept ?? []).map((c) => ({
        ...base,
        compose_type,
        system: item.system,
        entry_type: "concept",
        code: c.code,
        display: c.display ?? "",
      })),
      ...(item.filter ?? []).map((f) => ({
        ...base,
        compose_type,
        system: item.system,
        entry_type: "filter",
        filter_property: f.property,
        filter_op: f.op,
        filter_value: f.value,
      })),
    ]);
  return [
    ...rows(vs.compose?.include, "include"),
    ...rows(vs.compose?.exclude, "exclude"),
  ];
}

const SAMPLE: [string, string, string, string, string, string, string][] = [
  [
    "glucose-tests",
    "Glucose Tests",
    "Blood glucose test codes",
    "include",
    "http://loinc.org",
    "concept",
    "2345-7",
  ],
  [
    "glucose-tests",
    "Glucose Tests",
    "",
    "include",
    "http://loinc.org",
    "concept",
    "2339-0",
  ],
  [
    "glucose-tests",
    "Glucose Tests",
    "",
    "include",
    "http://unitsofmeasure.org",
    "concept",
    "mg/dL",
  ],
  [
    "diabetes-diagnosis",
    "Diabetes Diagnosis",
    "Diabetes mellitus related SNOMED codes",
    "include",
    "http://snomed.info/sct",
    "concept",
    "73211009",
  ],
  [
    "diabetes-diagnosis",
    "Diabetes Diagnosis",
    "",
    "include",
    "http://snomed.info/sct",
    "concept",
    "44054006",
  ],
  [
    "common-vitals",
    "Common Vitals",
    "Vital sign observation codes",
    "include",
    "http://loinc.org",
    "concept",
    "8867-4",
  ],
  [
    "common-vitals",
    "Common Vitals",
    "",
    "include",
    "http://loinc.org",
    "concept",
    "8310-5",
  ],
];

export const valueSet: ResourceSpec<ValueSetRead, ValueSetCreate> = {
  name: "Value Set",
  plural: "Value Sets",
  fileName: "valuesets",
  description:
    "Upload a CSV with one row per concept or filter; rows sharing a slug form one value set. Concept codes are verified before review.",

  required: REQUIRED,
  optional: OPTIONAL,
  review: [
    { header: "Name", value: ({ record }) => record.name },
    { header: "Slug", value: ({ record }) => record.slug },
    {
      header: "Entries",
      value: ({ payload }) => (payload ? String(entriesOf(payload)) : ""),
    },
  ],
  sample: [
    ...SAMPLE.map(
      ([slug, name, description, compose_type, system, entry_type, code]) => ({
        name,
        slug,
        description,
        compose_type,
        system,
        entry_type,
        code,
      }),
    ),
    {
      name: "Lab Panel Filters",
      slug: "lab-panel-filters",
      description: "Lab tests filtered by class",
      compose_type: "include",
      system: "http://loinc.org",
      entry_type: "filter",
      filter_property: "CLASS",
      filter_op: "is-a",
      filter_value: "CHEM",
    },
    {
      name: "Lab Panel Filters",
      slug: "lab-panel-filters",
      compose_type: "exclude",
      system: "http://loinc.org",
      entry_type: "filter",
      filter_property: "STATUS",
      filter_op: "=",
      filter_value: "DEPRECATED",
    },
  ],

  keyColumn: "slug",
  combine: (files) => {
    if (files.length !== 1) return { error: "Upload one CSV file" };
    const { headers, rows } = parseCsvText(files[0].text);
    if (headers.length === 0)
      return { error: "CSV is empty or missing headers" };
    const read = recordsFrom(headers, rows, REQUIRED, [
      ...REQUIRED,
      ...OPTIONAL,
    ]);
    if ("error" in read) return read;

    const bySlug = new Map<string, InputRow>();
    const out: InputRow[] = [];
    read.records.forEach((record, i) => {
      const entry = { ...record, _row: String(i + 2) };
      const group = record.slug ? bySlug.get(record.slug) : undefined;
      if (group) {
        group.groups!.entries.push(entry);
        group.record.name ||= record.name;
        group.record.description ||= record.description;
        return;
      }
      const row: InputRow = {
        record: { ...record },
        rowIndex: i + 2,
        raw: rows[i],
        groups: { entries: [entry] },
      };
      if (record.slug) bySlug.set(record.slug, row);
      out.push(row);
    });
    return { rows: out };
  },
  parse: (r, _ctx, groups) => {
    const entries = groups?.entries ?? [];
    const errors: string[] = [];
    if (!r.slug) errors.push("Missing slug");
    else if (!isUrlSafeSlug(r.slug))
      errors.push(
        `slug "${r.slug}" contains invalid characters (only lowercase letters, digits, hyphens, and underscores are allowed)`,
      );
    if (!r.name)
      errors.push(`No name provided for valueset with slug "${r.slug}"`);
    for (const e of entries) {
      for (const error of entryErrors(e))
        errors.push(`Row ${e._row}: ${error}`);
    }

    const types = new Map<string, Set<string>>();
    for (const e of entries) {
      const key = `${e.compose_type}|${e.system}`;
      types.set(key, (types.get(key) ?? new Set()).add(e.entry_type));
    }
    for (const [key, set] of types) {
      if (set.size > 1) {
        const [composeType, system] = key.split("|");
        errors.push(
          `Cannot mix concept and filter entries for system "${system}" in ${composeType} group`,
        );
      }
    }
    if (errors.length) return { errors };

    return {
      errors,
      data: {
        name: r.name,
        slug: r.slug,
        description: r.description,
        status: ValueSetStatus.ACTIVE,
        disable_composition: false,
        auth_context: "instance",
        inherited: false,
        compose: toCompose(entries),
      },
    };
  },
  validate: async (rows) => {
    const codes = new Map<string, { system: string; code: string }>();
    for (const { payload } of rows) {
      for (const item of [
        ...payload!.compose.include,
        ...payload!.compose.exclude,
      ]) {
        for (const c of item.concept ?? [])
          codes.set(sig(item.system, c.code), {
            system: item.system,
            code: c.code,
          });
      }
    }

    const display = new Map<string, string>();
    const invalid = new Map<string, string>();
    const unique = [...codes.values()];
    for (let i = 0; i < unique.length; i += 5) {
      await Promise.all(
        unique.slice(i, i + 5).map(({ system, code }) =>
          request(valueSetApi.lookup, { body: { system, code } })
            .then((res) =>
              display.set(
                sig(system, code),
                res?.metadata?.display ?? res?.metadata?.name ?? "",
              ),
            )
            .catch((error) =>
              invalid.set(
                sig(system, code),
                error instanceof Error ? error.message : "lookup failed",
              ),
            ),
        ),
      );
    }

    const errors = rows.flatMap(({ key, payload }) =>
      [...payload!.compose.include, ...payload!.compose.exclude].flatMap(
        (item) =>
          (item.concept ?? [])
            .filter((c) => invalid.has(sig(item.system, c.code)))
            .map((c) => ({
              key,
              reason: `Code "${c.code}" not found in system "${item.system}": ${invalid.get(sig(item.system, c.code))}`,
            })),
      ),
    );
    return { errors, lookups: { display } };
  },

  listRequest: () => ({
    route: valueSetApi.list,
    queryParams: { auth_context: "instance" },
  }),
  keyOf: (read) => read.slug,
  toRecord: (read) => toRows(read)[0] ?? { name: read.name, slug: read.slug },
  exportFiles: (items) => [
    {
      name: "valuesets",
      headers: [...REQUIRED, ...OPTIONAL],
      rows: items.flatMap(toRows),
    },
  ],
  write: ({ payload }, existing, ctx) => {
    const withDisplay = (items: ValueSetInclude[]) =>
      items.map((item) => ({
        ...item,
        concept: item.concept?.map((c) => ({
          ...c,
          display:
            ctx.lookups?.display?.get(sig(item.system, c.code)) || c.display,
        })),
      }));
    const body = {
      ...payload,
      compose: {
        include: withDisplay(payload.compose.include),
        exclude: withDisplay(payload.compose.exclude),
      },
    };
    return existing
      ? writeRequest(
          valueSetApi.update,
          { id: existing.id },
          { ...body, id: existing.id },
        )
      : writeRequest(valueSetApi.create, {}, body);
  },
};
