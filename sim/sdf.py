"""Parse a Proteus SDF (simulator netlist) into top-level connectivity."""
import re

def parse(path):
    lines = open(path, encoding="latin-1").read().split("\n")
    parts, nets = {}, {}
    sec = None
    i = 0
    while i < len(lines):
        ln = lines[i].rstrip()
        if ln.startswith("*"):
            sec = ln[1:].split(",")[0]
            i += 1
            continue
        if sec == "PARTLIST" and ln:
            f = ln.split(",")
            parts[f[0]] = {"type": f[1], "value": f[2], "props": ln}
        elif sec == "NETLIST" and ln and "," in ln and not ln.startswith(("X0",)):
            head = ln.split(",")
            if len(head) >= 2 and head[1].strip().isdigit():
                name, n = head[0], int(head[1])
                members = []
                j = i + 1
                while j < len(lines) and lines[j].strip():
                    f = lines[j].split(",")
                    if len(f) >= 3:
                        members.append((f[0], f[2]))
                    j += 1
                nets[name] = members
                i = j
                continue
        i += 1
    return parts, nets

def toplevel(parts, nets):
    top = set(parts)
    out = {}
    for name, mem in nets.items():
        m = [(p, pin) for p, pin in mem if p in top and not p.startswith("X0")]
        if m:
            out[name] = m
    return out

if __name__ == "__main__":
    import sys
    parts, nets = parse(sys.argv[1])
    for n, m in sorted(toplevel(parts, nets).items()):
        print(n, " ".join(f"{p}.{pin}" for p, pin in m))
