// Judges stored puzzles again after a change of the rules or the score, and rewrites results/*.json.
//   node recheck.js results/water_r3.json ...
"use strict";
const fs = require("fs"), E = require("./engine.js"), { judge, toData } = require("./generate.js");
for (const file of process.argv.slice(2)) {
  const data = JSON.parse(fs.readFileSync(file, "utf8")), keep = [];
  let gone = 0, changed = 0;
  for (const d of data.levels) {
    const g = d.map.flatMap(r => r.split(" ").map(t => {
      if (t === ".") return 0;
      const [kind, name] = d.legend[t].split(".");
      return kind === "obj" ? 1 + E.KINDS.indexOf(name) : 1 + E.WORD0 + E.WORDS.indexOf(name.toUpperCase());
    }));
    const b = { w: d.width, h: d.height, g }, r = judge(b, data.options, 400000);
    if (!r || r.count < data.options.minIdeas) { gone++; continue; }
    const n = toData(b, r);
    if (n.solution !== d.solution) changed++;
    keep.push(n);
  }
  data.levels = keep.sort((x, y) => y.score - x.score);
  fs.writeFileSync(file, JSON.stringify(data, null, 1) + "\n");
  console.log(`${file}: ${keep.length} kept, ${changed} with another solution, ${gone} dropped`);
}
