"""Physical checks for the 3D guide: part hit boxes, hidden holes, and wire routes that keep clear of every part."""
import heapq, math
from collections import defaultdict

WR = 0.62                      # drawn wire radius, mm
CLEAR = WR + 0.12
SOFT = ("res", "diode")        # low parts a wire may pass above; everything else is gone round


def shapes(p, xy):
    """Hit boxes of a part, top view: ('box', x0, z0, x1, z1) or ('cap', x1, z1, x2, z2, r). Same sizes as scene.js."""
    H = [xy(q["hole"]) for q in p["pins"]]
    xs, zs = [h[0] for h in H], [h[1] for h in H]
    cx, cz = (min(xs) + max(xs)) / 2, (min(zs) + max(zs)) / 2
    k = p["kind"]
    box = lambda w, d, x=cx, z=cz: ("box", x - w / 2, z - d / 2, x + w / 2, z + d / 2)
    legs = [("box", x - .35, z - .2, x + .35, z + .2) for x, z in H]
    if k == "ic":
        return [box(max(xs) - min(xs) + 2.3, max(zs) - min(zs) + .3)]
    if k == "seg7":
        return [box(12.5, 18.8)] + legs
    if k == "button":
        return [box(6.2, 6.2)] + legs
    if k == "dip":
        return [box(max(xs) - min(xs) + 2.4, 9.4)] + legs
    if k == "slide":
        return [box(8.6, 4.2)] + legs
    if k == "npn":
        return [("box", cx - 2.4, cz - 1.9, cx + 2.4, cz + 3.1)] + legs
    if k == "buzzer":
        return [("cap", cx, cz, cx, cz, 6)]
    if k == "led":
        return [("cap", cx, cz, cx, cz, 2.5)] + legs
    a, b = H[0], H[1]
    if k == "ecap":
        return [("cap", cx, cz, cx, cz, 3.1 if "100uF" in p["value"] else 2.5), ("cap", *a, *b, .28)]
    if k == "cap":
        d = math.hypot(b[0] - a[0], b[1] - a[1]) or 1
        ux, uz = (b[0] - a[0]) / d * 1.25, (b[1] - a[1]) / d * 1.25
        return [("cap", cx - ux, cz - uz, cx + ux, cz + uz, .9), ("cap", *a, *b, .28)]
    if k in SOFT:
        d = math.hypot(b[0] - a[0], b[1] - a[1])
        r, bl = (1.08, 6.2) if k == "res" else (.88, 3.8)
        f = min(bl, max(2.4, d - 1.6)) / d / 2
        mix = lambda t: (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)
        return [("cap", *mix(.5 - f), *mix(.5 + f), r), ("cap", *a, *b, .28)]
    if k == "power":
        x, z = a[0], a[1] - 9
        return [("box", x - 11.5, z - 11.5, x - .5, z - .5), ("cap", x - 8, z - 2, *b, .6), ("cap", x - 4, z - 2, *a, .6)]
    raise ValueError(k)


def dist(s, x, z):
    if s[0] == "box":
        return math.hypot(max(s[1] - x, 0, x - s[3]), max(s[2] - z, 0, z - s[4]))
    _, x1, z1, x2, z2, r = s
    dx, dz = x2 - x1, z2 - z1
    L = dx * dx + dz * dz
    t = max(0, min(1, ((x - x1) * dx + (z - z1) * dz) / L)) if L else 0
    return max(0, math.hypot(x - x1 - t * dx, z - z1 - t * dz) - r)


class Field:
    """Spatial index of hit boxes. blocked(x, z) -> (hard, soft) refs closer than the clearance."""
    def __init__(self, parts, xy, clear=CLEAR):
        self.cells, self.clear = defaultdict(list), clear
        for p in parts:
            for s in shapes(p, xy):
                if s[0] == "box":
                    x0, z0, x1, z1 = s[1:]
                else:
                    r = s[5]
                    x0, x1, z0, z1 = min(s[1], s[3]) - r, max(s[1], s[3]) + r, min(s[2], s[4]) - r, max(s[2], s[4]) + r
                for i in range(int((x0 - 1) // 4), int((x1 + 1) // 4) + 1):
                    for j in range(int((z0 - 1) // 4), int((z1 + 1) // 4) + 1):
                        self.cells[i, j].append((p["ref"], p["kind"] in SOFT, s))

    def at(self, x, z):
        hard = soft = None
        for ref, is_soft, s in self.cells.get((int(x // 4), int(z // 4)), ()):
            if (soft if is_soft else hard) is None and dist(s, x, z) < self.clear:
                if is_soft:
                    soft = ref
                else:
                    hard = ref
        return hard, soft


def lanes(boards, rowy, px, py, bw, bh, ncol):
    xs, zs = set(), set()
    for _, _, gx, gy in boards:
        for c in range(-2, 2 * ncol + 2):
            xs.add(round(gx * px + 3.8 + c * 1.27, 3))
        xs.update((round(gx * px - 4, 3), round(gx * px + bw + 2.9, 3)))
        r = sorted(rowy.values())
        zs.update(round(gy * py + z, 3) for z in r)
        for a, b in zip(r, r[1:]):
            n = int((b - a) / 1.27 + .01)
            zs.update(round(gy * py + a + (b - a) * k / n, 3) for k in range(1, n))
        zs.update(round(gy * py + z, 3) for z in (-2.7, -1.3, 0.2, 1.8, 50.4, 52, 53.6, 55.6, 57.3))
    def thin(v):
        out = []
        for a in sorted(v):
            if not out or a - out[-1] > .02:
                out.append(a)
        return out
    return thin(xs), thin(zs)


def route_all(wires, parts, boards, xy, geom):
    F = Field(parts, xy)
    XS, ZS = lanes(boards, geom["rowy"], geom["px"], geom["py"], geom["bw"], geom["bh"], geom["ncol"])
    near = lambda v, a: min(range(len(v)), key=lambda i: abs(v[i] - a))
    used = defaultdict(int)
    holes = set()
    for w in wires:
        for h in (w["a"], w["b"]):
            x, z = xy(h)
            holes.add((near(XS, x), near(ZS, z)))
    cost_edge = {}

    def edge(u, v):
        k = (u, v) if u < v else (v, u)
        if k not in cost_edge:
            x1, z1, x2, z2 = XS[u[0]], ZS[u[1]], XS[v[0]], ZS[v[1]]
            L = abs(x1 - x2) + abs(z1 - z2)
            n = max(1, math.ceil(L / .3))
            soft = False
            c = L
            for i in range(n + 1):
                h, s = F.at(x1 + (x2 - x1) * i / n, z1 + (z2 - z1) * i / n)
                if h:
                    c = None
                    break
                soft = soft or bool(s)
            cost_edge[k] = None if c is None else (c + (2.5 if soft else 0), soft, L)
        return cost_edge[k]

    def astar(s, t):
        tx, tz = XS[t[0]], ZS[t[1]]
        g = {(s, 0): 0}
        pq = [(0, s, 0)]
        prev = {}
        while pq:
            f, u, d = heapq.heappop(pq)
            if u == t:
                path, k = [u], (u, d)
                while k in prev:
                    k = prev[k]
                    path.append(k[0])
                return path[::-1]
            gu = g[u, d]
            if f > gu + abs(XS[u[0]] - tx) + abs(ZS[u[1]] - tz) + 1e-6:
                continue
            for di, dj, nd in ((1, 0, 1), (-1, 0, 1), (0, 1, 2), (0, -1, 2)):
                v = (u[0] + di, u[1] + dj)
                if not (0 <= v[0] < len(XS) and 0 <= v[1] < len(ZS)):
                    continue
                e = edge(u, v)
                if e is None:
                    continue
                k = (u, v) if u < v else (v, u)
                c = gu + e[0] + (4 if d and nd != d else 0) + .12 * min(used[k], 8) * e[2]
                if v in holes and v != t:
                    c += 12
                if c < g.get((v, nd), 1e9) - 1e-9:
                    g[v, nd] = c
                    prev[v, nd] = (u, d)
                    heapq.heappush(pq, (c + abs(XS[v[0]] - tx) + abs(ZS[v[1]] - tz), v, nd))
        return None

    failed = []
    order = sorted(wires, key=lambda w: w["len"])
    for w in order:
        a, b = xy(w["a"]), xy(w["b"])
        P = astar((near(XS, a[0]), near(ZS, a[1])), (near(XS, b[0]), near(ZS, b[1])))
        if P is None:
            failed.append(w["id"])
            continue
        over = False
        for u, v in zip(P, P[1:]):
            used[(u, v) if u < v else (v, u)] += 1
            over = over or edge(u, v)[1]
        pts = [a]
        for i in range(1, len(P) - 1):
            if (P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]) != (P[i + 1][0] - P[i][0], P[i + 1][1] - P[i][1]):
                pts.append((XS[P[i][0]], ZS[P[i][1]]))
        pts.append(b)
        w["path"] = [[round(x, 2), round(z, 2)] for x, z in pts]
        w["over"] = over
        w["route"] = round(sum(abs(p[0] - q[0]) + abs(p[1] - q[1]) for p, q in zip(pts, pts[1:])), 1)
    if failed:
        raise SystemExit(f"no clear route for wires {failed}")

    # heights: lowest level at which a wire touches no wire already laid
    grid = defaultdict(list)
    GAP, C = 1.28, 1.3

    def samples(w, h):
        out, y = [], 0.0
        for x, z in (w["path"][0], w["path"][-1]):
            y = 0.2
            while y < h:
                out.append((x, y, z))
                y += .5
        for p, q in zip(w["path"], w["path"][1:]):
            L = abs(p[0] - q[0]) + abs(p[1] - q[1])
            n = max(1, math.ceil(L / .6))
            out += [(p[0] + (q[0] - p[0]) * i / n, h, p[1] + (q[1] - p[1]) * i / n) for i in range(n + 1)]
        return out

    def hits(w, S):
        bad = set()
        for x, y, z in S:
            i, j, k = int(x // C), int(y // C), int(z // C)
            for di in (-1, 0, 1):
                for dj in (-1, 0, 1):
                    for dk in (-1, 0, 1):
                        for o, ox, oy, oz in grid.get((i + di, j + dj, k + dk), ()):
                            if o not in bad and (x - ox) ** 2 + (y - oy) ** 2 + (z - oz) ** 2 < GAP * GAP - .1:
                                bad.add(o)
        return bad
    def lay(order):
        grid.clear()
        bad, total, level = [], 0, {}
        for w in order:
            best = None
            h = 4.6 if w["over"] else 1.2
            while h < 20:
                S = samples(w, h)
                t = hits(w, S)
                if best is None or len(t) < len(best[0]):
                    best = (t, h, S)
                if not t:
                    break
                h += .65
            t, level[w["id"]], S = best
            if t:
                bad.append(w["id"])
                total += len(t)
            for x, y, z in S:
                grid[int(x // C), int(y // C), int(z // C)].append((w["id"], x, y, z))
        return total, level, bad
    best = None
    for _ in range(15):                    # wires that could not be cleared get first pick next time
        total, level, bad = lay(order)
        if best is None or total < best[0]:
            best = (total, level)
        if not bad:
            break
        order = [w for w in order if w["id"] in bad] + [w for w in order if w["id"] not in bad]
    for w in wires:
        w["h"] = round(best[1][w["id"]], 2)
    return best[0]


def hidden_holes(L, xy, rails, rows):
    """Move wire ends that sit under or against a part to another hole of the same strip. Returns a list of moves."""
    F = Field(L.parts, xy, clear=WR + .05)
    bad = lambda h: any(F.at(*xy(h)))
    moves, stuck = [], []
    for i, w in enumerate(L.wires):
        for end in "ab":
            h = w[end]
            if not bad(h):
                continue
            b, c, r = h
            if r in rails:
                cand = [(b, k, r) for k in sorted(L_rail_cols(), key=lambda k: abs(k - c))]
            else:
                cand = [(b, c, q) for q in ("abcde" if r in "abcde" else "jihgf")]
            new = next((k for k in cand if k not in L.used and not bad(k)), None)
            if new is None:
                # strip full: join the same signal at a neighbouring strip it is already wired to
                for o in L.wires:
                    if o is w or r in rails or o["net"] != w["net"]:
                        continue
                    for e, f in ("ab", "ba"):
                        if L.strip(o[e]) == L.strip(h) and L.strip(o[f]) != L.strip(w["b" if end == "a" else "a"]):
                            nb, nc, nr = o[f]
                            new = new or next((k for k in ((nb, nc, q) for q in ("dcba" if nr in "abcde" else "ghij"))
                                               if k not in L.used and not bad(k)), None)
            if new is None:
                stuck.append((i, end, h, w["net"], [(k, str(L.used.get(k)), F.at(*xy(k))) for k in cand[:5]]))
                continue
            L.used[new] = L.used.pop(h)
            w[end] = new
            moves.append((i, w["net"], h, new))
    return moves, stuck


L_rail_cols = None
