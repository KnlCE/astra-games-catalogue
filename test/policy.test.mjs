// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Minice — https://minice.ai
//
// first-party.json's `content_confirmed` pin member: what the policy loader
// accepts (a malformed one ends the run), and the kind -> rights text table
// it is held to.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { checkedFirstParty, firstPartyProblems } from "../lib/provenance.mjs";
import { RIGHTS_TEXT_OF_KIND, TEXT_ID, contentConfirmedProblems, rightsTextOfKind } from "../lib/rights.mjs";
import { loadPolicy } from "../lib/state.mjs";
import { ROOT, tmpdir } from "./helpers.mjs";

const firstParty = JSON.parse(fs.readFileSync(path.join(ROOT, "first-party.json"), "utf8"));
const PIN = { repository_id: 1409552539, tag: "v0.3.0", asset: "astra-gi.zip", sha256: "9".repeat(64) };

/** A policy root holding first-party.json with `pins`, and the real loaders.json. */
function rootWith(pins) {
  const root = tmpdir();
  fs.writeFileSync(path.join(root, "first-party.json"), JSON.stringify({ ...firstParty, pins }));
  fs.copyFileSync(path.join(ROOT, "loaders.json"), path.join(root, "loaders.json"));
  return root;
}

test("loadPolicy: the committed first-party.json loads, and a pin may carry content_confirmed", () => {
  assert.equal(loadPolicy(ROOT).firstParty.schema, "astra.games.first-party/1");
  const good = loadPolicy(rootWith([...firstParty.pins, { ...PIN, content_confirmed: { "market.rights.animations": 1, "market.rights.art": 12 } }]));
  assert.deepEqual(good.firstParty.pins.at(-1).content_confirmed, { "market.rights.animations": 1, "market.rights.art": 12 });
});

const MALFORMED = [
  ["an array", []],
  ["a list of text ids", ["market.rights.animations"]],
  ["null", null],
  ["a string", "market.rights.animations"],
  ["a number", 1],
  ["an empty map", {}],
  ["a login-cased text id", { "Market.rights.animations": 1 }],
  ["a text id with an empty segment", { "market..rights": 1 }],
  ["a text id with a trailing dot", { "market.rights.": 1 }],
  ["a text id starting with a digit", { "market.9rights": 1 }],
  ["the empty text id", { "": 1 }],
  ["version 0", { "market.rights.animations": 0 }],
  ["a negative version", { "market.rights.animations": -1 }],
  ["a fractional version", { "market.rights.animations": 1.5 }],
  ["a version as a string", { "market.rights.animations": "1" }],
  ["a null version", { "market.rights.animations": null }],
  ["a version over 2^53", { "market.rights.animations": 2 ** 53 }],
  ["one good id and one bad version", { "market.rights.animations": 1, "market.rights.art": 0 }],
];
for (const [what, map] of MALFORMED) {
  test(`loadPolicy warns and drops a pin's content_confirmed that is ${what}, and loads everything else`, () => {
    const good = { ...PIN, tag: "v0.3.1", content_confirmed: { "market.rights.animations": 1 } };
    const bad = { ...PIN, content_confirmed: map };
    const root = rootWith([...firstParty.pins, good, bad]);
    const warnings = [];
    const policy = loadPolicy(root, { warn: (m) => warnings.push(m) });
    assert.ok(warnings.length >= 1, "a warning, not a throw");
    assert.match(warnings[0], /^first-party\.json: pins\[\d+\] \(1409552539 v0\.3\.0\): content_confirmed .*the member is ignored/);
    assert.ok(warnings.every((w) => !w.includes("v0.3.1")), "the good row is not named");
    const pins = policy.firstParty.pins;
    assert.deepEqual(pins.at(-1), PIN, "the bad member is gone and the rest of the row stays");
    assert.deepEqual(pins.at(-2), good, "another row's statement stays");
    assert.deepEqual(pins.slice(0, -2), firstParty.pins, "no other row moves");
    assert.deepEqual(policy.firstParty.repos, firstParty.repos);
    assert.ok(policy.loaders && "excluded" in policy);
  });
}

test("loadPolicy still ends the run for a first-party.json it cannot read", () => {
  const root = tmpdir();
  fs.writeFileSync(path.join(root, "first-party.json"), "{ not json");
  assert.throws(() => loadPolicy(root, { warn: () => {} }), SyntaxError);
});

test("loadPolicy: no warning for the committed file or a pin without the member, and the default warning is a GitHub annotation on stderr", () => {
  const warnings = [];
  loadPolicy(ROOT, { warn: (m) => warnings.push(m) });
  loadPolicy(rootWith([...firstParty.pins, PIN]), { warn: (m) => warnings.push(m) });
  assert.deepEqual(warnings, []);
  const seen = [];
  const original = console.warn;
  console.warn = (m) => seen.push(m);
  try {
    loadPolicy(rootWith([{ ...PIN, content_confirmed: {} }]));
  } finally {
    console.warn = original;
  }
  assert.equal(seen.length, 1);
  assert.match(seen[0], /^::warning::first-party\.json: pins\[0\] /);
});

test("checkedFirstParty and firstPartyProblems name every bad pin, leave the document alone, and a pin without the member is no problem", () => {
  const pins = [{ ...PIN, tag: "v0.3.1" }, { ...PIN, tag: "v0.3.2", content_confirmed: {} }, { ...PIN, tag: "v0.3.3", content_confirmed: { "market.rights.art": 1 } }, { ...PIN, tag: "v0.3.4", content_confirmed: { x: 0 } }];
  const doc = { schema: "x", pins };
  const before = JSON.stringify(doc);
  const problems = firstPartyProblems(doc);
  assert.equal(problems.length, 2, JSON.stringify(problems));
  assert.match(problems[0], /pins\[1\] .* v0\.3\.2.* names no rights text/);
  assert.match(problems[1], /pins\[3\] .* v0\.3\.4/);
  const checked = checkedFirstParty(doc);
  assert.deepEqual(checked.firstParty.pins.map((p) => "content_confirmed" in p), [false, false, true, false]);
  assert.equal(JSON.stringify(doc), before, "the loaded document is never edited in place");
  assert.equal(checkedFirstParty(firstParty).firstParty, firstParty, "nothing wrong: the same document");
  for (const none of [null, {}, { pins: "not a list" }]) assert.deepEqual(firstPartyProblems(none), [], "the shape of pins[] is not this check's");
});

test("contentConfirmedProblems takes exactly what games-index-v1's content_confirmed takes, non-empty", () => {
  assert.deepEqual(contentConfirmedProblems({ "market.rights.animations": 1 }), []);
  assert.deepEqual(contentConfirmedProblems({ "a": 1, "a.b-c_d": 2 }), []);
  assert.equal(contentConfirmedProblems({ "market.rights.animations": 1, "Bad": 1 }).length, 1);
  // the schema's own propertyNames pattern is the rule (one place for it: lib/rights.mjs TEXT_ID)
  const schema = JSON.parse(fs.readFileSync(path.join(ROOT, "lib/vendor/astraplugins/spec/games/schemas/games-index-v1.schema.json"), "utf8"));
  const pattern = schema.$defs.entry.properties.content_confirmed.propertyNames.pattern;
  assert.equal(TEXT_ID.source, new RegExp(pattern).source);
});

test("the kind -> rights text table covers every content part kind of games-index-v1, one distinct market.rights text each", () => {
  const schema = JSON.parse(fs.readFileSync(path.join(ROOT, "lib/vendor/astraplugins/spec/games/schemas/games-index-v1.schema.json"), "utf8"));
  const kinds = schema.$defs.contentPart.properties.kind.enum;
  assert.deepEqual(Object.keys(RIGHTS_TEXT_OF_KIND).sort(), [...kinds].sort(), "a kind the schema adds needs its text here, or no first-party pin can cover it");
  for (const k of kinds) {
    assert.equal(rightsTextOfKind(k), `market.rights.${k}`);
    assert.match(RIGHTS_TEXT_OF_KIND[k], TEXT_ID);
  }
  assert.equal(new Set(Object.values(RIGHTS_TEXT_OF_KIND)).size, kinds.length);
  for (const not of ["", "terms", "command", "constructor", "__proto__", "hasOwnProperty", null, undefined, 3]) assert.equal(rightsTextOfKind(not), null, String(not));
});
