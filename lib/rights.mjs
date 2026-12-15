// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Minice — https://minice.ai
//
// The rights texts a content part is confirmed under: the part kind -> text id
// table, and the shape of a `{text_id: text_version}` map (games-index-v1's
// `content_confirmed`, and a first-party pin's member of the same name).

/** games-index-v1's content_confirmed propertyNames: dot-separated segments (market.rights.art), each a key segment the schema admits. */
export const TEXT_ID = /^[a-z][a-z0-9_-]*(\.[a-z][a-z0-9_-]*)*$/;

/**
 * Which rights text covers which content part kind (games-index-v1 contentPart.kind).
 * The plugins service holds this table in the append-only `plugins.rights_part_text`,
 * seeded by minice's migration 0098 (animations, character, art, audio, command ->
 * `market.rights.<kind>`; `terms` -> `market.terms.line` is the publishing terms, not a
 * part kind of a game integration, and `command` is a kind of the other catalogue).
 * A confirmation under another kind's text confirms nothing there (its N7), so a
 * first-party pin must name the text of EVERY kind its zip carries.
 * test/rights.test.mjs holds this table to the schema's kind enum.
 */
export const RIGHTS_TEXT_OF_KIND = Object.freeze({
  animations: "market.rights.animations",
  character: "market.rights.character",
  art: "market.rights.art",
  audio: "market.rights.audio",
});

/** The rights text id of a part kind, or null for a kind no text covers. */
export function rightsTextOfKind(kind) {
  return typeof kind === "string" && Object.hasOwn(RIGHTS_TEXT_OF_KIND, kind) ? RIGHTS_TEXT_OF_KIND[kind] : null;
}

/**
 * Why a `{text_id: text_version}` map is not one a first-party pin may carry:
 * a non-empty object, each key a text id (the rule parseRequest holds a lease's
 * text ids to), each value a safe integer of at least 1. Empty when it is one.
 *
 * @returns {string[]}
 */
export function contentConfirmedProblems(map) {
  if (map === null || typeof map !== "object" || Array.isArray(map)) return ["is not an object of {text_id: text_version}"];
  const entries = Object.entries(map);
  if (entries.length === 0) return ["names no rights text"];
  const out = [];
  for (const [id, version] of entries) {
    if (!TEXT_ID.test(id)) out.push(`${JSON.stringify(id)} is not a text id`);
    if (!Number.isSafeInteger(version) || version < 1) out.push(`${JSON.stringify(id)} is at version ${JSON.stringify(version)}, not an integer of at least 1`);
  }
  return out;
}

/**
 * The rights gate of a FIRST-PARTY release (first-party.json's pin member
 * `content_confirmed`). A first-party release has no account, so its lease
 * carries no confirmed[] and there is no site page where anyone could confirm;
 * the pin, which binds the exact zip, is the team's rights statement for the
 * parts in those bytes. It covers them only when it names the rights text of
 * EVERY part kind the zip carries; a pin with no map, a malformed one, or one
 * that misses a kind covers nothing. The entry records only the texts the
 * present parts used, as a community entry does.
 *
 * Never null: `{unconfirmed, contentConfirmed, reason}` as ingest's rightsGate
 * answers, and `reason` says, when the pin leaves parts unconfirmed, what in
 * first-party.json is missing (a sentence that follows "first-party.json ").
 *
 * @param {object[]} content the release's parts
 * @param {object|null|undefined} pinConfirmed the matching pin's map, or null (firstPartyPinOf)
 * @param {{ref?: string, note?: string|null}} [o] `ref` names the pin ("v0.3.0/astra-gi.zip"); `note` is firstPartyPinOf's
 *   own reason for a pin that gave no map
 * @returns {{unconfirmed: object[], contentConfirmed: object|null, reason: string|null}}
 */
export function firstPartyRightsGate(content, pinConfirmed, { ref = "this release", note = null } = {}) {
  if (!content.length) return { unconfirmed: [], contentConfirmed: null, reason: null };
  const no = (reason) => ({ unconfirmed: content, contentConfirmed: null, reason });
  if (pinConfirmed === null || pinConfirmed === undefined) return no(note ?? `pins ${ref} with no content_confirmed`);
  const problems = contentConfirmedProblems(pinConfirmed);
  if (problems.length) return no(`pins ${ref} with an unusable content_confirmed (${problems.join("; ")})`);
  const unmapped = [...new Set(content.filter((p) => rightsTextOfKind(p.kind) === null).map((p) => JSON.stringify(p.kind)))];
  if (unmapped.length) return no(`pins ${ref}, whose zip has part kind ${unmapped.join(", ")}, which no rights text covers`);
  const used = [...new Set(content.map((p) => rightsTextOfKind(p.kind)))].sort();
  const lacks = used.filter((text) => !Object.hasOwn(pinConfirmed, text));
  if (lacks.length) return no(`pins ${ref} with a content_confirmed that lacks ${lacks.join(", ")}`);
  return { unconfirmed: [], contentConfirmed: Object.fromEntries(used.map((text) => [text, pinConfirmed[text]])), reason: null };
}
