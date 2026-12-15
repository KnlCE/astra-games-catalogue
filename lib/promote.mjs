// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Minice — https://minice.ai
//
// The GitHub side of first-party promotion (A§5.1 promote.yml; A§4.4 M7).
//
// A first-party release is uploaded as a GitHub PRERELEASE and ingested. The
// catalogue lists it at once when its tag has no semver pre-release suffix
// (v0.3.2: the digest pin in first-party.json is the review; lib/ingest.mjs
// releaseStatus), and waits for an M_PROMOTE act (lib/acts.mjs) when it has
// one (v1.2.3-rc.1): that act re-signs the index with the release in it. This
// module then makes GitHub agree with what the signed documents say, AFTER
// they were signed:
//
//   promote  a first-party release the signed index lists, still a
//            prerelease on GitHub → stable (so 0.2.7-era clients, which read
//            GitHub's latest stable, see it only once the catalogue has
//            signed it);
//   demote   a first-party release a signed `revoke` row covers, stable on
//            GitHub → back to prerelease (M7).
//
// It acts on the SIGNED documents, and makes a release stable only when the
// catalogue's state (entries.json, unsigned) agrees it may: the index entry
// has a LISTED state row of the same repository, tag and digest, and no row
// of that release carries `compat_floor`. A release the catalogue holds as a
// "prerelease" (a suffixed tag awaiting M_PROMOTE) is not in the signed index
// and so is never in the plan; a state that says "prerelease" about an entry
// the index lists is out of step, and holds the promotion back. A release with a compat_floor is one
// Astra 0.2.7 cannot run (gi-probe compat needs-newer-astra, waived at
// ingest only because it is a prerelease; 0.2.7 installs the newest stable
// GitHub release), so promote keeps it a prerelease, and puts it back to
// one if somebody made it stable by hand. A release the state has no row
// for, or a state that does not read, is held back: neither promoted nor
// demoted. So the unsigned read can only ever WITHHOLD a promotion or make a
// release a prerelease; a tampered or stale state cannot make anything
// stable. The token is a GitHub App's, scoped to
// contents:write on the first-party repositories only (promote.yml); it
// signs nothing and the signing secrets are not in its environment.

import { satisfies } from "./semver.mjs";
import { loadState } from "./state.mjs";

/**
 * What the state says of one signed index entry: "promote" (a listed row with
 * the same repository, tag and digest, and no compat_floor on any row of that
 * release), {floor} (a row carries compat_floor: keep it a prerelease), or
 * {missing} (no such row, or no state: hold back).
 */
function stateSays(e, state) {
  if (!state) return { missing: "the catalogue state does not read" };
  const rows = (state.entries ?? []).filter((r) => Number(r?.entry?.source?.repo_id) === Number(e.source.repo_id) && r.entry.source.release_tag === e.source.release_tag);
  const floored = rows.find((r) => r.meta?.compat_floor !== undefined);
  if (floored) return { floor: String(floored.meta.compat_floor) };
  const same = rows.filter((r) => r.entry.source.sha256 === e.source.sha256);
  if (!same.length) return { missing: "the catalogue state has no row of this release" };
  if (!same.some((r) => r.meta?.status === "listed")) return { missing: "the catalogue state holds this release as a prerelease, not listed" };
  return "promote";
}

/**
 * @param {{index: object, withdrawn: object, firstParty: object, state: object|null}} o the signed
 *   bodies, and the catalogue's state (readPromoteState; null when it does not read)
 * @returns {{plan: {repo: string, repo_id: number, tag: string, want_prerelease: boolean, why: string, floor?: string}[],
 *            held: {repo: string, repo_id: number, tag: string, floor: string|null, why: string}[]}}
 *   `plan` is what applyPlan does; `held` names every listed release not made stable because of the state
 */
export function planReleases({ index, withdrawn, firstParty, state }) {
  const fp = new Set((firstParty?.repos ?? []).map((r) => Number(r.repository_id)));
  const plan = [];
  const held = [];
  for (const e of index.entries ?? []) {
    const repoId = Number(e.source.repo_id);
    if (!fp.has(repoId)) continue;
    const at = { repo: e.source.repo, repo_id: repoId, tag: e.source.release_tag };
    const revoked = (withdrawn.rows ?? []).some(
      (r) => r.act === "revoke" && Number(r.repo_id) === repoId && (!r.entry_id || r.entry_id === e.id) && satisfies(e.version, r.versions),
    );
    // a revoked release is demoted whatever the state says
    if (revoked) {
      plan.push({ ...at, want_prerelease: true, why: "revoked: demote (M7)" });
      continue;
    }
    const says = stateSays(e, state);
    if (says === "promote") {
      plan.push({ ...at, want_prerelease: false, why: "listed in the signed index: promote" });
    } else if (says.floor) {
      // kept a prerelease, and put back to one if it was made stable by hand: only ever a demotion
      plan.push({ ...at, want_prerelease: true, floor: says.floor, why: `needs Astra >= ${says.floor}: kept a prerelease` });
      held.push({ ...at, floor: says.floor, why: `needs Astra >= ${says.floor}, which 0.2.7 is not` });
    } else {
      held.push({ ...at, floor: null, why: says.missing });
    }
  }
  return { plan, held };
}

/**
 * The catalogue's state as promote reads it: null when it does not read, so
 * every promotion is held back that run while demotions still run. A data
 * checkout without entries.json reads as a state with no rows, which holds
 * back every promotion too (planReleases).
 * @returns {{state: object|null, warning: string|null}}
 */
export function readPromoteState(dir) {
  try {
    return { state: loadState(dir), warning: null };
  } catch (e) {
    return { state: null, warning: `the catalogue state does not read (${e.message}): no release is made stable this run; revoked ones are still put back to prerelease` };
  }
}

/**
 * What promote.yml says, and does, when the first-party App is not set up
 * (no vars.PROMOTE_APP_ID in the first-party-promote environment): nothing
 * changes on GitHub, and the run ends green with this one line instead of
 * failing at the token step after every Sign. The documents were still
 * verified and the plan still made, so a bad signature stays red.
 * @param {{want_prerelease: boolean, floor?: string}[]} plan
 * @param {object[]} held planReleases' held
 */
export function unconfiguredNotice(plan, held = []) {
  const promote = plan.filter((p) => !p.want_prerelease).length;
  const demote = plan.filter((p) => p.want_prerelease && !p.floor).length;
  return (
    "promote not configured (no PROMOTE_APP_ID in the first-party-promote environment): " +
    `${promote} listed first-party release(s) left as they are on GitHub (not made stable), ` +
    `${demote} revoked one(s) not put back to prerelease, ` +
    `${held.length} held back from stable by the catalogue state (a newer Astra needed, or no state row)`
  );
}

/**
 * Make GitHub agree with the plan. `api` is {getRelease(repoId, tag), setPrerelease(repoId, releaseId, bool)}.
 * @returns {Promise<{tag: string, repo: string, changed: boolean, to?: string, error?: string}[]>}
 */
export async function applyPlan(plan, api) {
  const out = [];
  for (const p of plan) {
    try {
      const rel = await api.getRelease(p.repo_id, p.tag);
      if (!rel) {
        out.push({ repo: p.repo, tag: p.tag, changed: false, error: "no such release" });
        continue;
      }
      if (rel.prerelease === p.want_prerelease) {
        out.push({ repo: p.repo, tag: p.tag, changed: false });
        continue;
      }
      await api.setPrerelease(p.repo_id, rel.id, p.want_prerelease);
      out.push({ repo: p.repo, tag: p.tag, changed: true, to: p.want_prerelease ? "prerelease" : "stable" });
    } catch (e) {
      out.push({ repo: p.repo, tag: p.tag, changed: false, error: e.message });
    }
  }
  return out;
}

/** The production API, by repository id, with the App token from the environment. */
export function releasesApi({ token, fetchImpl = fetch }) {
  const headers = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "astra-games-catalogue", Authorization: `Bearer ${token}` };
  return {
    async getRelease(repoId, tag) {
      const res = await fetchImpl(`https://api.github.com/repositories/${repoId}/releases/tags/${encodeURIComponent(tag)}`, { headers });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`HTTP ${res.status} reading ${repoId} ${tag}`);
      return res.json();
    },
    async setPrerelease(repoId, releaseId, prerelease) {
      const res = await fetchImpl(`https://api.github.com/repositories/${repoId}/releases/${releaseId}`, {
        method: "PATCH",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ prerelease, make_latest: prerelease ? "false" : "true" }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} setting prerelease=${prerelease} on ${repoId}/${releaseId}`);
    },
  };
}
