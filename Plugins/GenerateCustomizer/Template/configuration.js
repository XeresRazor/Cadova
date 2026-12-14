// The customizer's settings files, and the rules for the values a parameter can take. Everything here
// is a plain function of its arguments, with no access to the page, so that Node can test it.
// customizer.js does the page's part.
//
// A settings file is JSON:
//
//     { "format": "cadova-configuration", "version": 1, "product": "sprue-holder",
//       "model": "holder", "values": { "<parameter key>": <value>, ... } }
//
// It holds the values that differ from their defaults, by parameter key, and the model on screen. A
// key is an opaque string that stands for the file a parameter is declared in and its label, so a
// file still fits after the model is edited, unless a label is renamed or moved to another file.
// Its name and extension come from the product, such as "sprue-holder.sprue-holder".

export const FORMAT = "cadova-configuration";

// The newest version of the format this page reads. Files of an older version are read too.
export const VERSION = 1;

// The product's name in lower-case letters, digits and single hyphens, as a file extension
export function fileExtension(product) {
    const name = String(product ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    return name || "customizer";
}

// The name a settings file is saved under: the product, with the product as its extension
export function fileName(product) {
    const name = fileExtension(product);
    return `${name}.${name}`;
}

// The file's text: its fields in a fixed order, the values sorted by key, indented by two spaces,
// with a line break at the end
export function serialize({ product, model, values }) {
    const sorted = Object.fromEntries(Object.keys(values).sort().map((key) => [key, values[key]]));
    return JSON.stringify({ format: FORMAT, version: VERSION, product, model, values: sorted }, null, 2) + "\n";
}

// A color input's value in the hexadecimal the model reads: "#rrggbb", or "#rrggbbaa" if it isn't
// opaque. Browsers with alpha in their color picker report CSS instead, such as
// "color(srgb 1 0.4 0 / 0.5)". Returns null for anything else.
export function colorHex(value) {
    if (/^#[0-9a-f]{6}$/i.test(value)) return value.toLowerCase();
    const match = value.match(/^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+)(%?))?\s*\)$/);
    if (!match) return null;
    const [, red, green, blue, alpha, percent] = match;
    const opacity = alpha === undefined ? 1 : Number(alpha) / (percent ? 100 : 1);
    const components = [red, green, blue].map(Number).concat(opacity < 0.998 ? [opacity] : []);
    return "#" + components.map((component) =>
        Math.round(Math.min(Math.max(component, 0), 1) * 255).toString(16).padStart(2, "0")).join("");
}

// How many digits a number has after the decimal point, in its shortest form
function decimals(number) {
    const [digits, exponent] = String(number).split("e");
    const fraction = digits.split(".")[1]?.length ?? 0;
    return Math.max(0, fraction - Number(exponent ?? 0));
}

// A number made to fit a parameter as its controls do: whole for an integer, within the range, and on
// the step, counted from the minimum like a slider's
function fitNumber(parameter, value) {
    let result = parameter.type === "integer" ? Math.round(value) : value;
    const { minimum, maximum, step } = parameter;
    if (minimum !== undefined) result = Math.max(result, minimum);
    if (maximum !== undefined) result = Math.min(result, maximum);
    if (typeof step === "number" && step > 0) {
        const base = minimum ?? 0;
        // Rounded to the digits of the step and the minimum, so that 3 steps of 0.1 are 0.3
        const places = Math.min(Math.max(decimals(step), decimals(base)), 20);
        const at = (count) => Number((base + count * step).toFixed(places));
        let count = Math.round((result - base) / step);
        if (maximum !== undefined && at(count) > maximum) count -= 1;
        result = at(count);
    }
    return result;
}

// Whether a value is of the kind a parameter takes: { value }, with a color in lower case, or
// { reason } it isn't. Numbers aren't brought into the range here, since a range can depend on other
// values; fitValue does that when the value is used.
export function checkValue(parameter, value) {
    switch (parameter.type) {
        case "boolean":
            return typeof value === "boolean" ? { value } : { reason: "Not on or off (true or false)." };
        case "choice":
            return parameter.options.some((option) => option.value === value)
                ? { value } : { reason: "Not one of the options." };
        case "color":
            return typeof value === "string" && /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(value)
                ? { value: value.toLowerCase() } : { reason: "Not a color in the form #rrggbb or #rrggbbaa." };
        case "integer":
        case "number":
        case "angle":
            return typeof value === "number" && Number.isFinite(value) ? { value } : { reason: "Not a number." };
        default:
            // The page shows a parameter of any other type as text
            return typeof value === "string" ? { value } : { reason: "Not text." };
    }
}

// A value made to fit a parameter: { value } with the value it gets, or { reason } it can't take it.
// Numbers out of range are brought into it and onto its step; a value of the wrong kind is refused.
export function fitValue(parameter, value) {
    const checked = checkValue(parameter, value);
    if ("value" in checked && typeof checked.value === "number") return { value: fitNumber(parameter, checked.value) };
    return checked;
}

// The longest name and text value a file can hold, well beyond any a model uses
const MAX_KEY_LENGTH = 200;
const MAX_TEXT_LENGTH = 10000;

// Whether a value could be some parameter's, for a name the page doesn't know yet: a number, on or
// off, or text. Returns a reason it can't, or null.
function malformed(key, value) {
    if (key.length > MAX_KEY_LENGTH) return "The name is too long to be a setting's.";
    if (key === "__proto__") return "Not a name a setting can have.";
    if (typeof value === "string") return value.length > MAX_TEXT_LENGTH ? "The text is too long." : null;
    if (typeof value === "number") return Number.isFinite(value) ? null : "Not a number.";
    if (typeof value === "boolean") return null;
    return "Not a value any setting takes (a number, true or false, or text).";
}

const count = (number, one, many) => `${number} ${number === 1 ? one : many}`;

// What the page says after loading a file that parse accepted
export function loadMessage({ applied, kept, ignored }) {
    const parts = [`Loaded ${count(applied, "setting", "settings")}.`];
    if (kept) parts.push(kept === 1 ? "1 more applies when its field appears." : `${kept} more apply when their fields appear.`);
    if (ignored.length) parts.push(`${ignored.length} ignored.`);
    return parts.join(" ");
}

// Whether a value, made to fit, is the parameter's default, which the page doesn't keep as a change
export function isDefault(parameter, value) {
    if (parameter.type === "color" && typeof value === "string" && typeof parameter.default === "string") {
        return value.toLowerCase() === parameter.default.toLowerCase();
    }
    return value === parameter.default;
}

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

// Reads a settings file's text for a page, given its product and the parameters it knows by key (a
// Map or a plain object). Returns { ok: true, model, values, applied, kept, ignored }. The values are
// the ones to keep as changed: those of known parameters that are of the right kind and differ from
// the default (applied is how many), and those of names the page doesn't know yet, such as a
// parameter that only appears for some choice, that could be a setting's (kept is how many). Like
// the page's own changed values, they're brought into range when they're used, since a range can
// depend on another value in the file. Ignored lists the values left out, each { key, reason }. A
// file that isn't for this page is refused as a whole, with { ok: false, error }.
export function parse(text, { product, parameters }) {
    let file;
    try {
        file = JSON.parse(text);
    } catch {
        return { ok: false, error: "This file isn't valid JSON, so it can't be a settings file." };
    }
    if (!isObject(file)) return { ok: false, error: "This file doesn't hold settings." };
    if (file.format !== FORMAT) return { ok: false, error: "This file isn't a settings file for a Cadova customizer." };
    if (file.product !== product) {
        return { ok: false, error: typeof file.product === "string"
            ? `This file holds settings for "${file.product}", not for this customizer.`
            : "This settings file doesn't say which customizer it's for." };
    }
    if (!Number.isInteger(file.version) || file.version < 1) {
        return { ok: false, error: "This settings file has no valid version." };
    }
    if (file.version > VERSION) {
        return { ok: false, error: "This settings file was saved by a newer customizer than this page, which can't read it." };
    }
    const given = file.values ?? {};
    if (!isObject(given)) return { ok: false, error: "This settings file's values aren't a set of named settings." };

    const lookup = parameters instanceof Map
        ? (key) => parameters.get(key)
        : (key) => (Object.hasOwn(parameters, key) ? parameters[key] : undefined);
    const values = [];
    const ignored = [];
    let applied = 0, kept = 0;
    for (const key of Object.keys(given)) {
        const value = given[key];
        const problem = malformed(key, value);
        if (problem) {
            ignored.push({ key, reason: problem });
            continue;
        }
        const parameter = lookup(key);
        if (!parameter) {
            values.push([key, value]);
            kept += 1;
            continue;
        }
        const checked = checkValue(parameter, value);
        if (!("value" in checked)) {
            ignored.push({ key, reason: checked.reason });
        } else if (!isDefault(parameter, checked.value)) {
            values.push([key, checked.value]);
            applied += 1;
        }
    }
    const model = typeof file.model === "string" && file.model ? file.model : null;
    return { ok: true, model, values: Object.fromEntries(values), applied, kept, ignored };
}
