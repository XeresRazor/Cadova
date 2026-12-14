import * as THREE from "three";
import { ViewportControls } from "./navigation.js";
import { toCreasedNormals } from "three/addons/utils/BufferGeometryUtils.js";
import { ModelBuilder, CancelledError } from "./builder.js";
import { read3MF } from "./threemf.js";
import { readPreview } from "./preview.js";
import { ViewportGrid } from "./grid.js";
import { OriginAxes, AxisIndicator } from "./axes.js";
import { frameIsometric } from "./camera.js";
import { ViewportRenderer } from "./rendering.js";
import { setupLighting } from "./lighting.js";
import {
    sectionName, groupBySection, showsTools, matchingKeys, describeGroups, reconcileContainers,
    resolveHelpImage, placePopover, createStore, storageKey, planMoves, labelClickAction, isFoldable, startsFolded,
} from "./sections.js";
import { colorHex, fitValue, isDefault, parse, serialize, fileName, fileExtension, loadMessage } from "./configuration.js";
import { resetStates, resetUpdates } from "./reset.js";

const $ = (id) => document.getElementById(id);

// The models and their parameters come from the model itself, listed once it has loaded. A
// parameter is identified by an opaque key, which the page never takes apart. The key stands for
// the file the parameter is declared in and its label, so models that use the same declaration
// share its value, such as one declared for a whole project, and a key stays the same when the
// model's source is edited around the declaration. Only changed values are kept, by key; everything
// else has its default. Values aren't kept in the address, since a link would outlive the keys,
// which change when a label is renamed.
//
// Which parameters a model uses can depend on its values, such as a choice of shape that each has
// parameters of its own, so every preview reports the ones it used, and the form follows. A model's
// `parameters` are the ones it uses now, and `known` every one it has used, whose changed values are
// kept while they're hidden.
let catalog, models, model;
const changed = {};

// MARK: Form

const form = $("parameters");
const controls = new Map();
// Each field's reset button, by parameter key: the button, what takes the focus after it's used, and
// the state it shows, { visible, label }
const resets = new Map();
const tabs = new Map();

// Sets the page up for the model chosen by the page's cadova-model meta tag, or else every model that
// has parameters, with a tab for each
function setUp(listing) {
    catalog = listing;
    const chosen = document.querySelector('meta[name="cadova-model"]')?.content;
    models = catalog.models.filter((m) => chosen ? m.name === chosen : m.parameters.length > 0);
    if (!models.length) throw new Error(chosen ? `The model "${chosen}" wasn't found.` : "No model has parameters to customize.");
    for (const m of models) m.known = new Map(m.parameters.map((parameter) => [parameter.key, parameter]));

    const hash = new URLSearchParams(location.hash.slice(1));
    model = models.find((m) => m.name === hash.get("model")) ?? models[0];
    writeHash(); // anything else in the address, such as values from an older link, doesn't apply

    const single = models.length === 1;
    showHeader();

    if (!single && models.length > tabLimit) {
        setUpMenu();
    } else if (!single) {
        for (const m of models) {
            const tab = Object.assign(document.createElement("button"), { type: "button", textContent: tabTitle(m) });
            tab.setAttribute("role", "tab");
            tab.addEventListener("click", () => select(m));
            $("models").append(tab);
            tabs.set(m, tab);
        }
        $("models").hidden = false;
    }
    showForm();
}

// The page's text when nothing describes the model
const defaultSubtitle = $("subtitle").textContent;

// The heading and introduction, a single model's own, or with several, the project's, and the byline
// of the model on show. Without a title from metadata, the page is named after the model, or for
// several, the product.
function showHeader() {
    const single = models.length === 1;
    const product = document.querySelector('meta[name="cadova-product"]')?.content;
    const title = single
        ? model.title ?? humanize(model.name.split("/").pop())
        : catalog.title ?? (product ? humanize(product) : "Customizer");
    document.title = `${title} customizer`;
    $("title").textContent = title;
    setRichText($("subtitle"), (single ? model.description : catalog.description) ?? defaultSubtitle);
    showByline();
}

// Who made the model on show, its license, and where its source is, if the page was given that
function showByline() {
    const byline = $("byline");
    byline.replaceChildren();
    const parts = [];
    const author = model.author ?? catalog.author;
    if (author) parts.push(`By ${author}`);
    const license = model.license ?? catalog.license;
    if (license) parts.push(/licen[cs]e/i.test(license) ? license : `${license} License`);
    const source = document.querySelector('meta[name="cadova-source"]')?.content;
    if (source) parts.push(Object.assign(document.createElement("a"), { href: source, textContent: "Source code", target: "_blank", rel: "noopener" }));
    parts.forEach((part, index) => byline.append(...(index ? [" · ", part] : [part])));
    byline.hidden = parts.length === 0;
}

// Fills an element with text, keeping its line breaks and making web addresses into links. The text
// comes from the model, so it's added as text, never as markup.
function setRichText(element, text) {
    element.replaceChildren();
    text.split("\n").forEach((line, index) => {
        if (index) element.append(document.createElement("br"));
        let end = 0;
        for (const match of line.matchAll(/https?:\/\/[^\s<>"]+/g)) {
            // Punctuation after an address usually ends the sentence, and a closing parenthesis
            // belongs to the address only if it opens one
            let url = match[0];
            while (/[.,;:!?'"\]]$/.test(url) || (url.endsWith(")") && !url.includes("("))) url = url.slice(0, -1);
            element.append(line.slice(end, match.index));
            element.append(Object.assign(document.createElement("a"), { href: url, textContent: url, target: "_blank", rel: "noopener" }));
            end = match.index + url.length;
        }
        element.append(line.slice(end));
    });
}

// A model's metadata as a build reported it, which can depend on its parameters
function updateMetadata(m, metadata) {
    const changed = ["title", "description", "author", "license"].filter((key) => m[key] !== metadata[key]);
    if (!changed.length) return;
    for (const key of changed) {
        // A title or description the model shared with the project stays shared: it is the project's
        // own, which a build can change along with the parameters (a summary of the sizes, say), so
        // the project's copy follows, and the model's description isn't shown a second time as its own
        const previous = m[key];
        const shared = ["title", "description"].includes(key) && catalog[key] === previous;
        m[key] = metadata[key];
        if (shared) {
            for (const other of models) if (other[key] === previous) other[key] = metadata[key];
            catalog[key] = metadata[key];
        }
    }
    // Tab titles depend on each other, since a clash names the groups too
    for (const [other, tab] of tabs) tab.textContent = tabTitle(other);
    const option = [...$("model-menu").options].find((option) => option.value === m.name);
    if (option) option.textContent = modelTitle(m);
    if (m !== model) return;
    showHeader();
    showModelDescription();
}

// A model's own description above its settings, when there are several models with different ones
function showModelDescription() {
    let element = form.querySelector(".model-description");
    const description = models.length > 1 ? model.description : null;
    if (!description || description === catalog.description) {
        element?.remove();
        return;
    }
    if (!element) {
        element = Object.assign(document.createElement("p"), { className: "model-description" });
        form.prepend(element);
    }
    setRichText(element, description);
}

// With more models than fit as tabs, the page offers a menu instead, with a section for each group.
// Tests lower the limit to try the menu with fewer models.
const tabLimit = window.cadovaTabLimit ?? 5;

function setUpMenu() {
    const menu = $("model-menu");
    let section = null, sectionKey = null;
    for (const m of models) {
        const groups = m.groups ?? [];
        const key = groups.join("/");
        if (!groups.length) {
            section = null;
        } else if (key !== sectionKey) {
            section = Object.assign(document.createElement("optgroup"), { label: groups.map(humanize).join(" › ") });
            menu.append(section);
        }
        sectionKey = groups.length ? key : null;
        // The menu's sections show the groups, so its entries don't need to
        (section ?? menu).append(Object.assign(document.createElement("option"), { value: m.name, textContent: modelTitle(m) }));
    }
    menu.value = model.name;
    menu.addEventListener("change", () => select(models.find((m) => m.name === menu.value)));
    menu.hidden = false;
}

// A project's metadata applies to every model that doesn't override it, so a model whose title is the
// project's is named after itself instead
function modelTitle(m) {
    return m.title && m.title !== catalog.title ? m.title : humanize(m.name.split("/").pop());
}

// Tabs don't show groups, so a tab whose title another model shares names its groups too
function tabTitle(m) {
    const title = modelTitle(m);
    const clashes = models.some((other) => other !== m && modelTitle(other) === title);
    return clashes && m.groups?.length ? [...m.groups.map(humanize), title].join(" › ") : title;
}

function showForm() {
    closeHelp(false);
    controls.clear();
    resets.clear();
    for (const [m, tab] of tabs) tab.setAttribute("aria-selected", m === model);
    $("model-menu").value = model.name;
    showModelDescription();
    showByline();
    fields.clear();
    containers.clear();
    sectionsRoot.replaceChildren();
    query = "";
    searchInput.value = "";
    layoutFields(model.parameters);
    updateReset();
}

// The form's fields, by parameter key, kept while they're in use
const fields = new Map();
let fieldCount = 0;

function addField(parameter) {
    const element = field(parameter, fieldCount++);
    fields.set(parameter.key, element);
    return element;
}

// MARK: Sections

// Puts an element before another in a parent, or last. Where the browser can move an element without
// resetting it (moveBefore), focus and pointer capture inside it survive.
function moveElement(parent, element, before) {
    if (element.parentNode === parent && element.nextSibling === before) return;
    if (typeof parent.moveBefore === "function" && element.parentNode === parent) parent.moveBefore(element, before);
    else parent.insertBefore(element, before);
}

// The element a pointer is held down on, such as a slider being dragged
let pressed = null;
document.addEventListener("pointerdown", (event) => { pressed = event.target; }, true);
for (const type of ["pointerup", "pointercancel"]) document.addEventListener(type, () => { pressed = null; }, true);

// Each section of parameters has a container with a header, and the parameters with no section share
// one without. The open or closed state of each section, and which fields are folded, are remembered
// for this page.
const sectionsRoot = $("sections");
const searchInput = $("parameter-search");
const store = createStore(() => window.localStorage);
const pageKey = location.pathname;
const containers = new Map(); // by group key, in order of the page
let layout = { groups: [], parameters: [] };
let query = "";
let containerCount = 0;

const isSectionOpen = (section) => store.get(storageKey("sections", pageKey, section)) !== "closed";

function setSectionOpen(section, open) {
    store.set(storageKey("sections", pageKey, section), open ? "open" : "closed");
    refreshSections();
}

function makeContainer(group) {
    const element = document.createElement("div");
    element.className = group.section === null ? "section unnamed" : "section";
    element.dataset.group = group.key;
    const body = Object.assign(document.createElement("div"), { className: "section-body" });
    const container = { element, body, button: null, count: null };
    if (group.section !== null) {
        body.id = `section-${containerCount++}`;
        const heading = Object.assign(document.createElement("h2"), { className: "section-heading" });
        const button = Object.assign(document.createElement("button"), { type: "button", className: "section-toggle" });
        button.setAttribute("aria-controls", body.id);
        const chevron = Object.assign(document.createElement("span"), { className: "chevron" });
        chevron.setAttribute("aria-hidden", "true");
        const name = Object.assign(document.createElement("span"), { className: "section-name", textContent: group.section });
        const count = Object.assign(document.createElement("span"), { className: "section-count" });
        button.append(chevron, name, count);
        button.addEventListener("click", () => setSectionOpen(group.section, !isSectionOpen(group.section)));
        heading.append(button);
        element.append(heading);
        Object.assign(container, { button, count });
    }
    element.append(body);
    return container;
}

// The search box and the expand and collapse buttons, offered when there's something to organize
function updateTools() {
    const show = showsTools(layout.parameters);
    $("form-tools").hidden = !show;
    $("section-buttons").hidden = !layout.groups.some((group) => group.section !== null);
    if (!show && query) {
        query = "";
        searchInput.value = "";
    }
}

// Shows the sections as their remembered state and the search say. While searching, only matching
// fields show, in sections that are open whatever state they were left in, and sections with no match
// are hidden. Clearing the search brings back the state they were left in.
function refreshSections() {
    const matching = matchingKeys(layout.parameters, query);
    for (const description of describeGroups(layout.groups, matching, isSectionOpen)) {
        const container = containers.get(description.key);
        if (!container) continue;
        container.element.hidden = description.hidden;
        if (container.button) {
            container.button.setAttribute("aria-expanded", String(description.open));
            container.body.hidden = !description.open;
            container.count.textContent = description.shown === description.total
                ? String(description.total) : `${description.shown} of ${description.total}`;
        }
    }
    for (const parameter of layout.parameters) {
        const element = fields.get(parameter.key);
        if (element) element.hidden = matching !== null && !matching.has(parameter.key);
    }
    $("no-results").hidden = matching === null || matching.size > 0;
    $("expand-all").disabled = $("collapse-all").disabled = matching !== null;
}

// Return in the search box doesn't submit the form, which would reload the page and lose the values
form.addEventListener("submit", (event) => event.preventDefault());
searchInput.addEventListener("input", () => {
    query = searchInput.value;
    refreshSections();
});

for (const [id, open] of [["expand-all", true], ["collapse-all", false]]) {
    $(id).addEventListener("click", () => {
        for (const group of layout.groups) {
            if (group.section !== null) store.set(storageKey("sections", pageKey, group.section), open ? "open" : "closed");
        }
        refreshSections();
    });
}

// MARK: Help

// A popover with a parameter's help, by the button that opened it. Only one is open at a time.
const popover = Object.assign(document.createElement("div"), { className: "help-popover", id: "help-popover", hidden: true });
popover.setAttribute("role", "dialog");
popover.tabIndex = -1;
document.body.append(popover);
let openHelp = null;

function toggleHelp(button, parameter) {
    const wasOpen = openHelp?.button === button;
    closeHelp(false);
    if (!wasOpen) showHelp(button, parameter);
}

function showHelp(button, parameter) {
    const { text, image, alt } = parameter.help;
    popover.replaceChildren();
    popover.setAttribute("aria-label", `Help for ${parameter.label}`);
    if (text) {
        const paragraph = Object.assign(document.createElement("div"), { className: "help-text" });
        setRichText(paragraph, text);
        popover.append(paragraph);
    }
    let picture = null;
    if (image) {
        picture = document.createElement("img");
        picture.loading = "lazy";
        picture.alt = alt ?? "";
        // The popover grows when the image arrives, so it's placed again
        picture.addEventListener("load", placeHelp);
        picture.addEventListener("error", () => { picture.remove(); placeHelp(); });
        popover.append(picture);
    }
    openHelp = { button };
    // The popover is fixed to the window, so it follows its button when the window or the form scrolls
    window.addEventListener("scroll", placeHelp, true);
    button.setAttribute("aria-expanded", "true");
    button.setAttribute("aria-controls", popover.id);
    popover.hidden = false;
    placeHelp();
    if (picture) {
        helpImageURL(image).then((url) => {
            if (!url) {
                picture.remove();
                placeHelp();
                return;
            }
            if (picture.isConnected) picture.src = url;
        });
    }
}

function closeHelp(returnFocus) {
    if (!openHelp) return;
    const { button } = openHelp;
    openHelp = null;
    window.removeEventListener("scroll", placeHelp, true);
    popover.hidden = true;
    popover.replaceChildren();
    button.setAttribute("aria-expanded", "false");
    if (returnFocus) button.focus();
}

// Below the button, inside the window, or as a sheet along the bottom of a narrow one
function placeHelp() {
    if (!openHelp) return;
    popover.style.left = popover.style.top = "";
    popover.classList.remove("sheet");
    const anchor = openHelp.button.getBoundingClientRect();
    const result = placePopover({
        anchor,
        size: { width: popover.offsetWidth, height: popover.offsetHeight },
        viewport: { width: document.documentElement.clientWidth, height: document.documentElement.clientHeight },
    });
    if (result.placement === "sheet") {
        popover.classList.add("sheet");
    } else {
        popover.style.left = `${result.left}px`;
        popover.style.top = `${result.top}px`;
    }
}

document.addEventListener("pointerdown", (event) => {
    if (openHelp && !popover.contains(event.target) && !openHelp.button.contains(event.target)) closeHelp(false);
}, true);
document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && openHelp) {
        event.preventDefault();
        closeHelp(true);
    }
});
window.addEventListener("resize", placeHelp);

// The address of a help image: an absolute address as it is, or else the package resource of that
// name, which the plugin copies next to the page, listed in resources.json
let resourceList = null;
async function helpImageURL(name) {
    const direct = resolveHelpImage(name, []);
    if (direct?.url) return direct.url;
    // With the customizer's version, like the other files the page loads
    const address = (path) => Object.assign(new URL(path, import.meta.url), { search: new URL(import.meta.url).search });
    try {
        resourceList ??= fetch(address("resources.json")).then((response) => response.ok ? response.json() : []);
        const found = resolveHelpImage(name, await resourceList);
        return found?.resource ? address(`resources/${found.resource.split("/").map(encodeURIComponent).join("/")}`).href : null;
    } catch {
        resourceList = null;
        return null;
    }
}

// A parameter's description as a string to compare, with its keys in a fixed order, since the
// model's JSON doesn't keep one
function parameterSignature(parameter) {
    return JSON.stringify(parameter, (key, value) => value && typeof value === "object" && !Array.isArray(value)
        ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
        : value);
}

// Takes the parameters a build used. If they differ from the ones on the form, the form changes to
// match, leaving the fields that stay where they are, so the control in use isn't disturbed.
function updateParameters(m, parameters) {
    for (const parameter of parameters) m.known.set(parameter.key, parameter);
    const sameOrder = parameters.length === m.parameters.length
        && parameters.every((parameter, index) => parameter.key === m.parameters[index].key);
    m.parameters = parameters;
    if (m !== model) return;
    if (sameOrder && parameters.every((parameter) => fields.get(parameter.key)?.dataset.parameter === parameterSignature(parameter))) return;
    layoutFields(parameters);
}

// Puts the fields for a model's parameters on the form, in a container for each section. Containers
// and fields that are still wanted stay where they are, and the others are inserted, moved or removed
// around them.
function layoutFields(parameters) {
    const keys = new Set(parameters.map((parameter) => parameter.key));
    for (const [key, element] of fields) {
        if (keys.has(key)) continue;
        element.remove();
        fields.delete(key);
        controls.delete(key);
        resets.delete(key);
    }

    // A field that's in use keeps its element, and so its section, until a later build changes it
    const placed = parameters.map((parameter) => {
        const element = fields.get(parameter.key);
        return element && element.dataset.parameter !== parameterSignature(parameter) && element.contains(document.activeElement)
            ? { ...parameter, section: element.dataset.section }
            : parameter;
    });
    const groups = groupBySection(placed);
    const plan = reconcileContainers([...containers.keys()], groups);
    for (const key of plan.removed) {
        containers.get(key).element.remove();
        containers.delete(key);
    }

    // Containers move as little as possible, and never the one with the control in use, since moving
    // an element takes the focus, and a slider's pointer capture, from what's in it
    const current = [...sectionsRoot.children].map((element) => element.dataset.group);
    for (const group of groups) {
        if (!containers.has(group.key)) containers.set(group.key, makeContainer(group));
    }
    const inUse = [...containers].find(([, container]) =>
        container.element.contains(document.activeElement) || (pressed && container.element.contains(pressed)));
    for (const { key, before } of planMoves(current, plan.order, inUse?.[0])) {
        moveElement(sectionsRoot, containers.get(key).element, before === null ? null : containers.get(before).element);
    }

    for (const group of groups) {
        const container = containers.get(group.key);
        let cursor = container.body.firstChild;
        for (const parameter of group.parameters) {
            let element = fields.get(parameter.key);
            // A parameter can describe itself differently from one build to the next, such as with a range
            // that depends on another parameter's value. Its control is made again to match, unless it's in
            // use, in which case a later build updates it.
            if (element && element.dataset.parameter !== parameterSignature(parameter) && !element.contains(document.activeElement)) {
                const replacement = addField(parameter);
                element.replaceWith(replacement);
                if (element === cursor) cursor = replacement;
                element = replacement;
            }
            element ??= addField(parameter);
            if (element === cursor) cursor = cursor.nextSibling;
            else container.body.insertBefore(element, cursor);
        }
    }

    layout = { groups, parameters: placed };
    if (openHelp && !openHelp.button.isConnected) closeHelp(false);
    updateTools();
    refreshSections();
    // A build can change a parameter's default, and its range, and so the value it gets
    refreshResets();
}

function select(next) {
    if (next === model) return;
    model = next;
    showForm();
    writeHash();
    const build = builds.get(model.name);
    if (build?.data && build.key === buildKey(model)) {
        try {
            display(build);
        } catch (error) {
            builds.delete(model.name);
            failed(error);
        }
    } else {
        downloadable = null;
        holdDownload();
        requestBuild();
    }
}

// The value a parameter gets: a changed value made to fit it (brought into its range and onto its
// step, or its default if it's not a value this parameter can take), or else its default. The rules
// are in configuration.js, which settings files are read with too.
function valueFor(parameter) {
    const value = changed[parameter.key];
    if (value === undefined) return parameter.default;
    const fitted = fitValue(parameter, value);
    return "value" in fitted ? fitted.value : parameter.default;
}

// Only changed values are sent; the model uses its defaults for the rest. So a parameter that starts
// being used, with its default value, doesn't call for another build.
function valuesFor(m) {
    return Object.fromEntries(Object.keys(changed).filter((key) => m.known.has(key)).sort()
        .map((key) => [key, valueFor(m.known.get(key))]));
}

function buildKey(m) {
    return JSON.stringify(valuesFor(m));
}

function field(parameter, index) {
    const element = document.createElement("div");
    element.className = "field";
    element.dataset.parameter = parameterSignature(parameter);
    const id = `parameter-${index}`;
    element.dataset.section = sectionName(parameter) ?? "";
    const head = document.createElement("div");
    head.className = "field-head";
    const title = document.createElement("div");
    title.className = "field-title";
    const label = document.createElement("label");
    label.htmlFor = id;
    label.textContent = parameter.label;

    // A button of its own folds the field away, so that the label keeps its meaning of focusing the
    // control. The label of a folded field unfolds it, and then does its usual job. A switch has no
    // such button and never folds, since it sits in the label's row; its label flips it as usual.
    let collapse = null;
    if (isFoldable(parameter)) {
        const collapseKey = storageKey("fields", pageKey, parameter.key);
        collapse = Object.assign(document.createElement("button"), { type: "button", className: "field-toggle" });
        collapse.setAttribute("aria-label", `Show or hide ${parameter.label}`);
        const setCollapsed = (collapsed, remember = true) => {
            element.classList.toggle("collapsed", collapsed);
            collapse.setAttribute("aria-expanded", String(!collapsed));
            if (remember) store.set(collapseKey, collapsed ? "collapsed" : "open");
        };
        collapse.addEventListener("click", () => setCollapsed(!element.classList.contains("collapsed")));
        label.addEventListener("click", (event) => {
            if (labelClickAction(element.classList.contains("collapsed")) !== "unfold-and-prevent") return;
            setCollapsed(false);
            // The label's control, now shown, isn't clicked by this click: it could open a color picker
            event.preventDefault();
        });
        setCollapsed(startsFolded(parameter, store.get(collapseKey)), false);
        title.append(collapse);
    }
    title.append(label);

    const help = parameter.help;
    if (help && (help.text || help.image)) {
        const button = Object.assign(document.createElement("button"), { type: "button", className: "help-button", textContent: "?" });
        button.setAttribute("aria-label", `Help for ${parameter.label}`);
        button.setAttribute("aria-expanded", "false");
        button.setAttribute("aria-haspopup", "dialog");
        button.addEventListener("click", () => toggleHelp(button, parameter));
        title.append(button);
    }

    // A button of its own resets the parameter to its default. It shows only while the value differs
    // from the default, and stays in the label's row when the field is folded. refreshResets shows,
    // hides and names it.
    const reset = Object.assign(document.createElement("button"), { type: "button", className: "reset-button", hidden: true });
    reset.append(resetIcon());
    reset.addEventListener("click", () => resetParameter(parameter.key));
    title.append(reset);
    head.append(title);
    element.append(head);
    if (parameter.description) {
        const description = document.createElement("div");
        description.className = "help";
        description.textContent = parameter.description;
        element.append(description);
    }
    const control = document.createElement("div");
    control.className = "control";
    element.append(control);

    let setValue;
    // The element that takes the focus back after the reset button is used
    let focusTarget;
    switch (parameter.type) {
        case "boolean": {
            // A label around the checkbox, so a click anywhere on the switch toggles it
            const toggle = document.createElement("label");
            toggle.className = "toggle";
            const input = Object.assign(document.createElement("input"), { type: "checkbox", id });
            input.addEventListener("change", () => update(parameter.key, input.checked));
            toggle.append(input, document.createElement("span"));
            head.append(toggle);
            element.removeChild(control);
            setValue = (value) => { input.checked = value; };
            focusTarget = () => input;
            break;
        }
        case "color": {
            // A swatch by the label, which opens the browser's own color picker, with an alpha
            // component in browsers that offer one. In the others, a color chosen with it is opaque.
            const input = Object.assign(document.createElement("input"), { type: "color", id, className: "swatch" });
            input.setAttribute("alpha", "");
            const hasAlpha = "alpha" in input;
            input.addEventListener("input", () => {
                const value = colorHex(input.value);
                if (value) update(parameter.key, value);
            });
            head.append(input);
            element.removeChild(control);
            setValue = (value) => { input.value = hasAlpha ? value : value.slice(0, 7); };
            focusTarget = () => input;
            break;
        }
        case "choice": {
            if (parameter.options.length <= 4) {
                const group = document.createElement("div");
                group.className = "segmented";
                group.setAttribute("role", "group");
                group.setAttribute("aria-labelledby", `${id}-label`);
                label.id = `${id}-label`;
                label.removeAttribute("for");
                const buttons = parameter.options.map(({ value, label }) => {
                    const button = Object.assign(document.createElement("button"), { type: "button", textContent: label });
                    button.addEventListener("click", () => { setValue(value); update(parameter.key, value); });
                    group.append(button);
                    return [value, button];
                });
                control.append(group);
                setValue = (value) => {
                    for (const [option, button] of buttons) button.setAttribute("aria-pressed", option === value);
                };
                // The option chosen, or else the first
                focusTarget = () => (buttons.find(([, button]) => button.getAttribute("aria-pressed") === "true") ?? buttons[0])?.[1];
            } else {
                const select = Object.assign(document.createElement("select"), { id });
                for (const { value, label } of parameter.options) select.append(new Option(label, value));
                select.addEventListener("change", () => update(parameter.key, select.value));
                control.append(select);
                setValue = (value) => { select.value = value; };
                focusTarget = () => select;
            }
            break;
        }
        case "integer":
        case "number":
        case "angle": {
            const step = parameter.step ?? (parameter.type === "integer" ? 1 : "any");
            const number = Object.assign(document.createElement("input"), { type: "number", id, step });
            if (parameter.minimum !== undefined) number.min = parameter.minimum;
            if (parameter.maximum !== undefined) number.max = parameter.maximum;
            let range;
            // A slider for a range, unless the range is a single value
            if (parameter.minimum !== undefined && parameter.maximum !== undefined && parameter.minimum < parameter.maximum) {
                range = Object.assign(document.createElement("input"), {
                    type: "range", min: parameter.minimum, max: parameter.maximum, step,
                });
                range.setAttribute("aria-label", parameter.label);
                range.addEventListener("input", () => {
                    number.value = range.value;
                    update(parameter.key, Number(range.value));
                });
                control.append(range);
            }
            number.addEventListener("change", () => {
                if (number.value === "" || !number.checkValidity()) {
                    number.value = valueFor(parameter);
                    return;
                }
                if (range) range.value = number.value;
                update(parameter.key, Number(number.value));
            });
            control.append(number);
            // Angles are always in degrees. Numbers show the unit their parameter gives, if any.
            const unit = parameter.type === "angle" ? "°" : parameter.unit;
            if (unit) control.append(Object.assign(document.createElement("span"), { className: "unit", textContent: unit }));
            setValue = (value) => { number.value = value; if (range) range.value = value; };
            focusTarget = () => number;
            break;
        }
        default: {
            const input = Object.assign(document.createElement("input"), { type: "text", id });
            // Rebuild while typing, like a slider while it's dragged; requestBuild waits for a pause
            input.addEventListener("input", () => update(parameter.key, input.value));
            control.append(input);
            setValue = (value) => { input.value = value; };
            focusTarget = () => input;
        }
    }
    setValue(valueFor(parameter));
    controls.set(parameter.key, setValue);
    // Folded, the control is hidden, so the focus goes to the button that unfolds it
    const focus = () => (element.classList.contains("collapsed") ? collapse : (focusTarget() ?? collapse))?.focus();
    resets.set(parameter.key, { button: reset, focus, state: null });
    return element;
}

function update(key, value) {
    changed[key] = value;
    settingsStatus.textContent = "";
    updateReset();
    requestBuild();
}

// MARK: Resetting

// A circular arrow, drawn with the page's text color
function resetIcon() {
    const namespace = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(namespace, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    for (const d of ["M3 12a9 9 0 1 0 2.64-6.36L3 8.27", "M3 3v5.27h5.27"]) {
        const path = document.createElementNS(namespace, "path");
        path.setAttribute("d", d);
        svg.append(path);
    }
    return svg;
}

// A parameter as the model last described it, with the default it has now
function currentParameter(key) {
    return model.parameters.find((parameter) => parameter.key === key) ?? model.known.get(key);
}

// Resets one parameter to its default, as Reset does for all of them, and gives the focus back to its
// control, since the button goes away
function resetParameter(key) {
    const parameter = currentParameter(key);
    const entry = resets.get(key);
    if (!parameter || !entry) return;
    delete changed[key];
    controls.get(key)?.(parameter.default);
    settingsStatus.textContent = "";
    updateReset();
    requestBuild();
    entry.focus();
}

// Shows each field's reset button while its value differs from its default, and names it after the
// default. Only the buttons whose state changed are touched.
function refreshResets() {
    const parameters = layout.parameters.filter((parameter) => resets.has(parameter.key));
    const applied = new Map([...resets].filter(([, entry]) => entry.state).map(([key, entry]) => [key, entry.state]));
    for (const { key, visible, label } of resetUpdates(resetStates(parameters, valueFor), applied)) {
        const entry = resets.get(key);
        entry.button.hidden = !visible;
        entry.button.title = label;
        entry.button.setAttribute("aria-label", label);
        entry.state = { visible, label };
    }
}

// Resetting is only offered once the model has values to reset, hidden ones included
const resetButton = $("reset");

// The end of the settings, with Reset and the licenses of what the customizer is built with, which
// the plugin writes next to the page. Their address has the customizer's version, like its other files.
const settingsEnd = $("settings-end");
$("licenses").search = new URL(import.meta.url).search;

function updateReset() {
    resetButton.hidden = !isReady || !Object.keys(changed).some((key) => model?.known.has(key));
    settingsButtons.hidden = !isReady || !models.some((m) => m.known.size > 0);
    refreshResets();
}

// Resets every parameter the model has used, including ones it shares with other models
resetButton.addEventListener("click", () => {
    for (const key of model.known.keys()) delete changed[key];
    for (const parameter of model.parameters) controls.get(parameter.key)(parameter.default);
    updateReset();
    requestBuild();
});

// MARK: Settings files

// Save settings writes the changed values of every model, and the model on screen, to a file named
// after the product, which Load settings reads back. The rules for the file are in configuration.js.
const settingsButtons = $("settings-file");
const settingsStatus = $("settings-status");
const settingsInput = $("settings-input");
const productName = document.querySelector('meta[name="cadova-product"]')?.content;
settingsInput.accept = `.${fileExtension(productName)},.json,application/json`;

// Every parameter any model has used, by key. Models that share a parameter share its key.
function allParameters() {
    const all = new Map();
    for (const m of [model, ...models]) {
        for (const [key, parameter] of m.known) if (!all.has(key)) all.set(key, parameter);
    }
    return all;
}

function settingsText() {
    const parameters = allParameters();
    const values = {};
    for (const key of Object.keys(changed)) {
        const parameter = parameters.get(key);
        // A value kept from a file for a parameter that hasn't appeared yet is saved as it is
        if (!parameter) {
            values[key] = changed[key];
            continue;
        }
        const value = valueFor(parameter);
        if (!isDefault(parameter, value)) values[key] = value;
    }
    return serialize({ product: productName, model: model.name, values });
}

// Where the browser can ask where to save (showSaveFilePicker), it does; elsewhere the file is
// downloaded. A browser can turn down the file type, such as for an extension it doesn't allow, and
// then it's asked for the name alone.
async function pickSaveFile(name) {
    try {
        return await window.showSaveFilePicker({
            suggestedName: name,
            types: [{ description: "Customizer settings", accept: { "application/json": [`.${fileExtension(productName)}`] } }],
        });
    } catch (error) {
        if (error.name !== "TypeError") throw error;
        return window.showSaveFilePicker({ suggestedName: name });
    }
}

$("save-settings").addEventListener("click", async () => {
    const text = settingsText();
    const name = fileName(productName);
    if (typeof window.showSaveFilePicker === "function") {
        let handle = null;
        try {
            handle = await pickSaveFile(name);
        } catch (error) {
            if (error.name === "AbortError") return; // the visitor cancelled
            console.warn("Couldn't ask where to save, so the file is downloaded instead:", error);
        }
        if (handle) {
            try {
                const writable = await handle.createWritable();
                await writable.write(text);
                await writable.close();
                settingsStatus.textContent = `Saved settings to ${handle.name}.`;
            } catch (error) {
                console.warn("Couldn't save the settings:", error);
                settingsStatus.textContent = "Couldn't save the settings.";
            }
            return;
        }
    }
    const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    Object.assign(document.createElement("a"), { href: url, download: name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    settingsStatus.textContent = `Saved settings as ${name}.`;
});

$("load-settings").addEventListener("click", () => settingsInput.click());

settingsInput.addEventListener("change", async () => {
    const file = settingsInput.files[0];
    settingsInput.value = ""; // so that choosing the same file again loads it again
    if (file) loadSettings(file);
});

// Reads a settings file. One that isn't for this page changes nothing. Otherwise its values replace
// the changed ones, through the same controls and build as Reset, and its model comes on screen. Like
// the values the page keeps for hidden fields, they're fitted to their parameters when used, so the
// controls show them brought into the ranges they have now, and a later build with wider ranges, or
// with parameters that weren't on the page yet, uses them as the file has them.
async function loadSettings(file) {
    let text;
    try {
        if (file.size > 1e6) throw new Error("The file is too large to be a settings file.");
        text = await file.text();
    } catch (error) {
        console.warn("Couldn't read the settings file:", error);
        settingsStatus.textContent = "Couldn't read this file.";
        return;
    }
    const result = parse(text, { product: productName, parameters: allParameters() });
    if (!result.ok) {
        settingsStatus.textContent = result.error;
        return;
    }
    for (const key of Object.keys(changed)) delete changed[key];
    Object.assign(changed, result.values);

    const saved = models.find((m) => m.name === result.model);
    if (saved && saved !== model) {
        select(saved); // makes the form again from the values, and builds
    } else {
        for (const parameter of model.parameters) controls.get(parameter.key)?.(valueFor(parameter));
        requestBuild();
    }
    updateReset();

    for (const { key, reason } of result.ignored) console.warn(`Ignored the setting "${key}" in ${file.name}: ${reason}`);
    settingsStatus.textContent = loadMessage(result);
}

// The model on screen is kept in the address, so a link can open the customizer on a given tab
function writeHash() {
    try {
        // A model in a group is named with its path, whose slashes read better left as they are
        const hash = `#${new URLSearchParams({ model: model.name })}`.replaceAll("%2F", "/");
        history.replaceState(null, "", model !== models[0] ? hash : location.pathname);
    } catch (error) {
        console.warn("Couldn't update the address:", error);
    }
}

function humanize(name) {
    const words = name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[-_]+/g, " ").trim().toLowerCase();
    return words.charAt(0).toUpperCase() + words.slice(1);
}

// MARK: Building

let isReady = false, loading = false, loadAttempt = 0;
let building = null; // the model and values of the build in progress
const builds = new Map(); // the last build of each model, with the values it was built with
// The model and values of the build on screen, while they match the controls, to download a file of
let downloadable = null, shownModel = null;
let exporting = false; // whether the file to download is being made
let buildTimer;

const builder = new ModelBuilder(import.meta.url, (data) => {
    if (data.type === "progress") {
        const megabytes = (bytes) => (bytes / 1e6).toFixed(0);
        $("overlay-text").textContent = data.total
            ? `Loading model… ${megabytes(data.received)} of ${megabytes(data.total)} MB`
            : `Loading model… ${megabytes(data.received)} MB`;
        if (data.total) $("progress-bar").style.width = `${(100 * data.received) / data.total}%`;
    } else if (data.type === "memory") {
        const megabytes = (bytes) => Math.round(bytes / 1e6).toLocaleString();
        console.info(`Memory: ${megabytes(data.memoryBytes)} MB, of which cache about ${megabytes(data.cacheBytes)} MB`);
    } else if (data.type === "compiling") {
        $("overlay-text").textContent = "Preparing model…";
        $("progress-bar").style.width = "100%";
    }
});

let cancelTimer;

// A rebuild shows that it's building only once it has taken long enough to notice, so that quick
// rebuilds, such as while dragging a slider, don't make the indicator flicker. Loading, and the
// first build, which have nothing on screen yet, show it straight away.
const progressDelay = 400;
let progressTimer;

// Download is disabled as soon as its file would no longer match the controls, but while a rebuild
// or the download itself hasn't yet taken long enough to notice, it keeps its usual look, like the
// building indicator. A failure disables it visibly at once.
let downloadTimer;

function holdDownload() {
    const button = $("download");
    if (!button.disabled) {
        button.classList.add("held");
        clearTimeout(downloadTimer);
        downloadTimer = setTimeout(() => button.classList.remove("held"), progressDelay);
    }
    button.disabled = true;
}

function disableDownload() {
    clearTimeout(downloadTimer);
    $("download").classList.remove("held");
    $("download").disabled = true;
}

function busy(active, text = "Building…") {
    clearTimeout(cancelTimer);
    clearTimeout(progressTimer);
    const showProgress = () => {
        $("build-progress").hidden = false;
        $("building").hidden = false;
    };
    $("build-progress").hidden = true;
    $("building").hidden = true;
    if (active) {
        if (shownModel) progressTimer = setTimeout(showProgress, progressDelay);
        else showProgress();
    }
    $("building").textContent = text;
    $("cancel").hidden = true;
    updateReset();
    form.setAttribute("aria-busy", active);
    if (active) {
        cancelTimer = setTimeout(() => { $("cancel").hidden = false; }, 3000);
        downloadable = null;
        holdDownload();
        hideError();
        $("build-time").textContent = text;
        if (!shownModel) {
            $("overlay").hidden = false;
            $("overlay-text").textContent = text;
            $("progress-bar").parentElement.hidden = text !== "Loading model…";
            $("progress-bar").style.width = "0%";
        }
    }
}

function failed(error) {
    builder.cancel();
    clearTimeout(buildTimer);
    busy(false);
    downloadable = null;
    disableDownload();
    $("build-time").textContent = error instanceof CancelledError ? "Cancelled" : "Failed";
    buildLog.report(error.log ?? []);
    showError(error.message, error.log ?? []);
    // The card takes the loading screen's place, until a retry brings it back
    if (!shownModel) $("overlay").hidden = true;
}

async function initialize() {
    const attempt = ++loadAttempt;
    loading = true;
    busy(true, "Loading model…");
    try {
        const result = await builder.load();
        if (attempt !== loadAttempt) return;
        setUp(result.catalog);
        isReady = true;
        loading = false;
        startBuild();
    } catch (error) {
        if (attempt !== loadAttempt) return;
        loading = false;
        failed(error);
    }
}

function requestBuild() {
    clearTimeout(buildTimer);
    // A download must match the current controls, including while a rebuild is debounced or queued.
    downloadable = null;
    holdDownload();
    buildTimer = setTimeout(startBuild, 120);
}

async function startBuild() {
    if (!isReady || loading || building || exporting) return;
    clearTimeout(buildTimer);
    const parameters = valuesFor(model);
    const attempt = { model, parameters, key: JSON.stringify(parameters) };
    building = attempt;
    busy(true);
    try {
        const result = await builder.build(attempt.model.name, parameters);
        if (building !== attempt) return;
        finishBuild(result, attempt);
    } catch (error) {
        if (building !== attempt) return;
        building = null;
        failed(error);
    }
}

function finishBuild(result, finished) {
    building = null;
    busy(false);
    const build = { ...result, key: finished.key, parameters: finished.parameters };
    builds.set(finished.model.name, build);
    // Keep the last preview while the latest parameters build. Never enable a download for stale
    // parameters, or report an obsolete build's error against the newly selected model.
    if (finished.model === model && finished.key === buildKey(model)) {
        if (!result.data) {
            const error = new Error(result.stackOverflow
                ? "The model exceeds this browser's worker stack limit. Try simpler settings or reduce its resolution."
                : result.exitCode === 0 ? "The model built to nothing. Try different settings."
                : "The model couldn't be built with these settings.");
            error.log = result.log;
            failed(error);
            return;
        }
        if (result.parameterList) updateParameters(finished.model, result.parameterList);
        if (result.metadata) updateMetadata(finished.model, result.metadata);
        try {
            display(build);
        } catch (error) {
            failed(error);
            return;
        }
    }
    if (builds.get(model.name)?.key !== buildKey(model)) startBuild();
}

$("cancel").addEventListener("click", () => {
    ++loadAttempt;
    loading = false;
    building = null;
    failed(new CancelledError(isReady ? "Build cancelled." : "Loading cancelled."));
});

$("retry").addEventListener("click", () => {
    if (isReady) startBuild();
    else initialize();
});

// Dismissing leaves the last preview, still without a download, until a setting changes
$("dismiss").addEventListener("click", hideError);

// Starts after the viewer has been initialized, so even an immediately answered request can display.
queueMicrotask(initialize);

function display({ fileName, data, log, exitCode, milliseconds, parameters }) {
    buildLog.report(log);
    if (data) {
        hideError();
        console.info(`Built in ${Math.round(milliseconds)} ms`);
        downloadable = { model, parameters };
        $("download").disabled = false;
        $("build-time").textContent = `Built in ${Math.round(milliseconds)} ms`;
        show(data, fileName, shownModel !== model);
        shownModel = model;
    } else {
        downloadable = null;
        disableDownload();
        showError(exitCode === 0 ? "The model built to nothing." : "The model couldn't be built with these settings.", log);
    }
}

// What the model wrote while building, a message per line, its own prints included. Everything goes to
// the browser's console after each build, for the model's author, and a failure shows it to the
// visitor too. Timestamps are left out, and only warnings and errors are labeled.
const buildLog = {
    parse(line) {
        const text = line.replace(/^\d{4}-\d{2}-\d{2}T\S+ /, "");
        const [, level, message] = text.match(/^(?:\S+ )?\[(DEBUG|INFO|WARNING|ERROR)\] (.*)$/s) ?? [null, null, text];
        if (level === "WARNING") return { level: "warning", text: `Warning: ${message}` };
        if (level === "ERROR") return { level: "error", text: `Error: ${message}` };
        if (text.startsWith("Crashed:")) return { level: "error", text };
        return { level: "log", text: message };
    },

    report(lines) {
        for (const { level, text } of lines.map((line) => this.parse(line))) console[level](text);
    },

    show(lines) {
        $("log").replaceChildren(...lines.map((line) =>
            Object.assign(document.createElement("div"), { textContent: this.parse(line).text })));
    },
};

// A failure shows over the model view, with what the model had to say about it
function showError(message, lines = []) {
    $("status").textContent = message;
    buildLog.show(lines);
    $("alert").hidden = false;
}

function hideError() {
    $("alert").hidden = true;
    $("status").textContent = "";
    $("log").replaceChildren();
}

// The media type of a downloaded model file, from its extension
function mediaType(fileName) {
    const types = { "3mf": "model/3mf", "stl": "model/stl", "svg": "image/svg+xml" };
    return types[fileName.split(".").pop().toLowerCase()] ?? "application/octet-stream";
}

// Builds show a preview, so the file itself is made when it's downloaded. The model is still running
// from building that preview, so its geometry is cached, and making the file is mostly encoding it.
// Builds wait until it's done.
$("download").addEventListener("click", async () => {
    if (!downloadable || exporting || building) return;
    const { model: target, parameters } = downloadable;
    exporting = true;
    holdDownload();
    $("download").textContent = "Preparing…";
    try {
        const result = await builder.export(target.name, parameters);
        if (!result.data) {
            const error = new Error("The model file couldn't be made.");
            error.log = result.log;
            throw error;
        }
        const url = URL.createObjectURL(new Blob([result.data], { type: mediaType(result.fileName) }));
        const link = Object.assign(document.createElement("a"), { href: url, download: result.fileName });
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
        buildLog.report(error.log ?? []);
        showError(error.message, error.log ?? []);
    } finally {
        exporting = false;
        $("download").textContent = "Download Model";
        $("download").disabled = !downloadable;
        if (isReady && builds.get(model.name)?.key !== buildKey(model)) startBuild();
    }
});

// MARK: Layout

// On a short screen with the settings beside the model view, such as a phone on its side, Download and
// the credit move into the sidebar, so that the view keeps all its height. The query matches where the
// stylesheet keeps the columns.
const shortColumns = matchMedia("(max-height: 500px) and (min-width: 541px) and (orientation: landscape)");

function placeActions() {
    const actions = document.querySelector(".viewer-actions"), credit = document.querySelector(".credit");
    const main = document.querySelector("main");
    if (shortColumns.matches) {
        document.querySelector("aside").append(credit, actions);
    } else {
        main.append(actions);
        main.after(credit);
    }
}
shortColumns.addEventListener("change", placeActions);
placeActions();

// MARK: Viewer

// Without WebGL (turned off, or no usable GPU) there's no preview, but the form, builds and download
// still work
let show;
try {
    show = createViewer();
} catch (error) {
    console.warn("The 3D preview isn't available:", error);
    show = () => {
        $("overlay-text").textContent = "This browser can't show a 3D preview, but the model can still be downloaded.";
        $("progress-bar").parentElement.hidden = true;
    };
}

// The model's size, such as "112 × 84 × 40 mm", in the model's units, which are millimeters by
// convention. A 2D model, built as a very thin solid, only has its width and depth.
function sizeText(box) {
    const size = box.getSize(new THREE.Vector3());
    const dimensions = size.z < 0.01 ? [size.x, size.y] : [size.x, size.y, size.z];
    return `${dimensions.map((value) => String(Math.round(value * 10) / 10)).join(" × ")} mm`;
}

function createViewer() {
    THREE.Object3D.DEFAULT_UP.set(0, 0, 1);
    const container = $("viewer");
    const renderer = new THREE.WebGLRenderer({ alpha: true });
    renderer.setPixelRatio(window.devicePixelRatio);
    const viewportRenderer = new ViewportRenderer(renderer);
    container.append(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(getComputedStyle(document.documentElement).getPropertyValue("--viewer").trim());
    const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 10000);
    const controlsView = new ViewportControls(camera, renderer.domElement);

    setupLighting(scene, camera, renderer);

    const root = document.documentElement;
    const gridColor = getComputedStyle(root).getPropertyValue("--grid").trim();
    const grid = new ViewportGrid(gridColor);
    scene.add(grid);
    const origin = new OriginAxes();
    scene.add(origin);
    const axisIndicator = new AxisIndicator(container);

    function updateGridColor() {
        grid.material.uniforms.color.value.set(getComputedStyle(root).getPropertyValue("--grid").trim());
        scene.background.set(getComputedStyle(root).getPropertyValue("--viewer").trim());
    }
    // CSS updates the page automatically; the shader's color needs the same changes explicitly.
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", updateGridColor);
    new MutationObserver(updateGridColor).observe(root, {
        attributes: true, attributeFilter: ["data-theme", "style", "class"],
    });

    let current = null, currentBox = null, framed = false;

    function frame(box) {
        controlsView.reset();
        frameIsometric(camera, box, new THREE.Vector3());
    }

    // The buttons over the view zoom toward its center, and put the view back where it started
    const zoomStep = Math.log(1.5);
    function viewCenter() {
        const rect = renderer.domElement.getBoundingClientRect();
        return new THREE.Vector2(rect.left + rect.width / 2, rect.top + rect.height / 2);
    }
    $("zoom-in").addEventListener("click", () => controlsView.animateZoom(zoomStep, viewCenter()));
    $("zoom-out").addEventListener("click", () => controlsView.animateZoom(-zoomStep, viewCenter()));
    $("reset-view").addEventListener("click", () => { if (currentBox) frame(currentBox); });

    function resize() {
        const { clientWidth: width, clientHeight: height } = container;
        viewportRenderer.setSize(width, height);
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
    }
    new ResizeObserver(resize).observe(container);
    resize();

    renderer.setAnimationLoop((time) => {
        controlsView.update(time);
        camera.updateMatrixWorld();
        grid.updateScale(camera, container.clientWidth, container.clientHeight);
        axisIndicator.update(camera);
        viewportRenderer.render(scene, camera);
    });

    // Frames the model the first time, and again when a different model is shown
    return (data, fileName, isNewModel) => {
        const buffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
        // Parts without a color of their own get the page's model color
        const color = getComputedStyle(document.documentElement).getPropertyValue("--model").trim();
        const object = fileName.endsWith(".cadovapreview") ? readPreview(buffer, color) : read3MF(buffer, color);
        object.traverse((child) => {
            if (child.isMesh) child.geometry = toCreasedNormals(child.geometry, THREE.MathUtils.degToRad(30));
        });
        if (current) {
            scene.remove(current);
            current.traverse((child) => {
                child.geometry?.dispose();
                child.material?.dispose();
            });
        }
        current = object;
        scene.add(object);
        const box = new THREE.Box3().setFromObject(object);
        $("model-size").textContent = sizeText(box);
        $("model-size").hidden = box.isEmpty();
        controlsView.setModel(object, box);
        currentBox = box;
        $("view-controls").hidden = false;
        grid.updateBounds(box);
        origin.visible = !box.isEmpty();
        axisIndicator.show();
        $("overlay").hidden = true;
        if (!framed || isNewModel) { frame(box); framed = true; }
    };
}
