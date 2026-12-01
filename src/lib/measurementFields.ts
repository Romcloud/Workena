import type { MeasurementCustomFields, MeasurementField } from "./types";

export function snapshotMeasurementFields(
  fields: MeasurementField[],
  values: MeasurementCustomFields,
  previousFields: MeasurementField[] = [],
): MeasurementField[] {
  const definitions = new Map(previousFields.map((field) => [field.id, field]));
  for (const field of fields) {
    if (field.active || !definitions.has(field.id)) definitions.set(field.id, field);
  }
  return [...definitions.values()].flatMap((field) => {
    const recorded = field.scope === "measurement"
      ? [values.values?.[field.id]]
      : (values.windows ?? []).map((window) => window[field.id]);
    const filled = recorded.filter((value) => value !== undefined && value !== "");
    if (!filled.length) return [];
    const selected = new Set(filled);
    return [{
      ...field,
      ...(field.options ? { options: field.options.filter((option) => selected.has(option.value)) } : {}),
    }];
  });
}
