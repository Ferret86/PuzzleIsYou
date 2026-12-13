"""Builds word-rule puzzles at random, solves them and keeps the best.

Every candidate starts from a "recipe" (an idea such as "build X IS WIN" or
"become another object"), gets random walls and extra word tiles, and is then
solved by engine.analyse. Good candidates are slimmed down: every tile or wall
that the puzzle does not need is removed again, so the result stays tidy.

Usage:
  python generate.py --minutes 10 --out test --seed 1
  python generate.py --minutes 30 --out hard --size 8x7-10x8 --min-pushes 10 --min-dead 0.4

Options:
  --minutes M        how long to search (default 10)
  --workers N        processes (default: all cores)
  --seed S           base random seed
  --out NAME         results/NAME.json
  --size AxB-CxD     smallest and largest grid (default 6x5-9x8)
  --min-pushes N     shortest solution must need at least N pushes (default 5)
  --max-pushes N     ... and at most N (default 40)
  --min-dead F       share of positions with no way back to a win, 0..1 (default 0.1)
  --keep N           how many puzzles to keep (default 30)
  --cap N            search cap per candidate (default 20000 positions)
"""
import argparse
import hashlib
import json
import multiprocessing as mp
import os
import random
import time
from pathlib import Path

import engine

HERE = Path(__file__).resolve().parent

# Map tokens: two letters for words, one character for objects.
WORD_TOKEN = {"HERO": "HE", "FLOWER": "FL", "WALL": "WA", "ROCK": "RO", "LEAF": "LE",
              "FENCE": "FE", "BUG": "BU", "TREE": "TR", "IS": "IS",
              "YOU": "YO", "WIN": "WI", "STOP": "ST", "PUSH": "PU"}
OBJ_TOKEN = {"hero": "H", "flower": "F", "wall": "#", "rock": "R", "leaf": "L",
             "fence": "K", "bug": "B", "tree": "T"}
THINGS = ["flower", "rock", "leaf", "fence", "bug", "tree"]   # kinds besides hero and wall
PROPS = ["YOU", "WIN", "STOP", "PUSH"]


def noun(kind):
    return kind.upper()


# --- Building a candidate ------------------------------------------------------------

class Board:
    def __init__(self, rng, w, h):
        self.rng, self.w, self.h = rng, w, h
        self.cells = {}        # (x, y) -> list of (kind, word); kind "text" for words
        self.locked = set()    # header cells: never removed when slimming

    def free(self, c):
        return c not in self.cells

    def put(self, c, kind, word="", locked=False):
        self.cells.setdefault(c, []).append((kind, word))
        if locked:
            self.locked.add(c)

    def header(self, words):
        """A 3-word sentence in a free corner, along the top or bottom edge.
        Corner sentences cannot be pushed any more: they are fixed rules.
        Further headers stack below/above in the same corner column."""
        corners = [(0, 1), (self.w - 3, 1), (0, -1), (self.w - 3, -1)]
        self.rng.shuffle(corners)
        for x0, down in corners:
            y = 0 if down == 1 else self.h - 1
            for _ in range(3):
                row = [(x0 + i, y) for i in range(3)]
                if all(self.free(c) for c in row):
                    # A stacked row is only fixed if the row before it is a header.
                    prev = [(x0 + i, y - down) for i in range(3)]
                    if y in (0, self.h - 1) or all(c in self.locked for c in prev):
                        for c, word in zip(row, words):
                            self.put(c, "text", word, locked=True)
                        return True
                y += down
        return False

    def inner(self):
        """Random free cell away from the edges (tiles on edges tend to get stuck)."""
        for _ in range(200):
            c = (self.rng.randrange(1, self.w - 1), self.rng.randrange(1, self.h - 1))
            if self.free(c):
                return c
        return None

    def anywhere(self):
        for _ in range(200):
            c = (self.rng.randrange(self.w), self.rng.randrange(self.h))
            if self.free(c):
                return c
        return None

    def walls(self, count):
        for _ in range(count):
            horizontal = self.rng.random() < 0.5
            length = self.rng.randint(2, max(2, (self.w if horizontal else self.h) - 2))
            x = self.rng.randrange(self.w)
            y = self.rng.randrange(self.h)
            for i in range(length):
                c = (x + i, y) if horizontal else (x, y + i)
                if 0 <= c[0] < self.w and 0 <= c[1] < self.h and self.free(c):
                    self.put(c, "wall")

    def to_level(self):
        rows = []
        legend = {}
        for y in range(self.h):
            row = []
            for x in range(self.w):
                stack = self.cells.get((x, y))
                if not stack:
                    row.append(".")
                    continue
                kind, word = stack[0]
                if kind == "text":
                    tok = WORD_TOKEN[word]
                    cat = "op" if word == "IS" else "prop" if word in PROPS else "noun"
                    legend[tok] = f"{cat}.{word.lower()}"
                else:
                    tok = OBJ_TOKEN[kind]
                    legend[tok] = f"obj.{kind}"
                row.append(tok)
            rows.append(" ".join(row))
        return {"width": self.w, "height": self.h, "map": rows, "legend": legend}


def build(rng, size):
    (wmin, hmin), (wmax, hmax) = size
    b = Board(rng, rng.randint(wmin, wmax), rng.randint(hmin, hmax))
    things = rng.sample(THINGS, 3)
    a, c, d = things
    b.header(["HERO", "IS", "YOU"])
    use_walls = rng.random() < 0.8
    if use_walls:
        b.header(["WALL", "IS", "STOP"])
    loose = []
    objects = [("hero", 1)]
    recipe = rng.choice(["make_win", "become", "transfer", "transform_win", "push_prop", "mixed"])
    if recipe == "make_win":          # assemble A IS WIN
        loose += [noun(a), "IS", "WIN"]
        objects += [(a, rng.randint(1, 2))]
    elif recipe == "become":          # fixed A IS WIN; turn C into A
        b.header([noun(a), "IS", "WIN"])
        loose += [noun(c), "IS", noun(a)]
        objects += [(a, 1), (c, rng.randint(1, 2))]
    elif recipe == "transfer":        # fixed A IS WIN, hero cannot get there; make C YOU
        b.header([noun(a), "IS", "WIN"])
        loose += [noun(c), "IS", "YOU"]
        objects += [(a, 1), (c, 1)]
    elif recipe == "transform_win":   # fixed C IS WIN, turn the hero's own target A into C
        b.header([noun(c), "IS", "WIN"])
        loose += [noun(a), "IS", noun(c)]
        objects += [(a, rng.randint(1, 3))]
    elif recipe == "push_prop":       # fixed A IS STOP in the way; need A IS PUSH, then C IS WIN
        b.header([noun(a), "IS", "STOP"])
        loose += [noun(a), "IS", "PUSH", noun(c), "IS", "WIN"]
        objects += [(a, rng.randint(2, 4)), (c, 1)]
    else:                             # a free mix of words
        loose += [rng.choice([noun(a), noun(c), noun(d), "HERO"]) for _ in range(2)]
        loose += ["IS"] * rng.randint(1, 2)
        loose += rng.sample(["WIN", "YOU", "PUSH", "STOP", noun(a)], 2)
        objects += [(a, 1), (c, 1), (d, rng.randint(0, 1))]
    # Distractors: a spare word now and then.
    if rng.random() < 0.4:
        loose.append(rng.choice([noun(d), "IS", "PUSH", "STOP", "YOU", noun(a)]))
    if use_walls:
        b.walls(rng.randint(1, 4))
    for word in loose:
        c = b.inner()
        if c is None:
            return None
        b.put(c, "text", word)
    for kind, n in objects:
        for _ in range(n):
            c = b.anywhere()
            if c is None:
                return None
            b.put(c, kind)
    return b, recipe


# --- Judging ---------------------------------------------------------------------------

def judge(data, opts, cap):
    level = engine.from_data(data)
    if engine.outcome(level["objs"]) != "":
        return None
    r = engine.analyse(level, cap, solve_cap=cap)
    if r["solution"] is None or r["capped"]:
        return None
    if not (opts.min_pushes <= r["pushes"] <= opts.max_pushes):
        return None
    if r["dead"] < opts.min_dead:
        return None
    changes = engine.rule_changes(level, r["solution"])
    if changes == 0:
        return None
    # More pushes, more traps and more rule changes make a richer puzzle;
    # every tile on the board costs a little, so tidy puzzles win ties.
    tiles = len(level["objs"])
    score = r["pushes"] + 14.0 * r["dead"] + 3.0 * min(changes, 5) + 0.5 * r["rules"] - 0.25 * tiles
    return {"score": round(score, 2), "pushes": r["pushes"], "moves": len(r["solution"]),
            "dead": round(r["dead"], 3), "rules": r["rules"], "rule_changes": changes,
            "states": r["states"], "solution": r["solution"]}


def slim(board, data, result, opts, cap, deadline):
    """Remove every wall, word or object the puzzle does not need."""
    improved = True
    while improved and time.time() < deadline:
        improved = False
        cells = [c for c in board.cells if c not in board.locked]
        board.rng.shuffle(cells)
        for c in cells:
            if time.time() >= deadline:
                break
            saved = board.cells.pop(c)
            trial = board.to_level()
            r = judge(trial, opts, cap)
            if r and r["score"] >= result["score"] - 0.5:
                data, result, improved = trial, r, True
                break
            board.cells[c] = saved
    return data, result


def worker(args):
    index, opts = args
    rng = random.Random(opts.seed * 1000 + index)
    deadline = time.time() + opts.minutes * 60
    best = {}
    tried = 0
    errors = 0
    while time.time() < deadline:
        tried += 1
        try:
            built = build(rng, opts.size)
            if built is None:
                continue
            board, recipe = built
            data = board.to_level()
            quick = judge(data, opts, opts.cap // 4)
            if quick is None:
                continue
            data, result = slim(board, data, quick, opts, opts.cap, deadline)
        except Exception as e:   # one odd board must never cost the whole run
            errors += 1
            if errors <= 3:
                print(f"worker {index}: skipped a board ({type(e).__name__}: {e})", flush=True)
            continue
        key = hashlib.sha1(json.dumps(data["map"]).encode()).hexdigest()[:12]
        data.update({"key": key, "recipe": recipe, **result})
        best[key] = data
        if len(best) > opts.keep * 2:
            for k in sorted(best, key=lambda k: best[k]["score"])[: len(best) - opts.keep]:
                del best[k]
    return list(best.values()), tried


def parse_size(s):
    lo, hi = s.split("-")
    return tuple(map(int, lo.split("x"))), tuple(map(int, hi.split("x")))


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--minutes", type=float, default=10)
    p.add_argument("--workers", type=int, default=os.cpu_count() or 2)
    p.add_argument("--seed", type=int, default=1)
    p.add_argument("--out", default="test")
    p.add_argument("--size", type=parse_size, default=parse_size("6x5-9x8"))
    p.add_argument("--min-pushes", type=int, default=5)
    p.add_argument("--max-pushes", type=int, default=40)
    p.add_argument("--min-dead", type=float, default=0.1)
    p.add_argument("--keep", type=int, default=30)
    p.add_argument("--cap", type=int, default=20_000)
    opts = p.parse_args()
    with mp.Pool(opts.workers) as pool:
        parts = pool.map(worker, [(i, opts) for i in range(opts.workers)])
    found = {}
    for levels, _ in parts:
        for data in levels:
            found[data["key"]] = data
    tried = sum(t for _, t in parts)
    best = sorted(found.values(), key=lambda d: -d["score"])[: opts.keep]
    out = HERE / "results" / f"{opts.out}.json"
    out.parent.mkdir(exist_ok=True)
    out.write_text(json.dumps({"tried": tried, "options": {k: str(v) for k, v in vars(opts).items()},
                               "levels": best}, indent=1) + "\n", encoding="utf-8")
    print(f"{tried} candidates, kept {len(best)} -> {out}")
    for d in best[:10]:
        print(f"  {d['key']} {d['recipe']:13} score {d['score']:5}  pushes {d['pushes']:2}  "
              f"dead {d['dead'] * 100:3.0f}%  changes {d['rule_changes']}")


if __name__ == "__main__":
    main()
