// The logic behind each parameter's own reset button: whether it shows, and what it says. Everything
// here is a plain function of its arguments, with no access to the page, so that Node can test it.
// customizer.js does the page's part.

import { colorHex } from "./configuration.js";

const hasDefault = (parameter) => parameter.default !== undefined && parameter.default !== null;

// A color as "#rrggbb", or "#rrggbbaa" if it isn't opaque, in lower case, from any form the page meets:
// "#rgb", "#rgba", "#rrggbb", "#rrggbbaa", "rgb(...)", "rgba(...)", or the CSS a color picker with
// alpha reports, such as "color(srgb 1 0.4 0 / 0.5)". Returns null for anything else.
export function normalizeColor(value) {
    if (typeof value !== "string") return null;
    const text = value.trim().toLowerCase();
    let hex = null;
    if (/^#[0-9a-f]{3,4}$/.test(text)) {
        hex = "#" + [...text.slice(1)].map((digit) => digit + digit).join("");
    } else if (/^#([0-9a-f]{6}|[0-9a-f]{8})$/.test(text)) {
        hex = text;
    } else {
        const rgb = text.match(/^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*(?:[,/]\s*([\d.]+)(%?)\s*)?\)$/);
        if (rgb) {
            const [, red, green, blue, alpha, percent] = rgb;
            const opacity = alpha === undefined ? 1 : Number(alpha) / (percent ? 100 : 1);
            hex = colorHex(`color(srgb ${[red, green, blue].map((component) => Number(component) / 255).join(" ")} / ${opacity})`);
        } else {
            hex = colorHex(text);
        }
    }
    if (!hex) return null;
    return hex.length === 9 && hex.endsWith("ff") ? hex.slice(0, 7) : hex;
}

// Whether a value is a parameter's default. Numbers count as the default when they're as near to it as
// floating-point arithmetic, or a thousandth of the step, allows, and colors in any form of the same
// color. A parameter with no default has no value that's its default.
export function isAtDefault(parameter, value) {
    if (!hasDefault(parameter)) return false;
    const fallback = parameter.default;
    switch (parameter.type) {
        case "integer":
        case "number":
        case "angle": {
            if (typeof value !== "number" || typeof fallback !== "number") return false;
            const step = typeof parameter.step === "number" && parameter.step > 0 ? parameter.step : 0;
            const tolerance = Math.max(step / 1000, 1e-9 * Math.max(1, Math.abs(fallback)));
            return Math.abs(value - fallback) <= tolerance;
        }
        case "color": {
            const color = normalizeColor(value);
            return color !== null && color === normalizeColor(fallback);
        }
        default:
            return value === fallback;
    }
}

// Whether a parameter's reset button shows for its current value
export function showsReset(parameter, value) {
    return hasDefault(parameter) && !isAtDefault(parameter, value);
}

// A value as the page shows it: a number with its unit, a switch as on or off, a choice by its
// option's label, a color in hexadecimal, and text in quotes
export function formatValue(parameter, value) {
    switch (parameter.type) {
        case "integer":
        case "number":
        case "angle": {
            // Without the digits floating-point arithmetic leaves, as in 0.1 + 0.2
            const number = typeof value === "number" ? String(Number(value.toPrecision(12))) : String(value);
            const unit = parameter.type === "angle" ? "°" : parameter.unit;
            if (!unit) return number;
            // Degrees and percentages follow the number without a space
            return /^[°%′″]/.test(unit) ? `${number}${unit}` : `${number} ${unit}`;
        }
        case "boolean":
            return value ? "on" : "off";
        case "choice":
            return parameter.options?.find((option) => option.value === value)?.label ?? String(value);
        case "color":
            return normalizeColor(value) ?? String(value);
        default:
            return value === "" ? "empty text" : `"${value}"`;
    }
}

// What the button is called, for its tooltip and for screen readers, such as "Reset Width to 40 mm"
export function resetLabel(parameter) {
    return hasDefault(parameter)
        ? `Reset ${parameter.label} to ${formatValue(parameter, parameter.default)}`
        : `Reset ${parameter.label}`;
}

// The state of each parameter's button, { key, visible, label }, given the value each one has now
export function resetStates(parameters, valueOf) {
    return parameters.map((parameter) => ({
        key: parameter.key,
        visible: showsReset(parameter, valueOf(parameter)),
        label: resetLabel(parameter),
    }));
}

// The states that differ from what the page shows, `applied` by key, so that only those buttons change
export function resetUpdates(states, applied) {
    return states.filter((state) => {
        const current = applied.get(state.key);
        return !current || current.visible !== state.visible || current.label !== state.label;
    });
}
