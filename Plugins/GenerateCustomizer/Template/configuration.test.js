// Tests for configuration.js. Run with: node --test Plugins/GenerateCustomizer/Template/configuration.test.js
import test from "node:test";
import assert from "node:assert/strict";
import {
    FORMAT, VERSION, fileExtension, fileName, serialize, parse, fitValue, checkValue, isDefault, colorHex, loadMessage,
} from "./configuration.js";

const parameters = new Map([
    ["w", { key: "w", label: "Width", type: "number", default: 40, minimum: 10, maximum: 100, step: 0.5 }],
    ["n", { key: "n", label: "Holes", type: "integer", default: 2, minimum: 0, maximum: 9 }],
    ["a", { key: "a", label: "Angle", type: "angle", default: 45 }],
    ["t", { key: "t", label: "Thick", type: "boolean", default: false }],
    ["c", { key: "c", label: "Corners", type: "choice", default: "rounded", options: [
        { value: "rounded", label: "Rounded" }, { value: "square", label: "Square" },
    ] }],
    ["k", { key: "k", label: "Color", type: "color", default: "#3366cc" }],
    ["s", { key: "s", label: "Label", type: "text", default: "Hi" }],
]);
const product = "sprue-holder";
const file = (fields) => JSON.stringify({ format: FORMAT, version: VERSION, product, model: "holder", values: {}, ...fields });

test("the format and version", () => {
    assert.equal(FORMAT, "cadova-configuration");
    assert.equal(VERSION, 1);
});

test("the file is named after the product, with the product as its extension", () => {
    assert.equal(fileExtension("sprue-holder"), "sprue-holder");
    assert.equal(fileName("sprue-holder"), "sprue-holder.sprue-holder");
    // Spaces, dots, capitals and other characters become single hyphens, trimmed at the ends
    assert.equal(fileExtension("Sprue Holder"), "sprue-holder");
    assert.equal(fileExtension("my.product v2"), "my-product-v2");
    assert.equal(fileExtension("  --Odd__Name!!  "), "odd-name");
    assert.equal(fileName("A.B"), "a-b.a-b");
    // Nothing usable left gives a generic name
    assert.equal(fileExtension("..."), "customizer");
    assert.equal(fileExtension(undefined), "customizer");
    assert.equal(fileName(""), "customizer.customizer");
});

test("serializing gives a fixed key order, sorted values, two-space indent and a final newline", () => {
    const text = serialize({ product, model: "holder", values: { w: 50, c: "square", t: true } });
    assert.equal(text, [
        "{",
        `  "format": "cadova-configuration",`,
        `  "version": 1,`,
        `  "product": "sprue-holder",`,
        `  "model": "holder",`,
        `  "values": {`,
        `    "c": "square",`,
        `    "t": true,`,
        `    "w": 50`,
        "  }",
        "}",
        "",
    ].join("\n"));
    // The order of the values given doesn't matter
    assert.equal(serialize({ product, model: "holder", values: { t: true, w: 50, c: "square" } }), text);
});

test("a saved file loads back to the same values and model", () => {
    const values = { w: 55.5, n: 4, a: 30, t: true, c: "square", k: "#ff880080", s: "Name" };
    const result = parse(serialize({ product, model: "group/holder", values }), { product, parameters });
    assert.equal(result.ok, true);
    assert.equal(result.model, "group/holder");
    assert.deepEqual(result.values, values);
    assert.equal(result.applied, 7);
    assert.equal(result.kept, 0);
    assert.deepEqual(result.ignored, []);
});

test("files that aren't configurations are refused, each with its own message", () => {
    const messages = [
        parse("{ not json", { product, parameters }),
        parse("[1, 2]", { product, parameters }),
        parse(file({ format: "something-else" }), { product, parameters }),
        parse(file({ product: "other-thing" }), { product, parameters }),
        parse(file({ version: VERSION + 1 }), { product, parameters }),
        parse(file({ version: "1" }), { product, parameters }),
        parse(file({ values: [1] }), { product, parameters }),
    ];
    for (const result of messages) {
        assert.equal(result.ok, false);
        assert.equal(typeof result.error, "string");
        assert.equal("values" in result, false);
    }
    assert.equal(new Set(messages.map((result) => result.error)).size, messages.length, "the messages differ");
    assert.match(messages[0].error, /isn't valid JSON/);
    assert.match(messages[2].error, /isn't a settings file/);
    assert.match(messages[3].error, /other-thing/);
    assert.match(messages[4].error, /newer/);
    // Other JSON that isn't an object is refused the same way as a list
    assert.equal(parse("null", { product, parameters }).error, messages[1].error);
    assert.equal(parse("42", { product, parameters }).error, messages[1].error);
});

test("an older or current version is read", () => {
    assert.equal(parse(file({ version: VERSION }), { product, parameters }).ok, true);
    assert.equal(parse(file({ version: 0 }), { product, parameters }).ok, false);
    assert.equal(parse(file({ version: 1.5 }), { product, parameters }).ok, false);
});

test("an empty set of values is valid and applies nothing", () => {
    const result = parse(file({ values: {} }), { product, parameters });
    assert.deepEqual(result, { ok: true, model: "holder", values: {}, applied: 0, kept: 0, ignored: [] });
    // Values left out entirely are the same
    const text = JSON.stringify({ format: FORMAT, version: VERSION, product });
    assert.deepEqual(parse(text, { product, parameters }), { ok: true, model: null, values: {}, applied: 0, kept: 0, ignored: [] });
});

test("loading keeps numbers as they are, and using them clamps them to the range and snaps them to the step", () => {
    // A range can depend on another value in the same file, so loading only checks the type
    const result = parse(file({ values: { w: 500, n: -3, a: 1e6, x: 20.3 } }), { product, parameters });
    assert.deepEqual(result.values, { w: 500, n: -3, a: 1e6, x: 20.3 });
    assert.equal(checkValue(parameters.get("w"), 500).value, 500);

    // The value the page uses: the angle has no range, the holes go to their minimum, not their default
    assert.equal(fitValue(parameters.get("w"), 500).value, 100);
    assert.equal(fitValue(parameters.get("n"), -3).value, 0);
    assert.equal(fitValue(parameters.get("a"), 1e6).value, 1e6);
    // Snapped from the minimum, as the controls count steps, without floating point noise
    assert.equal(fitValue(parameters.get("w"), 20.3).value, 20.5);
    assert.equal(fitValue(parameters.get("w"), 20.2).value, 20);
    const tenths = { key: "x", type: "number", default: 0, minimum: 0, maximum: 1, step: 0.1 };
    assert.equal(fitValue(tenths, 0.3).value, 0.3);
    assert.equal(fitValue(tenths, 0.71).value, 0.7);
    // A minimum off the step's grid counts steps from the minimum
    const offset = { key: "x", type: "number", default: 1.5, minimum: 1.5, maximum: 9.5, step: 2 };
    assert.equal(fitValue(offset, 4).value, 3.5);
    // Snapping never leaves the range
    assert.equal(fitValue(offset, 9.5).value, 9.5);
    assert.equal(fitValue({ ...offset, maximum: 10 }, 10).value, 9.5);
    // Integers are whole numbers
    assert.equal(fitValue(parameters.get("n"), 3.6).value, 4);
});

test("a range that depends on another loaded value takes the value once the range allows it", () => {
    // Holes fit 4 at the default width; the file also widens the plate, which fits 9
    const holes = { key: "h", label: "Holes", type: "integer", default: 2, minimum: 0, maximum: 4 };
    const page = new Map([["w", parameters.get("w")], ["h", holes]]);
    const result = parse(file({ values: { w: 80, h: 8 } }), { product, parameters: page });
    assert.deepEqual(result.values, { w: 80, h: 8 });
    assert.equal(result.applied, 2);
    // The control shows what fits the range it has now, and the build after the width uses 8
    assert.equal(fitValue(holes, result.values.h).value, 4);
    assert.equal(fitValue({ ...holes, maximum: 9 }, result.values.h).value, 8);
});

test("a value of the wrong type is skipped with a reason", () => {
    const result = parse(file({ values: { w: "50", n: true, t: "yes", c: "hexagon", k: "red", s: 5, a: null } }), { product, parameters });
    assert.equal(result.ok, true);
    assert.deepEqual(result.values, {});
    assert.equal(result.applied, 0);
    assert.deepEqual(result.ignored.map((entry) => entry.key).sort(), ["a", "c", "k", "n", "s", "t", "w"]);
    for (const entry of result.ignored) assert.equal(typeof entry.reason, "string");
    assert.match(result.ignored.find((entry) => entry.key === "w").reason, /number/);
    assert.match(result.ignored.find((entry) => entry.key === "c").reason, /option/);
});

test("booleans, choices and colors follow the page's own rules", () => {
    assert.deepEqual(fitValue(parameters.get("t"), true), { value: true });
    assert.equal("value" in fitValue(parameters.get("t"), 1), false);
    assert.deepEqual(fitValue(parameters.get("c"), "square"), { value: "square" });
    assert.equal("value" in fitValue(parameters.get("c"), "Square"), false); // option values are exact
    // Colors are "#rrggbb" or "#rrggbbaa", in either case, kept in lower case
    assert.deepEqual(fitValue(parameters.get("k"), "#FF8800"), { value: "#ff8800" });
    assert.deepEqual(fitValue(parameters.get("k"), "#ff880080"), { value: "#ff880080" });
    for (const bad of ["#f80", "ff8800", "#ff88001", "rgb(1,2,3)", 0xff8800]) {
        assert.equal("value" in fitValue(parameters.get("k"), bad), false, String(bad));
    }
    // Numbers must be numbers
    assert.equal("value" in fitValue(parameters.get("w"), NaN), false);
    assert.equal("value" in fitValue(parameters.get("w"), Infinity), false);
    // Text, and a type the page doesn't know, which it shows as text, take strings
    assert.deepEqual(fitValue(parameters.get("s"), ""), { value: "" });
    assert.deepEqual(fitValue({ key: "z", type: "future", default: "x" }, "y"), { value: "y" });
    assert.equal("value" in fitValue({ key: "z", type: "future", default: "x" }, 3), false);
});

test("a name the page doesn't know yet keeps a well-formed value for when its field appears", () => {
    const result = parse(file({ values: { w: 50, later: 3, flag: true, shape: "star", tint: "#AABBCC" } }), { product, parameters });
    assert.deepEqual(result.values, { w: 50, later: 3, flag: true, shape: "star", tint: "#AABBCC" });
    assert.equal(result.applied, 1);
    assert.equal(result.kept, 4);
    assert.deepEqual(result.ignored, []);
    // Once the parameter appears, its value is fitted to it like any other
    const appeared = { key: "later", type: "integer", default: 1, minimum: 0, maximum: 2 };
    assert.equal(fitValue(appeared, result.values.later).value, 2);
});

test("a parameter of another model survives a load and applies on that model", () => {
    // Only the plate's parameters are known; the washer's thickness is kept
    const plate = new Map([["w", parameters.get("w")]]);
    const result = parse(file({ model: "plate", values: { w: 60, thickness: 3 } }), { product, parameters: plate });
    assert.deepEqual(result.values, { w: 60, thickness: 3 });
    assert.equal(result.kept, 1);
    const washer = { key: "thickness", type: "number", default: 1.5, minimum: 1, maximum: 5, step: 0.5 };
    assert.equal(fitValue(washer, result.values.thickness).value, 3);
});

test("a value that can't be a setting's is ignored with a reason, known name or not", () => {
    const long = "k".repeat(201);
    const text = `{"format":"${FORMAT}","version":1,"product":"${product}","values":{`
        + `"a":{"x":1},"b":[1],"c":null,"${long}":1,"__proto__":{"w":1},"d":"${"x".repeat(10001)}","toString":2,"w":{}}}`;
    const result = parse(text, { product, parameters });
    assert.deepEqual(Object.keys(result.values), ["toString"]); // a plain name, even if Object has it
    assert.equal(Object.getPrototypeOf(result.values), Object.prototype);
    assert.deepEqual(result.ignored.map((entry) => entry.key).sort(), ["__proto__", "a", "b", "c", "d", long, "w"].sort());
    for (const entry of result.ignored) assert.equal(typeof entry.reason, "string");
    assert.equal(result.applied, 0);
    assert.equal(result.kept, 1);
});

test("values equal to the default are left out of the values applied", () => {
    const result = parse(file({ values: { w: 40, t: false, k: "#3366CC", n: 5 } }), { product, parameters });
    assert.deepEqual(result.values, { n: 5 });
    assert.equal(result.applied, 1);
    assert.deepEqual(result.ignored, []);
    // A value that only fits onto its default when used is kept, since its range can change
    assert.deepEqual(parse(file({ values: { w: 40.1 } }), { product, parameters }).values, { w: 40.1 });
    assert.equal(isDefault(parameters.get("k"), "#3366cc"), true);
    assert.equal(isDefault(parameters.get("w"), 41), false);
});

test("counts add up across applied, kept, defaults and ignored", () => {
    const result = parse(file({ values: { w: 60, n: 3, t: true, c: "nope", gone: 1, bad: null, s: "Hi" } }), { product, parameters });
    assert.equal(result.applied, 3);
    assert.equal(result.kept, 1);
    assert.equal(result.ignored.length, 2);
    assert.deepEqual(Object.keys(result.values).sort(), ["gone", "n", "t", "w"]);
});

test("the message after loading says what was loaded, kept and ignored", () => {
    const message = (applied, kept, ignored) => loadMessage({ applied, kept, ignored: Array.from({ length: ignored }, (_, i) => ({ key: String(i), reason: "x" })) });
    assert.equal(message(14, 0, 0), "Loaded 14 settings.");
    assert.equal(message(1, 0, 0), "Loaded 1 setting.");
    assert.equal(message(0, 0, 0), "Loaded 0 settings.");
    assert.equal(message(14, 0, 2), "Loaded 14 settings. 2 ignored.");
    assert.equal(message(14, 3, 1), "Loaded 14 settings. 3 more apply when their fields appear. 1 ignored.");
    assert.equal(message(2, 1, 0), "Loaded 2 settings. 1 more applies when its field appears.");
});

test("the parameters can be a plain object too", () => {
    const result = parse(file({ values: { w: 60 } }), { product, parameters: Object.fromEntries(parameters) });
    assert.deepEqual(result.values, { w: 60 });
});

test("a model name that isn't a string is treated as none", () => {
    assert.equal(parse(file({ model: 3 }), { product, parameters }).model, null);
    assert.equal(parse(file({ model: "" }), { product, parameters }).model, null);
});

test("color inputs report hexadecimal or CSS colors, made into the model's hexadecimal", () => {
    assert.equal(colorHex("#FF8800"), "#ff8800");
    assert.equal(colorHex("color(srgb 1 0.4 0)"), "#ff6600");
    assert.equal(colorHex("color(srgb 1 0.4 0 / 0.5)"), "#ff660080");
    assert.equal(colorHex("color(srgb 1 0.4 0 / 50%)"), "#ff660080");
    assert.equal(colorHex("color(srgb 1 0.4 0 / 1)"), "#ff6600");
    assert.equal(colorHex("red"), null);
});
