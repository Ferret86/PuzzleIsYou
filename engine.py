"""Rule engine for word-rule grid puzzles, plus a push-based solver.

Objects stand on a grid. Word tiles form sentences read left-to-right or
top-to-bottom: NOUN IS PROPERTY gives every object of that kind the property,
NOUN IS NOUN turns them into the other kind (the first such rule wins,
X IS X protects). Properties: YOU (moves with the arrow keys), WIN (a YOU
object on a WIN object wins), STOP (blocks), PUSH (gets pushed). Word tiles are
always pushable. With nothing YOU the puzzle is lost.

Level files (JSON): {"width", "height", "map": [rows of space-separated tokens],
"legend": {token: "obj.kind" | "noun.kind" | "op.is" | "prop.you" ...}}.
"""
import json
from collections import deque

NOUNS = {"HERO": "hero", "FLOWER": "flower", "WALL": "wall", "ROCK": "rock",
         "LEAF": "leaf", "FENCE": "fence", "BUG": "bug", "TREE": "tree"}
OPERATORS = {"IS"}
PROPERTIES = {"YOU", "WIN", "STOP", "PUSH"}
DIRS = {"R": (1, 0), "L": (-1, 0), "U": (0, -1), "D": (0, 1)}
MAX_STATES = 50_000    # full exploration cap; beyond it only the solution is searched
SOLVE_CAP = 1_500_000


def from_data(data):
    legend = data["legend"]
    objs = []
    rows = data["map"]
    for y, row in enumerate(rows):
        for x, tok in enumerate(row.split()):
            if tok == ".":
                continue
            cat, name = legend[tok].split(".")
            if cat == "obj":
                objs.append((name, "", x, y))
            else:
                objs.append(("text", name.upper(), x, y))
    width = data.get("width") or max(len(r.split()) for r in rows)
    return {"w": width, "h": len(rows), "objs": tuple(objs)}


def rules_of(objs):
    grid = {}
    for o in objs:
        if o[0] == "text":
            grid.setdefault((o[2], o[3]), []).append(o)
    rules = []
    for o in objs:
        if o[0] != "text" or o[1] not in NOUNS:
            continue
        for dx, dy in ((1, 0), (0, 1)):
            for op in grid.get((o[2] + dx, o[3] + dy), []):
                if op[1] not in OPERATORS:
                    continue
                for pred in grid.get((o[2] + 2 * dx, o[3] + 2 * dy), []):
                    if pred[1] in PROPERTIES or pred[1] in NOUNS:
                        rules.append((o[1], pred[1]))
    return rules


def props_of(rules):
    """kind -> set of properties"""
    out = {}
    for subj, pred in rules:
        if pred in PROPERTIES:
            out.setdefault(NOUNS[subj], set()).add(pred)
    return out


def step(level, objs, d):
    w, h = level["w"], level["h"]
    objs = [list(o) for o in objs]
    rules = rules_of(objs)
    props = props_of(rules)

    def has(o, p):
        return p in props.get(o[0], ())

    def pushable(o):
        return o[0] == "text" or has(o, "PUSH")

    grid = {}
    for o in objs:
        grid.setdefault((o[2], o[3]), []).append(o)

    def can_move(o, depth):
        if depth > 64:
            return False
        tx, ty = o[2] + d[0], o[3] + d[1]
        if not (0 <= tx < w and 0 <= ty < h):
            return False
        for other in grid.get((tx, ty), ()):
            if other is o:
                continue
            if pushable(other):
                if not can_move(other, depth + 1):
                    return False
            elif has(other, "STOP"):
                return False
        return True

    def do_move(o, depth):
        if depth > 64:
            return
        tx, ty = o[2] + d[0], o[3] + d[1]
        for other in list(grid.get((tx, ty), ())):
            if other is not o and pushable(other):
                do_move(other, depth + 1)
        grid[(o[2], o[3])].remove(o)
        o[2], o[3] = tx, ty
        grid.setdefault((tx, ty), []).append(o)

    movers = [o for o in objs if has(o, "YOU")]
    for o in movers:
        if can_move(o, 0):
            do_move(o, 0)

    _transform(objs)
    return tuple(tuple(o) for o in objs)


def _transform(objs):
    """Applies NOUN IS NOUN rules in place (once, like the game); True if anything changed."""
    protected, changes = set(), {}
    for subj, pred in rules_of(objs):
        if pred not in NOUNS:
            continue
        if subj == pred:
            protected.add(NOUNS[subj])
        elif NOUNS[subj] not in changes:
            changes[NOUNS[subj]] = NOUNS[pred]
    changed = False
    for o in objs:
        if o[0] != "text" and o[0] not in protected and o[0] in changes:
            o[0] = changes[o[0]]
            changed = True
    return changed


def pending(objs):
    """True if the next step would transform something even without moving: a
    NOUN IS NOUN sentence that was already complete at the start, or a chain like
    A IS B + B IS C. Then walking is not free, so the search counts every move."""
    return _transform([list(o) for o in objs])


def outcome(objs):
    props = props_of(rules_of(objs))
    you = {(o[2], o[3]) for o in objs if "YOU" in props.get(o[0], ())}
    if not you:
        return "lost"
    for o in objs:
        if "WIN" in props.get(o[0], ()) and (o[2], o[3]) in you:
            return "won"
    return ""


# --- Search ------------------------------------------------------------------------
# While exactly one thing is YOU, walking around without pushing changes nothing,
# so the search only counts pushes (like a Sokoban solver): every position stands
# for "the walker anywhere in this region". With several YOU things every single
# move counts. Solutions are replayed into a real move list afterwards.

def _blocked_for_walk(objs, props, walker, win_blocks):
    cells = set()
    for i, o in enumerate(objs):
        if i == walker:
            continue
        p = props.get(o[0], ())
        if o[0] == "text" or "PUSH" in p or "STOP" in p or (win_blocks and "WIN" in p):
            cells.add((o[2], o[3]))
    return cells


def _region(level, objs, props, walker):
    """Cells the walker reaches without pushing: {cell: path}. Stops at WIN cells."""
    blocked = _blocked_for_walk(objs, props, walker, False)
    wins = {(o[2], o[3]) for o in objs if "WIN" in props.get(o[0], ())}
    start = (objs[walker][2], objs[walker][3])
    paths = {start: ""}
    todo = deque([start])
    while todo:
        c = todo.popleft()
        if c in wins and c != start:
            continue
        for m, (dx, dy) in DIRS.items():
            n = (c[0] + dx, c[1] + dy)
            if n in paths or n in blocked or not (0 <= n[0] < level["w"] and 0 <= n[1] < level["h"]):
                continue
            paths[n] = paths[c] + m
            todo.append(n)
    return paths, wins


def _you_index(objs, props):
    yous = [i for i, o in enumerate(objs) if "YOU" in props.get(o[0], ())]
    return yous[0] if len(yous) == 1 else None


def _normal(level, objs):
    props = props_of(rules_of(objs))
    w = _you_index(objs, props)
    if w is None or pending(objs):
        return objs
    paths, _ = _region(level, objs, props, w)
    cx, cy = min(paths, key=lambda c: (c[1], c[0]))
    o = objs[w]
    return objs[:w] + ((o[0], o[1], cx, cy),) + objs[w + 1:]


def _place(objs, w, cell):
    o = objs[w]
    return objs[:w] + ((o[0], o[1], cell[0], cell[1]),) + objs[w + 1:]


def successors(level, objs):
    """[(action, next_state, result)]; action is (cell, dir) or (None, dir)."""
    props = props_of(rules_of(objs))
    w = _you_index(objs, props)
    out = []
    if w is None or pending(objs):
        for m, d in DIRS.items():
            n = step(level, objs, d)
            if n != objs:
                out.append(((None, m), _normal(level, n), outcome(n)))
        return out
    paths, wins = _region(level, objs, props, w)
    for cell in paths:
        if cell in wins:
            return [((cell, ""), objs, "won")]
    pushable = {(o[2], o[3]) for i, o in enumerate(objs)
                if i != w and (o[0] == "text" or "PUSH" in props.get(o[0], ()))}
    for cell in paths:
        here = _place(objs, w, cell)
        for m, (dx, dy) in DIRS.items():
            if (cell[0] + dx, cell[1] + dy) not in pushable:
                continue
            n = step(level, here, (dx, dy))
            if n != here:
                out.append(((cell, m), _normal(level, n), outcome(n)))
    return out


def replay(level, actions):
    """Turns search actions into a real move list."""
    s = level["objs"]
    moves = ""
    for cell, m in actions:
        if cell is not None:
            props = props_of(rules_of(s))
            w = _you_index(s, props)
            paths, _ = _region(level, s, props, w)
            walk = paths[cell]
            for c in walk:
                s = step(level, s, DIRS[c])
            moves += walk
        if m:
            s = step(level, s, DIRS[m])
            moves += m
    assert outcome(s) == "won", "replay did not win"
    return moves


def analyse(level, cap=None, solve_cap=None):
    cap = cap or MAX_STATES
    solve_cap = solve_cap or SOLVE_CAP
    start = _normal(level, level["objs"])
    parent = {start: None}
    edges = {}
    queue = deque([start])
    solution = None
    won_states = set()
    rule_sets = set()
    capped = False
    while queue:
        s = queue.popleft()
        rule_sets.add(frozenset(rules_of(s)))
        succ = []
        for action, n, res in successors(level, s):
            key = ("WON", s, action) if res == "won" else n
            if key not in parent:
                parent[key] = (s, action)
                if res == "won":
                    won_states.add(key)
                    if solution is None:
                        solution = _actions(parent, key)
                elif res == "":
                    queue.append(n)
            succ.append(key)
        edges[s] = succ
        if len(parent) > cap:
            capped = True
            if solution is not None:
                break
            if len(parent) > solve_cap:
                break
    moves = replay(level, solution) if solution is not None else None
    pushes = len(solution) if solution is not None else None
    if capped:
        return {"solution": moves, "pushes": pushes, "states": len(parent), "capped": True, "dead": None, "rules": len(rule_sets)}
    back = {}
    for s, succ in edges.items():
        for n in succ:
            back.setdefault(n, []).append(s)
    alive = set(won_states)
    todo = list(won_states)
    while todo:
        n = todo.pop()
        for s in back.get(n, ()):
            if s not in alive:
                alive.add(s)
                todo.append(s)
    playable = [s for s in edges]
    dead = sum(1 for s in playable if s not in alive) / max(1, len(playable))
    return {"solution": moves, "pushes": pushes, "states": len(parent), "capped": False,
            "dead": dead, "rules": len(rule_sets)}


def _actions(parent, n):
    out = []
    while parent[n] is not None:
        n, a = parent[n]
        out.append(a)
    return list(reversed(out))


def _path(parent, n):
    moves = []
    while parent[n] is not None:
        n, m = parent[n]
        moves.append(m)
    return "".join(reversed(moves))


GLYPH = {"hero": "H", "flower": "F", "wall": "#", "rock": "R", "leaf": "L",
         "fence": "K", "bug": "B", "tree": "T"}


def show(level, objs=None):
    """ASCII picture of a position."""
    cells = {}
    for o in objs or level["objs"]:
        t = o[1][:2] if o[0] == "text" else GLYPH.get(o[0], "?")
        cells.setdefault((o[2], o[3]), []).append(t)
    return "\n".join(" ".join(f"{'/'.join(cells.get((x, y), ['.'])):>2}" for x in range(level["w"]))
                     for y in range(level["h"]))


def rule_changes(level, moves):
    """How often the set of rules changes while playing `moves`."""
    s = level["objs"]
    before = frozenset(rules_of(s))
    n = 0
    for m in moves:
        s = step(level, s, DIRS[m])
        now = frozenset(rules_of(s))
        if now != before:
            n += 1
            before = now
    return n


def load(path):
    data = json.loads(open(path, encoding="utf-8").read())
    return data, from_data(data)
