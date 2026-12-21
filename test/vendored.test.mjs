// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Minice — https://minice.ai
//
// K9 and K12's schema half, offline: every vendored file is present and
// carries the header naming its source path and pinned commit. With a local
// clone named in ASTRA_REGISTRY_CHECKOUT / ASTRAPLUGINS_CHECKOUT the bytes are
// compared with the pin and upstream's watched branch too (ci.yml's
// `vendored` job always does this against fresh clones).

import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";

import { checkVendored, PINS, shaOf, vendoredPath } from "../lib/vendored.mjs";

const CHECKOUTS = { "astra-registry": process.env.ASTRA_REGISTRY_CHECKOUT, astraplugins: process.env.ASTRAPLUGINS_CHECKOUT };

for (const upstream of Object.keys(PINS)) {
  test(`${upstream}: every vendored file is present with its header`, () => {
    assert.deepEqual(checkVendored({ upstream }), []);
  });

  test(`${upstream}: the vendored bytes equal ${PINS[upstream].repo}@${PINS[upstream].sha.slice(0, 7)}`, { skip: !CHECKOUTS[upstream] && "no local clone named" }, () => {
    assert.deepEqual(checkVendored({ upstream, checkout: CHECKOUTS[upstream], upstreamRef: `origin/${PINS[upstream].watch}` }), []);
  });
}

test("an edited vendored file is caught", () => {
  const file = vendoredPath("astra-registry", "bot/lib/certificate.mjs");
  const original = fs.readFileSync(file);
  try {
    fs.writeFileSync(file, Buffer.concat([Buffer.from("// local tweak\n"), original]));
    assert.ok(checkVendored({ upstream: "astra-registry" }).some((p) => p.includes("certificate.mjs")));
    if (CHECKOUTS["astra-registry"]) {
      fs.writeFileSync(file, Buffer.concat([original, Buffer.from("\n// local tweak\n")]));
      assert.ok(checkVendored({ upstream: "astra-registry", checkout: CHECKOUTS["astra-registry"] }).some((p) => p.includes("differs")));
    }
  } finally {
    fs.writeFileSync(file, original);
  }
});

test("a held file names its own commit, and is one of the vendored files", () => {
  const { held, files, sha } = PINS["astra-registry"];
  assert.deepEqual(Object.keys(held).filter((f) => !files.includes(f)), []);
  for (const file of Object.keys(held)) {
    assert.notEqual(shaOf("astra-registry", file), sha, `${file} is held at the pin itself, so holding it says nothing`);
    assert.ok(fs.readFileSync(vendoredPath("astra-registry", file), "utf8").includes(`at ${held[file]}, path ${file}.`));
  }
  assert.equal(shaOf("astra-registry", "bot/lib/sign.mjs"), sha);
});

// The reason they are held: astra-registry's newer copies accept all three.
test("the held certificate rows refuse another workflow, a self-hosted runner and a build no push started", async () => {
  const { CERTIFICATE_FIELDS, checkCertificateRows } = await import("../lib/vendor/astra-registry/bot/lib/certificate.mjs");
  const signerWorkflow = "mihailinl/AstraPlugins/.github/workflows/gi-release.yml";
  const good = {
    ...Object.fromEntries(CERTIFICATE_FIELDS.map((f) => [f, "1"])),
    job_workflow_ref: `https://github.com/${signerWorkflow}@refs/tags/v1`, runner_environment: "github-hosted", event_name: "push",
    ref: "refs/tags/v1.0.0", sha: "a".repeat(40), source_repository_uri: "https://github.com/someone/something",
  };
  const said = (over) => checkCertificateRows({ fields: { ...good, ...over }, tag: "v1.0.0", signerWorkflow }).map((f) => f.message).join(" | ");
  assert.equal(said({}), "", "the control was refused, so the cases below prove nothing");
  assert.match(said({ job_workflow_ref: "https://github.com/someone/something/.github/workflows/x.yml@refs/heads/main" }), /job_workflow_ref/);
  assert.match(said({ runner_environment: "self-hosted" }), /runner_environment/);
  assert.match(said({ event_name: "workflow_dispatch" }), /event_name/);
});
