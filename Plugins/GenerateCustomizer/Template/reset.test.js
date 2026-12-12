// Tests for reset.js. Run with: node --test Plugins/GenerateCustomizer/Template/reset.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeColor, isAtDefault, showsReset, formatValue, resetLabel, resetStates, resetUpdates } from "./reset.js";

const width = { key: "w", label: "Width", type: "number", default: 40, minimum: 10, maximum: 100, step: 1, unit: "mm" };
const fine = { key: "f", label: "Gap", type: "number", default: 0.3, minimum: 0, maximum: 1, step: 0.1, unit: "mm" };
const free = { key: "r", label: "Ratio", type: "number", default: 1.5 };
const holes = { key: "n", label: "Holes", type: "integer", default: 2, minimum: 0, maximum: 9, unit: "pcs" };
const angle = { key: "a", label: "Angle", type: "angle", default: 45 };
const percent = { key: "p", label: "Infill", type: "number", default: 20, unit: "%" };
const thick = { key: "t", label: "Thick", type: "boolean", default: false };
const lip = { key: "l", label: "Lip", type: "boolean", default: true };
const corners = { key: "c", label: "Corners", type: "choice", default: "rounded", options: [
    { value: "rounded", label: "Rounded" }, { value: "square", label: "Square" },
] };
const color = { key: "k", label: "Color", type: "color", default: "#3366cc" };
const text = { key: "s", label: "Label", type: "text", default: "Hi" };
const empty = { key: "e", label: "Name", type: "text", default: "" };
const none = { key: "x", label: "Mystery", type: "number" };

test("colors in any form the page meets compare as the same color", () => {
    assert.equal(normalizeColor("#3366cc"), "#3366cc");
    assert.equal(normalizeColor("#3366CC"), "#3366cc");
    assert.equal(normalizeColor("#36c"), "#3366cc");
    assert.equal(normalizeColor("#36cf"), "#3366cc"); // opaque alpha is left out
    assert.equal(normalizeColor("#36c8"), "#3366cc88");
    assert.equal(normalizeColor("#3366ccff"), "#3366cc");
    assert.equal(normalizeColor("#3366cc80"), "#3366cc80");
    assert.equal(normalizeColor("color(srgb 0.2 0.4 0.8)"), "#3366cc");
    assert.equal(normalizeColor("color(srgb 0.2 0.4 0.8 / 0.5)"), "#3366cc80");
    assert.equal(normalizeColor("rgb(51, 102, 204)"), "#3366cc");
    assert.equal(normalizeColor("rgba(51, 102, 204, 1)"), "#3366cc");
    assert.equal(normalizeColor("rgba(51, 102, 204, 0.5)"), "#3366cc80");
    assert.equal(normalizeColor("blue"), null);
    assert.equal(normalizeColor(""), null);
    assert.equal(normalizeColor(undefined), null);
});

test("numbers are at their default when they're the same, or as near as the step allows", () => {
    assert.equal(isAtDefault(width, 40), true);
    assert.equal(isAtDefault(width, 41), false);
    assert.equal(isAtDefault(width, 39), false);
    // Floating-point error well within the step is no change
    assert.equal(isAtDefault(fine, 0.1 + 0.2), true);
    assert.equal(isAtDefault(fine, 0.30000001), true);
    assert.equal(isAtDefault(fine, 0.4), false);
    assert.equal(isAtDefault(fine, 0.2), false);
    // Without a step, only floating-point error is no change
    assert.equal(isAtDefault(free, 1.5), true);
    assert.equal(isAtDefault(free, 1.5 + 1e-12), true);
    assert.equal(isAtDefault(free, 1.51), false);
    assert.equal(isAtDefault(holes, 2), true);
    assert.equal(isAtDefault(holes, 3), false);
    assert.equal(isAtDefault(angle, 45), true);
    assert.equal(isAtDefault(angle, 90), false);
    // A value of the wrong kind isn't the default
    assert.equal(isAtDefault(width, "40"), false);
});

test("switches, choices and text are at their default only when equal", () => {
    assert.equal(isAtDefault(thick, false), true);
    assert.equal(isAtDefault(thick, true), false);
    assert.equal(isAtDefault(lip, true), true);
    assert.equal(isAtDefault(lip, false), false);
    assert.equal(isAtDefault(corners, "rounded"), true);
    assert.equal(isAtDefault(corners, "square"), false);
    assert.equal(isAtDefault(text, "Hi"), true);
    assert.equal(isAtDefault(text, "hi"), false);
    assert.equal(isAtDefault(text, "Hi "), false);
    assert.equal(isAtDefault(empty, ""), true);
    assert.equal(isAtDefault(empty, "a"), false);
});

test("colors are at their default in any form of the same color", () => {
    assert.equal(isAtDefault(color, "#3366cc"), true);
    assert.equal(isAtDefault(color, "#3366CC"), true);
    assert.equal(isAtDefault(color, "#36c"), true);
    assert.equal(isAtDefault(color, "#3366ccff"), true);
    assert.equal(isAtDefault(color, "color(srgb 0.2 0.4 0.8)"), true);
    assert.equal(isAtDefault({ ...color, default: "#36C" }, "#3366cc"), true);
    assert.equal(isAtDefault(color, "#3366cc80"), false);
    assert.equal(isAtDefault(color, "#ff8800"), false);
    assert.equal(isAtDefault(color, "not a color"), false);
});

test("the button shows only for a value that differs from a default", () => {
    assert.equal(showsReset(width, 40), false);
    assert.equal(showsReset(width, 80), true);
    assert.equal(showsReset(thick, true), true);
    assert.equal(showsReset(corners, "rounded"), false);
    assert.equal(showsReset(color, "#ff8800"), true);
    assert.equal(showsReset(text, "Hi"), false);
    // With no default, there's nothing to reset to
    assert.equal(showsReset(none, 5), false);
    assert.equal(showsReset({ ...text, default: null }, "a"), false);
});

test("values are written as the page shows them, with their unit", () => {
    assert.equal(formatValue(width, 40), "40 mm");
    assert.equal(formatValue(fine, 0.1 + 0.2), "0.3 mm");
    assert.equal(formatValue(free, 1.5), "1.5");
    assert.equal(formatValue(holes, 2), "2 pcs");
    assert.equal(formatValue(angle, 45), "45°");
    assert.equal(formatValue({ ...free, unit: "°" }, 30), "30°");
    assert.equal(formatValue(percent, 20), "20%");
    assert.equal(formatValue(thick, false), "off");
    assert.equal(formatValue(lip, true), "on");
    assert.equal(formatValue(corners, "rounded"), "Rounded");
    assert.equal(formatValue(corners, "oval"), "oval"); // not an option, shown as it is
    assert.equal(formatValue(color, "#3366CC"), "#3366cc");
    assert.equal(formatValue(text, "Hi"), "\"Hi\"");
    assert.equal(formatValue(empty, ""), "empty text");
});

test("the button's label names the parameter and its default", () => {
    assert.equal(resetLabel(width), "Reset Width to 40 mm");
    assert.equal(resetLabel(free), "Reset Ratio to 1.5");
    assert.equal(resetLabel(angle), "Reset Angle to 45°");
    assert.equal(resetLabel(thick), "Reset Thick to off");
    assert.equal(resetLabel(corners), "Reset Corners to Rounded");
    assert.equal(resetLabel(color), "Reset Color to #3366cc");
    assert.equal(resetLabel(text), "Reset Label to \"Hi\"");
    assert.equal(resetLabel(none), "Reset Mystery");
});

test("each field's button state follows its value", () => {
    const values = { w: 80, t: false, c: "square", k: "#3366CC" };
    const states = resetStates([width, thick, corners, color, none], (parameter) => values[parameter.key] ?? parameter.default);
    assert.deepEqual(states, [
        { key: "w", visible: true, label: "Reset Width to 40 mm" },
        { key: "t", visible: false, label: "Reset Thick to off" },
        { key: "c", visible: true, label: "Reset Corners to Rounded" },
        { key: "k", visible: false, label: "Reset Color to #3366cc" },
        { key: "x", visible: false, label: "Reset Mystery" },
    ]);
});

test("only the buttons whose state changed are updated", () => {
    const states = [
        { key: "w", visible: true, label: "Reset Width to 40 mm" },
        { key: "t", visible: false, label: "Reset Thick to off" },
        { key: "c", visible: true, label: "Reset Corners to Rounded" },
        { key: "n", visible: false, label: "Reset Holes to 2 pcs" },
    ];
    const applied = new Map([
        ["w", { visible: true, label: "Reset Width to 40 mm" }], // unchanged
        ["t", { visible: true, label: "Reset Thick to off" }], // back at its default
        ["c", { visible: true, label: "Reset Corners to Square" }], // a build changed the default
        // "n" is a field new to the page
    ]);
    assert.deepEqual(resetUpdates(states, applied).map((state) => state.key), ["t", "c", "n"]);
    assert.deepEqual(resetUpdates(states, new Map(states.map((state) => [state.key, state]))), []);
});
