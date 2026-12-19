// Searches for clever word-rule puzzles.
//
// Every run starts from a small solvable board and changes it bit by bit (simulated
// annealing), keeping what makes the puzzle cleverer. The score does not reward long
// solutions as such but NECESSARY IDEAS: a rule counts only if the puzzle cannot be won
// at all without forming it (or without taking it apart). That is checked on the full
// graph of positions. At the end every tile the puzzle does not need is removed.
//
//   node generate.js --minutes 10 --out test
//   node generate.js --minutes 60 --out water --need water,and --size 8x7-11x8
//
//   --minutes M     how long to search (10)        --run S     seconds per run (150)
//   --workers N     threads (all cores)            --seed S    random seed (1)
//   --out NAME      results/NAME.json              --keep N    puzzles to keep (30)
//   --size AxB-CxD  smallest and largest grid      --cap N     most positions per puzzle (120000)
//   --need LIST     wanted ingredients: water, defeat, hot, and, not, transform, you
//   --min-ideas N   fewest necessary ideas (3)     --max-pushes N (60)
//   --min-pushes N  prefer puzzles with at least N pushes (0)
"use strict";
const fs = require("fs"), os = require("os"), path = require("path"), crypto = require("crypto");
const { Worker, isMainThread, parentPort, workerData } = require("worker_threads");
const E = require("./engine.js");

const word = name => 1 + E.WORD0 + E.WORDS.indexOf(name);
const obj = kind => 1 + E.KINDS.indexOf(kind);
const isWord = c => c > E.WORD0;
const THINGS = ["flower", "rock", "leaf", "fence", "bug", "tree"];
const TOKEN = { HERO: "HE", FLOWER: "FL", WALL: "WA", ROCK: "RO", LEAF: "LE", FENCE: "FE", BUG: "BU", TREE: "TR", WATER: "WT",
  IS: "IS", AND: "&", NOT: "NO", YOU: "YO", WIN: "WI", STOP: "ST", PUSH: "PU", SINK: "SI", DEFEAT: "DF", HOT: "HO", MELT: "ML" };
const GLYPH = { hero: "H", flower: "F", wall: "#", rock: "R", leaf: "L", fence: "K", bug: "B", tree: "T", water: "~" };

function rng(seed) {
  let s = seed | 0;
  const f = () => { s = s + 0x6d2b79f5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  f.int = (a, b) => a + Math.floor(f() * (b - a + 1));
  f.pick = a => a[Math.floor(f() * a.length)];
  f.sample = (a, k) => { const c = a.slice(); for (let i = 0; i < k; i++) { const j = f.int(i, c.length - 1); [c[i], c[j]] = [c[j], c[i]]; } return c.slice(0, k); };
  return f;
}

// --- Starting boards -------------------------------------------------------------------

function seedBoard(R, o) {
  const [[w0, h0], [w1, h1]] = o.size, w = R.int(w0, w1), h = R.int(h0, h1), g = new Array(w * h).fill(0);
  const need = new Set(o.need);
  const free = (x, y) => x >= 0 && y >= 0 && x < w && y < h && !g[y * w + x];
  const line = words => {                  // a fixed sentence along an edge
    for (let t = 0; t < 30; t++) {
      const top = R() < 0.5 ? 0 : h - 1, x = R() < 0.5 ? 0 : w - words.length;
      const y = R() < 0.7 ? top : (top ? h - 2 : 1);
      if (words.every((_, i) => free(x + i, y))) { words.forEach((n, i) => { g[y * w + x + i] = word(n); }); return true; }
    }
    return false;
  };
  const drop = (code, margin) => {
    for (let t = 0; t < 80; t++) { const x = R.int(margin, w - 1 - margin), y = R.int(margin, h - 1 - margin); if (free(x, y)) { g[y * w + x] = code; return true; } }
    return false;
  };
  const [a, b, c] = R.sample(THINGS, 3), N = k => k.toUpperCase();
  line(["HERO", "IS", "YOU"]);
  if (R() < 0.75) {
    line(["WALL", "IS", "STOP"]);
    for (let i = R.int(1, 3); i--;) {
      const across = R() < 0.5, len = R.int(2, (across ? w : h) - 1), x = R.int(0, w - 1), y = R.int(0, h - 1);
      for (let k = 0; k < len; k++) { const u = across ? x + k : x, v = across ? y : y + k; if (free(u, v)) g[v * w + u] = obj("wall"); }
    }
  }
  const loose = [];
  if (need.has("water")) {
    line(["WATER", "IS", "SINK"]);
    const across = R() < 0.4, at = across ? R.int(2, h - 3) : R.int(2, w - 3);
    for (let k = 0; k < (across ? w : h); k++) { const u = across ? k : at, v = across ? at : k; if (free(u, v)) g[v * w + u] = obj("water"); }
    loose.push(N(b), "IS", "PUSH"); drop(obj(b), 1); drop(obj(b), 1);
  }
  if (need.has("defeat")) { line([N(c), "IS", "DEFEAT"]); for (let i = R.int(1, 3); i--;) drop(obj(c), 0); }
  if (need.has("hot")) {                   // a barrier that melts, and something hot that can be pushed
    line([N(c), "IS", "STOP"]);
    if (R() < 0.6) line([N(c), "IS", "MELT"]); else loose.push(N(c), "IS", "MELT");
    if (R() < 0.5) line([N(b), "IS", "HOT"]); else loose.push("IS", "HOT");
    const across = R() < 0.4, at = across ? R.int(2, h - 3) : R.int(3, w - 3), all = R() < 0.4, len = across ? w : h, gap = R.int(0, len - 1);
    for (let k = 0; k < len; k++) { const u = across ? k : at, v = across ? at : k; if (free(u, v)) g[v * w + u] = obj(all || k === gap ? c : "wall"); }
    if (!need.has("water")) loose.push(N(b), "IS", "PUSH");
    drop(obj(b), 1);
  }
  if (need.has("and")) loose.push("AND");
  if (need.has("not")) loose.push("NOT");
  if (R() < 0.5) line([N(a), "IS", "WIN"]); else loose.push(N(a), "IS", "WIN");
  if (need.has("transform")) { loose.push(N(b), "IS", N(a)); drop(obj(b), 1); }
  if (need.has("you")) { loose.push(N(b), "YOU"); drop(obj(b), 1); }
  for (let i = R.int(0, 2); i--;) loose.push(R.pick([N(a), N(b), N(c), "IS", "PUSH", "STOP", "YOU", "WIN"]));
  for (const x of loose) drop(word(x), 1);
  drop(obj("hero"), 0); drop(obj(a), 0); if (R() < 0.5) drop(obj(b), 1);
  return { w, h, g, kinds: [a, b, c] };
}

function mutate(R, b, o) {
  const { w, h } = b, g = b.g.slice();
  const full = [], empty = [];
  g.forEach((c, i) => (c ? full : empty).push(i));
  const near = i => {                      // a free cell close to i
    for (let t = 0; t < 12; t++) { const x = i % w + R.int(-2, 2), y = ((i / w) | 0) + R.int(-2, 2); if (x >= 0 && y >= 0 && x < w && y < h && !g[y * w + x]) return y * w + x; }
    return R.pick(empty);
  };
  const N = k => k.toUpperCase();
  for (let k = R() < 0.6 ? 1 : R.int(2, 3); k--;) {
    const u = R();
    if (u < 0.42) { const i = R.pick(full), j = near(i); g[j] = g[i]; g[i] = 0; }
    else if (u < 0.52) { const i = R.pick(full), j = R.pick(full); [g[i], g[j]] = [g[j], g[i]]; }
    else if (u < 0.64) {                   // a wall, water or another thing next to one like it
      const solid = full.filter(i => !isWord(g[i]) && g[i] !== obj("hero"));
      if (solid.length) { const i = R.pick(solid), j = near(i); g[j] = g[i]; }
    } else if (u < 0.74) g[R.pick(full)] = 0;
    else if (u < 0.84) {                   // another word
      const pool = [...b.kinds.map(N), "HERO", "IS", "IS", "WIN", "YOU", "PUSH", "STOP"];
      if (g.includes(obj("wall"))) pool.push("WALL");
      if (o.need.includes("water")) pool.push("SINK", "WATER");
      if (o.need.includes("defeat")) pool.push("DEFEAT");
      if (o.need.includes("hot")) pool.push("HOT", "MELT");
      if (o.need.includes("and")) pool.push("AND", "AND");
      if (o.need.includes("not")) pool.push("NOT", "NOT");
      const c = word(R.pick(pool)), words = full.filter(i => isWord(g[i]));
      if (R() < 0.5 && words.length) g[R.pick(words)] = c; else g[R.pick(empty)] = c;
    } else if (u < 0.92) g[R.pick(empty)] = obj(R.pick([...b.kinds, "wall"]));
    else {                                 // slide a whole run of tiles one cell
      const i = R.pick(full), y = (i / w) | 0, dx = R() < 0.5 ? 1 : -1;
      let l = i, r = i;
      while (l % w > 0 && g[l - 1]) l--;
      while (r % w < w - 1 && g[r + 1]) r++;
      if (dx > 0 && r % w < w - 1) { for (let q = r; q >= l; q--) g[q + 1] = g[q]; g[l] = 0; }
      if (dx < 0 && l % w > 0) { for (let q = l; q <= r; q++) g[q - 1] = g[q]; g[r] = 0; }
    }
  }
  return { ...b, g };
}

// --- Judging ---------------------------------------------------------------------------

function judge(b, o, cap) {
  const L = new E.Level(b.w, b.h, b.g);
  if (L.n > 90 || !b.g.includes(obj("hero"))) return null;
  const s0 = L.start.slice(), r0 = L.rules(s0);
  if (L.outcome(s0, r0) !== 0 || L.pending(s0, r0)) return null;
  const g = L.solve(cap);
  if (!g || g.firstWin <= 0) return null;
  const sol = L.replay(g);
  if (!sol.ok || sol.pushes < 2 || sol.pushes > o.maxPushes) return null;
  const R = L.ruleList;
  if (sol.path.some(i => R[i].conflict)) return null;        // A IS B and A IS C at once: unclear, so not used
  const without = test => { const bad = new Uint8Array(R.length); for (let i = 0; i < R.length; i++) bad[i] = test(R[i]) ? 1 : 0; return !L.winnable(g, bad, 0); };

  // Necessary ideas along the solution.
  const first = new Set(R[sol.path[0]].list), last = new Set(R[sol.path[sol.path.length - 1]].list);
  const formed = new Set(), broken = new Set();
  for (const i of sol.path) { for (const id of R[i].list) if (!first.has(id)) formed.add(id); for (const id of first) if (!R[i].set.has(id)) broken.add(id); }
  const ideas = [];
  let form = 0, temp = 0, brk = 0, self = 0;
  // A IS WIN-like rules that appear together through AND are one idea, not several.
  const group = new Set();
  for (const id of formed) if (without(r => r.set.has(id))) {
    const sig = "+" + R.map(r => r.set.has(id) ? 1 : 0).join("");
    if (group.has(sig)) continue;
    group.add(sig);
    const goes = !last.has(id);
    // X IS X is mostly an accident on the way, not an idea somebody has to find.
    if (id >> 6 === (id & 63) >> 1) self++; else { form++; if (goes) temp++; }
    ideas.push(E.ruleText(id) + (goes ? " (for a while)" : ""));
  }
  for (const id of broken) if (without(r => !r.set.has(id))) {
    const sig = "-" + R.map(r => r.set.has(id) ? 1 : 0).join("");
    if (group.has(sig)) continue;
    group.add(sig); if (id >> 6 === (id & 63) >> 1) self++; else brk++; ideas.push("break " + E.ruleText(id));
  }
  const bridge = sol.bridges > 0 && !L.winnable(g, null, 1) ? 1 : 0;
  if (bridge) ideas.push("bridge x" + sol.bridges);
  const melt = sol.melts > 0 && !L.winnable(g, null, 2) ? 1 : 0;
  if (melt) ideas.push("melt x" + sol.melts);

  const used = new Set();
  for (const i of sol.path) for (const id of R[i].list) { if (id & 1) used.add("not"); const p = (id & 63) >> 1; if (p === E.P0 + 5) used.add("defeat"); }
  if (bridge) used.add("water");
  if (melt) used.add("hot");                                 // HOT and MELT as a mere store of words do not count
  if (sol.transforms) used.add("transform");
  if (sol.you > 1) used.add("you");
  if (b.g.includes(word("AND")) && usesAnd(L, sol)) used.add("and");
  const met = o.need.filter(x => used.has(x)).length;

  const dead = L.dead(g), tiles = b.g.filter(Boolean).length, words = b.g.filter(isWord).length;
  const count = form + brk + bridge + melt;
  const score = 6 * Math.min(count, 8) + 4 * Math.min(temp, 3) + 2 * Math.min(brk, 2) + Math.min(sol.bridges, 3)
    + 7 * met + 4 * melt - (o.need.includes("hot") && !melt ? 15 : 0) + 3 * Math.min(sol.transforms, 2) + 0.4 * Math.min(sol.switches, 25) + 0.15 * Math.min(sol.pushes, 40)
    - 0.8 * Math.max(0, o.minPushes - sol.pushes) + 8 * dead - 1.5 * self - 0.12 * tiles - 0.45 * Math.max(0, words - 12) - 0.01 * b.w * b.h
    - 60 * Math.max(0, dead - 0.95)                         // one wrong push and all is lost: no fun
    - 0.7 * Math.max(0, Math.log2(g.count / 3000));         // few positions, many ideas: an elegant puzzle
  return { score, count, met, ideas, pushes: sol.pushes, moves: sol.moves.length, switches: sol.switches, bridges: sol.bridges,
    dead, positions: g.count, solution: sol.moves, needsMet: met === o.need.length };
}

// True if a sentence with AND is read at some point of the solution.
function usesAnd(L, sol) {
  const s = L.start.slice();
  const { w, h, n } = L;
  let r = L.rules(s);
  const check = () => {
    const at = new Int16Array(w * h).fill(-1);
    for (let i = 0; i < n; i++) if (s[n + i] >= E.WORD0 && s[n + i] !== E.GONE) at[s[i]] = s[n + i] - E.WORD0;
    for (let c = 0; c < w * h; c++) if (at[c] === E.AND) for (const [d, ok] of [[1, c % w > 0 && c % w < w - 1], [w, c >= w && c < w * (h - 1)]]) {
      if (!ok) continue;
      const p = at[c - d], q = at[c + d];
      // Between two nouns before IS, or behind the first word after IS.
      if (p >= 0 && p < E.NK && q >= 0 && q < E.NK && at[c + 2 * d] === E.IS) return true;
      if (p >= 0 && (p < E.NK || p >= E.P0) && (q === E.NOT || q >= E.P0 || q >= 0 && q < E.NK) && (at[c - 2 * d] === E.IS || at[c - 2 * d] === E.NOT)) return true;
    }
    return false;
  };
  if (check()) return true;
  for (const m of sol.moves) { r = L.step(s, E.LETTER.indexOf(m), r); if (check()) return true; }
  return false;
}

// Remove everything that is not needed, then empty border rows and columns.
function slim(R, b, best, o) {
  const until = Date.now() + 90000;
  for (let again = true; again && Date.now() < until;) {
    again = false;
    for (const i of R.sample(b.g.map((_, k) => k), b.g.length)) {
      if (!b.g[i] || Date.now() > until) continue;
      const t = { ...b, g: b.g.slice() }; t.g[i] = 0;
      const r = judge(t, o, o.cap);
      if (r && r.count >= best.count && r.met >= best.met && r.score >= best.score - 0.4) { b = t; best = r; again = true; }
    }
    for (const side of [0, 1, 2, 3]) {
      const { w, h, g } = b, keep = g.map((_, i) => [i % w > 0, i % w < w - 1, i >= w, i < w * (h - 1)][side]);
      if (g.some((c, i) => c && !keep[i]) || w < 6 || h < 5) continue;
      const t = { ...b, w: side < 2 ? w - 1 : w, h: side < 2 ? h : h - 1, g: g.filter((_, i) => keep[i]) };
      const r = judge(t, o, o.cap);
      if (r && r.count >= best.count && r.met >= best.met && r.score >= best.score - 0.4) { b = t; best = r; again = true; }
    }
  }
  return [b, best];
}

function toData(b, r) {
  const legend = {}, map = [];
  for (let y = 0; y < b.h; y++) map.push(b.g.slice(y * b.w, (y + 1) * b.w).map(c => {
    if (!c) return ".";
    if (isWord(c)) { const n = E.WORDS[c - 1 - E.WORD0], k = c - 1 - E.WORD0; legend[TOKEN[n]] = (k < E.NK ? "noun." : k < E.P0 ? "op." : "prop.") + n.toLowerCase(); return TOKEN[n]; }
    const k = E.KINDS[c - 1]; legend[GLYPH[k]] = "obj." + k; return GLYPH[k];
  }).join(" "));
  const key = crypto.createHash("sha1").update(JSON.stringify(map)).digest("hex").slice(0, 12);
  return { key, width: b.w, height: b.h, map, legend, score: +r.score.toFixed(2), ideas: r.ideas, pushes: r.pushes, moves: r.moves,
    switches: r.switches, bridges: r.bridges, dead: +r.dead.toFixed(3), positions: r.positions, solution: r.solution };
}

// --- Search ------------------------------------------------------------------------------

// Anneal from `board` until `stop`; returns the best board seen.
function anneal(R, board, result, stop, hot, cold, o, count) {
  let cur = board, now = result, top = board, best = result;
  const begin = Date.now();
  while (Date.now() < stop) {
    const t = (Date.now() - begin) / (stop - begin), heat = hot * Math.pow(cold / hot, t);
    const next = mutate(R, cur, o); count.n++;
    const r = judge(next, o, Math.min(o.cap, (hot > 3 ? 4000 : 12000) + t * o.cap));
    if (r && (r.score >= now.score || R() < Math.exp((r.score - now.score) / heat))) { cur = next; now = r; if (r.score > best.score) { top = next; best = r; } }
  }
  return [top, best];
}

function work(o) {
  const R = rng(o.seed * 7919 + o.index * 104729), end = Date.now() + o.minutes * 60000, found = [], ends = [], count = { n: 0 };
  while (Date.now() < end - 8000) {
    const begin = Date.now(), stop = Math.min(end - 4000, begin + o.run * 1000);
    // Several short tries first; only the most promising one gets the rest of the time.
    let top = null, best = null;
    for (let k = 1; k <= 5; k++) {
      const until = begin + (stop - begin) * 0.09 * k;
      let b = null, r = null;
      while (!r && Date.now() < until) { b = seedBoard(R, o); count.n++; r = judge(b, o, 6000); }
      if (!r) continue;
      [b, r] = anneal(R, b, r, until, 4, 1, o, count);
      if (!best || r.score > best.score) { top = b; best = r; }
    }
    if (!best) continue;
    [top, best] = anneal(R, top, best, stop, 2.5, 0.2, o, count);
    [top, best] = slim(R, top, best, o);
    ends.push([+best.score.toFixed(1), best.count, best.met]);
    if (best.count >= o.minIdeas && best.met >= Math.min(1, o.need.length)) { const d = toData(top, best); found.push(d); parentPort.postMessage({ find: d, tried: count.n, runs: ends.length }); }
  }
  return { tried: count.n, runs: ends.length, found, ends };
}

function main() {
  const a = {};
  for (let i = 2; i < process.argv.length; i += 2) a[process.argv[i].slice(2)] = process.argv[i + 1];
  const o = { minutes: +(a.minutes || 10), run: +(a.run || 150), seed: +(a.seed || 1), keep: +(a.keep || 30), cap: +(a.cap || 120000),
    maxPushes: +(a["max-pushes"] || 60), minIdeas: +(a["min-ideas"] || 3), minPushes: +(a["min-pushes"] || 0), need: a.need ? a.need.split(",") : [],
    size: (a.size || "7x6-10x8").split("-").map(s => s.split("x").map(Number)) };
  const name = a.out || "test", workers = +(a.workers || os.cpus().length);
  const file = path.join(__dirname, "results", name + ".json"), finds = [];
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const save = levels => fs.writeFileSync(file, JSON.stringify({ options: o, partial: true, levels }, null, 1) + "\n");
  Promise.all(Array.from({ length: workers }, (_, index) => new Promise((ok, no) => {
    const t = new Worker(__filename, { workerData: { ...o, index }, resourceLimits: { maxOldGenerationSizeMb: Math.floor(os.totalmem() / 1048576 * 0.7 / workers) } });
    // Finds arrive one by one, so a worker that dies (out of memory) loses nothing already found.
    const got = { tried: 0, runs: 0, found: [] };
    t.on("message", m => { if (m.find) { got.found.push(m.find); got.tried = m.tried; got.runs = m.runs; finds.push(m.find); save(finds); } else ok(m); });
    t.on("error", e => { console.log("worker", index, "failed:", e.message); ok(got); });
  }))).then(parts => {
    const all = new Map();
    for (const p of parts) for (const d of p.found) all.set(d.key, d);
    // Keep the best, but at most two with the same set of ideas.
    const seen = {}, levels = [];
    for (const d of [...all.values()].sort((x, y) => y.score - x.score)) {
      const sig = d.ideas.slice().sort().join("|"); seen[sig] = (seen[sig] || 0) + 1;
      if (seen[sig] <= 2 && levels.length < o.keep) levels.push(d);
    }
    const tried = parts.reduce((s, p) => s + p.tried, 0), runs = parts.reduce((s, p) => s + p.runs, 0);
    fs.writeFileSync(file, JSON.stringify({ tried, runs, options: o, levels }, null, 1) + "\n");
    console.log("runs [score, ideas, wanted ingredients]:", JSON.stringify(parts.flatMap(p => p.ends || []).sort((x, y) => y[0] - x[0])));
    console.log(`${tried} boards in ${runs} runs, kept ${levels.length} -> results/${name}.json`);
    for (const d of levels.slice(0, 8)) console.log(`\n${d.key}  score ${d.score}  pushes ${d.pushes}  dead ${Math.round(d.dead * 100)}%  positions ${d.positions}\n  ${d.ideas.join("; ")}\n  ${d.map.map(r => r.split(" ").map(t => t.padStart(2)).join(" ")).join("\n  ")}`);
  });
}

if (!isMainThread && workerData && workerData.run) parentPort.postMessage(work(workerData));   // not when another script's worker loads this file
else if (require.main === module) main();

module.exports = { judge, toData };
