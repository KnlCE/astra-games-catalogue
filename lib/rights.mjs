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
