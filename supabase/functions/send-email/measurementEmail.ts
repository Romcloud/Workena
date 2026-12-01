type MeasurementField = {
  id: string;
  label: string;
  type: "text" | "number" | "select" | "boolean";
  scope: "measurement" | "window";
  active?: boolean;
  options?: Array<{ value: string; label: string }>;
};

export type MeasurementEmailData = {
  customerName?: string;
  orderTitle?: string;
  controlType?: string;
  color?: string;
  boxType?: string;
  revealType?: string;
  sidePanels?: boolean;
  controls?: string;
  controlsOther?: string;
  windows?: Array<{ room?: string; width?: string; height?: string; size_mode?: string; area?: string; guide_type?: string; note?: string }>;
  measurementFields?: MeasurementField[];
  customFieldValues?: Record<string, string | boolean>;
  customWindowValues?: Array<Record<string, string | boolean>>;
  customerEmail?: string;
  customerPhone?: string;
  createdAt?: string;
};

function valueLabel(field: MeasurementField, value: string | boolean) {
  if (field.type === "boolean" && typeof value === "boolean") return value ? "Áno" : "Nie";
  return field.options?.find((option) => option.value === value)?.label ?? String(value);
}

export function renderMeasurementEmail(
  data: MeasurementEmailData,
  layout: (title: string, body: string) => string,
  escapeHtml: (value: string) => string,
): { subject: string; html: string } {
  const controlLabels: Record<string, string> = { MANUAL: "Manuál", IO: "iO", WT: "WT", SOLAR: "Solar", TAHOMA: "Tahoma" };
  const boxLabels: Record<string, string> = { SURFACE: "Priznaný", RECESSED: "Podomietkový" };
  const revealLabels: Record<string, string> = { STRAIGHT: "Rovná", OPEN: "Otvorená", OTHER: "Iná" };
  const guideLabels: Record<string, string> = { S: "Typ S", Z: "Typ Z", O: "Typ O", STF: "Typ STF", STF2: "Typ STF2" };
  const controlCount = data.controls === "NONE" ? "Nie"
    : data.controls === "OTHER" ? `Iné${data.controlsOther ? `: ${data.controlsOther}` : ""}`
    : data.controls === "1" ? "1 ovládač"
    : ["2", "3", "4"].includes(data.controls ?? "") ? `${data.controls} ovládače`
    : data.controls ? `${data.controls} ovládačov` : "";
  const configured = data.customFieldValues !== undefined;
  const fields = (scope: MeasurementField["scope"], values: Record<string, string | boolean> | undefined) => {
    const definitions = (data.measurementFields ?? []).filter((field) => field.scope === scope);
    const labels = definitions.flatMap((field) => {
      const value = values?.[field.id];
      return value !== undefined && value !== ""
        ? [`<strong>${escapeHtml(field.label)}:</strong> ${escapeHtml(valueLabel(field, value))}`]
        : [];
    });
    const knownIds = new Set(definitions.map((field) => field.id));
    for (const [id, value] of Object.entries(values ?? {})) {
      if (!knownIds.has(id) && value !== "") {
        labels.push(`<strong>${escapeHtml(id)}:</strong> ${escapeHtml(typeof value === "boolean" ? value ? "Áno" : "Nie" : value)}`);
      }
    }
    return labels.join("<br/>");
  };
  const technicalDetails = configured
    ? fields("measurement", data.customFieldValues)
    : `<strong>Typ ovládania:</strong> ${escapeHtml(controlLabels[data.controlType ?? ""] ?? data.controlType ?? "")}<br/>
      <strong>Farba:</strong> ${escapeHtml(data.color ?? "")}<br/>
      <strong>Typ boxu:</strong> ${escapeHtml(boxLabels[data.boxType ?? ""] ?? data.boxType ?? "")}<br/>
      <strong>Typ špalety:</strong> ${escapeHtml(revealLabels[data.revealType ?? ""] ?? data.revealType ?? "")}<br/>
      <strong>Bočnice:</strong> ${data.sidePanels ? "Áno" : "Nie"}<br/>
      <strong>Počet ovládačov:</strong> ${escapeHtml(controlCount)}`;
  const windowRows = (data.windows ?? []).map((window, index) => `
    <tr>
      <td style="padding:8px;border:1px solid #e7e9f2;">${index + 1}. ${escapeHtml(window.room ?? "")}</td>
      <td style="padding:8px;border:1px solid #e7e9f2;">${window.size_mode === "area" && window.area
        ? `${escapeHtml(window.area)} m²`
        : `${escapeHtml(window.width ?? "")} × ${escapeHtml(window.height ?? "")} mm`}</td>
      <td style="padding:8px;border:1px solid #e7e9f2;">${configured
        ? fields("window", data.customWindowValues?.[index]) || "—"
        : escapeHtml(guideLabels[window.guide_type ?? ""] ?? window.guide_type ?? "")}</td>
      <td style="padding:8px;border:1px solid #e7e9f2;">${escapeHtml(window.note || "—")}</td>
    </tr>`).join("");
  const name = (data.customerName || data.orderTitle || "zákazka").replace(/[\r\n]+/g, " ").slice(0, 180);
  return {
    subject: `Zameranie – ${name}`,
    html: layout("Záznam zo zamerania", `
      <p>Dobrý deň,</p>
      <p><strong>Zákazník:</strong> ${escapeHtml(data.customerName ?? "") || "—"}<br/><strong>Zákazka:</strong> ${escapeHtml(data.orderTitle ?? "Zákazka")}</p>
      <p>${technicalDetails ? `${technicalDetails}<br/>` : ""}<strong>Kontakt:</strong> ${escapeHtml([data.customerEmail, data.customerPhone].filter(Boolean).join(" · ") || "—")}</p>
      <h2 style="font-size:16px;">Priestory</h2>
      <table style="width:100%;border-collapse:collapse;font-size:13px;">
        <thead><tr><th style="padding:8px;border:1px solid #e7e9f2;">Priestor</th><th style="padding:8px;border:1px solid #e7e9f2;">Rozmer / plocha</th><th style="padding:8px;border:1px solid #e7e9f2;">Parametre</th><th style="padding:8px;border:1px solid #e7e9f2;">Poznámka</th></tr></thead>
        <tbody>${windowRows}</tbody>
      </table>
      <p style="font-size:12px;color:#6b7280;">Vytvorené: ${escapeHtml(data.createdAt ?? "")}</p>
    `),
  };
}
