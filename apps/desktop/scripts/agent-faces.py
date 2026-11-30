#!/usr/bin/env python3
"""Convierte las caras de los agentes Business en formas de `packages/ui`.

    python3 -I apps/desktop/scripts/agent-faces.py <dir-de-svg>

Lee `{business,character}-<id>-{awake,asleep}.svg` (los cinco agentes del
paquete Business) y escribe `packages/ui/src/agent-face-<id>.ts`, como los
planetas de `astro-shapes-*.ts`: la forma entra al código, no un `<img>`.

- `business-<id>-awake.svg` es el `icon.svg` de `danil-labs/danil-agents`
  (`business/.agents/agents/<id>/icon.svg`, commit `d9fc1e4`) con su
  `<style>`. `character-*` es la versión plana que ofrece el selector de
  cuerpo. Los 30 SVG vivían en
  `packages/features/projects/src/screens/business-icons/`; para regenerar:

      git archive f5483f30 packages/features/projects/src/screens/business-icons | tar -x -C /tmp
      python3 -I apps/desktop/scripts/agent-faces.py /tmp/packages/features/projects/src/screens/business-icons
- El degradado es una rejilla de cuadros de 16 difuminada y recortada por la
  silueta: se guarda como origen, paso, columnas y una tira de colores.
- El negro de los rasgos pasa a `--agent-ink`, el blanco a `--agent-light` y
  la diadema (lo único que cuelga fuera de la silueta) a `--agent-gear`, que
  se aclara en oscuro (`global.css`).
- Ojos, boca y accesorio llevan las clases que anima `global.css`; dormido
  sale de `*-asleep.svg` (ojos cerrados y boca a 0,7 × 0,6). Sus centros van
  aparte para quien anima por tiempo (`/m`).
"""
import json
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

NS = "{http://www.w3.org/2000/svg}"
AGENTS = ["ventas", "direccion", "diseno", "finanzas", "rh"]
INK = {"#000000", "#000", "#050505", "#080808", "#111111"}
LIGHT = {"#fff", "#ffffff", "white"}
ACCESSORY = {"clipboard", "brush", "calculator"}
GEAR = {"headset"}
CELL = 16
OUT = Path(__file__).resolve().parents[3] / "packages" / "ui" / "src"


def num(match):
    text = f"{round(float(match.group(0)), 2):.2f}".rstrip("0").rstrip(".")
    return "0" if text in ("-0", "") else text


def path_d(d):
    return re.sub(r"\s+", " ", re.sub(r"-?\d+(?:\.\d+)?", num, d)).strip()


def color(value, gear):
    low = value.lower()
    if low in INK:
        return "var(--agent-gear)" if gear else "var(--agent-ink)"
    if low in LIGHT:
        return "var(--agent-light)"
    return low


def node(el, gear=False):
    tag = el.tag.replace(NS, "")
    part = el.attrib.get("data-part")
    gear = gear or part in GEAR
    attrs = {}
    for key, value in el.attrib.items():
        if key in ("id", "style", "role", "aria-label", "data-part") or key.startswith("{"):
            continue
        if key in ("fill", "stroke"):
            value = color(value, gear)
        elif key == "d":
            value = path_d(value)
        elif key == "transform":
            value = re.sub(r"-?\d+\.\d+", num, value)
        attrs[key] = value
    if part in ACCESSORY:
        attrs["class"] = "agente-accesorio"
    if part == "mouth":
        attrs["class"] = "agente-boca"
    kids = [k for k in (node(c, gear) for c in el if c.tag.replace(NS, "") not in ("defs", "style")) if k]
    if tag == "g" and not attrs:
        return (kids[0] if len(kids) == 1 else {"tag": "g", "attrs": {}, "children": kids}) if kids else None
    out = {"tag": tag, "attrs": attrs}
    if kids:
        out["children"] = kids
    return out


def flatten(n):
    """Junta en su padre los `<g>` sin atributos."""
    if "children" not in n:
        return n
    kids = []
    for child in map(flatten, n["children"]):
        kids.extend(child.get("children", []) if child["tag"] == "g" and not child["attrs"] else [child])
    n["children"] = kids
    return n


def centers(asleep):
    found = re.findall(r'data-part="([a-z-]+)" transform="translate\(0 0\) translate\(([-\d.]+) ([-\d.]+)\)', asleep)
    return {part: (round(float(x), 1), round(float(y), 1)) for part, x, y in found}


def art(awake_path, asleep_path):
    awake = ET.parse(awake_path).getroot()
    asleep_text = asleep_path.read_text()
    asleep = ET.fromstring(asleep_text)
    eyes, feats = [], []
    for el in awake:
        tag = el.tag.replace(NS, "")
        part = el.attrib.get("data-part")
        if tag in ("defs", "style") or part == "body":
            continue
        if part in ("eye-left", "eye-right"):
            # El blanco y la pupila; el recorte de la pupila sobra: está centrada y cabe.
            eyes += [node(el[0][0]), node(el[1][0][0])]
            continue
        built = node(el)
        if built:
            feats.append(built)
    closed = [p.attrib["d"] for p in asleep.iter(NS + "path") if p.attrib.get("data-part", "").startswith("closed-")]
    assert len(closed) == 2, awake_path
    features = flatten({"tag": "g", "attrs": {}, "children": [
        {"tag": "g", "attrs": {"class": "astro-ojos"}, "children": eyes},
        {"tag": "g", "attrs": {"class": "astro-ojos-cerrados", "fill": "none", "stroke": "var(--agent-ink)", "stroke-width": "6", "stroke-linecap": "round"},
         "children": [{"tag": "path", "attrs": {"d": path_d(d)}} for d in closed]},
        *feats,
    ]})
    c = centers(asleep_text)
    origins = {"ojos": [round((c["eye-left"][0] + c["eye-right"][0]) / 2, 1), c["eye-left"][1]]}
    if "mouth" in c:
        origins["boca"] = list(c["mouth"])
    accessory = next((p for p in ACCESSORY if p in c), None)
    if accessory:
        origins["accesorio"] = list(c[accessory])
    return awake, {"features": features, "origins": origins}


def silhouette(root):
    clip = next(c for c in root.iter(NS + "clipPath") if c.attrib["id"].endswith("body-clip"))[0]
    return {"d": path_d(clip.attrib["d"]), "transform": clip.attrib.get("transform", "")}


def mosaic(root):
    body = next(el for el in root.iter() if el.attrib.get("data-part") == "body")
    cells = []
    for p in body.iter(NS + "path"):
        m = re.fullmatch(r"M(-?\d+) (-?\d+)h17v17h-17Z", p.attrib["d"])
        assert m, p.attrib["d"][:40]
        cells.append((int(m.group(2)), int(m.group(1)), p.attrib["fill"].lower().lstrip("#")))
    xs = sorted({x for _, x, _ in cells})
    ys = sorted({y for y, _, _ in cells})
    assert len(cells) == len(xs) * len(ys) and len(xs) == len(ys) and xs[1] - xs[0] == CELL
    return {"x": xs[0], "y": ys[0], "step": CELL, "cols": len(xs), "colors": "".join(c for _, _, c in sorted(cells))}


def flat_body(root):
    body = next(el for el in root.iter() if el.attrib.get("data-part") == "body")
    group = body[0]
    return group.attrib["fill"].lower(), {"d": path_d(group[0].attrib["d"]), "transform": group[0].attrib.get("transform", "")}


def main(src):
    src = Path(src)
    for agent in AGENTS:
        gradient_root, gradient = art(src / f"business-{agent}-awake.svg", src / f"business-{agent}-asleep.svg")
        flat_root, plain = art(src / f"character-{agent}-awake.svg", src / f"character-{agent}-asleep.svg")
        flat, flat_silhouette = flat_body(flat_root)
        body = silhouette(gradient_root)
        assert flat_silhouette == body, f"{agent}: la silueta plana no es la del degradado"
        name = f"AGENT_FACE_{agent.upper()}"
        lines = [
            "// Generado por `apps/desktop/scripts/agent-faces.py`: no se edita a mano.",
            'import type { AgentFaceShape } from "./agentFaces.ts";',
            "",
            f"/** {gradient_root.attrib.get('aria-label', agent)}: viewBox de 512. */",
            f"export const {name}: AgentFaceShape = {{",
            f'  "body": {json.dumps(body, ensure_ascii=False)},',
            f'  "flat": {json.dumps(flat)},',
            f'  "mosaic": {json.dumps(mosaic(gradient_root))},',
            f'  "gradient": {json.dumps(gradient, ensure_ascii=False, separators=(",", ":"))},',
            f'  "plain": {json.dumps(plain, ensure_ascii=False, separators=(",", ":"))},',
            "};",
            "",
        ]
        (OUT / f"agent-face-{agent}.ts").write_text("\n".join(lines))
        print(agent, (OUT / f"agent-face-{agent}.ts").stat().st_size)


if __name__ == "__main__":
    main(sys.argv[1])
