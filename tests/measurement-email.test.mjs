import assert from "node:assert/strict";
import test from "node:test";
import { snapshotMeasurementFields } from "../src/lib/measurementFields.ts";
import { renderMeasurementEmail } from "../supabase/functions/send-email/measurementEmail.ts";

const field = (id, label, scope, type = "text", active = true, options) => ({
  id, label, scope, type, active, required: false, ...(options ? { options } : {}),
});
const layout = (_title, body) => body;
const escape = (text) => text.replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[char]);

test("email contains recorded company fields, false values and each space without invented defaults", () => {
  const fields = [
    field("motor", "Ovládanie", "measurement", "select", true, [{ value: "M", label: "Motor" }]),
    field("panels", "Bočnice", "measurement", "boolean", false),
    field("unused", "Nevyplnené", "measurement"),
    field("guide", "Lišta", "window", "select", true, [{ value: "a", label: "Typ A" }]),
  ];
  const result = renderMeasurementEmail({
    customerName: "Jana <test>", orderTitle: "Zákazka",
    measurementFields: fields, customFieldValues: { motor: "M", panels: false },
    customWindowValues: [{ guide: "a" }, { guide: "a" }],
    windows: [
      { room: "Izba", width: "1200", height: "1400", note: "Poznámka" },
      { room: "Kuchyňa", size_mode: "area", area: "2.5" },
    ],
  }, layout, escape);
  assert.match(result.html, /Jana &lt;test&gt;/);
  assert.match(result.html, /Ovládanie:<\/strong> Motor/);
  assert.match(result.html, /Bočnice:<\/strong> Nie/);
  assert.doesNotMatch(result.html, /Nevyplnené|Typ boxu/);
  assert.equal((result.html.match(/Lišta:<\/strong> Typ A/g) ?? []).length, 2);
  assert.match(result.html, /1200 × 1400 mm/);
  assert.match(result.html, /2\.5 m²/);
  assert.match(result.html, /Poznámka/);
});

test("snapshots recorded definitions and select labels for later configuration changes", () => {
  const original = [
    field("motor", "Pôvodný názov", "measurement", "select", true, [
      { value: "M", label: "Pôvodná možnosť" }, { value: "X", label: "Nepoužité" },
    ]),
    field("switch", "Vypínač", "window", "boolean"),
  ];
  const values = { values: { motor: "M" }, windows: [{ switch: false }] };
  const snapshot = snapshotMeasurementFields(original, values);
  assert.deepEqual(snapshot[0].options, [{ value: "M", label: "Pôvodná možnosť" }]);
  const changed = [field("motor", "Nový názov", "measurement", "select", false), field("switch", "Vypínač", "window", "boolean", false)];
  const retained = snapshotMeasurementFields(changed, values, snapshot);
  const result = renderMeasurementEmail({
    measurementFields: retained, customFieldValues: values.values,
    customWindowValues: values.windows, windows: [{ room: "Izba" }],
  }, layout, escape);
  assert.match(result.html, /Pôvodný názov:<\/strong> Pôvodná možnosť/);
  assert.match(result.html, /Vypínač:<\/strong> Nie/);
});

test("older records retain inactive and unknown stored values; legacy records retain standard details", () => {
  const custom = renderMeasurementEmail({
    measurementFields: [field("hidden", "Staré pole", "measurement", "text", false)],
    customFieldValues: { hidden: "hodnota", removed_field: "zachované" },
  }, layout, escape);
  assert.match(custom.html, /Staré pole:<\/strong> hodnota/);
  assert.match(custom.html, /removed_field:<\/strong> zachované/);
  const legacy = renderMeasurementEmail({
    controlType: "MANUAL", color: "Biela", boxType: "SURFACE", revealType: "STRAIGHT",
    sidePanels: false, controls: "1", windows: [{ room: "Izba", width: "1", height: "2", guide_type: "S" }],
  }, layout, escape);
  assert.match(legacy.html, /Typ ovládania:<\/strong> Manuál/);
  assert.match(legacy.html, /Typ S/);
});

test("snapshots selected options across spaces and escapes stored values", () => {
  const original = [
    field("finish", "Povrch <okna>", "window", "select", true, [
      { value: "a", label: "Biela & sivá" }, { value: "b", label: "Čierna" }, { value: "c", label: "Iná" },
    ]),
  ];
  const values = { values: { removed: "<script>" }, windows: [{ finish: "a" }, { finish: "b" }] };
  const saved = snapshotMeasurementFields(original, values);
  assert.deepEqual(saved[0].options.map((option) => option.value), ["a", "b"]);
  const retained = snapshotMeasurementFields([], values, saved);
  const result = renderMeasurementEmail({
    measurementFields: retained, customFieldValues: values.values,
    customWindowValues: values.windows, windows: [{ room: "A" }, { room: "B" }],
  }, layout, escape);
  assert.match(result.html, /Povrch &lt;okna&gt;:<\/strong> Biela &amp; sivá/);
  assert.match(result.html, /Povrch &lt;okna&gt;:<\/strong> Čierna/);
  assert.match(result.html, /removed:<\/strong> &lt;script&gt;/);
});
