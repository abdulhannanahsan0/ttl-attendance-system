#!/usr/bin/env python3
"""Assemble the guide: attendance-guide.html (stand-alone, works offline) and artifact.html (for publishing)."""
import base64, csv, json, subprocess, sys
from pathlib import Path
H = Path(__file__).resolve().parent
R = H.parent
if "--no-layout" not in sys.argv:
    subprocess.run([sys.executable, str(H / "gen_layout.py")], check=True)
layout = json.loads((H / "layout.json").read_text())
roster = [[r["roll"], r["pin"]] for r in csv.DictReader(open(R / "roster.csv"))]
data = dict(layout=layout, roster=roster,
            roms=dict(U4=base64.b64encode((R / "fsm_lo.bin").read_bytes()).decode(),
                      U5=base64.b64encode((R / "fsm_hi.bin").read_bytes()).decode()))
src = lambda n: (H / "src" / n).read_text()
own = "<script>window.GUIDE=" + json.dumps(data, separators=(",", ":")) + ";</script>\n" + \
      "".join(f"<script>\n{src(n)}\n</script>\n" for n in ("sim.js", "content.js", "scene.js", "app.js"))
page = src("page.html")
cdn = '<script src="https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js"></script>\n'
(H / "artifact.html").write_text(page.replace("<!--SCRIPTS-->", cdn + own))
head, body = page.split("<div id=\"app\">", 1)
alone = ('<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n'
         '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n'
         '<style>:root{padding:env(safe-area-inset-top,0) 0 env(safe-area-inset-bottom,0)}body{margin:0}'
         'img{max-width:100%}[hidden]{display:none!important}</style>\n' + head + '</head>\n<body>\n<div id="app">' +
         body.replace("<!--SCRIPTS-->", "<script>\n" + src("three.min.js") + "\n</script>\n" + own) + "</body>\n</html>\n")
(H / "attendance-guide.html").write_text(alone)
for f in ("artifact.html", "attendance-guide.html"):
    print(f, f"{(H / f).stat().st_size / 1024:.0f} KB")
