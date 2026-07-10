import math
import os
import re
import uuid
from pathlib import Path
from typing import Optional
from zipfile import ZipFile

import numpy as np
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

_default_topo = Path.home() / "Documents" / "Coding" / "topologies"
TOPOLOGIES_PATH = Path(os.environ.get("TOPOLOGIES_PATH", str(_default_topo)))

_SURFACE_NAMES: dict[str, str] = {
    "tms": "TMS",
    "c18": "C18",
    "dmdms": "DMDMS",
    "epoxi": "Epoxi",
    "epxproxi": "EpxProxi",
    "propylamine": "Propylamine",
    "triisobutylaluminum": "Triisobutylaluminum",
    "cata": "Cata",
    "catabm": "CataBM",
}
_CD_GREEK = {"alpha": "α", "beta": "β", "gamma": "γ"}


# ── Data models ───────────────────────────────────────────────────────────────


class AtomDef(BaseModel):
    type: str
    bond_to: Optional[int] = None
    pos: Optional[list[float]] = None
    r: Optional[float] = None
    theta: Optional[float] = None
    phi: Optional[float] = None


class AttachmentDef(BaseModel):
    mol_type: str = "custom"
    length: int = 4
    pos_k: int = 2
    atoms: list[AtomDef] = []
    mount: int = 0
    axis: list[int] = [0, 1]
    amount: float = 2.0
    inp: str = "molar"
    surface: str = "in"
    mol_name: str = ""
    mol_short: str = ""
    is_special: bool = False
    symmetry: str = "point"


class GenerateRequest(BaseModel):
    structure: str = "beta"
    dims: list[float] = [4.0, 4.0, 4.0]
    direction: str = "z"
    shape: str = "cylinder"
    diameter: float = 6.0
    diameter_2: float = 2.0
    neck_length: float = 2.0  # narrow cylinder length in bottleneck
    cone_length: float = 1.0  # each cone transition length in bottleneck
    reservoir: float = 0.0
    hydro_in: float = 0.0
    hydro_ex: float = 0.0
    attachments: list[AttachmentDef] = []
    amorphous_degree: float = 0.0  # 0 = crystalline, 1 = max disorder


# ── Helpers ───────────────────────────────────────────────────────────────────

_COV_RADII = {
    "H": 0.031,
    "C": 0.077,
    "N": 0.075,
    "O": 0.073,
    "F": 0.071,
    "Si": 0.111,
    "P": 0.106,
    "S": 0.102,
    "Cl": 0.099,
    "Br": 0.114,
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

        result.append(
            {
                "bond_to": pi,
                "r": round(r, 4),
                "theta": round(theta, 3),
                "phi": round(phi, 3),
            }
        )

    return result


def _atoms_and_bonds(mol: pms.Molecule, known_bonds: list | None = None) -> dict:
    n = mol.get_num()
    atoms = []
    for i in range(n):
        p = mol.pos(i)
        atoms.append(
            {
                "type": mol.get_atom_type(i),
                "pos": [round(float(v) * 10, 4) for v in p],
            }
        )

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


def _amorphize(pore_obj: pms.PoreKit, degree: float, job: dict) -> None:
    """Drive structural disorder via PoreMS's built-in MCMC amorphisation.

    Each pass attempts one accepted displacement (dist ≤ 0.05 nm) per atom,
    keeping all Si-O bond lengths within [0.10, 0.20] nm.  Multiple passes
    accumulate displacement, approximating a quenched-melt topology.
    At degree=1.0: 20 passes (~15 s on an 8×8×10 nm block).
    Progress is reported into job["progress"] over the range 8–33.
    """
    if degree <= 0:
        return
    n_passes = max(1, round(degree * 20))
    for i in range(n_passes):
        pore_obj._pore.amorph(dist=0.05, accept=[0.10, 0.20], trials=100)
        job["progress"] = 8 + round((i + 1) / n_passes * 25)


def _build_molecule(a: AttachmentDef) -> tuple[pms.Molecule, dict[int, int]]:
    """Return (mol, old_to_new) where old_to_new maps UI atom indices → PoreMS indices.

    For tms/silanol the mapping is identity (empty dict sentinel); for custom
    it reflects the topological sort that ensures parents precede children.
    """
    t = a.mol_type
    old_to_new: dict[int, int] = {}
    if t == "tms":
        mol = pms.gen.tms()
    elif t == "silanol":
        mol = pms.gen.silanol()
    elif t == "custom":
        mol = pms.Molecule("custom", "cst")
        src = a.atoms

        # Topological sort: parent must be added to PoreMS before child.
        # BFS spanning trees can produce forward references (child.bond_to > child index),
        # so we resolve insertion order here.
        n_atoms = len(src)
        order: list[int] = []
        placed: set[int] = set()
        pending = list(range(n_atoms))
        while pending:
            progress = False
            still = []
            for i in pending:
                parent = src[i].bond_to
                if parent is None or parent in placed:
                    order.append(i)
                    placed.add(i)
                    progress = True
                else:
                    still.append(i)
            if not progress:
                order.extend(still)  # disconnected atoms — add at origin
                break
            pending = still

        old_to_new = {old: new for new, old in enumerate(order)}

        for old_idx in order:
            atom = src[old_idx]
            if atom.bond_to is None:
                mol.add(atom.type, atom.pos or [0.0, 0.0, 0.0])
            else:
                mol.add(
                    atom.type,
                    old_to_new[atom.bond_to],
                    r=atom.r,
                    theta=atom.theta,
                    phi=atom.phi,
                )
    else:
        raise ValueError(f"Unknown mol_type: {t}")
    if a.mol_name:
        mol.set_name(a.mol_name)
    if a.mol_short:
        mol.set_short(a.mol_short[:4])
    return mol, old_to_new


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
            f"{1:5d}{mol.get_short():<5s}{atom_name:>5s}{i + 1:5d}"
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

        crystal = (
            pms.AlphaCristobalit()
            if req.structure == "alpha"
            else pms.BetaCristobalit()
        )
        block = crystal.generate(req.dims, req.direction)
        _dims = req.dims

        pore.structure(block)
        pore.build()

        d = float(req.amorphous_degree)
        if d > 0:
            _amorphize(pore, d, job)
        job["progress"] = 35

        if req.reservoir > 0:
            pore.exterior(req.reservoir, hydro=req.hydro_ex)
        job["progress"] = 45

        if req.shape == "cylinder":
            pore.add_shape(pore.shape_cylinder(req.diameter), hydro=req.hydro_in)
        elif req.shape == "slit":
            pore.add_shape(pore.shape_slit(req.diameter), hydro=req.hydro_in)
        elif req.shape == "cone":
            pore.add_shape(
                pore.shape_cone(req.diameter, req.diameter_2), hydro=req.hydro_in
            )
        elif req.shape == "constriction":
            cx, cy = _dims[0] / 2, _dims[1] / 2
            z = _dims[2]
            pore.add_shape(
                pore.shape_cone(req.diameter, req.diameter_2, z / 2, [cx, cy, z / 4]),
                hydro=req.hydro_in,
            )
            pore.add_shape(
                pore.shape_cone(
                    req.diameter_2, req.diameter, z / 2, [cx, cy, 3 * z / 4]
                ),
                hydro=req.hydro_in,
            )
        elif req.shape == "bottleneck":
            cx, cy = _dims[0] / 2, _dims[1] / 2
            z = _dims[2]
            d_w = req.diameter
            d_n = req.diameter_2
            cone_l = max(req.cone_length, 0.1)
            neck_l = max(req.neck_length, 0.1)
            # wide sections fill whatever Z remains after cone+neck
            wide_l = (z - 2 * cone_l - neck_l) / 2
            if wide_l < 0.1:
                # cone+neck over-fill Z: scale them down, keep their ratio, leave 0.1 nm each side
                available = z - 0.2
                total_cn = 2 * cone_l + neck_l
                cone_l = available * cone_l / total_cn
                neck_l = available * neck_l / total_cn
                wide_l = 0.1
            # segment centroids along z
            z0 = wide_l / 2
            z1 = wide_l + cone_l / 2
            z2 = wide_l + cone_l + neck_l / 2
            z3 = wide_l + cone_l + neck_l + cone_l / 2
            z4 = wide_l + cone_l + neck_l + cone_l + wide_l / 2
            pore.add_shape(
                pore.shape_cylinder(d_w, length=wide_l, centroid=[cx, cy, z0]),
                hydro=req.hydro_in,
            )
            pore.add_shape(
                pore.shape_cone(d_w, d_n, length=cone_l, centroid=[cx, cy, z1]),
                hydro=req.hydro_in,
            )
            pore.add_shape(
                pore.shape_cylinder(d_n, length=neck_l, centroid=[cx, cy, z2]),
                hydro=req.hydro_in,
            )
            pore.add_shape(
                pore.shape_cone(d_n, d_w, length=cone_l, centroid=[cx, cy, z3]),
                hydro=req.hydro_in,
            )
            pore.add_shape(
                pore.shape_cylinder(d_w, length=wide_l, centroid=[cx, cy, z4]),
                hydro=req.hydro_in,
            )
        elif req.shape == "parallel":
            cx, cy = _dims[0] / 2, _dims[1] / 2
            sep = req.diameter_2
            pore.add_shape(
                pore.shape_cylinder(req.diameter, centroid=[cx - sep / 2, cy, 0]),
                hydro=req.hydro_in,
            )
            pore.add_shape(
                pore.shape_cylinder(req.diameter, centroid=[cx + sep / 2, cy, 0]),
                hydro=req.hydro_in,
            )
        else:
            raise ValueError(f"Unknown shape: {req.shape}")
        job["progress"] = 55

        pore.prepare()
        job["progress"] = 65

        for att in req.attachments:
            mol, idx_map = _build_molecule(att)
            mount = idx_map.get(att.mount, att.mount)
            axis = [idx_map.get(i, i) for i in att.axis]
            if att.is_special:
                pore.attach_special(
                    mol, mount, axis, int(att.amount), symmetry=att.symmetry
                )
            else:
                pore.attach(mol, mount, axis, att.amount, att.surface, inp=att.inp)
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
                mol, _ = _build_molecule(att)
                gro_name = f"molecule_{idx + 1}_{att.mol_type}.gro"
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
        n = len(atoms)
        positions: list[np.ndarray | None] = [None] * n
        bonds: list[list[int]] = []

        # Place root atoms first
        for i, atom in enumerate(atoms):
            if atom.bond_to is None:
                raw = atom.pos or [0.0, 0.0, 0.0]
                positions[i] = np.array(raw, dtype=float) / 10.0  # Å → nm

        # Iteratively place children once their parent is placed
        # (handles forward references produced by BFS spanning trees)
        remaining = [i for i in range(n) if positions[i] is None]
        while remaining:
            progress = False
            still = []
            for i in remaining:
                parent = atoms[i].bond_to
                if parent is None or positions[parent] is None:
                    still.append(i)
                    continue
                r = atoms[i].r or 0.0
                th = math.radians(atoms[i].theta or 0.0)
                ph = math.radians(atoms[i].phi or 0.0)
                v = np.array(
                    [
                        r * math.sin(th) * math.cos(ph),
                        r * math.sin(th) * math.sin(ph),
                        r * math.cos(th),
                    ]
                )
                positions[i] = positions[parent] + v
                bonds.append([parent, i])
                progress = True
            if not progress:
                break  # disconnected atoms — place at origin
            remaining = still

        for i in range(n):
            if positions[i] is None:
                positions[i] = np.zeros(3)

        result_atoms = [
            {"type": atom.type, "pos": [round(float(p) * 10, 4) for p in positions[i]]}
            for i, atom in enumerate(atoms)
        ]
        return {"atoms": result_atoms, "bonds": bonds}
    except Exception as exc:
        raise HTTPException(422, detail=str(exc))


@app.get("/health")
async def health():
    return {"status": "ok"}


@app.get("/api/molecule/template")
async def molecule_template(name: str, length: int = 4, pos: int = 2):
    try:
        if name == "tms":
            mol = pms.gen.tms()
        elif name == "silanol":
            mol = pms.gen.silanol()
        else:
            raise HTTPException(400, f"Unknown template: {name}")
        data = _atoms_and_bonds(mol)
        # Shift atom 0 to origin so custom round-trips produce identical positions
        if data["atoms"]:
            ox, oy, oz = data["atoms"][0]["pos"]
            for a in data["atoms"]:
                a["pos"] = [
                    round(a["pos"][0] - ox, 4),
                    round(a["pos"][1] - oy, 4),
                    round(a["pos"][2] - oz, 4),
                ]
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
    JOBS[job_id] = {"status": "queued", "progress": 0, "req": req}
    bg.add_task(_run_generation, job_id, req)
    return {"job_id": job_id}


@app.get("/api/jobs/{job_id}")
async def job_status(job_id: str):
    job = JOBS.get(job_id)
    if not job:
        raise HTTPException(404, "Job not found")
    return job


def _generate_script(req: GenerateRequest) -> str:  # noqa: C901
    """Return a self-contained, well-commented Python script reproducing the pore."""

    # ── Pre-compute auto wide_l for the bottleneck comment ───────────────────
    z = req.dims[2]
    if req.shape == "bottleneck":
        _cl = max(req.cone_length, 0.1)
        _nl = max(req.neck_length, 0.1)
        _wl = (z - 2 * _cl - _nl) / 2
        if _wl < 0.1:
            _avail = z - 0.2
            _tot = 2 * _cl + _nl
            _cl = _avail * _cl / _tot
            _nl = _avail * _nl / _tot
            _wl = 0.1
        btn_wl = round(_wl, 4)

    n_amorph = (
        max(1, round(req.amorphous_degree * 20)) if req.amorphous_degree > 0 else 0
    )

    # ── Helper: emit a custom molecule block ─────────────────────────────────
    def custom_mol_lines(att: AttachmentDef) -> tuple[list[str], dict[int, int]]:
        """Return (lines, old_to_new) where old_to_new maps UI atom indices → PoreMS indices.

        Atoms are emitted in topological order (parent before child) so the
        generated script reproduces the same molecule regardless of forward references.
        """
        label = att.mol_name or "custom"
        short = att.mol_short[:4] if att.mol_short else "cst"
        out = [
            f"mol = pms.Molecule({label!r}, {short!r})",
            "# mol.add(element, bond_partner_index, r=bond_len_nm, theta=deg, phi=deg)",
        ]

        # Topological sort — same logic as _build_molecule
        src = att.atoms
        n = len(src)
        order: list[int] = []
        placed: set[int] = set()
        pending = list(range(n))
        while pending:
            progress = False
            still = []
            for i in pending:
                parent = src[i].bond_to
                if parent is None or parent in placed:
                    order.append(i)
                    placed.add(i)
                    progress = True
                else:
                    still.append(i)
            if not progress:
                order.extend(still)
                break
            pending = still
        old_to_new = {old: new for new, old in enumerate(order)}

        for new_idx, old_idx in enumerate(order):
            atom = src[old_idx]
            if atom.bond_to is None:
                pos = atom.pos or [0.0, 0.0, 0.0]
                out.append(f"mol.add({atom.type!r}, {pos!r})  # atom {new_idx}")
            else:
                parent = old_to_new[atom.bond_to]
                kwargs = f", r={atom.r!r}, theta={atom.theta!r}, phi={atom.phi!r}"
                out.append(
                    f"mol.add({atom.type!r}, {parent!r}{kwargs})  # atom {new_idx}"
                )

        return out, old_to_new

    # ── Shape name for comments ───────────────────────────────────────────────
    shape_label = {
        "cylinder": "Cylinder",
        "slit": "Slit",
        "cone": "Cone",
        "constriction": "Constriction",
        "bottleneck": "Bottleneck",
        "parallel": "Parallel channels",
    }.get(req.shape, req.shape)

    structure_cls = (
        "AlphaCristobalit" if req.structure == "alpha" else "BetaCristobalit"
    )
    structure_label = "α-Cristobalite" if req.structure == "alpha" else "β-Cristobalite"

    # ── Build script ─────────────────────────────────────────────────────────
    L = []

    def w(*args):
        L.extend(args)  # append lines

    w(
        '"""',
        "PoreMS pore generation script",
        "Auto-generated by PoreMS App — https://github.com/PoreMS/PoreMS",
        "",
        "Usage",
        "-----",
        "    pip install porems",
        "    python generate_pore.py",
        "",
        "Output files (written to the current directory)",
        "    pore.gro    — GROMACS coordinate file (positions of all atoms)",
        "    pore.itp    — GROMACS topology / force-field include file",
        "    surface.dat — surface site list with coordinates and normals",
        '"""',
        "",
        "import porems as pms",
        "",
        "",
    )

    # ── Parameters section ───────────────────────────────────────────────────
    w(
        "# " + "=" * 76,
        "# Parameters",
        "# " + "=" * 76,
        "# All user-configurable values are collected here so you can tweak the pore",
        "# without reading the generation code below.",
        "",
        "# ── Crystal structure ────────────────────────────────────────────────────────",
        f"# Starting crystal: {structure_label}",
        "# Alternatives: pms.AlphaCristobalit()  or  pms.BetaCristobalit()",
        f"STRUCTURE = pms.{structure_cls}()",
        "",
        "# Block dimensions [X, Y, Z] in nm.",
        "# The pore channel is drilled along the Z axis (set by DIRECTION).",
        "# Rule of thumb: X and Y should be at least 2–3 nm larger than the pore diameter",
        "# so that the silica walls have realistic thickness.",
        f"DIMS      = {req.dims!r}  # nm",
        f'DIRECTION = {req.direction!r}          # "x", "y", or "z"',
        "",
    )

    if req.amorphous_degree > 0:
        w(
            "# Structural disorder",
            "# 0.0 = perfect crystal, 1.0 = maximum amorphous disorder.",
            "# Each unit corresponds to one MCMC displacement pass over all atoms.",
            "# At 1.0 approximately 20 passes are run (~15 s for an 8×8×10 nm block).",
            f"AMORPHOUS = {req.amorphous_degree!r}  # → {n_amorph} MCMC passes",
            "",
        )
    else:
        w(
            "# Structural disorder — set to 0.0 for a perfect crystal (current setting).",
            "# Increase towards 1.0 to introduce amorphous disorder via MCMC atom displacement.",
            "AMORPHOUS = 0.0",
            "",
        )

    # Shape parameters
    w(
        "# ── Pore geometry ────────────────────────────────────────────────────────────",
        f"# Shape: {shape_label}",
    )
    if req.shape == "cylinder":
        w(
            f"DIAMETER  = {req.diameter!r}  # nm — pore diameter",
        )
    elif req.shape == "slit":
        w(
            f"HEIGHT    = {req.diameter!r}  # nm — gap between the two silica slabs",
        )
    elif req.shape == "cone":
        w(
            f"DIAM_IN   = {req.diameter!r}  # nm — diameter at the inlet (z = 0)",
            f"DIAM_OUT  = {req.diameter_2!r}  # nm — diameter at the outlet (z = Z)",
        )
    elif req.shape == "constriction":
        w(
            f"DIAM_WIDE = {req.diameter!r}  # nm — diameter at the ends",
            f"DIAM_MID  = {req.diameter_2!r}  # nm — diameter at the centre constriction",
        )
    elif req.shape == "bottleneck":
        w(
            "# Geometry (5 segments along Z): wide_cyl → cone → neck_cyl → cone → wide_cyl",
            f"DIAM_WIDE = {req.diameter!r}   # nm — diameter of the wide end cylinders",
            f"CONE_L    = {req.cone_length!r}   # nm — length of each transition cone",
            f"DIAM_NECK = {req.diameter_2!r}   # nm — diameter of the narrow neck",
            f"NECK_L    = {req.neck_length!r}   # nm — length of the neck cylinder",
            f"# Wide cylinder length is auto-computed: (Z − 2×CONE_L − NECK_L) / 2 = {btn_wl} nm",
        )
    elif req.shape == "parallel":
        w(
            f"DIAMETER  = {req.diameter!r}  # nm — diameter of each channel",
            f"SEPARATION = {req.diameter_2!r}  # nm — centre-to-centre distance between channels",
        )
    w("")

    # Surface chemistry parameters
    w(
        "# ── Surface chemistry ────────────────────────────────────────────────────────",
        "# Silanol (Si-OH) density on the pore interior surface.",
        "# Typical range: 2–8 µmol/m². Set to 0 for a fully siloxane-bridged surface.",
        f"HYDRO_IN = {req.hydro_in!r}  # µmol/m²",
        "",
    )
    w(
        "# Reservoir: silica slabs extending beyond the pore mouth along Z.",
        "# RESERVOIR = 0 → periodic boundary conditions (infinite pore, no exterior surface).",
        "# Set to a positive value (e.g. 2.0) to add exterior slabs with their own surface.",
        f"RESERVOIR = {req.reservoir!r}  # nm — reservoir length on each z-face; 0 = PBC",
        "",
        "# Silanol density on the exterior z-face surfaces (only used when RESERVOIR > 0).",
        "# Typical range: 2–8 µmol/m².",
        f"HYDRO_EX  = {req.hydro_ex!r}  # µmol/m²",
        "",
    )

    # Attachment parameters
    if req.attachments:
        w(
            "# ── Molecule attachments ─────────────────────────────────────────────────────",
            "# Each attachment defines one type of surface-grafted molecule.",
            "#",
            "# attach() parameters:",
            "#   mount_atom  — 0-indexed atom of the molecule that binds to the surface Si",
            "#   axis_atoms  — pair of atom indices [a, b] whose vector defines orientation",
            "#   amount      — surface coverage",
            "#   surface     — 'in' (pore interior) or 'ex' (exterior reservoir faces)",
            "#   inp         — 'molar' (µmol/m²) or 'number' (absolute count)",
            "#",
            "# attach_special() parameters:",
            "#   count       — total number of molecules to place along the z-axis",
            "#   symmetry    — 'point' (alternating sides) or 'mirror' (same side)",
            "",
        )

    # ── Generation code ──────────────────────────────────────────────────────
    w(
        "",
        "# " + "=" * 76,
        "# Generation — no edits needed below this line",
        "# " + "=" * 76,
        "",
        "# ── Build crystal block ──────────────────────────────────────────────────────",
        "# generate() tiles the minimal unit cell to fill DIMS.",
        "# The returned Molecule object holds all Si and O positions.",
        "crystal = STRUCTURE",
        "block = crystal.generate(DIMS, DIRECTION)",
        "",
        "pore = pms.PoreKit()",
        "pore.structure(block)",
        "pore.build()",
        "# build() detects Si–O bonds (expected length ≈ 0.155 nm) and constructs the",
        "# connectivity graph used for surface site assignment and molecule placement.",
    )

    # Amorphization
    if n_amorph > 0:
        w(
            "",
            "# ── Amorphize structure ──────────────────────────────────────────────────────",
            "# Each amorph() call performs one MCMC sweep: every bonded atom is moved by a",
            "# random displacement (≤ 0.05 nm) and the move is accepted only when all Si–O",
            "# bond lengths remain within [0.10, 0.20] nm.  Repeated sweeps accumulate",
            "# disorder while preserving local tetrahedral connectivity.",
            "_n_passes = round(AMORPHOUS * 20) if AMORPHOUS > 0 else 0",
            "for _ in range(_n_passes):",
            "    pore._pore.amorph(dist=0.05, accept=[0.10, 0.20], trials=100)",
        )

    # Reservoir / exterior — always emitted so the script works if RESERVOIR is changed
    w(
        "",
        "# ── Exterior reservoir ───────────────────────────────────────────────────────",
        "# exterior() breaks Si–O bonds at the z-faces and pads the block with silica",
        "# slabs of length RESERVOIR on each side.  Must be called BEFORE add_shape().",
        "# Skipped automatically when RESERVOIR = 0 (PBC mode).",
        "if RESERVOIR > 0:",
        "    pore.exterior(RESERVOIR, hydro=HYDRO_EX)",
    )

    # Shape
    w(
        "",
        f"# ── Carve pore shape: {shape_label} " + "─" * max(0, 60 - len(shape_label)),
        "# add_shape() removes all silica inside the defined volume.",
        "# hydro= sets the silanol density on the freshly exposed interior surface.",
    )
    if req.shape == "cylinder":
        w("pore.add_shape(pore.shape_cylinder(DIAMETER), hydro=HYDRO_IN)")
    elif req.shape == "slit":
        w("pore.add_shape(pore.shape_slit(HEIGHT), hydro=HYDRO_IN)")
    elif req.shape == "cone":
        w("pore.add_shape(pore.shape_cone(DIAM_IN, DIAM_OUT), hydro=HYDRO_IN)")
    elif req.shape == "constriction":
        w(
            "_cx, _cy = DIMS[0] / 2, DIMS[1] / 2",
            "_z = DIMS[2]",
            "# Two mirrored cones meeting at the centre",
            "pore.add_shape(pore.shape_cone(DIAM_WIDE, DIAM_MID, _z / 2, [_cx, _cy, _z / 4]), hydro=HYDRO_IN)",
            "pore.add_shape(pore.shape_cone(DIAM_MID, DIAM_WIDE, _z / 2, [_cx, _cy, 3 * _z / 4]), hydro=HYDRO_IN)",
        )
    elif req.shape == "bottleneck":
        w(
            "_cx, _cy = DIMS[0] / 2, DIMS[1] / 2",
            "_z = DIMS[2]",
            "# Wide cylinder length fills whatever Z remains after cone+neck sections",
            "_wide_l = max((_z - 2 * CONE_L - NECK_L) / 2, 0.1)",
            "# Segment centroids — midpoint of each segment along z",
            "_z0 = _wide_l / 2",
            "_z1 = _wide_l + CONE_L / 2",
            "_z2 = _wide_l + CONE_L + NECK_L / 2",
            "_z3 = _wide_l + CONE_L + NECK_L + CONE_L / 2",
            "_z4 = _wide_l + CONE_L + NECK_L + CONE_L + _wide_l / 2",
            "pore.add_shape(pore.shape_cylinder(DIAM_WIDE, length=_wide_l, centroid=[_cx, _cy, _z0]), hydro=HYDRO_IN)",
            "pore.add_shape(pore.shape_cone(DIAM_WIDE, DIAM_NECK, length=CONE_L, centroid=[_cx, _cy, _z1]), hydro=HYDRO_IN)",
            "pore.add_shape(pore.shape_cylinder(DIAM_NECK, length=NECK_L, centroid=[_cx, _cy, _z2]), hydro=HYDRO_IN)",
            "pore.add_shape(pore.shape_cone(DIAM_NECK, DIAM_WIDE, length=CONE_L, centroid=[_cx, _cy, _z3]), hydro=HYDRO_IN)",
            "pore.add_shape(pore.shape_cylinder(DIAM_WIDE, length=_wide_l, centroid=[_cx, _cy, _z4]), hydro=HYDRO_IN)",
        )
    elif req.shape == "parallel":
        w(
            "_cx, _cy = DIMS[0] / 2, DIMS[1] / 2",
            "pore.add_shape(pore.shape_cylinder(DIAMETER, centroid=[_cx - SEPARATION / 2, _cy, 0]), hydro=HYDRO_IN)",
            "pore.add_shape(pore.shape_cylinder(DIAMETER, centroid=[_cx + SEPARATION / 2, _cy, 0]), hydro=HYDRO_IN)",
        )

    w(
        "",
        "# ── Prepare surface ──────────────────────────────────────────────────────────",
        "# prepare() adds siloxane bridges across dangling Si–O bonds, classifies each",
        "# surface oxygen as interior ('in') or exterior ('ex'), and assigns outward",
        "# normal vectors used to orient grafted molecules.",
        "pore.prepare()",
    )

    # Attachments
    if req.attachments:
        w(
            "",
            "# ── Graft molecules ──────────────────────────────────────────────────────────",
        )
        for i, att in enumerate(req.attachments):
            label = att.mol_name or att.mol_type
            w("", f"# — Attachment {i + 1}: {label} —")
            mol_lines, idx_map = custom_mol_lines(att)
            w("# Custom molecule — all atoms are defined inline.")
            w(*mol_lines)

            if att.mol_name:
                w(f"mol.set_name({att.mol_name!r})")
            if att.mol_short:
                w(f"mol.set_short({att.mol_short[:4]!r})")

            mount = idx_map.get(att.mount, att.mount)
            axis = [idx_map.get(j, j) for j in att.axis]

            if att.is_special:
                symmetry_note = (
                    "alternating sides along z"
                    if att.symmetry == "point"
                    else "same side along z"
                )
                w(
                    f"# Catalyst-style placement: {int(att.amount)} molecules, {symmetry_note}.",
                    f"pore.attach_special(mol, {mount!r}, {axis!r}, {int(att.amount)!r},"
                    f" symmetry={att.symmetry!r})",
                )
            else:
                surface_note = (
                    "pore interior"
                    if att.surface == "in"
                    else "exterior reservoir faces"
                )
                inp_note = "µmol/m²" if att.inp == "molar" else "absolute count"
                w(
                    f"# Target: {att.amount} {inp_note} on the {surface_note}.",
                    f"pore.attach(mol, {mount!r}, {axis!r}, {att.amount!r},"
                    f" {att.surface!r}, inp={att.inp!r})",
                )

    w(
        "",
        "# ── Finalise and write output ────────────────────────────────────────────────",
        "# finalize() writes three files to the current directory:",
        "#   pore.gro    — atomic coordinates in GROMACS format",
        "#   pore.itp    — force-field topology (bonds, angles, exclusions)",
        "#   surface.dat — surface site coordinates, normals, and molecule assignments",
        "pore.finalize()",
        "",
    )

    return "\n".join(L)


@app.get("/api/jobs/{job_id}/script")
async def download_script(job_id: str):
    job = JOBS.get(job_id)
    if not job or job.get("status") != "done":
        raise HTTPException(404, "Not ready")
    req: GenerateRequest = job["req"]
    script = _generate_script(req)
    from fastapi.responses import Response

    return Response(
        content=script,
        media_type="text/x-python",
        headers={"Content-Disposition": 'attachment; filename="generate_pore.py"'},
    )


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
    hdr_font = Font(bold=True, color="FFFFFF", size=10)
    hdr_fill = PatternFill("solid", fgColor="1A2B45")
    sec_font = Font(bold=True, color="4A7CB5", size=9)
    sec_fill = PatternFill("solid", fgColor="0A1120")
    sub_font = Font(color="A8BDD4", size=10)
    val_font = Font(name="Courier New", size=10)
    empty_font = Font(color="2D4060", size=10)
    thin_border = Border(bottom=Side(style="thin", color="1E2D47"))

    # Header row
    for ci, c in enumerate(cols, 1):
        cell = ws.cell(row=1, column=ci, value=c)
        cell.font = hdr_font
        cell.fill = hdr_fill
        cell.alignment = Alignment(
            horizontal="right" if ci > 1 else "left", vertical="center"
        )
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
            cell = ws.cell(
                row=ri,
                column=ci,
                value=display if not is_sec else (prop.strip() if ci == 1 else ""),
            )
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
        mol, _ = _build_molecule(att)
        filename = f"{mol.get_short().lower()}.gro"
        return PlainTextResponse(
            _mol_to_gro(mol),
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )
    except Exception as exc:
        raise HTTPException(422, detail=str(exc))


def _parse_gro_atoms(text: str) -> list[dict]:
    """Parse a GRO file and return atoms with internal coordinates (bond_to, r, θ, φ).

    Bonds are detected by covalent-radius distance, then a BFS spanning tree
    converts Cartesian positions to PoreMS-style internal coordinates.
    """
    lines = text.strip().splitlines()
    n = int(lines[1].strip())
    elems: list[str] = []
    positions_nm: list[np.ndarray] = []
    for line in lines[2 : 2 + n]:
        atom_name = line[10:15].strip()
        x, y, z = float(line[20:28]), float(line[28:36]), float(line[36:44])
        elem = re.sub(r"[^A-Za-z]", "", atom_name) or "C"
        elem = elem[0].upper() + elem[1:].lower() if len(elem) > 1 else elem.upper()
        elems.append(elem)
        positions_nm.append(np.array([x, y, z]))

    if not positions_nm:
        return []

    # Shift origin to first atom
    origin = positions_nm[0].copy()
    positions_nm = [p - origin for p in positions_nm]

    # Detect bonds by covalent radius sum (same method as _atoms_and_bonds)
    bonds: list[list[int]] = []
    for i in range(n):
        for j in range(i + 1, n):
            ri = _COV_RADII.get(elems[i], 0.09)
            rj = _COV_RADII.get(elems[j], 0.09)
            d = float(np.linalg.norm(positions_nm[i] - positions_nm[j]))
            if d < (ri + rj) * 1.3:
                bonds.append([i, j])

    ic = _internal_coords(positions_nm, bonds)

    atoms = []
    for i, elem in enumerate(elems):
        entry: dict = {"type": elem}
        entry.update(ic[i])
        entry["pos"] = [0.0, 0.0, 0.0] if ic[i]["bond_to"] is None else None
        atoms.append(entry)
    return atoms


@app.post("/api/molecule/from-gro")
async def gro_to_atoms(file: UploadFile = File(...)):
    try:
        text = (await file.read()).decode("utf-8")
        atoms = _parse_gro_atoms(text)
        return {"atoms": atoms}
    except Exception as exc:
        raise HTTPException(422, detail=str(exc))


@app.get("/api/library")
async def get_library():
    molecules = [
        {"id": "__tms__", "name": "TMS", "category": "Built-in"},
        {"id": "__silanol__", "name": "Silanol", "category": "Built-in"},
    ]

    if not TOPOLOGIES_PATH.exists():
        return {"available": False, "molecules": molecules}

    # Surface — one entry per subfolder, prefer <name>.gro
    surface_dir = TOPOLOGIES_PATH / "Surface"
    if surface_dir.exists():
        for mol_dir in sorted(surface_dir.iterdir()):
            if not mol_dir.is_dir():
                continue
            gros = list(mol_dir.glob("*.gro"))
            gro = next(
                (f for f in gros if f.stem == mol_dir.name), gros[0] if gros else None
            )
            if gro:
                molecules.append(
                    {
                        "id": gro.relative_to(TOPOLOGIES_PATH).as_posix(),
                        "name": _SURFACE_NAMES.get(
                            mol_dir.name.lower(), mol_dir.name.replace("_", " ").title()
                        ),
                        "category": "Surface",
                    }
                )

    # Cyclodextrin — grafted variants only (grid_* subfolders)
    cd_dir = TOPOLOGIES_PATH / "Cyclodextrin"
    if cd_dir.exists():
        for size_dir in sorted(cd_dir.iterdir()):
            if not size_dir.is_dir() or size_dir.name not in _CD_GREEK:
                continue
            for variant_dir in sorted(size_dir.iterdir()):
                if not variant_dir.is_dir() or not variant_dir.name.startswith("grid_"):
                    continue
                gros = list(variant_dir.glob("*.gro"))
                if gros:
                    label = variant_dir.name.replace("grid_", "").capitalize()
                    molecules.append(
                        {
                            "id": gros[0].relative_to(TOPOLOGIES_PATH).as_posix(),
                            "name": f"{_CD_GREEK[size_dir.name]}-CD ({label})",
                            "category": "Cyclodextrin",
                        }
                    )

    # Catalysts
    cat_dir = TOPOLOGIES_PATH / "Catalyst"
    if cat_dir.exists():
        for mol_dir in sorted(cat_dir.iterdir()):
            if not mol_dir.is_dir() or mol_dir.name not in ("cata", "catabm"):
                continue
            gros = list(mol_dir.glob("*.gro"))
            gro = next(
                (f for f in gros if f.stem == mol_dir.name), gros[0] if gros else None
            )
            if gro:
                molecules.append(
                    {
                        "id": gro.relative_to(TOPOLOGIES_PATH).as_posix(),
                        "name": _SURFACE_NAMES.get(mol_dir.name.lower(), mol_dir.name),
                        "category": "Catalyst",
                    }
                )

    return {"available": True, "molecules": molecules}


@app.get("/api/library/load")
async def load_library_molecule(id: str):
    # Built-in PoreMS molecules
    if id == "__tms__":
        mol = pms.gen.tms()
        data = _atoms_and_bonds(mol)
        positions_nm = [np.array([v / 10 for v in a["pos"]]) for a in data["atoms"]]
        ic = _internal_coords(positions_nm, data["bonds"])
        atoms = [
            {
                "type": data["atoms"][i]["type"],
                **ic[i],
                "pos": [0.0, 0.0, 0.0] if ic[i]["bond_to"] is None else None,
            }
            for i in range(len(data["atoms"]))
        ]
        return {"atoms": atoms, "name": "TMS"}
    if id == "__silanol__":
        mol = pms.gen.silanol()
        data = _atoms_and_bonds(mol)
        positions_nm = [np.array([v / 10 for v in a["pos"]]) for a in data["atoms"]]
        ic = _internal_coords(positions_nm, data["bonds"])
        atoms = [
            {
                "type": data["atoms"][i]["type"],
                **ic[i],
                "pos": [0.0, 0.0, 0.0] if ic[i]["bond_to"] is None else None,
            }
            for i in range(len(data["atoms"]))
        ]
        return {"atoms": atoms, "name": "Silanol"}

    try:
        target = (TOPOLOGIES_PATH / id).resolve()
        topo_root = TOPOLOGIES_PATH.resolve()
        if not str(target).startswith(str(topo_root)):
            raise HTTPException(403, "Access denied")
        if not target.exists() or target.suffix != ".gro":
            raise HTTPException(404, "File not found")
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(400, str(exc))

    atoms = _parse_gro_atoms(target.read_text())
    return {"atoms": atoms, "name": target.stem}
