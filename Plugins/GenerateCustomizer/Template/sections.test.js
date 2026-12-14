// Tests for sections.js. Run with: node --test Plugins/GenerateCustomizer/Template/sections.test.js
import test from "node:test";
import assert from "node:assert/strict";
import {
    TOOLS_THRESHOLD, sectionName, groupKey, groupBySection, showsTools, normalizeQuery, parameterMatches,
    matchingKeys, describeGroups, reconcileContainers, planMoves, labelClickAction, isFoldable, startsFolded, resolveHelpImage, placePopover, createStore, storageKey,
} from "./sections.js";

const p = (key, extra = {}) => ({ key, label: key.toUpperCase(), type: "number", default: 1, ...extra });
const keysOf = (groups) => groups.map((g) => [g.section, g.parameters.map((x) => x.key)]);

test("sectionName trims and treats empty or non-string as unnamed", () => {
    assert.equal(sectionName(p("a", { section: "  Folds " })), "Folds");
    assert.equal(sectionName(p("a", { section: "" })), null);
    assert.equal(sectionName(p("a", { section: "   " })), null);
    assert.equal(sectionName(p("a", { section: 4 })), null);
    assert.equal(sectionName(p("a")), null);
});

test("groups follow the first appearance of each section, keeping parameter order", () => {
    const groups = groupBySection([
        p("a", { section: "B" }), p("b", { section: "A" }), p("c", { section: "B" }), p("d", { section: "A" }),
    ]);
    assert.deepEqual(keysOf(groups), [["B", ["a", "c"]], ["A", ["b", "d"]]]);
    // Control: the order is not alphabetical
    assert.notDeepEqual(groups.map((g) => g.section), ["A", "B"]);
});

test("parameters without a section form one unnamed group at the first such parameter", () => {
    const groups = groupBySection([
        p("a"), p("b", { section: "S" }), p("c"), p("d", { section: "T" }), p("e"),
    ]);
    assert.deepEqual(keysOf(groups), [[null, ["a", "c", "e"]], ["S", ["b"]], ["T", ["d"]]]);

    const later = groupBySection([p("a", { section: "S" }), p("b"), p("c", { section: "S" }), p("d")]);
    assert.deepEqual(keysOf(later), [["S", ["a", "c"]], [null, ["b", "d"]]]);
});

test("without sections everything is one unnamed group, and nothing gives no groups", () => {
    assert.deepEqual(keysOf(groupBySection([p("a"), p("b")])), [[null, ["a", "b"]]]);
    assert.deepEqual(groupBySection([]), []);
});

test("group keys tell an unnamed group from a section of any name", () => {
    const keys = groupBySection([p("a"), p("b", { section: "u" }), p("c", { section: "" })]).map((g) => g.key);
    assert.equal(new Set(keys).size, keys.length);
    assert.equal(groupKey(null), groupBySection([p("a")])[0].key);
    assert.notEqual(groupKey(null), groupKey("u"));
    assert.notEqual(groupKey("A"), groupKey("a"));
});

test("the search and expand controls need a section or more parameters than the threshold", () => {
    assert.equal(TOOLS_THRESHOLD, 12);
    const many = (n) => Array.from({ length: n }, (_, i) => p(`k${i}`));
    assert.equal(showsTools(many(TOOLS_THRESHOLD)), false);
    assert.equal(showsTools(many(TOOLS_THRESHOLD + 1)), true);
    assert.equal(showsTools([p("a"), p("b", { section: "S" })]), true);
    assert.equal(showsTools([p("a", { section: " " })]), false);
    assert.equal(showsTools([]), false);
});

test("queries are trimmed and lower-cased", () => {
    assert.equal(normalizeQuery("  Fold  "), "fold");
    assert.equal(normalizeQuery("   "), "");
    assert.equal(normalizeQuery(undefined), "");
});

test("a parameter matches by label, section or description, ignoring case", () => {
    const x = p("a", { label: "Wall Thickness", section: "Strength", description: "How thick the Walls are" });
    assert.equal(parameterMatches(x, "thick"), true); // label
    assert.equal(parameterMatches(x, "STRENG"), true); // section
    assert.equal(parameterMatches(x, "walls are"), true); // description
    assert.equal(parameterMatches(x, "  wall  "), true); // trimmed
    assert.equal(parameterMatches(x, "height"), false);
    assert.equal(parameterMatches(x, "thickness walls"), false); // a substring, not words
    // A parameter with no section or description still matches by label, and does not match "undefined"
    assert.equal(parameterMatches(p("b", { label: "Depth" }), "depth"), true);
    assert.equal(parameterMatches(p("b", { label: "Depth" }), "undefined"), false);
    assert.equal(parameterMatches(p("b", { label: "Depth" }), "null"), false);
});

test("an empty query shows everything", () => {
    const list = [p("a"), p("b")];
    assert.equal(matchingKeys(list, ""), null);
    assert.equal(matchingKeys(list, "   "), null);
    assert.deepEqual([...matchingKeys(list, "a")], ["a"]);
    assert.equal(parameterMatches(list[0], ""), true);
});

test("help text is not searched, only label, section and description", () => {
    const x = p("a", { label: "Width", help: { text: "secret words" } });
    assert.equal(parameterMatches(x, "secret"), false);
});

test("describing groups gives counts, visibility and the open state", () => {
    const groups = groupBySection([
        p("a"), p("b", { section: "S", label: "Alpha" }), p("c", { section: "S", label: "Beta" }), p("d", { section: "T", label: "Gamma" }),
    ]);
    const closedT = (section) => section !== "T";

    const all = describeGroups(groups, null, closedT);
    assert.deepEqual(all.map((g) => [g.section, g.total, g.shown, g.hidden, g.open]), [
        [null, 1, 1, false, true], ["S", 2, 2, false, true], ["T", 1, 1, false, false],
    ]);

    // Filtering shows only matches, hides empty sections and forces the rest open
    const filtered = describeGroups(groups, matchingKeys(groups.flatMap((g) => g.parameters), "gamma"), closedT);
    assert.deepEqual(filtered.map((g) => [g.section, g.shown, g.hidden, g.open]), [
        [null, 0, true, true], ["S", 0, true, true], ["T", 1, false, true],
    ]);
    // Control: without the filter, T is closed
    assert.equal(all[2].open, false);

    // A partial match counts only the matching parameters but keeps the total
    const partial = describeGroups(groups, new Set(["b"]), closedT);
    assert.deepEqual([partial[1].total, partial[1].shown, partial[1].hidden], [2, 1, false]);
});

test("reconciling containers says which are created, kept and removed, in the new order", () => {
    const g = (...names) => groupBySection(names.map((n, i) => p(`k${n}${i}`, n ? { section: n } : {})));
    const before = g("A", "B", "").map((x) => x.key);

    const same = reconcileContainers(before, g("A", "B", ""));
    assert.deepEqual([same.created, same.removed], [[], []]);
    assert.deepEqual(same.kept, before);
    assert.deepEqual(same.order, before);

    const changed = reconcileContainers(before, g("B", "C"));
    assert.deepEqual(changed.created, [groupKey("C")]);
    assert.deepEqual(changed.kept, [groupKey("B")]);
    assert.deepEqual(changed.removed, [groupKey("A"), groupKey(null)]);
    assert.deepEqual(changed.order, [groupKey("B"), groupKey("C")]);

    const emptied = reconcileContainers(before, []);
    assert.deepEqual(emptied.removed, before);
    assert.deepEqual(emptied.created, []);

    const fresh = reconcileContainers([], g("A"));
    assert.deepEqual([fresh.created, fresh.kept, fresh.removed], [[groupKey("A")], [], []]);
});

test("images: addresses are used as they are, resource names resolve to a listed file", () => {
    const paths = ["Pkg_Model.bundle/Resources/folds.svg", "Pkg_Model.bundle/other.png", "Other.bundle/folds.svg"];
    assert.deepEqual(resolveHelpImage("https://example.com/a.png", paths), { url: "https://example.com/a.png" });
    assert.deepEqual(resolveHelpImage("HTTP://example.com/a.png", paths), { url: "HTTP://example.com/a.png" });
    assert.deepEqual(resolveHelpImage("Resources/folds.svg", paths), { resource: "Pkg_Model.bundle/Resources/folds.svg" });
    assert.deepEqual(resolveHelpImage("other.png", paths), { resource: "Pkg_Model.bundle/other.png" });
    // A bare name finds the file in a subdirectory of a bundle, and an exact path wins over the name alone
    assert.deepEqual(resolveHelpImage("folds.svg", paths), { resource: "Other.bundle/folds.svg" });
    assert.deepEqual(resolveHelpImage("ribs.svg", ["Pkg.bundle/Images/ribs.svg"]), { resource: "Pkg.bundle/Images/ribs.svg" });
    assert.equal(resolveHelpImage("missing.png", paths), null);
    // Other schemes are never used as addresses
    assert.equal(resolveHelpImage("javascript:alert(1)", paths), null);
    assert.equal(resolveHelpImage("data:image/png;base64,AAAA", paths), null);
    assert.equal(resolveHelpImage("//evil.example/a.png", paths), null);
    assert.equal(resolveHelpImage("", paths), null);
    assert.equal(resolveHelpImage("folds.svg", []), null);
});

test("a popover goes below its button and stays inside the viewport", () => {
    const viewport = { width: 1000, height: 800 };
    const size = { width: 300, height: 200 };
    const below = placePopover({ anchor: { left: 100, top: 100, right: 120, bottom: 120 }, size, viewport });
    assert.equal(below.placement, "below");
    assert.equal(below.top, 126); // 6 below the button
    assert.equal(below.left, 100);

    // Pushed in from the right edge, with the margin kept
    const right = placePopover({ anchor: { left: 950, top: 100, right: 970, bottom: 120 }, size, viewport });
    assert.equal(right.left, 1000 - 300 - 8);
    // Pushed in from the left edge
    const left = placePopover({ anchor: { left: -20, top: 100, right: 0, bottom: 120 }, size, viewport });
    assert.equal(left.left, 8);

    // Above when it doesn't fit below but fits above
    const flipped = placePopover({ anchor: { left: 100, top: 700, right: 120, bottom: 720 }, size, viewport });
    assert.equal(flipped.placement, "above");
    assert.equal(flipped.top, 700 - 6 - 200);

    // Too tall for either side: below, as high as the margin allows and no lower than the viewport
    const tall = placePopover({ anchor: { left: 100, top: 400, right: 120, bottom: 420 }, size: { width: 300, height: 780 }, viewport });
    assert.equal(tall.top, 800 - 780 - 8);

    // A popover wider than the viewport starts at the margin
    const wide = placePopover({ anchor: { left: 100, top: 100, right: 120, bottom: 120 }, size: { width: 2000, height: 50 }, viewport });
    assert.equal(wide.left, 8);

    // A narrow screen gets a bottom sheet, which needs no position
    const sheet = placePopover({ anchor: { left: 100, top: 100, right: 120, bottom: 120 }, size, viewport: { width: 400, height: 700 } });
    assert.equal(sheet.placement, "sheet");
});

test("storage keys have the section prefix and are per page", () => {
    assert.equal(storageKey("sections", "/a/", "Folds"), "customizer.sections./a/.Folds");
    assert.notEqual(storageKey("sections", "/a/", "Folds"), storageKey("sections", "/b/", "Folds"));
    assert.match(storageKey("fields", "/a/", "k1"), /^customizer\.fields\./);
});

test("the store remembers values, and falls back to memory when storage is unavailable", () => {
    const backing = new Map();
    const storage = { getItem: (k) => backing.get(k) ?? null, setItem: (k, v) => backing.set(k, v) };
    const store = createStore(() => storage);
    assert.equal(store.get("x"), null);
    store.set("x", "closed");
    assert.equal(store.get("x"), "closed");
    assert.equal(backing.get("x"), "closed");

    const broken = createStore(() => { throw new Error("denied"); });
    broken.set("y", "1");
    assert.equal(broken.get("y"), "1");
    assert.equal(broken.get("z"), null);

    const failing = createStore(() => ({ getItem() { throw new Error("no"); }, setItem() { throw new Error("no"); } }));
    failing.set("k", "v");
    assert.equal(failing.get("k"), "v");
});

test("clearing the search brings back each section's remembered state", () => {
    const groups = groupBySection([p("a", { section: "S" }), p("b", { section: "T" })]);
    const isOpen = (section) => section === "S";
    const before = describeGroups(groups, null, isOpen).map((g) => [g.section, g.open, g.hidden]);
    const during = describeGroups(groups, new Set(["b"]), isOpen).map((g) => [g.section, g.open, g.hidden]);
    const after = describeGroups(groups, matchingKeys(groups.flatMap((g) => g.parameters), "  "), isOpen).map((g) => [g.section, g.open, g.hidden]);
    assert.deepEqual(before, [["S", true, false], ["T", false, false]]);
    assert.deepEqual(during, [["S", true, true], ["T", true, false]]); // T forced open while filtering
    assert.deepEqual(after, before);
});

// Applies moves to an order of keys, as the page does with its elements
function apply(order, moves) {
    const result = [...order];
    for (const { key, before } of moves) {
        const at = result.indexOf(key);
        if (at >= 0) result.splice(at, 1);
        result.splice(before === null ? result.length : result.indexOf(before), 0, key);
    }
    return result;
}

test("a plan moves nothing when the order already matches", () => {
    assert.deepEqual(planMoves(["a", "b", "c"], ["a", "b", "c"], null), []);
    assert.deepEqual(planMoves([], [], null), []);
});

test("a plan inserts new containers where they belong", () => {
    const moves = planMoves(["a", "c"], ["a", "b", "c", "d"], null);
    assert.deepEqual(apply(["a", "c"], moves), ["a", "b", "c", "d"]);
    assert.deepEqual(moves.map((m) => m.key).sort(), ["b", "d"]);
});

test("a plan moves as few containers as it can", () => {
    // One element out of place is one move
    const one = planMoves(["a", "b", "c", "d"], ["b", "c", "d", "a"], null);
    assert.equal(one.length, 1);
    assert.deepEqual(apply(["a", "b", "c", "d"], one), ["b", "c", "d", "a"]);
    const reversed = planMoves(["a", "b", "c"], ["c", "b", "a"], null);
    assert.equal(reversed.length, 2);
    assert.deepEqual(apply(["a", "b", "c"], reversed), ["c", "b", "a"]);
});

test("a plan never moves the container to keep still", () => {
    // The unnamed group disappears from the front, so the section holding the focus must stay put
    const order = ["unnamed", "S", "T"];
    const wanted = ["S", "T", "unnamed"];
    const free = planMoves(order, wanted, null);
    assert.deepEqual(apply(order, free), wanted);
    for (const keep of order) {
        const moves = planMoves(order, wanted, keep);
        assert.equal(moves.some((m) => m.key === keep), false, `moved ${keep}`);
        assert.deepEqual(apply(order, moves), wanted);
    }
    // Control: without a keeper, the planner is free to move anything, and does move unnamed alone here
    assert.deepEqual(free.map((m) => m.key), ["unnamed"]);
    // Keeping S still forces the others around it
    assert.equal(planMoves(order, ["T", "S", "unnamed"], "S").some((m) => m.key === "S"), false);
});

test("plans are right for every order and every kept container", () => {
    const perms = (items) => items.length < 2 ? [items] : items.flatMap((x, i) =>
        perms([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [x, ...rest]));
    const keys = ["a", "b", "c", "d"];
    for (const wanted of perms(keys)) {
        for (const keep of [null, ...keys]) {
            const moves = planMoves(keys, wanted, keep);
            assert.deepEqual(apply(keys, moves), wanted);
            if (keep) assert.equal(moves.some((m) => m.key === keep), false);
        }
    }
});

test("a kept container that is new or not wanted is ignored", () => {
    assert.deepEqual(apply(["a", "b"], planMoves(["a", "b"], ["b", "a"], "zzz")), ["b", "a"]);
});

test("clicking the label of a folded field unfolds it and stops the click reaching the control", () => {
    assert.equal(labelClickAction(true), "unfold-and-prevent");
    assert.equal(labelClickAction(false), "focus");
});

test("every kind of field folds except a switch", () => {
    for (const type of ["number", "integer", "angle", "choice", "color", "text"]) {
        assert.equal(isFoldable(p("x", { type })), true, type);
    }
    assert.equal(isFoldable(p("x", { type: "choice", options: [1, 2, 3, 4, 5].map((v) => ({ value: v, label: String(v) })) })), true);
    assert.equal(isFoldable(p("x", { type: "boolean", default: false })), false);
    // A type the page doesn't know is shown as text, which folds
    assert.equal(isFoldable(p("x", { type: "something new" })), true);
    assert.equal(isFoldable(p("x", { type: undefined })), true);
});

test("a field starts folded only when it folds and was left folded", () => {
    assert.equal(startsFolded(p("x"), "collapsed"), true);
    assert.equal(startsFolded(p("x"), "open"), false);
    assert.equal(startsFolded(p("x"), null), false);
    // A switch remembered as folded still shows
    const flag = p("x", { type: "boolean", default: true });
    for (const stored of ["collapsed", "open", null]) assert.equal(startsFolded(flag, stored), false, String(stored));
});
