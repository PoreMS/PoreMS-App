"""
API integration tests.  Run from the PoreMS_App root:

    pytest tests/ -v
"""

import math
import sys
from pathlib import Path

from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).parent.parent))
from main import app

client = TestClient(app)


# ── helpers ───────────────────────────────────────────────────────────────────


def dist3(a, b):
    return math.sqrt(sum((x - y) ** 2 for x, y in zip(a, b)))


# ── health ────────────────────────────────────────────────────────────────────


class TestHealth:
    def test_ok(self):
        r = client.get("/health")
        assert r.status_code == 200
        assert r.json() == {"status": "ok"}


# ── template endpoint ─────────────────────────────────────────────────────────


class TestTemplate:
    def test_tms_atom_count(self):
        r = client.get("/api/molecule/template?name=tms")
        assert r.status_code == 200
        # Si + O + Si + 3C + 9H = 15
        assert len(r.json()["atoms"]) == 15

    def test_tms_has_internal_coords(self):
        r = client.get("/api/molecule/template?name=tms")
        ic = r.json()["internal"]
        assert len(ic) == 15
        assert ic[0]["bond_to"] is None  # root has no parent
        assert ic[1]["bond_to"] == 0  # O bonds to Si

    def test_tms_methyl_phi_distinct(self):
        """Three methyl carbons must have different phi values (not all 0°)."""
        ic = client.get("/api/molecule/template?name=tms").json()["internal"]
        phi3, phi4, phi5 = ic[3]["phi"], ic[4]["phi"], ic[5]["phi"]
        assert phi3 != phi4
        assert phi4 != phi5
        assert phi3 != phi5

    def test_silanol_atoms(self):
        r = client.get("/api/molecule/template?name=silanol")
        assert r.status_code == 200
        data = r.json()
        assert len(data["atoms"]) == 3
        assert [a["type"] for a in data["atoms"]] == ["Si", "O", "H"]

    def test_unknown_template_returns_400(self):
        r = client.get("/api/molecule/template?name=nonexistent")
        assert r.status_code == 400


# ── preview endpoint ──────────────────────────────────────────────────────────


class TestPreview:
    def test_single_atom(self):
        r = client.post(
            "/api/molecule/preview",
            json=[
                {
                    "type": "Si",
                    "bond_to": None,
                    "pos": [0.0, 0.0, 0.0],
                    "r": None,
                    "theta": None,
                    "phi": None,
                },
            ],
        )
        assert r.status_code == 200
        data = r.json()
        assert len(data["atoms"]) == 1
        assert data["atoms"][0]["type"] == "Si"

    def test_two_atoms_bond_length(self):
        """r=0.164 nm should produce a 1.64 Å Si-O distance."""
        r = client.post(
            "/api/molecule/preview",
            json=[
                {
                    "type": "Si",
                    "bond_to": None,
                    "pos": [0.0, 0.0, 0.0],
                    "r": None,
                    "theta": None,
                    "phi": None,
                },
                {
                    "type": "O",
                    "bond_to": 0,
                    "pos": None,
                    "r": 0.164,
                    "theta": 0.0,
                    "phi": 0.0,
                },
            ],
        )
        assert r.status_code == 200
        atoms = r.json()["atoms"]
        assert abs(dist3(atoms[0]["pos"], atoms[1]["pos"]) - 1.64) < 0.05

    def test_forward_reference_handled(self):
        """Atom 1 has bond_to=2 (parent appears later in list) — must not 422."""
        r = client.post(
            "/api/molecule/preview",
            json=[
                {
                    "type": "Si",
                    "bond_to": None,
                    "pos": [0.0, 0.0, 0.0],
                    "r": None,
                    "theta": None,
                    "phi": None,
                },
                {
                    "type": "C",
                    "bond_to": 2,
                    "pos": None,
                    "r": 0.15,
                    "theta": 90.0,
                    "phi": 180.0,
                },
                {
                    "type": "O",
                    "bond_to": 0,
                    "pos": None,
                    "r": 0.164,
                    "theta": 0.0,
                    "phi": 0.0,
                },
            ],
        )
        assert r.status_code == 200
        assert len(r.json()["atoms"]) == 3

    def test_exotic_atom_types_accepted(self):
        """Ru, Cl — preview bypasses PoreMS so these must not 422."""
        r = client.post(
            "/api/molecule/preview",
            json=[
                {
                    "type": "Ru",
                    "bond_to": None,
                    "pos": [0.0, 0.0, 0.0],
                    "r": None,
                    "theta": None,
                    "phi": None,
                },
                {
                    "type": "Cl",
                    "bond_to": 0,
                    "pos": None,
                    "r": 0.23,
                    "theta": 90.0,
                    "phi": 0.0,
                },
            ],
        )
        assert r.status_code == 200


# ── round-trip: internal coords → custom preview ─────────────────────────────


class TestRoundTrip:
    """
    Fetch a preset, extract internal coords, rebuild via /preview, compare
    positions.  A failure here means the editor would show a broken molecule
    after loading from library.
    """

    def _roundtrip(self, name: str, tol: float = 0.3) -> None:
        data = client.get(f"/api/molecule/template?name={name}").json()
        custom = [
            {
                "type": a["type"],
                "bond_to": ic["bond_to"],
                "pos": [0.0, 0.0, 0.0] if ic["bond_to"] is None else None,
                "r": ic["r"],
                "theta": ic["theta"],
                "phi": ic["phi"],
            }
            for a, ic in zip(data["atoms"], data["internal"])
        ]
        preview = client.post("/api/molecule/preview", json=custom).json()
        assert len(preview["atoms"]) == len(data["atoms"])
        for i, (orig, recon) in enumerate(zip(data["atoms"], preview["atoms"])):
            d = dist3(orig["pos"], recon["pos"])
            assert d < tol, (
                f"{name} atom {i} ({orig['type']}): {d:.4f} Å drift "
                f"(orig={orig['pos']}, recon={recon['pos']})"
            )

    def test_tms(self):
        self._roundtrip("tms")

    def test_silanol(self):
        self._roundtrip("silanol")

    def test_tms_methyls_distinct(self):
        """After round-trip the three methyl C atoms must not overlap (> 1 Å apart)."""
        data = client.get("/api/molecule/template?name=tms").json()
        custom = [
            {
                "type": a["type"],
                "bond_to": ic["bond_to"],
                "pos": [0.0, 0.0, 0.0] if ic["bond_to"] is None else None,
                "r": ic["r"],
                "theta": ic["theta"],
                "phi": ic["phi"],
            }
            for a, ic in zip(data["atoms"], data["internal"])
        ]
        atoms = client.post("/api/molecule/preview", json=custom).json()["atoms"]
        c_pos = [a["pos"] for a in atoms if a["type"] == "C"]
        assert len(c_pos) == 3
        for i in range(3):
            for j in range(i + 1, 3):
                assert dist3(c_pos[i], c_pos[j]) > 1.0, (
                    f"C atoms {i} and {j} overlap — phi values collapsed"
                )


# ── GRO download / upload ─────────────────────────────────────────────────────


class TestGro:
    _TMS_PAYLOAD = {
        "mol_type": "tms",
        "length": 4,
        "pos_k": 2,
        "atoms": [],
        "mount": 0,
        "axis": [0, 1],
        "amount": 100,
        "inp": "num",
        "surface": "in",
    }

    def test_download_tms_atom_count(self):
        r = client.post("/api/molecule/gro", json=self._TMS_PAYLOAD)
        assert r.status_code == 200
        n = int(r.text.strip().splitlines()[1].strip())
        assert n == 15

    def test_download_has_content_disposition(self):
        r = client.post("/api/molecule/gro", json=self._TMS_PAYLOAD)
        assert "attachment" in r.headers.get("content-disposition", "")

    def test_upload_roundtrip_atom_count(self):
        gro = client.post("/api/molecule/gro", json=self._TMS_PAYLOAD).text
        r = client.post(
            "/api/molecule/from-gro",
            files={"file": ("tms.gro", gro.encode(), "chemical/x-gro")},
        )
        assert r.status_code == 200
        assert len(r.json()["atoms"]) == 15

    def test_upload_first_atom_at_origin(self):
        gro = client.post("/api/molecule/gro", json=self._TMS_PAYLOAD).text
        r = client.post(
            "/api/molecule/from-gro",
            files={"file": ("tms.gro", gro.encode(), "chemical/x-gro")},
        )
        pos0 = r.json()["atoms"][0]["pos"]
        assert all(abs(v) < 1e-5 for v in pos0), f"First atom not at origin: {pos0}"

    def test_upload_silanol(self):
        payload = {**self._TMS_PAYLOAD, "mol_type": "silanol"}
        gro = client.post("/api/molecule/gro", json=payload).text
        r = client.post(
            "/api/molecule/from-gro",
            files={"file": ("sl.gro", gro.encode(), "chemical/x-gro")},
        )
        assert r.status_code == 200
        assert len(r.json()["atoms"]) == 3

    def test_download_custom_atoms(self):
        """Custom atom list (mol_type=custom) should produce a valid GRO."""
        payload = {
            "mol_type": "custom",
            "atoms": [
                {
                    "type": "Si",
                    "bond_to": None,
                    "pos": [0.0, 0.0, 0.0],
                    "r": None,
                    "theta": None,
                    "phi": None,
                },
                {
                    "type": "O",
                    "bond_to": 0,
                    "pos": None,
                    "r": 0.164,
                    "theta": 109.5,
                    "phi": 0.0,
                },
                {
                    "type": "H",
                    "bond_to": 1,
                    "pos": None,
                    "r": 0.096,
                    "theta": 109.5,
                    "phi": 120.0,
                },
            ],
            "length": 4,
            "pos_k": 2,
            "mount": 0,
            "axis": [0, 1],
            "amount": 100,
            "inp": "num",
            "surface": "in",
        }
        r = client.post("/api/molecule/gro", json=payload)
        assert r.status_code == 200
        n = int(r.text.strip().splitlines()[1].strip())
        assert n == 3


# ── library endpoints ─────────────────────────────────────────────────────────


class TestLibrary:
    def test_response_structure(self):
        r = client.get("/api/library")
        assert r.status_code == 200
        data = r.json()
        assert "available" in data
        assert "molecules" in data
        assert isinstance(data["molecules"], list)

    def test_builtins_always_present(self):
        """TMS and Silanol are built-in — always returned regardless of topology folder."""
        ids = [m["id"] for m in client.get("/api/library").json()["molecules"]]
        assert "__tms__" in ids
        assert "__silanol__" in ids

    def test_builtin_categories(self):
        mols = {m["id"]: m for m in client.get("/api/library").json()["molecules"]}
        assert mols["__tms__"]["category"] == "Built-in"
        assert mols["__silanol__"]["category"] == "Built-in"

    def test_load_tms(self):
        r = client.get("/api/library/load?id=__tms__")
        assert r.status_code == 200
        data = r.json()
        assert data["name"] == "TMS"
        assert len(data["atoms"]) == 15
        # Root atom at origin
        assert all(abs(v) < 1e-5 for v in data["atoms"][0]["pos"])

    def test_load_silanol(self):
        r = client.get("/api/library/load?id=__silanol__")
        assert r.status_code == 200
        data = r.json()
        assert data["name"] == "Silanol"
        assert len(data["atoms"]) == 3

    def test_load_tms_internal_coords_complete(self):
        """Every non-root atom must have r, theta, phi set."""
        atoms = client.get("/api/library/load?id=__tms__").json()["atoms"]
        assert atoms[0]["bond_to"] is None
        for a in atoms[1:]:
            assert a["bond_to"] is not None
            assert a["r"] is not None and a["r"] > 0
            assert a["theta"] is not None
            assert a["phi"] is not None

    def test_path_traversal_blocked(self):
        for evil_id in ["../../etc/passwd", "../main.py"]:
            r = client.get(f"/api/library/load?id={evil_id}")
            assert r.status_code in (400, 403, 404), (
                f"Expected 4xx for id={evil_id!r}, got {r.status_code}"
            )

    def test_nonexistent_file_returns_4xx(self):
        r = client.get("/api/library/load?id=Surface/doesnotexist/mol.gro")
        assert r.status_code in (403, 404)
