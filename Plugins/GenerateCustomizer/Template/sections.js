// The logic behind the customizer's sections, search and help images. Everything here is a plain
// function of its arguments, with no access to the page, so that Node can test it. customizer.js
// does the page's part.

// The search box and the Expand all and Collapse all buttons appear when a parameter has a section,
// or when the model has more parameters than this.
export const TOOLS_THRESHOLD = 12;

// The widest viewport that gets help as a sheet along the bottom of the screen rather than a popover
// by its button
export const NARROW_VIEWPORT = 520;

// A parameter's section: its name without surrounding space, or null for none
export function sectionName(parameter) {
    return typeof parameter.section === "string" && parameter.section.trim() ? parameter.section.trim() : null;
}

// What identifies a group's container: one for the unnamed group, and one for each section name
export function groupKey(section) {
    return section === null ? "unnamed" : `section:${section}`;
}

// Groups parameters by section, in the order the sections first appear. The parameters without a
// section are one group with no name, at the position of the first of them. Parameters keep their
// order within a group.
export function groupBySection(parameters) {
    const groups = [];
    const byKey = new Map();
    for (const parameter of parameters) {
        const section = sectionName(parameter);
        const key = groupKey(section);
        let group = byKey.get(key);
        if (!group) {
            group = { key, section, parameters: [] };
            byKey.set(key, group);
            groups.push(group);
        }
        group.parameters.push(parameter);
    }
    return groups;
}

// Whether the search and expand controls are offered for these parameters
export function showsTools(parameters) {
    return parameters.length > TOOLS_THRESHOLD || parameters.some((parameter) => sectionName(parameter) !== null);
}

// A search query as it's compared: without surrounding space, and in lower case
export function normalizeQuery(query) {
    return String(query ?? "").trim().toLowerCase();
}

// Whether a parameter's label, section or description contains the query. An empty query matches.
export function parameterMatches(parameter, query) {
    const text = normalizeQuery(query);
    if (!text) return true;
    return [parameter.label, sectionName(parameter), parameter.description]
        .some((part) => typeof part === "string" && part.toLowerCase().includes(text));
}

// The keys of the parameters that match a query, or null when the query is empty and everything shows
export function matchingKeys(parameters, query) {
    if (!normalizeQuery(query)) return null;
    return new Set(parameters.filter((parameter) => parameterMatches(parameter, query)).map((parameter) => parameter.key));
}

// What to show for each group: how many parameters it has and how many show, whether it's hidden
// for having none showing, and whether it's open. While filtering, every group is open, whatever
// state it was left in; `isOpen` says whether a named section is open when not filtering.
export function describeGroups(groups, matching, isOpen) {
    return groups.map((group) => {
        const total = group.parameters.length;
        const shown = matching ? group.parameters.filter((parameter) => matching.has(parameter.key)).length : total;
        const open = matching !== null || group.section === null || isOpen(group.section);
        return { key: group.key, section: group.section, total, shown, hidden: shown === 0 && total > 0 && matching !== null, open };
    });
}

// Compares the containers on the page, by key in order, with the groups there should be: which are
// made, which are kept (in their place in the new order) and which are removed as empty
export function reconcileContainers(previousKeys, groups) {
    const wanted = groups.map((group) => group.key);
    const wantedSet = new Set(wanted);
    const previous = new Set(previousKeys);
    return {
        created: wanted.filter((key) => !previous.has(key)),
        kept: wanted.filter((key) => previous.has(key)),
        removed: previousKeys.filter((key) => !wantedSet.has(key)),
        order: wanted,
    };
}

// Where a help image comes from. An address that starts with http:// or https:// is used as it is.
// Anything else is a package resource's name, which resolves to one of the files in `resourcePaths`,
// the list the plugin writes as resources.json, in the form `Bundle.bundle/path/in/the/bundle`. A name
// matches the path inside its bundle, or else a file of that name in any directory. Returns
// `{ url }`, `{ resource }` (an entry of the list), or null when nothing is found.
export function resolveHelpImage(image, resourcePaths) {
    if (typeof image !== "string" || !image) return null;
    if (/^https?:\/\//i.test(image)) return { url: image };
    const name = image.replace(/^\.\//, "");
    const inBundle = (path) => path.slice(path.indexOf("/") + 1);
    const exact = resourcePaths.find((path) => inBundle(path) === name);
    if (exact) return { resource: exact };
    if (name.includes("/")) return null;
    const byName = resourcePaths.find((path) => inBundle(path).split("/").pop() === name);
    return byName ? { resource: byName } : null;
}

// Where to put a popover for a button: `anchor` is the button's rectangle, `size` the popover's
// and `viewport` the window's, all in the same units. It goes below the button, or above it when
// that fits better, and is kept inside the viewport by `margin`. A narrow viewport gets a sheet along
// the bottom, which needs no position.
export function placePopover({ anchor, size, viewport, margin = 8, gap = 6 }) {
    if (viewport.width <= NARROW_VIEWPORT) return { placement: "sheet" };
    const left = Math.max(margin, Math.min(anchor.left, viewport.width - size.width - margin));
    const below = anchor.bottom + gap;
    const fitsBelow = below + size.height + margin <= viewport.height;
    const above = anchor.top - gap - size.height;
    if (!fitsBelow && above >= margin) return { placement: "above", left, top: above };
    return { placement: "below", left, top: Math.max(margin, Math.min(below, viewport.height - size.height - margin)) };
}

// The key a remembered state is stored under. `kind` is "sections" for a section's open state and
// "fields" for a parameter's collapsed state, which only fields that can fold use. Each page has its own.
export function storageKey(kind, page, id) {
    return `customizer.${kind}.${page}.${id}`;
}

// Remembered states in `localStorage`, which can be unavailable or refuse to store (private
// browsing, a full quota), in which case they're remembered until the page closes. `getStorage` is
// called each time, since just looking up localStorage can throw.
export function createStore(getStorage) {
    const memory = new Map();
    return {
        get(key) {
            try {
                const value = getStorage().getItem(key);
                if (value !== null && value !== undefined) return value;
            } catch { /* unavailable */ }
            return memory.get(key) ?? null;
        },
        set(key, value) {
            memory.set(key, value);
            try {
                getStorage().setItem(key, value);
            } catch { /* unavailable */ }
        },
    };
}

// The longest run of `items` whose positions in `wanted` increase
function longestOrderedRun(items, position) {
    const length = items.map(() => 1), previous = items.map(() => -1);
    let best = -1;
    items.forEach((item, i) => {
        for (let j = 0; j < i; j++) {
            if (position(items[j]) < position(item) && length[j] + 1 > length[i]) {
                length[i] = length[j] + 1;
                previous[i] = j;
            }
        }
        if (best < 0 || length[i] > length[best]) best = i;
    });
    const run = [];
    for (let i = best; i >= 0; i = previous[i]) run.unshift(items[i]);
    return run;
}

// How to turn the containers on the page, `current` by key in order, into the `wanted` order, which
// can also name containers that don't exist yet. Returns moves to make in order, each putting a
// container (or inserting a new one) before another, or at the end when `before` is null. As few
// containers as possible move, and never the one named by `keep`, such as the one with the control
// in use, since moving an element in the page takes the focus from what's inside it.
export function planMoves(current, wanted, keep) {
    const position = new Map(wanted.map((key, index) => [key, index]));
    const existing = current.filter((key) => position.has(key));
    const at = keep == null ? -1 : existing.indexOf(keep);
    let staying;
    if (at >= 0) {
        const around = position.get(keep);
        staying = [
            ...longestOrderedRun(existing.slice(0, at).filter((key) => position.get(key) < around), (key) => position.get(key)),
            keep,
            ...longestOrderedRun(existing.slice(at + 1).filter((key) => position.get(key) > around), (key) => position.get(key)),
        ];
    } else {
        staying = longestOrderedRun(existing, (key) => position.get(key));
    }
    const stays = new Set(staying);
    const moves = [];
    // From the end, so each move puts a container before one that's already in its place
    for (let index = wanted.length - 1; index >= 0; index--) {
        if (!stays.has(wanted[index])) moves.push({ key: wanted[index], before: index + 1 < wanted.length ? wanted[index + 1] : null });
    }
    return moves;
}

// Whether a parameter's field can be folded away. A switch can't: it sits in its label's row, so
// folding it would hide almost nothing. Every other kind of field, including one the page shows as
// text for a type it doesn't know, can.
export function isFoldable(parameter) {
    return parameter?.type !== "boolean";
}

// Whether a field starts folded, from the state remembered for it: "collapsed", "open" or null for
// none. A field that can't be folded always shows its control, whatever is remembered for its key.
export function startsFolded(parameter, stored) {
    return isFoldable(parameter) && stored === "collapsed";
}

// What clicking a field's label does. On a folded field it unfolds the field and cancels the click,
// since the browser would otherwise go on to activate the label's control, now hidden, such as by
// opening a color picker. Otherwise the label does its usual job of focusing the control, or of
// flipping a switch, which is never folded.
export function labelClickAction(collapsed) {
    return collapsed ? "unfold-and-prevent" : "focus";
}
