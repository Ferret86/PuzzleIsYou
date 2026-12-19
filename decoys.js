// Adds false trails to finished puzzles: spare words and things that form tempting sentences
// but open no shortcut. Every necessary idea must stay necessary and the solution may not get shorter.
//   node decoys.js jobs-file.json out.json [minutes]      jobs: [{ key, words, things, ops }]
"use strict";
const fs = require("fs"), path = require("path"), os = require("os");
const { Worker, isMainThread, parentPort, workerData } = require("worker_threads");
const E = require("./engine.js"), { judge, toData } = require("./generate.js");
const CAP = 350000;

function read(d) {
  const g = d.map.flatMap(r => r.split(" ").map(t => {
    if (t === ".") return 0;
    const [kind, name] = d.legend[t].split(".");
    return kind === "obj" ? 1 + E.KINDS.indexOf(name) : 1 + E.WORD0 + E.WORDS.indexOf(name.toUpperCase());
  }));
  return { w: d.width, h: d.height, g };
}

function reachable(b) {                    // every sentence that can be formed at all
  const L = new E.Level(b.w, b.h, b.g), g = L.solve(CAP);
  if (!g || g.firstWin <= 0) return null;
  const all = new Set();
  for (const r of L.ruleList) for (const id of r.list) all.add(id);
  return { all, sol: L.replay(g), count: g.count };
}

function work({ job, d, need, until }) {
  const o = { need, cap: CAP, maxPushes: 80, minPushes: 0 }, base = read(d), r0 = judge(base, o, CAP), a0 = reachable(base);
  const kinds = [...new Set(base.g.filter(c => c && c <= E.NK).map(c => c - 1))];
  const nouns = [...new Set([...kinds, ...base.g.filter(c => c > E.WORD0 && c - 1 - E.WORD0 < E.NK).map(c => c - 1 - E.WORD0)])];
  const pool = [...nouns, ...nouns, E.IS, E.IS, E.P0 + 1, E.P0 + 1, E.P0, E.P0 + 3, E.P0 + 3, E.P0 + 2, ...(job.ops || []).map(x => E.WORDS.indexOf(x))];
  const pick = a => a[Math.floor(Math.random() * a.length)];
  const startRules = x => { const L = new E.Level(x.w, x.h, x.g); return L.rules(L.start).list.slice().sort((p, q) => p - q).join(); };
  const rules0 = startRules(base), best = [];
  let tried = 0;
  while (Date.now() < until) {
    const b = { ...base, g: base.g.slice() }, added = [];
    for (let i = 0; i < job.words + job.things; i++) {
      const empty = b.g.map((c, k) => c ? -1 : k).filter(k => k >= 0);
      const k = pick(empty), code = i < job.words ? 1 + E.WORD0 + pick(pool) : 1 + pick(kinds.filter(x => x !== E.HERO));
      b.g[k] = code; added.push([k, code]);
    }
    tried++;
    if (startRules(b) !== rules0) continue;      // the page must not begin with another sentence
    const a = reachable(b);
    if (!a || !a.sol.ok || a.sol.pushes < r0.pushes || a.sol.pushes > r0.pushes + 8) continue;
    const fresh = [...a.all].filter(id => !a0.all.has(id) && (id >> 6) !== ((id & 63) >> 1));
    const words = added.filter(([, c]) => c > E.WORD0).map(([, c]) => c - 1 - E.WORD0);
    if (!words.every(c => c >= E.NK && c < E.P0 || fresh.some(id => id >> 6 === c || (id & 63) >> 1 === c) || words.length > 1 && fresh.length)) continue;
    if (!fresh.length) continue;
    const r = judge(b, o, CAP);
    if (!r || r.dead > 0.975 || !r0.ideas.every(i => r.ideas.some(j => j.replace(/ \(.*| x\d/, "") === i.replace(/ \(.*| x\d/, "")))) continue;
    // WIN and YOU sentences tempt most, then PUSH; changing things into each other comes next.
    const on = new Set(b.g.filter(c => c && c <= E.NK).map(c => c - 1));
    const tempt = fresh.reduce((s, id) => { const p = (id & 63) >> 1; return s + (id & 1 || !on.has(id >> 6) ? 0.3 : p === E.P0 || p === E.P0 + 1 ? 3 : p === E.P0 + 3 ? 2 : p < E.NK ? 1.2 : 1); }, 0);
    const score = Math.min(tempt, 16) + 0.5 * (r.pushes - r0.pushes) + r.count - r0.count - 8 * Math.max(0, r.dead - 0.95);
    best.push({ value: +score.toFixed(2), fresh: fresh.map(E.ruleText), added: added.map(([k, c]) => [k % b.w, (k / b.w) | 0, c > E.WORD0 ? E.WORDS[c - 1 - E.WORD0] : E.KINDS[c - 1]]), data: toData(b, r) });
    best.sort((x, y) => y.value - x.value); best.length = Math.min(best.length, 6);
  }
  return { key: job.key, tried, base: { pushes: r0.pushes, ideas: r0.ideas }, best };
}

if (isMainThread) {
  const [jobsFile, out, minutes] = process.argv.slice(2), jobs = JSON.parse(fs.readFileSync(jobsFile, "utf8")), all = {};
  for (const f of fs.readdirSync(path.join(__dirname, "results"))) if (f.endsWith(".json")) {
    const r = JSON.parse(fs.readFileSync(path.join(__dirname, "results", f), "utf8"));
    for (const d of r.levels) all[d.key] = { d, need: r.options && r.options.need || [] };
  }
  const until = Date.now() + (+minutes || 5) * 60000;
  Promise.all(jobs.map(job => new Promise(ok => {
    const t = new Worker(__filename, { workerData: { job, ...all[job.key], until } });
    t.on("message", ok); t.on("error", e => { console.log(job.key, e.message); ok({ key: job.key, best: [] }); });
  }))).then(list => fs.writeFileSync(out, JSON.stringify(list, null, 1)));
} else parentPort.postMessage(work(workerData));
