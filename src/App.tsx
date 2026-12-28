import {
  ArrowLeft,
  ArrowRight,
  Building2,
  CalendarDays,
  Camera,
  CheckCircle2,
  CircleHelp,
  Clock3,
  ClipboardList,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Coffee,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  History,
  Home,
  LayoutGrid,
  LayoutDashboard,
  List,
  LogOut,
  Megaphone,
  Mail,
  MapPin,
  Maximize2,
  MessageCircle,
  Minimize2,
  Navigation,
  Paperclip,
  Palmtree,
  Pencil,
  Phone,
  Plane,
  Play,
  Plus,
  Printer,
  RefreshCw,
  Ruler,
  Search,
  Settings,
  ShieldCheck,
  Square,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { PushNotificationSettings, removeDevicePushSubscription } from "./PushNotificationSettings";
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase, supabaseConfigurationError } from "./lib/supabase";
import type { AbsenceRequest, AbsenceStatus, AbsenceType, AdminCompanyRow, AttendanceBreak, AttendanceShift, Company, CompanyJoinRequest, CompanyPlan, CompanySearchResult, Customer, CustomerStatus, EntryStatus, MeasurementCustomFields, MeasurementField, MeasurementType, Membership, PaymentPlan, PaymentRequest, Photo, Role, TeamAnnouncement, VehicleTrip, WorkEntry, WorkOrder, WorkOrderAssignment, WorkOrderMeasurement, WorkOrderMeasurementPhoto, WorkOrderMeasurementWindow, WorkOrderPhoto, WorkOrderStatus, WorkOrderType } from "./lib/types";
import { TermsOfService } from "./TermsOfService";
import { PrivacyPolicy } from "./PrivacyPolicy";
import { GOOGLE_SHEETS_APPS_SCRIPT } from "./lib/googleSheetsAppsScript";
import { getCustomerBulkEmail, getCustomerContacts } from "./lib/customerContacts";
import { filterCustomers } from "./lib/customerFilters";
import { snapshotMeasurementFields } from "./lib/measurementFields";

type WorkspaceMembership = Membership & { company: Company };
type Page = "dashboard" | "attendance" | "workOrders" | "measurements" | "customers" | "trips" | "reports" | "team" | "history" | "profile" | "terms" | "privacy" | "admin";
type PhotoView = Photo & { url: string };
type GoogleCalendarDisplayEvent = {
  id: string;
  summary: string;
  description: string;
  location: string;
  htmlLink: string;
  workOrderId?: string | null;
  start: { date?: string; dateTime?: string };
  end: { date?: string; dateTime?: string };
};
type GoogleSheetsConnectionStatus = {
  connected: boolean;
  configured: boolean;
  lastSyncAt: string | null;
  webAppUrl: string | null;
};

const PHOTO_BUCKET = "work-photos";
const MAX_PHOTO_BYTES = 8 * 1024 * 1024;
const MAX_PHOTOS = 10;
const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
const WORK_ORDER_PHOTO_BUCKET = "work-order-photos";
const WORK_ORDER_MEASUREMENT_PHOTO_BUCKET = "work-order-measurement-photos";
const ABSENCE_ATTACHMENT_BUCKET = "absence-attachments";
const GOPAY_TEST_MODE = import.meta.env.VITE_GOPAY_TEST_MODE === "true";
const PAYMENT_IBAN = "SK5811000000002948309028";
const PAYMENT_BENEFICIARY = "Roman Chlebovec - ROVOLT";

const describeCustomerPieSlice = (startAngle: number, endAngle: number, radius = 62) => {
  const point = (angle: number) => {
    const radians = angle * Math.PI / 180;
    return { x: 100 + radius * Math.cos(radians), y: 68 + radius * Math.sin(radians) };
  };
  const start = point(startAngle);
  const end = point(endAngle);
  const largeArc = endAngle - startAngle > 180 ? 1 : 0;
  return `M 100 68 L ${start.x} ${start.y} A ${radius} ${radius} 0 ${largeArc} 1 ${end.x} ${end.y} Z`;
};

const getCustomerPieOffset = (startAngle: number, endAngle: number, distance = 5) => {
  const radians = ((startAngle + endAngle) / 2) * Math.PI / 180;
  return { x: Math.cos(radians) * distance, y: Math.sin(radians) * distance };
};

const getCustomerPieConnectorPoint = (startAngle: number, endAngle: number) => {
  const radians = ((startAngle + endAngle) / 2) * Math.PI / 180;
  return { x: 215 + Math.cos(radians) * 72, y: 96 + Math.sin(radians) * 42 };
};
const PAYMENT_PLAN_DETAILS: Record<PaymentPlan, { name: string; amount: number }> = {
  BASIC: { name: "Basic", amount: 19 },
  PRO: { name: "Pro", amount: 39 },
  TEAM: { name: "Team", amount: 69 },
};
const LOGIN_EMAIL_ALIASES: Record<string, string> = {
  "test@workena.eu": "info@rovolt.sk",
};
const COMPANY_PLAN_LABELS: Record<CompanyPlan, string> = {
  FREE: "Free",
  BASIC: "Basic",
  PRO: "Pro",
  TEAM: "Team",
};
const PLAN_COMPANY_LIMIT: Record<CompanyPlan, number> = {
  FREE: 2,
  BASIC: 2,
  PRO: 3,
  TEAM: 5,
};
const PLAN_EMPLOYEE_LIMIT: Record<CompanyPlan, number | null> = {
  FREE: 2,
  BASIC: 10,
  PRO: 30,
  TEAM: null,
};
const PLAN_FEATURE_NOTES: Record<CompanyPlan, string> = {
  FREE: "Max. 2 zamestnanci, bez možnosti prideľovať zákazky.",
  BASIC: "Max. 10 zamestnancov, bez možnosti prideľovať zákazky.",
  PRO: "Max. 30 zamestnancov a možnosť prideľovať zákazky.",
  TEAM: "Neobmedzený počet zamestnancov, zákazky a všetky výhody.",
};

type WorkOrderPhotoView = WorkOrderPhoto & { url: string };
type WorkOrderMeasurementPhotoView = WorkOrderMeasurementPhoto & { url: string };
type WorkOrderPhotoFiles = Record<string, { BEFORE: File[]; AFTER: File[] }>;
const MEASUREMENT_CONTROL_TYPES = [
  { value: "MANUAL", label: "Manuál" },
  { value: "IO", label: "iO" },
  { value: "WT", label: "WT" },
  { value: "SOLAR", label: "Solar" },
  { value: "TAHOMA", label: "Tahoma" },
] as const;
const MEASUREMENT_CONTROL_LABELS: Record<WorkOrderMeasurement["control_type"], string> = Object.fromEntries(
  MEASUREMENT_CONTROL_TYPES.map(({ value, label }) => [value, label]),
) as Record<WorkOrderMeasurement["control_type"], string>;
const MEASUREMENT_BOX_LABELS: Record<WorkOrderMeasurement["box_type"], string> = {
  SURFACE: "Priznaný",
  RECESSED: "Podomietkový",
};
const MEASUREMENT_REVEAL_LABELS: Record<WorkOrderMeasurement["reveal_type"], string> = {
  STRAIGHT: "Rovná",
  OPEN: "Otvorená",
  OTHER: "Iná",
};
const MEASUREMENT_GUIDE_LABELS: Record<WorkOrderMeasurementWindow["guide_type"], string> = {
  S: "Typ S",
  Z: "Typ Z",
  O: "Typ O",
  STF: "Typ STF",
  STF2: "Typ STF2",
};

function errorText(error: unknown) {
  return error instanceof Error ? error.message : "Požiadavku sa nepodarilo dokončiť. Skúste to znova.";
}

function normalizeMeasurementFields(fields: MeasurementField[]): MeasurementField[] {
  return fields.map((field) => ({
    id: field.id.trim(),
    label: field.label.trim(),
    type: field.type,
    scope: field.scope,
    required: field.required ?? false,
    active: field.active ?? true,
    ...(field.type === "select" ? {
      options: (field.options ?? []).map((option) => {
        const label = option.label.trim();
        return { value: option.value.trim() || label, label };
      }),
    } : {}),
  }));
}

function authEmailForLogin(email: string) {
  const normalizedEmail = email.trim().toLowerCase();
  return LOGIN_EMAIL_ALIASES[normalizedEmail] ?? normalizedEmail;
}

async function functionErrorText(error: unknown) {
  if (error instanceof Error && "context" in error && error.context instanceof Response) {
    const responseText = await error.context.clone().text();
    let payload: unknown;
    try {
      payload = JSON.parse(responseText);
    } catch {
      return responseText || error.message;
    }
    if (typeof payload !== "object" || payload === null) return responseText || error.message;
    const body = payload as { error?: unknown; failures?: unknown };
    const message = typeof body.error === "string" ? body.error : error.message;
    const failures = Array.isArray(body.failures)
      ? body.failures.filter((failure): failure is string => typeof failure === "string")
      : [];
    return failures.length ? `${message} ${failures.join("; ")}` : message;
  }
  return errorText(error);
}

function googleSheetsErrorMessage(message: string) {
  if (/Unexpected token ['"]?</i.test(message) || /<!doctype html|<html[\s>]/i.test(message)) {
    return "Google vrátil prihlasovaciu alebo chybovú stránku namiesto odpovede skriptu. V Apps Scripte otvorte Nasadiť → Spravovať nasadenia → Upraviť (ceruzka), nastavte „Spúšťať ako: Ja“ a „Kto má prístup: Všetci (Anyone)“, vyberte „Nová verzia“ a kliknite Nasadiť. Potom skopírujte novú URL webovej aplikácie končiacu na /exec a nahraďte ňou URL vo Workene. Ak možnosť „Všetci (Anyone)“ chýba, musí ju povoliť správca Google Workspace.";
  }
  if (/Google Apps Script vrátil chybu (401|403)/.test(message)) {
    return "Google odmietol prístup k skriptu. V Apps Scripte otvorte Nasadiť → Spravovať nasadenia → Upraviť (ceruzka), nastavte „Spúšťať ako: Ja“ a „Kto má prístup: Všetci (Anyone)“, vyberte „Nová verzia“ a kliknite Nasadiť. Potom v Workene použite URL webovej aplikácie končiacu na /exec. Ak možnosť „Všetci (Anyone)“ chýba, blokuje ju nastavenie Google Workspace.";
  }
  return message;
}

type EmailTemplate = "company_welcome" | "company_join_request" | "license_requested" | "payment_confirmed" | "payment_reminder" | "admin_custom" | "maintenance_notice";

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character] ?? character);
}

function measurementControlsLabel(controls: WorkOrderMeasurement["controls"], other?: string | null) {
  if (controls === "NONE") return "Nie";
  if (controls === "OTHER") return `Iné${other ? `: ${other}` : ""}`;
  if (controls === "1") return "1 ovládač";
  return ["2", "3", "4"].includes(controls) ? `${controls} ovládače` : `${controls} ovládačov`;
}

function measurementFieldValueLabel(field: MeasurementField, value: string | boolean | undefined) {
  if (value === undefined || value === "") return "—";
  if (field.type === "boolean") return value ? "Áno" : "Nie";
  return field.options?.find((option) => option.value === value)?.label ?? String(value);
}

type MeasurementDraft = {
  values: Record<string, string>;
  windowIndexes: number[];
  spaceModes: Record<number, "dimensions" | "area">;
  updatedAt: string;
};

type WorkOrderCustomerMatch = Pick<Customer, "id" | "full_name" | "location">;

function measurementDraftKey(companyId: string, userId: string, orderId: string | null, customerId: string | null, typeId?: string, createsCustomer = false) {
  const target = orderId ? `order-${orderId}` : createsCustomer ? "new-customer" : `customer-${customerId ?? "unknown"}`;
  return `workena-measurement-draft:${companyId}:${userId}:${target}${typeId ? `:type-${typeId}` : ""}`;
}

function measurementSpaceSizeLabel(space: WorkOrderMeasurementWindow) {
  return space.size_mode === "area" && space.area
    ? `${space.area} m²`
    : `${space.width} × ${space.height} mm`;
}

function workOrderSortTime(order: WorkOrder) {
  return order.performed_at
    ? new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Europe/Bratislava" }).format(new Date(order.performed_at))
    : order.starts_at?.slice(0, 5) ?? "00:00";
}

function measurementLegacyValues(measurement: WorkOrderMeasurement): MeasurementCustomFields {
  return {
    configured: true,
    values: {
      control_type: measurement.control_type,
      color: measurement.color,
      box_type: measurement.box_type,
      reveal_type: measurement.reveal_type,
      side_panels: measurement.side_panels,
      controls: measurement.controls,
      controls_other: measurement.controls_other ?? "",
    },
    windows: measurement.windows.map((window) => ({ guide_type: window.guide_type })),
  };
}

function measurementFileName(order: WorkOrder | null, measurement: WorkOrderMeasurement, customer: Customer | null) {
  const name = order?.customer_name || customer?.full_name || order?.title || "Zameranie";
  return `zameranie-${name.replace(/[^a-z0-9_-]+/gi, "-").replace(/^-|-$/g, "") || order?.id || customer?.id || measurement.id}`;
}

async function downloadMeasurementPdf(order: WorkOrder | null, measurement: WorkOrderMeasurement, customer: Customer | null, fields: MeasurementField[] = []) {
  const [{ default: pdfMake }, { default: fonts }] = await Promise.all([
    import("pdfmake/build/pdfmake"),
    import("pdfmake/build/vfs_fonts"),
  ]);
  const name = order?.customer_name || customer?.full_name || order?.title || "Zameranie";
  const recordedFields = measurement.custom_fields?.fields ?? fields;
  pdfMake.createPdf({
    content: [
      { text: "Záznam zo zamerania", style: "title" },
      { text: `${order ? "Zákazka" : "Zákazník"}: ${name}${order?.customer_name ? ` · ${order.title}` : ""}` },
      ...(measurement.custom_fields?.type_name ? [{ text: `Typ merania: ${measurement.custom_fields.type_name}` }] : []),
      { text: `Vytvorené ${new Date(measurement.created_at).toLocaleString("sk-SK")}`, margin: [0, 0, 0, 12] },
      { text: "Technické údaje", style: "heading" },
      ...(measurement.custom_fields?.configured
        ? recordedFields.filter((field) => field.scope === "measurement").map((field) => ({
          text: `${field.label}: ${measurementFieldValueLabel(field, measurement.custom_fields?.values?.[field.id])}`,
          margin: [0, 0, 0, 4] as [number, number, number, number],
        }))
        : [
          `Typ ovládania: ${MEASUREMENT_CONTROL_LABELS[measurement.control_type]}`,
          `Farba: ${measurement.color}`,
          `Typ boxu: ${MEASUREMENT_BOX_LABELS[measurement.box_type]}`,
          `Typ špalety: ${MEASUREMENT_REVEAL_LABELS[measurement.reveal_type]}`,
          `Bočnice: ${measurement.side_panels ? "Áno" : "Nie"}`,
          `Počet ovládačov: ${measurementControlsLabel(measurement.controls, measurement.controls_other)}`,
        ].map((text) => ({ text, margin: [0, 0, 0, 4] as [number, number, number, number] }))),
      { text: `Kontakt: ${[measurement.customer_email, measurement.customer_phone].filter(Boolean).join(" · ") || "—"}`, margin: [0, 0, 0, 4] },
      { text: "Priestory", style: "heading" },
      ...measurement.windows.flatMap((item, index) => [
        { text: `${index + 1}. ${item.room}`, bold: true, margin: [0, 8, 0, 3] as [number, number, number, number] },
        { text: `Rozmer: ${measurementSpaceSizeLabel(item)}` },
        ...(measurement.custom_fields?.configured
          ? recordedFields.filter((field) => field.scope === "window").map((field) => ({
            text: `${field.label}: ${measurementFieldValueLabel(field, measurement.custom_fields?.windows?.[index]?.[field.id])}`,
          }))
          : [{ text: `Typ vodiacej lišty: ${MEASUREMENT_GUIDE_LABELS[item.guide_type]}` }]),
        { text: `Poznámka: ${item.note || "—"}` },
      ]),
    ],
    styles: { title: { fontSize: 20, bold: true, color: "#315b43", margin: [0, 0, 0, 12] }, heading: { fontSize: 14, bold: true, margin: [0, 12, 0, 6] } },
    defaultStyle: { fontSize: 10 },
  }, undefined, undefined, fonts).download(`${measurementFileName(order, measurement, customer)}.pdf`);
}

function downloadMeasurementReport(
  order: WorkOrder | null,
  measurement: WorkOrderMeasurement,
  customer: Customer | null = null,
  fields: MeasurementField[] = [],
) {
  const reportName = order?.customer_name || customer?.full_name || order?.title || "Zameranie";
  const recordedFields = measurement.custom_fields?.fields ?? fields;
  const rows = measurement.windows.map((window, index) => `
    <tr>
      <td>${index + 1}. ${escapeHtml(window.room)}</td>
      <td>${escapeHtml(measurementSpaceSizeLabel(window))}</td>
      <td>${measurement.custom_fields?.configured
        ? recordedFields.filter((field) => field.scope === "window")
          .map((field) => `${escapeHtml(field.label)}: ${escapeHtml(measurementFieldValueLabel(field, measurement.custom_fields?.windows?.[index]?.[field.id]))}`).join("<br>") || "—"
        : escapeHtml(MEASUREMENT_GUIDE_LABELS[window.guide_type])}</td>
      <td>${escapeHtml(window.note || "—")}</td>
    </tr>`).join("");
  const html = `<!doctype html>
<html lang="sk"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Zameranie – ${escapeHtml(reportName)}</title>
<style>body{font:15px/1.5 Arial,sans-serif;max-width:900px;margin:40px auto;padding:0 20px;color:#243128}h1{color:#315b43}h2{margin-top:30px;font-size:18px}dl{display:grid;grid-template-columns:180px 1fr;gap:8px}dt{color:#657366}dd{margin:0;font-weight:600}table{width:100%;border-collapse:collapse;margin-top:12px}th,td{text-align:left;padding:9px;border:1px solid #dfe6de}th{background:#f1f6f0}small{color:#738073}@media print{body{margin:0}}</style>
<h1>Záznam zo zamerania</h1>
${measurement.custom_fields?.type_name ? `<p><strong>Typ merania:</strong> ${escapeHtml(measurement.custom_fields.type_name)}</p>` : ""}
<p><strong>${order ? "Zákazka" : "Zákazník"}:</strong> ${escapeHtml(reportName)}${order?.customer_name ? ` · ${escapeHtml(order.title)}` : ""}</p>
<p><small>Vytvorené ${escapeHtml(new Date(measurement.created_at).toLocaleString("sk-SK"))}</small></p>
<h2>Technické údaje</h2>
<dl>
${measurement.custom_fields?.configured
  ? recordedFields.filter((field) => field.scope === "measurement").map((field) => `<dt>${escapeHtml(field.label)}</dt><dd>${escapeHtml(measurementFieldValueLabel(field, measurement.custom_fields?.values?.[field.id]))}</dd>`).join("")
  : `<dt>Typ ovládania</dt><dd>${escapeHtml(MEASUREMENT_CONTROL_LABELS[measurement.control_type])}</dd>
<dt>Farba</dt><dd>${escapeHtml(measurement.color)}</dd>
<dt>Typ boxu</dt><dd>${escapeHtml(MEASUREMENT_BOX_LABELS[measurement.box_type])}</dd>
<dt>Typ špalety</dt><dd>${escapeHtml(MEASUREMENT_REVEAL_LABELS[measurement.reveal_type])}</dd>
<dt>Bočnice</dt><dd>${measurement.side_panels ? "Áno" : "Nie"}</dd>
<dt>Počet ovládačov</dt><dd>${escapeHtml(measurementControlsLabel(measurement.controls, measurement.controls_other))}</dd>`}
<dt>Kontakt</dt><dd>${escapeHtml([measurement.customer_email, measurement.customer_phone].filter(Boolean).join(" · ") || "—")}</dd>
</dl>
<h2>Priestory</h2>
<table><thead><tr><th>Priestor</th><th>Rozmer / plocha</th><th>Parametre</th><th>Poznámka</th></tr></thead><tbody>${rows}</tbody></table>
</html>`;
  const objectUrl = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = `${measurementFileName(order, measurement, customer)}.html`;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

async function sendTransactionalEmail(
  client: typeof supabase,
  template: EmailTemplate,
  to: string,
  data: Record<string, string | number | undefined>,
) {
  if (!client || !to) return;
  try {
    await client.functions.invoke("send-email", { body: { template, to, data } });
  } catch {
    // Email delivery is best-effort and should never block the main action.
  }
}

function initials(name: string) {
  return name.trim().slice(0, 1).toLocaleUpperCase("sk");
}

function dateLabel(value: string) {
  return new Intl.DateTimeFormat("sk-SK", { day: "numeric", month: "short", year: "numeric" }).format(new Date(value));
}

function normalizeSearch(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLocaleLowerCase("sk");
}

function localDateKey(value: string | Date) {
  const date = typeof value === "string" ? new Date(value) : value;
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function googleCalendarEventDateRange(event: GoogleCalendarDisplayEvent) {
  const start = event.start.date ?? (event.start.dateTime ? localDateKey(event.start.dateTime) : "");
  const endDate = event.end.date ?? (event.end.dateTime ? localDateKey(new Date(new Date(event.end.dateTime).getTime() - 1)) : start);
  if (event.end.date) {
    return { start, end: previousCalendarDate(endDate) };
  }
  return { start, end: endDate };
}

function googleCalendarEventTime(event: GoogleCalendarDisplayEvent) {
  if (event.start.date) return "Celý deň";
  if (!event.start.dateTime) return "";
  const formatTime = (value: string) => new Intl.DateTimeFormat("sk-SK", { hour: "2-digit", minute: "2-digit" }).format(new Date(value));
  return `${formatTime(event.start.dateTime)} – ${event.end.dateTime ? formatTime(event.end.dateTime) : "—"}`;
}

function previousCalendarDate(day: string) {
  const date = new Date(`${day}T12:00:00`);
  date.setDate(date.getDate() - 1);
  return localDateKey(date);
}

function hoursLabel(value: number) {
  return new Intl.NumberFormat("sk-SK", { maximumFractionDigits: 2 }).format(Number(value));
}

function dateTimeLocal(value?: string) {
  const date = value ? new Date(value) : new Date();
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function timeLabel(value: string) {
  return new Intl.DateTimeFormat("sk-SK", { hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}

function durationLabel(milliseconds: number) {
  const totalMinutes = Math.max(0, Math.floor(milliseconds / 60_000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${hours} h ${String(minutes).padStart(2, "0")} min`;
}

function attendanceDuration(
  shift: AttendanceShift,
  breaks: AttendanceBreak[],
  now: number,
  rangeStart = Number.NEGATIVE_INFINITY,
  rangeEnd = Number.POSITIVE_INFINITY,
) {
  const shiftStart = Math.max(new Date(shift.started_at).getTime(), rangeStart);
  const shiftEnd = Math.min(shift.ended_at ? new Date(shift.ended_at).getTime() : now, rangeEnd);
  const elapsed = Math.max(0, shiftEnd - shiftStart);
  const breakDuration = breaks.reduce((total, pause) => {
    const pauseStart = Math.max(new Date(pause.started_at).getTime(), shiftStart);
    const pauseEnd = Math.min(pause.ended_at ? new Date(pause.ended_at).getTime() : now, shiftEnd);
    return total + Math.max(0, pauseEnd - pauseStart);
  }, 0);
  return Math.max(0, elapsed - breakDuration);
}

function roleName(role: Role) {
  return role === "OWNER" ? "Vlastník" : role === "MANAGER" ? "Vedúci" : role === "ACCOUNTANT" ? "Účtovník" : "Zamestnanec";
}

function memberRoleLabel(member: Membership) {
  const taskLabels = [
    member.is_sales_lead ? "Vedúci predaja" : "",
    member.is_installation_lead ? "Vedúci montážnikov" : "",
  ].filter(Boolean);
  const baseLabel = member.role === "ACCOUNTANT"
    ? `Účtovník ${member.is_employee ? "zamestnaný" : "externý"}`
    : member.role === "EMPLOYEE" && member.is_external
      ? "Zamestnanec externý"
      : roleName(member.role);
  return taskLabels.length ? `${baseLabel} · ${taskLabels.join(" · ")}` : baseLabel;
}

function statusName(status: EntryStatus) {
  return status === "APPROVED" ? "Schválené" : status === "REJECTED" ? "Vrátené" : "Čaká na kontrolu";
}

function workOrderStatusName(status: WorkOrderStatus) {
  return status === "DONE"
    ? "Dokončené"
    : status === "WORKING"
      ? "Pracuje sa"
      : status === "MEASURED"
        ? "Zamerané"
        : status === "IN_PROGRESS"
          ? "Rozpracované"
          : "Pridelené";
}

const WORK_ORDER_TYPE_LABELS: Record<WorkOrderType, string> = {
  MEASUREMENT: "Zameranie",
  INSTALLATION: "Montáž",
  REPAIR: "Oprava",
  OTHER: "Iné",
};

function customerStatusName(status: CustomerStatus) {
  return status === "APPROVED" ? "Schválená" : status === "REJECTED" ? "Zamietnutá" : "Bez odpovede";
}

const ABSENCE_TYPE_LABELS: Record<AbsenceType, string> = {
  VACATION: "Dovolenka",
  HOME_OFFICE: "Home office",
  OUT_OF_OFFICE: "Mimo práce",
  OTHER: "Iné",
};

const ABSENCE_TYPE_ICONS: Record<AbsenceType, typeof Palmtree> = {
  VACATION: Palmtree,
  HOME_OFFICE: Home,
  OUT_OF_OFFICE: Plane,
  OTHER: CircleHelp,
};

function absenceStatusName(status: AbsenceStatus) {
  return status === "APPROVED" ? "Schválené" : status === "REJECTED" ? "Zamietnuté" : status === "CANCELLED" ? "Zrušené" : "Čaká na schválenie";
}

function csvCell(value: string | number | null | undefined) {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^[\t\r ]*[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function reportMonthKey(value: string | null) {
  return value ? localDateKey(value).slice(0, 7) : "";
}

function monthBounds(month: string) {
  const start = new Date(`${month}-01T00:00:00`);
  const end = new Date(start);
  end.setMonth(end.getMonth() + 1);
  return { start, end };
}

const sleep = (milliseconds: number) => new Promise((resolve) => window.setTimeout(resolve, milliseconds));

async function geocodeSlovakAddress(address: string) {
  const params = new URLSearchParams({ format: "jsonv2", limit: "1", countrycodes: "sk", q: address });
  const response = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
    headers: { "Accept-Language": "sk" },
  });
  if (!response.ok) throw new Error(`Mapové vyhľadávanie zlyhalo (HTTP ${response.status}).`);
  const results = (await response.json()) as Array<{ lat: string; lon: string; display_name?: string }>;
  const location = results[0];
  if (!location) throw new Error(`Adresu „${address}“ sa nepodarilo nájsť na Slovensku.`);
  return { lat: location.lat, lon: location.lon };
}

async function openStreetMapRoadDistance(origin: string, destination: string) {
  const from = await geocodeSlovakAddress(origin);
  await sleep(1100);
  const to = await geocodeSlovakAddress(destination);
  const response = await fetch(
    `https://router.project-osrm.org/route/v1/driving/${from.lon},${from.lat};${to.lon},${to.lat}?overview=false&alternatives=false&steps=false`,
  );
  if (!response.ok) throw new Error(`Výpočet cestnej trasy zlyhal (HTTP ${response.status}).`);
  const route = (await response.json()) as { code: string; routes?: Array<{ distance: number }> };
  if (route.code !== "Ok" || !route.routes?.[0]) {
    throw new Error("Cestnú trasu sa nepodarilo vypočítať. Skontrolujte adresy alebo zadajte kilometre ručne.");
  }
  return Math.round((route.routes[0].distance / 1000) * 100) / 100;
}

async function openStreetMapMultiLegDistance(points: string[]) {
  let total = 0;
  for (let index = 0; index < points.length - 1; index += 1) {
    if (index > 0) await sleep(1100);
    total += await openStreetMapRoadDistance(points[index], points[index + 1]);
  }
  return Math.round(total * 100) / 100;
}

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [showEmailLogin, setShowEmailLogin] = useState(false);
  const [showEmailRegistration, setShowEmailRegistration] = useState(false);
  const [showPasswordReset, setShowPasswordReset] = useState(false);
  const [passwordResetSent, setPasswordResetSent] = useState(false);
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(false);
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [registrationPassword, setRegistrationPassword] = useState("");
  const [registrationPasswordConfirmation, setRegistrationPasswordConfirmation] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newPasswordConfirmation, setNewPasswordConfirmation] = useState("");
  const [profileCurrentPassword, setProfileCurrentPassword] = useState("");
  const [profileNewPassword, setProfileNewPassword] = useState("");
  const [profileNewPasswordConfirmation, setProfileNewPasswordConfirmation] = useState("");
  const [profilePasswordError, setProfilePasswordError] = useState("");
  const [profilePasswordNotice, setProfilePasswordNotice] = useState("");
  const [memberships, setMemberships] = useState<WorkspaceMembership[]>([]);
  const [companyId, setCompanyId] = useState("");
  const [companyJoinMode, setCompanyJoinMode] = useState<"create" | "join">("create");
  const [companySearchName, setCompanySearchName] = useState("");
  const [companySearchResults, setCompanySearchResults] = useState<CompanySearchResult[]>([]);
  const [joinRequests, setJoinRequests] = useState<CompanyJoinRequest[]>([]);
  const [entries, setEntries] = useState<WorkEntry[]>([]);
  const [roster, setRoster] = useState<Membership[]>([]);
  const [attendanceShifts, setAttendanceShifts] = useState<AttendanceShift[]>([]);
  const [attendanceBreaks, setAttendanceBreaks] = useState<AttendanceBreak[]>([]);
  const [workOrders, setWorkOrders] = useState<WorkOrder[]>([]);
  const [workOrderMeasurementIds, setWorkOrderMeasurementIds] = useState<string[]>([]);
  const [measurementCustomerIds, setMeasurementCustomerIds] = useState<string[]>([]);
  const [selectedMeasurementOrderId, setSelectedMeasurementOrderId] = useState<string | null>(null);
  const [selectedMeasurementCustomerId, setSelectedMeasurementCustomerId] = useState<string | null>(null);
  const [showMeasurementPicker, setShowMeasurementPicker] = useState(false);
  const [measurementPickerMode, setMeasurementPickerMode] = useState<"ORDER" | "CUSTOMER" | "NEW_CUSTOMER">("ORDER");
  const [measurementCreatesCustomer, setMeasurementCreatesCustomer] = useState(false);
  const [measurementCreatedCustomer, setMeasurementCreatedCustomer] = useState<Customer | null>(null);
  const [measurementPickerTargetId, setMeasurementPickerTargetId] = useState("");
  const [workOrderMeasurements, setWorkOrderMeasurements] = useState<WorkOrderMeasurement[]>([]);
  const [measurementLoading, setMeasurementLoading] = useState(false);
  const [measurementCustomerContactLookup, setMeasurementCustomerContactLookup] = useState<{
    orderId: string;
    loading: boolean;
    details: string | null;
  } | null>(null);
  const [measurementSavedRecordId, setMeasurementSavedRecordId] = useState<string | null>(null);
  const [editingMeasurement, setEditingMeasurement] = useState<WorkOrderMeasurement | null>(null);
  const [measurementPhotos, setMeasurementPhotos] = useState<WorkOrderMeasurementPhotoView[]>([]);
  const [pendingMeasurementPhotos, setPendingMeasurementPhotos] = useState<File[]>([]);
  const [measurementDraft, setMeasurementDraft] = useState<MeasurementDraft | null>(null);
  const [measurementDraftHydrationKey, setMeasurementDraftHydrationKey] = useState("");
  const [measurementWindowIndexes, setMeasurementWindowIndexes] = useState<number[]>([0]);
  const [measurementSpaceModes, setMeasurementSpaceModes] = useState<Record<number, "dimensions" | "area">>({});
  const [measurementFields, setMeasurementFields] = useState<MeasurementField[]>([]);
  const [measurementTypes, setMeasurementTypes] = useState<MeasurementType[]>([]);
  const [selectedMeasurementTypeId, setSelectedMeasurementTypeId] = useState("");
  const [draftMeasurementFields, setDraftMeasurementFields] = useState<MeasurementField[]>([]);
  const [showMeasurementSettings, setShowMeasurementSettings] = useState(false);
  const [measurementSettingsBusy, setMeasurementSettingsBusy] = useState(false);
  const [showMeasurementTypeSettings, setShowMeasurementTypeSettings] = useState(false);
  const [draftMeasurementTypeId, setDraftMeasurementTypeId] = useState<string | null>(null);
  const [draftMeasurementTypeName, setDraftMeasurementTypeName] = useState("");
  const [draftMeasurementTypeIncludesEmail, setDraftMeasurementTypeIncludesEmail] = useState(true);
  const [draftMeasurementTypeIncludesPhone, setDraftMeasurementTypeIncludesPhone] = useState(true);
  const [teamAnnouncements, setTeamAnnouncements] = useState<TeamAnnouncement[]>([]);
  const [editingAnnouncementId, setEditingAnnouncementId] = useState<string | null>(null);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [workOrderPhotos, setWorkOrderPhotos] = useState<WorkOrderPhotoView[]>([]);
  const [pendingWorkOrderPhotos, setPendingWorkOrderPhotos] = useState<WorkOrderPhotoFiles>({});
  const [vehicleTrips, setVehicleTrips] = useState<VehicleTrip[]>([]);
  const [absenceRequests, setAbsenceRequests] = useState<AbsenceRequest[]>([]);
  const [absenceType, setAbsenceType] = useState<AbsenceType>("VACATION");
  const [absenceTimeLimited, setAbsenceTimeLimited] = useState(false);
  const [paymentRequests, setPaymentRequests] = useState<PaymentRequest[]>([]);
  const [selectedPaymentRequestId, setSelectedPaymentRequestId] = useState<string | null>(null);
  const [isPlatformAdmin, setIsPlatformAdmin] = useState(false);
  const [adminCompanies, setAdminCompanies] = useState<AdminCompanyRow[]>([]);
  const [adminBusy, setAdminBusy] = useState(false);
  const [adminError, setAdminError] = useState("");
  const [adminNotice, setAdminNotice] = useState("");
  const [tripMonth, setTripMonth] = useState(() => localDateKey(new Date().toISOString()).slice(0, 7));
  const [tripOrigin, setTripOrigin] = useState("");
  const [tripDestination, setTripDestination] = useState("");
  const [tripRoundTrip, setTripRoundTrip] = useState(false);
  const [tripDistance, setTripDistance] = useState("");
  const [tripMapDistance, setTripMapDistance] = useState<number | null>(null);
  const [tripDistanceSource, setTripDistanceSource] = useState<"MAP" | "MANUAL" | "MAP_EDITED">("MANUAL");
  const [tripMapBusy, setTripMapBusy] = useState(false);
  const [tripNotice, setTripNotice] = useState("");
  const [showTripForm, setShowTripForm] = useState(false);
  const [editingTrip, setEditingTrip] = useState<VehicleTrip | null>(null);
  const [tripStops, setTripStops] = useState<string[]>([]);
  const [tripReturnDestination, setTripReturnDestination] = useState("");
  const [tripDifferentReturn, setTripDifferentReturn] = useState(false);
  const [attendanceMonth, setAttendanceMonth] = useState(() => localDateKey(new Date().toISOString()).slice(0, 7));
  const [workOrderMonth, setWorkOrderMonth] = useState(() => localDateKey(new Date()).slice(0, 7));
  const [reportEmployeeId, setReportEmployeeId] = useState("ALL");
  const [reportDataType, setReportDataType] = useState<"ALL" | "ATTENDANCE" | "TRIPS" | "WORK_ORDERS">("ALL");
  const [attendanceNow, setAttendanceNow] = useState(Date.now());
  const [page, setPage] = useState<Page>(() => {
    if (new URLSearchParams(window.location.search).get("open") === "work-orders") {
      window.history.replaceState(null, "", window.location.pathname + window.location.hash);
      return "workOrders";
    }
    if (window.location.hash === "#obchodne-podmienky") return "terms";
    if (window.location.hash === "#ochrana-osobnych-udajov") return "privacy";
    const savedPage = window.localStorage.getItem("workena-page");
    const pages: Page[] = ["dashboard", "attendance", "workOrders", "customers", "trips", "reports", "team", "history", "profile", "terms", "privacy", "admin"];
    return pages.includes(savedPage as Page) ? savedPage as Page : "dashboard";
  });
  const [customerSearch, setCustomerSearch] = useState("");
  const [customerOwnerId, setCustomerOwnerId] = useState("ALL");
  const [customerSort, setCustomerSort] = useState<"DEFAULT" | "RESPONSE">("DEFAULT");
  const [customerStatusFilter, setCustomerStatusFilter] = useState<"ALL" | CustomerStatus>("ALL");
  const [customerDateFrom, setCustomerDateFrom] = useState("");
  const [customerDateTo, setCustomerDateTo] = useState("");
  const [customerResponseChartVisible, setCustomerResponseChartVisible] = useState(true);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [showCustomerForm, setShowCustomerForm] = useState(false);
  const [showCustomerSheetsModal, setShowCustomerSheetsModal] = useState(false);
  const [editingOrderId, setEditingOrderId] = useState<string | null>(null);
  const [expandedWorkOrderId, setExpandedWorkOrderId] = useState<string | null>(null);
  const [workOrderPopupId, setWorkOrderPopupId] = useState<string | null>(null);
  const [workOrderTab, setWorkOrderTab] = useState("SENT");
  const [workOrderSort, setWorkOrderSort] = useState<"DUE" | "ASSIGNED">("DUE");
  const [workOrderDateFilter, setWorkOrderDateFilter] = useState("");
  const [workOrderSearch, setWorkOrderSearch] = useState("");
  const [measurementSearch, setMeasurementSearch] = useState("");
  const [calendarVisible, setCalendarVisible] = useState(true);
  const [showCompletedCalendarOrders, setShowCompletedCalendarOrders] = useState(false);
  const [googleCalendarEventsVisible, setGoogleCalendarEventsVisible] = useState(() => (
    window.localStorage.getItem("workena-google-calendar-events-visible") !== "false"
  ));
  const [showWorkOrderForm, setShowWorkOrderForm] = useState(false);
  const [workOrderCustomerSearch, setWorkOrderCustomerSearch] = useState("");
  const [workOrderSelectedCustomerId, setWorkOrderSelectedCustomerId] = useState("");
  const [workOrderCustomerMatches, setWorkOrderCustomerMatches] = useState<WorkOrderCustomerMatch[]>([]);
  const [selectedAssigneeIds, setSelectedAssigneeIds] = useState<string[]>([""]);
  const [editingAssigneeIds, setEditingAssigneeIds] = useState<string[]>([]);
  const [calendarExpanded, setCalendarExpanded] = useState(false);
  const [calendarEmployeeFilter, setCalendarEmployeeFilter] = useState("MINE");
  const [calendarDisplayMode, setCalendarDisplayMode] = useState<"COMPACT" | "DETAIL">(() => (
    window.localStorage.getItem("workena-calendar-display-mode") === "DETAIL" ? "DETAIL" : "COMPACT"
  ));
  const [selectedCalendarOrder, setSelectedCalendarOrder] = useState<WorkOrder | null>(null);
  const [selectedCalendarAbsence, setSelectedCalendarAbsence] = useState<AbsenceRequest | null>(null);
  const [selectedGoogleCalendarEvent, setSelectedGoogleCalendarEvent] = useState<GoogleCalendarDisplayEvent | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingAttendanceShift, setEditingAttendanceShift] = useState<{ id: string; startedAt: string; endedAt: string } | null>(null);
  const [showLunchBreakPrompt, setShowLunchBreakPrompt] = useState(false);
  const [editingScheduleOrderId, setEditingScheduleOrderId] = useState<string | null>(null);
  const [profileFullName, setProfileFullName] = useState("");
  const [expandedEmployeeId, setExpandedEmployeeId] = useState<string | null>(null);
  const [editingEntry, setEditingEntry] = useState<WorkEntry | null>(null);
  const [pendingPhotos, setPendingPhotos] = useState<File[]>([]);
  const [showEntryForm, setShowEntryForm] = useState(false);
  const [attendanceEmployeeFilter, setAttendanceEmployeeFilter] = useState("ALL");
  const [newMemberType, setNewMemberType] = useState("EMPLOYEE");
  const [pendingAbsenceAttachment, setPendingAbsenceAttachment] = useState<File | null>(null);
  const [showAbsenceForm, setShowAbsenceForm] = useState(false);
  const [previewPlan, setPreviewPlan] = useState<PaymentPlan | "">("");
  const [gopayTestMessage, setGopayTestMessage] = useState("");
  const [newCompanyName, setNewCompanyName] = useState("");
  const [billingName, setBillingName] = useState("");
  const [billingIco, setBillingIco] = useState("");
  const [billingDic, setBillingDic] = useState("");
  const [billingIcDph, setBillingIcDph] = useState("");
  const [billingAddress, setBillingAddress] = useState("");
  const [adminEmailTargetId, setAdminEmailTargetId] = useState<string | null>(null);
  const [adminMaintenanceOpen, setAdminMaintenanceOpen] = useState(false);
  const [historyMonth, setHistoryMonth] = useState(() => localDateKey(new Date().toISOString()).slice(0, 7));
  const [googleCalendarConnected, setGoogleCalendarConnected] = useState(false);
  const [googleCalendarBusy, setGoogleCalendarBusy] = useState(false);
  const [googleCalendarExpanded, setGoogleCalendarExpanded] = useState(false);
  const [googleCalendarLastSync, setGoogleCalendarLastSync] = useState("");
  const [googleCalendarMessage, setGoogleCalendarMessage] = useState("");
  const [googleCalendarEvents, setGoogleCalendarEvents] = useState<GoogleCalendarDisplayEvent[]>([]);
  const [googleCalendarEventsMonth, setGoogleCalendarEventsMonth] = useState("");
  const [googleCalendarEventsLoading, setGoogleCalendarEventsLoading] = useState(false);
  const [googleCalendarEventsError, setGoogleCalendarEventsError] = useState("");
  const [googleSheetsConnection, setGoogleSheetsConnection] = useState<GoogleSheetsConnectionStatus | null>(null);
  const [googleSheetsBusy, setGoogleSheetsBusy] = useState(false);
  const [googleSheetsWebAppUrl, setGoogleSheetsWebAppUrl] = useState("");
  const [googleSheetsSecret, setGoogleSheetsSecret] = useState("");
  const [googleSheetsError, setGoogleSheetsError] = useState("");
  const [googleSheetsMessage, setGoogleSheetsMessage] = useState("");
  const [photos, setPhotos] = useState<PhotoView[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const attendanceRequest = useRef(0);
  const authUserId = useRef<string | null>(null);
  const workOrderRequest = useRef(0);
  const workOrdersCompany = useRef("");
  const customerTableDragRef = useRef<{ pointerId: number; startX: number; scrollLeft: number; moved: boolean } | null>(null);
  const workOrderPhotosRequest = useRef(0);
  const measurementPhotosRequest = useRef(0);
  const vehicleTripsRequest = useRef(0);
  const absenceRequestsRequest = useRef(0);
  const adminCompaniesRequest = useRef(0);
  const teamAnnouncementsRequest = useRef(0);

  useEffect(() => {
    window.localStorage.setItem("workena-page", page);
  }, [page]);

  useEffect(() => {
    window.localStorage.setItem("workena-calendar-display-mode", calendarDisplayMode);
  }, [calendarDisplayMode]);

  useEffect(() => {
    window.localStorage.setItem("workena-google-calendar-events-visible", String(googleCalendarEventsVisible));
  }, [googleCalendarEventsVisible]);

  useEffect(() => {
    if (page === "workOrders") setCalendarEmployeeFilter("MINE");
  }, [page, companyId]);

  useEffect(() => {
    const updateAttendanceClock = () => setAttendanceNow(Date.now());
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") updateAttendanceClock();
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("pageshow", updateAttendanceClock);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("pageshow", updateAttendanceClock);
    };
  }, []);

  useEffect(() => {
    const handleHashChange = () => {
      if (window.location.hash === "#obchodne-podmienky") setPage("terms");
      else if (window.location.hash === "#ochrana-osobnych-udajov") setPage("privacy");
      else setPage((current) => current === "terms" || current === "privacy" ? "dashboard" : current);
    };
    window.addEventListener("hashchange", handleHashChange);
    return () => window.removeEventListener("hashchange", handleHashChange);
  }, []);

  const activeMembership = memberships.find((membership) => membership.company_id === companyId) ?? memberships[0];
  const activeCompanyId = activeMembership?.company_id ?? "";
  const isManager = activeMembership?.role === "OWNER" || activeMembership?.role === "MANAGER";
  const isCompanyOwner = activeMembership?.role === "OWNER";
  const isEmployeeUser = activeMembership?.role === "EMPLOYEE" || activeMembership?.is_employee === true;
  const isSalesLead = Boolean(activeMembership?.is_sales_lead);
  const canAccessTeam = isManager || isSalesLead;
  const canManageMeasurementTypes = isCompanyOwner || isSalesLead;
  const isInstallationLead = Boolean(activeMembership?.is_installation_lead);
  const canViewCompanyWorkOrders = isManager || isSalesLead || isInstallationLead;
  const canAssignWorkOrders = canViewCompanyWorkOrders;
  const isExternalEmployee = Boolean(activeMembership?.is_external);
  const attendanceBreakThresholdMs = activeMembership?.is_minor ? 4.5 * 60 * 60 * 1000 : 6 * 60 * 60 * 1000;
  const canViewAllCustomers = isCompanyOwner || isSalesLead;
  const canAccessCustomers = canViewAllCustomers || activeMembership?.is_salesperson === true;
  const canLookupWorkOrderCustomers = isManager || canAccessCustomers;
  const canCreateStandaloneMeasurement = isCompanyOwner || activeMembership?.is_salesperson === true;
  const activeSalespeople = roster.filter((member) => member.active && member.is_salesperson);
  const canCreateMeasurementCustomer = canCreateStandaloneMeasurement && (!isCompanyOwner || activeSalespeople.length > 0);
  const defaultMeasurementSalespersonId = activeMembership?.is_salesperson
    ? session?.user.id ?? ""
    : activeSalespeople[0]?.user_id ?? "";
  const canFilterEmployeeCalendar = isManager || isSalesLead;
  const canManageAttendance = isManager || isInstallationLead || activeMembership?.role === "ACCOUNTANT";
  const selectedEntry = entries.find((entry) => entry.id === selectedId) ?? null;
  const visibleCustomers = useMemo(() => {
    const filteredCustomers = filterCustomers(customers, {
      canViewAll: canViewAllCustomers,
      ownerId: customerOwnerId,
      userId: session?.user.id,
      status: customerStatusFilter,
      dateFrom: customerDateFrom,
      dateTo: customerDateTo,
      search: customerSearch,
    });
    if (customerSort !== "RESPONSE") return filteredCustomers;
    const responseOrder: Record<CustomerStatus, number> = { NO_RESPONSE: 0, APPROVED: 1, REJECTED: 2 };
    return filteredCustomers.slice().sort((left, right) => responseOrder[left.status] - responseOrder[right.status]
      || left.full_name.localeCompare(right.full_name, "sk"));
  }, [canViewAllCustomers, customerDateFrom, customerDateTo, customerOwnerId, customerSearch, customerSort, customerStatusFilter, customers, session?.user.id]);
  const selectedPaymentRequest = paymentRequests.find((request) => request.id === selectedPaymentRequestId) ?? null;
  const profileName =
    session?.user.user_metadata.full_name ??
    session?.user.user_metadata.name ??
    session?.user.email?.split("@")[0] ??
    "Používateľ";
  const client = supabase;
  const selectedMeasurementType = measurementTypes.find((type) => type.id === selectedMeasurementTypeId) ?? measurementTypes[0];

  useEffect(() => {
    if (!client || !activeCompanyId || !activeMembership?.active) {
      setMeasurementFields([]);
      setMeasurementTypes([]);
      setSelectedMeasurementTypeId("");
      return;
    }
    setMeasurementFields([]);
    setMeasurementTypes([]);
    setSelectedMeasurementTypeId("");
    let active = true;
    void client.from("company_measurement_types")
      .select("id, company_id, name, fields, include_email, include_phone, created_at, updated_at")
      .eq("company_id", activeCompanyId)
      .order("created_at", { ascending: true })
      .then(({ data, error: fieldsError }) => {
        if (!active) return;
        if (fieldsError) {
          setError(`Typy zameraní sa nepodarilo načítať: ${fieldsError.message}`);
          return;
        }
        const types = (data ?? []) as MeasurementType[];
        setMeasurementTypes(types);
        setSelectedMeasurementTypeId(types[0]?.id ?? "");
        setMeasurementFields(types[0]?.fields ?? []);
      });
    return () => { active = false; };
  }, [activeCompanyId, activeMembership?.active, client]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (!GOPAY_TEST_MODE || params.get("gopay_test") !== "return") return;
    setPage("profile");

    const orderNumber = params.get("order_number");
    if (!orderNumber) {
      setGopayTestMessage("Návrat z testovacej platby nemá číslo objednávky.");
      window.history.replaceState({}, "", window.location.pathname);
      return;
    }
    if (!client || !session) return;

    let active = true;
    void client.functions.invoke<{ status: string }>("gopay-test", {
      body: { action: "status", orderNumber },
    }).then(({ data, error: paymentError }) => {
      if (!active) return;
      setGopayTestMessage(paymentError
        ? `Stav testovacej platby sa nepodarilo overiť: ${paymentError.message}`
        : data?.status === "PAID"
          ? "Prvá testovacia platba GoPay bola úspešne dokončená. Mesačné opakovanie bolo odoslané iba do sandboxu; licencia ani produkčné predplatné sa neaktivovali."
          : `Prvá testovacia GoPay platba má stav: ${data?.status ?? "neznámy"}. Licencia ani produkčné predplatné sa neaktivovali.`);
      window.history.replaceState({}, "", window.location.pathname);
    }).catch((paymentError: unknown) => {
      if (!active) return;
      setGopayTestMessage(`Stav testovacej platby sa nepodarilo overiť: ${errorText(paymentError)}`);
      window.history.replaceState({}, "", window.location.pathname);
    });

    return () => {
      active = false;
    };
  }, [client, session]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (!client || !session || !activeCompanyId || !activeMembership?.active || params.get("google_calendar") !== "connect") return;
    if (!session.provider_token || !session.provider_refresh_token) {
      setGoogleCalendarMessage("Google neposkytol obnovovací token. Skúste pripojenie zopakovať a potvrďte požadované prístupy.");
      return;
    }

    let alive = true;
    setGoogleCalendarBusy(true);
    void client.functions.invoke<{ connected: boolean }>("google-calendar", {
      body: {
        action: "connect",
        companyId: activeCompanyId,
        accessToken: session.provider_token,
        refreshToken: session.provider_refresh_token,
      },
    }).then(async ({ data, error: connectionError }) => {
      if (!alive) return;
      const currentUrl = new URL(window.location.href);
      currentUrl.searchParams.delete("google_calendar");
      window.history.replaceState(null, "", `${currentUrl.pathname}${currentUrl.search}${currentUrl.hash}`);
      if (connectionError) {
        setGoogleCalendarMessage(await functionErrorText(connectionError));
        return;
      }
      if (!data?.connected) {
        setGoogleCalendarMessage("Google Kalendár sa nepodarilo pripojiť.");
        return;
      }
      setGoogleCalendarConnected(true);
      setGoogleCalendarMessage("Google Kalendár je prepojený. Zmeny sa synchronizujú automaticky.");
    }).finally(() => {
      if (alive) setGoogleCalendarBusy(false);
    });
    return () => { alive = false; };
  }, [activeCompanyId, activeMembership?.active, client, session]);

  useEffect(() => {
    if (!client || !session || !activeCompanyId || !activeMembership?.active) {
      setGoogleCalendarConnected(false);
      setGoogleCalendarLastSync("");
      return;
    }
    if (new URLSearchParams(window.location.search).get("google_calendar") === "connect") return;

    let alive = true;
    void client.functions.invoke<{ connected: boolean; lastSyncAt?: string | null }>("google-calendar", {
      body: { action: "status", companyId: activeCompanyId },
    }).then(async ({ data, error: statusError }) => {
      if (!alive) return;
      if (statusError) {
        setGoogleCalendarMessage(await functionErrorText(statusError));
        return;
      }
      setGoogleCalendarConnected(Boolean(data?.connected));
      setGoogleCalendarLastSync(data?.lastSyncAt ?? "");
    });
    return () => { alive = false; };
  }, [activeCompanyId, activeMembership?.active, client, session]);

  useEffect(() => {
    if (!client || !session || !activeCompanyId || !activeMembership?.active || !googleCalendarConnected || page !== "workOrders") {
      setGoogleCalendarEvents([]);
      setGoogleCalendarEventsMonth("");
      setGoogleCalendarEventsLoading(false);
      setGoogleCalendarEventsError("");
      return;
    }

    let alive = true;
    let requestInProgress = false;
    setGoogleCalendarEventsMonth("");
    setGoogleCalendarEventsLoading(true);
    setGoogleCalendarEventsError("");
    const loadEvents = async () => {
      if (requestInProgress) return;
      requestInProgress = true;
      try {
        const { data, error: eventsError } = await client.functions.invoke<{ events?: GoogleCalendarDisplayEvent[] }>("google-calendar", {
          body: { action: "events", companyId: activeCompanyId, month: workOrderMonth },
        });
        if (eventsError) throw new Error(await functionErrorText(eventsError));
        if (!Array.isArray(data?.events)) throw new Error("Google Kalendár nevrátil platný zoznam udalostí.");
        if (!alive) return;
        setGoogleCalendarEvents(data.events);
        setGoogleCalendarEventsMonth(workOrderMonth);
        setGoogleCalendarEventsError("");
      } catch (reason: unknown) {
        if (alive) setGoogleCalendarEventsError(errorText(reason));
      } finally {
        requestInProgress = false;
        if (alive) setGoogleCalendarEventsLoading(false);
      }
    };
    void loadEvents();
    const interval = window.setInterval(() => void loadEvents(), 60_000);
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") void loadEvents();
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      alive = false;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [activeCompanyId, activeMembership?.active, client, googleCalendarConnected, page, session, workOrderMonth]);

  useEffect(() => {
    if (activeCompanyId) window.localStorage.setItem("workena-company", activeCompanyId);
  }, [activeCompanyId]);

  useEffect(() => {
    setProfileFullName(profileName);
    setBillingName(activeMembership?.company.billing_name ?? "");
    setBillingIco(activeMembership?.company.billing_ico ?? "");
    setBillingDic(activeMembership?.company.billing_dic ?? "");
    setBillingIcDph(activeMembership?.company.billing_ic_dph ?? "");
    setBillingAddress(activeMembership?.company.billing_address ?? "");
  }, [activeCompanyId, profileName, activeMembership?.company.selected_plan, activeMembership?.company.billing_name, activeMembership?.company.billing_ico, activeMembership?.company.billing_dic, activeMembership?.company.billing_ic_dph, activeMembership?.company.billing_address]);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const handleNotification = (event: MessageEvent) => {
      if (event.data?.type === "OPEN_WORK_ORDERS") setPage("workOrders");
    };
    navigator.serviceWorker.addEventListener("message", handleNotification);
    return () => navigator.serviceWorker.removeEventListener("message", handleNotification);
  }, []);

  useEffect(() => {
    if (!client) {
      setAuthReady(true);
      return;
    }

    let alive = true;
    const { data } = client.auth.onAuthStateChange((event, nextSession) => {
      const previousUserId = authUserId.current;
      const nextUserId = nextSession?.user.id ?? null;
      authUserId.current = nextUserId;
      setSession(nextSession);
      setIsPasswordRecovery(event === "PASSWORD_RECOVERY");
      const signedOut = event === "SIGNED_OUT";
      const switchedUser = event === "SIGNED_IN" && previousUserId !== null && nextUserId !== previousUserId;
      if (!signedOut && !switchedUser) return;
      setMemberships([]);
      setCompanyId("");
      setEntries([]);
      setRoster([]);
      setAttendanceShifts([]);
      setAttendanceBreaks([]);
      setWorkOrders([]);
      setWorkOrderMeasurementIds([]);
      setMeasurementCustomerIds([]);
      setSelectedMeasurementOrderId(null);
      setWorkOrderMeasurements([]);
      setMeasurementPhotos([]);
      setPendingMeasurementPhotos([]);
      setWorkOrderPhotos([]);
      setPendingWorkOrderPhotos({});
      setVehicleTrips([]);
      setIsPlatformAdmin(false);
      setAdminCompanies([]);
      workOrdersCompany.current = "";
      workOrderRequest.current += 1;
      workOrderPhotosRequest.current += 1;
      setSelectedId(null);
      setPage(window.location.hash === "#obchodne-podmienky" ? "terms" : "dashboard");
    });
    void client.auth.getSession().then(({ data: sessionData, error: sessionError }) => {
      if (!alive) return;
      if (sessionError) setError(sessionError.message);
      authUserId.current = sessionData.session?.user.id ?? null;
      setSession(sessionData.session);
      setAuthReady(true);
    });

    return () => {
      alive = false;
      data.subscription.unsubscribe();
    };
  }, [client]);

  useEffect(() => {
    if (!client || !session) {
      setMemberships([]);
      return;
    }

    let alive = true;
    void (async () => {
      const invitationId = new URLSearchParams(window.location.search).get("invite");
      if (invitationId) {
        const { data: invitedCompanyId, error: invitationError } = await client.rpc("claim_company_invitation", {
          p_invitation_id: invitationId,
        });
        if (!alive) return;
        const currentUrl = new URL(window.location.href);
        currentUrl.searchParams.delete("invite");
        window.history.replaceState(null, "", `${currentUrl.pathname}${currentUrl.search}${currentUrl.hash}`);
        if (invitationError) {
          setError(invitationError.message);
        } else if (invitedCompanyId) {
          window.localStorage.setItem("workena-company", invitedCompanyId);
          setNotice("Pozvanie bolo prijaté. Ste členom firemného tímu.");
        }
      }

      const { data: memberRows, error: memberError } = await client
        .from("memberships")
        .select("id, company_id, user_id, email, full_name, role, is_employee, is_salesperson, is_sales_lead, is_installation_lead, is_external, is_minor, active, deactivated_at, created_at")
        .eq("user_id", session.user.id);
      if (!alive) return;
      if (memberError) {
        setError(memberError.message);
        return;
      }
      const memberList = (memberRows ?? []) as Membership[];
      if (memberList.length === 0) {
        setMemberships([]);
        return;
      }
      const activeCompanyIds = [...new Set(memberList.filter((member) => member.active).map((member) => member.company_id))];
      const trialSyncResults = await Promise.all(activeCompanyIds.map((companyId) =>
        client.rpc("sync_company_pro_trial", { p_company_id: companyId }),
      ));
      if (!alive) return;
      const trialSyncError = trialSyncResults.find((result) => result.error)?.error;
      if (trialSyncError) {
        setError(trialSyncError.message);
        return;
      }
      const { data: companyRows, error: companyError } = await client
        .from("companies")
        .select("id, name, plan, pro_trial_started_at, pro_trial_ends_at, selected_plan, billing_name, billing_ico, billing_dic, billing_ic_dph, billing_address")
        .in("id", memberList.map((member) => member.company_id));
      if (!alive) return;
      if (companyError) {
        setError(companyError.message);
        return;
      }
      const companies = (companyRows ?? []) as Company[];
      const companyById = new Map(companies.map((company) => [company.id, company]));
      const workspaces = memberList.flatMap((membership) => {
        const company = companyById.get(membership.company_id);
        return company ? [{ ...membership, company }] : [];
      });
      setMemberships(workspaces);
      const savedCompanyId = window.localStorage.getItem("workena-company");
      setCompanyId((current) =>
        workspaces.some((membership) => membership.company_id === current)
          ? current
          : workspaces.some((membership) => membership.company_id === savedCompanyId)
            ? savedCompanyId ?? ""
          : workspaces[0]?.company_id ?? "",
      );
    })();

    return () => {
      alive = false;
    };
  }, [client, session]);

  useEffect(() => {
    const trialEndsAt = activeMembership?.company.pro_trial_ends_at;
    if (!client || !activeCompanyId || !activeMembership?.active || !trialEndsAt) return;

    let alive = true;
    const refreshAtExpiry = async () => {
      const { error: syncError } = await client.rpc("sync_company_pro_trial", {
        p_company_id: activeCompanyId,
      });
      if (!alive) return;
      if (syncError) {
        setError(syncError.message);
        return;
      }
      const { data, error: companyError } = await client
        .from("companies")
        .select("plan, pro_trial_started_at, pro_trial_ends_at")
        .eq("id", activeCompanyId)
        .single();
      if (!alive) return;
      if (companyError) {
        setError(companyError.message);
        return;
      }
      setMemberships((current) => current.map((membership) =>
        membership.company_id === activeCompanyId
          ? { ...membership, company: { ...membership.company, ...data } }
          : membership,
      ));
    };

    const timeout = window.setTimeout(
      () => void refreshAtExpiry(),
      Math.max(0, new Date(trialEndsAt).getTime() - Date.now() + 1000),
    );
    return () => {
      alive = false;
      window.clearTimeout(timeout);
    };
  }, [activeCompanyId, activeMembership?.active, activeMembership?.company.pro_trial_ends_at, client]);

  useEffect(() => {
    if (!client || !activeCompanyId || !isManager) {
      setJoinRequests([]);
      return;
    }
    let alive = true;
    void client
      .from("company_join_requests")
      .select("id, company_id, user_id, email, full_name, status, created_at")
      .eq("company_id", activeCompanyId)
      .eq("status", "PENDING")
      .order("created_at", { ascending: true })
      .then(({ data, error: requestsError }) => {
        if (!alive) return;
        if (requestsError) {
          setError(requestsError.message);
          return;
        }
        setJoinRequests((data ?? []) as CompanyJoinRequest[]);
      });
    return () => { alive = false; };
  }, [activeCompanyId, client, isManager]);

  const refreshWorkspace = useCallback(async () => {
    if (!client || !activeCompanyId) return;
    const [{ data: entryRows, error: entryError }, { data: memberRows, error: memberError }] = await Promise.all([
      client
        .from("work_entries")
        .select("*")
        .eq("company_id", activeCompanyId)
        .order("worked_at", { ascending: false }),
      client
        .from("memberships")
        .select("id, company_id, user_id, email, full_name, role, is_employee, is_salesperson, is_sales_lead, is_installation_lead, is_external, is_minor, active, deactivated_at, created_at")
        .eq("company_id", activeCompanyId)
        .order("created_at"),
    ]);
    if (entryError) {
      setError(entryError.message);
      return;
    }
    if (memberError) {
      setError(memberError.message);
      return;
    }
    setEntries((entryRows ?? []) as WorkEntry[]);
    setRoster((memberRows ?? []) as Membership[]);
  }, [activeCompanyId, client]);

  useEffect(() => {
    if (!client || !activeCompanyId || activeMembership?.role !== "OWNER") {
      setPaymentRequests([]);
      setSelectedPaymentRequestId(null);
      return;
    }

    let alive = true;
    setPaymentRequests([]);
    setSelectedPaymentRequestId(null);
    void client
      .from("payment_requests")
      .select("id, company_id, plan, amount_eur, variable_symbol, status, created_at, reviewed_at")
      .eq("company_id", activeCompanyId)
      .order("created_at", { ascending: false })
      .then(({ data, error: paymentError }) => {
        if (!alive) return;
        if (paymentError) {
          setError(paymentError.message);
          return;
        }
        const requests = (data ?? []) as PaymentRequest[];
        setPaymentRequests(requests);
        setSelectedPaymentRequestId(requests.find((request) => request.status === "PENDING")?.id ?? null);
      });

    return () => {
      alive = false;
    };
  }, [activeCompanyId, activeMembership?.role, client]);

  const createPaymentRequest = async (plan: PaymentPlan) => {
    if (!client) return;
    setError("");
    setBusy(true);
    const { data, error: paymentError } = await client.rpc("create_payment_request", { p_company_id: activeCompanyId, p_plan: plan });
    setBusy(false);
    if (paymentError) {
      setError(paymentError.message);
      return;
    }
    const request = data as PaymentRequest;
    setPaymentRequests((current) => [request, ...current.filter((item) => item.id !== request.id)]);
    setSelectedPaymentRequestId(request.id);
    if (session?.user.email) {
      void sendTransactionalEmail(client, "license_requested", session.user.email, {
        companyName: activeMembership?.company.name ?? "",
        planName: PAYMENT_PLAN_DETAILS[plan].name,
        amount: PAYMENT_PLAN_DETAILS[plan].amount.toFixed(2).replace(".", ","),
        variableSymbol: request.variable_symbol,
      });
    }
  };

  const startGoPayTestPayment = async (plan: PaymentPlan) => {
    if (!client || !activeCompanyId) return;
    setError("");
    setBusy(true);
    const { data, error: paymentError } = await client.functions.invoke<{ paymentUrl: string }>("gopay-test", {
      body: { action: "create", companyId: activeCompanyId, plan },
    });
    setBusy(false);
    if (paymentError) {
      setError(paymentError.message);
      return;
    }
    if (!data?.paymentUrl) {
      setError("GoPay testovacia platba nevrátila odkaz na platobnú bránu.");
      return;
    }
    window.location.assign(data.paymentUrl);
  };

  const startProTrial = async () => {
    if (!client || !activeCompanyId || !isCompanyOwner || !activeMembership?.active) return;
    setError("");
    setNotice("");
    setBusy(true);
    const { error: trialError } = await client.rpc("start_company_pro_trial", {
      p_company_id: activeCompanyId,
    });
    if (trialError) {
      setError(trialError.message);
      setBusy(false);
      return;
    }

    const { data, error: companyError } = await client
      .from("companies")
      .select("plan, pro_trial_started_at, pro_trial_ends_at")
      .eq("id", activeCompanyId)
      .single();
    if (companyError) {
      setError(companyError.message);
    } else {
      setMemberships((current) => current.map((membership) =>
        membership.company_id === activeCompanyId
          ? { ...membership, company: { ...membership.company, ...data } }
          : membership,
      ));
      setNotice("Skúšobná verzia Workena Pro je aktívna 30 dní. Po jej skončení sa firma automaticky vráti na Free.");
    }
    setBusy(false);
  };

  const refreshWorkOrders = useCallback(async () => {
    if (!client || !activeCompanyId) return;
    if (workOrdersCompany.current !== activeCompanyId) {
      workOrdersCompany.current = activeCompanyId;
      setWorkOrders([]);
      setWorkOrderMeasurementIds([]);
    }
    const request = ++workOrderRequest.current;
    const { data, error: workOrdersError } = await client
      .from("work_orders")
      .select("*")
      .eq("company_id", activeCompanyId)
      .order("due_date", { ascending: true })
      .order("created_at", { ascending: false });
    if (request !== workOrderRequest.current) return;
    if (workOrdersError) throw workOrdersError;
    const orders = (data ?? []) as WorkOrder[];
    const [{ data: assignmentRows, error: assignmentError }, { data: measurementRows, error: measurementError }] = await Promise.all([
      orders.length ? client
        .from("work_order_assignees")
        .select("work_order_id, company_id, user_id, accepted_at, declined_at, reassigned_at, created_at")
        .in("work_order_id", orders.map((order) => order.id)) : Promise.resolve({ data: [], error: null }),
      client
        .from("work_order_measurements")
        .select("work_order_id, customer_id")
        .eq("company_id", activeCompanyId),
    ]);
    if (request !== workOrderRequest.current) return;
    if (assignmentError) throw assignmentError;
    if (measurementError) throw measurementError;
    const assignments = (assignmentRows ?? []) as WorkOrderAssignment[];
    setWorkOrderMeasurementIds([...new Set((measurementRows ?? [])
      .map((measurement) => measurement.work_order_id)
      .filter((workOrderId): workOrderId is string => typeof workOrderId === "string"))]);
    setMeasurementCustomerIds([...new Set((measurementRows ?? [])
      .filter((measurement) => !measurement.work_order_id)
      .map((measurement) => measurement.customer_id)
      .filter((customerId): customerId is string => typeof customerId === "string"))]);
    setWorkOrders(orders.map((order) => ({
      ...order,
      assignees: assignments.filter((assignment) => assignment.work_order_id === order.id),
    })));
  }, [activeCompanyId, client]);

  useEffect(() => {
    if (!client || (!selectedMeasurementOrderId && !selectedMeasurementCustomerId)) {
      setWorkOrderMeasurements([]);
      setMeasurementLoading(false);
      return;
    }

    let active = true;
    setMeasurementLoading(true);
    setWorkOrderMeasurements([]);
    const loadMeasurements = async () => {
      try {
        let query = client
          .from("work_order_measurements")
          .select("*")
          .order("created_at", { ascending: false });
        query = selectedMeasurementOrderId
          ? query.eq("work_order_id", selectedMeasurementOrderId)
          : query.eq("customer_id", selectedMeasurementCustomerId!);
        const { data, error: measurementsError } = await query;
        if (!active) return;
        if (measurementsError) {
          setError(errorText(measurementsError));
          return;
        }
        setWorkOrderMeasurements((data ?? []) as WorkOrderMeasurement[]);
      } catch (reason: unknown) {
        if (active) setError(errorText(reason));
      } finally {
        if (active) setMeasurementLoading(false);
      }
    };
    void loadMeasurements();
    return () => { active = false; };
  }, [client, selectedMeasurementCustomerId, selectedMeasurementOrderId]);

  const refreshMeasurementPhotos = useCallback(async (measurementIds: string[]) => {
    if (!client) return;
    const request = ++measurementPhotosRequest.current;
    if (measurementIds.length === 0) {
      setMeasurementPhotos([]);
      return;
    }
    const { data, error: photosError } = await client
      .from("work_order_measurement_photos")
      .select("*")
      .in("measurement_id", measurementIds)
      .order("created_at");
    if (photosError) throw photosError;
    if (request !== measurementPhotosRequest.current) return;
    const views = await Promise.all(((data ?? []) as WorkOrderMeasurementPhoto[]).map(async (photo) => {
      const { data: signed, error: signedError } = await client.storage
        .from(WORK_ORDER_MEASUREMENT_PHOTO_BUCKET)
        .createSignedUrl(photo.storage_path, 60 * 60);
      if (signedError) throw signedError;
      return { ...photo, url: signed.signedUrl };
    }));
    if (request === measurementPhotosRequest.current) setMeasurementPhotos(views);
  }, [client]);

  useEffect(() => {
    void refreshMeasurementPhotos(workOrderMeasurements.map((measurement) => measurement.id))
      .catch((reason: unknown) => setError(`Fotografie zamerania sa nepodarilo načítať: ${errorText(reason)}`));
  }, [refreshMeasurementPhotos, workOrderMeasurements]);

  useEffect(() => {
    let active = true;
    const order = workOrders.find((item) => item.id === selectedMeasurementOrderId);
    const customer = order?.customer_id
      ? customers.find((item) => item.id === order.customer_id)
      : undefined;
    if (!selectedMeasurementOrderId || !order?.customer_id || customer) {
      setMeasurementCustomerContactLookup(null);
      return () => { active = false; };
    }
    if (!client) {
      setMeasurementCustomerContactLookup({ orderId: order.id, loading: false, details: null });
      return () => { active = false; };
    }

    setMeasurementCustomerContactLookup({ orderId: order.id, loading: true, details: null });
    void (async () => {
      try {
        const { data, error: contactError } = await client.rpc("get_work_order_customer_contact_details", {
          p_work_order_id: order.id,
        });
        if (!active) return;
        if (contactError) {
          setError(`Kontaktné údaje zákazníka sa nepodarilo načítať: ${contactError.message}`);
          setMeasurementCustomerContactLookup({ orderId: order.id, loading: false, details: null });
          return;
        }
        setMeasurementCustomerContactLookup({ orderId: order.id, loading: false, details: data });
      } catch (reason: unknown) {
        if (!active) return;
        setError(`Kontaktné údaje zákazníka sa nepodarilo načítať: ${errorText(reason)}`);
        setMeasurementCustomerContactLookup({ orderId: order.id, loading: false, details: null });
      }
    })();
    return () => { active = false; };
  }, [client, customers, selectedMeasurementOrderId, workOrders]);

  const syncGoogleCalendarNow = useCallback(async () => {
    if (!client || !activeCompanyId) return;
    const { data, error: syncError } = await client.functions.invoke<{ syncedAt?: string; skipped?: boolean }>("google-calendar", {
      body: { action: "sync", companyId: activeCompanyId },
    });
    if (syncError) throw new Error(await functionErrorText(syncError));
    if (data?.skipped) {
      setGoogleCalendarMessage("Synchronizácia už prebieha.");
      return;
    }
    if (!data?.syncedAt) throw new Error("Google Kalendár nepotvrdil synchronizáciu.");
    setGoogleCalendarLastSync(data.syncedAt);
    setGoogleCalendarMessage("");
    await refreshWorkOrders();
  }, [activeCompanyId, client, refreshWorkOrders]);

  useEffect(() => {
    if (!client || !session || !activeCompanyId || !activeMembership?.active || !googleCalendarConnected) return;
    let alive = true;
    const syncCalendar = async () => {
      try {
        await syncGoogleCalendarNow();
      } catch (reason: unknown) {
        if (alive) setGoogleCalendarMessage(errorText(reason));
      }
    };
    void syncCalendar();
    const interval = window.setInterval(() => void syncCalendar(), 60_000);
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") void syncCalendar();
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      alive = false;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [activeCompanyId, activeMembership?.active, client, googleCalendarConnected, session, syncGoogleCalendarNow]);

  const refreshWorkOrderPhotos = useCallback(async () => {
    if (!client || !activeCompanyId) return;
    const request = ++workOrderPhotosRequest.current;
    const workOrderIds = workOrders.filter((order) => order.company_id === activeCompanyId).map((order) => order.id);
    if (!workOrderIds.length) {
      setWorkOrderPhotos([]);
      return;
    }
    const { data, error: photosError } = await client
      .from("work_order_photos")
      .select("*")
      .in("work_order_id", workOrderIds)
      .order("created_at");
    if (request !== workOrderPhotosRequest.current) return;
    if (photosError) throw photosError;
    const photoRows = (data ?? []) as WorkOrderPhoto[];
    const views = await Promise.all(photoRows.map(async (photo) => {
      const { data: signed, error: signedError } = await client.storage
        .from(WORK_ORDER_PHOTO_BUCKET)
        .createSignedUrl(photo.storage_path, 60 * 60);
      if (signedError) throw signedError;
      return { ...photo, url: signed.signedUrl };
    }));
    if (request === workOrderPhotosRequest.current) setWorkOrderPhotos(views);
  }, [activeCompanyId, client, workOrders]);

  const refreshVehicleTrips = useCallback(async () => {
    if (!client || !activeCompanyId) return;
    const request = ++vehicleTripsRequest.current;
    const { data, error: tripsError } = await client
      .from("vehicle_trips")
      .select("*")
      .eq("company_id", activeCompanyId)
      .order("trip_date", { ascending: false })
      .order("created_at", { ascending: false });
    if (request !== vehicleTripsRequest.current) return;
    if (tripsError) throw tripsError;
    setVehicleTrips((data ?? []) as VehicleTrip[]);
  }, [activeCompanyId, client]);

  const refreshAbsenceRequests = useCallback(async () => {
    if (!client || !activeCompanyId) return;
    const request = ++absenceRequestsRequest.current;
    const { data, error: absenceError } = await client
      .from("absence_requests")
      .select("*")
      .eq("company_id", activeCompanyId)
      .order("start_date", { ascending: true });
    if (request !== absenceRequestsRequest.current) return;
    if (absenceError) throw absenceError;
    setAbsenceRequests((data ?? []) as AbsenceRequest[]);
  }, [activeCompanyId, client]);

  const refreshCustomers = useCallback(async () => {
    if (!client || !activeCompanyId) return;
    const { data, error: customerError } = await client
      .from("customers")
      .select("*")
      .eq("company_id", activeCompanyId)
      .order("customer_date", { ascending: false })
      .order("created_at", { ascending: false });
    if (customerError) throw customerError;
    setCustomers((data ?? []) as Customer[]);
  }, [activeCompanyId, client]);

  const refreshTeamAnnouncements = useCallback(async () => {
    if (!client || !activeCompanyId || !activeMembership?.active) {
      setTeamAnnouncements([]);
      return;
    }
    const request = ++teamAnnouncementsRequest.current;
    const { data, error: announcementsError } = await client
      .from("team_announcements")
      .select("id, company_id, created_by, title, body, created_at")
      .eq("company_id", activeCompanyId)
      .order("created_at", { ascending: false })
      .limit(30);
    if (request !== teamAnnouncementsRequest.current) return;
    if (announcementsError) throw announcementsError;
    setTeamAnnouncements((data ?? []) as TeamAnnouncement[]);
  }, [activeCompanyId, activeMembership?.active, client]);

  const refreshAdminCompanies = useCallback(async () => {
    if (!client || !isPlatformAdmin) {
      setAdminCompanies([]);
      return;
    }
    const request = ++adminCompaniesRequest.current;
    const { data, error: adminListError } = await client.rpc("admin_list_companies");
    if (request !== adminCompaniesRequest.current) return;
    if (adminListError) throw adminListError;
    setAdminCompanies((data ?? []) as AdminCompanyRow[]);
  }, [client, isPlatformAdmin]);

  const refreshAttendance = useCallback(async () => {
    if (!client || !activeCompanyId) return;
    const request = ++attendanceRequest.current;
    const monthStart = new Date(`${attendanceMonth}-01T00:00:00`);
    const nextMonthStart = new Date(monthStart);
    nextMonthStart.setMonth(nextMonthStart.getMonth() + 1);
    const [{ data: monthRows, error: monthError }, { data: openRows, error: openError }] = await Promise.all([
      client
        .from("attendance_shifts")
        .select("id, company_id, user_id, started_at, ended_at, source_work_entry_id, note")
        .eq("company_id", activeCompanyId)
        .lt("started_at", nextMonthStart.toISOString())
        .or(`ended_at.is.null,ended_at.gt.${monthStart.toISOString()}`)
        .order("started_at", { ascending: false }),
      client
        .from("attendance_shifts")
        .select("id, company_id, user_id, started_at, ended_at, source_work_entry_id, note")
        .eq("company_id", activeCompanyId)
        .is("ended_at", null),
    ]);
    if (request !== attendanceRequest.current) return;
    if (monthError || openError) {
      setError(monthError?.message ?? openError?.message ?? "Dochádzku sa nepodarilo načítať.");
      return;
    }
    const shifts = new Map<string, AttendanceShift>();
    for (const shift of [...(monthRows ?? []), ...(openRows ?? [])] as AttendanceShift[]) shifts.set(shift.id, shift);
    const shiftList = [...shifts.values()];
    let breakRows: AttendanceBreak[] = [];
    if (shiftList.length) {
      const { data, error: breakError } = await client
        .from("attendance_breaks")
        .select("id, shift_id, started_at, ended_at")
        .in("shift_id", shiftList.map((shift) => shift.id))
        .order("started_at");
      if (request !== attendanceRequest.current) return;
      if (breakError) {
        setError(breakError.message);
        return;
      }
      breakRows = (data ?? []) as AttendanceBreak[];
    }
    setAttendanceShifts(shiftList);
    setAttendanceBreaks(breakRows);
  }, [activeCompanyId, attendanceMonth, client]);

  useEffect(() => {
    if (!client || !activeCompanyId) {
      setEntries([]);
      setRoster([]);
      setAttendanceShifts([]);
      setAttendanceBreaks([]);
      setWorkOrders([]);
      setWorkOrderPhotos([]);
      setPendingWorkOrderPhotos({});
      setVehicleTrips([]);
      workOrdersCompany.current = "";
      workOrderRequest.current += 1;
      workOrderPhotosRequest.current += 1;
      vehicleTripsRequest.current += 1;
      return;
    }
    let alive = true;
    void refreshWorkspace().catch((reason: unknown) => {
      if (alive) setError(errorText(reason));
    });
    return () => {
      alive = false;
    };
  }, [activeCompanyId, client, refreshWorkspace]);

  useEffect(() => {
    void refreshAttendance().catch((reason: unknown) => setError(errorText(reason)));
  }, [refreshAttendance]);

  useEffect(() => {
    void refreshWorkOrders().catch((reason: unknown) => setError(errorText(reason)));
  }, [refreshWorkOrders]);

  useEffect(() => {
    if (!client || !activeMembership?.active || !isManager || page !== "dashboard") return;
    const refreshVisibleDashboard = () => {
      if (document.visibilityState === "visible") {
        void refreshWorkOrders().catch((reason: unknown) => setError(errorText(reason)));
      }
    };
    const interval = window.setInterval(refreshVisibleDashboard, 60_000);
    document.addEventListener("visibilitychange", refreshVisibleDashboard);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refreshVisibleDashboard);
    };
  }, [activeMembership?.active, client, isManager, page, refreshWorkOrders]);

  useEffect(() => {
    void refreshWorkOrderPhotos().catch((reason: unknown) => setError(errorText(reason)));
  }, [refreshWorkOrderPhotos]);

  useEffect(() => {
    void refreshVehicleTrips().catch((reason: unknown) => setError(errorText(reason)));
  }, [refreshVehicleTrips]);

  useEffect(() => {
    void refreshAbsenceRequests().catch((reason: unknown) => setError(errorText(reason)));
  }, [refreshAbsenceRequests]);

  useEffect(() => {
    if (!canAccessCustomers) {
      setCustomers([]);
      return;
    }
    void refreshCustomers().catch((reason: unknown) => setError(errorText(reason)));
  }, [canAccessCustomers, canViewAllCustomers, refreshCustomers]);

  useEffect(() => {
    const query = workOrderCustomerSearch.trim();
    if (!client || !activeCompanyId || !canLookupWorkOrderCustomers || workOrderSelectedCustomerId || query.length < 2) {
      setWorkOrderCustomerMatches([]);
      return;
    }

    let active = true;
    const timeout = window.setTimeout(() => {
      void (async () => {
        try {
          const { data, error: searchError } = await client.rpc("search_customers_for_work_order", {
            p_company_id: activeCompanyId,
            p_query: query,
          });
          if (!active) return;
          if (searchError) throw searchError;
          setWorkOrderCustomerMatches((data ?? []) as WorkOrderCustomerMatch[]);
        } catch (reason: unknown) {
          if (active) setError(`Vyhľadávanie zákazníkov sa nepodarilo: ${errorText(reason)}`);
        }
      })();
    }, 200);
    return () => {
      active = false;
      window.clearTimeout(timeout);
    };
  }, [activeCompanyId, canLookupWorkOrderCustomers, client, workOrderCustomerSearch, workOrderSelectedCustomerId]);

  useEffect(() => {
    void refreshTeamAnnouncements().catch((reason: unknown) => setError(errorText(reason)));
  }, [refreshTeamAnnouncements]);

  useEffect(() => {
    if (!client || !session || !activeCompanyId || !activeMembership?.active || !activeMembership.is_salesperson) {
      setGoogleSheetsConnection(null);
      setGoogleSheetsWebAppUrl("");
      setGoogleSheetsSecret("");
      setGoogleSheetsError("");
      setGoogleSheetsMessage("");
      return;
    }
    let alive = true;
    setGoogleSheetsError("");
    setGoogleSheetsMessage("");
    void client.functions.invoke<GoogleSheetsConnectionStatus>("google-sheets-sync", {
      body: { action: "status", companyId: activeCompanyId },
    }).then(async ({ data, error: statusError }) => {
      if (!alive) return;
      if (statusError) {
        setGoogleSheetsError(googleSheetsErrorMessage(await functionErrorText(statusError)));
        return;
      }
      setGoogleSheetsError("");
      setGoogleSheetsConnection(data ?? null);
      setGoogleSheetsWebAppUrl(data?.webAppUrl ?? "");
    }).catch((reason: unknown) => {
      if (alive) setGoogleSheetsError(googleSheetsErrorMessage(errorText(reason)));
    });
    return () => { alive = false; };
  }, [activeCompanyId, activeMembership?.active, activeMembership?.is_salesperson, client, session]);

  useEffect(() => {
    if (!client || !session) {
      setIsPlatformAdmin(false);
      return;
    }
    let alive = true;
    void client.rpc("is_platform_admin").then(({ data, error: adminCheckError }) => {
      if (!alive) return;
      if (adminCheckError) return;
      setIsPlatformAdmin(Boolean(data));
    });
    return () => {
      alive = false;
    };
  }, [client, session]);

  useEffect(() => {
    void refreshAdminCompanies().catch((reason: unknown) => setAdminError(errorText(reason)));
  }, [refreshAdminCompanies]);

  useEffect(() => {
    const timer = window.setInterval(() => setAttendanceNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const mobileViewport = window.matchMedia("(max-width: 720px)");
    const showCurrentMonth = () => {
      if (mobileViewport.matches) setWorkOrderMonth(localDateKey(new Date()).slice(0, 7));
    };
    showCurrentMonth();
    mobileViewport.addEventListener("change", showCurrentMonth);
    const timer = window.setInterval(showCurrentMonth, 60_000);
    return () => {
      mobileViewport.removeEventListener("change", showCurrentMonth);
      window.clearInterval(timer);
    };
  }, []);

  const loadPhotos = useCallback(
    async (entryId: string) => {
      if (!client) return;
      const { data, error: photoError } = await client
        .from("photos")
        .select("*")
        .eq("work_entry_id", entryId)
        .order("created_at");
      if (photoError) throw photoError;
      const photoRows = (data ?? []) as Photo[];
      const views = await Promise.all(
        photoRows.map(async (photo) => {
          const { data: signed, error: signedError } = await client.storage
            .from(PHOTO_BUCKET)
            .createSignedUrl(photo.storage_path, 60 * 60);
          if (signedError) throw signedError;
          return { ...photo, url: signed.signedUrl };
        }),
      );
      setPhotos(views);
    },
    [client],
  );

  useEffect(() => {
    if (!selectedId) {
      setPhotos([]);
      return;
    }
    let alive = true;
    void loadPhotos(selectedId).catch((reason: unknown) => {
      if (alive) setError(errorText(reason));
    });
    return () => {
      alive = false;
    };
  }, [loadPhotos, selectedId]);

  const signIn = async (selectAccount = false) => {
    if (!client) return;
    setBusy(true);
    setError("");
    const { error: signInError } = await client.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: window.location.origin,
        ...(selectAccount ? { queryParams: { prompt: "select_account" } } : {}),
      },
    });
    if (signInError) {
      setError(signInError.message);
      setBusy(false);
    }
  };

  const signInWithEmail = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!client) return;
    setBusy(true);
    setError("");
    const { error: signInError } = await client.auth.signInWithPassword({
      email: authEmailForLogin(loginEmail),
      password: loginPassword,
    });
    setBusy(false);
    if (signInError) {
      setError(signInError.message);
      return;
    }
    setLoginPassword("");
  };

  const registerWithEmail = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!client) return;
    if (registrationPassword.length < 6) {
      setError("Heslo musí mať aspoň 6 znakov.");
      return;
    }
    if (registrationPassword !== registrationPasswordConfirmation) {
      setError("Heslá sa nezhodujú.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    const { data, error: registrationError } = await client.auth.signUp({
      email: loginEmail.trim().toLowerCase(),
      password: registrationPassword,
      options: { emailRedirectTo: window.location.origin },
    });
    setBusy(false);
    if (registrationError) {
      setError(registrationError.message);
      return;
    }
    setRegistrationPassword("");
    setRegistrationPasswordConfirmation("");
    setNotice(data.session
      ? "Účet bol vytvorený a môžete pokračovať."
      : "Účet bol vytvorený. Potvrďte registráciu cez odkaz v e-maile.");
  };

  const sendPasswordReset = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!client) return;
    setBusy(true);
    setError("");
    setNotice("");
    const { error: resetError } = await client.auth.resetPasswordForEmail(authEmailForLogin(loginEmail), {
      redirectTo: window.location.origin,
    });
    setBusy(false);
    if (resetError) {
      setError(resetError.message);
      return;
    }
    setPasswordResetSent(true);
    setNotice("Ak vám účet existuje, poslali sme vám e-mail s odkazom na nastavenie nového hesla.");
  };

  const updatePassword = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!client) return;
    if (newPassword.length < 6) {
      setError("Nové heslo musí mať aspoň 6 znakov.");
      return;
    }
    if (newPassword !== newPasswordConfirmation) {
      setError("Heslá sa nezhodujú.");
      return;
    }
    setBusy(true);
    setError("");
    const { error: updateError } = await client.auth.updateUser({ password: newPassword });
    setBusy(false);
    if (updateError) {
      setError(updateError.message);
      return;
    }
    setNewPassword("");
    setNewPasswordConfirmation("");
    setIsPasswordRecovery(false);
    setNotice("Heslo bolo úspešne zmenené.");
  };

  const connectGoogleCalendar = async () => {
    if (!client) return;
    setGoogleCalendarBusy(true);
    setGoogleCalendarMessage("");
    const redirectUrl = new URL(window.location.origin);
    redirectUrl.searchParams.set("google_calendar", "connect");
    const { error: connectionError } = await client.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: redirectUrl.toString(),
        scopes: "https://www.googleapis.com/auth/calendar.events.owned",
        queryParams: { access_type: "offline", prompt: "consent" },
      },
    });
    if (connectionError) {
      setGoogleCalendarMessage(connectionError.message);
      setGoogleCalendarBusy(false);
    }
  };

  const switchAccount = async () => {
    if (!client) return;
    try {
      await removeDevicePushSubscription(client);
    } catch (reason: unknown) {
      setError(`Pred prepnutím účtu sa nepodarilo vypnúť notifikácie: ${errorText(reason)}`);
      return;
    }
    await signIn(true);
  };

  const signOut = async () => {
    if (!client) return;
    try {
      await removeDevicePushSubscription(client);
    } catch (reason: unknown) {
      setError(`Pred odhlásením sa nepodarilo vypnúť notifikácie: ${errorText(reason)}`);
      return;
    }
    const { error: signOutError } = await client.auth.signOut();
    if (signOutError) setError(signOutError.message);
  };

  const searchCompaniesForJoin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!client) return;
    setBusy(true);
    setError("");
    setCompanySearchResults([]);
    const { data, error: searchError } = await client.rpc("search_companies_for_join", {
      p_name: companySearchName.trim(),
    });
    if (searchError) setError(searchError.message);
    else if (!data?.length) setNotice("Firmu s takýmto názvom sme nenašli.");
    else {
      setCompanySearchResults(data as CompanySearchResult[]);
      setNotice("");
    }
    setBusy(false);
  };

  const requestCompanyJoin = async (company: CompanySearchResult) => {
    if (!client) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { data: requestId, error: requestError } = await client.rpc("request_company_join", {
        p_company_id: company.company_id,
      });
      if (requestError) throw requestError;
      const { error: emailError } = await client.functions.invoke("send-email", {
        body: { template: "company_join_request", to: "", data: { requestId } },
      });
      if (emailError) {
        setNotice("Žiadosť bola zaevidovaná, ale e-mail vedeniu sa nepodarilo odoslať. Skúste to neskôr alebo kontaktujte firmu priamo.");
        setError(emailError.message);
      } else {
        setNotice(`Žiadosť o vstup do firmy ${company.company_name} bola odoslaná vedeniu.`);
      }
      setCompanySearchResults([]);
    } catch (reason: unknown) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  };

  const reviewCompanyJoinRequest = async (request: CompanyJoinRequest, approve: boolean) => {
    if (!client) return;
    setBusy(true);
    setError("");
    try {
      const { error: reviewError } = await client.rpc("review_company_join_request", {
        p_request_id: request.id,
        p_approve: approve,
      });
      if (reviewError) throw reviewError;
      setJoinRequests((current) => current.filter((item) => item.id !== request.id));
      setNotice(approve ? `${request.full_name || request.email} bol pridaný do firmy.` : "Žiadosť bola odstránená.");
      if (approve) await refreshWorkspace();
    } catch (reason: unknown) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  };

  const createCompany = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!client) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    const { error: createError } = await client.rpc("create_company", {
      p_name: String(form.get("name") ?? ""),
      p_billing_name: String(form.get("billing_name") ?? ""),
      p_billing_ico: String(form.get("billing_ico") ?? ""),
      p_billing_dic: String(form.get("billing_dic") ?? ""),
      p_billing_ic_dph: String(form.get("billing_ic_dph") ?? ""),
      p_billing_address: String(form.get("billing_address") ?? ""),
    });
    if (createError) setError(createError.message);
    else {
      const { data: refreshed, error: refreshError } = await client
        .from("memberships")
        .select("id, company_id, user_id, email, full_name, role, is_employee, is_salesperson, is_sales_lead, is_installation_lead, is_external, is_minor, active, deactivated_at, created_at")
        .eq("user_id", session?.user.id ?? "");
      if (refreshError) setError(refreshError.message);
      else {
        const memberRows = (refreshed ?? []) as Membership[];
        const { data: companyRows, error: companyError } = await client
          .from("companies")
          .select("id, name, plan, pro_trial_started_at, pro_trial_ends_at, selected_plan, billing_name, billing_ico, billing_dic, billing_ic_dph, billing_address")
          .in("id", memberRows.map((membership) => membership.company_id));
        if (companyError) setError(companyError.message);
        else {
          const companyById = new Map(((companyRows ?? []) as Company[]).map((company) => [company.id, company]));
          const workspaces = memberRows.flatMap((membership) => {
            const company = companyById.get(membership.company_id);
            return company ? [{ ...membership, company }] : [];
          });
          setMemberships(workspaces);
          setCompanyId(workspaces[workspaces.length - 1]?.company_id ?? "");
          setNotice("Firemný priestor je pripravený.");
          if (session?.user.email) {
            void sendTransactionalEmail(client, "company_welcome", session.user.email, {
              companyName: String(form.get("name") ?? ""),
              fullName: session.user.user_metadata?.full_name ?? "",
            });
          }
        }
      }
    }
    setBusy(false);
  };

  const saveEntry = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!client || !activeMembership || !session) return;
    if (!activeMembership.active) {
      setError("Pracovné záznamy môže pridávať iba aktívny člen firmy.");
      return;
    }
    const form = new FormData(event.currentTarget);
    const values = {
      company_id: activeMembership.company_id,
      user_id: session.user.id,
      worked_at: new Date(String(form.get("worked_at"))).toISOString(),
      hours: Number(form.get("hours")),
      work_type: String(form.get("work_type")).trim(),
      workplace: String(form.get("workplace")).trim(),
      note: String(form.get("note") ?? "").trim() || null,
    };
    if (!Number.isFinite(values.hours) || values.hours <= 0 || values.hours > 24) {
      setError("Zadajte počet hodín od 0,25 do 24.");
      return;
    }
    setBusy(true);
    setError("");
    let entryId = editingEntry?.id ?? "";
    let saveError: string | null = null;
    if (editingEntry) {
      if (editingEntry.status === "APPROVED" && editingEntry.user_id === session.user.id) {
        const { error: updateError } = await client.rpc("update_approved_own_work_entry", {
          p_entry_id: editingEntry.id,
          p_worked_at: values.worked_at,
          p_hours: values.hours,
          p_work_type: values.work_type,
          p_workplace: values.workplace,
          p_note: values.note,
        });
        if (updateError) saveError = updateError.message;
      } else {
        const { error: updateError } = await client
          .from("work_entries")
          .update(values)
          .eq("id", editingEntry.id)
          .eq("company_id", activeCompanyId);
        if (updateError) saveError = updateError.message;
      }
    } else {
      const { data, error: insertError } = await client
        .from("work_entries")
        .insert(values)
        .select("id")
        .single();
      if (insertError) saveError = insertError.message;
      else entryId = data.id;
    }
    if (saveError) setError(saveError);
    else {
      if (editingEntry?.status === "REJECTED") {
        const { error: resubmitError } = await client.rpc("resubmit_work_entry", { p_entry_id: editingEntry.id });
        if (resubmitError) {
          setError(resubmitError.message);
          setBusy(false);
          return;
        }
      }
      const photosError = pendingPhotos.length ? await uploadFilesToEntry(entryId, pendingPhotos) : null;
      await refreshWorkspace();
      await refreshAttendance();
      setEditingEntry(null);
      setPendingPhotos([]);
      setShowEntryForm(false);
      if (photosError) {
        setError(`Záznam bol uložený, no fotografie sa nepodarilo úplne pridať: ${photosError}`);
      } else {
        setNotice(editingEntry?.status === "APPROVED" && editingEntry.user_id === session.user.id
          ? "Záznam bol upravený a odoslaný na opätovné schválenie."
          : editingEntry ? "Záznam bol upravený a dochádzka zosynchronizovaná." : "Záznam bol uložený a dochádzka zosynchronizovaná.");
      }
    }
    setBusy(false);
  };

  const changeReview = async (entry: WorkEntry, status: "APPROVED" | "REJECTED") => {
    if (!client) return;
    const reviewNote = status === "REJECTED" ? window.prompt("Dôvod vrátenia (voliteľné):") : null;
    if (status === "REJECTED" && reviewNote === null) return;
    setBusy(true);
    setError("");
    const { error: reviewError } = await client.rpc("review_work_entry", {
      p_entry_id: entry.id,
      p_status: status,
      p_review_note: reviewNote,
    });
    if (reviewError) setError(reviewError.message);
    else {
      await refreshWorkspace();
      setNotice(status === "APPROVED" ? "Záznam bol schválený." : "Záznam bol vrátený na opravu.");
    }
    setBusy(false);
  };

  const removeEntry = async (entry: WorkEntry) => {
    if (!client || !window.confirm("Naozaj chcete odstrániť tento pracovný záznam a jeho fotografie?")) return;
    setBusy(true);
    setError("");
    const { data: rows, error: photosError } = await client
      .from("photos")
      .select("storage_path")
      .eq("work_entry_id", entry.id);
    if (photosError) {
      setError(photosError.message);
      setBusy(false);
      return;
    }
    const paths = ((rows ?? []) as Pick<Photo, "storage_path">[]).map((photo) => photo.storage_path);
    if (paths.length) {
      const { error: storageError } = await client.storage.from(PHOTO_BUCKET).remove(paths);
      if (storageError) {
        setError(storageError.message);
        setBusy(false);
        return;
      }
    }
    const { error: deleteError } = await client.from("work_entries").delete().eq("id", entry.id);
    if (deleteError) setError(deleteError.message);
    else {
      setSelectedId(null);
      await refreshWorkspace();
      await refreshAttendance();
      setNotice("Záznam a fotografie boli odstránené.");
    }
    setBusy(false);
  };

  const validatePhotoFiles = (files: File[]) => {
    for (const file of files) {
      if (!PHOTO_TYPES.includes(file.type) || file.size > MAX_PHOTO_BYTES) {
        return "Povolené sú JPG, PNG alebo WebP do veľkosti 8 MB.";
      }
    }
    return null;
  };

  const choosePhotos = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (!files.length) return;
    const validationError = validatePhotoFiles(files);
    if (validationError) {
      setError(validationError);
      return;
    }
    if (pendingPhotos.length + files.length > MAX_PHOTOS) {
      setError(`K jednému záznamu môžete pridať najviac ${MAX_PHOTOS} fotografií.`);
      return;
    }
    setError("");
    setPendingPhotos((current) => [...current, ...files]);
  };

  async function uploadFilesToEntry(entryId: string, files: File[]) {
    if (!client || !activeMembership) return "Firemný priestor nie je dostupný.";
    const { count, error: countError } = await client
      .from("photos")
      .select("id", { count: "exact", head: true })
      .eq("work_entry_id", entryId);
    if (countError) return countError.message;
    if ((count ?? 0) + files.length > MAX_PHOTOS) {
      return `K jednému záznamu môžete pridať najviac ${MAX_PHOTOS} fotografií.`;
    }

    for (const file of files) {
      const extension = file.type === "image/jpeg" ? "jpg" : file.type.split("/")[1];
      const path = `${activeMembership.company_id}/${entryId}/${crypto.randomUUID()}.${extension}`;
      const { error: uploadError } = await client.storage.from(PHOTO_BUCKET).upload(path, file, {
        contentType: file.type,
        upsert: false,
      });
      if (uploadError) return uploadError.message;
      const { error: metadataError } = await client.from("photos").insert({
        company_id: activeMembership.company_id,
        work_entry_id: entryId,
        storage_path: path,
        file_name: file.name,
        mime_type: file.type,
        size_bytes: file.size,
      });
      if (metadataError) {
        const { error: cleanupError } = await client.storage.from(PHOTO_BUCKET).remove([path]);
        return cleanupError
          ? `${metadataError.message} Súbor sa nepodarilo vyčistiť z úložiska: ${cleanupError.message}`
          : metadataError.message;
      }
    }
    return null;
  }

  const uploadPhotos = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (!client || !selectedEntry || files.length === 0) return;
    const validationError = validatePhotoFiles(files);
    if (validationError) {
      setError(validationError);
      return;
    }
    setBusy(true);
    setError("");
    const uploadError = await uploadFilesToEntry(selectedEntry.id, files);
    if (uploadError) setError(uploadError);
    await loadPhotos(selectedEntry.id).catch((reason: unknown) => setError(errorText(reason)));
    setBusy(false);
  };

  const downloadPhoto = async (photo: PhotoView) => {
    if (!client) return;
    setBusy(true);
    setError("");
    const { data, error: downloadError } = await client.storage.from(PHOTO_BUCKET).download(photo.storage_path);
    if (downloadError) {
      setError(downloadError.message);
      setBusy(false);
      return;
    }
    const objectUrl = URL.createObjectURL(data);
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = photo.file_name;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    setBusy(false);
  };

  const removePhoto = async (photo: PhotoView) => {
    if (!client || !window.confirm(`Odstrániť fotografiu „${photo.file_name}“?`)) return;
    setBusy(true);
    setError("");
    const { error: storageError } = await client.storage.from(PHOTO_BUCKET).remove([photo.storage_path]);
    if (storageError) {
      setError(storageError.message);
      setBusy(false);
      return;
    }
    const { error: metadataError } = await client.from("photos").delete().eq("id", photo.id);
    if (metadataError) setError(metadataError.message);
    else await loadPhotos(photo.work_entry_id).catch((reason: unknown) => setError(errorText(reason)));
    setBusy(false);
  };

  const addMember = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!client || !activeCompanyId) return;
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const memberType = String(form.get("member_type") ?? "EMPLOYEE");
    const isExternal = memberType === "EXTERNAL_EMPLOYEE";
    const isEmployee = memberType === "EMPLOYEE" || isExternal || memberType === "EMPLOYED_ACCOUNTANT";
    const role = memberType === "EMPLOYEE" || isExternal
      ? "EMPLOYEE"
      : memberType === "MANAGER"
        ? "MANAGER"
        : "ACCOUNTANT";
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { data: result, error: addError } = await client.rpc("add_or_invite_company_member", {
        p_company_id: activeCompanyId,
        p_email: String(form.get("email") ?? ""),
        p_full_name: String(form.get("full_name") ?? ""),
        p_role: role,
        p_is_employee: isEmployee,
        p_is_external: isExternal,
        p_is_minor: isEmployee && !isExternal && form.get("is_minor") === "on",
      });
      if (addError) throw addError;

      if (result?.status === "invited") {
        const { error: emailError } = await client.functions.invoke("send-email", {
          body: {
            template: "company_invitation",
            to: "",
            data: { invitationId: result.invitation_id },
          },
        });
        if (emailError) {
          setError(emailError.message);
          setNotice("Pozvanie je uložené, ale e-mail sa nepodarilo odoslať. Skúste ho odoslať znova.");
          return;
        }
        setNotice(`Pozvánka bola odoslaná na ${String(form.get("email") ?? "")}. Po prihlásení sa člen automaticky pridá do firmy.`);
      } else {
        setNotice("Člen bol pridaný do firemného priestoru.");
      }
      formElement.reset();
      setNewMemberType("EMPLOYEE");
      await refreshWorkspace();
    } catch (reason: unknown) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  };

  const removeMember = async (membership: Membership) => {
    if (!client || !window.confirm(`Odobrať ${membership.email} prístup do firmy? Jeho pracovná história zostane dostupná vedúcemu.`)) return;
    setBusy(true);
    setError("");
    const { error: removeError } = await client.rpc("remove_company_member", {
      p_membership_id: membership.id,
    });
    if (removeError) setError(removeError.message);
    else await refreshWorkspace();
    setBusy(false);
  };

  const updateMemberRole = async (membership: Membership, role: Role) => {
    if (!client) return;
    setBusy(true);
    setError("");
    const { error: roleError } = await client.rpc("update_member_role", {
      p_membership_id: membership.id,
      p_new_role: role,
    });
    if (roleError) setError(roleError.message);
    else setRoster((current) => current.map((member) => member.id === membership.id ? { ...member, role } : member));
    setBusy(false);
  };

  const updateMemberPermissions = async (
    membership: Membership,
    permission: "is_employee" | "is_salesperson" | "is_sales_lead" | "is_installation_lead" | "is_external" | "is_minor",
    enabled: boolean,
  ) => {
    if (!client) return;
    const nextEmployee = permission === "is_employee" ? enabled : Boolean(membership.is_employee);
    const nextSalesperson = permission === "is_salesperson" ? enabled : Boolean(membership.is_salesperson);
    const nextSalesLead = permission === "is_sales_lead" ? enabled : Boolean(membership.is_sales_lead);
    const nextInstallationLead = permission === "is_installation_lead" ? enabled : Boolean(membership.is_installation_lead);
    const nextExternal = permission === "is_external" ? enabled : Boolean(membership.is_external);
    const nextMinor = permission === "is_minor"
      ? enabled
      : (permission === "is_external" && enabled) || (permission === "is_employee" && !enabled)
        ? false
        : Boolean(membership.is_minor);
    setBusy(true);
    setError("");
    try {
      const { error: permissionError } = await client.rpc("update_member_permissions", {
        p_membership_id: membership.id,
        p_is_employee: nextEmployee,
        p_is_salesperson: nextSalesperson,
        p_is_external: nextExternal,
        p_is_minor: nextMinor,
        p_is_sales_lead: nextSalesLead,
        p_is_installation_lead: nextInstallationLead,
      });
      if (permissionError) throw permissionError;
      setRoster((current) => current.map((member) => member.id === membership.id
        ? { ...member, is_employee: nextEmployee, is_salesperson: nextSalesperson, is_sales_lead: nextSalesLead, is_installation_lead: nextInstallationLead, is_external: nextExternal, is_minor: nextMinor }
        : member));
      setMemberships((current) => current.map((member) => member.id === membership.id
        ? { ...member, is_employee: nextEmployee, is_salesperson: nextSalesperson, is_sales_lead: nextSalesLead, is_installation_lead: nextInstallationLead, is_external: nextExternal, is_minor: nextMinor }
        : member));
    } catch (reason: unknown) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  };

  const createWorkOrder = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!client || !activeCompanyId) return;
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const selectedAssigneeIds = form.getAll("assignee_ids").map(String).filter(Boolean);
    const assigneeIds = canAssignWorkOrders ? selectedAssigneeIds : session?.user.id ? [session.user.id] : [];
    const timeToArrange = form.get("time_to_arrange") === "on";
    const startsAt = timeToArrange ? "" : String(form.get("starts_at") ?? "");
    const endsAt = timeToArrange ? "" : String(form.get("ends_at") ?? "");
    const customerName = workOrderCustomerSearch.trim();
    if (assigneeIds.length === 0) {
      setError("Vyberte aspoň jedného zamestnanca.");
      return;
    }
    if (customerName && customerName.length < 2) {
      setError("Meno zákazníka musí mať aspoň 2 znaky.");
      return;
    }
    if (Boolean(startsAt) !== Boolean(endsAt) || (startsAt && endsAt && endsAt <= startsAt)) {
      setError("Vyplňte začiatok aj koniec zákazky a skontrolujte časový interval.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { error: createError } = await client.rpc("create_work_order_with_customer", {
        p_company_id: activeCompanyId,
        p_assignee_ids: assigneeIds,
        p_title: String(form.get("title") ?? ""),
        p_work_type: String(form.get("work_type") ?? "INSTALLATION"),
        p_address: String(form.get("address") ?? ""),
        p_due_date: String(form.get("due_date") ?? ""),
        p_description: String(form.get("description") ?? ""),
        p_contact_phone: String(form.get("contact_phone") ?? ""),
        p_starts_at: startsAt || null,
        p_ends_at: endsAt || null,
        p_time_to_arrange: timeToArrange,
        p_customer_id: workOrderSelectedCustomerId || null,
        p_customer_name: customerName || null,
        p_customer_email: String(form.get("customer_email") ?? "").trim() || null,
      });
      if (createError) {
        setError(createError.message);
        return;
      }
      await refreshWorkOrders();
      if (canAccessCustomers) await refreshCustomers();
      formElement.reset();
      setSelectedAssigneeIds([""]);
      setWorkOrderCustomerSearch("");
      setWorkOrderSelectedCustomerId("");
      setWorkOrderCustomerMatches([]);
      setShowWorkOrderForm(false);
      setNotice(isManager
        ? customerName
          ? "Zákazka bola priradená zamestnancom a prepojená so zákazníkom; nový zákazník bol pridaný do zoznamu, ak ešte neexistoval."
          : "Zákazka bola priradená vybraným zamestnancom. Po prijatí sa zobrazí jej potvrdený stav."
        : "Zákazka bola pridaná do vášho kalendára.");
    } catch (reason: unknown) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  };

  const createTeamAnnouncement = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!client) {
      setError("Aplikácia nie je pripojená k Supabase.");
      return;
    }
    if (!activeCompanyId) {
      setError("Vyberte firmu, do ktorej chcete oznam pridať.");
      return;
    }
    if (!session?.user.id) {
      setError("Pred pridaním oznamu sa prihláste.");
      return;
    }
    if (!canAccessTeam) {
      setError("Oznamy môže pridávať vlastník, vedúci alebo vedúci predaja.");
      return;
    }
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const title = String(form.get("title") ?? "").trim();
    const body = String(form.get("body") ?? "").trim();
    if (!title || !body) {
      setError("Vyplňte názov aj text oznamu.");
      return;
    }
    const isEditing = Boolean(editingAnnouncementId);
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (editingAnnouncementId) {
        const { error: updateError } = await client.from("team_announcements")
          .update({ title, body })
          .eq("company_id", activeCompanyId)
          .eq("id", editingAnnouncementId)
          .select("id")
          .single();
        if (updateError) throw updateError;
      } else {
        const { error: announcementError } = await client.from("team_announcements").insert({
          company_id: activeCompanyId,
          created_by: session.user.id,
          title,
          body,
        });
        if (announcementError) throw announcementError;
      }
      await refreshTeamAnnouncements();
      formElement.reset();
      setEditingAnnouncementId(null);
      setNotice(isEditing ? "Oznam bol upravený." : "Oznam bol zverejnený v časti Čo je nové.");
    } catch (reason: unknown) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  };

  const acceptWorkOrder = async (workOrderId: string) => {
    if (!client) return false;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { error: acceptError } = await client.rpc("accept_work_order_assignment", {
        p_work_order_id: workOrderId,
      });
      if (acceptError) throw acceptError;
      await refreshWorkOrders();
      setNotice("Zákazku ste prijali.");
      return true;
    } catch (reason: unknown) {
      setError(errorText(reason));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const rejectWorkOrder = async (workOrderId: string) => {
    if (!client) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { error: rejectError } = await client.rpc("reject_work_order_assignment", {
        p_work_order_id: workOrderId,
      });
      if (rejectError) throw rejectError;
      await refreshWorkOrders();
      setNotice("Zákazku ste odmietli a vlastníkovi alebo vedúcemu sa zobrazí medzi vrátenými.");
    } catch (reason: unknown) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  };

  const openWorkOrderDetails = (workOrderId: string) => {
    setWorkOrderSearch("");
    setWorkOrderDateFilter("");
    setWorkOrderTab("ALL");
    setExpandedWorkOrderId(workOrderId);
    setWorkOrderPopupId(workOrderId);
    setPage("workOrders");
  };

  const acceptAndOpenWorkOrder = async (workOrderId: string) => {
    if (await acceptWorkOrder(workOrderId)) openWorkOrderDetails(workOrderId);
  };

  const reassignDeclinedWorkOrder = async (event: FormEvent<HTMLFormElement>, order: WorkOrder) => {
    event.preventDefault();
    if (!client) return;
    const assigneeId = String(new FormData(event.currentTarget).get("assignee_id") ?? "");
    if (!assigneeId) {
      setError("Vyberte zamestnanca, ktorému chcete zákazku prideliť.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const { error: reassignError } = await client.rpc("reassign_declined_work_order", {
        p_work_order_id: order.id,
        p_assignee_id: assigneeId,
      });
      if (reassignError) throw reassignError;
      await refreshWorkOrders();
      setNotice("Zákazka bola pridelená ďalšiemu zamestnancovi.");
    } catch (reason: unknown) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  };

  const createGoogleSheetsScript = async () => {
    if (!client || !activeCompanyId) return;
    if (googleSheetsConnection?.configured && !window.confirm("Vytvorením nového kľúča prestane fungovať aktuálny skript, kým doň nevložíte nový kľúč a znovu ho nenasadíte. Pokračovať?")) return;
    setGoogleSheetsBusy(true);
    setGoogleSheetsError("");
    setGoogleSheetsMessage("");
    setNotice("");
    try {
      const { data, error: createError } = await client.functions.invoke<{ secret?: string }>("google-sheets-sync", {
        body: { action: "create", companyId: activeCompanyId },
      });
      if (createError) throw new Error(await functionErrorText(createError));
      if (!data?.secret) throw new Error("Bezpečnostný kľúč sa nepodarilo vytvoriť.");
      setGoogleSheetsSecret(data.secret);
      setGoogleSheetsWebAppUrl("");
      setGoogleSheetsConnection((current) => ({
        connected: false,
        configured: true,
        lastSyncAt: current?.lastSyncAt ?? null,
        webAppUrl: null,
      }));
      setNotice("Kľúč je pripravený. Skopírujte celý skript do editora Google Apps Script.");
    } catch (reason: unknown) {
      setGoogleSheetsError(googleSheetsErrorMessage(errorText(reason)));
    } finally {
      setGoogleSheetsBusy(false);
    }
  };

  const copyGoogleSheetsScript = async () => {
    try {
      await navigator.clipboard.writeText(GOOGLE_SHEETS_APPS_SCRIPT.replace("__WORKENA_SHARED_SECRET__", googleSheetsSecret));
      setNotice("Skript bol skopírovaný. Vložte ho v editore Apps Script.");
    } catch (reason: unknown) {
      setGoogleSheetsError(`Skript sa nepodarilo skopírovať: ${errorText(reason)}`);
    }
  };

  const configureGoogleSheets = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!client || !activeCompanyId) return;
    setGoogleSheetsBusy(true);
    setGoogleSheetsError("");
    setGoogleSheetsMessage("");
    setNotice("");
    try {
      const { data, error: configureError } = await client.functions.invoke<{ connected: boolean; webAppUrl?: string }>("google-sheets-sync", {
        body: { action: "configure", companyId: activeCompanyId, webAppUrl: googleSheetsWebAppUrl },
      });
      if (configureError) throw new Error(await functionErrorText(configureError));
      if (!data?.connected) throw new Error("Google Tabuľku sa nepodarilo prepojiť.");
      setGoogleSheetsConnection((current) => ({
        connected: true,
        configured: true,
        lastSyncAt: current?.lastSyncAt ?? null,
        webAppUrl: data.webAppUrl ?? googleSheetsWebAppUrl.trim(),
      }));
      setNotice("Google Tabuľka je prepojená. Synchronizáciu spustíte tlačidlom.");
    } catch (reason: unknown) {
      setGoogleSheetsError(googleSheetsErrorMessage(errorText(reason)));
    } finally {
      setGoogleSheetsBusy(false);
    }
  };

  const syncGoogleSheetsCustomers = async () => {
    if (!client || !activeCompanyId) return;
    setGoogleSheetsBusy(true);
    setGoogleSheetsError("");
    setGoogleSheetsMessage("Synchronizácia prebieha…");
    setNotice("");
    try {
      const { data, error: syncError } = await client.functions.invoke<{
        syncedAt: string;
        createdFromSheet: number;
        createdInSheet: number;
        updatedInWorkena: number;
        updatedInSheet: number;
        deletedInWorkena: number;
        deletedInSheet: number;
      }>("google-sheets-sync", { body: { action: "sync", companyId: activeCompanyId } });
      if (syncError) throw new Error(await functionErrorText(syncError));
      if (!data?.syncedAt) throw new Error("Synchronizácia nevrátila potvrdený výsledok.");
      await refreshCustomers();
      setGoogleSheetsConnection((current) => current ? { ...current, connected: true, lastSyncAt: data.syncedAt } : current);
      setGoogleSheetsMessage(
        `Synchronizácia dokončená. Nové z tabuľky: ${data.createdFromSheet}; nové v tabuľke: ${data.createdInSheet}; zmenené v Workene: ${data.updatedInWorkena}; zmenené v tabuľke: ${data.updatedInSheet}; vymazané v Workene: ${data.deletedInWorkena}; vymazané v tabuľke: ${data.deletedInSheet}.`,
      );
    } catch (reason: unknown) {
      setGoogleSheetsError(googleSheetsErrorMessage(errorText(reason)));
      setGoogleSheetsMessage("");
    } finally {
      setGoogleSheetsBusy(false);
    }
  };

  const disconnectGoogleSheets = async () => {
    if (!client || !activeCompanyId || !window.confirm("Odpojiť Google Tabuľku? Ďalšie zmeny sa už nebudú synchronizovať.")) return;
    setGoogleSheetsBusy(true);
    setGoogleSheetsError("");
    setGoogleSheetsMessage("");
    setNotice("");
    try {
      const { error: disconnectError } = await client.functions.invoke("google-sheets-sync", {
        body: { action: "disconnect", companyId: activeCompanyId },
      });
      if (disconnectError) throw new Error(await functionErrorText(disconnectError));
      setGoogleSheetsConnection({ connected: false, configured: false, lastSyncAt: null, webAppUrl: null });
      setGoogleSheetsWebAppUrl("");
      setGoogleSheetsSecret("");
      setNotice("Google Tabuľka bola odpojená.");
    } catch (reason: unknown) {
      setGoogleSheetsError(googleSheetsErrorMessage(errorText(reason)));
    } finally {
      setGoogleSheetsBusy(false);
    }
  };

  const saveCustomer = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!client || !activeCompanyId || !canAccessCustomers) return;
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const salespersonId = isCompanyOwner
      ? String(form.get("salesperson_id") ?? "")
      : session?.user.id ?? "";
    const priceValue = String(form.get("estimated_price") ?? "").trim();
    const payload = {
      company_id: activeCompanyId,
      salesperson_id: salespersonId,
      customer_date: String(form.get("customer_date") ?? ""),
      full_name: String(form.get("full_name") ?? "").trim(),
      location: String(form.get("location") ?? "").trim(),
      lead_source: String(form.get("lead_source") ?? "").trim(),
      product: String(form.get("product") ?? "").trim(),
      quote_sent_date: String(form.get("quote_sent_date") ?? "") || null,
      contact_details: String(form.get("contact_details") ?? "").trim(),
      estimated_price: priceValue ? Number(priceValue) : null,
      status: String(form.get("status") ?? "NO_RESPONSE") as CustomerStatus,
      updated_at: new Date().toISOString(),
    };
    if (isCompanyOwner && !roster.some((member) => member.user_id === salespersonId && member.is_salesperson)) {
      setError("Vyberte aktívneho člena s právom obchodníka.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { error: customerError } = editingCustomer
        ? await client.from("customers").update(payload).eq("id", editingCustomer.id).eq("company_id", activeCompanyId).select("id").single()
        : await client.from("customers").insert(payload).select("id").single();
      if (customerError) throw customerError;
      await refreshCustomers();
      let sheetSyncFailed = false;
      const shouldSyncCustomerToSheet = !editingCustomer
        && (isCompanyOwner || (salespersonId === session?.user.id && googleSheetsConnection?.connected));
      if (shouldSyncCustomerToSheet) {
        setGoogleSheetsBusy(true);
        try {
          const { data: syncData, error: syncError } = await client.functions.invoke<{ syncedAt: string }>(
            "google-sheets-sync",
            { body: { action: "sync", companyId: activeCompanyId, ...(isCompanyOwner ? { salespersonId } : {}) } },
          );
          if (syncError) throw new Error(await functionErrorText(syncError));
          if (!syncData?.syncedAt) throw new Error("Synchronizácia nevrátila potvrdený výsledok.");
          setGoogleSheetsConnection((current) => current ? { ...current, lastSyncAt: syncData.syncedAt } : current);
          setGoogleSheetsError("");
          setGoogleSheetsMessage("Nový zákazník bol automaticky pridaný aj do Google Tabuľky.");
          setGoogleSheetsError("");
          setGoogleSheetsMessage("Nový zákazník bol automaticky pridaný aj do Google Tabuľky.");
        } catch (reason: unknown) {
          sheetSyncFailed = true;
          setGoogleSheetsError(googleSheetsErrorMessage(errorText(reason)));
          setGoogleSheetsMessage("");
        } finally {
          setGoogleSheetsBusy(false);
        }
      }
      setEditingCustomer(null);
      setShowCustomerForm(false);
      setNotice(sheetSyncFailed
        ? "Zákazník bol pridaný do Workeny, ale synchronizácia s Google Tabuľkou zlyhala. Skúste ju spustiť tlačidlom Synchronizovať."
        : editingCustomer ? "Zákazník bol upravený." : "Zákazník bol pridaný.");
      formElement.reset();
    } catch (reason: unknown) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  };

  const changeCustomerStatus = async (customer: Customer, status: CustomerStatus) => {
    if (!client) return;
    setBusy(true);
    setError("");
    try {
      const { error: statusError } = await client.from("customers").update({ status, updated_at: new Date().toISOString() }).eq("id", customer.id).select("id").single();
      if (statusError) throw statusError;
      await refreshCustomers();
    } catch (reason: unknown) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  };

  const deleteCustomer = async (customer: Customer) => {
    if (!client || !window.confirm(`Naozaj chcete vymazať zákazníka „${customer.full_name}“?`)) return;
    setBusy(true);
    setError("");
    setNotice("");
    setGoogleSheetsError("");
    setGoogleSheetsMessage("");
    try {
      const { error: deleteError } = await client.from("customers").delete().eq("id", customer.id).select("id").single();
      if (deleteError) throw deleteError;
      await refreshCustomers();
      const shouldSyncCustomerToSheet = isCompanyOwner || googleSheetsConnection?.connected;
      if (!shouldSyncCustomerToSheet || !activeCompanyId) {
        setNotice("Zákazník bol vymazaný z Workeny.");
        return;
      }

      setGoogleSheetsBusy(true);
      try {
        const { data: syncData, error: syncError } = await client.functions.invoke<{ syncedAt: string; deletedInSheet: number }>(
          "google-sheets-sync",
          {
            body: {
              action: "sync",
              companyId: activeCompanyId,
              ...(isCompanyOwner && customer.salesperson_id !== session?.user.id
                ? { salespersonId: customer.salesperson_id }
                : {}),
            },
          },
        );
        if (syncError) throw new Error(await functionErrorText(syncError));
        if (!syncData?.syncedAt) throw new Error("Synchronizácia nevrátila potvrdený výsledok.");
        setGoogleSheetsConnection((current) => current ? { ...current, lastSyncAt: syncData.syncedAt } : current);
        setGoogleSheetsMessage(`Zákazník bol vymazaný. Vymazané z Google Tabuľky: ${syncData.deletedInSheet}.`);
        setNotice("Zákazník bol vymazaný z Workeny aj synchronizovaný s Google Tabuľkou.");
      } catch (reason: unknown) {
        setGoogleSheetsError(googleSheetsErrorMessage(errorText(reason)));
        setNotice("Zákazník bol vymazaný z Workeny, ale zmenu sa nepodarilo synchronizovať s Google Tabuľkou.");
      } finally {
        setGoogleSheetsBusy(false);
      }
    } catch (reason: unknown) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  };

  const saveWorkOrderDetails = async (event: FormEvent<HTMLFormElement>, order: WorkOrder) => {
    event.preventDefault();
    if (!client) return;
    const form = new FormData(event.currentTarget);
    const assigneeIds = canAssignWorkOrders && order.status !== "DONE" && form.has("assignee_ids")
      ? form.getAll("assignee_ids").map(String).filter(Boolean)
      : null;
    if (assigneeIds && (assigneeIds.length === 0 || new Set(assigneeIds).size !== assigneeIds.length)) {
      setError("Vyberte aspoň jedného pracovníka a odstráňte prípadné duplicity.");
      return;
    }
    const currentAssigneeIds = (order.assignees ?? [])
      .filter((assignment) => !assignment.declined_at && !assignment.reassigned_at)
      .map((assignment) => assignment.user_id);
    const assigneeIdsChanged = Boolean(assigneeIds && (
      assigneeIds.length !== currentAssigneeIds.length
      || assigneeIds[0] !== currentAssigneeIds[0]
      || assigneeIds.some((userId) => !currentAssigneeIds.includes(userId))
    ));
    const timeToArrange = form.get("time_to_arrange") === "on";
    const startsAt = timeToArrange ? "" : String(form.get("starts_at") ?? "");
    const endsAt = timeToArrange ? "" : String(form.get("ends_at") ?? "");
    if (Boolean(startsAt) !== Boolean(endsAt) || (startsAt && endsAt && endsAt <= startsAt)) {
      setError("Vyplňte začiatok aj koniec zákazky a skontrolujte časový interval.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const { error: saveError } = await client.rpc("update_work_order_details", {
        p_work_order_id: order.id,
        p_title: String(form.get("title") ?? ""),
        p_address: String(form.get("address") ?? ""),
        p_due_date: String(form.get("due_date") ?? ""),
        p_description: String(form.get("description") ?? ""),
        p_contact_phone: String(form.get("contact_phone") ?? ""),
        p_starts_at: startsAt || null,
        p_ends_at: endsAt || null,
        p_time_to_arrange: timeToArrange,
        p_assignee_ids: assigneeIdsChanged ? assigneeIds : null,
      });
      if (saveError) throw saveError;
      await refreshWorkOrders();
      setEditingOrderId(null);
      setNotice("Zákazka bola upravená.");
    } catch (reason: unknown) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  };

  const saveWorkOrderMeasurement = async (
    event: FormEvent<HTMLFormElement>,
    order: WorkOrder | null,
    customer: Customer | null,
  ) => {
    event.preventDefault();
    if (!client || !session) return;
    const createsCustomer = measurementCreatesCustomer && !order && !customer && !editingMeasurement;
    if (!order && !customer && !createsCustomer) {
      setError("Vyberte zákazníka alebo zákazku pre zameranie.");
      return;
    }
    const form = new FormData(event.currentTarget);
    const newCustomerName = String(form.get("measurement_new_customer_name") ?? "").trim();
    const newCustomerLocation = String(form.get("measurement_new_customer_location") ?? "").trim();
    const newCustomerSalespersonId = isCompanyOwner
      ? String(form.get("measurement_new_customer_salesperson_id") ?? "")
      : session.user.id;
    if (createsCustomer && !measurementSavedRecordId
      && (!canCreateMeasurementCustomer || newCustomerName.length < 2 || newCustomerName.length > 160)) {
      setError("Pri vytvorení zákazníka je povinné meno s dĺžkou 2 až 160 znakov.");
      return;
    }
    if (createsCustomer && !measurementSavedRecordId && !newCustomerSalespersonId) {
      setError("Pre nového zákazníka vyberte obchodníka.");
      return;
    }
    const fieldsForMeasurement = editingMeasurement?.custom_fields?.fields ?? measurementFields;
    const measurementTypeForRecord = editingMeasurement
      ? {
        id: editingMeasurement.custom_fields?.type_id,
        name: editingMeasurement.custom_fields?.type_name,
      }
      : { id: selectedMeasurementType?.id, name: selectedMeasurementType?.name };
    const submitter = event.nativeEvent instanceof SubmitEvent ? event.nativeEvent.submitter : null;
    const action = submitter instanceof HTMLButtonElement && submitter.value === "EMAIL" ? "EMAIL" : "DOWNLOAD";
    const customerEmail = String(form.get("customer_email") ?? editingMeasurement?.customer_email ?? "").trim();
    const customerPhone = String(form.get("customer_phone") ?? editingMeasurement?.customer_phone ?? "").trim();
    if (action === "EMAIL" && !session.user.email) {
      setError("Prihlásený účet nemá nastavenú e-mailovú adresu.");
      return;
    }

    setBusy(true);
    setError("");
    try {
      let customerCreatedInThisSave = false;
      let customerSheetSyncFailed = false;
      let measurement = measurementSavedRecordId
        ? workOrderMeasurements.find((record) => record.id === measurementSavedRecordId) ?? null
        : null;
      let createdCustomer = measurementCreatedCustomer;
      if (!measurement) {
        const legacyValues = editingMeasurement
          ? editingMeasurement.custom_fields?.configured
            ? editingMeasurement.custom_fields
            : measurementLegacyValues(editingMeasurement)
          : null;
        const values: Record<string, string | boolean> = { ...(legacyValues?.values ?? {}) };
        const windowValues = measurementWindowIndexes.map((index) => ({ ...(legacyValues?.windows?.[index] ?? {}) }));
        for (const field of fieldsForMeasurement.filter((item) => item.active)) {
          if (field.scope === "measurement") {
            const value = String(form.get(`measurement_field_${field.id}`) ?? "").trim();
            if (field.type === "boolean") {
              if (value === "true" || value === "false") values[field.id] = value === "true";
              else delete values[field.id];
            } else if (field.type === "text" || value) {
              values[field.id] = value;
            } else {
              delete values[field.id];
            }
          } else {
            for (const [row, index] of measurementWindowIndexes.entries()) {
              const value = String(form.get(`window_field_${field.id}_${index}`) ?? "").trim();
              if (field.type === "boolean") {
                if (value === "true" || value === "false") windowValues[row][field.id] = value === "true";
                else delete windowValues[row][field.id];
              } else if (field.type === "text" || value) {
                windowValues[row][field.id] = value;
              } else {
                delete windowValues[row][field.id];
              }
            }
          }
        }
        const customFields: MeasurementCustomFields = {
          configured: fieldsForMeasurement.length > 0 || !editingMeasurement || editingMeasurement.custom_fields?.configured === true,
          ...(measurementTypeForRecord.id ? { type_id: measurementTypeForRecord.id } : {}),
          ...(measurementTypeForRecord.name ? { type_name: measurementTypeForRecord.name } : {}),
          values,
          windows: windowValues,
        };
        if (customFields.configured) {
          customFields.fields = snapshotMeasurementFields(fieldsForMeasurement, customFields, editingMeasurement?.custom_fields?.fields);
        }
        const windows = measurementWindowIndexes.map((index, row) => {
          const sizeMode: WorkOrderMeasurementWindow["size_mode"] = String(form.get(`window_size_mode_${index}`) ?? "dimensions") === "area"
            ? "area"
            : "dimensions";
          return {
            room: String(form.get(`window_room_${index}`) ?? "").trim(),
            width: sizeMode === "area" ? "1" : String(form.get(`window_width_${index}`) ?? ""),
            height: sizeMode === "area" ? "1" : String(form.get(`window_height_${index}`) ?? ""),
            size_mode: sizeMode,
            ...(sizeMode === "area" ? { area: String(form.get(`window_area_${index}`) ?? "").trim() } : {}),
            guide_type: (["S", "Z", "O", "STF", "STF2"] as string[]).includes(String(windowValues[row]?.guide_type))
              ? String(windowValues[row]?.guide_type) as WorkOrderMeasurementWindow["guide_type"]
              : "S" as const,
            note: String(form.get(`window_note_${index}`) ?? "").trim(),
          };
        });
        const value = (id: string, fallback: string) => String(values[id] ?? fallback);
        const configuredControlType = value("control_type", "MANUAL");
        const configuredBoxType = value("box_type", "SURFACE");
        const configuredRevealType = value("reveal_type", "STRAIGHT");
        const configuredControls = value("controls", "NONE");
        const controlType = (["MANUAL", "IO", "WT", "SOLAR", "TAHOMA"] as string[]).includes(configuredControlType)
          ? configuredControlType
          : "MANUAL";
        const boxType = (["SURFACE", "RECESSED"] as string[]).includes(configuredBoxType) ? configuredBoxType : "SURFACE";
        const revealType = (["STRAIGHT", "OPEN", "OTHER"] as string[]).includes(configuredRevealType)
          ? configuredRevealType
          : "STRAIGHT";
        const controls = (["NONE", "1", "2", "3", "4", "5", "OTHER"] as string[]).includes(configuredControls)
          ? configuredControls
          : "NONE";
        const legacyColor = value("color", "Neutrálne").trim().slice(0, 120) || "Neutrálne";
        const legacyControlsOther = String(values.controls_other || "Iné").trim().slice(0, 120) || "Iné";
        const sidePanels = values.side_panels === true;
        const measurementArgs = {
          p_control_type: controlType,
          p_color: legacyColor,
          p_box_type: boxType,
          p_reveal_type: revealType,
          p_side_panels: sidePanels,
          p_controls: controls,
          p_controls_other: controls === "OTHER" ? legacyControlsOther : "",
          p_windows: windows,
          p_customer_email: customerEmail || null,
          p_customer_phone: customerPhone || null,
        };
        let measurementId: string | null = null;
        if (createsCustomer) {
          const customerContactDetails = [customerEmail, customerPhone].filter(Boolean).join(" · ");
          const contactDetails = customerContactDetails.length >= 2 ? customerContactDetails : "Neuvedené";
          const product = measurementTypeForRecord.name?.trim() || "Zameranie";
          const { data: result, error: createError } = await client.rpc("create_measurement_customer_work_order", {
            p_company_id: activeCompanyId,
            p_salesperson_id: newCustomerSalespersonId,
            p_customer_name: newCustomerName,
            p_location: newCustomerLocation || null,
            p_product: product,
            p_contact_details: contactDetails,
            p_custom_fields: customFields,
            ...measurementArgs,
          });
          if (createError) throw createError;
          const createdRow = Array.isArray(result) ? result[0] : null;
          if (!createdRow
            || typeof createdRow.customer_id !== "string"
            || typeof createdRow.measurement_id !== "string"
            || typeof createdRow.work_order_id !== "string"
            || typeof createdRow.customer_date !== "string"
            || typeof createdRow.customer_created_at !== "string"
            || typeof createdRow.customer_updated_at !== "string"
            || typeof createdRow.work_order_due_date !== "string"
            || typeof createdRow.performed_at !== "string") {
            throw new Error("Databáza nepotvrdila vytvorenie zákazníka, zamerania a zákazky.");
          }
          measurementId = createdRow.measurement_id;
          const newCustomer: Customer = {
            id: createdRow.customer_id,
            company_id: activeCompanyId,
            salesperson_id: newCustomerSalespersonId,
            customer_date: createdRow.customer_date,
            full_name: newCustomerName,
            location: newCustomerLocation.length >= 2 ? newCustomerLocation : "Neuvedené",
            lead_source: "Zameranie",
            product,
            quote_sent_date: null,
            contact_details: contactDetails,
            estimated_price: null,
            status: "NO_RESPONSE",
            created_at: createdRow.customer_created_at,
            updated_at: createdRow.customer_updated_at,
          };
          createdCustomer = newCustomer;
          customerCreatedInThisSave = true;
          setMeasurementCreatedCustomer(newCustomer);
          setCustomers((current) => [newCustomer, ...current.filter((item) => item.id !== newCustomer.id)]);
          const orderAddress = newCustomerLocation.length >= 2 ? newCustomerLocation : "Neuvedené";
          const orderTitle = `Zameranie - ${newCustomerName}`.slice(0, 140);
          const orderDescription = `Vykonané zameranie typu ${product}. Zákazka bola vytvorená spolu s novým zákazníkom.`;
          const generatedWorkOrder: WorkOrder = {
            id: createdRow.work_order_id,
            company_id: activeCompanyId,
            assignee_id: session.user.id,
            created_by: session.user.id,
            title: orderTitle,
            customer_id: newCustomer.id,
            customer_name: newCustomer.full_name,
            work_type: "MEASUREMENT",
            address: orderAddress,
            contact_phone: customerPhone || null,
            due_date: createdRow.work_order_due_date,
            starts_at: null,
            ends_at: null,
            time_to_arrange: false,
            description: orderDescription,
            status: "MEASURED",
            employee_note: null,
            employee_materials: null,
            work_report: null,
            report_submitted_at: null,
            performed_at: createdRow.performed_at,
            created_at: createdRow.performed_at,
            updated_at: createdRow.performed_at,
            assignees: [{
              work_order_id: createdRow.work_order_id,
              company_id: activeCompanyId,
              user_id: session.user.id,
              accepted_at: createdRow.performed_at,
              declined_at: null,
              created_at: createdRow.performed_at,
            }],
          };
          setWorkOrders((current) => [generatedWorkOrder, ...current.filter((item) => item.id !== generatedWorkOrder.id)]);
          setWorkOrderMeasurementIds((current) => current.includes(generatedWorkOrder.id) ? current : [...current, generatedWorkOrder.id]);
        } else {
          const { data: result, error: createError } = editingMeasurement
            ? await client.rpc("update_measurement", {
              ...measurementArgs,
              p_measurement_id: editingMeasurement.id,
            })
            : order
            ? await client.rpc("create_work_order_measurement", {
              ...measurementArgs,
              p_work_order_id: order.id,
            })
            : await client.rpc("create_customer_measurement", {
              ...measurementArgs,
              p_customer_id: customer!.id,
            });
          if (createError) throw createError;
          const savedMeasurementId = editingMeasurement?.id ?? result;
          if (typeof savedMeasurementId !== "string") throw new Error("Databáza nepotvrdila uloženie zamerania.");
          measurementId = savedMeasurementId;
          const { error: customFieldsError } = await client.rpc("save_measurement_custom_fields", {
            p_measurement_id: measurementId,
            p_custom_fields: customFields,
          });
          if (customFieldsError) throw new Error(`Základné údaje zamerania sú uložené, ale vlastné parametre sa nepodarilo uložiť: ${customFieldsError.message}`);
        }
        if (!measurementId) throw new Error("Databáza nepotvrdila uloženie zamerania.");
        measurement = {
          id: measurementId,
          company_id: activeCompanyId,
          work_order_id: order?.id ?? null,
          customer_id: order ? null : customer?.id ?? createdCustomer?.id ?? null,
          created_by: editingMeasurement?.created_by ?? session.user.id,
          control_type: controlType as WorkOrderMeasurement["control_type"],
          color: legacyColor,
          box_type: boxType as WorkOrderMeasurement["box_type"],
          reveal_type: revealType as WorkOrderMeasurement["reveal_type"],
          side_panels: sidePanels,
          controls: controls as WorkOrderMeasurement["controls"],
          controls_other: controls === "OTHER" ? value("controls_other", "Iné") : null,
          windows,
          custom_fields: customFields,
          customer_email: customerEmail || null,
          customer_phone: customerPhone || null,
          created_at: editingMeasurement?.created_at ?? new Date().toISOString(),
        };
        const savedMeasurement = measurement;
        setWorkOrderMeasurements((current) => [savedMeasurement, ...current.filter((record) => record.id !== savedMeasurement.id)]);
        if (order) {
          setWorkOrderMeasurementIds((current) => current.includes(order.id) ? current : [...current, order.id]);
        } else if (customer) {
          setMeasurementCustomerIds((current) => current.includes(customer.id) ? current : [...current, customer.id]);
        } else if (createdCustomer) {
          const customerId = createdCustomer.id;
          setMeasurementCustomerIds((current) => current.includes(customerId) ? current : [...current, customerId]);
        }
        setMeasurementSavedRecordId(measurementId);
      }

      if (pendingMeasurementPhotos.length) {
        if (!measurement) throw new Error("Záznam zamerania sa nepodarilo načítať pre pripojenie fotografií.");
        const uploadError = await uploadMeasurementPhotos(measurement.id, pendingMeasurementPhotos);
        if (uploadError) throw new Error(uploadError);
        await refreshMeasurementPhotos([...new Set([
          ...workOrderMeasurements.map((record) => record.id),
          measurement.id,
        ])]);
      }

      if (customerCreatedInThisSave && createdCustomer
        && (isCompanyOwner || (createdCustomer.salesperson_id === session.user.id && googleSheetsConnection?.connected))) {
        setGoogleSheetsBusy(true);
        try {
          const { data: syncData, error: syncError } = await client.functions.invoke<{ syncedAt: string }>(
            "google-sheets-sync",
            {
              body: {
                action: "sync",
                companyId: activeCompanyId,
                ...(isCompanyOwner ? { salespersonId: createdCustomer.salesperson_id } : {}),
              },
            },
          );
          if (syncError) throw new Error(await functionErrorText(syncError));
          if (!syncData?.syncedAt) throw new Error("Synchronizácia nevrátila potvrdený výsledok.");
          setGoogleSheetsConnection((current) => current ? { ...current, lastSyncAt: syncData.syncedAt } : current);
        } catch (reason: unknown) {
          customerSheetSyncFailed = true;
          setGoogleSheetsError(googleSheetsErrorMessage(errorText(reason)));
        } finally {
          setGoogleSheetsBusy(false);
        }
      }

      const savedNotice = createsCustomer
        ? "Nový zákazník, dokončená zákazka a zameranie boli uložené."
        : "Zameranie bolo uložené.";
      if (action === "EMAIL") {
        const { error: emailError } = await client.functions.invoke("send-email", {
          body: {
            template: "work_order_measurement",
            to: session.user.email,
            data: { measurementId: measurement.id },
          },
        });
        if (emailError) throw new Error(`Zameranie je uložené, ale email sa nepodarilo odoslať: ${await functionErrorText(emailError)}`);
        setNotice(`${savedNotice} Zameranie bolo odoslané na ${session.user.email}.${customerSheetSyncFailed ? " Synchronizácia zákazníka s Google Tabuľkou zlyhala." : ""}`);
      } else {
        downloadMeasurementReport(order, measurement, createdCustomer ?? customer, measurementFields);
        setNotice(`${savedNotice} Záznam bol stiahnutý do zariadenia.${customerSheetSyncFailed ? " Synchronizácia zákazníka s Google Tabuľkou zlyhala." : ""}`);
      }
      clearMeasurementDraft();
      setSelectedMeasurementOrderId(null);
      setSelectedMeasurementCustomerId(null);
      setMeasurementCreatesCustomer(false);
      setMeasurementCreatedCustomer(null);
      setMeasurementSavedRecordId(null);
      setEditingMeasurement(null);
      setMeasurementSpaceModes({});
      setPendingMeasurementPhotos([]);
    } catch (reason: unknown) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  };

  const beginMeasurementFromPicker = () => {
    if (!selectedMeasurementType) {
      setError("Najskôr vyberte typ zamerania.");
      return;
    }
    setPendingMeasurementPhotos([]);
    if (measurementPickerMode === "NEW_CUSTOMER") {
      if (!canCreateMeasurementCustomer) {
        setError("Na vytvorenie zákazníka musí byť v tíme aktívny obchodník.");
        return;
      }
      setSelectedMeasurementOrderId(null);
      setSelectedMeasurementCustomerId(null);
      setMeasurementCreatesCustomer(true);
      setMeasurementCreatedCustomer(null);
    } else if (measurementPickerMode === "ORDER") {
      if (!measurementPickerTargetId) {
        setError("Vyberte zákazku.");
        return;
      }
      setSelectedMeasurementOrderId(measurementPickerTargetId);
      setSelectedMeasurementCustomerId(null);
      setMeasurementCreatesCustomer(false);
      setMeasurementCreatedCustomer(null);
    } else {
      if (!measurementPickerTargetId) {
        setError("Vyberte zákazníka.");
        return;
      }
      setSelectedMeasurementOrderId(null);
      setSelectedMeasurementCustomerId(measurementPickerTargetId);
      setMeasurementCreatesCustomer(false);
      setMeasurementCreatedCustomer(null);
    }
    setMeasurementWindowIndexes([0]);
    setMeasurementSpaceModes({ 0: "dimensions" });
    setMeasurementSavedRecordId(null);
    setEditingMeasurement(null);
    setError("");
    setWorkOrderPopupId(null);
    setExpandedWorkOrderId(null);
    setShowMeasurementTypeSettings(false);
    setShowMeasurementPicker(false);
  };

  const editMeasurementTypeDraft = (typeId: string) => {
    const type = measurementTypes.find((item) => item.id === typeId);
    setDraftMeasurementTypeId(type?.id ?? null);
    setDraftMeasurementTypeName(type?.name ?? "");
    setDraftMeasurementTypeIncludesEmail(type?.include_email ?? true);
    setDraftMeasurementTypeIncludesPhone(type?.include_phone ?? true);
    setDraftMeasurementFields((type?.fields ?? selectedMeasurementType?.fields ?? []).map((field) => ({
      ...field,
      options: field.options?.map((option) => ({ ...option })),
    })));
  };

  const saveMeasurementTypeSettings = async () => {
    if (!client || !activeCompanyId || !canManageMeasurementTypes) {
      setError("Typy zamerania môže spravovať vlastník alebo vedúci predaja.");
      return;
    }
    const updatingExistingType = Boolean(draftMeasurementTypeId);
    const name = draftMeasurementTypeName.trim();
    const activeIds = draftMeasurementFields.map((field) => field.id);
    if (!name || name.length > 120) {
      setError("Názov typu zamerania musí mať 1 až 120 znakov.");
      return;
    }
    if (new Set(activeIds).size !== activeIds.length
      || draftMeasurementFields.some((field) => !field.label.trim()
        || (field.type === "select" && (!field.options?.length
          || field.options.length > 50
          || field.options.some((option) => !option.label.trim() || option.label.length > 100 || option.value.length > 100)
          || new Set(field.options.map((option) => option.value.trim() || option.label.trim())).size !== field.options.length)))) {
      setError("Každé pole musí mať názov a výberové polia musia mať 1 až 50 neprázdnych, jedinečných možností.");
      return;
    }
    const fields = normalizeMeasurementFields(draftMeasurementFields);
    setMeasurementSettingsBusy(true);
    setError("");
    try {
      const values = {
        company_id: activeCompanyId,
        name,
        fields,
        include_email: draftMeasurementTypeIncludesEmail,
        include_phone: draftMeasurementTypeIncludesPhone,
        updated_at: new Date().toISOString(),
      };
      const { data, error: saveError } = draftMeasurementTypeId
        ? await client.from("company_measurement_types")
          .update(values)
          .eq("company_id", activeCompanyId)
          .eq("id", draftMeasurementTypeId)
          .select("id, company_id, name, fields, include_email, include_phone, created_at, updated_at")
          .single()
        : await client.from("company_measurement_types")
          .insert(values)
          .select("id, company_id, name, fields, include_email, include_phone, created_at, updated_at")
          .single();
      if (saveError) throw saveError;
      const savedType = data as MeasurementType;
      setMeasurementTypes((current) => current.some((type) => type.id === savedType.id)
        ? current.map((type) => type.id === savedType.id ? savedType : type)
        : [...current, savedType].sort((left, right) => left.created_at.localeCompare(right.created_at)));
      setSelectedMeasurementTypeId(savedType.id);
      setMeasurementFields(savedType.fields);
      setDraftMeasurementTypeId(savedType.id);
      setDraftMeasurementTypeName(savedType.name);
      setDraftMeasurementFields(savedType.fields);
      setDraftMeasurementTypeIncludesEmail(savedType.include_email);
      setDraftMeasurementTypeIncludesPhone(savedType.include_phone);
      setNotice(updatingExistingType ? "Zmeny typu zamerania boli uložené." : "Nový typ zamerania bol vytvorený.");
    } catch (reason: unknown) {
      setError(`Typ zamerania sa nepodarilo uložiť: ${errorText(reason)}`);
    } finally {
      setMeasurementSettingsBusy(false);
    }
  };

  const saveMeasurementFieldSettings = async () => {
    if (!client || !activeCompanyId || !canManageMeasurementTypes || !selectedMeasurementTypeId) {
      setError("Vyberte typ zamerania, ktorý chcete upraviť.");
      return;
    }
    const activeIds = draftMeasurementFields.map((field) => field.id);
    if (new Set(activeIds).size !== activeIds.length
      || draftMeasurementFields.some((field) => !field.label.trim()
        || (field.type === "select" && (!field.options?.length
          || field.options.length > 50
          || field.options.some((option) => !option.label.trim() || option.label.length > 100 || option.value.length > 100)
          || new Set(field.options.map((option) => option.value.trim() || option.label.trim())).size !== field.options.length)))) {
      setError("Každé pole musí mať názov a výberové polia musia mať 1 až 50 neprázdnych, jedinečných možností.");
      return;
    }
    setMeasurementSettingsBusy(true);
    setError("");
    try {
      const fields = normalizeMeasurementFields(draftMeasurementFields);
      const { error: saveError } = await client.from("company_measurement_types")
        .update({ fields, updated_at: new Date().toISOString() })
        .eq("company_id", activeCompanyId)
        .eq("id", selectedMeasurementTypeId);
      if (saveError) throw saveError;
      setMeasurementFields(fields);
      setMeasurementTypes((current) => current.map((type) => type.id === selectedMeasurementTypeId
        ? { ...type, fields, updated_at: new Date().toISOString() }
        : type));
      setShowMeasurementSettings(false);
      setNotice(`Parametre typu „${selectedMeasurementType?.name ?? "zamerania"}“ boli uložené.`);
    } catch (reason: unknown) {
      setError(`Parametre zameraní sa nepodarilo uložiť: ${errorText(reason)}`);
    } finally {
      setMeasurementSettingsBusy(false);
    }
  };

  useEffect(() => {
    if ((!selectedMeasurementOrderId && !selectedMeasurementCustomerId && !measurementCreatesCustomer) || !activeCompanyId || !session?.user.id || editingMeasurement) {
      if (editingMeasurement) {
        setMeasurementDraft(null);
        setMeasurementDraftHydrationKey("editing");
      }
      return;
    }
    const key = measurementDraftKey(activeCompanyId, session.user.id, selectedMeasurementOrderId, selectedMeasurementCustomerId, selectedMeasurementTypeId, measurementCreatesCustomer);
    const legacyKey = measurementDraftKey(activeCompanyId, session.user.id, selectedMeasurementOrderId, selectedMeasurementCustomerId, undefined, measurementCreatesCustomer);
    const rawDraft = window.localStorage.getItem(key) ?? window.localStorage.getItem(legacyKey);
    if (!rawDraft) {
      setMeasurementDraft(null);
      setMeasurementDraftHydrationKey(`${key}:empty`);
      setMeasurementWindowIndexes([0]);
      setMeasurementSpaceModes({ 0: "dimensions" });
      return;
    }
    try {
      const parsed = JSON.parse(rawDraft) as Partial<MeasurementDraft>;
      if (!parsed.values || !Array.isArray(parsed.windowIndexes) || !parsed.spaceModes) throw new Error("Neplatný formát rozpracovaného zamerania.");
      const draft = {
        values: parsed.values as Record<string, string>,
        windowIndexes: parsed.windowIndexes,
        spaceModes: parsed.spaceModes as Record<number, "dimensions" | "area">,
        updatedAt: parsed.updatedAt ?? new Date().toISOString(),
      };
      setMeasurementDraft(draft);
      setMeasurementDraftHydrationKey(`${key}:${draft.updatedAt}`);
      setMeasurementWindowIndexes(draft.windowIndexes.length ? draft.windowIndexes : [0]);
      setMeasurementSpaceModes(draft.spaceModes);
    } catch (reason: unknown) {
      window.localStorage.removeItem(key);
      setMeasurementDraft(null);
      setMeasurementDraftHydrationKey(`${key}:invalid`);
      setError(`Rozpracované zameranie sa nepodarilo načítať: ${errorText(reason)}`);
    }
  }, [activeCompanyId, editingMeasurement, measurementCreatesCustomer, selectedMeasurementCustomerId, selectedMeasurementOrderId, selectedMeasurementTypeId, session?.user.id]);

  const saveMeasurementDraft = (form: HTMLFormElement) => {
    if (!activeCompanyId || !session?.user.id || editingMeasurement || measurementSavedRecordId) return;
    const values: Record<string, string> = {};
    for (const [name, value] of new FormData(form).entries()) {
      if (typeof value === "string") values[name] = value;
    }
    const windowIndexes = Object.keys(values)
      .filter((name) => name.startsWith("window_room_"))
      .map((name) => Number(name.slice("window_room_".length)))
      .filter((index) => Number.isInteger(index))
      .sort((a, b) => a - b);
    const spaceModes = Object.fromEntries(windowIndexes.map((index) => [
      index,
      values[`window_size_mode_${index}`] === "area" ? "area" : "dimensions",
    ])) as Record<number, "dimensions" | "area">;
    const draft: MeasurementDraft = {
      values,
      windowIndexes: windowIndexes.length ? windowIndexes : measurementWindowIndexes,
      spaceModes: Object.keys(spaceModes).length ? spaceModes : measurementSpaceModes,
      updatedAt: new Date().toISOString(),
    };
    const key = measurementDraftKey(activeCompanyId, session.user.id, selectedMeasurementOrderId, selectedMeasurementCustomerId, selectedMeasurementTypeId, measurementCreatesCustomer);
    try {
      window.localStorage.setItem(key, JSON.stringify(draft));
      setMeasurementDraft(draft);
    } catch (reason: unknown) {
      setError(`Rozpracované zameranie sa nepodarilo automaticky uložiť: ${errorText(reason)}`);
    }
  };

  const clearMeasurementDraft = () => {
    if (!activeCompanyId || !session?.user.id) return;
    const key = measurementDraftKey(activeCompanyId, session.user.id, selectedMeasurementOrderId, selectedMeasurementCustomerId, selectedMeasurementTypeId, measurementCreatesCustomer);
    const legacyKey = measurementDraftKey(activeCompanyId, session.user.id, selectedMeasurementOrderId, selectedMeasurementCustomerId, undefined, measurementCreatesCustomer);
    window.localStorage.removeItem(key);
    window.localStorage.removeItem(legacyKey);
    setMeasurementDraft(null);
  };

  const addMeasurementField = () => {
    setDraftMeasurementFields((current) => [...current, {
      id: crypto.randomUUID(),
      label: "",
      type: "text",
      scope: "measurement",
      required: false,
      active: true,
    }]);
  };

  const renderMeasurementFieldEditor = (title: string, saveType: boolean, onCancel: () => void) => (
    <section className="measurement-settings panel">
      <div className="section-title-row"><div><h3>{title}</h3><p>Neaktívne polia zostanú v starších záznamoch. Odstránenie z konfigurácie nezmaže ich uložené hodnoty.</p></div></div>
      {draftMeasurementFields.map((field, index) => {
        const updateField = (patch: Partial<MeasurementField>) => setDraftMeasurementFields((current) => current.map((item, row) => row === index ? { ...item, ...patch } : item));
        return <div className="measurement-setting-row" key={field.id}>
          <label className="field"><span>Názov poľa</span><input value={field.label} maxLength={80} onChange={(event) => updateField({ label: event.target.value })} /></label>
          <label className="field"><span>Typ poľa</span><select value={field.type} onChange={(event) => updateField({
            type: event.target.value as MeasurementField["type"],
            ...(event.target.value === "select" && !field.options?.length ? { options: [{ value: "", label: "" }] } : {}),
          })}>
            <option value="text">Text</option><option value="number">Číslo</option><option value="select">Výber</option><option value="boolean">Áno / nie</option>
          </select></label>
          <label className="field"><span>Umiestnenie</span><select value={field.scope} onChange={(event) => updateField({ scope: event.target.value as MeasurementField["scope"] })}>
            <option value="measurement">Celé zameranie</option><option value="window">Priestor</option>
          </select></label>
          <label className="permission-toggle"><input type="checkbox" checked={field.required} onChange={(event) => updateField({ required: event.target.checked })} /> Povinné</label>
          <label className="permission-toggle"><input type="checkbox" checked={field.active} onChange={(event) => updateField({ active: event.target.checked })} /> Zobrazovať</label>
          <button type="button" className="button button-quiet button-small" disabled={measurementSettingsBusy} aria-label={`Odstrániť parameter ${field.label || index + 1}`} onClick={() => setDraftMeasurementFields((current) => current.filter((_, row) => row !== index))}>Odstrániť pole</button>
          {field.type === "select" && <div className="measurement-setting-options">
            <span className="measurement-setting-options-title">Možnosti výberu</span>
            {(field.options ?? []).map((option, optionIndex) => <div className="measurement-setting-option" key={`${field.id}-${optionIndex}`}>
              <label className="field"><span>Možnosť {optionIndex + 1}</span><input value={option.label} maxLength={100} onChange={(event) => {
                const label = event.target.value;
                updateField({ options: (field.options ?? []).map((item, row) => row === optionIndex
                  ? { ...item, value: !item.value || item.value === item.label ? label : item.value, label }
                  : item) });
              }} /></label>
              <button type="button" className="button button-quiet button-small" aria-label={`Odstrániť možnosť ${optionIndex + 1}`} disabled={(field.options?.length ?? 0) <= 1} onClick={() => updateField({
                options: (field.options ?? []).filter((_, row) => row !== optionIndex),
              })}>Odstrániť</button>
            </div>)}
            <button type="button" className="button button-outline button-small measurement-setting-add-option" disabled={(field.options?.length ?? 0) >= 50} onClick={() => updateField({
              options: [...(field.options ?? []), { value: "", label: "" }],
            })}><Plus size={14} /> Pridať ďalšiu možnosť</button>
          </div>}
        </div>;
      })}
      <div className="form-actions">
        <button type="button" className="button button-outline button-small" disabled={measurementSettingsBusy || draftMeasurementFields.length >= 30} onClick={addMeasurementField}><Plus size={14} /> Pridať parameter</button>
        <button type="button" className="button button-quiet" disabled={measurementSettingsBusy} onClick={onCancel}>Zrušiť</button>
        <button type="button" className="button button-primary button-small" disabled={measurementSettingsBusy} onClick={() => void (saveType ? saveMeasurementTypeSettings() : saveMeasurementFieldSettings())}>{measurementSettingsBusy ? "Ukladám…" : saveType ? draftMeasurementTypeId ? "Uložiť zmeny typu" : "Vytvoriť typ merania" : "Uložiť parametre"}</button>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
    </section>
  );

  const completeWorkOrder = async (order: WorkOrder) => {
    if (!client) return;
    setBusy(true);
    setError("");
    try {
      const { error: completeError } = await client.rpc("complete_work_order", { p_work_order_id: order.id });
      if (completeError) throw completeError;
      await refreshWorkOrders();
      setNotice("Zákazka bola označená ako dokončená.");
      setSelectedCalendarOrder(null);
    } catch (reason: unknown) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  };

  const saveWorkOrderSchedule = async (event: FormEvent<HTMLFormElement>, order: WorkOrder) => {
    event.preventDefault();
    if (!client) return;
    const form = new FormData(event.currentTarget);
    const timeToArrange = form.get("time_to_arrange") === "on";
    const startsAt = timeToArrange ? "" : String(form.get("starts_at") ?? "");
    const endsAt = timeToArrange ? "" : String(form.get("ends_at") ?? "");
    if (Boolean(startsAt) !== Boolean(endsAt) || (startsAt && endsAt && endsAt <= startsAt)) {
      setError("Vyplňte začiatok aj koniec zákazky a skontrolujte časový interval.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const { error: scheduleError } = await client.rpc("update_work_order_schedule", {
        p_work_order_id: order.id,
        p_due_date: String(form.get("due_date") ?? ""),
        p_starts_at: startsAt || null,
        p_ends_at: endsAt || null,
        p_time_to_arrange: timeToArrange,
      });
      if (scheduleError) throw scheduleError;
      await refreshWorkOrders();
      setEditingScheduleOrderId(null);
      setNotice("Termín zákazky bol upravený.");
    } catch (reason: unknown) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  };

  const deleteWorkOrder = async (order: WorkOrder) => {
    if (!client || !window.confirm(`Naozaj chcete vymazať zákazku „${order.title}“?`)) return;
    setBusy(true);
    setError("");
    try {
      const { error: deleteError } = await client.rpc("delete_work_order", { p_work_order_id: order.id });
      if (deleteError) throw deleteError;
      await refreshWorkOrders();
      setNotice("Zákazka bola vymazaná.");
    } catch (reason: unknown) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  };

  const createAbsenceRequest = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!client || !activeCompanyId) return;
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    if (absenceTimeLimited) {
      const startDate = String(form.get("start_date") ?? "");
      const endDate = String(form.get("end_date") ?? "");
      const startTime = String(form.get("start_time") ?? "");
      const endTime = String(form.get("end_time") ?? "");
      if (startDate !== endDate) {
        setError("Časovo obmedzená neprítomnosť musí byť zadaná pre jeden deň.");
        return;
      }
      if (!startTime || !endTime || endTime <= startTime) {
        setError("Vyplňte čas od a do; čas do musí byť neskôr.");
        return;
      }
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { data: absenceId, error: createError } = await client.rpc("create_absence_request", {
        p_company_id: activeCompanyId,
        p_type: String(form.get("type") ?? ""),
        p_start_date: String(form.get("start_date") ?? ""),
        p_end_date: String(form.get("end_date") ?? ""),
        p_note: String(form.get("note") ?? ""),
        ...(absenceTimeLimited ? {
          p_start_time: String(form.get("start_time") ?? ""),
          p_end_time: String(form.get("end_time") ?? ""),
        } : {}),
      });
      if (createError) {
        setError(createError.message);
        return;
      }
      if (pendingAbsenceAttachment && absenceId) {
        const file = pendingAbsenceAttachment;
        const path = `${activeCompanyId}/${absenceId}/${Date.now()}-${file.name}`;
        const { error: uploadError } = await client.storage.from(ABSENCE_ATTACHMENT_BUCKET).upload(path, file, {
          contentType: file.type,
        });
        if (uploadError) {
          setError(uploadError.message);
          return;
        }
        const { error: attachError } = await client.rpc("attach_absence_file", {
          p_absence_id: absenceId,
          p_storage_path: path,
          p_file_name: file.name,
          p_mime_type: file.type,
          p_size_bytes: file.size,
        });
        if (attachError) {
          setError(attachError.message);
          return;
        }
      }
      await refreshAbsenceRequests();
      formElement.reset();
      setAbsenceType("VACATION");
      setAbsenceTimeLimited(false);
      setPendingAbsenceAttachment(null);
      setShowAbsenceForm(false);
      setNotice("Žiadosť o neprítomnosť bola odoslaná na schválenie.");
    } catch (reason: unknown) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  };

  const cancelAbsenceRequest = async (absenceId: string) => {
    if (!client) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { error: cancelError } = await client.rpc("cancel_absence_request", { p_absence_id: absenceId });
      if (cancelError) throw cancelError;
      await refreshAbsenceRequests();
      setNotice("Žiadosť bola zrušená.");
    } catch (reason: unknown) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  };

  const reviewAbsenceRequest = async (absenceId: string, status: "APPROVED" | "REJECTED") => {
    if (!client) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { error: reviewError } = await client.rpc("review_absence_request", {
        p_absence_id: absenceId,
        p_status: status,
        p_review_note: null,
      });
      if (reviewError) throw reviewError;
      await refreshAbsenceRequests();
      setNotice(status === "APPROVED" ? "Neprítomnosť bola schválená." : "Neprítomnosť bola zamietnutá.");
    } catch (reason: unknown) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  };

  const openAbsenceAttachment = async (path: string) => {
    if (!client) return;
    const { data, error: signedError } = await client.storage.from(ABSENCE_ATTACHMENT_BUCKET).createSignedUrl(path, 60 * 10);
    if (signedError || !data) {
      setError(signedError?.message ?? "Prílohu sa nepodarilo otvoriť.");
      return;
    }
    window.open(data.signedUrl, "_blank", "noreferrer");
  };

  const adminSetCompanyPlan = async (companyId: string, plan: CompanyPlan) => {
    if (!client) return;
    setAdminBusy(true);
    setAdminError("");
    setAdminNotice("");
    try {
      const { error: setPlanError } = await client.rpc("admin_set_company_plan", {
        p_company_id: companyId,
        p_plan: plan,
      });
      if (setPlanError) throw setPlanError;
      await refreshAdminCompanies();
      setAdminNotice("Licencia bola upravená.");
    } catch (reason: unknown) {
      setAdminError(errorText(reason));
    } finally {
      setAdminBusy(false);
    }
  };

  const adminDeleteCompany = async (companyId: string, companyName: string) => {
    if (!client) return;
    if (!window.confirm(`Naozaj natrvalo vymazať firmu „${companyName}“ a všetky jej dáta (zákazky, dochádzku, platby...)? Tento krok je nevratný.`)) return;
    setAdminBusy(true);
    setAdminError("");
    setAdminNotice("");
    try {
      const { error: deleteError } = await client.rpc("admin_delete_company", {
        p_company_id: companyId,
      });
      if (deleteError) throw deleteError;
      await refreshAdminCompanies();
      setAdminNotice("Firma bola vymazaná.");
    } catch (reason: unknown) {
      setAdminError(errorText(reason));
    } finally {
      setAdminBusy(false);
    }
  };

  const adminReviewPaymentRequest = async (company: AdminCompanyRow, approve: boolean) => {
    if (!client || !company.pending_payment_id) return;
    setAdminBusy(true);
    setAdminError("");
    setAdminNotice("");
    try {
      const { error: reviewPaymentError } = await client.rpc("admin_review_payment_request", {
        p_request_id: company.pending_payment_id,
        p_approve: approve,
      });
      if (reviewPaymentError) throw reviewPaymentError;
      await refreshAdminCompanies();
      setAdminNotice(approve ? "Platba bola potvrdená a licencia pridelená." : "Platba bola zamietnutá.");
      if (approve && company.owner_email && company.pending_payment_plan) {
        void sendTransactionalEmail(client, "payment_confirmed", company.owner_email, {
          companyName: company.name,
          fullName: company.owner_name ?? "",
          planName: PAYMENT_PLAN_DETAILS[company.pending_payment_plan].name,
        });
      }
    } catch (reason: unknown) {
      setAdminError(errorText(reason));
    } finally {
      setAdminBusy(false);
    }
  };

  const adminSendPaymentReminder = async (company: AdminCompanyRow) => {
    if (!client || !company.owner_email || !company.pending_payment_plan) return;
    setAdminBusy(true);
    setAdminError("");
    setAdminNotice("");
    try {
      await sendTransactionalEmail(client, "payment_reminder", company.owner_email, {
        companyName: company.name,
        fullName: company.owner_name ?? "",
        planName: PAYMENT_PLAN_DETAILS[company.pending_payment_plan].name,
        amount: Number(company.pending_payment_amount).toFixed(2).replace(".", ","),
        variableSymbol: company.pending_payment_variable_symbol ?? "",
      });
      setAdminNotice("Upomienka bola odoslaná.");
    } catch (reason: unknown) {
      setAdminError(errorText(reason));
    } finally {
      setAdminBusy(false);
    }
  };

  const adminSendCustomEmail = async (company: AdminCompanyRow, event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!client || !company.owner_email) return;
    const form = new FormData(event.currentTarget);
    const subject = String(form.get("subject") ?? "").trim();
    const message = String(form.get("message") ?? "").trim();
    if (subject.length < 2 || message.length < 2) {
      setAdminError("Vyplňte predmet aj text správy.");
      return;
    }
    setAdminBusy(true);
    setAdminError("");
    setAdminNotice("");
    try {
      await sendTransactionalEmail(client, "admin_custom", company.owner_email, {
        companyName: company.name,
        fullName: company.owner_name ?? "",
        subject,
        message,
      });
      setAdminNotice(`E-mail bol odoslaný firme ${company.name}.`);
      setAdminEmailTargetId(null);
    } catch (reason: unknown) {
      setAdminError(errorText(reason));
    } finally {
      setAdminBusy(false);
    }
  };

  const adminBroadcastMaintenance = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!client) return;
    const form = new FormData(event.currentTarget);
    const startsAt = String(form.get("starts_at") ?? "");
    const endsAt = String(form.get("ends_at") ?? "");
    const reason = String(form.get("reason") ?? "").trim();
    if (!startsAt || !endsAt) {
      setAdminError("Vyplňte začiatok aj koniec odstávky.");
      return;
    }
    const recipients = adminCompanies
      .map((company) => company.owner_email)
      .filter((email): email is string => Boolean(email));
    const uniqueRecipients = Array.from(new Set(recipients));
    if (uniqueRecipients.length === 0) {
      setAdminError("Zatiaľ nie sú žiadne firmy s e-mailom vlastníka.");
      return;
    }
    setAdminBusy(true);
    setAdminError("");
    setAdminNotice("");
    try {
      const startsLabel = new Intl.DateTimeFormat("sk-SK", { dateStyle: "medium", timeStyle: "short" }).format(new Date(startsAt));
      const endsLabel = new Intl.DateTimeFormat("sk-SK", { dateStyle: "medium", timeStyle: "short" }).format(new Date(endsAt));
      await Promise.all(uniqueRecipients.map((email) => sendTransactionalEmail(client, "maintenance_notice", email, {
        startsAt: startsLabel,
        endsAt: endsLabel,
        reason: reason || undefined,
      })));
      setAdminNotice(`Oznámenie o odstávke bolo odoslané ${uniqueRecipients.length} firmám.`);
      setAdminMaintenanceOpen(false);
    } catch (reason: unknown) {
      setAdminError(errorText(reason));
    } finally {
      setAdminBusy(false);
    }
  };

  const saveAttendanceShift = async (shift: AttendanceShift) => {
    if (!client || !editingAttendanceShift || editingAttendanceShift.id !== shift.id) return;
    const started = new Date(editingAttendanceShift.startedAt);
    const ended = editingAttendanceShift.endedAt ? new Date(editingAttendanceShift.endedAt) : null;
    if (Number.isNaN(started.getTime()) || (ended && (Number.isNaN(ended.getTime()) || ended <= started))) {
      setError("Skontrolujte začiatok a koniec zmeny.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const { error: saveError } = await client.rpc("update_attendance_shift", {
        p_shift_id: shift.id,
        p_started_at: started.toISOString(),
        p_ended_at: ended?.toISOString() ?? null,
      });
      if (saveError) throw saveError;
      await refreshAttendance();
      setEditingAttendanceShift(null);
      setNotice("Dochádzkový záznam bol upravený.");
    } catch (reason: unknown) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  };

  const startEditingAttendanceShift = (shift: AttendanceShift) => {
    setEditingAttendanceShift({
      id: shift.id,
      startedAt: dateTimeLocal(shift.started_at),
      endedAt: shift.ended_at ? dateTimeLocal(shift.ended_at) : "",
    });
    setError("");
  };

  const renderAttendanceShiftEditor = (shift: AttendanceShift) => editingAttendanceShift?.id === shift.id && (
    <div className="attendance-edit-form">
      <label className="field"><span>Začiatok</span><input type="datetime-local" value={editingAttendanceShift.startedAt} onChange={(event) => setEditingAttendanceShift({ ...editingAttendanceShift, startedAt: event.target.value })} required /></label>
      <label className="field"><span>Koniec <small>prázdne = zmena stále prebieha</small></span><input type="datetime-local" value={editingAttendanceShift.endedAt} onChange={(event) => setEditingAttendanceShift({ ...editingAttendanceShift, endedAt: event.target.value })} /></label>
      <div className="form-actions"><button type="button" className="button button-quiet button-small" onClick={() => setEditingAttendanceShift(null)}>Zrušiť</button><button type="button" className="button button-primary button-small" disabled={busy} onClick={() => void saveAttendanceShift(shift)}>{busy ? "Ukladám…" : "Uložiť zmenu"}</button></div>
    </div>
  );

  const deleteAttendanceShift = async (shiftId: string) => {
    if (!client || !window.confirm("Naozaj chcete vymazať tento dochádzkový záznam?")) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { error: deleteError } = await client.rpc("delete_attendance_shift", { p_shift_id: shiftId });
      if (deleteError) throw deleteError;
      if (editingAttendanceShift?.id === shiftId) setEditingAttendanceShift(null);
      await refreshAttendance();
      setNotice("Dochádzkový záznam bol vymazaný.");
    } catch (reason: unknown) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  };

  const saveProfile = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!client) return;
    const fullName = profileFullName.trim();
    if (fullName.length < 2 || fullName.length > 120) {
      setError("Meno musí mať 2 až 120 znakov.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    const { data, error: profileError } = await client.auth.updateUser({ data: { full_name: fullName } });
    if (profileError) setError(profileError.message);
    else {
      if (data.user) setSession((current) => current ? { ...current, user: data.user } : current);
      setNotice("Profil bol uložený.");
    }
    setBusy(false);
  };

  const changeProfilePassword = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!client || !session?.user.email) return;
    if (profileNewPassword.length < 6) {
      setProfilePasswordError("Nové heslo musí mať aspoň 6 znakov.");
      return;
    }
    if (profileNewPassword !== profileNewPasswordConfirmation) {
      setProfilePasswordError("Nové heslá sa nezhodujú.");
      return;
    }
    setBusy(true);
    setProfilePasswordError("");
    setProfilePasswordNotice("");
    try {
      const { error: verifyError } = await client.auth.signInWithPassword({
        email: authEmailForLogin(session.user.email),
        password: profileCurrentPassword,
      });
      if (verifyError) throw new Error("Aktuálne heslo nie je správne.");
      const { error: updateError } = await client.auth.updateUser({ password: profileNewPassword });
      if (updateError) throw updateError;
      setProfileCurrentPassword("");
      setProfileNewPassword("");
      setProfileNewPasswordConfirmation("");
      setProfilePasswordNotice("Heslo bolo úspešne zmenené.");
    } catch (reason: unknown) {
      setProfilePasswordError(errorText(reason));
    } finally {
      setBusy(false);
    }
  };

  const saveCompanyBillingDetails = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!client || !activeCompanyId || !isManager) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { error: billingError } = await client.rpc("update_company_billing_details", {
        p_company_id: activeCompanyId,
        p_billing_name: billingName,
        p_billing_ico: billingIco,
        p_billing_dic: billingDic,
        p_billing_ic_dph: billingIcDph,
        p_billing_address: billingAddress,
      });
      if (billingError) throw billingError;
      setMemberships((current) => current.map((membership) =>
        membership.company_id === activeCompanyId
          ? { ...membership, company: { ...membership.company, billing_name: billingName || null, billing_ico: billingIco || null, billing_dic: billingDic || null, billing_ic_dph: billingIcDph || null, billing_address: billingAddress || null } }
          : membership,
      ));
      setNotice("Fakturačné údaje boli uložené.");
    } catch (reason: unknown) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  };

  const createAdditionalCompany = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!client) return;
    const form = new FormData(event.currentTarget);
    const companyName = String(form.get("name") ?? "");
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { error: createError } = await client.rpc("create_company", {
        p_name: companyName,
        p_billing_name: String(form.get("billing_name") ?? ""),
        p_billing_ico: String(form.get("billing_ico") ?? ""),
        p_billing_dic: String(form.get("billing_dic") ?? ""),
        p_billing_ic_dph: String(form.get("billing_ic_dph") ?? ""),
        p_billing_address: String(form.get("billing_address") ?? ""),
      });
      if (createError) throw createError;
      const { data: refreshed, error: refreshError } = await client
        .from("memberships")
        .select("id, company_id, user_id, email, full_name, role, is_employee, is_salesperson, is_sales_lead, is_installation_lead, is_external, is_minor, active, deactivated_at, created_at")
        .eq("user_id", session?.user.id ?? "");
      if (refreshError) throw refreshError;
      const memberRows = (refreshed ?? []) as Membership[];
      const { data: companyRows, error: companyError } = await client
        .from("companies")
        .select("id, name, plan, pro_trial_started_at, pro_trial_ends_at, selected_plan, billing_name, billing_ico, billing_dic, billing_ic_dph, billing_address")
        .in("id", memberRows.map((membership) => membership.company_id));
      if (companyError) throw companyError;
      const companyById = new Map(((companyRows ?? []) as Company[]).map((company) => [company.id, company]));
      const workspaces = memberRows.flatMap((membership) => {
        const company = companyById.get(membership.company_id);
        return company ? [{ ...membership, company }] : [];
      });
      setMemberships(workspaces);
      setNewCompanyName("");
      setNotice("Nová firma bola založená.");
      if (session?.user.email) {
        void sendTransactionalEmail(client, "company_welcome", session.user.email, {
          companyName,
          fullName: session.user.user_metadata?.full_name ?? "",
        });
      }
    } catch (reason: unknown) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  };

  const updateWorkOrder = async (event: FormEvent<HTMLFormElement>, workOrderId: string) => {
    event.preventDefault();
    if (!client) return;
    const form = new FormData(event.currentTarget);
    const status = String(form.get("status") ?? "IN_PROGRESS");
    const report = String(form.get("work_report") ?? "").trim();
    if (status === "DONE" && report.length < 2) {
      setError("Pred označením zákazky ako hotovej vyplňte výkaz práce.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const pending = pendingWorkOrderPhotos[workOrderId] ?? { BEFORE: [], AFTER: [] };
      for (const phase of ["BEFORE", "AFTER"] as const) {
        const uploadError = await uploadWorkOrderPhotos(workOrderId, phase, pending[phase]);
        if (uploadError) {
          setError(uploadError);
          return;
        }
      }
      const { error: updateError } = await client.rpc("submit_work_order_report", {
        p_work_order_id: workOrderId,
        p_status: status,
        p_employee_note: String(form.get("employee_note") ?? ""),
        p_employee_materials: String(form.get("employee_materials") ?? ""),
        p_work_report: report,
      });
      if (updateError) {
        setError(updateError.message);
        return;
      }
      await refreshWorkOrders();
      await refreshWorkOrderPhotos();
      setPendingWorkOrderPhotos((current) => {
        const next = { ...current };
        delete next[workOrderId];
        return next;
      });
      setNotice(status === "DONE"
        ? "Zákazka a výkaz boli označené ako dokončené."
        : status === "MEASURED" && activeMembership?.is_salesperson
          ? "Zákazka je zameraná a presunula sa medzi vybavené."
          : status === "MEASURED"
            ? "Zákazka bola označená ako zameraná."
            : status === "WORKING"
              ? "Stav zákazky je Pracuje sa."
              : "Stav zákazky je Rozpracované.");
    } catch (reason: unknown) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  };

  const chooseWorkOrderPhotos = (
    workOrder: WorkOrder,
    phase: "BEFORE" | "AFTER",
    event: ChangeEvent<HTMLInputElement>,
  ) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (!files.length) return;
    if (files.some((file) => !PHOTO_TYPES.includes(file.type) || file.size < 1 || file.size > MAX_PHOTO_BYTES)) {
      setError("Povolené sú JPG, PNG alebo WebP s veľkosťou do 8 MB na fotografiu.");
      return;
    }
    const existingCount = workOrderPhotos.filter((photo) => photo.work_order_id === workOrder.id && photo.phase === phase).length;
    const pendingCount = pendingWorkOrderPhotos[workOrder.id]?.[phase].length ?? 0;
    if (existingCount + pendingCount + files.length > MAX_PHOTOS) {
      setError(`K jednej fáze zákazky môžete pridať najviac ${MAX_PHOTOS} fotografií.`);
      return;
    }
    setError("");
    setPendingWorkOrderPhotos((current) => ({
      ...current,
      [workOrder.id]: {
        BEFORE: current[workOrder.id]?.BEFORE ?? [],
        AFTER: current[workOrder.id]?.AFTER ?? [],
        [phase]: [...(current[workOrder.id]?.[phase] ?? []), ...files],
      },
    }));
  };

  const uploadWorkOrderPhotos = async (
    workOrderId: string,
    phase: "BEFORE" | "AFTER",
    files: File[],
  ): Promise<string | null> => {
    if (!client || !activeMembership) return "Firemný priestor nie je dostupný.";
    const phaseCount = workOrderPhotos.filter((photo) => photo.work_order_id === workOrderId && photo.phase === phase).length;
    if (phaseCount + files.length > MAX_PHOTOS) return `K jednej fáze zákazky môžete pridať najviac ${MAX_PHOTOS} fotografií.`;
    const refreshMessage = async () => {
      try {
        await refreshWorkOrderPhotos();
        return "";
      } catch (reason: unknown) {
        return ` Nahraté fotografie zostali uložené, ale ich obnovenie zlyhalo: ${errorText(reason)}`;
      }
    };
    for (const file of files) {
      const extension = file.type === "image/jpeg" ? "jpg" : file.type.split("/")[1];
      const folder = phase === "BEFORE" ? "before" : "after";
      const path = `${activeMembership.company_id}/${workOrderId}/${folder}/${crypto.randomUUID()}.${extension}`;
      const { error: uploadError } = await client.storage.from(WORK_ORDER_PHOTO_BUCKET).upload(path, file, {
        contentType: file.type,
        upsert: false,
      });
      if (uploadError) {
        const refreshError = await refreshMessage();
        return `Fotografiu „${file.name}“ sa nepodarilo nahrať: ${uploadError.message}.${refreshError}`;
      }
      const { error: metadataError } = await client.rpc("add_work_order_photo", {
        p_work_order_id: workOrderId,
        p_phase: phase,
        p_storage_path: path,
        p_file_name: file.name.slice(0, 255),
        p_mime_type: file.type,
        p_size_bytes: file.size,
      });
      if (metadataError) {
        const { error: cleanupError } = await client.storage.from(WORK_ORDER_PHOTO_BUCKET).remove([path]);
        const cleanupStatus = cleanupError ? ` Súbor sa nepodarilo odstrániť z úložiska: ${cleanupError.message}` : "";
        const refreshError = await refreshMessage();
        return `Fotografiu „${file.name}“ sa nepodarilo pripojiť k zákazke: ${metadataError.message}.${cleanupStatus}${refreshError}`;
      }
      setPendingWorkOrderPhotos((current) => ({
        ...current,
        [workOrderId]: {
          BEFORE: current[workOrderId]?.BEFORE ?? [],
          AFTER: current[workOrderId]?.AFTER ?? [],
          [phase]: (current[workOrderId]?.[phase] ?? []).filter((pending) => pending !== file),
        },
      }));
    }
    return null;
  };

  const chooseMeasurementPhotos = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (!files.length) return;
    if (files.some((file) => !PHOTO_TYPES.includes(file.type) || file.size < 1 || file.size > MAX_PHOTO_BYTES)) {
      setError("Povolené sú JPG, PNG alebo WebP s veľkosťou do 8 MB na fotografiu.");
      return;
    }
    const measurementId = measurementSavedRecordId ?? editingMeasurement?.id;
    const existingCount = measurementId
      ? measurementPhotos.filter((photo) => photo.measurement_id === measurementId).length
      : 0;
    if (existingCount + pendingMeasurementPhotos.length + files.length > MAX_PHOTOS) {
      setError(`K jednému zameraniu môžete pridať najviac ${MAX_PHOTOS} fotografií.`);
      return;
    }
    setError("");
    setPendingMeasurementPhotos((current) => [...current, ...files]);
  };

  const uploadMeasurementPhotos = async (measurementId: string, files: File[]): Promise<string | null> => {
    if (!client || !activeMembership) return "Firemný priestor nie je dostupný.";
    const photoCount = measurementPhotos.filter((photo) => photo.measurement_id === measurementId).length;
    if (photoCount + files.length > MAX_PHOTOS) return `K jednému zameraniu môžete pridať najviac ${MAX_PHOTOS} fotografií.`;
    for (const file of files) {
      const extension = file.type === "image/jpeg" ? "jpg" : file.type.split("/")[1];
      const path = `${activeMembership.company_id}/${measurementId}/${crypto.randomUUID()}.${extension}`;
      const { error: uploadError } = await client.storage.from(WORK_ORDER_MEASUREMENT_PHOTO_BUCKET).upload(path, file, {
        contentType: file.type,
        upsert: false,
      });
      if (uploadError) return `Fotografiu „${file.name}“ sa nepodarilo nahrať: ${uploadError.message}`;

      const { error: metadataError } = await client.rpc("add_work_order_measurement_photo", {
        p_measurement_id: measurementId,
        p_storage_path: path,
        p_file_name: file.name.slice(0, 255),
        p_mime_type: file.type,
        p_size_bytes: file.size,
      });
      if (metadataError) {
        const { error: cleanupError } = await client.storage.from(WORK_ORDER_MEASUREMENT_PHOTO_BUCKET).remove([path]);
        const cleanupStatus = cleanupError ? ` Nahratý súbor sa nepodarilo odstrániť z úložiska: ${cleanupError.message}` : "";
        return `Fotografiu „${file.name}“ sa nepodarilo pripojiť k zameraniu: ${metadataError.message}.${cleanupStatus}`;
      }
      setPendingMeasurementPhotos((current) => current.filter((pending) => pending !== file));
    }
    return null;
  };

  const monthlyEntries = useMemo(() => {
    const now = new Date();
    return entries
      .filter((entry) => {
        const date = new Date(entry.worked_at);
        return date.getMonth() === now.getMonth() && date.getFullYear() === now.getFullYear()
          && (canManageAttendance || entry.user_id === session?.user.id);
      });
  }, [entries, canManageAttendance, session?.user.id]);
  const monthHours = useMemo(
    () => monthlyEntries.reduce((sum, entry) => sum + Number(entry.hours), 0),
    [monthlyEntries],
  );
  const visibleEntries = useMemo(
    () => canManageAttendance ? entries : entries.filter((entry) => entry.user_id === session?.user.id),
    [entries, canManageAttendance, session?.user.id],
  );
  const employeeMonthSummary = useMemo(() => {
    const totalsByUser = new Map<string, { hours: number; entries: number }>();
    for (const entry of monthlyEntries) {
      const total = totalsByUser.get(entry.user_id) ?? { hours: 0, entries: 0 };
      total.hours += Number(entry.hours);
      total.entries += 1;
      totalsByUser.set(entry.user_id, total);
    }
    return roster
      .filter((member) => member.role === "EMPLOYEE" || member.is_employee)
      .map((member) => {
        const total = totalsByUser.get(member.user_id) ?? { hours: 0, entries: 0 };
        return { member, hours: total.hours, entryCount: total.entries };
      })
      .filter(({ member, entryCount }) => member.active || entryCount > 0)
      .sort(
        (a, b) =>
          b.hours - a.hours ||
          (a.member.full_name ?? a.member.email).localeCompare(b.member.full_name ?? b.member.email, "sk"),
      );
  }, [monthlyEntries, roster]);
  const historyEntries = useMemo(
    () => entries.filter((entry) => localDateKey(entry.worked_at).slice(0, 7) === historyMonth),
    [entries, historyMonth],
  );
  const historyEmployeeSummary = useMemo(() => {
    const totalsByUser = new Map<string, { hours: number; entries: number }>();
    for (const entry of historyEntries) {
      const total = totalsByUser.get(entry.user_id) ?? { hours: 0, entries: 0 };
      total.hours += Number(entry.hours);
      total.entries += 1;
      totalsByUser.set(entry.user_id, total);
    }
    return roster
      .filter((member) => member.role === "EMPLOYEE" || member.is_employee)
      .map((member) => {
        const total = totalsByUser.get(member.user_id) ?? { hours: 0, entries: 0 };
        return { member, hours: total.hours, entryCount: total.entries };
      })
      .filter(({ member, entryCount }) => member.active || entryCount > 0)
      .sort(
        (a, b) =>
          b.hours - a.hours ||
          (a.member.full_name ?? a.member.email).localeCompare(b.member.full_name ?? b.member.email, "sk"),
      );
  }, [historyEntries, roster]);
  const historyMonthOptions = useMemo(() => {
    const months = new Set([localDateKey(new Date().toISOString()).slice(0, 7)]);
    for (const entry of entries) months.add(localDateKey(entry.worked_at).slice(0, 7));
    return [...months].sort((a, b) => b.localeCompare(a));
  }, [entries]);
  const monthAttendanceShifts = useMemo(
    () => {
      const monthStart = new Date(`${attendanceMonth}-01T00:00:00`).getTime();
      const nextMonthStart = new Date(monthStart);
      nextMonthStart.setMonth(nextMonthStart.getMonth() + 1);
      return attendanceShifts.filter((shift) =>
        new Date(shift.started_at).getTime() < nextMonthStart.getTime()
        && (!shift.ended_at || new Date(shift.ended_at).getTime() > monthStart),
      );
    },
    [attendanceMonth, attendanceShifts],
  );
  const attendanceSummary = useMemo(() => {
    const members = canManageAttendance
      ? roster.filter((member) => (member.role === "EMPLOYEE" || member.is_employee) && (attendanceEmployeeFilter === "ALL" || member.user_id === attendanceEmployeeFilter))
      : roster.filter((member) => member.user_id === session?.user.id);
    const monthStartDate = new Date(`${attendanceMonth}-01T00:00:00`);
    const monthEndDate = new Date(monthStartDate);
    monthEndDate.setMonth(monthEndDate.getMonth() + 1);
    return members
      .map((member) => {
        const memberShifts = monthAttendanceShifts.filter((shift) => shift.user_id === member.user_id);
        const totalMilliseconds = memberShifts.reduce(
          (total, shift) =>
            total + attendanceDuration(
              shift,
              attendanceBreaks.filter((pause) => pause.shift_id === shift.id),
              attendanceNow,
              monthStartDate.getTime(),
              monthEndDate.getTime(),
            ),
          0,
        );
        return { member, shifts: memberShifts, totalMilliseconds };
      })
      .filter(({ member, shifts }) => member.active || shifts.length > 0)
      .sort((a, b) => b.totalMilliseconds - a.totalMilliseconds);
  }, [attendanceBreaks, attendanceEmployeeFilter, attendanceNow, canManageAttendance, monthAttendanceShifts, roster, session?.user.id]);
  const monthVehicleTrips = useMemo(
    () => vehicleTrips.filter((trip) => trip.trip_date.slice(0, 7) === tripMonth),
    [tripMonth, vehicleTrips],
  );
  const reportVehicleTrips = useMemo(
    () => vehicleTrips.filter((trip) => trip.trip_date.slice(0, 7) === attendanceMonth),
    [attendanceMonth, vehicleTrips],
  );
  const reportWorkOrders = useMemo(
    () => workOrders.filter((order) => order.work_report?.trim() && reportMonthKey(order.updated_at) === attendanceMonth),
    [attendanceMonth, workOrders],
  );
  const reportEmployeeSummary = useMemo(() => {
    const members = roster.filter((member) => member.role === "EMPLOYEE" || member.is_employee);
    return members
      .map((member) => {
        const shifts = attendanceShifts.filter(
          (shift) => shift.user_id === member.user_id && monthAttendanceShifts.some((monthShift) => monthShift.id === shift.id),
        );
        const workedMilliseconds = shifts.reduce(
          (sum, shift) => sum + attendanceDuration(
            shift,
            attendanceBreaks.filter((pause) => pause.shift_id === shift.id),
            attendanceNow,
            monthBounds(attendanceMonth).start.getTime(),
            monthBounds(attendanceMonth).end.getTime(),
          ),
          0,
        );
        const trips = reportVehicleTrips.filter((trip) => trip.user_id === member.user_id);
        const orders = reportWorkOrders.filter((order) => order.assignee_id === member.user_id);
        return {
          member,
          workedMilliseconds,
          shiftCount: shifts.length,
          distanceKm: trips.reduce((sum, trip) => sum + Number(trip.distance_km), 0),
          tripCount: trips.length,
          reportCount: orders.length,
        };
      })
      .filter(({ member, shiftCount, tripCount, reportCount }) => member.active || shiftCount + tripCount + reportCount > 0)
      .sort((a, b) => a.member.full_name?.localeCompare(b.member.full_name ?? "", "sk") ?? a.member.email.localeCompare(b.member.email, "sk"));
  }, [attendanceBreaks, attendanceNow, attendanceMonth, attendanceShifts, monthAttendanceShifts, reportVehicleTrips, reportWorkOrders, roster]);
  const reportOrderSummary = useMemo(() => {
    const orderIds = new Set([
      ...reportVehicleTrips.flatMap((trip) => trip.work_order_id ? [trip.work_order_id] : []),
      ...reportWorkOrders.map((order) => order.id),
    ]);
    return [...orderIds].flatMap((id) => {
      const order = workOrders.find((item) => item.id === id);
      if (!order) return [];
      const trips = reportVehicleTrips.filter((trip) => trip.work_order_id === id);
      return [{
        order,
        employee: roster.find((member) => member.user_id === order.assignee_id),
        distanceKm: trips.reduce((sum, trip) => sum + Number(trip.distance_km), 0),
        tripCount: trips.length,
        reportCount: reportWorkOrders.filter((item) => item.id === id).length,
      }];
    }).sort((a, b) => b.distanceKm - a.distanceKm || a.order.title.localeCompare(b.order.title, "sk"));
  }, [reportVehicleTrips, reportWorkOrders, roster, workOrders]);
  const filteredReportAttendanceShifts = useMemo(
    () => reportDataType === "TRIPS" || reportDataType === "WORK_ORDERS"
      ? []
      : monthAttendanceShifts.filter((shift) => reportEmployeeId === "ALL" || shift.user_id === reportEmployeeId),
    [monthAttendanceShifts, reportDataType, reportEmployeeId],
  );
  const filteredReportVehicleTrips = useMemo(
    () => reportDataType === "ATTENDANCE" || reportDataType === "WORK_ORDERS"
      ? []
      : reportVehicleTrips.filter((trip) => reportEmployeeId === "ALL" || trip.user_id === reportEmployeeId),
    [reportDataType, reportEmployeeId, reportVehicleTrips],
  );
  const filteredReportWorkOrders = useMemo(
    () => reportDataType === "ATTENDANCE" || reportDataType === "TRIPS"
      ? []
      : reportWorkOrders.filter((order) => reportEmployeeId === "ALL" || order.assignee_id === reportEmployeeId),
    [reportDataType, reportEmployeeId, reportWorkOrders],
  );
  const filteredReportEmployeeSummary = useMemo(
    () => reportEmployeeSummary.filter((summary) => reportEmployeeId === "ALL" || summary.member.user_id === reportEmployeeId),
    [reportEmployeeId, reportEmployeeSummary],
  );
  const filteredReportOrderSummary = useMemo(
    () => reportOrderSummary.filter((summary) =>
      (reportEmployeeId === "ALL" || summary.employee?.user_id === reportEmployeeId)
      && (reportDataType === "ALL"
        || (reportDataType === "TRIPS" && summary.tripCount > 0)
        || (reportDataType === "WORK_ORDERS" && summary.reportCount > 0)),
    ),
    [reportDataType, reportEmployeeId, reportOrderSummary],
  );
  const activeShift = attendanceShifts.find(
    (shift) => shift.ended_at === null && shift.user_id === session?.user.id,
  ) ?? null;
  const activeBreak = activeShift
    ? attendanceBreaks.find((pause) => pause.shift_id === activeShift.id && pause.ended_at === null) ?? null
    : null;
  const attendanceMonthLabel = new Intl.DateTimeFormat("sk-SK", { month: "long", year: "numeric" })
    .format(new Date(`${attendanceMonth}-15T12:00:00`));
  const historyMonthLabel = new Intl.DateTimeFormat("sk-SK", { month: "long", year: "numeric" })
    .format(new Date(`${historyMonth}-15T12:00:00`));
  const reportMonth = new Intl.DateTimeFormat("sk-SK", { month: "long", year: "numeric" }).format(new Date());
  const printMonthlyReport = () => {
    const previousTitle = document.title;
    document.title = `${activeMembership?.company.name ?? "Workena"} - ${reportMonth}`;
    window.addEventListener("afterprint", () => {
      document.title = previousTitle;
    }, { once: true });
    window.print();
  };

  const attendanceAction = async (
    action: "start_attendance" | "start_attendance_break" | "end_attendance_break" | "end_attendance",
    lunchBreakTaken: boolean | null = null,
  ) => {
    if (!client || !activeCompanyId) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { error: actionError } = await client.rpc(action, {
        p_company_id: activeCompanyId,
        ...(action === "end_attendance" ? { p_lunch_break: lunchBreakTaken } : {}),
      });
      if (actionError) {
        setError(actionError.message);
        return;
      }
      await refreshAttendance();
      setNotice(
        action === "start_attendance" ? "Pracovná zmena sa začala."
          : action === "start_attendance_break" ? "Prestávka sa začala."
            : action === "end_attendance_break" ? "Prestávka sa ukončila."
              : "Pracovná zmena sa ukončila.",
      );
    } catch (reason: unknown) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  };

  const requestEndAttendance = () => {
    if (!activeShift) return;
    const recordedBreaks = attendanceBreaks.some((pause) => pause.shift_id === activeShift.id);
    const elapsed = attendanceNow - new Date(activeShift.started_at).getTime();
    if (isEmployeeUser && !isExternalEmployee && !recordedBreaks && elapsed >= attendanceBreakThresholdMs) {
      setShowLunchBreakPrompt(true);
      return;
    }
    void attendanceAction("end_attendance");
  };

  const resetVehicleTripForm = () => {
    setEditingTrip(null);
    setTripOrigin("");
    setTripDestination("");
    setTripRoundTrip(false);
    setTripDistance("");
    setTripMapDistance(null);
    setTripDistanceSource("MANUAL");
    setTripStops([]);
    setTripReturnDestination("");
    setTripDifferentReturn(false);
  };

  const openVehicleTripForm = (trip?: VehicleTrip) => {
    setError("");
    setTripNotice("");
    setEditingTrip(trip ?? null);
    setTripOrigin(trip?.origin ?? "");
    setTripDestination(trip?.destination ?? "");
    setTripRoundTrip(trip?.is_round_trip ?? false);
    setTripDistance(trip ? String(trip.distance_km) : "");
    setTripMapDistance(trip?.calculated_one_way_km ?? null);
    setTripDistanceSource(trip?.distance_source ?? "MANUAL");
    setTripStops(trip?.stops ?? []);
    setTripReturnDestination(trip?.return_destination ?? "");
    setTripDifferentReturn(Boolean(trip?.return_destination));
    setShowTripForm(true);
  };

  const calculateVehicleTripRoute = async () => {
    if (!tripOrigin.trim() || !tripDestination.trim()) {
      setError("Zadajte miesto odchodu aj cieľ jazdy.");
      return;
    }
    if (tripRoundTrip && tripDifferentReturn && !tripReturnDestination.trim()) {
      setError("Zadajte iný cieľ spiatočnej jazdy, alebo zrušte túto voľbu.");
      return;
    }
    setTripMapBusy(true);
    setError("");
    setTripNotice("");
    try {
      const validStops = tripStops.map((stop) => stop.trim()).filter((stop) => stop.length > 0);
      const forwardPoints = [tripOrigin.trim(), ...validStops, tripDestination.trim()];
      const forwardKm = await openStreetMapMultiLegDistance(forwardPoints);
      let totalKm = forwardKm;
      if (tripRoundTrip) {
        if (tripDifferentReturn && tripReturnDestination.trim()) {
          await sleep(1100);
          const returnKm = await openStreetMapRoadDistance(tripDestination.trim(), tripReturnDestination.trim());
          totalKm = forwardKm + returnKm;
        } else {
          totalKm = forwardKm * 2;
        }
      }
      setTripMapDistance(forwardKm);
      setTripDistance(totalKm.toFixed(2));
      setTripDistanceSource("MAP");
      setTripNotice(`Vypočítaná ${tripRoundTrip ? "spiatočná" : "jednosmerná"} cestná trasa: ${totalKm.toFixed(2)} km.`);
    } catch (reason: unknown) {
      setError(`${errorText(reason)} Zadajte vzdialenosť ručne, ak mapová služba nie je dostupná.`);
    } finally {
      setTripMapBusy(false);
    }
  };

  const saveVehicleTrip = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!client || !activeCompanyId) return;
    const form = new FormData(event.currentTarget);
    const distance = Number(tripDistance.replace(",", "."));
    if (!Number.isFinite(distance) || distance <= 0 || distance > 2000) {
      setError("Zadajte platnú vzdialenosť jazdy od 0,01 do 2 000 km.");
      return;
    }
    setBusy(true);
    setError("");
    setTripNotice("");
    try {
      const validStops = tripStops.map((stop) => stop.trim()).filter((stop) => stop.length > 0);
      const tripValues = {
        p_work_order_id: String(form.get("work_order_id") ?? "") || null,
        p_trip_date: String(form.get("trip_date") ?? ""),
        p_origin: tripOrigin.trim(),
        p_destination: tripDestination.trim(),
        p_is_round_trip: tripRoundTrip,
        p_calculated_one_way_km: tripMapDistance,
        p_distance_km: distance,
        p_distance_source: tripDistanceSource,
        p_note: String(form.get("note") ?? ""),
        p_stops: validStops,
        p_return_destination: tripRoundTrip && tripDifferentReturn && tripReturnDestination.trim() ? tripReturnDestination.trim() : null,
      };
      const { error: saveError } = editingTrip
        ? await client.rpc("update_vehicle_trip", { p_trip_id: editingTrip.id, ...tripValues })
        : await client.rpc("create_vehicle_trip", { p_company_id: activeCompanyId, ...tripValues });
      if (saveError) {
        setError(saveError.message);
        return;
      }
      await refreshVehicleTrips();
      const wasEditing = Boolean(editingTrip);
      resetVehicleTripForm();
      setTripNotice(wasEditing ? "Záznam jazdy bol upravený." : "Jazda bola zaznamenaná.");
      setShowTripForm(false);
    } catch (reason: unknown) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  };

  const deleteVehicleTrip = async (trip: VehicleTrip) => {
    if (!client || !window.confirm("Naozaj chcete vymazať tento záznam jazdy?")) return;
    setBusy(true);
    setError("");
    setTripNotice("");
    try {
      const { error: deleteError } = await client.rpc("delete_vehicle_trip", { p_trip_id: trip.id });
      if (deleteError) {
        setError(deleteError.message);
        return;
      }
      await refreshVehicleTrips();
      setTripNotice("Záznam jazdy bol vymazaný.");
    } catch (reason: unknown) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  };

  const exportMonthlyCsv = () => {
    const rows: Array<Array<string | number | null | undefined>> = [
      ["Typ riadka", "Zamestnanec", "Dátum", "Zákazka", "Začiatok", "Koniec", "Odpracovaný čas", "Odkiaľ", "Kam", "Kilometre", "Typ jazdy", "Použitý materiál", "Výkaz práce", "Poznámka"],
    ];
    const { start, end } = monthBounds(attendanceMonth);
    for (const shift of filteredReportAttendanceShifts) {
      const shiftBreaks = attendanceBreaks.filter((pause) => pause.shift_id === shift.id);
      const employee = roster.find((member) => member.user_id === shift.user_id);
      rows.push([
        "Dochádzka",
        employee?.full_name || employee?.email || "",
        new Date(shift.started_at).toLocaleDateString("sv-SE"),
        "",
        timeLabel(shift.started_at),
        shift.ended_at ? timeLabel(shift.ended_at) : "Prebieha",
        durationLabel(attendanceDuration(shift, shiftBreaks, attendanceNow, start.getTime(), end.getTime())),
        "", "", "", "", "", "",
        shiftBreaks.map((pause) => `Prestávka ${timeLabel(pause.started_at)}–${pause.ended_at ? timeLabel(pause.ended_at) : "prebieha"}`).join("; "),
      ]);
    }
    for (const trip of filteredReportVehicleTrips) {
      const employee = roster.find((member) => member.user_id === trip.user_id);
      const order = workOrders.find((item) => item.id === trip.work_order_id);
      rows.push([
        "Jazda",
        employee?.full_name || employee?.email || "",
        trip.trip_date,
        order?.title ?? "",
        "", "", "",
        trip.origin,
        trip.destination,
        Number(trip.distance_km).toFixed(2),
        trip.is_round_trip ? "Spiatočná" : "Jednosmerná",
        "", "", trip.note ?? "",
      ]);
    }
    for (const order of filteredReportWorkOrders) {
      const employee = roster.find((member) => member.user_id === order.assignee_id);
      rows.push([
        "Výkaz zákazky",
        employee?.full_name || employee?.email || "",
        order.report_submitted_at?.slice(0, 10) ?? order.updated_at.slice(0, 10),
        order.title, "", "", "", "", "", "", "",
        order.employee_materials ?? "", order.work_report ?? "", order.employee_note ?? "",
      ]);
    }
    for (const summary of reportDataType === "ALL" ? filteredReportEmployeeSummary : []) {
      rows.push([
        "Súčet zamestnanca",
        summary.member.full_name || summary.member.email,
        attendanceMonth,
        "", "", "",
        durationLabel(summary.workedMilliseconds),
        "", "",
        summary.distanceKm.toFixed(2),
        `${summary.shiftCount} zmien, ${summary.tripCount} jázd, ${summary.reportCount} výkazov`,
        "", "", "",
      ]);
    }
    for (const summary of reportDataType === "ALL" ? filteredReportOrderSummary : []) {
      rows.push([
        "Súčet zákazky",
        summary.employee?.full_name || summary.employee?.email || "",
        attendanceMonth,
        summary.order.title, "", "", "", "", "",
        summary.distanceKm.toFixed(2),
        `${summary.tripCount} jázd, ${summary.reportCount} výkazov`, "", "", "",
      ]);
    }
    const content = `\uFEFF${rows.map((row) => row.map(csvCell).join(";")).join("\r\n")}`;
    const blob = new Blob([content], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    const companyFileName = (activeMembership?.company.name ?? "workena").replace(/[^a-z0-9_-]+/gi, "-");
    const employeeFileName = reportEmployeeId === "ALL"
      ? "vsetci-zamestnanci"
      : (roster.find((member) => member.user_id === reportEmployeeId)?.full_name ?? "zamestnanec").replace(/[^a-z0-9_-]+/gi, "-");
    const reportTypeFileName = reportDataType.toLocaleLowerCase("sk");
    link.download = `${companyFileName}-${employeeFileName}-${reportTypeFileName}-${attendanceMonth}.csv`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const printDataReport = () => {
    const previousTitle = document.title;
    document.body.classList.add("printing-data-report");
    document.title = `${activeMembership?.company.name ?? "Workena"} - report ${reportEmployeeId} ${reportDataType} ${attendanceMonth}`;
    window.addEventListener("afterprint", () => {
      document.body.classList.remove("printing-data-report");
      document.title = previousTitle;
    }, { once: true });
    window.print();
  };

  const downloadCustomersCsv = () => {
    const rows = [
      ["Dátum", "Meno", "Lokalita", "Odkiaľ prišiel dopyt", "Produkt", "CP poslaná dňa", "Kontaktné údaje", "Približná cena", "Stav", "Obchodník"],
      ...visibleCustomers.map((customer) => [
        customer.customer_date,
        customer.full_name,
        customer.location,
        customer.lead_source,
        customer.product,
        customer.quote_sent_date ?? "",
        customer.contact_details,
        customer.estimated_price === null ? "" : Number(customer.estimated_price).toFixed(2),
        customerStatusName(customer.status),
        roster.find((member) => member.user_id === customer.salesperson_id)?.full_name
          || roster.find((member) => member.user_id === customer.salesperson_id)?.email
          || "",
      ]),
    ];
    const blob = new Blob([`\uFEFF${rows.map((row) => row.map(csvCell).join(";")).join("\r\n")}`], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${(activeMembership?.company.name ?? "workena").replace(/[^a-z0-9_-]+/gi, "-")}-zakaznici.csv`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const printCustomers = () => {
    const previousTitle = document.title;
    document.body.classList.add("printing-customer-report");
    document.title = `${activeMembership?.company.name ?? "Workena"} - zákazníci`;
    window.addEventListener("afterprint", () => {
      document.body.classList.remove("printing-customer-report");
      document.title = previousTitle;
    }, { once: true });
    window.print();
  };

  if (page === "terms") {
    return <TermsOfService onBack={() => {
      window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
      setPage("dashboard");
    }} />;
  }

  if (page === "privacy") {
    return <PrivacyPolicy onBack={() => {
      window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
      setPage("dashboard");
    }} />;
  }

  if (!client) {
    return (
      <main className="center-page">
        <section className="center-card">
          <Brand />
          <span className="eyebrow">Chýba konfigurácia</span>
          <h1>Prepojte Supabase projekt</h1>
          <p className="muted">{supabaseConfigurationError}</p>
        </section>
      </main>
    );
  }

  if (!authReady) {
    return <main className="center-page"><div className="loading-card"><span /><span /></div></main>;
  }

  if (isPasswordRecovery && session) {
    return (
      <main className="center-page">
        <section className="center-card">
          <Brand />
          <span className="eyebrow">OBNOVA HESLA</span>
          <h1>Nastavte si nové heslo</h1>
          <p className="muted">Zvoľte si nové heslo pre účet {session.user.email ?? ""}.</p>
          <form className="form-stack" onSubmit={(event) => void updatePassword(event)}>
            <label className="field"><span>Nové heslo</span><input type="password" autoComplete="new-password" minLength={6} value={newPassword} onChange={(event) => setNewPassword(event.target.value)} required /></label>
            <label className="field"><span>Potvrdiť nové heslo</span><input type="password" autoComplete="new-password" minLength={6} value={newPasswordConfirmation} onChange={(event) => setNewPasswordConfirmation(event.target.value)} required /></label>
            {error && <p className="form-error" role="alert">{error}</p>}
            <button className="button button-primary" type="submit" disabled={busy}>{busy ? "Ukladám…" : "Nastaviť nové heslo"}</button>
          </form>
        </section>
      </main>
    );
  }

  if (!session) {
    return (
      <main className="landing">
        <nav className="landing-nav">
          <Brand />
          <div className="landing-nav-links"><a href="#ponuka">Služba a ceny</a><a href="#kontakt">Kontakt</a></div>
          <button className="button button-outline" onClick={() => void signIn()} disabled={busy}>Prihlásiť sa</button>
        </nav>
        <section className="hero">
          <div className="hero-copy">
            <span className="eyebrow"><span className="eyebrow-dot" /> Poriadok v pracovnom dni</span>
            <h1>Odpracované.<br /><span>Bez zbytočného papiera.</span></h1>
            <p>Jednoduchá evidencia práce pre ľudí v teréne aj celý tím v kancelárii. Záznamy, hodiny a fotografie na jednom bezpečnom mieste.</p>
            <button className="button button-primary button-large" onClick={() => void signIn()} disabled={busy}>
              Pokračovať cez Google <ArrowRight size={18} />
            </button>
            <button className="button button-quiet email-login-toggle" type="button" onClick={() => { setShowEmailLogin((shown) => !shown); setError(""); }}>
              {showEmailLogin ? "Skryť prihlásenie e-mailom" : "Prihlásiť sa e-mailom"}
            </button>
            {showEmailLogin && (showPasswordReset
              ? <form className="email-login-form" onSubmit={(event) => void sendPasswordReset(event)}>
                <label className="field"><span>E-mail</span><input type="email" autoComplete="username" value={loginEmail} onChange={(event) => setLoginEmail(event.target.value)} required /></label>
                <p className="password-reset-help">Pošleme vám bezpečný odkaz, cez ktorý si nastavíte nové heslo.</p>
                {passwordResetSent && <p className="notice" role="status">Skontrolujte si e-mailovú schránku.</p>}
                <div className="password-reset-actions">
                  <button className="button button-primary" type="submit" disabled={busy}>{busy ? "Odosielam…" : "Poslať odkaz na e-mail"}</button>
                  <button className="button button-quiet" type="button" onClick={() => { setShowPasswordReset(false); setPasswordResetSent(false); setError(""); setNotice(""); }}>Späť na prihlásenie</button>
                </div>
              </form>
              : showEmailRegistration
              ? <form className="email-login-form" onSubmit={(event) => void registerWithEmail(event)}>
                <label className="field"><span>E-mail</span><input type="email" autoComplete="email" value={loginEmail} onChange={(event) => setLoginEmail(event.target.value)} required /></label>
                <label className="field"><span>Heslo</span><input type="password" autoComplete="new-password" value={registrationPassword} onChange={(event) => setRegistrationPassword(event.target.value)} minLength={6} required /></label>
                <label className="field"><span>Potvrdiť heslo</span><input type="password" autoComplete="new-password" value={registrationPasswordConfirmation} onChange={(event) => setRegistrationPasswordConfirmation(event.target.value)} minLength={6} required /></label>
                <button className="button button-primary" type="submit" disabled={busy}>{busy ? "Registrujem…" : "Registrovať sa"}</button>
                <button className="button button-quiet" type="button" onClick={() => { setShowEmailRegistration(false); setError(""); setNotice(""); }}>Späť na prihlásenie</button>
              </form>
              : <form className="email-login-form" onSubmit={(event) => void signInWithEmail(event)}>
                <label className="field"><span>E-mail</span><input type="email" autoComplete="username" value={loginEmail} onChange={(event) => setLoginEmail(event.target.value)} required /></label>
                <label className="field"><span>Heslo</span><input type="password" autoComplete="current-password" value={loginPassword} onChange={(event) => setLoginPassword(event.target.value)} required /></label>
                <button className="button button-outline" type="submit" disabled={busy}>{busy ? "Prihlasujem…" : "Prihlásiť sa"}</button>
                <button className="button button-quiet password-reset-link" type="button" onClick={() => { setShowPasswordReset(true); setPasswordResetSent(false); setError(""); }}>Zabudli ste heslo?</button>
                <button className="button button-quiet password-reset-link" type="button" onClick={() => { setShowEmailRegistration(true); setError(""); setNotice(""); }}>Vytvoriť nový účet</button>
              </form>)}
            <div className="trust-note"><ShieldCheck size={16} /> Súkromné priestory pre každú firmu</div>
            {error && <p className="form-error" role="alert">{error}</p>}
          </div>
          <div className="hero-visual" aria-label="Ukážka prehľadu odpracovaných hodín">
            <div className="visual-orb orb-one" /><div className="visual-orb orb-two" />
            <div className="preview-card">
              <div className="preview-heading"><div><span className="muted-label">TÝŽDENNÝ PREHĽAD</span><h2>Tento týždeň</h2></div><span className="avatar avatar-green">WK</span></div>
              <div className="hours-total"><strong>32,5</strong><span>hodín celkom</span><div className="progress"><i /></div></div>
              <div className="preview-days">{[5, 7, 6, 8, 6.5].map((hours, index) => <div className="day-column" key={index}><span className="day-bar" style={{ height: `${hours * 8}px` }} /><span>{["Po", "Ut", "St", "Št", "Pi"][index]}</span></div>)}</div>
              <div className="preview-entry"><span className="entry-icon"><Clock3 size={17} /></span><div><strong>Montáž rozvodov</strong><small>Bratislava · dnes</small></div><span className="entry-hours">6,5 h</span></div>
            </div>
            <div className="floating-note"><CheckCircle2 size={16} /> Záznam uložený</div>
          </div>
        </section>
        <section className="landing-benefits">
          <div><span className="benefit-icon"><Clock3 size={19} /></span><strong>Rýchle záznamy</strong><p>Prácu zapíšete aj z mobilu priamo z pracoviska.</p></div>
          <div><span className="benefit-icon"><ShieldCheck size={19} /></span><strong>Firemné súkromie</strong><p>Každá firma má svoje oddelené a chránené údaje.</p></div>
          <div><span className="benefit-icon"><CheckCircle2 size={19} /></span><strong>Jasný prehľad</strong><p>Vedúci nájde potrebné záznamy podľa ľudí aj práce.</p></div>
        </section>
        <section className="landing-offer" id="ponuka">
          <header className="pricing-proposal-heading">
            <div><span className="eyebrow">SLUŽBA A CENY</span><h2>Workena — evidencia práce online</h2></div>
            <p>Webová aplikácia na evidenciu pracovného času, dochádzky, zákaziek, jázd a súvisiacich tímových údajov. Digitálna služba sa používa cez webové rozhranie.</p>
          </header>
          <div className="sales-pricing-grid">
            <article className="panel pricing-proposal-card">
              <div><span className="pricing-proposal-name">Free</span><strong>0,00 €<small> / mesiac</small></strong></div>
              <p>Bezplatné používanie Workeny na základnú evidenciu práce.</p>
              <p className="muted"><small>Maximálne 2 zamestnanci; bez priraďovania zákaziek.</small></p>
              <small className="price-tax-note">Cena bez poplatku.</small>
            </article>
            <article className="panel pricing-proposal-card">
              <div><span className="pricing-proposal-name">Basic</span><strong>19,00 €<small> / mesiac</small></strong></div>
              <p>Zamestnanci, úlohy a základná evidencia.</p>
              <p className="muted"><small>Maximálne 10 zamestnancov.</small></p>
              <small className="price-tax-note">Konečná cena vrátane DPH 23 %.</small>
            </article>
            <article className="panel pricing-proposal-card">
              <div><span className="pricing-proposal-name">Pro</span><strong>39,00 €<small> / mesiac</small></strong></div>
              <p>Dochádzka, výkazy, exporty, reporty a priraďovanie zákaziek.</p>
              <p className="muted"><small>Maximálne 30 zamestnancov.</small></p>
              <small className="price-tax-note">Konečná cena vrátane DPH 23 %.</small>
            </article>
            <article className="panel pricing-proposal-card">
              <div><span className="pricing-proposal-name">Team</span><strong>69,00 €<small> / mesiac</small></strong></div>
              <p>Viac tímov, zákazky, pokročilé reporty a oprávnenia.</p>
              <p className="muted"><small>Neobmedzený počet zamestnancov.</small></p>
              <small className="price-tax-note">Konečná cena vrátane DPH 23 %.</small>
            </article>
          </div>
          <p className="sales-price-disclaimer">Platené sumy Basic, Pro a Team sú návrhové ceny a momentálne nie sú záväznou ponukou na objednanie. Zobrazené sumy sú konečné vrátane DPH 23 %: Basic 19,00 €, Pro 39,00 € a Team 69,00 € mesačne.</p>
        </section>
        <section className="landing-contact" id="kontakt">
          <div>
            <span className="eyebrow">KONTAKT A PREVÁDZKOVATEĽ</span>
            <h2>ROVOLT</h2>
            <p>Roman Chlebovec — obchodné označenie ROVOLT</p>
          </div>
          <address>
            <span>IČO: 57875189 · DIČ: 1121595376</span>
            <span>IČ DPH: SK1121595376</span>
            <span>MPČĽ 3053/11, 058 01 Poprad, Slovensko</span>
            <a href="mailto:info@rovolt.sk">info@rovolt.sk</a>
            <a href="tel:+421904826557">0904 826 557</a>
          </address>
        </section>
        <section className="landing-payments">
          <strong>Testovacia verzia GoPay a platobné podklady</strong>
          <p>GoPay sandbox integrácia sa pripravuje na schválenie vrátane testu mesačného opakovania platieb. Checkout bude dostupný vlastníkovi firmy po nakonfigurovaní GoPay testovacích údajov; testovacia platba neaktivuje licenciu. Produkčné platby zatiaľ nie sú zapnuté.</p>
          <div className="payment-brand-assets" aria-label="Grafické podklady GoPay a platobných značiek">
            <img className="payment-brand-gopay" src="/bannerr3D/gopay-banner-colorfull.svg" alt="GoPay" />
            <img src="/bannerr3D/mastercard.png" alt="Mastercard" />
            <img className="payment-brand-secure" src="/bannerr3D/mastercard-securecode.png" alt="Mastercard SecureCode" />
          </div>
          <p className="payment-brand-source-links">Pôvodné vektorové podklady: <a href="/bannerr3D/visa-full-colour-rgb.eps" download>Visa</a>, <a href="/bannerr3D/visa_electron_2015.eps" download>Visa Electron</a>, <a href="/bannerr3D/verified_by_visa-full-colour.eps" download>Verified by Visa</a> a <a href="/bannerr3D/me_accpt_match_eps.eps" download>ďalší podklad Mastercard</a>.</p>
        </section>
        <footer className="landing-footer">
          <span>© {new Date().getFullYear()} Workena · Navrhnutá pre skutočnú prácu.</span>
          <nav aria-label="Právne a kontaktné informácie">
            <a href="#kontakt">Kontakt</a>
            <a href="#obchodne-podmienky">Obchodné podmienky</a>
            <a href="#ochrana-osobnych-udajov">Ochrana osobných údajov</a>
          </nav>
        </footer>
      </main>
    );
  }

  const renderEntryFormModal = () => showEntryForm && (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget && !busy) {
        setShowEntryForm(false);
        setEditingEntry(null);
        setPendingPhotos([]);
      }
    }}>
      <section className="panel detail-modal work-order-create-modal entry-form" role="dialog" aria-modal="true" aria-labelledby="entry-form-title">
        <div className="modal-heading">
          <div><span className="eyebrow">{editingEntry ? "ÚPRAVA ZÁZNAMU" : "NOVÝ ZÁZNAM"}</span><h2 id="entry-form-title">{editingEntry ? "Upraviť odpracovaný čas" : "Zapísať odpracovaný čas"}</h2><p>Údaje sú viditeľné iba členom firmy {activeMembership?.company.name}.</p></div>
          <button type="button" className="logout-button" aria-label="Zavrieť formulár" disabled={busy} onClick={() => { setShowEntryForm(false); setEditingEntry(null); setPendingPhotos([]); }}><X size={18} /></button>
        </div>
        <form className="form-stack" onSubmit={(event) => void saveEntry(event)}>
          <div className="form-grid">
            <label className="field"><span>Dátum a čas práce</span><input type="datetime-local" name="worked_at" defaultValue={dateTimeLocal(editingEntry?.worked_at)} required /></label>
            <label className="field"><span>Odpracované hodiny</span><input type="number" inputMode="decimal" name="hours" min="0.25" max="24" step="0.25" defaultValue={editingEntry?.hours ?? ""} placeholder="napr. 7,5" required /></label>
            <label className="field"><span>Druh práce</span><input name="work_type" minLength={2} maxLength={120} defaultValue={editingEntry?.work_type ?? ""} placeholder="napr. Montáž, servis…" required /></label>
            <label className="field"><span>Miesto / pracovisko</span><input name="workplace" minLength={2} maxLength={120} defaultValue={editingEntry?.workplace ?? ""} placeholder="napr. Bratislava — Ružinov" required /></label>
          </div>
          <label className="field"><span>Poznámka <small>voliteľné</small></span><textarea name="note" rows={4} maxLength={2000} defaultValue={editingEntry?.note ?? ""} placeholder="Doplňujúce informácie k práci…" /></label>
          <section className="entry-photo-picker">
            <div className="entry-photo-heading"><span className="photo-hint-icon"><Camera size={17} /></span><span><strong>Fotografie k záznamu</strong><small>JPG, PNG alebo WebP · max. 8 MB na fotografiu · najviac {MAX_PHOTOS}</small></span></div>
            <label className="button button-outline button-small entry-photo-button"><Plus size={15} /> Vybrať fotografie<input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={choosePhotos} disabled={busy} /></label>
            {pendingPhotos.length > 0 && <ul className="pending-photo-list">{pendingPhotos.map((photo, index) => <li key={`${photo.name}-${photo.size}-${index}`}><span><Camera size={14} />{photo.name}</span><button type="button" aria-label={`Odstrániť ${photo.name}`} onClick={() => setPendingPhotos((current) => current.filter((_, photoIndex) => photoIndex !== index))}><X size={15} /></button></li>)}</ul>}
          </section>
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="form-actions"><button type="button" className="button button-quiet" disabled={busy} onClick={() => { setShowEntryForm(false); setEditingEntry(null); setPendingPhotos([]); }}>Zrušiť</button><button className="button button-primary" disabled={busy}>{busy ? "Ukladám…" : editingEntry ? "Uložiť zmeny" : "Uložiť záznam"}</button></div>
        </form>
      </section>
    </div>
  );

  const renderAttendance = () => (
    <section className="content-page">
      <header className="dashboard-title-row">
        <div><span className="eyebrow">PRACOVNÝ ČAS</span><h1>Dochádzka</h1><p>Začiatok zmeny, prestávky a čistý odpracovaný čas.</p></div>
        <div className="attendance-title-actions">
          {isEmployeeUser && <button className="button button-outline" onClick={() => { setEditingEntry(null); setPendingPhotos([]); setError(""); setShowEntryForm(true); }}>
            <Plus size={15} /> Nový záznam
          </button>}
          <button className="button button-outline" onClick={() => { setShowAbsenceForm(true); setPendingAbsenceAttachment(null); setError(""); setNotice(""); }}>
            <Palmtree size={15} /> Nahlásiť neprítomnosť
          </button>
        </div>
      </header>
      {canManageAttendance && <section className="panel">
        <label className="field"><span>Zobraziť dochádzku zamestnanca</span>
          <select value={attendanceEmployeeFilter} onChange={(event) => setAttendanceEmployeeFilter(event.target.value)}>
            <option value="ALL">Všetci zamestnanci</option>
            {roster.filter((member) => member.role === "EMPLOYEE" || member.is_employee).map((member) => <option key={member.user_id} value={member.user_id}>{member.full_name || member.email}</option>)}
          </select>
        </label>
      </section>}
      {isEmployeeUser && <section className={`panel attendance-clock ${activeShift ? "attendance-clock-running" : ""}`}>
        <div className="attendance-clock-copy">
          <span className="eyebrow">PRACOVNÁ ZMENA</span>
          <h2>{!activeShift ? "Zatiaľ nemáte spustenú zmenu" : activeBreak ? "Práve máte prestávku" : "Pracovná zmena prebieha"}</h2>
          {activeShift && <p>Začiatok {timeLabel(activeShift.started_at)} · odpracované {durationLabel(attendanceDuration(
            activeShift,
            attendanceBreaks.filter((pause) => pause.shift_id === activeShift.id),
            attendanceNow,
          ))}</p>}
          {activeBreak && <p>Prestávka od {timeLabel(activeBreak.started_at)}</p>}
        </div>
        {!activeShift
          ? <button className="button button-primary" disabled={busy} onClick={() => void attendanceAction("start_attendance")}><Play size={16} /> Začať zmenu</button>
          : <div className="attendance-clock-actions">
            {activeBreak
              ? <button className="button button-outline" disabled={busy} onClick={() => void attendanceAction("end_attendance_break")}><Coffee size={16} /> Ukončiť prestávku</button>
              : <>
                <button className="button button-outline" disabled={busy} onClick={() => void attendanceAction("start_attendance_break")}><Coffee size={16} /> Začať prestávku</button>
                <button className="button button-danger" disabled={busy} onClick={requestEndAttendance}><Square size={15} /> Ukončiť zmenu</button>
              </>}
            <button type="button" className="button button-outline" onClick={() => startEditingAttendanceShift(activeShift)}><Pencil size={14} /> Opraviť čas zmeny</button>
          </div>}
        {activeShift && renderAttendanceShiftEditor(activeShift)}
      </section>}
      {isEmployeeUser && <p className="attendance-schedule-note">Prihlásenie zamestnanca zmenu automaticky spustí alebo obnoví. Odhlásenie ani zatvorenie aplikácie časovač nezastaví. Ak ste sa zabudli odhlásiť, cez „Opraviť čas zmeny“ nastavte správny čas ukončenia.</p>}
      {notice && <p className="invite-success" role="status">{notice}</p>}
      {error && !showAbsenceForm && <p className="form-error" role="alert">{error}</p>}
      <section className="records-section attendance-history">
        <div className="section-title-row">
          <div><h2><History size={17} /> Mesačný prehľad</h2><p>Súčet skutočne zaznamenaného času vrátane odpočítaných prestávok.</p></div>
          <div className="attendance-month-switch">
            <button className="employee-hours-toggle" aria-label="Predchádzajúci mesiac" onClick={() => {
              const previous = new Date(`${attendanceMonth}-01T12:00:00`);
              previous.setMonth(previous.getMonth() - 1);
              setAttendanceMonth(localDateKey(previous).slice(0, 7));
            }}><ArrowLeft size={16} /></button>
            <strong>{attendanceMonthLabel}</strong>
            <button className="employee-hours-toggle" aria-label="Nasledujúci mesiac" disabled={attendanceMonth >= localDateKey(new Date().toISOString()).slice(0, 7)} onClick={() => {
              const next = new Date(`${attendanceMonth}-01T12:00:00`);
              next.setMonth(next.getMonth() + 1);
              setAttendanceMonth(localDateKey(next).slice(0, 7));
            }}><ArrowRight size={16} /></button>
          </div>
        </div>
        <p className="attendance-schedule-note">Pracovný záznam sa automaticky prenesie ako zmena od zadaného času v dĺžke uvedených hodín, bez prestávky. Ak je v ten deň ručne meraná zmena, má prednosť, aby sa hodiny nedvojili.</p>
        {attendanceSummary.length === 0
          ? <div className="panel employee-hours-empty">Za tento mesiac zatiaľ nie je zaznamenaná dochádzka.</div>
          : <div className="panel employee-hours-list">{attendanceSummary.map(({ member, shifts, totalMilliseconds }) => {
            const expanded = expandedEmployeeId === member.id;
            const memberLabel = member.full_name || member.email;
            return <div className="employee-hours-item" key={member.id}>
              <div className="employee-hours-row history-employee-row">
                <span className="avatar">{initials(memberLabel)}</span>
                <span className="employee-hours-name"><strong>{memberLabel}</strong><small>{member.email}</small></span>
                {!member.active && <span className="former-employee-badge">Bývalý zamestnanec</span>}
                <span className="employee-hours-count">{shifts.length} zmien</span>
                <strong className="employee-hours-total">{durationLabel(totalMilliseconds)}</strong>
                <button className="employee-hours-toggle" aria-label={`${expanded ? "Skryť" : "Zobraziť"} dochádzku: ${memberLabel}`} aria-expanded={expanded} onClick={() => setExpandedEmployeeId(expanded ? null : member.id)}>
                  {expanded ? <ChevronUp size={17} /> : <ChevronDown size={17} />}
                </button>
              </div>
              {expanded && <div className="employee-hours-details attendance-details">
                {shifts.length === 0
                  ? <p className="employee-hours-no-entries">Bez dochádzky za tento mesiac.</p>
                  : [...shifts].sort((a, b) => b.started_at.localeCompare(a.started_at)).map((shift) => {
                    const shiftBreaks = attendanceBreaks.filter((pause) => pause.shift_id === shift.id);
                    const runningBreak = shiftBreaks.find((pause) => pause.ended_at === null);
                    const sourceEntry = shift.source_work_entry_id ? entries.find((entry) => entry.id === shift.source_work_entry_id) : undefined;
                    const canEditSourceEntry = !!sourceEntry && (canManageAttendance || sourceEntry.user_id === session?.user.id);
                    const canDeleteSourceEntry = !!sourceEntry && (canManageAttendance || (sourceEntry.user_id === session?.user.id && sourceEntry.status === "PENDING"));
                    return <section className="employee-day attendance-day" key={shift.id}>
                      <div className="employee-day-heading">
                        <strong>{dateLabel(shift.started_at)}</strong>
                        <span>{durationLabel(attendanceDuration(shift, shiftBreaks, attendanceNow))}</span>
                      </div>
                      <div className="attendance-shift-line">
                        <span>{timeLabel(shift.started_at)} – {shift.ended_at ? timeLabel(shift.ended_at) : "prebieha"}</span>
                        {shift.source_work_entry_id
                          ? <span className="status-pill status-approved">Zo záznamu práce</span>
                          : !shift.ended_at && <span className="status-pill status-pending">{runningBreak ? "Prestávka" : "Prebieha"}</span>}
                        {shift.note && <small className="attendance-shift-note">{shift.note}</small>}
                        {!shift.source_work_entry_id && (canManageAttendance || shift.user_id === session?.user.id) && shift.id !== activeShift?.id && <button
                          className="button button-outline button-small"
                          onClick={() => startEditingAttendanceShift(shift)}
                        ><Pencil size={13} /> Upraviť</button>}
                        {!shift.source_work_entry_id && (canManageAttendance || shift.user_id === session?.user.id) && <button
                          className="button button-outline button-small"
                          disabled={busy}
                          onClick={() => void deleteAttendanceShift(shift.id)}
                        ><Trash2 size={13} /> Vymazať</button>}
                        {canEditSourceEntry && <button
                          className="button button-outline button-small"
                          onClick={() => { setEditingEntry(sourceEntry ?? null); setPendingPhotos([]); setShowEntryForm(true); setError(""); }}
                        ><Pencil size={13} /> Upraviť</button>}
                        {canDeleteSourceEntry && <button
                          className="button button-outline button-small"
                          disabled={busy}
                          onClick={() => sourceEntry && void removeEntry(sourceEntry)}
                        ><Trash2 size={13} /> Vymazať</button>}
                      </div>
                      {shift.id !== activeShift?.id && renderAttendanceShiftEditor(shift)}
                      {shiftBreaks.map((pause) => <div className="attendance-break-line" key={pause.id}>
                        <Coffee size={13} /><span>Prestávka {timeLabel(pause.started_at)} – {pause.ended_at ? timeLabel(pause.ended_at) : "prebieha"}</span>
                      </div>)}
                    </section>;
                  })}
              </div>}
            </div>;
          })}</div>}
      </section>
      {showAbsenceForm && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) setShowAbsenceForm(false);
      }}>
        <section className="panel detail-modal work-order-create-modal" role="dialog" aria-modal="true" aria-labelledby="absence-form-title">
          <div className="modal-heading">
            <div><span className="eyebrow">DOCHÁDZKA</span><h2 id="absence-form-title">Nahlásiť neprítomnosť</h2><p>Dovolenka, home office alebo iná neprítomnosť čaká na schválenie vedením.</p></div>
            <button type="button" className="logout-button" aria-label="Zavrieť formulár" disabled={busy} onClick={() => setShowAbsenceForm(false)}><X size={18} /></button>
          </div>
          <form className="form-stack" onSubmit={(event) => void createAbsenceRequest(event)}>
            <div className="form-grid">
              <label className="field"><span>Typ neprítomnosti</span><select name="type" value={absenceType} onChange={(event) => setAbsenceType(event.target.value as AbsenceType)} required>
                {(Object.keys(ABSENCE_TYPE_LABELS) as AbsenceType[]).map((type) => <option key={type} value={type}>{ABSENCE_TYPE_LABELS[type]}</option>)}
              </select></label>
              <label className="field"><span>Od</span><input type="date" name="start_date" required /></label>
              <label className="field"><span>Do</span><input type="date" name="end_date" required /></label>
              <label className="permission-toggle"><input type="checkbox" checked={absenceTimeLimited} onChange={(event) => setAbsenceTimeLimited(event.target.checked)} /> Len v konkrétnom čase</label>
              {absenceTimeLimited && <>
                <label className="field"><span>Čas od</span><input type="time" name="start_time" required /></label>
                <label className="field"><span>Čas do</span><input type="time" name="end_time" required /></label>
                <p className="muted">Časovo obmedzená neprítomnosť platí pre jeden deň. Zadajte rovnaký dátum v poliach Od a Do.</p>
              </>}
            </div>
            <label className="field"><span>Poznámka {absenceType === "OTHER" ? <small>povinné pri type „Iné“</small> : <small>voliteľné</small>}</span><textarea name="note" rows={2} maxLength={1000} placeholder="Doplňujúca informácia…" required={absenceType === "OTHER"} /></label>
            <label className="field"><span>Príloha <small>voliteľné, napr. potvrdenie od lekára</small></span><input type="file" accept="image/*,application/pdf" onChange={(event) => setPendingAbsenceAttachment(event.target.files?.[0] ?? null)} disabled={busy} /></label>
            {pendingAbsenceAttachment && <p className="muted">Vybraná príloha: {pendingAbsenceAttachment.name}</p>}
            {error && <p className="form-error" role="alert">{error}</p>}
            <div className="form-actions">
              <button type="button" className="button button-quiet" disabled={busy} onClick={() => setShowAbsenceForm(false)}>Zrušiť</button>
              <button className="button button-primary" disabled={busy}><Plus size={15} />{busy ? "Odosielam…" : "Odoslať žiadosť"}</button>
            </div>
          </form>
        </section>
      </div>}
      <section className="records-section">
        <div className="section-title-row"><div><h2><ClipboardList size={17} /> Neprítomnosti</h2><p>{canManageAttendance ? "Žiadosti celého tímu." : "Vaše žiadosti o neprítomnosť."}</p></div><span className="count-pill">{(canManageAttendance ? absenceRequests : absenceRequests.filter((request) => request.user_id === session?.user.id)).length} žiadostí</span></div>
        {(() => {
          const visibleAbsences = (canManageAttendance ? absenceRequests : absenceRequests.filter((request) => request.user_id === session?.user.id))
            .slice()
            .sort((a, b) => (a.status === "PENDING") === (b.status === "PENDING") ? b.start_date.localeCompare(a.start_date) : a.status === "PENDING" ? -1 : 1);
          if (visibleAbsences.length === 0) {
            return <div className="panel empty-state"><span className="soft-icon"><Palmtree size={19} /></span><strong>Zatiaľ žiadne žiadosti o neprítomnosť</strong><p>{canManageAttendance ? "Keď niekto nahlási neprítomnosť, zobrazí sa tu." : "Nahláste dovolenku, home office alebo inú neprítomnosť vyššie."}</p></div>;
          }
          return <div className="work-order-list">{visibleAbsences.map((request) => {
            const member = roster.find((person) => person.user_id === request.user_id);
            const AbsenceIcon = ABSENCE_TYPE_ICONS[request.type];
            return <article className="panel work-order-card" id={`absence-${request.id}`} key={request.id}>
              <div className="work-order-heading">
                <div><span className="eyebrow">NEPRÍTOMNOSŤ</span><h2><AbsenceIcon size={16} /> {ABSENCE_TYPE_LABELS[request.type]}</h2></div>
                <span className={`status-pill status-${request.status.toLowerCase()}`}>{absenceStatusName(request.status)}</span>
              </div>
              <div className="work-order-meta">
                {canManageAttendance && <span><Users size={14} />{member?.full_name || member?.email || "Bývalý zamestnanec"}</span>}
                <span><Clock3 size={14} />{dateLabel(`${request.start_date}T12:00:00`)} – {dateLabel(`${request.end_date}T12:00:00`)}{request.start_time && request.end_time ? ` · ${request.start_time.slice(0, 5)} – ${request.end_time.slice(0, 5)}` : " · celý deň"}</span>
              </div>
              {request.note && <p className="work-order-description">{request.note}</p>}
              {request.review_note && <p className="work-order-description"><b>Poznámka vedenia:</b> {request.review_note}</p>}
              {request.attachment_path && <button type="button" className="button button-outline button-small" onClick={() => void openAbsenceAttachment(request.attachment_path!)}><Paperclip size={13} /> {request.attachment_file_name || "Príloha"}</button>}
              {canManageAttendance && request.status === "PENDING" && <div className="absence-actions">
                <button className="button button-primary button-small" disabled={busy} onClick={() => void reviewAbsenceRequest(request.id, "APPROVED")}>Schváliť</button>
                <button className="button button-outline button-small" disabled={busy} onClick={() => void reviewAbsenceRequest(request.id, "REJECTED")}>Zamietnuť</button>
              </div>}
              {!canManageAttendance && request.status === "PENDING" && <div className="absence-actions">
                <button className="button button-outline button-small" disabled={busy} onClick={() => void cancelAbsenceRequest(request.id)}>Zrušiť žiadosť</button>
              </div>}
            </article>;
          })}</div>;
        })()}
      </section>
    </section>
  );

  const renderCustomers = () => {
    const salespeople = roster.filter((member) => member.active && member.is_salesperson);
    const canEditCustomers = isCompanyOwner || activeMembership?.is_salesperson === true;
    const bulkEmail = getCustomerBulkEmail(visibleCustomers);
    const canSendBulkEmail = customerStatusFilter === "NO_RESPONSE" || customerStatusFilter === "APPROVED";
    const customerOverview = customers.filter((customer) =>
      canViewAllCustomers ? customerOwnerId === "ALL" || customer.salesperson_id === customerOwnerId : customer.salesperson_id === session?.user.id
    );
    const customerResponseCounts = {
      approved: customerOverview.filter((customer) => customer.status === "APPROVED").length,
      rejected: customerOverview.filter((customer) => customer.status === "REJECTED").length,
      noResponse: customerOverview.filter((customer) => customer.status === "NO_RESPONSE").length,
    };
    const customerOverviewTotal = customerOverview.length;
    const approvedAngle = customerOverviewTotal ? customerResponseCounts.approved / customerOverviewTotal * 360 : 0;
    const rejectedAngle = customerOverviewTotal ? customerResponseCounts.rejected / customerOverviewTotal * 360 : 0;
    let customerPieStart = -90;
    const customerPieSegments = [
      { key: "approved", angle: approvedAngle, color: "var(--customer-approved)", depthColor: "var(--customer-approved-depth)" },
      { key: "rejected", angle: rejectedAngle, color: "var(--customer-rejected)", depthColor: "var(--customer-rejected-depth)" },
      { key: "no-response", angle: customerOverviewTotal ? customerResponseCounts.noResponse / customerOverviewTotal * 360 : 0, color: "var(--customer-no-response)", depthColor: "var(--customer-no-response-depth)" },
    ].map((segment) => {
      const startAngle = customerPieStart;
      customerPieStart += segment.angle;
      return { ...segment, startAngle, endAngle: customerPieStart, path: describeCustomerPieSlice(startAngle, customerPieStart), offset: getCustomerPieOffset(startAngle, customerPieStart) };
    });
    const approvedConnector = getCustomerPieConnectorPoint(approvedAngle ? -90 : -90, approvedAngle ? -90 + approvedAngle : -90);
    const rejectedConnector = getCustomerPieConnectorPoint(-90 + approvedAngle, -90 + approvedAngle + rejectedAngle);
    const noResponseConnector = getCustomerPieConnectorPoint(-90 + approvedAngle + rejectedAngle, 270);
    return (
      <section className="content-page">
        <header className="dashboard-title-row">
          <div><span className="eyebrow">OBCHODNÁ EVIDENCIA</span><h1>Zákazníci</h1><p>Každý obchodník spravuje svoju databázu zákazníkov.</p></div>
          <div className="customer-export-actions">
            {activeMembership?.is_salesperson && <button className="button button-outline button-small" onClick={() => setShowCustomerSheetsModal(true)}><FileSpreadsheet size={14} /> Google Tabuľky</button>}
            {canEditCustomers && <button className="button button-primary button-small" onClick={() => { setEditingCustomer(null); setError(""); setNotice(""); setShowCustomerForm(true); }}><Plus size={14} /> Nový zákazník</button>}
            <button className="button button-outline button-small" onClick={downloadCustomersCsv}><Download size={14} /> Excel (CSV)</button>
            <button className="button button-outline button-small" onClick={printCustomers}><Printer size={14} /> Exportovať PDF</button>
          </div>
        </header>
        {customerResponseChartVisible && <section className="panel customer-response-overview">
          <div className="customer-response-toolbar"><span className="count-pill">{customerOverviewTotal} zákazníkov</span><button type="button" className="button button-quiet button-small" onClick={() => setCustomerResponseChartVisible(false)}>Skryť graf</button></div>
          <div className="customer-response-content">
            <div className="customer-response-stage">
              <svg className="customer-response-connectors" viewBox="0 0 430 220" preserveAspectRatio="none" aria-hidden="true">
                <defs>
                  <marker id="customer-arrow-approved" markerWidth="12" markerHeight="12" refX="10" refY="6" orient="auto" markerUnits="userSpaceOnUse"><path d="M 0 0 L 12 6 L 0 12 z" fill="var(--customer-approved-depth)" /></marker>
                  <marker id="customer-arrow-rejected" markerWidth="12" markerHeight="12" refX="10" refY="6" orient="auto" markerUnits="userSpaceOnUse"><path d="M 0 0 L 12 6 L 0 12 z" fill="var(--customer-rejected-depth)" /></marker>
                  <marker id="customer-arrow-no-response" markerWidth="12" markerHeight="12" refX="10" refY="6" orient="auto" markerUnits="userSpaceOnUse"><path d="M 0 0 L 12 6 L 0 12 z" fill="var(--customer-no-response-depth)" /></marker>
                </defs>
                <path d={`M 322 48 C 300 48, 285 58, ${approvedConnector.x} ${approvedConnector.y}`} stroke="var(--customer-approved-depth)" markerEnd="url(#customer-arrow-approved)" />
                <path d={`M 215 190 C 215 175, 215 160, ${rejectedConnector.x} ${rejectedConnector.y}`} stroke="var(--customer-rejected-depth)" markerEnd="url(#customer-arrow-rejected)" />
                <path d={`M 108 48 C 132 48, 148 58, ${noResponseConnector.x} ${noResponseConnector.y}`} stroke="var(--customer-no-response-depth)" markerEnd="url(#customer-arrow-no-response)" />
              </svg>
              <div className="customer-response-chart" role="img" aria-label={`Schválené: ${customerResponseCounts.approved}, zamietnuté: ${customerResponseCounts.rejected}, bez odpovede: ${customerResponseCounts.noResponse}`}>
                <svg className="customer-response-pie" viewBox="0 0 200 150" aria-hidden="true">
                  {customerOverviewTotal ? customerPieSegments.filter((segment) => segment.angle > 0).map((segment) => (
                    <g key={segment.key} transform={`translate(${segment.offset.x} ${segment.offset.y})`}>
                      <path d={segment.path} transform="translate(0 11)" fill={segment.depthColor} />
                      <path d={segment.path} fill={segment.color} />
                    </g>
                  )) : <circle cx="100" cy="68" r="62" fill="#dce8dd" />}
                </svg>
                <div className="customer-response-chart-hole"><strong>{customerOverviewTotal}</strong><span>celkom</span></div>
              </div>
              <div className="customer-response-callout customer-response-callout-approved"><i className="customer-response-dot customer-response-approved" /><span>Schválené <strong>{customerResponseCounts.approved}</strong></span></div>
              <div className="customer-response-callout customer-response-callout-rejected"><i className="customer-response-dot customer-response-rejected" /><span>Zamietnuté <strong>{customerResponseCounts.rejected}</strong></span></div>
              <div className="customer-response-callout customer-response-callout-no-response"><i className="customer-response-dot customer-response-no-response" /><span>Bez odpovede <strong>{customerResponseCounts.noResponse}</strong></span></div>
            </div>
          </div>
        </section>}
        {!customerResponseChartVisible && <button type="button" className="button button-outline button-small customer-response-show" onClick={() => setCustomerResponseChartVisible(true)}>Zobraziť graf odpovedí</button>}
        <section className="panel customer-toolbar">
          <label className="field customer-search"><span>Vyhľadávanie</span><span className="search-input"><Search size={16} /><input type="search" value={customerSearch} onChange={(event) => setCustomerSearch(event.target.value)} placeholder="Meno, lokalita, produkt alebo kontakt" /></span></label>
          <label className="field"><span>Usporiadať podľa</span><select value={customerSort} onChange={(event) => setCustomerSort(event.target.value as "DEFAULT" | "RESPONSE")}><option value="DEFAULT">Pôvodné poradie</option><option value="RESPONSE">Odpovede zákazníkov</option></select></label>
          <label className="field"><span>Stav odpovede</span><select value={customerStatusFilter} onChange={(event) => setCustomerStatusFilter(event.target.value as "ALL" | CustomerStatus)}><option value="ALL">Všetky stavy</option><option value="NO_RESPONSE">Bez odpovede</option><option value="APPROVED">Schválené</option><option value="REJECTED">Zamietnuté</option></select></label>
          {canViewAllCustomers && <label className="field"><span>Obchodník</span><select value={customerOwnerId} onChange={(event) => setCustomerOwnerId(event.target.value)}><option value="ALL">Všetci obchodníci</option>{salespeople.map((member) => <option key={member.user_id} value={member.user_id}>{member.full_name || member.email}</option>)}</select></label>}
          <label className="field"><span>Dátum zákazníka od</span><input type="date" value={customerDateFrom} onChange={(event) => setCustomerDateFrom(event.target.value)} /></label>
          <label className="field"><span>Dátum zákazníka do</span><input type="date" value={customerDateTo} onChange={(event) => setCustomerDateTo(event.target.value)} /></label>
        </section>
        {customerDateFrom && customerDateTo && customerDateFrom > customerDateTo && <p className="form-error" role="alert">Dátum od musí byť skorší alebo rovnaký ako dátum do.</p>}
        <div className="customer-bulk-email">
          {canSendBulkEmail && bulkEmail.url
            ? <a className="button button-outline button-small" href={bulkEmail.url} target="_blank" rel="noopener noreferrer"><Mail size={14} /> Hromadný e-mail cez Gmail</a>
            : <button type="button" className="button button-outline button-small" disabled><Mail size={14} /> Hromadný e-mail cez Gmail</button>}
          <span>{!canSendBulkEmail
            ? "Vyberte stav Bez odpovede alebo Schválené."
            : bulkEmail.count
              ? `${bulkEmail.count} e-mailových adries v skrytej kópii.${bulkEmail.missing ? ` Zákazníci bez e-mailu: ${bulkEmail.missing}.` : ""}`
              : "Vo vybraných zákazníkoch nie sú žiadne e-mailové adresy."}</span>
        </div>
        {activeMembership?.is_salesperson && showCustomerSheetsModal && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget && !googleSheetsBusy) setShowCustomerSheetsModal(false);
        }}>
        <section className="panel customer-sheets-panel customer-sheets-modal" role="dialog" aria-modal="true" aria-labelledby="customer-sheets-title">
          <div className="customer-sheets-heading">
            <div><span className="eyebrow">GOOGLE TABUĽKY</span><h2 id="customer-sheets-title"><FileSpreadsheet size={18} /> Synchronizácia zákazníkov</h2>
              <p>{googleSheetsConnection?.connected
                ? `Tabuľka je prepojená${googleSheetsConnection.lastSyncAt ? ` · naposledy synchronizovaná ${new Intl.DateTimeFormat("sk-SK", { dateStyle: "medium", timeStyle: "short" }).format(new Date(googleSheetsConnection.lastSyncAt))}` : ""}. Noví zákazníci a vymazania z Workeny sa synchronizujú automaticky; úpravy a zmeny v tabuľke synchronizujte ručne.`
                : "Prepojte svoju tabuľku. Synchronizácia zmien aj vymazaní sa spúšťa ručne."}</p>
            </div>
            <div className="calendar-google-actions">
              {googleSheetsConnection?.connected && <button className="button button-outline button-small" disabled={googleSheetsBusy} onClick={() => void syncGoogleSheetsCustomers()}><RefreshCw size={13} /> {googleSheetsBusy ? "Synchronizujem…" : "Synchronizovať"}</button>}
              {googleSheetsConnection?.configured && <button className="button button-quiet button-small" disabled={googleSheetsBusy} onClick={() => void disconnectGoogleSheets()}>Odpojiť</button>}
              <button type="button" className="logout-button" aria-label="Zavrieť nastavenia Google Tabuliek" disabled={googleSheetsBusy} onClick={() => setShowCustomerSheetsModal(false)}><X size={18} /></button>
            </div>
          </div>
          {googleSheetsError && <p className="form-error" role="alert">{googleSheetsError}</p>}
          {googleSheetsMessage && <p className="invite-success" role="status">{googleSheetsMessage}</p>}
          <details className="customer-sheets-guide" open={!googleSheetsConnection?.connected}>
            <summary>Návod na prepojenie Google Tabuľky</summary>
            <ol>
              <li>Otvorte svoju existujúcu Google Tabuľku a kliknite na <strong>Rozšírenia → Apps Script</strong>.</li>
              <li>Nižšie kliknite na <strong>Vytvoriť bezpečný kľúč a skript</strong>, skopírujte skript, vložte ho do editora a uložte. Ak ste už skript vložili, nahraďte celý starý kód novým.</li>
              <li>Spustite <code>setupWorkena</code> a povoľte prístup. Skript vyberie hárok s hlavičkami a zákazníckymi riadkami (aj keď existuje prázdny hárok „Workena“); vaše údaje nemaže ani nepresúva. Potom zvoľte <strong>Nasadiť → Nové nasadenie → Webová aplikácia</strong>: „Spúšťať ako: Ja“, „Kto má prístup: Všetci (Anyone)“. Kliknite <strong>Nasadiť</strong> a povoľte prístup.</li>
              <li>Skopírujte <strong>URL webovej aplikácie</strong> (končí na <code>/exec</code>), vložte ju nižšie a kliknite na <strong>Prepojiť tabuľku</strong>. Potom už stačí kliknúť na <strong>Synchronizovať</strong>.</li>
            </ol>
            <p className="muted">Ak ste webovú aplikáciu už nasadili, otvorte <strong>Nasadiť → Spravovať nasadenia → Upraviť</strong> (ceruzka), nastavte prístup na <strong>Všetci (Anyone)</strong>, zvoľte <strong>Nová verzia</strong> a znova kliknite na <strong>Nasadiť</strong>. Bez tohto nastavenia Google vráti chybu 401. Ak možnosť „Všetci (Anyone)“ chýba, musí ju povoliť správca Google Workspace.</p>
            <p className="muted">Existujúce stĺpce „Dátum“, „Meno“, „Lokalita“, „Odkiaľ prišiel dopyt“, „Produkty“, dátum CP, kontakty, „Cca bez DPH“ a zaškrtávacie polia stavov sa rozpoznajú. Ak niektoré stĺpce chýbajú, skript ich pridá prázdne; ich bunky nemusíte vypĺňať. Pomocné ID stĺpce pridá skript a skryje ich. „Poznámky“ zostanú v tabuľke zachované, ale nezobrazia sa vo Workene.</p>
            <p className="muted">Formát dátumov nemusíte meniť. Rozpoznávajú sa dátumy Google Tabuliek aj zápisy RRRR-MM-DD, D.M.RRRR, D/M/RRRR a M/RR (napríklad „5/26“ sa číta ako máj 2026).</p>
            <p className="muted">Prázdne bunky sa pri synchronizácii považujú za „bez zmeny“, okrem ceny: prázdna cena alebo hodnota „--“ sa vo Workene uloží ako „bez ceny“. Ak chcete odstrániť zákazníka, vymažte celý riadok v tabuľke.</p>
            <p className="muted">Každý obchodník pripája svoju tabuľku a synchronizujú sa iba jeho zákazníci. Nových zákazníkov a vymazania vo Workene prenášame automaticky; ostatné zmeny synchronizujte tlačidlom. Zákazníka v tabuľke vymažte odstránením celého riadka, nie vymazaním jeho buniek, a potom spustite synchronizáciu. Skryté stĺpce s ID a časom úpravy aj skrytý pomocný hárok ponechajte zachované.</p>
            <div className="customer-sheets-setup">
              <button className="button button-outline button-small" disabled={googleSheetsBusy} onClick={() => void createGoogleSheetsScript()}>
                <Copy size={13} /> {googleSheetsConnection?.configured ? "Vytvoriť nový kľúč a skript" : "Vytvoriť bezpečný kľúč a skript"}
              </button>
              {googleSheetsSecret && <>
                <label className="field"><span>Skript s vaším jedinečným kľúčom</span><textarea className="customer-sheets-script" readOnly value={GOOGLE_SHEETS_APPS_SCRIPT.replace("__WORKENA_SHARED_SECRET__", googleSheetsSecret)} /></label>
                <button className="button button-outline button-small" onClick={() => void copyGoogleSheetsScript()}><Copy size={13} /> Skopírovať celý skript</button>
              </>}
              <form className="customer-sheets-url" onSubmit={(event) => void configureGoogleSheets(event)}>
                <label className="field"><span>URL nasadenej webovej aplikácie</span><input type="url" value={googleSheetsWebAppUrl} onChange={(event) => setGoogleSheetsWebAppUrl(event.target.value)} placeholder="https://script.google.com/macros/s/…/exec" required /></label>
                <button className="button button-primary button-small" disabled={googleSheetsBusy || !googleSheetsConnection?.configured}>{googleSheetsBusy ? "Overujem…" : "Prepojiť tabuľku"}</button>
              </form>
            </div>
          </details>
        </section>
        </div>}
        {notice && <p className="invite-success" role="status">{notice}</p>}
        {showCustomerForm && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget && !busy) {
            setShowCustomerForm(false);
            setEditingCustomer(null);
          }
        }}>
        <section className="panel detail-modal work-order-create-modal" role="dialog" aria-modal="true" aria-labelledby="customer-form-title">
          <div className="modal-heading"><div><span className="eyebrow">ZÁKAZNÍCI</span><h2 id="customer-form-title">{editingCustomer ? "Upraviť zákazníka" : "Pridať zákazníka"}</h2><p>Kontaktné a obchodné údaje sú viditeľné iba pridelenému obchodníkovi a vedeniu.</p></div><button type="button" className="logout-button" aria-label="Zavrieť formulár" disabled={busy} onClick={() => { setShowCustomerForm(false); setEditingCustomer(null); }}><X size={18} /></button></div>
          <form key={editingCustomer?.id ?? "new-customer"} className="form-stack" onSubmit={(event) => void saveCustomer(event)}>
            <div className="form-grid">
              <label className="field"><span>Dátum</span><input type="date" name="customer_date" defaultValue={editingCustomer?.customer_date ?? localDateKey(new Date())} required /></label>
              <label className="field"><span>Meno</span><input name="full_name" defaultValue={editingCustomer?.full_name ?? ""} minLength={2} maxLength={160} required /></label>
              <label className="field"><span>Lokalita</span><input name="location" defaultValue={editingCustomer?.location ?? ""} minLength={2} maxLength={250} required /></label>
              <label className="field"><span>Odkiaľ prišiel dopyt</span><input name="lead_source" defaultValue={editingCustomer?.lead_source ?? ""} maxLength={160} placeholder="Odporúčanie, web, reklama…" required /></label>
              <label className="field"><span>Produkt</span><input name="product" defaultValue={editingCustomer?.product ?? ""} maxLength={200} required /></label>
              <label className="field"><span>CP poslaná dňa <small>voliteľné</small></span><input type="date" name="quote_sent_date" defaultValue={editingCustomer?.quote_sent_date ?? ""} /></label>
              <label className="field"><span>Kontaktné údaje</span><input name="contact_details" defaultValue={editingCustomer?.contact_details ?? ""} maxLength={400} placeholder="Telefón, e-mail…" required /></label>
              <label className="field"><span>Približná cena (€) <small>voliteľné</small></span><input type="number" inputMode="decimal" name="estimated_price" min="0" step="0.01" defaultValue={editingCustomer?.estimated_price ?? ""} /></label>
              <label className="field"><span>Stav</span><select name="status" defaultValue={editingCustomer?.status ?? "NO_RESPONSE"}><option value="APPROVED">Schválená</option><option value="REJECTED">Zamietnutá</option><option value="NO_RESPONSE">Bez odpovede</option></select></label>
              {isCompanyOwner && <label className="field"><span>Obchodník</span><select name="salesperson_id" defaultValue={editingCustomer?.salesperson_id ?? (activeMembership?.is_salesperson ? session?.user.id : salespeople[0]?.user_id)} required>{salespeople.map((member) => <option key={member.user_id} value={member.user_id}>{member.full_name || member.email}</option>)}</select></label>}
            </div>
            {error && <p className="form-error" role="alert">{error}</p>}
            <div className="form-actions">
              <button type="button" className="button button-quiet" disabled={busy} onClick={() => { setShowCustomerForm(false); setEditingCustomer(null); }}>Zrušiť</button>
              <button className="button button-primary" disabled={busy || salespeople.length === 0}>{busy ? "Ukladám…" : editingCustomer ? "Uložiť zmeny" : "Pridať zákazníka"}</button>
            </div>
            {salespeople.length === 0 && <p className="muted">Najskôr v časti Tím udeľte aspoň jednému členovi právo Obchodník.</p>}
          </form>
        </section></div>}
        <section className="records-section">
          <div className="section-title-row"><div><h2><Users size={17} /> Databáza zákazníkov</h2><p>{visibleCustomers.length} záznamov{visibleCustomers.length > 0 && <span className="customer-table-scroll-hint"> · Potiahnite tabuľku myšou do strán</span>}</p></div></div>
          {visibleCustomers.length === 0
            ? <div className="panel empty-state"><span className="soft-icon"><Users size={19} /></span><strong>Žiadni zákazníci</strong><p>Pridajte prvý záznam alebo upravte filter vyhľadávania.</p></div>
            : <div
              className="panel customer-table-wrap"
              role="region"
              aria-label="Zoznam zákazníkov; podržte tlačidlo myši a potiahnite do strany na zobrazenie ďalších stĺpcov"
              tabIndex={0}
              onPointerDown={(event) => {
                if (event.pointerType !== "mouse" || event.button !== 0 || !(event.target instanceof Element)) return;
                if (!event.target.closest("td, th") || event.target.closest("a, button, input, select, textarea")) return;
                customerTableDragRef.current = {
                  pointerId: event.pointerId,
                  startX: event.clientX,
                  scrollLeft: event.currentTarget.scrollLeft,
                  moved: false,
                };
                event.currentTarget.setPointerCapture(event.pointerId);
              }}
              onPointerMove={(event) => {
                const drag = customerTableDragRef.current;
                if (!drag || drag.pointerId !== event.pointerId) return;
                const delta = event.clientX - drag.startX;
                if (Math.abs(delta) < 4 && !drag.moved) return;
                drag.moved = true;
                event.currentTarget.scrollLeft = drag.scrollLeft - delta;
                event.preventDefault();
              }}
              onPointerUp={(event) => {
                if (customerTableDragRef.current?.pointerId !== event.pointerId) return;
                customerTableDragRef.current = null;
                if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
              }}
              onPointerCancel={() => { customerTableDragRef.current = null; }}
              onLostPointerCapture={() => { customerTableDragRef.current = null; }}
            ><table className="customer-table">
              <thead><tr><th>Dátum</th><th>Meno</th><th>Lokalita</th><th>Dopyt</th><th>Produkt</th><th>CP poslaná</th><th>Kontakt</th><th>Približná cena</th><th>Stav</th>{canViewAllCustomers && <th>Obchodník</th>}<th>Akcie</th></tr></thead>
              <tbody>{visibleCustomers.map((customer) => {
                const salesperson = roster.find((member) => member.user_id === customer.salesperson_id);
                const canEditCustomer = isCompanyOwner || (activeMembership?.is_salesperson === true && customer.salesperson_id === session?.user.id);
                const contacts = getCustomerContacts(customer.contact_details);
                const linkedOrders = workOrders.filter((order) => order.customer_id === customer.id);
                const measuredOrder = linkedOrders.find((order) => workOrderMeasurementIds.includes(order.id));
                const hasCustomerMeasurement = measurementCustomerIds.includes(customer.id);
                return <tr key={customer.id}>
                  <td>{dateLabel(`${customer.customer_date}T12:00:00`)}</td><td><strong>{customer.full_name}</strong></td><td>{customer.location}</td><td>{customer.lead_source}</td><td>{customer.product}</td><td>{customer.quote_sent_date ? dateLabel(`${customer.quote_sent_date}T12:00:00`) : "—"}</td>
                  <td><span>{customer.contact_details}</span>{(contacts.emails.length > 0 || contacts.phones.length > 0) && <div className="customer-contact-actions">
                    {contacts.emails.map((email) => <a key={email} className="button button-outline button-small" href={`https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(email)}`} target="_blank" rel="noopener noreferrer" aria-label={`Poslať e-mail na ${email} cez Gmail`}><Mail size={13} /> Poslať e-mail{contacts.emails.length > 1 ? ` (${email})` : ""}</a>)}
                    {contacts.phones.map((phone) => <a key={phone} className="button button-outline button-small" href={`tel:${phone}`} aria-label={`Zavolať na ${phone}`}><Phone size={13} /> Zavolať{contacts.phones.length > 1 ? ` (${phone})` : ""}</a>)}
                  </div>}</td><td>{customer.estimated_price === null ? "Bez ceny" : `${hoursLabel(Number(customer.estimated_price))} €`}</td>
                  <td><select aria-label={`Stav zákazníka ${customer.full_name}`} value={customer.status} disabled={busy || !canEditCustomer} onChange={(event) => void changeCustomerStatus(customer, event.target.value as CustomerStatus)}><option value="APPROVED">Schválená</option><option value="REJECTED">Zamietnutá</option><option value="NO_RESPONSE">Bez odpovede</option></select><small className={`customer-status customer-status-${customer.status.toLowerCase()}`}>{customerStatusName(customer.status)}</small></td>
                  {canViewAllCustomers && <td>{salesperson?.full_name || salesperson?.email || "—"}</td>}
                  <td><div className="customer-row-actions">
                    {linkedOrders.map((order) => <button
                      key={`order-${order.id}`}
                      type="button"
                      className="button button-outline button-small"
                      onClick={() => {
                        setWorkOrderTab("ALL");
                        setExpandedWorkOrderId(order.id);
                        setWorkOrderPopupId(order.id);
                        setPage("workOrders");
                        setError("");
                        setNotice("");
                      }}
                    ><ClipboardList size={13} /> Zákazka: {order.title}</button>)}
                    {(measuredOrder || hasCustomerMeasurement) && <button
                      type="button"
                      className="button button-outline button-small"
                      onClick={() => {
                        setError("");
                        setNotice("");
                        setPendingMeasurementPhotos([]);
                        setMeasurementSavedRecordId(null);
                        setEditingMeasurement(null);
                        setMeasurementWindowIndexes([0]);
                        setMeasurementSpaceModes({ 0: "dimensions" });
                        setSelectedMeasurementOrderId(measuredOrder?.id ?? null);
                        setSelectedMeasurementCustomerId(measuredOrder ? null : customer.id);
                        setPage("measurements");
                      }}
                    ><Ruler size={13} /> Zameranie</button>}
                    {canEditCustomer && <><button className="button button-outline button-small" onClick={() => { setEditingCustomer(customer); setError(""); setNotice(""); setShowCustomerForm(true); }}><Pencil size={13} /> Upraviť</button><button className="button button-danger button-small" disabled={busy} onClick={() => void deleteCustomer(customer)}><Trash2 size={13} /> Vymazať</button></>}
                  </div></td>
                </tr>;
              })}</tbody>
            </table></div>}
        </section>
      </section>
    );
  };

  const renderWorkOrders = () => {
    const isMeasurementsPage = page === "measurements";
    const employees = roster.filter((member) => member.active && (member.role === "EMPLOYEE" || member.is_employee));
    const measurementOrders = workOrders.filter((order) => order.status !== "DONE" && (canViewCompanyWorkOrders || (order.assignees ?? []).some(
      (assignment) => assignment.user_id === session?.user.id && assignment.accepted_at && !assignment.declined_at,
    )));
    const measurementCustomers = customers.filter((customer) => measurementCustomerIds.includes(customer.id));
    const today = localDateKey(new Date());
    const measuredWorkOrder = (order: WorkOrder) => order.status === "MEASURED"
      && (Boolean(order.performed_at) || (order.assignees ?? []).some((assignment) => assignment.accepted_at && !assignment.declined_at
        && roster.some((member) => member.user_id === assignment.user_id && member.is_salesperson)));
    const calendarOrderCompleted = (order: WorkOrder) => {
      if (order.status === "DONE") return true;
      if (order.performed_at) return true;
      if (!workOrderMeasurementIds.includes(order.id)) return false;
      const assigneeIds = (order.assignees ?? []).length
        ? (order.assignees ?? []).filter((assignment) => !assignment.declined_at).map((assignment) => assignment.user_id)
        : [order.assignee_id];
      return assigneeIds.some((userId) => roster.some((member) => member.user_id === userId && member.is_salesperson));
    };
    const calendarFilterUserId = calendarEmployeeFilter === "MINE" ? session?.user.id : calendarEmployeeFilter;
    const includesCalendarUser = (userId: string) => canFilterEmployeeCalendar
      ? calendarEmployeeFilter === "ALL" || userId === calendarFilterUserId
      : userId === session?.user.id;
    const categories = canViewCompanyWorkOrders
      ? [
        { id: "SENT", label: "Poslané zamestnancom", count: workOrders.filter((order) => order.status !== "DONE" && (order.assignees ?? []).some((assignment) => !assignment.accepted_at && !assignment.declined_at)).length },
        { id: "RETURNED", label: "Vrátené", count: workOrders.filter((order) => order.status !== "DONE" && (order.assignees ?? []).some((assignment) => assignment.declined_at && !assignment.reassigned_at)).length },
        { id: "ACCEPTED", label: "Prijaté", count: workOrders.filter((order) => order.status === "ASSIGNED" && (order.assignees ?? []).some((assignment) => assignment.accepted_at && !assignment.declined_at)).length },
        { id: "WORKING", label: "Pracuje sa", count: workOrders.filter((order) => ["IN_PROGRESS", "WORKING"].includes(order.status) || order.status === "MEASURED" && !measuredWorkOrder(order)).length },
        { id: "DONE", label: "Vybavené", count: workOrders.filter((order) => order.status === "DONE" || measuredWorkOrder(order)).length },
      ]
      : [
        { id: "SENT", label: "Pridelené", count: workOrders.filter((order) => (order.assignees ?? []).some((assignment) => assignment.user_id === session?.user.id && !assignment.accepted_at && !assignment.declined_at)).length },
        { id: "MINE", label: "Moje", count: workOrders.filter((order) => (order.assignees ?? []).some((assignment) => assignment.user_id === session?.user.id && assignment.accepted_at && !assignment.declined_at) && order.status !== "DONE" && !(activeMembership?.is_salesperson && order.status === "MEASURED")).length },
        { id: "RETURNED", label: "Odmietnuté", count: workOrders.filter((order) => (order.assignees ?? []).some((assignment) => assignment.user_id === session?.user.id && assignment.declined_at)).length },
        { id: "DONE", label: "Vybavené", count: workOrders.filter((order) => ((order.assignees ?? []).some((assignment) => assignment.user_id === session?.user.id && !assignment.declined_at) && order.status === "DONE") || (activeMembership?.is_salesperson && (order.assignees ?? []).some((assignment) => assignment.user_id === session?.user.id && assignment.accepted_at && !assignment.declined_at) && order.status === "MEASURED")).length },
      ];
    const filteredWorkOrders = workOrders.filter((order) => {
      const currentAssignment = (order.assignees ?? []).find((assignment) => assignment.user_id === session?.user.id);
      if (isMeasurementsPage) return workOrderMeasurementIds.includes(order.id);
      if (workOrderDateFilter && order.due_date !== workOrderDateFilter) return false;
      if (workOrderSearch.trim()) {
        const linkedCustomer = order.customer_id ? customers.find((customer) => customer.id === order.customer_id) : undefined;
        const searchableValues = [
          order.title,
          order.customer_name,
          linkedCustomer?.full_name,
          order.address,
          linkedCustomer?.location,
          order.due_date,
          dateLabel(`${order.due_date}T12:00:00`),
        ];
        if (!searchableValues.some((value) => normalizeSearch(value ?? "").includes(normalizeSearch(workOrderSearch)))) return false;
      }
      if (workOrderTab === "ALL") return true;
      if (workOrderTab === "SENT") return canViewCompanyWorkOrders
        ? order.status !== "DONE" && (order.assignees ?? []).some((assignment) => !assignment.accepted_at && !assignment.declined_at)
        : Boolean(currentAssignment && !currentAssignment.accepted_at && !currentAssignment.declined_at);
      if (workOrderTab === "RETURNED") return canViewCompanyWorkOrders
        ? order.status !== "DONE" && (order.assignees ?? []).some((assignment) => assignment.declined_at && !assignment.reassigned_at)
        : Boolean(currentAssignment?.declined_at);
      if (workOrderTab === "ACCEPTED") return order.status === "ASSIGNED" && (order.assignees ?? []).some((assignment) => assignment.accepted_at && !assignment.declined_at);
      if (workOrderTab === "WORKING") return ["IN_PROGRESS", "WORKING"].includes(order.status) || order.status === "MEASURED" && !measuredWorkOrder(order);
      if (workOrderTab === "MINE") return Boolean(currentAssignment?.accepted_at && !currentAssignment.declined_at) && order.status !== "DONE" && !(activeMembership?.is_salesperson && order.status === "MEASURED");
      if (workOrderTab === "DONE") return canViewCompanyWorkOrders
        ? order.status === "DONE" || measuredWorkOrder(order)
        : Boolean(currentAssignment && !currentAssignment.declined_at && (order.status === "DONE" || currentAssignment.accepted_at && activeMembership?.is_salesperson && order.status === "MEASURED"));
      return true;
    }).sort((left, right) => {
      if (workOrderSort === "DUE") {
        return left.due_date.localeCompare(right.due_date) || (left.starts_at ?? "").localeCompare(right.starts_at ?? "");
      }
      const getAssignmentDate = (order: WorkOrder) => {
        const matchingAssignments = (order.assignees ?? []).filter((assignment) => canViewCompanyWorkOrders || assignment.user_id === session?.user.id);
        return matchingAssignments.map((assignment) => assignment.created_at).sort()[0] ?? order.created_at;
      };
      return getAssignmentDate(left).localeCompare(getAssignmentDate(right));
    });
    const measurementSearchTerm = normalizeSearch(measurementSearch);
    const visibleMeasurementOrders = filteredWorkOrders
      .filter((order) => {
        if (!measurementSearchTerm) return true;
        const linkedCustomer = order.customer_id ? customers.find((customer) => customer.id === order.customer_id) : undefined;
        return [
          order.customer_name,
          linkedCustomer?.full_name,
          order.address,
          linkedCustomer?.location,
          order.title,
        ].some((value) => normalizeSearch(value ?? "").includes(measurementSearchTerm));
      })
      .sort((left, right) => {
        const leftCustomer = left.customer_id ? customers.find((customer) => customer.id === left.customer_id) : undefined;
        const rightCustomer = right.customer_id ? customers.find((customer) => customer.id === right.customer_id) : undefined;
        return (left.customer_name || leftCustomer?.full_name || left.title)
          .localeCompare(right.customer_name || rightCustomer?.full_name || right.title, "sk");
      });
    const visibleMeasurementCustomers = measurementCustomers
      .filter((customer) => !measurementSearchTerm
        || [customer.full_name, customer.location].some((value) => normalizeSearch(value).includes(measurementSearchTerm)))
      .sort((left, right) => left.full_name.localeCompare(right.full_name, "sk"));
    const calendarOrders = workOrders.flatMap((order) => {
      if (order.status === "DONE" && !showCompletedCalendarOrders) return [];
      const assignments = order.assignees ?? [];
      const assigneeIds = assignments.length
        ? assignments
          .filter((assignment) => !assignment.declined_at && !assignment.reassigned_at)
          .map((assignment) => assignment.user_id)
        : [order.assignee_id];
      return [...new Set(assigneeIds)]
        .filter(includesCalendarUser)
        .map((userId) => ({
          order,
          userId,
          member: roster.find((person) => person.user_id === userId),
        }));
    });
    const getCalendarEmployeeColor = (userId: string) => {
      const rosterIndex = roster.findIndex((member) => member.user_id === userId);
      const stableIndex = rosterIndex >= 0
        ? rosterIndex
        : [...userId].reduce((total, character) => total + character.charCodeAt(0), 0);
      const hue = (stableIndex * 137.508 + 24) % 360;
      return {
        backgroundColor: `hsl(${hue} 70% 92%)`,
        borderLeft: `3px solid hsl(${hue} 55% 48%)`,
        color: `hsl(${hue} 45% 28%)`,
      };
    };
    const calendarEmployees = roster
      .filter((member) => member.active && (member.role === "EMPLOYEE" || member.is_employee))
      .map((member) => ({ userId: member.user_id, member }));
    const calendarAbsences = absenceRequests.filter((request) => {
      if (request.status !== "APPROVED") return false;
      const member = roster.find((person) => person.user_id === request.user_id);
      if (!member || !(member.role === "EMPLOYEE" || member.is_employee)) return false;
      return (isManager || request.user_id === session?.user.id) && includesCalendarUser(request.user_id);
    });
    const calendarMonthStart = new Date(`${workOrderMonth}-01T12:00:00`);
    const calendarOffset = (calendarMonthStart.getDay() + 6) % 7;
    const calendarDayCount = new Date(calendarMonthStart.getFullYear(), calendarMonthStart.getMonth() + 1, 0).getDate();
    const calendarCellCount = Math.ceil((calendarOffset + calendarDayCount) / 7) * 7;
    const calendarCells = Array.from({ length: calendarCellCount }, (_, index) => {
      const day = index - calendarOffset + 1;
      if (day <= 0) return null;
      if (day <= calendarDayCount) return `${workOrderMonth}-${String(day).padStart(2, "0")}`;
      const nextMonth = new Date(calendarMonthStart);
      nextMonth.setMonth(nextMonth.getMonth() + 1);
      const nextMonthKey = localDateKey(nextMonth).slice(0, 7);
      return `${nextMonthKey}-${String(day - calendarDayCount).padStart(2, "0")}`;
    });
    const visibleCalendarWorkOrderIds = new Set(calendarOrders.map(({ order }) => order.id));
    const displayedGoogleCalendarEvents = googleCalendarEventsMonth === workOrderMonth
      ? googleCalendarEventsVisible
        ? googleCalendarEvents.filter((event) => !event.workOrderId || !visibleCalendarWorkOrderIds.has(event.workOrderId))
        : []
      : [];
    const getCalendarDayItems = (day: string) => {
      const dayOrders = calendarOrders.filter(({ order }) => order.due_date === day);
      return [
        ...calendarAbsences
          .filter((request) => request.start_date <= day && request.end_date >= day)
          .map((request) => {
            const member = roster.find((person) => person.user_id === request.user_id);
            return {
              kind: "absence" as const,
              request,
              member,
              sortAt: request.start_time
                ? new Date(`${day}T${request.start_time}`).getTime()
                : new Date(`${day}T00:00:00`).getTime(),
            };
          }),
        ...dayOrders.map(({ order, userId, member }) => ({
          kind: "order" as const,
          order,
          userId,
          member,
          sortAt: new Date(`${order.due_date}T${workOrderSortTime(order)}:00`).getTime(),
        })),
        ...displayedGoogleCalendarEvents.flatMap((event) => {
          const range = googleCalendarEventDateRange(event);
          if (day < range.start || day > range.end) return [];
          const eventStartsToday = range.start === day;
          return [{
            kind: "google" as const,
            event,
            continues: !eventStartsToday,
            sortAt: eventStartsToday
              ? event.start.dateTime
                ? new Date(event.start.dateTime).getTime()
                : new Date(`${day}T00:00:00`).getTime()
              : new Date(`${day}T00:00:00`).getTime(),
          }];
        }),
      ].sort((left, right) => left.sortAt - right.sortAt);
    };
    const calendarAssignees = (order: WorkOrder) => {
      const activeIds = (order.assignees ?? [])
        .filter((assignment) => !assignment.declined_at && !assignment.reassigned_at)
        .map((assignment) => assignment.user_id);
      const userIds = [...new Set(activeIds.length ? activeIds : [order.assignee_id])];
      return userIds.map((userId) => roster.find((member) => member.user_id === userId)).filter((member): member is Membership => Boolean(member));
    };
    const calendarInitials = (name: string) => name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0]?.toLocaleUpperCase("sk-SK") ?? "")
      .join("");
    const renderCalendarAssignees = (order: WorkOrder) => {
      const assignees = calendarAssignees(order);
      if (!assignees.length) return null;
      return       <span className="calendar-assignees" aria-label={`Priradení: ${assignees.map((member) => member.full_name || member.email).join(", ")}`}>
        {assignees.slice(0, 3).map((member) => {
          const name = member.full_name || member.email;
          return <span className="calendar-assignee-avatar" key={member.user_id} title={name}>{calendarInitials(name)}</span>;
        })}
        {assignees.length > 3 && <span className="calendar-assignee-more">+{assignees.length - 3}</span>}
      </span>;
    };
    const calendarOrderTime = (order: WorkOrder) => order.performed_at
      ? `Vykonané ${new Intl.DateTimeFormat("sk-SK", { timeStyle: "short", timeZone: "Europe/Bratislava" }).format(new Date(order.performed_at))}`
      : order.time_to_arrange
        ? "Čas treba dohodnúť"
        : order.starts_at
          ? `${order.starts_at.slice(0, 5)}${order.ends_at ? ` – ${order.ends_at.slice(0, 5)}` : ""}`
          : "Bez času";
    const mobileAgendaDates = new Set([
      today,
      ...calendarOrders
        .map(({ order }) => order.due_date)
        .filter((dueDate) => dueDate >= today),
    ]);
    const calendarDaysWithEvents = [...mobileAgendaDates].sort().flatMap((day) => {
      if (day < today) return [];
      const items = getCalendarDayItems(day);
      return items.length || day === today ? [{ day, items }] : [];
    });
    const renderCalendarItem = (item: ReturnType<typeof getCalendarDayItems>[number], day: string) => item.kind === "order" ? <button
      className={`calendar-order ${calendarDisplayMode === "DETAIL" ? "calendar-order-detail" : ""}`}
      style={getCalendarEmployeeColor(item.userId)}
      key={`order-${item.order.id}-${item.userId}`}
      title={`${item.member?.full_name || item.member?.email || "Zamestnanec"} · ${item.order.title} · ${workOrderStatusName(item.order.status)}`}
      onClick={() => setSelectedCalendarOrder(item.order)}
    >{calendarDisplayMode === "DETAIL" ? <>
      <span className="calendar-order-heading"><i className={`calendar-order-kind calendar-order-kind-${item.order.work_type.toLowerCase()}`} />{calendarOrderTime(item.order)}</span>
      <strong className="calendar-order-title">{item.order.title}</strong>
      <span className="calendar-order-type">{WORK_ORDER_TYPE_LABELS[item.order.work_type]}</span>
      {item.order.customer_name && <span className="calendar-order-location"><Users size={11} /> Zákazník: {item.order.customer_name}</span>}
      <span className="calendar-order-location"><MapPin size={11} /> {item.order.address}</span>
      {renderCalendarAssignees(item.order)}
    </> : <><i className={`calendar-order-kind calendar-order-kind-${item.order.work_type.toLowerCase()}`} />{item.order.time_to_arrange ? "Dohodnúť čas · " : item.order.starts_at ? `${item.order.starts_at.slice(0, 5)} · ` : "Bez času · "}{canFilterEmployeeCalendar ? `${item.member?.full_name || item.member?.email || "Zamestnanec"} · ` : ""}{item.order.title}</>}</button> : item.kind === "google" ? <button
      className={`calendar-google-event ${calendarDisplayMode === "DETAIL" ? "calendar-google-event-detail" : ""}`}
      key={`google-${day}-${item.event.id}`}
      title={`${googleCalendarEventTime(item.event)} · ${item.event.summary || "Udalosť Google Kalendára"}`}
      onClick={() => setSelectedGoogleCalendarEvent(item.event)}
    >{calendarDisplayMode === "DETAIL" ? <>
      <span className="calendar-order-heading">{item.continues ? "Pokračuje" : googleCalendarEventTime(item.event)}</span>
      <strong className="calendar-order-title">{item.event.summary || "Udalosť Google Kalendára"}</strong>
      {item.event.location && <span className="calendar-order-location"><MapPin size={11} /> {item.event.location}</span>}
    </> : <>{item.continues ? "Pokračuje · " : `${googleCalendarEventTime(item.event)} · `}{item.event.summary || "Udalosť Google Kalendára"}</>}</button> : <button
      className={`calendar-absence ${calendarDisplayMode === "DETAIL" ? "calendar-absence-detail" : ""}`}
      key={`absence-${day}-${item.request.id}`}
      title={`Schválená neprítomnosť · ${item.member?.full_name || item.member?.email || "Zamestnanec"} · ${ABSENCE_TYPE_LABELS[item.request.type]}`}
      style={getCalendarEmployeeColor(item.request.user_id)}
      onClick={() => setSelectedCalendarAbsence(item.request)}
    ><strong>{item.request.start_time && item.request.end_time
        ? `${item.request.start_time.slice(0, 5)}–${item.request.end_time.slice(0, 5)}`
        : "Celý deň"}</strong>{calendarDisplayMode === "DETAIL" ? <>
        <span className="calendar-order-title">{ABSENCE_TYPE_LABELS[item.request.type]}</span>
        <span className="calendar-order-location">{item.member?.full_name || item.member?.email || "Zamestnanec"} · Schválená neprítomnosť</span>
        {item.request.note && <span className="calendar-order-location">{item.request.note}</span>}
      </> : <>{isCompanyOwner ? `${item.member?.full_name || item.member?.email || "Zamestnanec"} · ` : ""}{ABSENCE_TYPE_LABELS[item.request.type]}</>}</button>;
    return (
      <section className="content-page">
        <header className="dashboard-title-row">
          <div><span className="eyebrow">{isMeasurementsPage ? "SAMOSTATNÁ EVIDENCIA" : "PRÁCA V TERÉNE"}</span><h1>{isMeasurementsPage ? "Zamerania" : "Zákazky"}</h1><p>{isMeasurementsPage ? "Technické zamerania zákaziek a samostatné zamerania zákazníkov." : "Priraďovanie, termíny a priebeh práce na jednotlivých zákazkách."}</p></div>
          <div className="calendar-heading-actions">
            {!isMeasurementsPage && <button className="button button-primary" onClick={() => {
              setWorkOrderCustomerSearch("");
              setWorkOrderSelectedCustomerId("");
              setWorkOrderCustomerMatches([]);
              setShowWorkOrderForm(true);
            }}><Plus size={16} /> Nová zákazka</button>}
          </div>
        </header>
        {showMeasurementPicker && <div className="modal-backdrop" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setShowMeasurementPicker(false);
        }}>
          <section className="panel work-order-create-panel work-order-create-modal measurement-picker" role="dialog" aria-modal="true" aria-labelledby="new-measurement-title">
            <div className="modal-heading"><div><span className="eyebrow">ZAMERANIE</span><h2 id="new-measurement-title">{measurementPickerMode === "NEW_CUSTOMER" ? "Zameranie pre nového zákazníka" : "Nové zameranie k zákazke alebo zákazníkovi"}</h2><p>{measurementPickerMode === "NEW_CUSTOMER" ? "Pri uložení zamerania vznikne zákazník aj dokončená zákazka s dátumom a časom vykonania." : "Vyberte existujúcu zákazku alebo zákazníka."}</p></div><button type="button" className="logout-button" aria-label="Zavrieť výber" onClick={() => setShowMeasurementPicker(false)}><X size={18} /></button></div>
            <div className="form-stack">
              <label className="field"><span>1. Typ merania</span>
                <select value={selectedMeasurementType?.id ?? ""} onChange={(event) => {
                  const type = measurementTypes.find((item) => item.id === event.target.value);
                  setSelectedMeasurementTypeId(type?.id ?? "");
                  setMeasurementFields(type?.fields ?? []);
                  setError("");
                }}>
                  <option value="">Vyberte typ merania</option>
                  {measurementTypes.map((type) => <option key={type.id} value={type.id}>{type.name}</option>)}
                </select>
              </label>
              {canManageMeasurementTypes && <div className="measurement-type-tools">
                <button type="button" className="button button-outline button-small" disabled={measurementSettingsBusy} onClick={() => {
                  if (!showMeasurementTypeSettings) editMeasurementTypeDraft(selectedMeasurementType?.id ?? "");
                  setShowMeasurementTypeSettings((current) => !current);
                  setError("");
                }}><Settings size={14} /> {showMeasurementTypeSettings ? "Skryť správu typov" : "Spravovať typy merania"}</button>
                {showMeasurementTypeSettings && <section className="measurement-type-manager">
                  <div className="section-title-row"><div><h3>Typy merania</h3><p>Vytvorte typ a nastavte polia, ktoré sa majú merať, vrátane polí pre jednotlivé priestory.</p></div></div>
                  <div className="form-grid">
                    <label className="field"><span>Typ na úpravu</span><select value={draftMeasurementTypeId ?? ""} onChange={(event) => editMeasurementTypeDraft(event.target.value)}>
                      <option value="">Nový typ</option>
                      {measurementTypes.map((type) => <option key={type.id} value={type.id}>{type.name}</option>)}
                    </select></label>
                    <label className="field"><span>Názov typu</span><input value={draftMeasurementTypeName} maxLength={120} onChange={(event) => setDraftMeasurementTypeName(event.target.value)} placeholder="napr. Vonkajšie žalúzie" /></label>
                  </div>
                  <div className="measurement-type-contact-options">
                    <label className="permission-toggle"><input type="checkbox" checked={draftMeasurementTypeIncludesEmail} onChange={(event) => setDraftMeasurementTypeIncludesEmail(event.target.checked)} /> Pridávať e-mail zákazníka</label>
                    <label className="permission-toggle"><input type="checkbox" checked={draftMeasurementTypeIncludesPhone} onChange={(event) => setDraftMeasurementTypeIncludesPhone(event.target.checked)} /> Pridávať telefón zákazníka</label>
                  </div>
                  <div className="form-actions">
                    <button type="button" className="button button-outline button-small" disabled={measurementSettingsBusy} onClick={() => editMeasurementTypeDraft("")}><Plus size={14} /> Nový typ merania</button>
                  </div>
                  {renderMeasurementFieldEditor(
                    `Parametre typu ${draftMeasurementTypeName.trim() || "zamerania"}`,
                    true,
                    () => setShowMeasurementTypeSettings(false),
                  )}
                </section>}
              </div>}
              {measurementPickerMode !== "NEW_CUSTOMER" && <label className="field"><span>2. Priradiť k</span>
                <select value={measurementPickerMode} onChange={(event) => {
                  const mode = event.target.value as "ORDER" | "CUSTOMER";
                  setMeasurementPickerMode(mode);
                  setMeasurementPickerTargetId("");
                  setError("");
                }}>
                  <option value="ORDER">K existujúcej zákazke</option>
                  {canCreateStandaloneMeasurement && <option value="CUSTOMER">Samostatne k zákazníkovi</option>}
                </select>
              </label>}
              {measurementPickerMode === "ORDER" ? <label className="field"><span>Zákazka</span>
                <select value={measurementPickerTargetId} onChange={(event) => setMeasurementPickerTargetId(event.target.value)}>
                  <option value="">Vyberte zákazku</option>
                  {measurementOrders.map((order) => <option key={order.id} value={order.id}>{order.title} — {order.customer_name || order.address}</option>)}
                </select>
              </label> : measurementPickerMode === "CUSTOMER" ? <label className="field"><span>Zákazník</span>
                <select value={measurementPickerTargetId} onChange={(event) => setMeasurementPickerTargetId(event.target.value)}>
                  <option value="">Vyberte zákazníka</option>
                  {customers.map((customer) => <option key={customer.id} value={customer.id}>{customer.full_name}</option>)}
                </select>
              </label> : <p className="muted">Zákazník bude priradený používateľovi, ktorý uloží zameranie. Zákazka sa zaznamená ako dokončené zameranie.</p>}
              {measurementPickerMode === "ORDER" && measurementOrders.length === 0 && <p className="muted">Nemáte dostupnú aktívnu zákazku.{canCreateStandaloneMeasurement ? " Zameranie môžete vytvoriť samostatne pri zákazníkovi." : ""}</p>}
              {measurementPickerMode === "CUSTOMER" && customers.length === 0 && <p className="muted">Najskôr pridajte zákazníka, ku ktorému sa má zameranie uložiť.</p>}
              {isCompanyOwner && activeSalespeople.length === 0 && <p className="muted">Ak chcete vytvoriť zákazníka zo zamerania, najskôr pridajte do tímu aktívneho obchodníka.</p>}
              <div className="form-actions"><button type="button" className="button button-secondary" onClick={() => setShowMeasurementPicker(false)}>Zrušiť</button><button type="button" className="button button-primary" disabled={!selectedMeasurementType || (measurementPickerMode !== "NEW_CUSTOMER" && !measurementPickerTargetId)} onClick={beginMeasurementFromPicker}>Pokračovať</button></div>
            </div>
          </section>
        </div>}
        {!isMeasurementsPage && showWorkOrderForm && <div className="modal-backdrop" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setShowWorkOrderForm(false);
        }}>
          <section className="panel work-order-create-panel work-order-create-modal" role="dialog" aria-modal="true" aria-labelledby="new-work-order-title">
            <div className="modal-heading"><div><span className="eyebrow">ZÁKAZKY</span><h2 id="new-work-order-title">{canAssignWorkOrders ? "Priradiť novú zákazku" : "Pridať vlastnú zákazku"}</h2><p>{canAssignWorkOrders ? "Zamestnanec zákazku prijme alebo odmietne." : "Nová zákazka sa pridá do vášho zoznamu."}</p></div><button type="button" className="logout-button" aria-label="Zavrieť formulár" onClick={() => setShowWorkOrderForm(false)}><X size={18} /></button></div>
            {canAssignWorkOrders && employees.length === 0
            ? <p className="muted">Najskôr pridajte do tímu aktívneho zamestnanca.</p>
            : <form className="form-stack work-order-form" onSubmit={(event) => void createWorkOrder(event)}>
              <div className="form-grid">
                <label className="field"><span>Názov zákazky</span><input name="title" minLength={2} maxLength={140} placeholder="napr. Elektroinštalácia rodinného domu" required /></label>
                <label className="field"><span>Typ zákazky</span><select name="work_type" defaultValue="INSTALLATION"><option value="MEASUREMENT">Zameranie</option><option value="INSTALLATION">Montáž</option><option value="REPAIR">Oprava</option><option value="OTHER">Iné</option></select></label>
                {canLookupWorkOrderCustomers && <div className="field customer-lookup-field">
                  <label className="field" htmlFor="work-order-customer-search"><span>Zákazník <small>voliteľné</small></span><input
                      id="work-order-customer-search"
                      name="customer_name"
                      type="search"
                      autoComplete="off"
                      value={workOrderCustomerSearch}
                      onChange={(event) => {
                        setWorkOrderCustomerSearch(event.target.value);
                        setWorkOrderSelectedCustomerId("");
                      }}
                      placeholder="Vyhľadajte zákazníka alebo zadajte nové meno"
                      aria-controls="work-order-customer-options"
                    /></label>
                  {workOrderCustomerSearch.trim() && !workOrderSelectedCustomerId && <div className="customer-lookup-options" id="work-order-customer-options" role="listbox" aria-label="Nájdení zákazníci">
                    {workOrderCustomerMatches.map((customer) => <button
                      type="button"
                      role="option"
                      aria-selected={workOrderSelectedCustomerId === customer.id}
                      key={customer.id}
                      onClick={() => {
                        setWorkOrderSelectedCustomerId(customer.id);
                        setWorkOrderCustomerSearch(customer.full_name);
                        setWorkOrderCustomerMatches([]);
                      }}
                    ><strong>{customer.full_name}</strong><small>{customer.location}</small></button>)}
                    {workOrderCustomerMatches.length === 0 && <p className="muted">Nový zákazník sa uloží do zoznamu spolu so zákazkou.</p>}
                  </div>}
                  {workOrderSelectedCustomerId && <small className="customer-lookup-selected">Priradený existujúci zákazník</small>}
                  {!workOrderSelectedCustomerId && <small className="customer-lookup-help">Vyberte existujúceho zákazníka z návrhov alebo zadajte nové meno.</small>}
                </div>}
                {canAssignWorkOrders && <div className="field">
                  <span>Priradiť zamestnancom</span>
                  <div className="assignee-picker">
                    {selectedAssigneeIds.map((assigneeId, index) => <div className="assignee-picker-row" key={`assignee-${index}`}>
                      <select name="assignee_ids" value={assigneeId} required onChange={(event) => setSelectedAssigneeIds((current) => current.map((id, row) => row === index ? event.target.value : id))}>
                        <option value="">Vybrať zamestnanca</option>
                        {employees.filter((employee) => !selectedAssigneeIds.includes(employee.user_id) || employee.user_id === assigneeId).map((employee) => <option key={employee.user_id} value={employee.user_id}>{employee.full_name || employee.email}</option>)}
                      </select>
                      {selectedAssigneeIds.length > 1 && <button type="button" className="button button-outline button-small" aria-label="Odobrať zamestnanca" onClick={() => setSelectedAssigneeIds((current) => current.filter((_, row) => row !== index))}><X size={14} /></button>}
                    </div>)}
                    <button type="button" className="button button-outline button-small" onClick={() => setSelectedAssigneeIds((current) => current.length < employees.length ? [...current, ""] : current)} disabled={selectedAssigneeIds.length >= employees.length}><Plus size={14} /> Ďalší zamestnanec</button>
                  </div>
                </div>}
                <label className="field"><span>Adresa zákazky</span><input name="address" minLength={2} maxLength={250} placeholder="Ulica, mesto" required /></label>
                <label className="field"><span>Dátum</span><input type="date" name="due_date" defaultValue={today} required /></label>
                <label className="field"><span>Čas od <small>voliteľné</small></span><input type="time" name="starts_at" /></label>
                <label className="field"><span>Čas do <small>voliteľné</small></span><input type="time" name="ends_at" /></label>
                <label className="permission-toggle"><input type="checkbox" name="time_to_arrange" /> Čas treba dohodnúť</label>
                <label className="field"><span>Telefón <small>voliteľné</small></span><input type="tel" name="contact_phone" maxLength={40} placeholder="+421 900 000 000" /></label>
                {canLookupWorkOrderCustomers && !workOrderSelectedCustomerId && <label className="field"><span>E-mail zákazníka <small>voliteľný pri novom zákazníkovi</small></span><input type="email" name="customer_email" maxLength={254} placeholder="zakaznik@email.sk" /></label>}
              </div>
              <label className="field"><span>Opis práce</span><textarea name="description" rows={4} minLength={2} maxLength={4000} placeholder="Rozsah prác, dôležité pokyny a informácie…" required /></label>
              {error && <p className="form-error" role="alert">{error}</p>}
              <div className="form-actions"><button type="button" className="button button-quiet" onClick={() => setShowWorkOrderForm(false)}>Zrušiť</button><button className="button button-primary" disabled={busy}><Plus size={15} />{busy ? "Ukladám…" : "Uložiť zákazku"}</button></div>
            </form>}
          </section>
        </div>}
        <section className="records-section">
          {isMeasurementsPage && <div className="panel measurement-focus-card">
            <div className="measurement-focus-heading">
              <div><span className="eyebrow">PANEL ZAMERANIA</span><h2>Zamerania</h2><p>Vytvorte zameranie k existujúcej zákazke alebo zákazníkovi, prípadne k novému zákazníkovi.</p></div>
              <div className="measurement-focus-actions">
                <button type="button" className="button button-primary" onClick={() => {
                setMeasurementPickerMode("ORDER");
                setMeasurementPickerTargetId("");
                  setPendingMeasurementPhotos([]);
                  setMeasurementCreatesCustomer(false);
                  setMeasurementCreatedCustomer(null);
                setShowMeasurementTypeSettings(false);
                setError("");
                setShowMeasurementPicker(true);
                }}><Ruler size={16} /> Nové zameranie k zákazke/zákazníkovi</button>
                {canCreateMeasurementCustomer && <button type="button" className="button button-outline" onClick={() => {
                  setMeasurementPickerMode("NEW_CUSTOMER");
                  setMeasurementPickerTargetId("");
                  setPendingMeasurementPhotos([]);
                  setMeasurementCreatesCustomer(false);
                  setMeasurementCreatedCustomer(null);
                  setShowMeasurementTypeSettings(false);
                  setError("");
                  setShowMeasurementPicker(true);
                }}><Plus size={16} /> Nové zameranie k novému zákazníkovi</button>}
              </div>
            </div>
            <label className="field measurement-search-field">
              <span>Filtrovať podľa zákazníka, adresy alebo zákazky</span>
              <input type="search" value={measurementSearch} onChange={(event) => setMeasurementSearch(event.target.value)} placeholder="Meno, adresa alebo názov zákazky" />
            </label>
            {visibleMeasurementOrders.length > 0 && <div className="measurement-focus-list">
              <strong>Zamerania pri zákazkách <span className="count-pill">{visibleMeasurementOrders.length}</span></strong>
              <div className="measurement-focus-items">
                {visibleMeasurementOrders.map((workOrder) => {
                  const customer = workOrder.customer_id ? customers.find((item) => item.id === workOrder.customer_id) : undefined;
                  return <button
                    key={workOrder.id}
                    type="button"
                    className="button button-outline button-small measurement-focus-item"
                    onClick={() => {
                      setError("");
                      setNotice("");
                      setMeasurementSavedRecordId(null);
                      setEditingMeasurement(null);
                      setMeasurementWindowIndexes([0]);
                      setMeasurementSpaceModes({ 0: "dimensions" });
                      setSelectedMeasurementOrderId(workOrder.id);
                      setSelectedMeasurementCustomerId(null);
                    }}
                  >
                    <span><strong>{workOrder.customer_name || customer?.full_name || workOrder.title}</strong><small>{[workOrder.title, workOrder.address].filter(Boolean).join(" · ")}</small></span>
                    <ChevronRight size={15} />
                  </button>;
                })}
              </div>
            </div>}
            {visibleMeasurementCustomers.length > 0 && <div className="measurement-focus-list">
              <strong>Samostatné zamerania zákazníkov <span className="count-pill">{visibleMeasurementCustomers.length}</span></strong>
              <div className="measurement-focus-items">
                {visibleMeasurementCustomers.map((customer) => <button
                  key={customer.id}
                  type="button"
                  className="button button-outline button-small measurement-focus-item"
                  onClick={() => {
                    setSelectedMeasurementOrderId(null);
                    setSelectedMeasurementCustomerId(customer.id);
                    setPendingMeasurementPhotos([]);
                    setEditingMeasurement(null);
                    setMeasurementSavedRecordId(null);
                    setMeasurementWindowIndexes([0]);
                    setError("");
                  }}
                >
                  <span><strong>{customer.full_name}</strong><small>{customer.location}</small></span>
                  <ChevronRight size={15} />
                </button>)}
              </div>
            </div>}
            {visibleMeasurementOrders.length === 0 && visibleMeasurementCustomers.length === 0 && <div className="panel empty-state">
              <strong>{measurementSearchTerm ? "Nenašli sa žiadne zamerania" : "Zatiaľ tu nie sú žiadne zamerania"}</strong>
              <p>{measurementSearchTerm ? "Skúste iné meno, adresu alebo názov zákazky." : "Po vytvorení zamerania sa záznamy zobrazia v tomto zozname."}</p>
            </div>}
          </div>}
          {!isMeasurementsPage && <>
          <div className="section-title-row calendar-section-title">
            <div><h2><CalendarDays size={17} /> Kalendár zákaziek</h2><p>Aktívne zákazky a schválené neprítomnosti. V mobile sa zobrazujú nadchádzajúce aj nevybavené zákazky po termíne.</p></div>
            <div className="attendance-month-switch calendar-month-switch" role="group" aria-label="Mesiac kalendára">
              <button type="button" className="employee-hours-toggle" aria-label="Predchádzajúci mesiac" onClick={() => {
                const previous = new Date(`${workOrderMonth}-01T12:00:00`);
                previous.setMonth(previous.getMonth() - 1);
                setWorkOrderMonth(localDateKey(previous).slice(0, 7));
              }}><ArrowLeft size={16} /></button>
              <strong>{new Intl.DateTimeFormat("sk-SK", { month: "long", year: "numeric" }).format(calendarMonthStart)}</strong>
              <button type="button" className="employee-hours-toggle" aria-label="Nasledujúci mesiac" onClick={() => {
                const next = new Date(`${workOrderMonth}-01T12:00:00`);
                next.setMonth(next.getMonth() + 1);
                setWorkOrderMonth(localDateKey(next).slice(0, 7));
              }}><ArrowRight size={16} /></button>
            </div>
          </div>
          <div className="panel calendar-control-bar" aria-label="Nastavenia zobrazenia kalendára">
            <div className="calendar-control-group">
              <span>Rozloženie</span>
              <div className="calendar-display-toggle" role="group" aria-label="Rozloženie kalendára">
                <button type="button" className={`button button-small calendar-view-option ${calendarDisplayMode === "COMPACT" ? "button-primary" : "button-outline"}`} aria-pressed={calendarDisplayMode === "COMPACT"} onClick={() => setCalendarDisplayMode("COMPACT")}><LayoutGrid size={14} /> Kompaktné</button>
                <button type="button" className={`button button-small calendar-view-option ${calendarDisplayMode === "DETAIL" ? "button-primary" : "button-outline"}`} aria-pressed={calendarDisplayMode === "DETAIL"} onClick={() => setCalendarDisplayMode("DETAIL")}><List size={14} /> Detailné</button>
              </div>
            </div>
            <div className="calendar-control-group calendar-display-settings">
              <span>Zobrazenie</span>
              <div className="calendar-control-actions">
                <button type="button" className={`button button-small ${calendarVisible ? "button-outline" : "button-primary"}`} aria-pressed={calendarVisible} onClick={() => setCalendarVisible((visible) => !visible)}>
                  {calendarVisible ? <><EyeOff size={14} /> Skryť kalendár</> : <><Eye size={14} /> Zobraziť kalendár</>}
                </button>
                <button type="button" className={`button button-small ${showCompletedCalendarOrders ? "button-primary" : "button-outline"}`} aria-pressed={showCompletedCalendarOrders} onClick={() => setShowCompletedCalendarOrders((visible) => !visible)}>
                  <CheckCircle2 size={14} /> {showCompletedCalendarOrders ? "Skryť dokončené" : "Zobraziť dokončené"}
                </button>
                {googleCalendarConnected && <button type="button" className="button button-outline button-small" aria-pressed={googleCalendarEventsVisible} onClick={() => setGoogleCalendarEventsVisible((visible) => !visible)}>
                  {googleCalendarEventsVisible ? <><EyeOff size={14} /> Skryť osobný kalendár</> : <><Eye size={14} /> Zobraziť osobný kalendár</>}
                </button>}
                <button type="button" className="button button-outline button-small calendar-expand-toggle" aria-pressed={calendarExpanded} onClick={() => setCalendarExpanded((expanded) => !expanded)}>
                  {calendarExpanded ? <><Minimize2 size={14} /> Zmenšiť kalendár</> : <><Maximize2 size={14} /> Zväčšiť kalendár</>}
                </button>
              </div>
            </div>
          </div>
          {calendarVisible && googleCalendarConnected && googleCalendarEventsVisible && <div className="calendar-legend">
            <span className="calendar-legend-item"><i className="calendar-google-event-swatch" />Osobné udalosti z Google Kalendára</span>
          </div>}
          {calendarVisible && canFilterEmployeeCalendar && <div className="calendar-legend" aria-label="Farby zákaziek podľa zamestnanca">
            <label className="calendar-employee-filter"><span>Kalendár</span><select value={calendarEmployeeFilter} onChange={(event) => setCalendarEmployeeFilter(event.target.value)}>
              <option value="MINE">Môj kalendár</option>
              <option value="ALL">Všetky kalendáre</option>
              {calendarEmployees.filter(({ userId }) => userId !== session?.user.id).map(({ userId, member }) => <option key={userId} value={userId}>{member?.full_name || member?.email}</option>)}
            </select></label>
            {calendarEmployees.map(({ userId, member }) => <span className="calendar-legend-item" key={userId}>
              <i style={getCalendarEmployeeColor(userId)} />
              {member?.full_name || member?.email}
            </span>)}
          </div>}
          {calendarVisible && calendarAbsences.length > 0 && <div className="calendar-legend" aria-label="Legenda neprítomností">
            <span className="calendar-legend-item"><i className="calendar-absence-swatch" />Schválená neprítomnosť</span>
          </div>}
          {calendarVisible && <div className="calendar-legend" aria-label="Legenda typov zákaziek">
            <span className="calendar-legend-item"><i className="calendar-order-kind calendar-order-kind-measurement" />Zameranie</span>
            <span className="calendar-legend-item"><i className="calendar-order-kind calendar-order-kind-installation" />Montáž</span>
            <span className="calendar-legend-item"><i className="calendar-order-kind calendar-order-kind-repair" />Oprava</span>
            <span className="calendar-legend-item"><i className="calendar-order-kind calendar-order-kind-other" />Iné</span>
          </div>}
          {calendarVisible && <div className={`work-order-calendar ${calendarExpanded ? "work-order-calendar-expanded" : ""} ${calendarDisplayMode === "DETAIL" ? "calendar-detail-mode" : ""}`} role="grid" aria-label="Kalendár zákaziek">
            {["Po", "Ut", "St", "Št", "Pi", "So", "Ne"].map((weekday) => <div className="calendar-weekday" role="columnheader" key={weekday}>{weekday}</div>)}
            {calendarCells.map((day, index) => {
              const dayItems = day ? getCalendarDayItems(day) : [];
              const isOutsideMonth = Boolean(day && !day.startsWith(workOrderMonth));
              return <div className={`calendar-day ${day ? "" : "calendar-day-empty"} ${isOutsideMonth ? "calendar-day-outside-month" : ""} ${day === today ? "calendar-day-today" : ""}`} role="gridcell" aria-current={day === today ? "date" : undefined} key={`${day ?? "empty"}-${index}`}>
                {day && <><strong className="calendar-day-number">{Number(day.slice(-2))}</strong>{dayItems.map((item) => renderCalendarItem(item, day))}</>}
              </div>;
            })}
          </div>}
          {calendarVisible && <div className={`calendar-agenda ${calendarDisplayMode === "DETAIL" ? "calendar-detail-mode" : ""}`} aria-label="Udalosti kalendára zoradené podľa dňa">
            {calendarDaysWithEvents.length
              ? calendarDaysWithEvents.map(({ day, items }) => <section className={`calendar-agenda-day ${day === today ? "calendar-agenda-today" : ""}`} key={day}>
                <header className="calendar-agenda-date">
                  <strong>{Number(day.slice(-2))}</strong>
                  <span>{day === today ? "Dnes · " : ""}{new Intl.DateTimeFormat("sk-SK", { weekday: "long", day: "numeric", month: "long" }).format(new Date(`${day}T12:00:00`))}</span>
                </header>
                <div className="calendar-agenda-items">{items.length ? items.map((item) => item.kind === "order" ? <button
                  className={`calendar-agenda-item calendar-agenda-order calendar-agenda-${item.order.work_type.toLowerCase()} ${calendarOrderCompleted(item.order) ? "calendar-agenda-completed" : "calendar-agenda-pending"}`}
                  style={getCalendarEmployeeColor(item.userId)}
                  key={`agenda-order-${item.order.id}-${item.userId}`}
                  onClick={() => setSelectedCalendarOrder(item.order)}
                >
                  <strong>{calendarOrderTime(item.order)}</strong>
                  <span>{item.order.title}</span>
                  {calendarDisplayMode === "DETAIL" && <small>{WORK_ORDER_TYPE_LABELS[item.order.work_type]}</small>}
                  {calendarDisplayMode === "DETAIL" && item.order.customer_name && <small>Zákazník: {item.order.customer_name}</small>}
                  {calendarDisplayMode === "DETAIL" && <small className="calendar-agenda-location"><MapPin size={12} /> {item.order.address}</small>}
                  {calendarDisplayMode === "DETAIL" ? <small>{calendarAssignees(item.order).map((member) => member.full_name || member.email).join(", ") || "Bez priradeného zamestnanca"}</small>
                    : canFilterEmployeeCalendar && <small>{item.member?.full_name || item.member?.email || "Zamestnanec"}</small>}
                </button> : item.kind === "google" ? <button
                  className="calendar-agenda-item calendar-agenda-google"
                  key={`agenda-google-${day}-${item.event.id}`}
                  onClick={() => setSelectedGoogleCalendarEvent(item.event)}
                >
                  <strong>{item.continues ? "Pokračuje" : googleCalendarEventTime(item.event)}</strong>
                  <span>{item.event.summary || "Udalosť Google Kalendára"}</span>
                  {calendarDisplayMode === "DETAIL" && item.event.location && <small className="calendar-agenda-location"><MapPin size={12} /> {item.event.location}</small>}
                  {calendarDisplayMode === "DETAIL" && item.event.description && <small>{item.event.description}</small>}
                  <small>Google Kalendár</small>
                </button> : <div
                  className="calendar-agenda-item calendar-agenda-absence"
                  key={`agenda-absence-${day}-${item.request.id}`}
                  style={getCalendarEmployeeColor(item.request.user_id)}
                >
                  <strong>{item.request.start_time && item.request.end_time
                    ? `${item.request.start_time.slice(0, 5)} – ${item.request.end_time.slice(0, 5)}`
                    : "Celý deň"}</strong>
                  <span>{ABSENCE_TYPE_LABELS[item.request.type]}</span>
                  <small>{item.member?.full_name || item.member?.email || "Zamestnanec"} · Schválená neprítomnosť</small>
                  {calendarDisplayMode === "DETAIL" && item.request.note && <small>{item.request.note}</small>}
                </div>)
                : <p className="calendar-agenda-empty">Dnes nemáte naplánované žiadne udalosti.</p>}</div>
              </section>)
              : <p className="calendar-agenda-empty">V tomto mesiaci zatiaľ nie sú naplánované žiadne udalosti ani zákazky.</p>}
          </div>}
          {activeMembership?.active && calendarVisible && <section className={`calendar-google-panel ${googleCalendarExpanded ? "is-expanded" : ""}`}>
            <button type="button" className="calendar-google-summary" aria-expanded={googleCalendarExpanded} onClick={() => setGoogleCalendarExpanded((expanded) => !expanded)}>
              <span><strong>Google Kalendár</strong><small>{googleCalendarConnected ? "Účet je prepojený" : "Účet nie je prepojený"}</small></span>
              <span>{googleCalendarExpanded ? "Skryť" : "Rozbaliť"} <ChevronDown size={15} /></span>
            </button>
            {googleCalendarExpanded && <div className="calendar-google-sync">
              <div><strong>Google Kalendár</strong><small>{googleCalendarConnected
                ? `Prepojený · udalosti sa zobrazujú iba na čítanie${googleCalendarLastSync ? ` · zákazky synchronizované ${timeLabel(googleCalendarLastSync)}` : ""}`
                : "Prepojte svoj Google účet na zobrazenie udalostí a obojsmernú synchronizáciu priradených zákaziek."}</small></div>
              <div className="calendar-google-actions">
                {googleCalendarConnected && <button className="button button-outline button-small" disabled={googleCalendarBusy} onClick={() => {
                  setGoogleCalendarBusy(true);
                  void syncGoogleCalendarNow().catch((reason: unknown) => setGoogleCalendarMessage(errorText(reason))).finally(() => setGoogleCalendarBusy(false));
                }}>{googleCalendarBusy ? "Synchronizujem…" : "Synchronizovať teraz"}</button>}
                <button className="button button-outline button-small" disabled={googleCalendarBusy} onClick={() => void connectGoogleCalendar()}>
                  {googleCalendarBusy ? "Pripájam…" : googleCalendarConnected ? "Znovu pripojiť účet" : "Prepojiť Google"}
                </button>
              </div>
              {googleCalendarMessage && <p className="form-error" role="alert">{googleCalendarMessage}</p>}
              {googleCalendarEventsLoading && <p className="calendar-google-events-status" role="status">Načítavam udalosti Google Kalendára…</p>}
              {googleCalendarEventsError && <p className="form-error" role="alert">{googleCalendarEventsError}</p>}
            </div>}
          </section>}
          </>}
          {!isMeasurementsPage && <nav className="work-order-tabs work-order-tabs-after-calendar" aria-label="Podkarty zákaziek">
            {categories.map((category) => <button key={category.id} type="button" className={`work-order-tab ${workOrderTab === category.id ? "active" : ""}`} onClick={() => setWorkOrderTab(category.id)}>
              <span>{category.label}</span><b>{category.count}</b>
            </button>)}
          </nav>}
        </section>
        {!isMeasurementsPage && <>
        {workOrderPopupId && <div className="modal-backdrop work-order-modal-backdrop" onMouseDown={(event) => {
          if (event.target === event.currentTarget) {
            setWorkOrderPopupId(null);
            setExpandedWorkOrderId(null);
          }
        }} />}
        <section className="records-section">
          <div className="section-title-row"><div><h2><ClipboardList size={17} /> Zoznam zákaziek</h2><p>{canViewCompanyWorkOrders ? "Zákazky celej firmy." : "Zákazky priradené vám."}</p></div><span className="count-pill">{filteredWorkOrders.length} zákaziek</span></div>
          <div className="panel work-order-filter-bar">
            <label className="field work-order-search-field"><span>Hľadať meno, adresu alebo dátum</span><input type="search" value={workOrderSearch} onChange={(event) => setWorkOrderSearch(event.target.value)} placeholder="Zákazník, adresa, názov, dátum…" /></label>
            <label className="field"><span>Usporiadať podľa</span><select value={workOrderSort} onChange={(event) => setWorkOrderSort(event.target.value as "DUE" | "ASSIGNED")}><option value="DUE">Najbližšieho termínu</option><option value="ASSIGNED">Dátumu pridelenia</option></select></label>
            <label className="field"><span>Filtrovať podľa termínu</span><input type="date" value={workOrderDateFilter} onChange={(event) => setWorkOrderDateFilter(event.target.value)} /></label>
            {(workOrderDateFilter || workOrderSearch) && <button className="button button-quiet button-small" onClick={() => {
              setWorkOrderDateFilter("");
              setWorkOrderSearch("");
            }}>Zrušiť filtre</button>}
          </div>
          {workOrders.length === 0
            ? <div className="panel empty-state"><span className="soft-icon"><ClipboardList size={19} /></span><strong>Zatiaľ tu nie sú žiadne zákazky</strong><p>{canViewCompanyWorkOrders ? "Priraďte prvú zákazku pracovníkovi." : "Keď vám vlastník priradí zákazku, zobrazí sa tu."}</p></div>
            : filteredWorkOrders.length === 0
              ? <div className="panel empty-state"><strong>V tejto podkarte nie sú zákazky</strong><p>Zmeňte filter alebo vyberte inú podkartu.</p></div>
              : <div className="work-order-list">{filteredWorkOrders.map((workOrder) => {
              const assignments = workOrder.assignees ?? [];
              const assigneeMembers = assignments.map((assignment) => ({
                assignment,
                member: roster.find((person) => person.user_id === assignment.user_id),
              }));
              const currentAssignment = assignments.find((assignment) => assignment.user_id === session?.user.id);
              const canUpdate = currentAssignment?.accepted_at !== null && currentAssignment !== undefined && !currentAssignment.declined_at;
              const needsAcceptance = currentAssignment && workOrder.status !== "DONE" && !currentAssignment.accepted_at && !currentAssignment.declined_at;
              const overdue = workOrder.status !== "DONE" && workOrder.due_date < today;
              const canManageOrder = isManager || workOrder.created_by === session?.user.id;
              const phoneDigits = workOrder.contact_phone?.replace(/\D/g, "") ?? "";
              const isExpanded = expandedWorkOrderId === workOrder.id;
              const canReassignTo = employees.filter((employee) => !assignments.some((assignment) => assignment.user_id === employee.user_id));
              return               <article
                className={`panel work-order-card ${workOrderPopupId === workOrder.id ? "work-order-card-modal" : ""}`}
                id={`work-order-${workOrder.id}`}
                key={workOrder.id}
                role={workOrderPopupId === workOrder.id ? "dialog" : undefined}
                aria-modal={workOrderPopupId === workOrder.id ? true : undefined}
                aria-labelledby={workOrderPopupId === workOrder.id ? `work-order-title-${workOrder.id}` : undefined}
              >
                <div className="work-order-heading">
                  <div><span className="eyebrow">ZÁKAZKA</span><h2 id={`work-order-title-${workOrder.id}`}>{workOrder.title}</h2></div>
                  <span className={`status-pill work-order-status work-order-${workOrder.status.toLowerCase()}`}>{workOrderStatusName(workOrder.status)}</span>
                  <span className={`work-order-type-pill work-order-type-${workOrder.work_type.toLowerCase()}`}>{WORK_ORDER_TYPE_LABELS[workOrder.work_type]}</span>
                  {workOrderPopupId === workOrder.id && <button type="button" className="logout-button work-order-modal-close" aria-label="Zavrieť zákazku" onClick={() => {
                    setWorkOrderPopupId(null);
                    setExpandedWorkOrderId(null);
                  }}><X size={18} /></button>}
                </div>
                <div className="work-order-summary">
                  <span className={overdue ? "work-order-overdue" : ""}><CalendarDays size={14} />{dateLabel(`${workOrder.due_date}T12:00:00`)}{workOrder.starts_at ? ` · ${workOrder.starts_at.slice(0, 5)}` : workOrder.time_to_arrange ? " · dohodnúť čas" : ""}</span>
                  {currentAssignment?.declined_at && <span className="work-order-returned-label">Odmietnutá</span>}
                  {needsAcceptance && <span>Čaká na vaše rozhodnutie</span>}
                  <button type="button" className="button button-outline button-small" aria-expanded={isExpanded} onClick={() => setExpandedWorkOrderId((current) => current === workOrder.id ? null : workOrder.id)}>{isExpanded ? "Skryť podrobnosti" : "Zobraziť podrobnosti"}{isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}</button>
                </div>
                {needsAcceptance && <div className="work-order-accept-panel">
                  <span>Zákazka čaká na vaše potvrdenie.</span>
                  <div className="work-order-actions">
                    <button className="button button-primary button-small" disabled={busy} onClick={() => void acceptWorkOrder(workOrder.id)}>Prijať zákazku</button>
                    <button className="button button-danger button-small" disabled={busy} onClick={() => void rejectWorkOrder(workOrder.id)}>Odmietnuť zákazku</button>
                  </div>
                </div>}
                {canAssignWorkOrders && workOrder.status !== "DONE" && assignments.some((assignment) => assignment.declined_at && !assignment.reassigned_at) && <div className="work-order-reassign-panel">
                  <span>Zákazku odmietol zamestnanec: {assigneeMembers.filter(({ assignment }) => assignment.declined_at && !assignment.reassigned_at).map(({ member }) => member?.full_name || member?.email || "Zamestnanec").join(", ")}.</span>
                  {canReassignTo.length > 0
                    ? <form className="work-order-reassign-form" onSubmit={(event) => void reassignDeclinedWorkOrder(event, workOrder)}>
                      <select name="assignee_id" aria-label="Prideliť zákazku ďalšiemu zamestnancovi" defaultValue="" required><option value="" disabled>Vybrať zamestnanca</option>{canReassignTo.map((employee) => <option key={employee.user_id} value={employee.user_id}>{employee.full_name || employee.email}</option>)}</select>
                      <button className="button button-outline button-small" disabled={busy}>Prideliť inému</button>
                    </form>
                    : <small>Všetci dostupní zamestnanci už majú túto zákazku.</small>}
                </div>}
                {isExpanded && <>
                <div className="work-order-meta">
                  <span><ClipboardList size={14} />Typ zákazky: {WORK_ORDER_TYPE_LABELS[workOrder.work_type]}</span>
                  {workOrder.customer_name && <span><Users size={14} />Zákazník: {workOrder.customer_name}</span>}
                  <span><MapPin size={14} />{workOrder.address}</span>
                  <span className={overdue ? "work-order-overdue" : ""}><Clock3 size={14} />Termín: {dateLabel(`${workOrder.due_date}T12:00:00`)}{overdue ? " · po termíne" : ""}</span>
                  {workOrder.time_to_arrange
                    ? <span><Clock3 size={14} />Čas treba dohodnúť</span>
                    : (workOrder.starts_at || workOrder.ends_at) && <span><Clock3 size={14} />{workOrder.starts_at?.slice(0, 5) ?? "—"} – {workOrder.ends_at?.slice(0, 5) ?? "—"}</span>}
                  <span><Users size={14} />{assigneeMembers.length
                    ? assigneeMembers.map(({ assignment, member }) => `${member?.full_name || member?.email || "Bývalý zamestnanec"} · ${assignment.reassigned_at ? "priradenie ukončené" : assignment.declined_at ? "odmietnutá" : assignment.accepted_at ? "prijatá" : "čaká na prijatie"}`).join(", ")
                    : roster.find((member) => member.user_id === workOrder.assignee_id)?.full_name || roster.find((member) => member.user_id === workOrder.assignee_id)?.email || "Bývalý zamestnanec"}</span>
                </div>
                <p className="work-order-description">{workOrder.description}</p>
                <div className="work-order-actions">
                  <a className="button button-outline button-small" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(workOrder.address)}`} target="_blank" rel="noreferrer"><Navigation size={14} /> Navigovať</a>
                  <button type="button" className="button button-outline button-small" onClick={() => {
                    setWorkOrderPopupId(null);
                    setExpandedWorkOrderId(null);
                    setSelectedCalendarOrder(null);
                    setSelectedMeasurementOrderId(workOrder.id);
                    setSelectedMeasurementCustomerId(null);
                    setEditingMeasurement(null);
                    setMeasurementSavedRecordId(null);
                    setMeasurementWindowIndexes([0]);
                    setMeasurementSpaceModes({ 0: "dimensions" });
                    setError("");
                    setNotice("");
                    setPage("measurements");
                  }}><ArrowLeft size={14} /> Späť na zamerania</button>
                  {workOrder.contact_phone && <>
                    <a className="button button-outline button-small" href={`tel:${workOrder.contact_phone}`}><Phone size={14} /> Zavolať</a>
                    <a className="button button-outline button-small" href={`sms:${workOrder.contact_phone}`}><MessageCircle size={14} /> SMS</a>
                    <a className="button button-outline button-small" href={`https://wa.me/${phoneDigits}`} target="_blank" rel="noreferrer"><MessageCircle size={14} /> WhatsApp</a>
                  </>}
                  {canManageOrder && <button className="button button-outline button-small" onClick={() => {
                    if (editingOrderId === workOrder.id) {
                      setEditingOrderId(null);
                      return;
                    }
                    const availableEmployeeIds = new Set(employees.map((employee) => employee.user_id));
                    const activeAssigneeIds = assignments
                      .filter((assignment) => !assignment.declined_at && !assignment.reassigned_at
                        && availableEmployeeIds.has(assignment.user_id))
                      .map((assignment) => assignment.user_id);
                    setEditingAssigneeIds(activeAssigneeIds.length ? activeAssigneeIds : [""]);
                    setEditingOrderId(workOrder.id);
                  }}><Pencil size={14} /> Upraviť</button>}
                  {canUpdate && workOrder.status !== "DONE" && <button className="button button-outline button-small" onClick={() => setEditingScheduleOrderId((current) => current === workOrder.id ? null : workOrder.id)}><CalendarDays size={14} /> Upraviť termín</button>}
                  {canManageOrder && workOrder.status !== "DONE" && <button className="button button-outline button-small" disabled={busy} onClick={() => void completeWorkOrder(workOrder)}><CheckCircle2 size={14} /> Dokončené</button>}
                  {canManageOrder && <button className="button button-danger button-small" disabled={busy} onClick={() => void deleteWorkOrder(workOrder)}><Trash2 size={14} /> Vymazať</button>}
                </div>
                {editingOrderId === workOrder.id && <form className="work-order-edit-form form-stack" onSubmit={(event) => void saveWorkOrderDetails(event, workOrder)}>
                  <div className="form-grid">
                    <label className="field"><span>Názov zákazky</span><input name="title" defaultValue={workOrder.title} minLength={2} maxLength={140} required /></label>
                    <label className="field"><span>Adresa zákazky</span><input name="address" defaultValue={workOrder.address} minLength={2} maxLength={250} required /></label>
                    <label className="field"><span>Dátum</span><input type="date" name="due_date" defaultValue={workOrder.due_date} required /></label>
                    <label className="field"><span>Telefón</span><input type="tel" name="contact_phone" defaultValue={workOrder.contact_phone ?? ""} maxLength={40} /></label>
                    <label className="field"><span>Čas od</span><input type="time" name="starts_at" defaultValue={workOrder.starts_at?.slice(0, 5) ?? ""} /></label>
                    <label className="field"><span>Čas do</span><input type="time" name="ends_at" defaultValue={workOrder.ends_at?.slice(0, 5) ?? ""} /></label>
                  </div>
                  {canAssignWorkOrders && workOrder.status !== "DONE" && employees.length > 0 && <div className="field">
                    <span>Priradení pracovníci</span>
                    <div className="assignee-picker">
                      {editingAssigneeIds.map((assigneeId, index) => <div className="assignee-picker-row" key={`edit-assignee-${workOrder.id}-${index}`}>
                        <select name="assignee_ids" value={assigneeId} required onChange={(event) => setEditingAssigneeIds((current) => current.map((id, row) => row === index ? event.target.value : id))}>
                          <option value="">Vybrať zamestnanca</option>
                          {employees.filter((employee) => !editingAssigneeIds.includes(employee.user_id) || employee.user_id === assigneeId).map((employee) => <option key={employee.user_id} value={employee.user_id}>{employee.full_name || employee.email}</option>)}
                        </select>
                        {editingAssigneeIds.length > 1 && <button type="button" className="button button-outline button-small" aria-label="Odobrať pracovníka" onClick={() => setEditingAssigneeIds((current) => current.filter((_, row) => row !== index))}><X size={14} /></button>}
                      </div>)}
                      <button type="button" className="button button-outline button-small" onClick={() => setEditingAssigneeIds((current) => current.length < employees.length ? [...current, ""] : current)} disabled={editingAssigneeIds.length >= employees.length}><Plus size={14} /> Ďalší pracovník</button>
                    </div>
                  </div>}
                  {canAssignWorkOrders && workOrder.status !== "DONE" && employees.length === 0 && <p className="muted">Pracovníkov nemožno zmeniť, pretože firma nemá aktívnych zamestnancov.</p>}
                  <label className="permission-toggle"><input type="checkbox" name="time_to_arrange" defaultChecked={Boolean(workOrder.time_to_arrange)} /> Čas treba dohodnúť</label>
                  <label className="field"><span>Opis</span><textarea name="description" rows={3} defaultValue={workOrder.description} minLength={2} maxLength={4000} required /></label>
                  {error && <p className="form-error" role="alert">{error}</p>}
                  <div className="form-actions"><button type="button" className="button button-quiet" onClick={() => setEditingOrderId(null)}>Zrušiť</button><button className="button button-primary button-small" disabled={busy}>{busy ? "Ukladám…" : "Uložiť zmeny"}</button></div>
                </form>}
                {editingScheduleOrderId === workOrder.id && <form className="work-order-edit-form form-stack" onSubmit={(event) => void saveWorkOrderSchedule(event, workOrder)}>
                  <div className="form-grid">
                    <label className="field"><span>Termín</span><input type="date" name="due_date" defaultValue={workOrder.due_date} required /></label>
                    <label className="field"><span>Čas od <small>voliteľné</small></span><input type="time" name="starts_at" defaultValue={workOrder.starts_at?.slice(0, 5) ?? ""} /></label>
                    <label className="field"><span>Čas do <small>voliteľné</small></span><input type="time" name="ends_at" defaultValue={workOrder.ends_at?.slice(0, 5) ?? ""} /></label>
                  </div>
                  <label className="permission-toggle"><input type="checkbox" name="time_to_arrange" defaultChecked={Boolean(workOrder.time_to_arrange)} /> Čas treba dohodnúť</label>
                  {error && <p className="form-error" role="alert">{error}</p>}
                  <div className="form-actions"><button type="button" className="button button-quiet" onClick={() => setEditingScheduleOrderId(null)}>Zrušiť</button><button className="button button-primary button-small" disabled={busy}>{busy ? "Ukladám…" : "Uložiť termín"}</button></div>
                </form>}
                {(workOrder.employee_materials || workOrder.work_report || workOrder.employee_note) && <div className="work-order-report">
                  <strong>Výkaz zákazky</strong>
                  {workOrder.report_submitted_at && <small>Odoslaný {dateLabel(workOrder.report_submitted_at)}</small>}
                  {workOrder.employee_materials && <p><b>Použitý materiál:</b> {workOrder.employee_materials}</p>}
                  {workOrder.work_report && <p><b>Opis vykonanej práce:</b> {workOrder.work_report}</p>}
                  {workOrder.employee_note && <p><b>Poznámka:</b> {workOrder.employee_note}</p>}
                </div>}
                <div className="work-order-photo-groups">
                  {(["BEFORE", "AFTER"] as const).map((phase) => {
                    const phasePhotos = workOrderPhotos.filter((photo) => photo.work_order_id === workOrder.id && photo.phase === phase);
                    const pending = pendingWorkOrderPhotos[workOrder.id]?.[phase] ?? [];
                    return <section className="work-order-photo-group" key={phase}>
                      <div className="work-order-photo-heading">
                        <strong>{phase === "BEFORE" ? "Fotografie pri zákazke · pred prácou" : "Fotografie pri zákazke · po práci"}</strong>
                        <span>{phasePhotos.length}{pending.length ? ` + ${pending.length} čaká na nahratie` : ""} / {MAX_PHOTOS}</span>
                      </div>
                      {phasePhotos.length > 0 && <div className="work-order-photo-grid">{phasePhotos.map((photo) => <a href={photo.url} target="_blank" rel="noreferrer" key={photo.id} aria-label={`Otvoriť fotografiu ${photo.file_name}`}>
                        <img src={photo.url} alt={`${phase === "BEFORE" ? "Pred prácou" : "Po práci"}: ${photo.file_name}`} loading="lazy" />
                        <span>{photo.file_name}</span>
                      </a>)}</div>}
                      {pending.length > 0 && <ul className="pending-photo-list">{pending.map((file, index) => <li key={`${file.name}-${file.size}-${index}`}>
                        <span><Camera size={14} />{file.name}</span>
                        <button type="button" aria-label={`Odstrániť ${file.name}`} onClick={() => setPendingWorkOrderPhotos((current) => ({
                          ...current,
                          [workOrder.id]: {
                            BEFORE: current[workOrder.id]?.BEFORE ?? [],
                            AFTER: current[workOrder.id]?.AFTER ?? [],
                            [phase]: (current[workOrder.id]?.[phase] ?? []).filter((_, fileIndex) => fileIndex !== index),
                          },
                        }))}><X size={15} /></button>
                      </li>)}</ul>}
                      {canUpdate && <div className="work-order-photo-actions">
                        <label className="button button-outline button-small entry-photo-button"><Plus size={14} /> Pridať fotky k zákazke<input type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={busy || phasePhotos.length + pending.length >= MAX_PHOTOS} onChange={(event) => chooseWorkOrderPhotos(workOrder, phase, event)} /></label>
                        <label className="button button-outline button-small entry-photo-button"><Camera size={14} /> Odfotiť pri zákazke<input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" disabled={busy || phasePhotos.length + pending.length >= MAX_PHOTOS} onChange={(event) => chooseWorkOrderPhotos(workOrder, phase, event)} /></label>
                      </div>}
                    </section>;
                  })}
                </div>
                {canUpdate && <form className="work-order-update" onSubmit={(event) => void updateWorkOrder(event, workOrder.id)}>
                  <div className="work-order-update-fields">
                    <label className="field"><span>Stav zákazky</span><select name="status" defaultValue={workOrder.status === "ASSIGNED" ? "IN_PROGRESS" : workOrder.status}><option value="IN_PROGRESS">Rozpracované</option><option value="MEASURED">Zamerané</option><option value="WORKING">Pracuje sa</option><option value="DONE">Dokončené</option></select></label>
                    <label className="field"><span>Použitý materiál <small>voliteľné</small></span><textarea name="employee_materials" rows={2} maxLength={4000} defaultValue={workOrder.employee_materials ?? ""} placeholder="Materiály a množstvá…" /></label>
                    <label className="field"><span>Výkaz vykonanej práce <small>povinný pri dokončení</small></span><textarea name="work_report" rows={3} maxLength={4000} defaultValue={workOrder.work_report ?? ""} placeholder="Popíšte vykonané práce a výsledok…" /></label>
                    <label className="field"><span>Poznámka pre vlastníka <small>voliteľné</small></span><textarea name="employee_note" rows={2} maxLength={2000} defaultValue={workOrder.employee_note ?? ""} placeholder="Doplňujúca informácia k priebehu…" /></label>
                  </div>
                  {error && <p className="form-error" role="alert">{error}</p>}
                  <div className="form-actions"><button className="button button-primary button-small" disabled={busy}>{busy ? "Ukladám…" : workOrder.status === "DONE" ? "Uložiť výkaz" : "Uložiť výkaz zákazky"}</button></div>
                </form>}
                </>}
              </article>;
            })}</div>}
        </section>
        </>}
      {(selectedMeasurementOrderId || selectedMeasurementCustomerId || measurementCreatesCustomer) && (() => {
        const order = selectedMeasurementOrderId
          ? workOrders.find((workOrder) => workOrder.id === selectedMeasurementOrderId) ?? null
          : null;
        const measurementCustomer = (selectedMeasurementCustomerId
          ? customers.find((customer) => customer.id === selectedMeasurementCustomerId) ?? null
          : null) ?? (order?.customer_id
          ? customers.find((customer) => customer.id === order.customer_id) ?? null
          : null);
        if (selectedMeasurementOrderId && !order) return null;
        const editingCustomFields = editingMeasurement
          ? editingMeasurement.custom_fields?.configured
            ? editingMeasurement.custom_fields
            : measurementLegacyValues(editingMeasurement)
          : null;
        const fieldsForMeasurement = editingCustomFields?.fields ?? measurementFields;
        const measurementTypeForForm = editingMeasurement?.custom_fields?.type_id
          ? measurementTypes.find((type) => type.id === editingMeasurement.custom_fields?.type_id)
          : selectedMeasurementType;
        const contactDetails = measurementCustomer?.contact_details
          ?? (measurementCustomerContactLookup && measurementCustomerContactLookup.orderId === order?.id ? measurementCustomerContactLookup.details : null);
        const customerContacts = contactDetails ? getCustomerContacts(contactDetails) : { emails: [], phones: [] };
        const measurementCustomerContactsLoading = Boolean(order?.customer_id && !measurementCustomer
          && (measurementCustomerContactLookup?.orderId !== order.id || measurementCustomerContactLookup.loading));
        const includeCustomerEmail = measurementTypeForForm?.include_email !== false || Boolean(editingMeasurement?.customer_email);
        const includeCustomerPhone = measurementTypeForForm?.include_phone !== false || Boolean(editingMeasurement?.customer_phone);
        const activePhotoMeasurementId = measurementSavedRecordId ?? editingMeasurement?.id ?? null;
        const activeMeasurementPhotos = activePhotoMeasurementId
          ? measurementPhotos.filter((photo) => photo.measurement_id === activePhotoMeasurementId)
          : [];
        const closeMeasurementModal = () => {
          setSelectedMeasurementOrderId(null);
          setSelectedMeasurementCustomerId(null);
          setMeasurementCreatesCustomer(false);
          setMeasurementCreatedCustomer(null);
          setMeasurementSavedRecordId(null);
          setPendingMeasurementPhotos([]);
        };
        return <div className="modal-backdrop" onMouseDown={(event) => {
          if (event.target === event.currentTarget && !busy) closeMeasurementModal();
        }}>
          <section className="panel measurement-modal" role="dialog" aria-modal="true" aria-labelledby="measurement-title">
            <div className="modal-heading">
              <div><span className="eyebrow">{order ? "ZÁKAZKA · ZAMERANIA" : measurementCreatesCustomer ? "NOVÝ ZÁKAZNÍK · ZAMERANIE" : "ZÁKAZNÍK · ZAMERANIA"}</span><h2 id="measurement-title">{measurementCustomer?.full_name || order?.customer_name || order?.title || (measurementCreatesCustomer ? "Zákazník po zameraní" : "Zameranie")}</h2><p>{order ? (measurementCustomer?.full_name ? order.title : order.address) : measurementCreatesCustomer ? "Nový zákazník sa vytvorí pri uložení zamerania." : "Samostatné zameranie zákazníka"}</p><small className="measurement-type-badge">Typ: {editingMeasurement?.custom_fields?.type_name ?? measurementTypeForForm?.name ?? "Základné zameranie"}</small></div>
              <button type="button" className="logout-button" aria-label="Zavrieť zamerania" disabled={busy} onClick={closeMeasurementModal}><X size={18} /></button>
            </div>
            {canManageMeasurementTypes && <div className="measurement-settings-toggle">
              <button type="button" className="button button-outline button-small" disabled={measurementLoading || measurementSettingsBusy} onClick={() => {
                setDraftMeasurementFields(measurementFields.map((field) => ({ ...field, options: field.options?.map((option) => ({ ...option })) })));
                setShowMeasurementSettings((current) => !current);
                setError("");
              }}><Settings size={14} /> {showMeasurementSettings ? "Skryť nastavenia" : "Nastavenia parametrov"}</button>
            </div>}
            {showMeasurementSettings && canManageMeasurementTypes && renderMeasurementFieldEditor(
              `Parametre typu ${selectedMeasurementType?.name ?? "zamerania"}`,
              false,
              () => setShowMeasurementSettings(false),
            )}
            <section className="measurement-records">
              <div className="section-title-row"><div><h3>Uložené zamerania</h3><p>{order ? "Záznamy zostávajú uložené pri tejto zákazke." : "Záznamy zostávajú uložené pri tomto zákazníkovi."}</p></div><span className="count-pill">{workOrderMeasurements.length}</span></div>
              {measurementLoading
                ? <p className="muted">Načítavam zamerania…</p>
                : workOrderMeasurements.length === 0
                  ? <p className="muted">{order ? "K tejto zákazke ešte nie je uložené žiadne zameranie." : "K tomuto zákazníkovi ešte nie je uložené žiadne zameranie."}</p>
                  : <div className="measurement-record-list">{workOrderMeasurements.map((measurement) => <article className="measurement-record" key={measurement.id}>
                    {measurementPhotos.some((photo) => photo.measurement_id === measurement.id) && <div>
                      <strong className="measurement-photo-label">Fotografie zamerania · {measurementPhotos.filter((photo) => photo.measurement_id === measurement.id).length}</strong>
                      <div className="work-order-photo-grid measurement-photo-grid">{measurementPhotos.filter((photo) => photo.measurement_id === measurement.id).map((photo) => <a href={photo.url} target="_blank" rel="noreferrer" key={photo.id}>
                        <img src={photo.url} alt={`Zameranie: ${photo.file_name}`} loading="lazy" />
                        <span>{photo.file_name}</span>
                      </a>)}</div>
                    </div>}
                    <div className="measurement-record-heading"><strong>{measurement.custom_fields?.type_name && <span className="measurement-record-type">{measurement.custom_fields.type_name} · </span>}{measurement.custom_fields?.configured
                      ? (measurement.custom_fields?.fields ?? measurementFields).filter((field) => field.scope === "measurement" && measurement.custom_fields?.values?.[field.id] !== undefined)
                        .map((field) => `${field.label}: ${measurementFieldValueLabel(field, measurement.custom_fields?.values?.[field.id])}`).join(" · ") || "Záznam zo zamerania"
                      : `${MEASUREMENT_CONTROL_LABELS[measurement.control_type]} · ${measurement.color}`}</strong><small>{dateLabel(measurement.created_at)}</small></div>
                    {!measurement.custom_fields?.configured && <p>Typ boxu: {MEASUREMENT_BOX_LABELS[measurement.box_type]} · Typ špalety: {MEASUREMENT_REVEAL_LABELS[measurement.reveal_type]} · Bočnice: {measurement.side_panels ? "Áno" : "Nie"} · Počet ovládačov: {measurementControlsLabel(measurement.controls, measurement.controls_other)}</p>}
                    <ul>{measurement.windows.map((window, index) => <li key={`${measurement.id}-${index}`}><strong>{window.room}</strong> · {measurementSpaceSizeLabel(window)} · {measurement.custom_fields?.configured
                      ? (measurement.custom_fields?.fields ?? measurementFields).filter((field) => field.scope === "window" && measurement.custom_fields?.windows?.[index]?.[field.id] !== undefined)
                        .map((field) => `${field.label}: ${measurementFieldValueLabel(field, measurement.custom_fields?.windows?.[index]?.[field.id])}`).join(" · ") || "—"
                      : `Vodiaca lišta ${MEASUREMENT_GUIDE_LABELS[window.guide_type]}`}{window.note ? ` · Poznámka: ${window.note}` : ""}</li>)}</ul>
                    <div className="work-order-actions">
                      {order?.status !== "DONE" && <button type="button" className="button button-outline button-small" disabled={busy} onClick={() => {
                        setEditingMeasurement(measurement);
                        setMeasurementSavedRecordId(null);
                        setPendingMeasurementPhotos([]);
                        setMeasurementWindowIndexes(measurement.windows.map((_, index) => index));
                        setMeasurementSpaceModes(Object.fromEntries(measurement.windows.map((space, index) => [index, space.size_mode ?? "dimensions"])));
                        setError("");
                      }}><Pencil size={14} /> Upraviť</button>}
                      <button type="button" className="button button-outline button-small" onClick={() => downloadMeasurementReport(order, measurement, measurementCustomer, measurementFields)}><Download size={14} /> HTML</button>
                      <button type="button" className="button button-outline button-small" onClick={() => void downloadMeasurementPdf(order, measurement, measurementCustomer, measurementFields).catch((reason: unknown) => setError(`PDF sa nepodarilo vytvoriť: ${errorText(reason)}`))}><Download size={14} /> PDF</button>
                    </div>
                  </article>)}</div>}
            </section>
            {measurementCustomerContactsLoading
              ? <p className="muted">Načítavam kontaktné údaje zákazníka…</p>
              : <form key={`${editingMeasurement?.id ?? "new"}:${measurementDraftHydrationKey}`} className="measurement-form form-stack" onChange={(event) => saveMeasurementDraft(event.currentTarget)} onSubmit={(event) => void saveWorkOrderMeasurement(event, order, measurementCustomer)}>
              <div className="section-title-row"><div><h3>{measurementSavedRecordId ? "Záznam je uložený" : editingMeasurement ? "Upraviť zameranie" : "Nové zameranie"}</h3><p>{measurementSavedRecordId ? "Údaje sú uložené. Môžete zopakovať odoslanie alebo stiahnuť súbor." : order?.status === "DONE" ? "Záznamy dokončenej zákazky možno stiahnuť, ale nie upravovať." : "Vyplňte technické údaje a rozmery jednotlivých priestorov. Rozpracované údaje sa automaticky ukladajú do tohto zariadenia."}</p></div></div>
              {measurementCreatesCustomer && <div className="form-grid measurement-new-customer-fields">
                <label className="field"><span>Meno zákazníka *</span><input name="measurement_new_customer_name" minLength={2} maxLength={160} autoComplete="name" defaultValue={measurementDraft?.values.measurement_new_customer_name ?? ""} required disabled={busy || Boolean(measurementSavedRecordId)} /></label>
                <label className="field"><span>Adresa zákazky / lokalita <small>voliteľná</small></span><input name="measurement_new_customer_location" minLength={2} maxLength={250} defaultValue={measurementDraft?.values.measurement_new_customer_location ?? ""} placeholder="Ulica, obec" disabled={busy || Boolean(measurementSavedRecordId)} /></label>
                {isCompanyOwner && <label className="field"><span>Obchodník</span><select name="measurement_new_customer_salesperson_id" defaultValue={defaultMeasurementSalespersonId} required disabled={busy || Boolean(measurementSavedRecordId)}>
                  {activeSalespeople.map((salesperson) => <option key={salesperson.user_id} value={salesperson.user_id}>{salesperson.full_name || salesperson.email}</option>)}
                </select></label>}
              </div>}
              <fieldset className="measurement-fieldset" disabled={busy || measurementLoading || Boolean(measurementSavedRecordId)}>
                <div className="form-grid">
                  {fieldsForMeasurement.filter((field) => field.active && field.scope === "measurement").map((field) => {
                    const value = editingCustomFields?.values?.[field.id];
                    return <label className="field" key={field.id}><span>{field.label}{field.required && " *"}</span>
                      {field.type === "select" || field.type === "boolean"
                        ? <select name={`measurement_field_${field.id}`} defaultValue={measurementDraft?.values[`measurement_field_${field.id}`] ?? String(value ?? "")} required={field.required}>
                          <option value="">Vyberte</option>
                          {field.type === "boolean"
                            ? <><option value="true">Áno</option><option value="false">Nie</option></>
                            : (field.options ?? []).map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                        </select>
                        : <input name={`measurement_field_${field.id}`} type={field.type} inputMode={field.type === "number" ? "decimal" : undefined} maxLength={field.type === "text" ? 1000 : undefined} defaultValue={measurementDraft?.values[`measurement_field_${field.id}`] ?? String(value ?? "")} required={field.required} />}
                    </label>;
                  })}
                </div>
                <div className="measurement-windows">
                  <div className="section-title-row"><div><h3>Priestory</h3><p>Najviac 50 položiek v jednom zázname.</p></div></div>
                  {measurementWindowIndexes.map((index, row) => <div className="measurement-window" key={index}>
                    <div className="measurement-window-heading"><strong>Priestor {row + 1}</strong>{row > 0 && <button type="button" className="button button-quiet button-small" onClick={() => {
                      setMeasurementWindowIndexes((current) => current.filter((value) => value !== index));
                      setMeasurementSpaceModes((current) => {
                        const next = { ...current };
                        delete next[index];
                        return next;
                      });
                    }}>Odobrať</button>}</div>
                    <div className="form-grid">
                      <label className="field"><span>Priestor</span><input name={`window_room_${index}`} maxLength={160} defaultValue={measurementDraft?.values[`window_room_${index}`] ?? editingMeasurement?.windows[index]?.room ?? ""} placeholder="napr. Obývačka – ľavé okno" required /></label>
                      <label className="field"><span>Spôsob zadania</span><select name={`window_size_mode_${index}`} value={measurementSpaceModes[index] ?? editingMeasurement?.windows[index]?.size_mode ?? "dimensions"} onChange={(event) => {
                        const mode = event.target.value as "dimensions" | "area";
                        setMeasurementSpaceModes((current) => ({ ...current, [index]: mode }));
                      }}>
                        <option value="dimensions">Šírka a výška</option>
                        <option value="area">Plocha v m²</option>
                      </select></label>
                      {(measurementSpaceModes[index] ?? editingMeasurement?.windows[index]?.size_mode ?? "dimensions") === "area"
                        ? <label className="field"><span>Plocha (m²)</span><input type="number" inputMode="decimal" name={`window_area_${index}`} min="0.01" max="999999" step="0.01" defaultValue={measurementDraft?.values[`window_area_${index}`] ?? (editingMeasurement?.windows[index]?.size_mode === "area" ? editingMeasurement.windows[index].area ?? "" : "")} required /></label>
                        : <>
                          <label className="field"><span>Šírka (mm)</span><input type="number" inputMode="numeric" name={`window_width_${index}`} min="1" max="99999" step="1" defaultValue={measurementDraft?.values[`window_width_${index}`] ?? (editingMeasurement?.windows[index]?.size_mode === "area" ? "" : editingMeasurement?.windows[index]?.width ?? "")} required /></label>
                          <label className="field"><span>Výška (mm)</span><input type="number" inputMode="numeric" name={`window_height_${index}`} min="1" max="99999" step="1" defaultValue={measurementDraft?.values[`window_height_${index}`] ?? (editingMeasurement?.windows[index]?.size_mode === "area" ? "" : editingMeasurement?.windows[index]?.height ?? "")} required /></label>
                        </>}
                      {fieldsForMeasurement.filter((field) => field.active && field.scope === "window").map((field) => {
                        const value = editingCustomFields?.windows?.[index]?.[field.id]
                          ?? (field.id === "guide_type" ? editingMeasurement?.windows[index]?.guide_type : undefined);
                        return <label className="field" key={field.id}><span>{field.label}{field.required && " *"}</span>
                          {field.type === "select" || field.type === "boolean"
                            ? <select name={`window_field_${field.id}_${index}`} defaultValue={measurementDraft?.values[`window_field_${field.id}_${index}`] ?? String(value ?? "")} required={field.required}>
                              <option value="">Vyberte</option>
                              {field.type === "boolean"
                                ? <><option value="true">Áno</option><option value="false">Nie</option></>
                                : (field.options ?? []).map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                            </select>
                            : <input name={`window_field_${field.id}_${index}`} type={field.type} inputMode={field.type === "number" ? "decimal" : undefined} maxLength={field.type === "text" ? 1000 : undefined} defaultValue={measurementDraft?.values[`window_field_${field.id}_${index}`] ?? String(value ?? "")} required={field.required} />}
                        </label>;
                      })}
                      <label className="field measurement-window-note"><span>Poznámka <small>voliteľná</small></span><input name={`window_note_${index}`} maxLength={1000} defaultValue={measurementDraft?.values[`window_note_${index}`] ?? editingMeasurement?.windows[index]?.note ?? ""} /></label>
                    </div>
                    <button type="button" className="button button-outline button-small" disabled={measurementWindowIndexes.length >= 50} onClick={() => {
                      const nextIndex = Math.max((editingMeasurement?.windows.length ?? 0) - 1, ...measurementWindowIndexes) + 1;
                      setMeasurementWindowIndexes((current) => [...current, nextIndex]);
                      setMeasurementSpaceModes((current) => ({ ...current, [nextIndex]: "dimensions" }));
                    }}><Plus size={14} /> Pridať priestor</button>
                  </div>)}
                </div>
              </fieldset>
              {order?.status !== "DONE" && <section className="measurement-photo-section">
                <div className="section-title-row"><div><h3>Fotografie zamerania</h3><p>Fotografie sa uložia priamo k tomuto záznamu · najviac {MAX_PHOTOS}.</p></div><span className="count-pill">{activeMeasurementPhotos.length + pendingMeasurementPhotos.length} / {MAX_PHOTOS}</span></div>
                {pendingMeasurementPhotos.length > 0 && <ul className="pending-photo-list">{pendingMeasurementPhotos.map((file, index) => <li key={`${file.name}-${file.size}-${index}`}>
                  <span><Camera size={14} />{file.name}</span>
                  <button type="button" aria-label={`Odobrať ${file.name} zo zamerania`} onClick={() => setPendingMeasurementPhotos((current) => current.filter((_, fileIndex) => fileIndex !== index))}><X size={15} /></button>
                </li>)}</ul>}
                <div className="work-order-photo-actions">
                  <label className="button button-outline button-small entry-photo-button"><Plus size={14} /> Pridať fotky do zamerania<input type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={busy || activeMeasurementPhotos.length + pendingMeasurementPhotos.length >= MAX_PHOTOS} onChange={chooseMeasurementPhotos} /></label>
                  <label className="button button-outline button-small entry-photo-button"><Camera size={14} /> Odfotiť zameranie<input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" disabled={busy || activeMeasurementPhotos.length + pendingMeasurementPhotos.length >= MAX_PHOTOS} onChange={chooseMeasurementPhotos} /></label>
                </div>
              </section>}
              {(includeCustomerEmail || includeCustomerPhone) && <div className="form-grid">
                {includeCustomerEmail && <label className="field"><span>Email zákazníka <small>voliteľný</small></span><input type="email" name="customer_email" maxLength={254} disabled={busy || Boolean(measurementSavedRecordId)} defaultValue={measurementDraft?.values.customer_email ?? (editingMeasurement ? editingMeasurement.customer_email ?? "" : customerContacts.emails[0] ?? "")} placeholder="zakaznik@email.sk" /></label>}
                {includeCustomerPhone && <label className="field"><span>Telefón <small>voliteľný</small></span><input type="tel" name="customer_phone" maxLength={40} disabled={busy || Boolean(measurementSavedRecordId)} defaultValue={measurementDraft?.values.customer_phone ?? (editingMeasurement ? editingMeasurement.customer_phone ?? "" : customerContacts.phones[0] ?? order?.contact_phone ?? "")} placeholder="+421 900 000 000" /></label>}
              </div>}
              {error && <p className="form-error" role="alert">{error}</p>}
              <div className="form-actions">
                <button type="button" className="button button-quiet" disabled={busy} onClick={closeMeasurementModal}>Zavrieť</button>
                {editingMeasurement && !measurementSavedRecordId && <button type="button" className="button button-quiet" disabled={busy} onClick={() => {
                  setEditingMeasurement(null);
                  setMeasurementWindowIndexes([0]);
                  setMeasurementSpaceModes({});
                }}>Zrušiť úpravu</button>}
                <button className="button button-outline" name="measurement_action" value="DOWNLOAD" disabled={busy || measurementLoading || order?.status === "DONE" && !measurementSavedRecordId}>{busy ? "Ukladám…" : measurementSavedRecordId ? "Stiahnuť uložený záznam" : "Uložiť a stiahnuť HTML"}</button>
                <button className="button button-primary button-small" name="measurement_action" value="EMAIL" disabled={busy || measurementLoading || order?.status === "DONE" && !measurementSavedRecordId}>{busy ? "Ukladám…" : measurementSavedRecordId ? "Znova poslať na môj email" : "Uložiť a poslať na môj email"}</button>
              </div>
            </form>}
          </section>
        </div>;
      })()}
      {selectedCalendarOrder && <div className="modal-backdrop" onMouseDown={(event) => {
        if (event.target === event.currentTarget) setSelectedCalendarOrder(null);
      }}>
        <section className="panel detail-modal" role="dialog" aria-modal="true" aria-labelledby="calendar-order-title">
          <div className="modal-heading"><div><span className="eyebrow">ZÁKAZKA</span><h2 id="calendar-order-title">{selectedCalendarOrder.title}</h2></div><button className="logout-button" aria-label="Zavrieť podrobnosti" onClick={() => setSelectedCalendarOrder(null)}><X size={18} /></button></div>
          <p><MapPin size={15} /> {selectedCalendarOrder.address}</p>
          <p><CalendarDays size={15} /> {dateLabel(`${selectedCalendarOrder.due_date}T12:00:00`)} · {calendarOrderTime(selectedCalendarOrder)}</p>
          <p><Users size={15} /> {calendarAssignees(selectedCalendarOrder).map((member) => member.full_name || member.email).join(", ") || "Bez priradeného zamestnanca"}</p>
          <p className="work-order-description"><strong>Poznámka / opis:</strong> {selectedCalendarOrder.description}</p>
          <p><strong>Zákazník:</strong> V údajoch zákazky nie je uvedený.</p>
          {selectedCalendarOrder.contact_phone && <p><Phone size={15} /> {selectedCalendarOrder.contact_phone}</p>}
          <div className="work-order-actions">
            <a className="button button-outline button-small" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(selectedCalendarOrder.address)}`} target="_blank" rel="noreferrer"><Navigation size={14} /> Navigovať</a>
            {selectedCalendarOrder.contact_phone && <a className="button button-outline button-small" href={`tel:${selectedCalendarOrder.contact_phone}`}><Phone size={14} /> Zavolať</a>}
          </div>
          <div className="form-actions"><button className="button button-quiet" onClick={() => setSelectedCalendarOrder(null)}>Zavrieť</button><button className="button button-primary button-small" onClick={() => {
            const orderId = selectedCalendarOrder.id;
            setSelectedCalendarOrder(null);
            setWorkOrderTab("ALL");
            setExpandedWorkOrderId(orderId);
            setWorkOrderPopupId(orderId);
            window.setTimeout(() => document.getElementById(`work-order-${orderId}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 0);
          }}>Otvoriť zákazku</button></div>
        </section>
      </div>}
      {selectedCalendarAbsence && <div className="modal-backdrop" onMouseDown={(event) => {
        if (event.target === event.currentTarget) setSelectedCalendarAbsence(null);
      }}>
        <section className="panel detail-modal" role="dialog" aria-modal="true" aria-labelledby="calendar-absence-title">
          <div className="modal-heading"><div><span className="eyebrow">SCHVÁLENÁ NEPRÍTOMNOSŤ</span><h2 id="calendar-absence-title">{ABSENCE_TYPE_LABELS[selectedCalendarAbsence.type]}</h2></div><button className="logout-button" aria-label="Zavrieť podrobnosti neprítomnosti" onClick={() => setSelectedCalendarAbsence(null)}><X size={18} /></button></div>
          <p><CalendarDays size={15} /> {dateLabel(`${selectedCalendarAbsence.start_date}T12:00:00`)}{selectedCalendarAbsence.end_date !== selectedCalendarAbsence.start_date ? ` – ${dateLabel(`${selectedCalendarAbsence.end_date}T12:00:00`)}` : ""}{selectedCalendarAbsence.start_time && selectedCalendarAbsence.end_time ? ` · ${selectedCalendarAbsence.start_time.slice(0, 5)} – ${selectedCalendarAbsence.end_time.slice(0, 5)}` : " · celý deň"}</p>
          <p><Users size={15} /> {roster.find((member) => member.user_id === selectedCalendarAbsence.user_id)?.full_name || roster.find((member) => member.user_id === selectedCalendarAbsence.user_id)?.email || "Zamestnanec"}</p>
          {selectedCalendarAbsence.note && <p className="calendar-google-event-description">{selectedCalendarAbsence.note}</p>}
          <div className="form-actions"><button className="button button-quiet" onClick={() => setSelectedCalendarAbsence(null)}>Zavrieť</button></div>
        </section>
      </div>}
      {selectedGoogleCalendarEvent && <div className="modal-backdrop" onMouseDown={(event) => {
        if (event.target === event.currentTarget) setSelectedGoogleCalendarEvent(null);
      }}>
        <section className="panel detail-modal" role="dialog" aria-modal="true" aria-labelledby="google-calendar-event-title">
          <div className="modal-heading"><div><span className="eyebrow">GOOGLE KALENDÁR · IBA NA ČÍTANIE</span><h2 id="google-calendar-event-title">{selectedGoogleCalendarEvent.summary || "Udalosť Google Kalendára"}</h2></div><button className="logout-button" aria-label="Zavrieť podrobnosti" onClick={() => setSelectedGoogleCalendarEvent(null)}><X size={18} /></button></div>
          <p><CalendarDays size={15} /> {selectedGoogleCalendarEvent.start.date
            ? `${dateLabel(`${selectedGoogleCalendarEvent.start.date}T12:00:00`)}${googleCalendarEventDateRange(selectedGoogleCalendarEvent).end !== selectedGoogleCalendarEvent.start.date ? ` – ${dateLabel(`${googleCalendarEventDateRange(selectedGoogleCalendarEvent).end}T12:00:00`)}` : ""} · celý deň`
            : selectedGoogleCalendarEvent.start.dateTime
              ? new Intl.DateTimeFormat("sk-SK", { dateStyle: "medium", timeStyle: "short" }).format(new Date(selectedGoogleCalendarEvent.start.dateTime)) + (selectedGoogleCalendarEvent.end.dateTime ? ` – ${new Intl.DateTimeFormat("sk-SK", { dateStyle: "medium", timeStyle: "short" }).format(new Date(selectedGoogleCalendarEvent.end.dateTime))}` : "")
              : "Čas udalosti nie je uvedený"}</p>
          {selectedGoogleCalendarEvent.location && <p><MapPin size={15} /> {selectedGoogleCalendarEvent.location}</p>}
          {selectedGoogleCalendarEvent.description && <p className="calendar-google-event-description">{selectedGoogleCalendarEvent.description}</p>}
          <div className="form-actions">
            {selectedGoogleCalendarEvent.htmlLink && <a className="button button-outline button-small" href={selectedGoogleCalendarEvent.htmlLink} target="_blank" rel="noreferrer">Otvoriť v Google Kalendári</a>}
            <button className="button button-quiet" onClick={() => setSelectedGoogleCalendarEvent(null)}>Zavrieť</button>
          </div>
        </section>
      </div>}
      </section>
    );
  };

  const renderTrips = () => (
    <section className="content-page">
      <header className="dashboard-title-row">
        <div><span className="eyebrow">CESTOVNÝ VÝKAZ</span><h1>Výkaz jázd</h1><p>Vzdialenosť vypočítaná po cestách na Slovensku; kilometre možno upraviť ručne.</p></div>
        <button className="button button-primary" onClick={() => openVehicleTripForm()}><Plus size={16} /> Zaznamenať jazdu</button>
      </header>
      {tripNotice && <p className="invite-success" role="status">{tripNotice}</p>}
      {showTripForm && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy && !tripMapBusy) setShowTripForm(false);
      }}>
      <section className="panel trip-create-panel work-order-create-modal" role="dialog" aria-modal="true" aria-labelledby="trip-form-title">
        <div className="modal-heading"><div><span className="eyebrow">CESTOVNÝ VÝKAZ</span><h2 id="trip-form-title"><MapPin size={17} /> {editingTrip ? "Upraviť záznam jazdy" : "Zaznamenať jazdu"}</h2><p>Vypočítame cestnú vzdialenosť z miesta odchodu a cieľa.</p></div><button type="button" className="logout-button" aria-label="Zavrieť formulár jazdy" disabled={busy || tripMapBusy} onClick={() => setShowTripForm(false)}><X size={18} /></button></div>
        <form key={editingTrip?.id ?? "new-trip"} className="form-stack trip-form" onSubmit={(event) => void saveVehicleTrip(event)}>
          <div className="form-grid">
            <label className="field"><span>Dátum jazdy</span><input type="date" name="trip_date" defaultValue={editingTrip?.trip_date ?? localDateKey(new Date().toISOString())} required /></label>
            <label className="field"><span>Priradiť k zákazke <small>voliteľné</small></span><select name="work_order_id" defaultValue={editingTrip?.work_order_id ?? ""} onChange={(event) => {
              const order = workOrders.find((item) => item.id === event.target.value);
              if (order) {
                setTripDestination(order.address);
                setTripMapDistance(null);
                setTripDistanceSource("MANUAL");
                setTripDistance("");
                setTripNotice("");
              }
            }}><option value="">Bez zákazky</option>{workOrders.filter((order) => order.assignee_id === session?.user.id || (order.assignees ?? []).some((assignment) => assignment.user_id === session?.user.id)).map((order) => <option key={order.id} value={order.id}>{order.title}</option>)}</select></label>
            <label className="field"><span>Miesto odchodu</span><input value={tripOrigin} onChange={(event) => {
              setTripOrigin(event.target.value);
              setTripMapDistance(null);
              setTripDistanceSource("MANUAL");
              setTripDistance("");
              setTripNotice("");
            }} disabled={tripMapBusy} minLength={2} maxLength={250} placeholder="napr. Hlavná 1, Bratislava" required /></label>
            <label className="field"><span>Cieľ jazdy</span><input value={tripDestination} onChange={(event) => {
              setTripDestination(event.target.value);
              setTripMapDistance(null);
              setTripDistanceSource("MANUAL");
              setTripDistance("");
              setTripNotice("");
            }} disabled={tripMapBusy} minLength={2} maxLength={250} placeholder="napr. Námestie 1, Trnava" required /></label>
          </div>
          <label className="checkbox-line trip-roundtrip"><input type="checkbox" checked={tripRoundTrip} onChange={(event) => {
            const nextRoundTrip = event.target.checked;
            setTripRoundTrip(nextRoundTrip);
            if (!nextRoundTrip) { setTripDifferentReturn(false); setTripReturnDestination(""); }
            if (tripMapDistance !== null && (tripDistanceSource === "MAP" || tripDistanceSource === "MAP_EDITED")) {
              setTripDistance((nextRoundTrip ? tripMapDistance * 2 : tripMapDistance).toFixed(2));
              setTripDistanceSource("MAP");
            }
          }} disabled={tripMapBusy} /><span>Spiatočná jazda (návrat na miesto odchodu)</span></label>
          {tripRoundTrip && <label className="checkbox-line trip-roundtrip"><input type="checkbox" checked={tripDifferentReturn} onChange={(event) => {
            setTripDifferentReturn(event.target.checked);
            setTripMapDistance(null);
            setTripDistanceSource("MANUAL");
            setTripDistance("");
          }} disabled={tripMapBusy} /><span>Pri návrate iný cieľ ako miesto odchodu</span></label>}
          {tripRoundTrip && tripDifferentReturn && <label className="field"><span>Cieľ spiatočnej jazdy</span><input value={tripReturnDestination} onChange={(event) => {
            setTripReturnDestination(event.target.value);
            setTripMapDistance(null);
            setTripDistanceSource("MANUAL");
            setTripDistance("");
          }} disabled={tripMapBusy} minLength={2} maxLength={250} placeholder="napr. sídlo firmy" /></label>}
          <section className="entry-photo-picker">
            <div className="entry-photo-heading"><span><strong>Zastávky na trase</strong><small>voliteľné, najviac 10</small></span></div>
            {tripStops.map((stop, index) => <div className="form-grid" key={`stop-${index}`}>
              <label className="field"><span>Zastávka {index + 1}</span><input value={stop} onChange={(event) => {
                const next = [...tripStops];
                next[index] = event.target.value;
                setTripStops(next);
                setTripMapDistance(null);
                setTripDistanceSource("MANUAL");
                setTripDistance("");
              }} disabled={tripMapBusy} minLength={2} maxLength={250} /></label>
              <button type="button" className="button button-outline button-small" onClick={() => setTripStops((current) => current.filter((_, stopIndex) => stopIndex !== index))} disabled={tripMapBusy}><X size={14} /> Odstrániť</button>
            </div>)}
            {tripStops.length < 10 && <button type="button" className="button button-outline button-small" onClick={() => setTripStops((current) => [...current, ""])} disabled={tripMapBusy}><Plus size={14} /> Pridať zastávku</button>}
          </section>
          <div className="trip-map-controls">
            <button type="button" className="button button-outline" disabled={tripMapBusy || busy} onClick={() => void calculateVehicleTripRoute()}>
              <MapPin size={15} />{tripMapBusy ? "Počítam trasu…" : "Vypočítať trasu cez OpenStreetMap"}
            </button>
            {tripMapDistance !== null && <span>Jednosmerne podľa mapy: {hoursLabel(tripMapDistance)} km</span>}
          </div>
          <div className="form-grid">
            <label className="field"><span>Celková vzdialenosť v km</span><input type="number" inputMode="decimal" min="0.01" max="2000" step="0.01" value={tripDistance} onChange={(event) => {
              setTripDistance(event.target.value);
              setTripDistanceSource(tripMapDistance === null ? "MANUAL" : "MAP_EDITED");
            }} placeholder="Vypočítajte alebo zadajte ručne" required /></label>
            <label className="field"><span>Poznámka <small>voliteľné</small></span><input name="note" defaultValue={editingTrip?.note ?? ""} maxLength={2000} placeholder="Účel jazdy alebo doplňujúce informácie" /></label>
          </div>
          <p className="trip-map-notice">Pri výpočte odošleme zadané adresy službám OpenStreetMap Nominatim a OSRM na vyhľadanie miesta a cestnej trasy. Ak mapa zlyhá, kilometre možno zadať alebo opraviť ručne. Mapové údaje: <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a>.</p>
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="form-actions"><button type="button" className="button button-quiet" disabled={busy || tripMapBusy} onClick={() => setShowTripForm(false)}>Zrušiť</button><button className="button button-primary" disabled={busy || tripMapBusy}>{editingTrip ? <Pencil size={15} /> : <Plus size={15} />}{busy ? "Ukladám…" : editingTrip ? "Uložiť zmeny" : "Uložiť jazdu"}</button></div>
        </form>
      </section>
      </div>}
      <section className="records-section">
        <div className="section-title-row">
          <div><h2><Clock3 size={17} /> Moje jazdy</h2><p>Spolu za mesiac: <strong>{hoursLabel(monthVehicleTrips.reduce((sum, trip) => sum + Number(trip.distance_km), 0))} km</strong></p></div>
          <label className="field history-month-field"><span>Mesiac</span><input type="month" value={tripMonth} max={localDateKey(new Date().toISOString()).slice(0, 7)} onChange={(event) => setTripMonth(event.target.value)} /></label>
        </div>
        {monthVehicleTrips.length === 0
          ? <div className="panel empty-state"><span className="soft-icon"><MapPin size={19} /></span><strong>Za tento mesiac tu nie sú jazdy</strong><p>Pridajte prvú jazdu na cestovný výkaz.</p></div>
          : <div className="trip-list">{monthVehicleTrips.map((trip) => {
            const order = workOrders.find((item) => item.id === trip.work_order_id);
            return <article className="panel trip-card" key={trip.id}>
              <div className="trip-card-heading"><strong>{dateLabel(`${trip.trip_date}T12:00:00`)}</strong><strong>{hoursLabel(Number(trip.distance_km))} km</strong></div>
              <p>{trip.origin} {trip.stops?.map((stop, index) => <span key={index}><ArrowRight size={14} /> {stop} </span>)}<ArrowRight size={14} /> {trip.destination}{trip.return_destination && <><ArrowRight size={14} /> {trip.return_destination}</>}</p>
              <div className="trip-card-footer"><span>{trip.is_round_trip ? "Spiatočná jazda" : "Jednosmerná jazda"} · {trip.distance_source === "MANUAL" ? "Zadané ručne" : trip.distance_source === "MAP_EDITED" ? "Mapa · ručne upravené" : "OpenStreetMap"}</span>{order && <span>{order.title}</span>}</div>
              {trip.note && <small>{trip.note}</small>}
              {trip.user_id === session?.user.id && <div className="trip-card-actions">
                <button className="button button-outline button-small" disabled={busy} onClick={() => openVehicleTripForm(trip)}><Pencil size={13} /> Upraviť</button>
                <button className="button button-danger button-small" disabled={busy} onClick={() => void deleteVehicleTrip(trip)}><Trash2 size={13} /> Vymazať</button>
              </div>}
            </article>;
          })}</div>}
      </section>
    </section>
  );

  const renderReports = () => {
    const attendanceHours = filteredReportAttendanceShifts.reduce((sum, shift) => sum + attendanceDuration(
      shift,
      attendanceBreaks.filter((pause) => pause.shift_id === shift.id),
      attendanceNow,
      monthBounds(attendanceMonth).start.getTime(),
      monthBounds(attendanceMonth).end.getTime(),
    ), 0);
    const mileageTotal = filteredReportVehicleTrips.reduce((sum, trip) => sum + Number(trip.distance_km), 0);
    return (
      <section className="content-page">
        <header className="dashboard-title-row">
          <div><span className="eyebrow">MESAČNÝ REPORT</span><h1>Exporty a reporty</h1><p>Vyberte jedného zamestnanca a druh údajov pre samostatný export.</p></div>
          <div className="report-heading-actions">
            <button className="button button-outline" onClick={exportMonthlyCsv}><Download size={16} /> Exportovať do Excelu (CSV)</button>
            <button className="button button-primary" onClick={printDataReport}><Printer size={16} /> Exportovať PDF</button>
          </div>
        </header>
        <section className="report-filter panel">
          <label className="field"><span>Obdobie reportu</span><input type="month" value={attendanceMonth} max={localDateKey(new Date().toISOString()).slice(0, 7)} onChange={(event) => setAttendanceMonth(event.target.value)} /></label>
          <label className="field"><span>Zamestnanec</span><select value={reportEmployeeId} onChange={(event) => setReportEmployeeId(event.target.value)}><option value="ALL">Všetci zamestnanci</option>{roster.filter((member) => member.role === "EMPLOYEE" || member.is_employee).map((member) => <option key={member.id} value={member.user_id}>{member.full_name || member.email}</option>)}</select></label>
          <label className="field"><span>Druh údajov</span><select value={reportDataType} onChange={(event) => {
            const value = event.target.value;
            if (value === "ALL" || value === "ATTENDANCE" || value === "TRIPS" || value === "WORK_ORDERS") setReportDataType(value);
          }}><option value="ALL">Všetky údaje</option><option value="ATTENDANCE">Dochádzka</option><option value="TRIPS">Výkazy jázd</option><option value="WORK_ORDERS">Výkazy zákaziek</option></select></label>
          <div><small>Odpracovaný čas</small><strong>{durationLabel(attendanceHours)}</strong></div>
          <div><small>Najazdené kilometre</small><strong>{hoursLabel(mileageTotal)} km</strong></div>
          <div><small>Výkazy zákaziek</small><strong>{filteredReportWorkOrders.length}</strong></div>
        </section>
        {reportDataType === "ALL" && <section className="records-section">
          <div className="section-title-row"><div><h2><Users size={17} /> Súhrn podľa zamestnanca</h2><p>{attendanceMonthLabel}</p></div><span className="count-pill">{filteredReportEmployeeSummary.length} zamestnancov</span></div>
          {filteredReportEmployeeSummary.length
            ? <div className="panel report-table-wrap"><table className="report-table"><thead><tr><th>Zamestnanec</th><th>Zmeny</th><th>Odpracovaný čas</th><th>Jazdy</th><th>Km</th><th>Výkazy</th></tr></thead><tbody>{filteredReportEmployeeSummary.map((summary) => <tr key={summary.member.id}>
              <td>{summary.member.full_name || summary.member.email}</td><td>{summary.shiftCount}</td><td>{durationLabel(summary.workedMilliseconds)}</td><td>{summary.tripCount}</td><td>{hoursLabel(summary.distanceKm)}</td><td>{summary.reportCount}</td>
            </tr>)}</tbody></table></div>
            : <div className="panel employee-hours-empty">Za vybraný mesiac nie sú údaje.</div>}
        </section>}
        {reportDataType === "ATTENDANCE" && <section className="records-section">
          <div className="section-title-row"><div><h2><Clock3 size={17} /> Dochádzka zamestnancov</h2><p>{attendanceMonthLabel}</p></div><span className="count-pill">{filteredReportAttendanceShifts.length} zmien</span></div>
          {filteredReportAttendanceShifts.length
            ? <div className="panel report-table-wrap"><table className="report-table"><thead><tr><th>Zamestnanec</th><th>Dátum</th><th>Od – do</th><th>Prestávky</th><th>Čistý čas</th></tr></thead><tbody>{filteredReportAttendanceShifts.map((shift) => {
              const member = roster.find((item) => item.user_id === shift.user_id);
              const pauses = attendanceBreaks.filter((pause) => pause.shift_id === shift.id);
              return <tr key={shift.id}><td>{member?.full_name || member?.email || ""}</td><td>{dateLabel(shift.started_at)}</td><td>{timeLabel(shift.started_at)} – {shift.ended_at ? timeLabel(shift.ended_at) : "Prebieha"}</td><td>{pauses.map((pause) => `${timeLabel(pause.started_at)}–${pause.ended_at ? timeLabel(pause.ended_at) : "prebieha"}`).join(", ") || "—"}</td><td>{durationLabel(attendanceDuration(shift, pauses, attendanceNow, monthBounds(attendanceMonth).start.getTime(), monthBounds(attendanceMonth).end.getTime()))}</td></tr>;
            })}</tbody></table></div>
            : <div className="panel employee-hours-empty">Za vybraný mesiac nie je dochádzka.</div>}
        </section>}
        {reportDataType !== "ATTENDANCE" && <section className="records-section">
          <div className="section-title-row"><div><h2><ClipboardList size={17} /> Súhrn podľa zákazky</h2><p>Kilometre viazané na zákazku a odovzdané výkazy.</p></div><span className="count-pill">{filteredReportOrderSummary.length} zákaziek</span></div>
          {filteredReportOrderSummary.length
            ? <div className="panel report-table-wrap"><table className="report-table"><thead><tr><th>Zákazka</th><th>Pracovník</th>{reportDataType !== "WORK_ORDERS" && <><th>Jazdy</th><th>Km</th></>}{reportDataType !== "TRIPS" && <th>Výkazy</th>}</tr></thead><tbody>{filteredReportOrderSummary.map((summary) => <tr key={summary.order.id}>
              <td>{summary.order.title}</td><td>{summary.employee?.full_name || summary.employee?.email || "Bývalý zamestnanec"}</td>{reportDataType !== "WORK_ORDERS" && <><td>{summary.tripCount}</td><td>{hoursLabel(summary.distanceKm)}</td></>}{reportDataType !== "TRIPS" && <td>{summary.reportCount}</td>}
            </tr>)}</tbody></table></div>
            : <div className="panel employee-hours-empty">V tomto mesiaci nie sú zákazky s výkazom ani priradenými jazdami.</div>}
        </section>}
        {reportDataType !== "ATTENDANCE" && reportDataType !== "TRIPS" && <section className="records-section">
          <div className="section-title-row"><div><h2><ClipboardList size={17} /> Výkazy odovzdané v mesiaci</h2><p>Materiál a vykonaná práca zákaziek.</p></div><span className="count-pill">{filteredReportWorkOrders.length} výkazov</span></div>
          {filteredReportWorkOrders.length
            ? <div className="work-order-list">{filteredReportWorkOrders.map((order) => {
              const employee = roster.find((member) => member.user_id === order.assignee_id);
              return <article className="panel work-order-report-card" key={order.id}>
                <div><strong>{order.title}</strong><small>{employee?.full_name || employee?.email || "Bývalý zamestnanec"} · {dateLabel(order.updated_at)}</small></div>
                {order.employee_materials && <p><b>Použitý materiál:</b> {order.employee_materials}</p>}
                {order.work_report && <p><b>Výkaz práce:</b> {order.work_report}</p>}
                {order.employee_note && <p><b>Poznámka:</b> {order.employee_note}</p>}
              </article>;
            })}</div>
            : <div className="panel employee-hours-empty">Za tento mesiac neboli odovzdané pracovné výkazy.</div>}
        </section>
        }
      </section>
    );
  };

  const renderProfile = () => {
    const isGoogleAuthUser = session?.user.app_metadata?.provider === "google"
      || session?.user.identities?.some((identity) => identity.provider === "google") === true;
    return (
      <section className="content-page">
      <header className="dashboard-title-row"><div><span className="eyebrow">OSOBNÉ NASTAVENIA</span><h1>Môj profil</h1><p>Upravte zobrazované meno a nastavenia účtu.</p></div></header>
      <form className="panel form-panel form-stack profile-form" onSubmit={(event) => void saveProfile(event)}>
        <label className="field"><span>Meno a priezvisko</span><input value={profileFullName} onChange={(event) => setProfileFullName(event.target.value)} minLength={2} maxLength={120} required /></label>
        <label className="field"><span>Prihlasovací e-mail</span><input value={session?.user.email ?? ""} readOnly /></label>
        {error && <p className="form-error" role="alert">{error}</p>}
        {notice && <p className="invite-success" role="status">{notice}</p>}
        <div className="form-actions"><button className="button button-primary" disabled={busy}>{busy ? "Ukladám…" : "Uložiť profil"}</button></div>
      </form>
      {!isGoogleAuthUser && <form className="panel form-panel form-stack profile-form" onSubmit={(event) => void changeProfilePassword(event)}>
        <div><h2>Zmena hesla</h2><p className="muted">Zadajte aktuálne heslo a nastavte si nové.</p></div>
        <label className="field"><span>Aktuálne heslo</span><input type="password" value={profileCurrentPassword} onChange={(event) => setProfileCurrentPassword(event.target.value)} autoComplete="current-password" required /></label>
        <label className="field"><span>Nové heslo</span><input type="password" value={profileNewPassword} onChange={(event) => setProfileNewPassword(event.target.value)} minLength={6} autoComplete="new-password" required /></label>
        <label className="field"><span>Potvrdiť nové heslo</span><input type="password" value={profileNewPasswordConfirmation} onChange={(event) => setProfileNewPasswordConfirmation(event.target.value)} minLength={6} autoComplete="new-password" required /></label>
        {profilePasswordError && <p className="form-error" role="alert">{profilePasswordError}</p>}
        {profilePasswordNotice && <p className="invite-success" role="status">{profilePasswordNotice}</p>}
        <div className="form-actions"><button className="button button-primary" disabled={busy}>{busy ? "Mením heslo…" : "Zmeniť heslo"}</button></div>
      </form>}
      {client && session && <PushNotificationSettings client={client} userId={session.user.id} />}
      <section className="panel form-panel account-actions">
        <div><h2>Prihlasovací účet</h2><p>Aktuálne ste prihlásený ako {session?.user.email ?? "—"}.</p></div>
        <div className="form-actions">
          <button className="button button-outline" onClick={() => void switchAccount()} disabled={busy}>Prepnúť účet</button>
          <button className="button button-danger" onClick={() => void signOut()} disabled={busy}><LogOut size={16} /> Odhlásiť sa</button>
        </div>
      </section>
      {isManager && activeMembership && <section className={`panel plan-card ${activeMembership.company.plan !== "FREE" ? "plan-card-pro" : ""}`}>
        <div className="plan-card-copy">
          <span className="eyebrow">{activeMembership.company.pro_trial_ends_at ? "SKÚŠOBNÁ VERZIA PRO" : activeMembership.company.plan !== "FREE" ? "AKTÍVNA LICENCIA" : "BEZPLATNÝ PLÁN"}</span>
          <h2>Workena {COMPANY_PLAN_LABELS[activeMembership.company.plan]}</h2>
          <p>{activeMembership.company.pro_trial_ends_at
            ? `Pro je zdarma do ${dateLabel(activeMembership.company.pro_trial_ends_at)}. Potom sa firma automaticky vráti na Free; platba sa nestrhne.`
            : activeMembership.company.plan !== "FREE"
              ? `Firemný priestor používa licenciu ${COMPANY_PLAN_LABELS[activeMembership.company.plan]}.`
              : activeMembership.company.pro_trial_started_at
                ? "Skúšobná verzia sa skončila. Firma používa Free; platenú licenciu si môžete objednať nižšie."
                : `Používate ${roster.filter((member) => member.active && (member.role === "EMPLOYEE" || member.role === "ACCOUNTANT" && member.is_employee)).length} z 2 zamestnaneckých miest.`}</p>
        </div>
        <div className="plan-card-price"><strong>{activeMembership.company.pro_trial_ends_at ? "Zdarma" : COMPANY_PLAN_LABELS[activeMembership.company.plan]}</strong><span>{activeMembership.company.pro_trial_ends_at ? "30-dňová skúška" : activeMembership.company.plan !== "FREE" ? "stav účtu" : "aktuálny účet"}</span></div>
        {isCompanyOwner && activeMembership.active && activeMembership.company.plan === "FREE" && !activeMembership.company.pro_trial_started_at && <div className="form-actions"><button className="button button-primary" disabled={busy} onClick={() => void startProTrial()}>{busy ? "Aktivujem…" : "Vyskúšať Pro na 30 dní"}</button></div>}
        <p className="plan-card-note">{activeMembership.company.pro_trial_ends_at
          ? "Bez platobnej karty a bez automatického účtovania. Po skúške si môžete platený plán objednať samostatne."
          : activeMembership.company.pro_trial_started_at
            ? "Skúšobnú verziu možno využiť iba raz na jednu firmu."
            : "Licenciu prideľuje správca Workena po potvrdení platby. Skúšobnú verziu Pro možno využiť raz na firmu."}</p>
      </section>}
      {isManager && <section className="pricing-proposal">
        <header className="pricing-proposal-heading">
          <div><span className="eyebrow">NA TESTOVANIE SO ZÁKAZNÍKMI</span><h2>Návrh balíkov a cien</h2></div>
          <p>Navrhované ceny na overenie záujmu. Konečné sumy vrátane DPH 23 %: Basic 19 €, Pro 39 € a Team 69 € mesačne. Nejde o potvrdený priemer slovenského trhu ani o aktuálne dostupné predplatné.</p>
        </header>
        {gopayTestMessage && <p className="invite-success" role="status">{gopayTestMessage}</p>}
        <div className="pricing-proposal-grid">
          <article className="panel pricing-proposal-card">
            <div><span className="pricing-proposal-name">Basic</span><strong>19 €<small> / mes.</small></strong></div>
            <p>Zamestnanci, úlohy a základná evidencia.</p>
            <p className="muted"><small>{PLAN_FEATURE_NOTES.BASIC}</small></p>
            <button className="button button-outline button-small" onClick={() => setPreviewPlan("BASIC")} disabled={busy}>Zobraziť platobné údaje</button>
          </article>
          <article className="panel pricing-proposal-card pricing-proposal-featured">
            <div><span className="pricing-proposal-name">Pro</span><strong>39 €<small> / mes.</small></strong></div>
            <p>Dochádzka, výkazy, exporty a reporty.</p>
            <p className="muted"><small>{PLAN_FEATURE_NOTES.PRO}</small></p>
            <button className="button button-outline button-small" onClick={() => setPreviewPlan("PRO")} disabled={busy}>Zobraziť platobné údaje</button>
          </article>
          <article className="panel pricing-proposal-card">
            <div><span className="pricing-proposal-name">Team</span><strong>69 €<small> / mes.</small></strong></div>
            <p>Viac tímov, zákazky, pokročilé reporty a oprávnenia.</p>
            <p className="muted"><small>{PLAN_FEATURE_NOTES.TEAM}</small></p>
            <button className="button button-outline button-small" onClick={() => setPreviewPlan("TEAM")} disabled={busy}>Zobraziť platobné údaje</button>
          </article>
        </div>
        {previewPlan && <section className="panel payment-instructions">
          <div className="payment-instructions-copy">
            <span className="eyebrow">BANKOVÝ PREVOD · {PAYMENT_PLAN_DETAILS[previewPlan].name.toUpperCase()}</span>
            <h3>Platobné údaje pre plán {PAYMENT_PLAN_DETAILS[previewPlan].name}</h3>
            <p>Toto je iba náhľad platobných údajov k návrhovej cene vrátane DPH 23 %, nie záväzná objednávka. Žiadosť o licenciu sa odošle správcovi Workena až po kliknutí na tlačidlo nižšie.</p>
            <dl>
              <div><dt>Príjemca</dt><dd>{PAYMENT_BENEFICIARY}</dd></div>
              <div><dt>IBAN</dt><dd>{PAYMENT_IBAN}</dd></div>
              <div><dt>Suma za 1 mesiac</dt><dd>{PAYMENT_PLAN_DETAILS[previewPlan].amount.toFixed(2).replace(".", ",")} €</dd></div>
              <div><dt>Správa</dt><dd>Workena {PAYMENT_PLAN_DETAILS[previewPlan].name}</dd></div>
            </dl>
          </div>
          <div className="form-actions">
            <button className="button button-quiet" onClick={() => setPreviewPlan("")}>Zavrieť náhľad</button>
            <button className="button button-primary" disabled={busy} onClick={() => void createPaymentRequest(previewPlan)}>Požiadať o licenciu</button>
            {isCompanyOwner && GOPAY_TEST_MODE && <button className="button button-outline" disabled={busy} onClick={() => void startGoPayTestPayment(previewPlan)}>Testovať mesačné GoPay opakovanie</button>}
          </div>
          {isCompanyOwner && <p className="payment-pending-note">GoPay sandbox testuje opakovanú mesačnú platbu. Prvá testovacia platba prebehne hneď; v sandboxe sa nič nestrhne z reálnej karty, licencia sa neaktivuje a nevznikne produkčné predplatné.</p>}
        </section>}
        {selectedPaymentRequest && <section className="panel payment-instructions">
          <div className="payment-instructions-copy">
            <span className="eyebrow">BANKOVÝ PREVOD · {PAYMENT_PLAN_DETAILS[selectedPaymentRequest.plan].name.toUpperCase()}</span>
            <h3>Dokončite platbu prevodom</h3>
            <p>Údaje z QR kódu si pred odoslaním skontrolujte v bankovej aplikácii. Zobrazená cena je konečná suma vrátane DPH 23 %.</p>
            <dl>
              <div><dt>Príjemca</dt><dd>{PAYMENT_BENEFICIARY}</dd></div>
              <div><dt>IBAN</dt><dd>{PAYMENT_IBAN}</dd></div>
              <div><dt>Suma za 1 mesiac</dt><dd>{Number(selectedPaymentRequest.amount_eur).toFixed(2).replace(".", ",")} €</dd></div>
              <div><dt>Variabilný symbol</dt><dd>{selectedPaymentRequest.variable_symbol}</dd></div>
              <div><dt>Správa</dt><dd>Workena {PAYMENT_PLAN_DETAILS[selectedPaymentRequest.plan].name}</dd></div>
            </dl>
            <p className="payment-pending-note">Ide o jednorazový prevod za jeden mesiac, nie o opakované strhávanie. Stav: {selectedPaymentRequest.status === "PENDING" ? "Čaká na ručné potvrdenie správcom Workena." : selectedPaymentRequest.status === "CONFIRMED" ? "Platba bola potvrdená správcom Workena." : "Žiadosť bola zamietnutá."} Vytvorenie QR kódu ani odoslanie prevodu automaticky nemení váš plán.</p>
          </div>
          <div className="payment-qr">
            <QRCodeSVG
              value={`SPD*1.0*ACC:${PAYMENT_IBAN}*AM:${Number(selectedPaymentRequest.amount_eur).toFixed(2)}*CC:EUR*X-VS:${selectedPaymentRequest.variable_symbol}*MSG:Workena ${PAYMENT_PLAN_DETAILS[selectedPaymentRequest.plan].name}*RN:${PAYMENT_BENEFICIARY}`}
              size={192}
              level="M"
              marginSize={4}
              title="QR platba Workena"
            />
            <span>QR platba (SPAYD)</span>
          </div>
        </section>}
        {paymentRequests.length > 0 && <div className="payment-request-list" aria-label="Žiadosti o platbu">
          <strong>Žiadosti o platbu</strong>
          {paymentRequests.map((request) => <button key={request.id} className={`payment-request-item ${request.id === selectedPaymentRequestId ? "active" : ""}`} onClick={() => setSelectedPaymentRequestId(request.id)}>
            <span>{PAYMENT_PLAN_DETAILS[request.plan].name} · VS {request.variable_symbol}</span>
            <span>{request.status === "PENDING" ? "Čaká na potvrdenie" : request.status === "CONFIRMED" ? "Potvrdená" : "Zamietnutá"}</span>
          </button>)}
        </div>}
        <p className="pricing-proposal-note">Ceny sú naďalej návrhom na testovanie, nie aktívnou ponukou. Platbu overuje správca Workena ručne; automatická aktivácia predplatného nie je zapnutá.</p>
      </section>}
      {activeMembership?.role === "OWNER" && <section className="panel form-panel form-stack">
        <div className="panel-heading"><div><h2><Building2 size={17} /> Fakturačné údaje firmy</h2><p>Údaje sa použijú na vystavenie faktúry za licenciu.</p></div></div>
        <form className="form-stack" onSubmit={(event) => void saveCompanyBillingDetails(event)}>
          <div className="form-grid">
            <label className="field"><span>Fakturačný názov firmy</span><input value={billingName} onChange={(event) => setBillingName(event.target.value)} maxLength={160} placeholder="Obchodné meno s.r.o." /></label>
            <label className="field"><span>IČO</span><input value={billingIco} onChange={(event) => setBillingIco(event.target.value)} maxLength={20} /></label>
            <label className="field"><span>DIČ</span><input value={billingDic} onChange={(event) => setBillingDic(event.target.value)} maxLength={20} /></label>
            <label className="field"><span>IČ DPH <small>voliteľné</small></span><input value={billingIcDph} onChange={(event) => setBillingIcDph(event.target.value)} maxLength={20} /></label>
          </div>
          <label className="field"><span>Fakturačná adresa</span><textarea rows={2} value={billingAddress} onChange={(event) => setBillingAddress(event.target.value)} maxLength={300} placeholder="Ulica, mesto, PSČ" /></label>
          <div className="form-actions"><button className="button button-primary" disabled={busy}>{busy ? "Ukladám…" : "Uložiť fakturačné údaje"}</button></div>
        </form>
      </section>}
      {activeMembership?.role === "OWNER" && <section className="panel form-panel form-stack">
        <div className="panel-heading"><div><h2><Plus size={17} /> Pridať ďalšiu firmu</h2><p>Maximálny počet firiem podľa balíka: Free a Basic {PLAN_COMPANY_LIMIT.FREE}, Pro {PLAN_COMPANY_LIMIT.PRO}, Team {PLAN_COMPANY_LIMIT.TEAM}. Aktuálny balík: {COMPANY_PLAN_LABELS[activeMembership.company.plan]} (max. {PLAN_EMPLOYEE_LIMIT[activeMembership.company.plan] ?? "neobmedzene"} zamestnancov). Na ďalšiu firmu nad rámec balíka Free bude potrebná zodpovedajúca licencia.</p></div></div>
        <form className="form-stack" onSubmit={(event) => void createAdditionalCompany(event)}>
          <label className="field"><span>Názov novej firmy</span><input name="name" value={newCompanyName} onChange={(event) => setNewCompanyName(event.target.value)} minLength={2} maxLength={120} placeholder="napr. Workena s.r.o. — pobočka" required /></label>
          <div className="form-grid">
            <label className="field"><span>Fakturačný názov firmy</span><input name="billing_name" defaultValue={billingName} maxLength={200} required /></label>
            <label className="field"><span>IČO</span><input name="billing_ico" defaultValue={billingIco} maxLength={20} required /></label>
            <label className="field"><span>DIČ</span><input name="billing_dic" defaultValue={billingDic} maxLength={20} required /></label>
            <label className="field"><span>IČ DPH <small>voliteľné</small></span><input name="billing_ic_dph" defaultValue={billingIcDph} maxLength={20} /></label>
          </div>
          <label className="field"><span>Fakturačná adresa</span><textarea name="billing_address" rows={2} defaultValue={billingAddress} maxLength={400} required /></label>
          {error && <p className="form-error" role="alert">{error}</p>}
          {notice && <p className="invite-success" role="status">{notice}</p>}
          <div className="form-actions"><button className="button button-primary" disabled={busy}><Plus size={15} />{busy ? "Zakladám…" : "Založiť firmu"}</button></div>
        </form>
      </section>}
    </section>
    );
  };

  const renderAdmin = () => (
    <section className="content-page">
      <header className="dashboard-title-row"><div><span className="eyebrow">SPRÁVA PLATFORMY</span><h1>Administrácia</h1><p>Prehľad všetkých zaevidovaných firiem a správa licencií.</p></div><span className="count-pill">{adminCompanies.length} firiem</span></header>
      {adminNotice && <p className="invite-success" role="status">{adminNotice}</p>}
      {adminError && <p className="form-error" role="alert">{adminError}</p>}
      <section className="panel form-panel form-stack">
        <div className="panel-heading"><div><h2><CalendarDays size={17} /> Odstávka kvôli aktualizácii</h2><p>Pošle e-mail všetkým firmám s vyplneným e-mailom vlastníka.</p></div></div>
        {adminMaintenanceOpen
          ? <form className="form-stack" onSubmit={(event) => void adminBroadcastMaintenance(event)}>
            <div className="form-grid">
              <label className="field"><span>Od</span><input type="datetime-local" name="starts_at" required /></label>
              <label className="field"><span>Do</span><input type="datetime-local" name="ends_at" required /></label>
            </div>
            <label className="field"><span>Dôvod <small>voliteľné</small></span><textarea name="reason" rows={2} maxLength={500} placeholder="napr. Aktualizácia a opravy aplikácie" /></label>
            <div className="form-actions"><button type="button" className="button button-quiet" onClick={() => setAdminMaintenanceOpen(false)}>Zrušiť</button><button className="button button-primary" disabled={adminBusy}>{adminBusy ? "Odosielam…" : "Odoslať všetkým firmám"}</button></div>
          </form>
          : <button className="button button-outline" onClick={() => setAdminMaintenanceOpen(true)}>Naplánovať odstávku</button>}
      </section>
      {adminCompanies.length === 0
        ? <div className="panel empty-state"><span className="soft-icon"><Building2 size={19} /></span><strong>Zatiaľ tu nie sú žiadne firmy</strong><p>Keď si niekto založí firemný priestor, zobrazí sa tu.</p></div>
        : <div className="work-order-list">{adminCompanies.map((company) => <article className="panel work-order-card" key={company.company_id}>
          <div className="work-order-heading">
            <div><span className="eyebrow">FIRMA</span><h2>{company.name}</h2></div>
            <span className={`status-pill work-order-status work-order-${company.plan.toLowerCase()}`}>{COMPANY_PLAN_LABELS[company.plan]}</span>
          </div>
          <div className="work-order-meta">
            <span><Users size={14} />{company.owner_name || company.owner_email || "Neznámy vlastník"}</span>
            <span><ClipboardList size={14} />{company.member_count} aktívnych členov</span>
            <span><CalendarDays size={14} />Založená {dateLabel(company.created_at)}</span>
            {company.selected_plan && <span>Požadovaný balík: {PAYMENT_PLAN_DETAILS[company.selected_plan].name}</span>}
          </div>
          {company.pending_payment_id && <div className="work-order-accept-panel">
            <span>Čaká platba {company.pending_payment_plan ? PAYMENT_PLAN_DETAILS[company.pending_payment_plan].name : ""} · {Number(company.pending_payment_amount).toFixed(2).replace(".", ",")} € · VS {company.pending_payment_variable_symbol}</span>
            <div className="attendance-clock-actions">
              <button className="button button-primary button-small" disabled={adminBusy} onClick={() => void adminReviewPaymentRequest(company, true)}>Potvrdiť platbu</button>
              <button className="button button-outline button-small" disabled={adminBusy} onClick={() => void adminReviewPaymentRequest(company, false)}>Zamietnuť</button>
              <button className="button button-outline button-small" disabled={adminBusy || !company.owner_email} onClick={() => void adminSendPaymentReminder(company)}>Poslať upomienku</button>
            </div>
          </div>}
          <div className="form-actions">
            <label className="field admin-plan-field"><span>Licencia</span><select value={company.plan} disabled={adminBusy} onChange={(event) => void adminSetCompanyPlan(company.company_id, event.target.value as CompanyPlan)}>
              <option value="FREE">Free</option>
              <option value="BASIC">Basic</option>
              <option value="PRO">Pro</option>
              <option value="TEAM">Team</option>
            </select></label>
            <button className="button button-outline button-small" disabled={!company.owner_email} onClick={() => setAdminEmailTargetId((current) => current === company.company_id ? null : company.company_id)}>Poslať e-mail firme</button>
            <button className="button button-danger button-small" disabled={adminBusy} onClick={() => void adminDeleteCompany(company.company_id, company.name)}>Vymazať firmu</button>
          </div>
          {adminEmailTargetId === company.company_id && <form className="form-stack" onSubmit={(event) => void adminSendCustomEmail(company, event)}>
            <label className="field"><span>Predmet</span><input name="subject" minLength={2} maxLength={200} required /></label>
            <label className="field"><span>Text správy</span><textarea name="message" rows={4} minLength={2} maxLength={4000} required /></label>
            <div className="form-actions"><button type="button" className="button button-quiet button-small" onClick={() => setAdminEmailTargetId(null)}>Zrušiť</button><button className="button button-primary button-small" disabled={adminBusy}>{adminBusy ? "Odosielam…" : "Odoslať e-mail"}</button></div>
          </form>}
        </article>)}</div>}
    </section>
  );

  const renderCompanyJoinRequests = () => isManager && joinRequests.length > 0 && (
    <section className="panel invite-panel">
      <div className="panel-heading"><div><h2><Users size={17} /> Žiadosti o vstup</h2><p>Nové žiadosti o pripojenie do firmy.</p></div><span className="count-pill">{joinRequests.length} čaká</span></div>
      <div className="member-list">{joinRequests.map((request) => <div className="member-row" key={request.id}>
        <span className="avatar">{initials(request.full_name || request.email)}</span>
        <span className="member-name"><strong>{request.full_name || request.email}</strong><small>{request.email}</small></span>
        <button className="button button-primary button-small" disabled={busy} onClick={() => void reviewCompanyJoinRequest(request, true)}>Prijať</button>
        <button className="button button-danger button-small" disabled={busy} onClick={() => void reviewCompanyJoinRequest(request, false)}>Odstrániť</button>
      </div>)}</div>
    </section>
  );

  const renderDashboardAnnouncements = () => <section className="panel assignment-notice-panel team-announcement-dashboard">
    <div className="panel-heading"><div><h2><Megaphone size={17} /> Čo je nové?</h2><p>Oznamy a dôležité informácie pre tím.</p></div><span className="count-pill">{teamAnnouncements.length} oznamov</span></div>
    {teamAnnouncements.length > 0
      ? <div className="team-announcement-list">{teamAnnouncements.map((announcement) => <article className="team-announcement" key={announcement.id}>
        <div className="team-announcement-heading"><strong>{announcement.title}</strong><small>{dateLabel(announcement.created_at)}</small></div>
        <p>{announcement.body}</p>
      </article>)}</div>
      : <p className="assignment-notice-empty">Momentálne nie sú žiadne nové oznamy.</p>}
  </section>;

  const editingAnnouncement = teamAnnouncements.find((announcement) => announcement.id === editingAnnouncementId) ?? null;

  const renderTeam = () => (
    <section className="content-page">
      <header className="dashboard-title-row"><div><span className="eyebrow">FIREMNÝ PRIESTOR</span><h1>Tím</h1><p>{isManager ? "Správa členov a ich prístupu k údajom firmy." : "Členovia tímu a oznamy pre obchodný tím."}</p></div></header>
      <div className="team-layout">
        {renderCompanyJoinRequests()}
        {canAccessTeam && <section className="panel team-announcements-panel">
          <div className="panel-heading"><div><h2><Megaphone size={17} /> Oznamy tímu</h2><p>Oznamy sa zobrazia všetkým členom v časti Čo je nové.</p></div><span className="count-pill">{teamAnnouncements.length} oznamov</span></div>
          <form key={editingAnnouncement?.id ?? "new-announcement"} className="team-announcement-form" onSubmit={(event) => void createTeamAnnouncement(event)}>
            <div className="section-title-row"><div><h3>{editingAnnouncement ? "Upraviť oznam" : "Pridať oznam"}</h3><p>{editingAnnouncement ? "Zmeny sa zobrazia všetkým členom tímu." : "Nový oznam sa zobrazí v časti Čo je nové."}</p></div></div>
            <label className="field"><span>Názov oznamu</span><input name="title" maxLength={160} defaultValue={editingAnnouncement?.title ?? ""} placeholder="napr. Zmena pracovného času" /></label>
            <label className="field"><span>Informácia pre tím</span><textarea name="body" rows={3} maxLength={4000} defaultValue={editingAnnouncement?.body ?? ""} placeholder="Napíšte oznam alebo dôležitú informáciu…" /></label>
            {error && <p className="form-error" role="alert">{error}</p>}
            <div className="form-actions">
              {editingAnnouncement && <button type="button" className="button button-quiet" disabled={busy} onClick={() => setEditingAnnouncementId(null)}>Zrušiť úpravu</button>}
              <button type="submit" className="button button-primary" disabled={busy}>{busy ? "Ukladám…" : editingAnnouncement ? "Uložiť zmeny" : "Zverejniť oznam"}</button>
            </div>
          </form>
          {teamAnnouncements.length > 0 && <div className="team-announcement-list">{teamAnnouncements.map((announcement) => <article className="team-announcement" key={announcement.id}>
            <div className="team-announcement-heading"><strong>{announcement.title}</strong><div className="team-announcement-actions"><small>{dateLabel(announcement.created_at)}</small><button type="button" className="button button-outline button-small" disabled={busy} onClick={() => {
              setEditingAnnouncementId(announcement.id);
              setError("");
              setNotice("");
            }}>Upraviť</button></div></div>
            <p>{announcement.body}</p>
          </article>)}</div>}
        </section>}
        <section className="panel team-panel">
          <div className="panel-heading"><div><h2><Users size={17} /> Členovia tímu</h2><p>Prístup majú iba aktívni členovia firmy.</p></div><span className="count-pill">{roster.filter((member) => member.active).length} členov</span></div>
          <div className="member-list">{roster.filter((member) => member.active).map((member) => <div className="member-row" key={member.id}>
            <span className="avatar">{initials(member.full_name || member.email)}</span>
            <span className="member-name"><strong>{member.full_name || member.email}</strong><small>{member.email}</small></span>
            <span className={`status-pill role-${member.role.toLowerCase()}`}>{memberRoleLabel(member)}</span>
            {member.role !== "OWNER" && (activeMembership?.role === "OWNER" || member.role === "EMPLOYEE") && <button className="logout-button" aria-label={`Odstrániť ${member.email}`} onClick={() => void removeMember(member)} disabled={busy}><X size={16} /></button>}
          </div>)}</div>
        </section>
        {isManager && <section className="panel invite-panel">
          <div className="panel-heading"><div><h2><Plus size={17} /> Pridať člena</h2><p>Existujúci účet pridáme hneď, novému používateľovi pošleme pozvánku e-mailom.</p></div></div>
          <form className="invite-form" onSubmit={(event) => void addMember(event)}>
            <label className="field"><span>Meno a priezvisko</span><input type="text" name="full_name" autoComplete="name" minLength={1} maxLength={120} placeholder="Jana Nováková" required /></label>
            <label className="field"><span>E-mail</span><input type="email" name="email" autoComplete="email" maxLength={320} placeholder="meno@firma.sk" required /></label>
            <label className="field"><span>Typ člena</span><select name="member_type" value={newMemberType} onChange={(event) => setNewMemberType(event.target.value)}>
              <option value="EMPLOYEE">Zamestnanec</option>
              <option value="EXTERNAL_EMPLOYEE">Zamestnanec externý</option>
              <option value="EMPLOYED_ACCOUNTANT">Účtovník zamestnaný</option>
              <option value="EXTERNAL_ACCOUNTANT">Účtovník externý</option>
              {activeMembership?.role === "OWNER" && <option value="MANAGER">Vedúci</option>}
            </select></label>
            {["EMPLOYEE", "EMPLOYED_ACCOUNTANT"].includes(newMemberType) && <label className="permission-toggle"><input type="checkbox" name="is_minor" /> Mladistvý (prestávka po 4,5 h)</label>}
            <button className="button button-primary" disabled={busy}>Pridať do tímu</button>
          </form>
        </section>}
      </div>
      {isManager && <section className="panel form-panel form-stack">
        <div className="panel-heading"><div><h2><ShieldCheck size={17} /> Práva členov tímu</h2><p>Účtovník môže byť zároveň zamestnancom. Úlohy vedúcich určujú, ku ktorým firemným údajom a úkonom má člen prístup.</p></div></div>
        <div className="member-list">{roster.filter((member) => member.active && (member.role === "EMPLOYEE" || member.role === "ACCOUNTANT" || member.role === "MANAGER" || member.role === "OWNER" && member.user_id === session?.user.id)).map((member) => <div className="member-row permissions-member-row" key={member.id}>
          <span className="avatar">{initials(member.full_name || member.email)}</span>
          <span className="member-name"><strong>{member.full_name || member.email}</strong><small>{member.email}</small></span>
          {(member.role === "EMPLOYEE" || member.role === "ACCOUNTANT") && <select value={member.role} disabled={busy} onChange={(event) => void updateMemberRole(member, event.target.value as Role)}>
              <option value="EMPLOYEE">Zamestnanec</option>
              <option value="ACCOUNTANT">Účtovník</option>
            </select>}
          <label className="permission-toggle"><input type="checkbox" checked={member.role === "EMPLOYEE" || Boolean(member.is_employee)} disabled={busy || member.role === "EMPLOYEE"} onChange={(event) => void updateMemberPermissions(member, "is_employee", event.target.checked)} /> Zamestnanec</label>
          {member.role === "EMPLOYEE" && <label className="permission-toggle"><input type="checkbox" checked={Boolean(member.is_external)} disabled={busy} onChange={(event) => void updateMemberPermissions(member, "is_external", event.target.checked)} /> Externý (bez odpočítania prestávky)</label>}
          {(member.role === "EMPLOYEE" || member.is_employee) && <label className="permission-toggle"><input type="checkbox" checked={Boolean(member.is_minor)} disabled={busy || Boolean(member.is_external)} onChange={(event) => void updateMemberPermissions(member, "is_minor", event.target.checked)} /> Mladistvý (prestávka po 4,5 h)</label>}
          <label className="permission-toggle"><input type="checkbox" checked={Boolean(member.is_salesperson)} disabled={busy} onChange={(event) => void updateMemberPermissions(member, "is_salesperson", event.target.checked)} /> Obchodník</label>
          {(member.role === "EMPLOYEE" || member.is_employee) && <label className="permission-toggle"><input type="checkbox" checked={Boolean(member.is_sales_lead)} disabled={busy} onChange={(event) => void updateMemberPermissions(member, "is_sales_lead", event.target.checked)} /> Vedúci predaja</label>}
          {(member.role === "EMPLOYEE" || member.is_employee) && <label className="permission-toggle"><input type="checkbox" checked={Boolean(member.is_installation_lead)} disabled={busy} onChange={(event) => void updateMemberPermissions(member, "is_installation_lead", event.target.checked)} /> Vedúci montážnikov</label>}
        </div>)}</div>
      </section>}
      {error && <p className="form-error" role="alert">{error}</p>}
    </section>
  );

  const renderHistory = () => (
    <section className="content-page">
      <header className="dashboard-title-row">
        <div><span className="eyebrow">ARCHÍV FIRMY</span><h1>História odpracovaných hodín</h1><p>Prehľady minulých mesiacov vrátane bývalých zamestnancov.</p></div>
        <label className="field history-month-field"><span>Vybrať mesiac</span><select value={historyMonth} onChange={(event) => setHistoryMonth(event.target.value)}>
          {historyMonthOptions.map((month) => <option key={month} value={month}>{new Intl.DateTimeFormat("sk-SK", { month: "long", year: "numeric" }).format(new Date(`${month}-15T12:00:00`))}</option>)}
        </select></label>
      </header>
      <section className="records-section">
        <div className="section-title-row"><div><h2><History size={17} /> {historyMonthLabel}</h2><p>Každý súčet zahŕňa záznamy daného mesiaca.</p></div><span className="count-pill">{historyEmployeeSummary.length} zamestnancov</span></div>
        {historyEmployeeSummary.length === 0
          ? <div className="panel employee-hours-empty">Za tento mesiac sa nenašli pracovné záznamy.</div>
          : <div className="panel employee-hours-list">{historyEmployeeSummary.map(({ member, hours, entryCount }) => {
            const expanded = expandedEmployeeId === member.id;
            const memberEntries = historyEntries
              .filter((entry) => entry.user_id === member.user_id)
              .sort((a, b) => b.worked_at.localeCompare(a.worked_at));
            const entriesByDay = new Map<string, WorkEntry[]>();
            for (const entry of memberEntries) {
              const day = localDateKey(entry.worked_at);
              entriesByDay.set(day, [...(entriesByDay.get(day) ?? []), entry]);
            }
            return <div className="employee-hours-item" key={member.id}>
              <div className="employee-hours-row history-employee-row">
                <span className="avatar">{initials(member.full_name || member.email)}</span>
                <span className="employee-hours-name"><strong>{member.full_name || member.email}</strong><small>{member.email}</small></span>
                {!member.active && <span className="former-employee-badge">Bývalý zamestnanec</span>}
                <span className="employee-hours-count">Záznamy: {entryCount}</span>
                <strong className="employee-hours-total">{hoursLabel(hours)} <small>hod.</small></strong>
                <button className="employee-hours-toggle" aria-label={`${expanded ? "Skryť" : "Zobraziť"} históriu: ${member.full_name || member.email}`} aria-expanded={expanded} onClick={() => setExpandedEmployeeId(expanded ? null : member.id)}>
                  {expanded ? <ChevronUp size={17} /> : <ChevronDown size={17} />}
                </button>
              </div>
              {expanded && <div className="employee-hours-details">
                {entryCount === 0
                  ? <p className="employee-hours-no-entries">Bez pracovných záznamov za tento mesiac.</p>
                  : Array.from(entriesByDay.entries()).map(([day, dayEntries]) => <section className="employee-day" key={day}>
                    <div className="employee-day-heading"><strong>{dateLabel(`${day}T12:00:00`)}</strong><span>{hoursLabel(dayEntries.reduce((sum, entry) => sum + Number(entry.hours), 0))} hod.</span></div>
                    {dayEntries.map((entry) => <button className="employee-day-entry" key={entry.id} onClick={() => setSelectedId(entry.id)}>
                      <span><strong>{entry.work_type}</strong><small>{entry.workplace} · {statusName(entry.status)}</small></span>
                      <strong>{hoursLabel(Number(entry.hours))} h</strong>
                    </button>)}
                  </section>)}
              </div>}
            </div>;
          })}</div>}
      </section>
    </section>
  );

  return (
    <div className="app-frame">
      <aside className="sidebar">
        <button className="brand brand-button" onClick={() => { setPage("dashboard"); setSelectedId(null); }}><span className="brand-mark">w</span> workena</button>
        <div className="workspace-switch">
          <span className="workspace-monogram">{initials(activeMembership?.company.name ?? "W")}</span>
          {memberships.length > 1
            ? <select aria-label="Vybrať firmu" value={activeCompanyId} onChange={(event) => { setCompanyId(event.target.value); setSelectedId(null); }}><option value="" disabled>Vybrať firmu</option>{memberships.map((membership) => <option key={membership.company_id} value={membership.company_id}>{membership.company.name}</option>)}</select>
            : <span><strong>{activeMembership?.company.name}</strong><small>Firemný priestor</small></span>}
        </div>
        <span className="nav-caption">PRACOVNÝ PRIESTOR</span>
        <nav className="side-nav">
          <button className={`nav-link ${page === "dashboard" ? "active" : ""}`} onClick={() => { setPage("dashboard"); setSelectedId(null); }}><LayoutDashboard size={18} /> Prehľad</button>
          <button className={`nav-link ${page === "attendance" ? "active" : ""}`} onClick={() => { setPage("attendance"); setError(""); }}><Clock3 size={18} /> Dochádzka</button>
          <button className={`nav-link ${page === "workOrders" ? "active" : ""}`} onClick={() => { setPage("workOrders"); setError(""); setNotice(""); }}><ClipboardList size={18} /> Zákazky</button>
          <button className={`nav-link ${page === "measurements" ? "active" : ""}`} aria-current={page === "measurements" ? "page" : undefined} onClick={() => { setPage("measurements"); setError(""); setNotice(""); }}><Ruler size={18} /> Zamerania</button>
          {canAccessCustomers && <button className={`nav-link ${page === "customers" ? "active" : ""}`} onClick={() => { setPage("customers"); setError(""); setNotice(""); }}><Users size={18} /> Zákazníci</button>}
          <button className={`nav-link ${page === "trips" ? "active" : ""}`} onClick={() => { setPage("trips"); setError(""); setTripNotice(""); }}><MapPin size={18} /> Výkaz jázd</button>
          {canManageAttendance && <button className={`nav-link ${page === "reports" ? "active" : ""}`} onClick={() => { setPage("reports"); setError(""); }}><Download size={18} /> Exporty a reporty</button>}
          {canAccessTeam && <button className={`nav-link ${page === "team" ? "active" : ""}`} onClick={() => setPage("team")}><Users size={18} /> Tím</button>}
          {isManager && <button className={`nav-link ${page === "history" ? "active" : ""}`} onClick={() => setPage("history")}><History size={18} /> História</button>}
          <button className={`nav-link ${page === "profile" ? "active" : ""}`} onClick={() => setPage("profile")}><Pencil size={18} /> Môj profil</button>
          {isPlatformAdmin && <button className={`nav-link ${page === "admin" ? "active" : ""}`} onClick={() => { setPage("admin"); setAdminError(""); setAdminNotice(""); }}><Building2 size={18} /> Administrácia</button>}
          <button className="nav-link" onClick={() => { window.location.hash = "obchodne-podmienky"; }}><ShieldCheck size={18} /> Obchodné podmienky</button>
          <button className="nav-link" onClick={() => { window.location.hash = "ochrana-osobnych-udajov"; }}><ShieldCheck size={18} /> Ochrana osobných údajov</button>
        </nav>
        <div className="sidebar-bottom">
          <button className="profile-row profile-open-button" onClick={() => setPage("profile")}><span className="avatar">{initials(profileName)}</span><span className="profile-name"><strong>{profileName}</strong><small>{activeMembership ? roleName(activeMembership.role) : "Bez firmy"}</small></span><Pencil size={14} /></button>
          <button className="logout-button" aria-label="Odhlásiť sa" onClick={() => void signOut()}><LogOut size={17} /></button>
        </div>
      </aside>
      <div className="main-area">
        <header className="mobile-top"><Brand />{memberships.length > 1
          ? <select className="mobile-company-select" aria-label="Vybrať firmu" value={activeCompanyId} onChange={(event) => { setCompanyId(event.target.value); setSelectedId(null); }}>
            {memberships.map((membership) => <option key={membership.company_id} value={membership.company_id}>{membership.company.name}</option>)}
          </select>
          : <span className="mobile-company">{activeMembership?.company.name}</span>}
          <a className="mobile-terms" href="#obchodne-podmienky">Podmienky</a><button className="logout-button" aria-label="Odhlásiť sa" onClick={() => void signOut()}><LogOut size={17} /></button></header>
        <main className="page-content">
          {!activeMembership && !isPlatformAdmin ? (
            <section className="center-card company-create">
              <span className="eyebrow">VITAJTE VO WORKENE</span><h1>Začnite používať Workenu</h1>
              <p className="muted">Založte vlastnú firmu alebo požiadajte o prístup do existujúcej.</p>
              <div className="company-entry-tabs" role="tablist" aria-label="Možnosti vstupu do firmy">
                <button type="button" className={`button ${companyJoinMode === "create" ? "button-primary" : "button-outline"}`} role="tab" aria-selected={companyJoinMode === "create"} onClick={() => { setCompanyJoinMode("create"); setError(""); setNotice(""); }}>Založiť firmu</button>
                <button type="button" className={`button ${companyJoinMode === "join" ? "button-primary" : "button-outline"}`} role="tab" aria-selected={companyJoinMode === "join"} onClick={() => { setCompanyJoinMode("join"); setError(""); setNotice(""); }}>Pridať sa k firme</button>
              </div>
              {companyJoinMode === "create" ? <form className="form-stack" onSubmit={(event) => void createCompany(event)}>
                <label className="field"><span>Názov firmy</span><input name="name" minLength={2} maxLength={120} placeholder="napr. Workena s.r.o." required /></label>
                <div className="form-grid">
                  <label className="field"><span>Fakturačný názov firmy</span><input name="billing_name" maxLength={200} required /></label>
                  <label className="field"><span>IČO</span><input name="billing_ico" maxLength={20} required /></label>
                  <label className="field"><span>DIČ</span><input name="billing_dic" maxLength={20} required /></label>
                  <label className="field"><span>IČ DPH <small>voliteľné</small></span><input name="billing_ic_dph" maxLength={20} /></label>
                </div>
                <label className="field"><span>Fakturačná adresa</span><textarea name="billing_address" rows={2} maxLength={400} required /></label>
                {error && <p className="form-error" role="alert">{error}</p>}
                <button className="button button-primary" disabled={busy}>{busy ? "Vytváram…" : "Vytvoriť firmu"}</button>
              </form> : <div className="form-stack">
                <form className="company-search-form" onSubmit={(event) => void searchCompaniesForJoin(event)}>
                  <label className="field"><span>Názov firmy</span><input value={companySearchName} onChange={(event) => setCompanySearchName(event.target.value)} minLength={2} maxLength={120} placeholder="Zadajte názov firmy" required /></label>
                  <button className="button button-outline" disabled={busy}><Search size={16} /> Vyhľadať firmu</button>
                </form>
                {companySearchResults.length > 0 && <div className="company-search-results">{companySearchResults.map((company) => <div className="company-search-result" key={company.company_id}>
                  <strong>{company.company_name}</strong><button className="button button-primary button-small" disabled={busy} onClick={() => void requestCompanyJoin(company)}>Požiadať o prístup</button>
                </div>)}</div>}
                {notice && <p className="invite-success" role="status">{notice}</p>}
                {error && <p className="form-error" role="alert">{error}</p>}
              </div>}
            </section>
          ) : page === "admin" && isPlatformAdmin ? renderAdmin() : !activeMembership ? (
            <section className="center-card company-create">
              <span className="eyebrow">VITAJTE VO WORKENE</span><h1>Založte firemný priestor</h1>
              <p className="muted">Váš účet zatiaľ nie je členom firmy. Založte firmu a stanete sa jej vlastníkom, alebo prejdite do Administrácie.</p>
              <form className="form-stack" onSubmit={(event) => void createCompany(event)}>
                <label className="field"><span>Názov firmy</span><input name="name" minLength={2} maxLength={120} placeholder="napr. Workena s.r.o." required /></label>
                <div className="form-grid">
                  <label className="field"><span>Fakturačný názov firmy</span><input name="billing_name" maxLength={200} required /></label>
                  <label className="field"><span>IČO</span><input name="billing_ico" maxLength={20} required /></label>
                  <label className="field"><span>DIČ</span><input name="billing_dic" maxLength={20} required /></label>
                  <label className="field"><span>IČ DPH <small>voliteľné</small></span><input name="billing_ic_dph" maxLength={20} /></label>
                </div>
                <label className="field"><span>Fakturačná adresa</span><textarea name="billing_address" rows={2} maxLength={400} required /></label>
                {error && <p className="form-error" role="alert">{error}</p>}
                <button className="button button-primary" disabled={busy}>{busy ? "Vytváram…" : "Vytvoriť firmu"}</button>
              </form>
            </section>
          ) : page === "attendance" ? renderAttendance() : page === "workOrders" || page === "measurements" ? renderWorkOrders() : page === "customers" && canAccessCustomers ? renderCustomers() : page === "trips" ? renderTrips() : page === "reports" && canManageAttendance ? renderReports() : page === "team" && canAccessTeam ? renderTeam() : page === "history" && isManager ? renderHistory() : page === "profile" ? renderProfile() : (
            <div className="content-page">
              <header className="dashboard-title-row"><div><span className="eyebrow">PREHĽAD PRÁCE</span><h1>Dobrý deň, {profileName.split(" ")[0]}</h1><p>Tu je prehľad práce vo firme {activeMembership.company.name}.</p></div>{isEmployeeUser && <button className="button button-primary" onClick={() => { setEditingEntry(null); setPendingPhotos([]); setError(""); setShowEntryForm(true); }}><Plus size={16} /> Nový záznam</button>}</header>
              {renderCompanyJoinRequests()}
              {(() => {
                const todayKey = localDateKey(new Date().toISOString());
                const dashboardOrders = workOrders
                  .filter((order) => {
                    if (order.status === "DONE" || (activeMembership?.is_salesperson && order.status === "MEASURED")) return false;
                    if (!isEmployeeUser) return true;
                    return order.assignees?.length
                      ? order.assignees.some((assignment) => assignment.user_id === session?.user.id && !assignment.declined_at)
                      : order.assignee_id === session?.user.id;
                  })
                  .sort((a, b) => a.due_date.localeCompare(b.due_date)
                    || workOrderSortTime(a).localeCompare(workOrderSortTime(b)));
                const nextOrder = dashboardOrders.find((order) => order.due_date >= todayKey) ?? dashboardOrders[0] ?? null;
                return <div className="dashboard-focus-grid">
                  {!isEmployeeUser && <section className="panel attendance-clock attendance-clock-compact manager-hours-card">
                    <div className="attendance-clock-copy">
                      <span className="eyebrow">ODPRACOVANÝ ČAS</span>
                      <h2>{hoursLabel(monthHours)} hodín tento mesiac</h2>
                      <p>Súhrn odpracovaného času za celú firmu.</p>
                    </div>
                    <span className="attendance-clock-icon"><Clock3 size={22} /></span>
                    <div className="dashboard-clock-actions">
                      <button className="button button-primary" disabled={busy} onClick={() => void attendanceAction("start_attendance")}><Play size={16} /> Začať smenu</button>
                      <button className="button button-outline" onClick={() => { setEditingEntry(null); setPendingPhotos([]); setError(""); setShowEntryForm(true); }}><Plus size={16} /> Pridať záznam</button>
                    </div>
                  </section>}
                  {isEmployeeUser && <section className={`panel attendance-clock attendance-clock-compact ${activeShift ? "attendance-clock-running" : ""}`}>
                    <div className="attendance-clock-copy">
                      <span className="eyebrow">ODPRACOVANÝ ČAS</span>
                      <h2>{!activeShift ? "Zatiaľ nemáte spustenú zmenu" : activeBreak ? "Práve máte prestávku" : "Pracovná zmena prebieha"}</h2>
                      {activeShift && <p>Začiatok {timeLabel(activeShift.started_at)} · odpracované {durationLabel(attendanceDuration(
                        activeShift,
                        attendanceBreaks.filter((pause) => pause.shift_id === activeShift.id),
                        attendanceNow,
                      ))}</p>}
                      {activeBreak && <p>Prestávka od {timeLabel(activeBreak.started_at)}</p>}
                    </div>
                    <span className="attendance-clock-icon"><Clock3 size={22} /></span>
                    {!activeShift
                      ? <div className="dashboard-clock-actions">
                        <button className="button button-primary" disabled={busy} onClick={() => void attendanceAction("start_attendance")}><Play size={16} /> Začať smenu</button>
                        <button className="button button-outline" onClick={() => { setEditingEntry(null); setPendingPhotos([]); setError(""); setShowEntryForm(true); }}><Plus size={16} /> Pridať záznam</button>
                      </div>
                      : <div className="attendance-clock-actions">
                        {activeBreak
                          ? <button className="button button-outline" disabled={busy} onClick={() => void attendanceAction("end_attendance_break")}><Coffee size={16} /> Ukončiť prestávku</button>
                          : <>
                            <button className="button button-outline" disabled={busy} onClick={() => void attendanceAction("start_attendance_break")}><Coffee size={16} /> Začať prestávku</button>
                            <button className="button button-danger" disabled={busy} onClick={requestEndAttendance}><Square size={15} /> Ukončiť prácu</button>
                          </>}
                        <button type="button" className="button button-outline" onClick={() => startEditingAttendanceShift(activeShift)}><Pencil size={14} /> Opraviť čas zmeny</button>
                        <button type="button" className="button button-outline" onClick={() => { setEditingEntry(null); setPendingPhotos([]); setError(""); setShowEntryForm(true); }}><Plus size={16} /> Pridať záznam</button>
                      </div>}
                    {activeShift && renderAttendanceShiftEditor(activeShift)}
                  </section>}
                  <section className="panel upcoming-order-card">
                    <div className="upcoming-order-heading"><div><span className="eyebrow">NAJBLIŽŠIA ZÁKAZKA</span><h2><CalendarDays size={18} /> Kalendár</h2></div><span className="upcoming-order-icon"><ClipboardList size={18} /></span></div>
                    {nextOrder
                      ? <>
                        <strong className="upcoming-order-title">{nextOrder.title}</strong>
                        <div className="upcoming-order-meta"><span><CalendarDays size={14} /> {dateLabel(`${nextOrder.due_date}T12:00:00`)}{nextOrder.starts_at ? ` · ${nextOrder.starts_at.slice(0, 5)}` : " · čas treba dohodnúť"}</span><span><MapPin size={14} /> {nextOrder.address}</span></div>
                        <span className={`status-pill work-order-status work-order-${nextOrder.status.toLowerCase()}`}>{workOrderStatusName(nextOrder.status)}</span>
                        <button className="button button-outline button-small" onClick={() => { setWorkOrderTab("ALL"); setExpandedWorkOrderId(nextOrder.id); setWorkOrderPopupId(nextOrder.id); setPage("workOrders"); }}><CalendarDays size={14} /> Otvoriť v kalendári</button>
                      </>
                      : <div className="upcoming-order-empty"><CalendarDays size={25} /><strong>Kalendár je voľný</strong><p>Momentálne nemáte naplánovanú žiadnu zákazku.</p><button className="button button-outline button-small" onClick={() => setPage("workOrders")}><Plus size={14} /> Pridať zákazku</button></div>}
                  </section>
                </div>;
              })()}
              {renderDashboardAnnouncements()}
              {isEmployeeUser && (() => {
                const pendingOrders = workOrders.filter((order) => {
                  if (order.status === "DONE") return false;
                  return order.assignees?.length
                      ? order.assignees.some((assignment) => assignment.user_id === session?.user.id
                        && !assignment.accepted_at && !assignment.declined_at && !assignment.reassigned_at)
                      : order.assignee_id === session?.user.id;
                })
                  .sort((a, b) => a.due_date.localeCompare(b.due_date)
                    || workOrderSortTime(a).localeCompare(workOrderSortTime(b)));
                return <section className="panel assignment-notice-panel">
                  <div className="panel-heading"><div><h2><ClipboardList size={17} /> Pridelené zákazky</h2><p>Nové zákazky čakajú na vaše rozhodnutie.</p></div><span className="count-pill">{pendingOrders.length} nových</span></div>
                  {pendingOrders.length
                      ? <ul>{pendingOrders.map((order) => <li className="assignment-inbox-item" key={order.id}>
                        <strong>{order.customer_name || order.title}</strong>
                        <span>{order.title} · {dateLabel(`${order.due_date}T12:00:00`)} · {order.address}</span>
                        <span className="status-pill status-pending">Čaká na potvrdenie</span>
                        <div className="dashboard-assignment-actions">
                          <button className="button button-primary button-small" disabled={busy} onClick={() => void acceptAndOpenWorkOrder(order.id)}>Potvrdiť a otvoriť</button>
                          <button className="button button-outline button-small" disabled={busy} onClick={() => void acceptWorkOrder(order.id)}>Len potvrdiť</button>
                          <button className="button button-danger button-small" disabled={busy} onClick={() => void rejectWorkOrder(order.id)}>Zamietnuť</button>
                        </div>
                      </li>)}</ul>
                      : <p className="assignment-notice-empty">Všetko vybavené. Momentálne nemáte nové pridelené zákazky.</p>}
                </section>;
              })()}
              <section className="stats-grid">
                <div className="stat-card"><span className="stat-label">Odpracované tento mesiac</span><span className="stat-icon stat-purple"><Clock3 size={17} /></span><strong>{hoursLabel(monthHours)} <small>hod.</small></strong><span className="stat-foot">{isManager ? "Všetci zamestnanci" : "Vaše odpracované hodiny"}</span></div>
                <div className="stat-card"><span className="stat-label">{isManager ? "Čaká na kontrolu" : "Moje záznamy na kontrolu"}</span><span className="stat-icon stat-amber"><ClipboardList size={17} /></span><strong>{visibleEntries.filter((entry) => entry.status === "PENDING").length}</strong><span className="stat-foot">{isManager ? "Nevybavené záznamy firmy" : "Vaše nevybavené záznamy"}</span></div>
                <div className="stat-card"><span className="stat-label">{isManager ? "Členovia tímu" : "Moje záznamy tento mesiac"}</span><span className={`stat-icon ${isManager ? "stat-green" : "stat-purple"}`}>{isManager ? <Users size={17} /> : <ClipboardList size={17} />}</span><strong>{isManager ? roster.filter((member) => member.active).length : monthlyEntries.length}</strong><span className="stat-foot">{isManager ? "Aktívni členovia firmy" : "Zapísané pracovné dni"}</span></div>
              </section>
              {isManager && (() => {
                const inboxItems = workOrders.flatMap((order) => (order.status === "DONE" ? [] : (order.assignees ?? [])
                  .filter((assignment) => !assignment.reassigned_at && (!assignment.accepted_at || assignment.declined_at))
                  .map((assignment) => ({
                    order,
                    employee: roster.find((member) => member.user_id === assignment.user_id),
                    kind: assignment.declined_at ? "declined" as const : "waiting" as const,
                  }))));
                return <section className="panel assignment-notice-panel">
                  <div className="panel-heading"><div><h2><Users size={17} /> Zákazky v tíme</h2><p>Čakajúce potvrdenia a zákazky odmietnuté členmi tímu.</p></div><span className="count-pill">{inboxItems.length} upozornení</span></div>
                  {inboxItems.length
                    ? <ul>{inboxItems.map(({ order, employee, kind }) => <li className="assignment-inbox-item" key={`${order.id}-${employee?.user_id ?? order.assignee_id}-${kind}`}>
                      <strong>{order.customer_name || order.title}</strong>
                      <span>{kind === "declined" ? `Odmietol: ${employee?.full_name || employee?.email || "Zamestnanec"}` : `Čaká na potvrdenie: ${employee?.full_name || employee?.email || "Zamestnanec"}`} · {order.title} · {dateLabel(`${order.due_date}T12:00:00`)}</span>
                      <button className="button button-outline button-small" onClick={() => openWorkOrderDetails(order.id)}>Otvoriť zákazku</button>
                    </li>)}</ul>
                    : <p className="assignment-notice-empty">Všetko vybavené. Nie sú tu nové priradenia ani odmietnuté zákazky.</p>}
                </section>;
              })()}
              {isManager && <section className="employee-hours-section">
                <div className="section-title-row"><div><h2><Clock3 size={17} /> Odpracované hodiny podľa zamestnanca</h2><p>Súčet záznamov za {reportMonth}.</p></div><div className="report-heading-actions"><span className="count-pill">{employeeMonthSummary.length} zamestnancov</span><button className="button button-outline button-small no-print" onClick={printMonthlyReport}><Printer size={15} /> Vytlačiť / uložiť PDF</button></div></div>
                {employeeMonthSummary.length > 0
                  ? <div className="panel employee-hours-list">{employeeMonthSummary.map(({ member, hours, entryCount }) => {
                    const expanded = expandedEmployeeId === member.id;
                    const entriesByDay = new Map<string, WorkEntry[]>();
                    for (const entry of monthlyEntries) {
                      if (entry.user_id !== member.user_id) continue;
                      const day = localDateKey(entry.worked_at);
                      entriesByDay.set(day, [...(entriesByDay.get(day) ?? []), entry]);
                    }
                    return <div className="employee-hours-item" key={member.id}>
                      <div className="employee-hours-row">
                        <span className="avatar">{initials(member.full_name || member.email)}</span>
                        <span className="employee-hours-name"><strong>{member.full_name || member.email}</strong><small>{member.email}</small></span>
                        <span className="employee-hours-count">Záznamy: {entryCount}</span>
                        <strong className="employee-hours-total">{hoursLabel(hours)} <small>hod.</small></strong>
                        <button
                          className="employee-hours-toggle"
                          aria-label={`${expanded ? "Skryť" : "Zobraziť"} denné záznamy: ${member.full_name || member.email}`}
                          aria-expanded={expanded}
                          aria-controls={`employee-hours-details-${member.id}`}
                          onClick={() => setExpandedEmployeeId(expanded ? null : member.id)}
                        >{expanded ? <ChevronUp size={17} /> : <ChevronDown size={17} />}</button>
                      </div>
                      {expanded && <div className="employee-hours-details" id={`employee-hours-details-${member.id}`}>
                        {entryCount === 0
                          ? <p className="employee-hours-no-entries">Tento mesiac zatiaľ nemá žiadne pracovné záznamy.</p>
                          : Array.from(entriesByDay.entries()).map(([day, dayEntries]) => {
                            const dayHours = dayEntries.reduce((sum, entry) => sum + Number(entry.hours), 0);
                            return <section className="employee-day" key={day}>
                              <div className="employee-day-heading"><strong>{dateLabel(`${day}T12:00:00`)}</strong><span>{hoursLabel(dayHours)} hod.</span></div>
                              {dayEntries.map((entry) => <button className="employee-day-entry" key={entry.id} onClick={() => setSelectedId(entry.id)}>
                                <span><strong>{entry.work_type}</strong><small>{entry.workplace} · {statusName(entry.status)}</small></span>
                                <strong>{hoursLabel(Number(entry.hours))} h</strong>
                              </button>)}
                            </section>;
                          })}
                      </div>}
                    </div>;
                  })}</div>
                  : <div className="panel employee-hours-empty">Zatiaľ vo firme nie sú pridaní žiadni zamestnanci.</div>}
              </section>}
              {notice && <p className="invite-success" role="status">{notice}</p>}
              {error && <p className="form-error" role="alert">{error}</p>}
            </div>
          )}
        </main>
        {activeMembership && <nav className="mobile-nav" aria-label="Hlavná navigácia">
          <button className={`mobile-nav-link ${page === "dashboard" ? "active" : ""}`} aria-current={page === "dashboard" ? "page" : undefined} onClick={() => { setPage("dashboard"); setSelectedId(null); }}>
            <LayoutDashboard size={19} /><span>Prehľad</span>
          </button>
          <button className={`mobile-nav-link ${page === "attendance" ? "active" : ""}`} aria-current={page === "attendance" ? "page" : undefined} onClick={() => { setPage("attendance"); setError(""); }}>
            <Clock3 size={19} /><span>Dochádzka</span>
          </button>
          <button className={`mobile-nav-link ${page === "workOrders" ? "active" : ""}`} aria-current={page === "workOrders" ? "page" : undefined} onClick={() => { setPage("workOrders"); setError(""); setNotice(""); }}>
            <ClipboardList size={19} /><span>Zákazky</span>
          </button>
          <button className={`mobile-nav-link ${page === "measurements" ? "active" : ""}`} aria-current={page === "measurements" ? "page" : undefined} onClick={() => { setPage("measurements"); setError(""); setNotice(""); }}>
            <Ruler size={19} /><span>Zamerania</span>
          </button>
          {canAccessCustomers && <button className={`mobile-nav-link ${page === "customers" ? "active" : ""}`} aria-current={page === "customers" ? "page" : undefined} onClick={() => { setPage("customers"); setError(""); setNotice(""); }}>
            <Users size={19} /><span>Zákazníci</span>
          </button>}
          <button className={`mobile-nav-link ${page === "trips" ? "active" : ""}`} aria-current={page === "trips" ? "page" : undefined} onClick={() => { setPage("trips"); setError(""); setTripNotice(""); }}>
            <MapPin size={19} /><span>Jazdy</span>
          </button>
          {isManager && <button className={`mobile-nav-link ${page === "team" ? "active" : ""}`} aria-current={page === "team" ? "page" : undefined} onClick={() => setPage("team")}>
            <Users size={19} /><span>Tím</span>
          </button>}
          {isManager && <button className={`mobile-nav-link ${page === "history" ? "active" : ""}`} aria-current={page === "history" ? "page" : undefined} onClick={() => setPage("history")}>
            <History size={19} /><span>História</span>
          </button>}
          {canManageAttendance && <button className={`mobile-nav-link ${page === "reports" ? "active" : ""}`} aria-current={page === "reports" ? "page" : undefined} onClick={() => setPage("reports")}>
            <Download size={19} /><span>Reporty</span>
          </button>}
          <button className={`mobile-nav-link ${page === "profile" ? "active" : ""}`} aria-current={page === "profile" ? "page" : undefined} onClick={() => setPage("profile")}>
            <Pencil size={19} /><span>Profil</span>
          </button>
        </nav>}
      </div>
      {isManager && <section className="print-report">
        <header className="print-report-header"><span className="brand"><span className="brand-mark">w</span> workena</span><span>Firemný mesačný prehľad</span></header>
        <h1>Odpracované hodiny — {reportMonth}</h1>
        <p className="print-report-company">{activeMembership?.company.name} · Vygenerované {dateLabel(new Date().toISOString())}</p>
        <div className="print-report-total"><span>Spolu za zamestnancov</span><strong>{hoursLabel(employeeMonthSummary.reduce((sum, employee) => sum + employee.hours, 0))} hod.</strong></div>
        {employeeMonthSummary.map(({ member, hours, entryCount }) => {
          const memberEntries = monthlyEntries
            .filter((entry) => entry.user_id === member.user_id)
            .sort((a, b) => a.worked_at.localeCompare(b.worked_at));
          const dayGroups = new Map<string, WorkEntry[]>();
          for (const entry of memberEntries) {
            const day = localDateKey(entry.worked_at);
            dayGroups.set(day, [...(dayGroups.get(day) ?? []), entry]);
          }
          return <section className="print-employee" key={member.id}>
            <div className="print-employee-heading"><div><h2>{member.full_name || member.email}</h2><span>{member.email} · {entryCount} záznamov</span></div><strong>{hoursLabel(hours)} hod.</strong></div>
            {Array.from(dayGroups.entries()).map(([day, dayEntries]) => <div className="print-day" key={day}>
              <div className="print-day-heading"><strong>{dateLabel(`${day}T12:00:00`)}</strong><strong>{hoursLabel(dayEntries.reduce((sum, entry) => sum + Number(entry.hours), 0))} hod.</strong></div>
              {dayEntries.map((entry) => <div className="print-entry" key={entry.id}><span><strong>{entry.work_type}</strong><small>{entry.workplace} · {statusName(entry.status)}</small></span><strong>{hoursLabel(Number(entry.hours))} h</strong></div>)}
            </div>)}
            {memberEntries.length === 0 && <p className="print-empty">Tento mesiac bez záznamov.</p>}
          </section>;
        })}
        <footer className="print-report-footer">Workena · {activeMembership?.company.name}</footer>
      </section>}
      {isManager && <section className="print-report data-print-report">
        <header className="print-report-header"><span className="brand"><span className="brand-mark">w</span> workena</span><span>Dochádzka, jazdy a výkazy</span></header>
        <h1>Mesačný report — {attendanceMonthLabel} · {reportEmployeeId === "ALL" ? "všetci zamestnanci" : roster.find((member) => member.user_id === reportEmployeeId)?.full_name || roster.find((member) => member.user_id === reportEmployeeId)?.email} · {reportDataType === "ALL" ? "všetky údaje" : reportDataType === "ATTENDANCE" ? "dochádzka" : reportDataType === "TRIPS" ? "jazdy" : "výkazy zákaziek"}</h1>
        <p className="print-report-company">{activeMembership?.company.name} · Vygenerované {dateLabel(new Date().toISOString())}</p>
        <div className="data-print-total">
          {(reportDataType === "ALL" || reportDataType === "ATTENDANCE") && <strong>Odpracovaný čas: {durationLabel(filteredReportAttendanceShifts.reduce((sum, shift) => sum + attendanceDuration(shift, attendanceBreaks.filter((pause) => pause.shift_id === shift.id), attendanceNow, monthBounds(attendanceMonth).start.getTime(), monthBounds(attendanceMonth).end.getTime()), 0))}</strong>}
          {(reportDataType === "ALL" || reportDataType === "TRIPS") && <strong>Najazdené: {hoursLabel(filteredReportVehicleTrips.reduce((sum, trip) => sum + Number(trip.distance_km), 0))} km</strong>}
          {(reportDataType === "ALL" || reportDataType === "WORK_ORDERS") && <strong>Výkazy: {filteredReportWorkOrders.length}</strong>}
        </div>
        {reportDataType === "ALL" && <><h2>Súhrn podľa zamestnanca</h2>
        <table><thead><tr><th>Zamestnanec</th><th>Zmeny</th><th>Čas</th><th>Jazdy</th><th>Km</th><th>Výkazy</th></tr></thead><tbody>{filteredReportEmployeeSummary.map((summary) => <tr key={summary.member.id}>
          <td>{summary.member.full_name || summary.member.email}</td><td>{summary.shiftCount}</td><td>{durationLabel(summary.workedMilliseconds)}</td><td>{summary.tripCount}</td><td>{hoursLabel(summary.distanceKm)}</td><td>{summary.reportCount}</td>
        </tr>)}</tbody></table>
        </>}
        {reportDataType !== "ATTENDANCE" && <><h2>Súhrn podľa zákazky</h2>
        <table><thead><tr><th>Zákazka</th><th>Pracovník</th>{reportDataType !== "WORK_ORDERS" && <><th>Jazdy</th><th>Km</th></>}{reportDataType !== "TRIPS" && <th>Výkazy</th>}</tr></thead><tbody>{filteredReportOrderSummary.map((summary) => <tr key={summary.order.id}>
          <td>{summary.order.title}</td><td>{summary.employee?.full_name || summary.employee?.email || "Bývalý zamestnanec"}</td>{reportDataType !== "WORK_ORDERS" && <><td>{summary.tripCount}</td><td>{hoursLabel(summary.distanceKm)}</td></>}{reportDataType !== "TRIPS" && <td>{summary.reportCount}</td>}
        </tr>)}</tbody></table>
        </>}
        {(reportDataType === "ALL" || reportDataType === "ATTENDANCE") && <><h2>Dochádzka</h2>
        <table><thead><tr><th>Zamestnanec</th><th>Dátum</th><th>Od – do</th><th>Prestávky</th><th>Čistý čas</th></tr></thead><tbody>{filteredReportAttendanceShifts.map((shift) => {
          const member = roster.find((item) => item.user_id === shift.user_id);
          const pauses = attendanceBreaks.filter((pause) => pause.shift_id === shift.id);
          return <tr key={shift.id}><td>{member?.full_name || member?.email || ""}</td><td>{dateLabel(shift.started_at)}</td><td>{timeLabel(shift.started_at)} – {shift.ended_at ? timeLabel(shift.ended_at) : "Prebieha"}</td><td>{pauses.map((pause) => `${timeLabel(pause.started_at)}–${pause.ended_at ? timeLabel(pause.ended_at) : "prebieha"}`).join(", ")}</td><td>{durationLabel(attendanceDuration(shift, pauses, attendanceNow, monthBounds(attendanceMonth).start.getTime(), monthBounds(attendanceMonth).end.getTime()))}</td></tr>;
        })}</tbody></table>
        </>}
        {(reportDataType === "ALL" || reportDataType === "WORK_ORDERS") && <><h2>Výkazy a materiál</h2>
        {filteredReportWorkOrders.map((order) => {
          const employee = roster.find((item) => item.user_id === order.assignee_id);
          return <section className="data-print-details" key={order.id}>
            <strong>{order.title} · {employee?.full_name || employee?.email || ""}</strong>
            {order.employee_materials && <p>Použitý materiál: {order.employee_materials}</p>}
            {order.work_report && <p>Vykonaná práca: {order.work_report}</p>}
            {order.employee_note && <p>Poznámka: {order.employee_note}</p>}
          </section>;
        })}
        </>}
        {(reportDataType === "ALL" || reportDataType === "TRIPS") && <><h2>Výkaz jázd</h2>
        <table><thead><tr><th>Zamestnanec</th><th>Dátum</th><th>Zákazka</th><th>Trasa</th><th>Km</th></tr></thead><tbody>{filteredReportVehicleTrips.map((trip) => {
          const member = roster.find((item) => item.user_id === trip.user_id);
          const order = workOrders.find((item) => item.id === trip.work_order_id);
          return <tr key={trip.id}><td>{member?.full_name || member?.email || ""}</td><td>{trip.trip_date}</td><td>{order?.title ?? "—"}</td><td>{trip.origin} → {trip.destination}{trip.is_round_trip ? " (spiatočne)" : ""}</td><td>{hoursLabel(Number(trip.distance_km))}</td></tr>;
        })}</tbody></table>
        </>}
        <footer className="print-report-footer">Workena · {activeMembership?.company.name}</footer>
      </section>}
      {canAccessCustomers && <section className="print-report customers-print-report">
        <header className="print-report-header"><span className="brand"><span className="brand-mark">w</span> workena</span><span>Databáza zákazníkov</span></header>
        <h1>Zákazníci{canViewAllCustomers && customerOwnerId !== "ALL" ? ` — ${roster.find((member) => member.user_id === customerOwnerId)?.full_name || ""}` : ""}</h1>
        <p className="print-report-company">{activeMembership?.company.name} · Vygenerované {dateLabel(new Date().toISOString())}</p>
        <table><thead><tr><th>Dátum</th><th>Meno</th><th>Lokalita</th><th>Dopyt</th><th>Produkt</th><th>CP poslaná</th><th>Kontakt</th><th>Približná cena</th><th>Stav</th></tr></thead>
          <tbody>{visibleCustomers.map((customer) => <tr key={customer.id}>
            <td>{customer.customer_date}</td><td>{customer.full_name}</td><td>{customer.location}</td><td>{customer.lead_source}</td><td>{customer.product}</td><td>{customer.quote_sent_date ?? "—"}</td><td>{customer.contact_details}</td><td>{customer.estimated_price === null ? "Bez ceny" : `${hoursLabel(Number(customer.estimated_price))} €`}</td><td>{customerStatusName(customer.status)}</td>
          </tr>)}</tbody>
        </table>
        <footer className="print-report-footer">Workena · {activeMembership?.company.name}</footer>
      </section>}
      {renderEntryFormModal()}
      {showLunchBreakPrompt && <div className="modal-backdrop" role="presentation">
        <section className="panel detail-modal lunch-break-prompt" role="dialog" aria-modal="true" aria-labelledby="lunch-break-title">
          <div className="modal-heading"><div><span className="eyebrow">UKONČENIE ZMENY</span><h2 id="lunch-break-title">Mali ste prestávku na obed?</h2></div></div>
          <p>Pri odpovedi Áno sa odpočíta 30 minút. Pri odpovedi Nie sa započíta celý čas a k dochádzke sa pridá poznámka.</p>
          <div className="form-actions">
            <button className="button button-outline" disabled={busy} onClick={() => setShowLunchBreakPrompt(false)}>Pokračovať v práci</button>
            <button className="button button-outline" disabled={busy} onClick={() => { setShowLunchBreakPrompt(false); void attendanceAction("end_attendance", false); }}>Nie, prestávku som nemal</button>
            <button className="button button-primary" disabled={busy} onClick={() => { setShowLunchBreakPrompt(false); void attendanceAction("end_attendance", true); }}>Áno, odpočítať 30 min</button>
          </div>
        </section>
      </div>}
      {selectedEntry && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelectedId(null); }}>
        <section className="detail-panel detail-modal" role="dialog" aria-modal="true" aria-labelledby="entry-detail-title">
          <div className="detail-modal-heading"><div className="detail-modal-title-icon"><ClipboardList size={21} /></div><div className="detail-modal-title-copy"><span className="eyebrow">PRACOVNÝ ZÁZNAM</span><h2 id="entry-detail-title">{selectedEntry.work_type}</h2><p>{roster.find((member) => member.user_id === selectedEntry.user_id)?.full_name || roster.find((member) => member.user_id === selectedEntry.user_id)?.email || "Vaše pracovné hodiny"}</p></div><button className="logout-button" aria-label="Zavrieť detail" onClick={() => setSelectedId(null)}><X size={18} /></button></div>
          {isManager && selectedEntry.status === "PENDING" && <div className="review-banner"><span className="review-banner-icon"><CheckCircle2 size={18} /></span><span><strong>Záznam čaká na vaše schválenie</strong><small>Skontrolujte údaje a potvrďte odpracovaný čas.</small></span></div>}
          <div className="detail-stats"><div><span>Dátum</span><strong>{dateLabel(selectedEntry.worked_at)}</strong></div><div><span>Odpracovaný čas</span><strong>{hoursLabel(Number(selectedEntry.hours))} hod.</strong></div><div><span>Miesto</span><strong>{selectedEntry.workplace}</strong></div></div>
          {selectedEntry.note && <div className="detail-note"><span className="muted-label">POZNÁMKA</span><p>{selectedEntry.note}</p></div>}
          <section className="photo-section">
            <div className="section-title-row"><div><h3><Camera size={16} /> Fotografie</h3><p className="muted">{photos.length} z {MAX_PHOTOS} fotografií · súkromné úložisko</p></div></div>
            {photos.length > 0 && <div className="photo-grid">{photos.map((photo) => <div className="photo-tile" key={photo.id}><a href={photo.url} target="_blank" rel="noreferrer"><img src={photo.url} alt={photo.file_name} /><span>{photo.file_name}</span></a>{isManager && <button className="photo-download" onClick={() => void downloadPhoto(photo)} aria-label={`Stiahnuť ${photo.file_name}`} disabled={busy}><Download size={14} /></button>}{(isManager || (selectedEntry.user_id === session.user.id && selectedEntry.status !== "APPROVED")) && <button className="photo-remove" onClick={() => void removePhoto(photo)} aria-label={`Odstrániť ${photo.file_name}`}><Trash2 size={14} /></button>}</div>)}</div>}
            {(isManager || (selectedEntry.user_id === session.user.id && selectedEntry.status !== "APPROVED")) && photos.length < MAX_PHOTOS && <label className="button button-outline button-small upload-label"><Plus size={15} /> Pridať fotografie<input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={(event) => void uploadPhotos(event)} disabled={busy} /></label>}
          </section>
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="detail-actions">
            {isManager && selectedEntry.status === "PENDING" && <><button className="button button-outline button-small" disabled={busy} onClick={() => void changeReview(selectedEntry, "REJECTED")}>Vrátiť na opravu</button><button className="button button-primary button-small" disabled={busy} onClick={() => void changeReview(selectedEntry, "APPROVED")}><CheckCircle2 size={15} /> Schváliť</button></>}
            {(isManager || selectedEntry.user_id === session.user.id) && <button className="button button-outline button-small" disabled={busy} onClick={() => { setEditingEntry(selectedEntry); setPendingPhotos([]); setSelectedId(null); setShowEntryForm(true); setError(""); }}><Pencil size={14} /> Upraviť</button>}
            {(isManager || (selectedEntry.user_id === session.user.id && selectedEntry.status === "PENDING")) && <button className="button button-danger button-small" disabled={busy} onClick={() => void removeEntry(selectedEntry)}><Trash2 size={14} /> Odstrániť</button>}
          </div>
        </section>
      </div>}
    </div>
  );
}

function Brand() {
  return <span className="brand"><span className="brand-mark">w</span> workena</span>;
}
