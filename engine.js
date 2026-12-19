// Rule engine for word-rule grid puzzles, plus an exhaustive push-based solver.
//
// Objects stand on a grid, word tiles form sentences (left-to-right or top-to-bottom):
//   NOUN (AND NOUN)* IS [NOT] WORD (AND [NOT] WORD)*      WORD = property or noun
// Properties: YOU, WIN, STOP, PUSH, SINK, DEFEAT, HOT, MELT. NOUN IS NOUN transforms.
// Water with SINK: a thing landing in it becomes a bridge (both turn into plain floor);
// the hero is lost and the water stays. SINK on anything else removes the whole cell.
// A HOT thing removes MELT things on its cell, and may enter a cell that only MELT things STOP.
"use strict";

const KINDS = ["hero", "flower", "wall", "rock", "leaf", "fence", "bug", "tree", "water"];
const PROPS = ["you", "win", "stop", "push", "sink", "defeat", "hot", "melt"];
const NK = KINDS.length;
const HERO = 0, WATER = 8;
// Word codes: nouns 0..8, then IS AND NOT, then the properties.
const IS = NK, AND = NK + 1, NOT = NK + 2, P0 = NK + 3;
const NW = P0 + PROPS.length;
const YOU = 1, WIN = 2, STOP = 4, PUSH = 8, SINK = 16, DEFEAT = 32, HOT = 64, MELT = 128;
const WORD0 = 16;                       // object type: kind 0..8, word = WORD0 + code
const GONE = 255;
const WORDS = [...KINDS, "is", "and", "not", ...PROPS].map(s => s.toUpperCase());
const DX = [1, -1, 0, 0], DY = [0, 0, -1, 1], LETTER = "RLUD";

// Fixed pseudo-random numbers for hashing: position-sums, so equal things may swap places.
const Z1 = new Uint32Array(64 * 256), Z2 = new Uint32Array(64 * 256);
{
  let s = 0x9e3779b9;
  const next = () => { s |= 0; s = s + 0x6d2b79f5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return (t ^ t >>> 14) >>> 0; };
  for (let i = 0; i < Z1.length; i++) { Z1[i] = next(); Z2[i] = next(); }
}

const ruleId = (subj, pred, neg) => subj * 64 + pred * 2 + (neg ? 1 : 0);
const ruleText = id => `${WORDS[id >> 6]} IS ${id & 1 ? "NOT " : ""}${WORDS[(id & 63) >> 1]}`;

class Level {
  // grid: array of w*h codes; 0 = empty, 1 + kind, or 1 + WORD0 + word
  constructor(w, h, grid) {
    this.w = w; this.h = h;
    const type = [], pos = [];
    for (let i = 0; i < grid.length; i++) if (grid[i]) { type.push(grid[i] - 1); pos.push(i); }
    this.n = type.length;
    this.start = new Uint8Array(this.n * 2);       // positions, then types
    for (let i = 0; i < this.n; i++) { this.start[i] = pos[i]; this.start[this.n + i] = type[i]; }
    this.chain = new Int32Array(this.n); this.inChain = new Uint8Array(this.n);
    this.words = new Int16Array(w * h).fill(-1);
    this.ruleCache = new Map();
    this.ruleList = [];
    this.flags = new Uint8Array(w * h);
    this.count = new Uint8Array(w * h);
    this.prev = new Int32Array(w * h);
    this.open = new Int32Array(h); this.goal = new Int32Array(h); this.fill = new Int32Array(h);
    this.rowOf = Uint8Array.from({ length: w * h }, (_, i) => (i / w) | 0);
    this.movedText = false; this.bridged = false; this.melted = false; this.transformed = false;
  }

  // --- Sentences ---
  rules(s) {
    const n = this.n;
    let a = 0, b = 0;
    for (let i = 0; i < n; i++) {
      const t = s[n + i];
      if (t >= WORD0 && t !== GONE) { const k = t * 256 + s[i] & 16383; a = a + Z1[k] | 0; b = b + Z2[k] | 0; }
    }
    const key = (a >>> 0) * 2097152 + (b >>> 11);
    let r = this.ruleCache.get(key);
    if (r === undefined) {
      r = this.parse(s);
      r.index = this.ruleList.length;
      this.ruleList.push(r);
      this.ruleCache.set(key, r);
    }
    return r;
  }

  parse(s) {
    const { n, w, h, words } = this;
    words.fill(-1);
    for (let i = 0; i < n; i++) { const t = s[n + i]; if (t >= WORD0 && t !== GONE) words[s[i]] = t - WORD0; }
    const at = (x, y) => x < w && y < h ? words[y * w + x] : -1;
    const isNoun = c => c >= 0 && c < NK;
    const list = [], seen = new Set();
    for (let i = 0; i < n; i++) {
      const t = s[n + i];
      if (t < WORD0 || t >= WORD0 + NK) continue;
      for (let d = 0; d < 2; d++) {
        const dx = d ? 0 : 1, dy = d ? 1 : 0;
        let x = s[i] % w, y = (s[i] / w) | 0;
        const subjects = [t - WORD0];
        x += dx; y += dy;
        while (at(x, y) === AND && isNoun(at(x + dx, y + dy))) { subjects.push(at(x + dx, y + dy)); x += 2 * dx; y += 2 * dy; }
        if (at(x, y) !== IS) continue;
        x += dx; y += dy;
        const preds = [];
        let needAnd = false;
        for (;;) {
          let px = x, py = y, neg = false;
          if (needAnd) { if (at(px, py) !== AND) break; px += dx; py += dy; }
          while (at(px, py) === NOT) { neg = !neg; px += dx; py += dy; }
          const c = at(px, py);
          if (!(isNoun(c) || c >= P0)) break;
          preds.push([c, neg]);
          x = px + dx; y = py + dy; needAnd = true;
        }
        for (const sub of subjects) for (const [c, neg] of preds) {
          const id = ruleId(sub, c, neg);
          if (!seen.has(id)) { seen.add(id); list.push(id); }
        }
      }
    }
    const props = new Uint8Array(256), no = new Uint8Array(NK), turn = new Int8Array(NK).fill(-1), safe = new Uint8Array(NK);
    for (const id of list) {
      const sub = id >> 6, c = (id & 63) >> 1;
      if (c >= P0) { if (id & 1) no[sub] |= 1 << c - P0; else props[sub] |= 1 << c - P0; }
    }
    let all = 0, conflict = false;
    for (let k = 0; k < NK; k++) { props[k] &= ~no[k]; all |= props[k]; }
    for (const id of list) {
      const sub = id >> 6, c = (id & 63) >> 1;
      if (c >= NK || id & 1 || seen.has(id | 1)) continue;
      if (sub === c) safe[sub] = 1; else if (turn[sub] < 0) turn[sub] = c; else if (turn[sub] !== c) conflict = true;
    }
    let turns = false;
    for (let k = 0; k < NK; k++) { if (safe[k]) turn[k] = -1; if (turn[k] >= 0) turns = true; }
    for (let t = WORD0; t < WORD0 + NW; t++) props[t] = PUSH;       // word tiles always slide
    return { list, set: seen, props, turn, turns, all, conflict, index: -1 };
  }

  // --- One turn, in place ---
  canMove(s, p, i, d, depth) {
    const { n, w, h } = this, hot = p[s[n + i]] & HOT;
    const x = s[i] % w + DX[d], y = ((s[i] / w) | 0) + DY[d];
    if (depth > 64 || x < 0 || y < 0 || x >= w || y >= h) return false;
    const t = y * w + x;
    for (let j = 0; j < n; j++) if (s[j] === t && j !== i && s[n + j] !== GONE) {
      const q = p[s[n + j]];
      if (q & PUSH) { if (!this.canMove(s, p, j, d, depth + 1)) return false; } else if (q & STOP && !(hot && q & MELT)) return false;
    }
    return true;
  }

  // Everything pushed along moves exactly one cell. The chain is collected first: several
  // things on one cell must not push each other a second time.
  doMove(s, p, i, d) {
    const { n, w, chain, inChain } = this, by = DX[d] + DY[d] * w;
    let k = 1;
    chain[0] = i; inChain[i] = 1;
    for (let a = 0; a < k; a++) {
      const t = s[chain[a]] + by;
      for (let j = 0; j < n; j++) if (s[j] === t && !inChain[j] && s[n + j] !== GONE && p[s[n + j]] & PUSH) { inChain[j] = 1; chain[k++] = j; }
    }
    for (let a = 0; a < k; a++) {
      const j = chain[a];
      inChain[j] = 0; s[j] += by;
      if (s[n + j] >= WORD0) this.movedText = true;
    }
  }

  step(s, d, r0) {
    const n = this.n, r = r0 || this.rules(s), p = r.props;
    this.movedText = this.bridged = this.melted = this.transformed = false;
    let movers = [];
    for (let i = 0; i < n; i++) if (s[n + i] !== GONE && p[s[n + i]] & YOU) movers.push(i);
    for (const i of movers) if (this.canMove(s, p, i, d, 0)) this.doMove(s, p, i, d);
    const q = this.movedText ? this.rules(s) : r;
    if (q.turns) this.transform(s, q);
    if (q.all & (SINK | DEFEAT) || q.all & HOT && q.all & MELT) this.destroy(s, q);
    return q;
  }

  transform(s, r) {
    const n = this.n;
    for (let i = 0; i < n; i++) { const t = s[n + i]; if (t < NK && r.turn[t] >= 0) { s[n + i] = r.turn[t]; this.transformed = true; } }
  }

  pending(s, r) {
    if (!r.turns) return false;
    const n = this.n;
    for (let i = 0; i < n; i++) if (s[n + i] < NK && r.turn[s[n + i]] >= 0) return true;
    return false;
  }

  destroy(s, r) {
    const { n, flags, count } = this, p = r.props;
    for (let i = 0; i < n; i++) { flags[s[i]] = 0; count[s[i]] = 0; }
    for (let i = 0; i < n; i++) {
      const t = s[n + i];
      if (t >= NK) continue;
      count[s[i]]++;
      flags[s[i]] |= p[t] & (SINK | DEFEAT | HOT) | (t === WATER ? 1 : t === HERO ? 2 : 4);
    }
    for (let i = 0; i < n; i++) {
      const t = s[n + i], f = flags[s[i]];
      if (t >= NK || !(f & (SINK | DEFEAT | HOT))) continue;
      if (f & SINK && f & 1) {
        if (f & 4) { if (t !== HERO) { s[n + i] = GONE; this.bridged = true; } } else if (t === HERO) s[n + i] = GONE;
      } else if (f & SINK && count[s[i]] > 1) s[n + i] = GONE;
      else if (f & DEFEAT && p[t] & YOU) s[n + i] = GONE;
      if (f & HOT && p[t] & MELT) { s[n + i] = GONE; this.melted = true; }
    }
  }

  // "" | "won" | "lost" -> 0 | 1 | 2
  outcome(s, r) {
    const n = this.n, p = r.props;
    let any = false;
    for (let i = 0; i < n; i++) if (s[n + i] < NK && p[s[n + i]] & YOU) {
      any = true;
      if (r.all & WIN) for (let j = 0; j < n; j++) if (s[j] === s[i] && s[n + j] < NK && p[s[n + j]] & WIN) return 1;
    }
    return any ? 0 : 2;
  }

  // The only YOU thing, if walking about without pushing changes nothing; else -1.
  walker(s, r) {
    const n = this.n, p = r.props;
    let w = -1;
    for (let i = 0; i < n; i++) if (s[n + i] < NK && p[s[n + i]] & YOU) { if (w >= 0) return -1; w = i; }
    if (w < 0 || p[s[n + w]] & SINK || (p[s[n + w]] & (HOT | MELT)) === (HOT | MELT) || this.pending(s, r)) return -1;
    return w;
  }

  // Cells the walker reaches without pushing. prev[cell] = cell*4+dir it came from, -1 = not reached.
  region(s, r, wi, out) {
    const { n, w, h, flags, prev } = this, p = r.props, me = p[s[n + wi]];
    const touch = (me & HOT ? MELT : 0) | (me & MELT ? HOT : 0);       // walking there is not free
    flags.fill(0); prev.fill(-1);
    for (let i = 0; i < n; i++) if (i !== wi && s[n + i] !== GONE) {
      const q = p[s[n + i]];
      flags[s[i]] |= q & (PUSH | STOP | SINK | DEFEAT | touch) ? 1 : 0;
      if (q & PUSH || me & HOT && q & MELT) flags[s[i]] |= 2;
      if (q & WIN) flags[s[i]] |= 4;
    }
    let k = 0, win = -1;
    out[k++] = s[wi]; prev[s[wi]] = -2;
    for (let a = 0; a < k; a++) {
      const c = out[a], x = c % w, y = (c / w) | 0;
      if (flags[c] & 4 && !(flags[c] & 1) && a) { if (win < 0) win = c; continue; }
      for (let d = 0; d < 4; d++) {
        const nx = x + DX[d], ny = y + DY[d];
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const t = ny * w + nx;
        if (prev[t] !== -1 || flags[t] & 1) continue;
        prev[t] = c * 4 + d; out[k++] = t;
      }
    }
    this.regionSize = k; this.winCell = win;
    return k;
  }

  // The same area as region(), as one bit mask per row: much quicker. Returns the smallest
  // cell in it, or -1 if it contains a WIN cell.
  area(s, r, wi) {
    const { n, w, h, open, goal, fill } = this, p = r.props, all = (1 << w) - 1, me = p[s[n + wi]];
    const shut = 60 | (me & HOT ? MELT : 0) | (me & MELT ? HOT : 0);
    for (let y = 0; y < h; y++) { open[y] = all; goal[y] = 0; fill[y] = 0; }
    for (let i = 0; i < n; i++) if (i !== wi && s[n + i] !== GONE) {
      const q = p[s[n + i]];
      if (q & (shut | WIN)) {
        const y = this.rowOf[s[i]], bit = 1 << s[i] - y * w;
        if (q & shut) open[y] &= ~bit;
        if (q & WIN) goal[y] |= bit;
      }
    }
    const y0 = this.rowOf[s[wi]];
    fill[y0] = 1 << s[wi] - y0 * w; open[y0] |= fill[y0];
    let lo = y0, hi = y0;
    for (let changed = true; changed;) {
      changed = false;
      for (let k = lo; k <= hi + 1 && k < h; k++) {
        let m = fill[k] | (k ? fill[k - 1] : 0) & open[k];
        for (let o = 0; o !== m;) { o = m; m = (m | m << 1 | m >> 1) & open[k]; }
        if (m !== fill[k]) { fill[k] = m; changed = true; if (k > hi) hi = k; }
      }
      for (let k = hi; k >= lo - 1 && k >= 0; k--) {
        let m = fill[k] | (k < h - 1 ? fill[k + 1] : 0) & open[k];
        for (let o = 0; o !== m;) { o = m; m = (m | m << 1 | m >> 1) & open[k]; }
        if (m !== fill[k]) { fill[k] = m; changed = true; if (k < lo) lo = k; }
      }
    }
    // The cell he already stands on does not count: there he would have won before.
    if (r.all & WIN) for (let y = lo; y <= hi; y++) if (fill[y] & goal[y]) return -1;
    return lo * w + 31 - Math.clz32(fill[lo] & -fill[lo]);
  }

  // --- Full search. Returns null when there are more than `cap` positions. ---
  solve(cap) {
    const { n, w, h } = this, size = 2 * n;
    let room = 4096, pool = new Uint8Array(room * size);
    const parent = [-1], action = [-1], depth = [0], rule = [], state = [];     // state: 0 open, 1 won, 2 lost
    const edgeAt = [0], edges = [], how = [];                  // how: 1 = this step built a bridge, 2 = something melted
    let mask = 16383, table = new Int32Array(mask + 1).fill(-1), h1 = new Int32Array(room), h2 = new Int32Array(room);
    const out = new Int32Array(w * h), tmp = new Uint8Array(size);
    let count = 0, firstWin = -1;
    const add = (s, r) => {
      // Normal form: the walker stands on the smallest cell it can reach.
      let o = this.outcome(s, r);
      const wi = o ? -1 : this.walker(s, r);
      if (wi >= 0) {
        const m = this.area(s, r, wi);
        if (m < 0) o = 1; else s[wi] = m;
      }
      let a = 0, b = 0;
      for (let i = 0; i < n; i++) if (s[n + i] !== GONE) { const z = s[n + i] * 256 + s[i]; a = a + Z1[z] | 0; b = b + Z2[z] | 0; }
      let q = (a ^ b >>> 7) & mask;
      while (table[q] >= 0) { const e = table[q]; if (h1[e] === a && h2[e] === b) return e; q = q + 1 & mask; }
      if (count === room) {
        room *= 2;
        const np = new Uint8Array(room * size); np.set(pool); pool = np;
        const a1 = new Int32Array(room); a1.set(h1); h1 = a1;
        const a2 = new Int32Array(room); a2.set(h2); h2 = a2;
      }
      if (count * 2 > mask) {
        mask = mask * 4 + 3; table = new Int32Array(mask + 1).fill(-1);
        for (let e = 0; e < count; e++) { let z = (h1[e] ^ h2[e] >>> 7) & mask; while (table[z] >= 0) z = z + 1 & mask; table[z] = e; }
        q = (a ^ b >>> 7) & mask; while (table[q] >= 0) q = q + 1 & mask;
      }
      table[q] = count; h1[count] = a; h2[count] = b;
      pool.set(s, count * size);
      rule[count] = r.index; state[count] = o;
      return count++;
    };
    tmp.set(this.start);
    add(tmp, this.rules(tmp));
    for (let e = 0; e < count; e++) {
      if (count > cap) return null;
      if (!state[e]) {
        const r = this.ruleList[rule[e]], base = pool.slice(e * size, e * size + size);
        const push = (act) => {
          const before = count, q = this.step(tmp, act & 3, r), br = (this.bridged ? 1 : 0) | (this.melted ? 2 : 0);
          const id = add(tmp, q);
          if (id === e) return;
          if (id >= before) { parent[id] = e; action[id] = act; depth[id] = depth[e] + 1; if (state[id] === 1 && firstWin < 0) firstWin = id; }
          edges.push(id); how.push(br);
        };
        const wi = this.walker(base, r);
        if (wi < 0) {
          for (let d = 0; d < 4; d++) { tmp.set(base); push(d); }
        } else {
          const k = this.region(base, r, wi, out), cells = out.slice(0, k), todo = [];
          for (let i = 0; i < k; i++) {
            const x = cells[i] % w, y = (cells[i] / w) | 0;
            for (let d = 0; d < 4; d++) {
              const nx = x + DX[d], ny = y + DY[d];
              if (nx >= 0 && ny >= 0 && nx < w && ny < h && this.flags[ny * w + nx] & 2) todo.push((cells[i] + 1) * 4 + d);
            }
          }
          for (const act of todo) {
            base[wi] = (act >> 2) - 1;
            if (!this.canMove(base, r.props, wi, act & 3, 0)) continue;      // a blocked push changes nothing
            tmp.set(base); push(act);
          }
        }
      }
      edgeAt[e + 1] = edges.length;
    }
    return { count, firstWin, parent, action, depth, rule, state, edgeAt, edges, how };
  }

  // Can the puzzle still be won if some positions / steps are forbidden?
  // noStep: 1 = without building a bridge, 2 = without melting anything.
  winnable(g, ruleBad, noStep) {
    if (ruleBad && ruleBad[g.rule[0]]) return false;
    const seen = new Uint8Array(g.count), todo = [0];
    seen[0] = 1;
    while (todo.length) {
      const e = todo.pop();
      if (g.state[e] === 1) return true;
      for (let k = g.edgeAt[e]; k < g.edgeAt[e + 1]; k++) {
        const t = g.edges[k];
        if (seen[t] || ruleBad && ruleBad[g.rule[t]] || noStep & g.how[k]) continue;
        seen[t] = 1; todo.push(t);
      }
    }
    return false;
  }

  dead(g) {
    const back = new Int32Array(g.count + 1), seen = new Uint8Array(g.count);
    for (const t of g.edges) back[t + 1]++;
    for (let i = 0; i < g.count; i++) back[i + 1] += back[i];
    const fill = back.slice(), from = new Int32Array(g.edges.length);
    for (let e = 0; e < g.count; e++) for (let k = g.edgeAt[e]; k < g.edgeAt[e + 1]; k++) from[fill[g.edges[k]]++] = e;
    const todo = [];
    for (let e = 0; e < g.count; e++) if (g.state[e] === 1) { seen[e] = 1; todo.push(e); }
    while (todo.length) { const t = todo.pop(); for (let k = back[t]; k < back[t + 1]; k++) if (!seen[from[k]]) { seen[from[k]] = 1; todo.push(from[k]); } }
    let open = 0, lostOnes = 0;
    for (let e = 0; e < g.count; e++) if (!g.state[e]) { open++; if (!seen[e]) lostOnes++; }
    return open ? lostOnes / open : 0;
  }

  // The shortest solution as real moves, plus what happened on the way.
  replay(g) {
    const acts = [];
    for (let e = g.firstWin; g.parent[e] >= 0; e = g.parent[e]) acts.push(g.action[e]);
    acts.reverse();
    const s = this.start.slice(), out = new Int32Array(this.w * this.h);
    let r = this.rules(s), moves = "", bridges = 0, melts = 0, transforms = 0, switches = 0, last = -1;
    const path = [r.index], you = new Set(), log = [];
    const walk = cell => {
      const wi = this.walker(s, r); this.region(s, r, wi, out);
      let way = "";
      for (let c = cell; this.prev[c] >= 0; c = this.prev[c] >> 2) way = LETTER[this.prev[c] & 3] + way;
      for (const m of way) r = this.step(s, LETTER.indexOf(m), r);
      moves += way;
    };
    const kinds = () => { for (let i = 0; i < this.n; i++) { const t = s[this.n + i]; if (t < NK && r.props[t] & YOU) you.add(t); } };
    kinds();
    for (const a of acts) {
      if (a >= 4) walk((a >> 2) - 1);
      const before = s.slice();
      r = this.step(s, a & 3, r); moves += LETTER[a & 3];
      if (this.bridged) bridges++;
      if (this.melted) melts++;
      if (this.transformed) transforms++;
      let hit = -1;
      for (let i = 0; i < this.n; i++) if (s[i] !== before[i] && !(before[this.n + i] < NK && this.ruleList[path[path.length - 1]].props[before[this.n + i]] & YOU)) { hit = i; break; }
      const tag = hit * 4 + (a & 3);
      if (tag !== last) switches++;
      last = tag;
      path.push(r.index); kinds();
    }
    if (this.outcome(s, r) !== 1) {
      const wi = this.walker(s, r);
      if (wi >= 0) { this.region(s, r, wi, out); if (this.winCell >= 0) walk(this.winCell); }
    }
    return { ok: this.outcome(s, r) === 1, moves, path, bridges, melts, transforms, switches, you: you.size, pushes: acts.length };
  }
}

module.exports = { Level, KINDS, PROPS, WORDS, WORD0, NK, NW, IS, AND, NOT, P0, HERO, WATER, GONE, LETTER, ruleText };
