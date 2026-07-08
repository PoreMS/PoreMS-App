import math
import re
import uuid
from pathlib import Path
from typing import Optional
from zipfile import ZipFile

import numpy as np
import pandas as pd
import porems as pms
from fastapi import BackgroundTasks, FastAPI, HTTPException, UploadFile, File
from fastapi.responses import FileResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from pydantic import BaseModel
from starlette.requests import Request

app = FastAPI(title="PoreMS App")
app.mount("/static", StaticFiles(directory="static"), name="static")
templates = Jinja2Templates(directory="templates")

JOBS: dict[str, dict] = {}
TEMP_DIR = Path("temp")
TEMP_DIR.mkdir(exist_ok=True)


# ── Data models ───────────────────────────────────────────────────────────────

class AtomDef(BaseModel):
    type: str
    bond_to: Optional[int] = None
    pos: Optional[list[float]] = None
    r: Optional[float] = None
    theta: Optional[float] = None
    phi: Optional[float] = None


class AttachmentDef(BaseModel):
    mol_type: str = "tms"
    length: int = 4
    pos_k: int = 2
    atoms: list[AtomDef] = []
    mount: int = 0
    axis: list[int] = [0, 1]
    amount: float = 100
    inp: str = "num"
    surface: str = "in"


class GenerateRequest(BaseModel):
    structure: str = "alpha"
    dims: list[float] = [4.0, 4.0, 4.0]
    direction: str = "z"
    shape: str = "cylinder"
    diameter: float = 2.0
    diameter_2: float = 1.0
    reservoir: float = 0.0
    hydro_in: float = 0.0
    hydro_ex: float = 0.0
    attachments: list[AttachmentDef] = []


# ── Helpers ───────────────────────────────────────────────────────────────────

_COV_RADII = {
    "H": 0.031, "C": 0.077, "N": 0.075, "O": 0.073,
    "F": 0.071, "Si": 0.111, "P": 0.106, "S": 0.102,
    "Cl": 0.099, "Br": 0.114,
}


def _internal_coords(positions_nm: list, bonds: list) -> list:
    """Return PoreMS-style internal coords (bond_to, r, theta, phi) for each atom.

    PoreMS mol.add(type, parent_idx, r=r, theta=theta, phi=phi) without a bond
    axis uses world-space spherical coordinates:
        theta = arccos(v_z / r)   (polar angle from world z)
        phi   = atan2(v_y, v_x)   (azimuthal angle from world x)
    where v = pos[i] - pos[parent].  This inverse is therefore exact.
    """
    from collections import deque

    n = len(positions_nm)
    pos = [np.asarray(p, dtype=float) for p in positions_nm]

    # BFS spanning tree to assign parents (avoids picking false cross-bonds)
    adj: list[list[int]] = [[] for _ in range(n)]
    for a, b in bonds:
        adj[a].append(b)
        adj[b].append(a)

    parents: list[int] = [-1] * n
    visited = [False] * n
    visited[0] = True
    q: deque[int] = deque([0])
    while q:
        node = q.popleft()
        for nb in sorted(adj[node]):
            if not visited[nb]:
                visited[nb] = True
                parents[nb] = node
                q.append(nb)

    result = []
    for i in range(n):
        pi = parents[i]
        if i == 0 or pi < 0:
            result.append({"bond_to": None, "r": None, "theta": None, "phi": None})
            continue

        v = pos[i] - pos[pi]
        r = float(np.linalg.norm(v))
        r_safe = r or 1.0
        vn = v / r_safe

        theta = float(np.degrees(np.arccos(float(np.clip(vn[2], -1.0, 1.0)))))
        phi = float(np.degrees(np.arctan2(float(vn[1]), float(vn[0]))))

        result.append({"bond_to": pi, "r": round(r, 4), "theta": round(theta, 3), "phi": round(phi, 3)})

    return result


def _atoms_and_bonds(mol: pms.Molecule, known_bonds: list | None = None) -> dict:
    n = mol.get_num()
    atoms = []
    for i in range(n):
        p = mol.pos(i)
        atoms.append({
            "type": mol.get_atom_type(i),
            "pos": [round(float(v) * 10, 4) for v in p],
        })

    if known_bonds is not None:
        bonds = known_bonds
    else:
        bonds = []
        positions = [mol.pos(i) for i in range(n)]
        types = [mol.get_atom_type(i) for i in range(n)]
        for i in range(n):
            for j in range(i + 1, n):
                ri = _COV_RADII.get(types[i], 0.09)
                rj = _COV_RADII.get(types[j], 0.09)
                dx = float(positions[i][0] - positions[j][0])
                dy = float(positions[i][1] - positions[j][1])
                dz = float(positions[i][2] - positions[j][2])
                d = math.sqrt(dx * dx + dy * dy + dz * dz)
                if d < (ri + rj) * 1.3:
                    bonds.append([i, j])

    return {"atoms": atoms, "bonds": bonds}


def _build_molecule(a: AttachmentDef) -> pms.Molecule:
    t = a.mol_type
    if t == "tms":
        return pms.gen.tms()
    if t == "silanol":
        return pms.gen.silanol()
    if t == "alkane":
        return pms.gen.alkane(a.length)
    if t == "alcohol":
        return pms.gen.alcohol(a.length)
    if t == "ketone":
        return pms.gen.ketone(a.length, a.pos_k)
    if t == "custom":
        mol = pms.Molecule("custom", "cst")
        for atom in a.atoms:
            if atom.bond_to is None:
                mol.add(atom.type, atom.pos or [0.0, 0.0, 0.0])
            else:
                mol.add(atom.type, atom.bond_to, r=atom.r, theta=atom.theta, phi=atom.phi)
        return mol
    raise ValueError(f"Unknown mol_type: {t}")


def _mol_to_gro(mol: pms.Molecule) -> str:
    n = mol.get_num()
    lines = [mol.get_name(), f"{n:5d}"]
    type_counts: dict[str, int] = {}
    for i in range(n):
        atype = mol.get_atom_type(i)
        type_counts[atype] = type_counts.get(atype, 0) + 1
        atom_name = f"{atype}{type_counts[atype]}"
        p = mol.pos(i)
        lines.append(
            f"{1:5d}{mol.get_short():<5s}{atom_name:>5s}{i+1:5d}"
            f"{float(p[0]):8.3f}{float(p[1]):8.3f}{float(p[2]):8.3f}"
        )
    lines.append("   10.00000  10.00000  10.00000")
    return "\n".join(lines) + "\n"


def _run_generation(job_id: str, req: GenerateRequest) -> None:
    job = JOBS[job_id]
    job_dir = TEMP_DIR / job_id
    job_dir.mkdir(parents=True, exist_ok=True)
    pore_dir = job_dir / "pore"
    pore_dir.mkdir(exist_ok=True)

    try:
        job["status"] = "running"
        job["progress"] = 5

        pore = pms.PoreKit()

        structure = pms.AlphaCristobalit() if req.structure == "alpha" else pms.BetaCristobalit()
        pore.structure(structure.generate(req.dims, req.direction))
        job["progress"] = 20

        pore.build()
        job["progress"] = 35

        if req.reservoir > 0:
            pore.exterior(req.reservoir, hydro=req.hydro_ex)
        job["progress"] = 45

        if req.shape == "cylinder":
            system = pore.shape_cylinder(req.diameter)
        elif req.shape == "slit":
            system = pore.shape_slit(req.diameter)
        elif req.shape == "sphere":
            system = pore.shape_sphere(req.diameter)
        elif req.shape == "cone":
            system = pore.shape_cone(req.diameter, req.diameter_2)
        else:
            raise ValueError(f"Unknown shape: {req.shape}")

        pore.add_shape(system, hydro=req.hydro_in)
        job["progress"] = 55

        pore.prepare()
        job["progress"] = 65

        for att in req.attachments:
            mol = _build_molecule(att)
            pore.attach(mol, att.mount, att.axis, att.amount, att.surface, inp=att.inp)
        job["progress"] = 80

        pore.finalize()
        job["progress"] = 88

        pore.store(str(pore_dir) + "/")
        job["progress"] = 93

        df = pore.table()
        df = df.reset_index(drop=False)
        df.columns = ["Property", *df.columns[1:]]
        df.to_csv(str(pore_dir / "table.csv"), index=False)

        zip_path = job_dir / "pore.zip"
        with ZipFile(str(zip_path), "w") as zf:
            for fp in pore_dir.iterdir():
                zf.write(str(fp), fp.name)
            # GRO file for each custom attachment molecule
            for idx, att in enumerate(req.attachments):
                mol = _build_molecule(att)
                gro_name = f"molecule_{idx+1}_{att.mol_type}.gro"
                zf.writestr(gro_name, _mol_to_gro(mol))

        job["progress"] = 100
        job["status"] = "done"
        job["table"] = df.to_dict(orient="records")
        job["zip"] = str(zip_path)

    except Exception as exc:
        job["status"] = "error"
        job["error"] = str(exc)


# ── Routes ────────────────────────────────────────────────────────────────────

@app.get("/")
async def index(request: Request):
    return templates.TemplateResponse(request, "index.html")


@app.get("/.well-known/appspecific/com.chrome.devtools.json")
async def devtools_json():
    return {}


@app.post("/api/molecule/preview")
async def molecule_preview(atoms: list[AtomDef]):
    try:
        mol = pms.Molecule("preview", "prv")
        bonds = []
        for i, atom in enumerate(atoms):
            if atom.bond_to is None:
                mol.add(atom.type, atom.pos or [0.0, 0.0, 0.0])
            else:
                mol.add(atom.type, atom.bond_to, r=atom.r, theta=atom.theta, phi=atom.phi)
                bonds.append([atom.bond_to, i])
        return _atoms_and_bonds(mol, known_bonds=bonds)
    except Exception as exc:
        raise HTTPException(422, detail=str(exc))


@app.get("/api/molecule/template")
async def molecule_template(name: str, length: int = 4, pos: int = 2):
    try:
        if name == "tms":
            mol = pms.gen.tms()
        elif name == "silanol":
            mol = pms.gen.silanol()
        elif name == "alkane":
            mol = pms.gen.alkane(length)
        elif name == "alcohol":
            mol = pms.gen.alcohol(length)
        elif name == "ketone":
            mol = pms.gen.ketone(length, pos)
        else:
            raise HTTPException(400, f"Unknown template: {name}")
        data = _atoms_and_bonds(mol)
        # Shift atom 0 to origin so custom round-trips produce identical positions
        if data["atoms"]:
            ox, oy, oz = data["atoms"][0]["pos"]
            for a in data["atoms"]:
                a["pos"] = [round(a["pos"][0] - ox, 4), round(a["pos"][1] - oy, 4), round(a["pos"][2] - oz, 4)]
        positions_nm = [np.array([v / 10 for v in a["pos"]]) for a in data["atoms"]]
        data["internal"] = _internal_coords(positions_nm, data["bonds"])
        return data
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(422, detail=str(exc))


@app.post("/api/generate")
async def generate(req: GenerateRequest, bg: BackgroundTasks):
    job_id = uuid.uuid4().hex
    JOBS[job_id] = {"status": "queued", "progress": 0}
    bg.add_task(_run_generation, job_id, req)
    return {"job_id": job_id}


@app.get("/api/jobs/{job_id}")
async def job_status(job_id: str):
    job = JOBS.get(job_id)
    if not job:
        raise HTTPException(404, "Job not found")
    return job


@app.get("/api/download/{job_id}")
async def download(job_id: str):
    job = JOBS.get(job_id)
    if not job or job.get("status") != "done":
        raise HTTPException(404, "Not ready")
    return FileResponse(job["zip"], filename="pore.zip", media_type="application/zip")


@app.get("/api/download/{job_id}/excel")
async def download_excel(job_id: str):
    import io
    from openpyxl import Workbook
    from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
    from openpyxl.utils import get_column_letter
    from fastapi.responses import StreamingResponse

    job = JOBS.get(job_id)
    if not job or job.get("status") != "done":
        raise HTTPException(404, "Not ready")

    rows = job.get("table", [])
    if not rows:
        raise HTTPException(404, "No table data")

    cols = list(rows[0].keys())  # ["Property", "Interior", "Exterior"]
    v_cols = cols[1:]

    wb = Workbook()
    ws = wb.active
    ws.title = "Pore Properties"

    # Styles
    hdr_font    = Font(bold=True, color="FFFFFF", size=10)
    hdr_fill    = PatternFill("solid", fgColor="1A2B45")
    sec_font    = Font(bold=True, color="4A7CB5", size=9)
    sec_fill    = PatternFill("solid", fgColor="0A1120")
    sub_font    = Font(color="A8BDD4", size=10)
    val_font    = Font(name="Courier New", size=10)
    empty_font  = Font(color="2D4060", size=10)
    thin_border = Border(bottom=Side(style="thin", color="1E2D47"))

    # Header row
    for ci, c in enumerate(cols, 1):
        cell = ws.cell(row=1, column=ci, value=c)
        cell.font = hdr_font
        cell.fill = hdr_fill
        cell.alignment = Alignment(horizontal="right" if ci > 1 else "left", vertical="center")
    ws.row_dimensions[1].height = 18

    # Data rows
    def is_section(r):
        return all((r.get(c) or "").strip() == "" for c in v_cols)

    for ri, row in enumerate(rows, 2):
        prop = row.get(cols[0], "")
        is_sec = is_section(row)
        is_sub = prop.startswith("    ")

        for ci, c in enumerate(cols, 1):
            val = row.get(c, "")
            display = "" if (val or "").strip() == "" else str(val).strip()
            cell = ws.cell(row=ri, column=ci, value=display if not is_sec else (prop.strip() if ci == 1 else ""))
            cell.border = thin_border

            if is_sec:
                cell.font = sec_font
                cell.fill = sec_fill
                if ci == 1:
                    cell.alignment = Alignment(horizontal="left")
            elif ci == 1:
                cell.font = sub_font if is_sub else Font(size=10)
                cell.alignment = Alignment(indent=2 if is_sub else 0)
                cell.value = prop.strip()
            else:
                if display:
                    cell.font = val_font
                    cell.alignment = Alignment(horizontal="right")
                else:
                    cell.font = empty_font
                    cell.value = "—"
                    cell.alignment = Alignment(horizontal="right")

    # Column widths
    ws.column_dimensions["A"].width = 46
    for ci in range(2, len(cols) + 1):
        ws.column_dimensions[get_column_letter(ci)].width = 20

    # Freeze header
    ws.freeze_panes = "A2"

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="pore_properties.xlsx"'},
    )


@app.post("/api/molecule/gro")
async def molecule_gro(att: AttachmentDef):
    try:
        mol = _build_molecule(att)
        filename = f"{mol.get_short().lower()}.gro"
        return PlainTextResponse(
            _mol_to_gro(mol),
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )
    except Exception as exc:
        raise HTTPException(422, detail=str(exc))


@app.post("/api/molecule/from-gro")
async def gro_to_atoms(file: UploadFile = File(...)):
    try:
        text = (await file.read()).decode("utf-8")
        lines = text.strip().splitlines()
        n = int(lines[1].strip())
        atoms = []
        for line in lines[2: 2 + n]:
            # GRO column layout: resnum(5) resname(5) atomname(5) atomnum(5) x(8.3f) y(8.3f) z(8.3f)
            atom_name = line[10:15].strip()
            x = float(line[20:28])
            y = float(line[28:36])
            z = float(line[36:44])
            elem = re.sub(r"[^A-Za-z]", "", atom_name) or "C"
            # Capitalise first letter only (e.g. "SI" → "Si")
            elem = elem[0].upper() + elem[1:].lower() if len(elem) > 1 else elem.upper()
            atoms.append({"type": elem, "bond_to": None, "pos": [x, y, z],
                          "r": None, "theta": None, "phi": None})
        # Shift origin to first atom
        if atoms:
            ox, oy, oz = atoms[0]["pos"]
            for a in atoms:
                a["pos"] = [round(a["pos"][0] - ox, 6),
                             round(a["pos"][1] - oy, 6),
                             round(a["pos"][2] - oz, 6)]
        return {"atoms": atoms}
    except Exception as exc:
        raise HTTPException(422, detail=str(exc))
