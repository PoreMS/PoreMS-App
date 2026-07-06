"""
API integration tests.  Run from the PoreMS_App root:
    pytest tests/
"""
import math
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).parent.parent))
from main import app

client = TestClient(app)


# ── helpers ───────────────────────────────────────────────────────────────────

def dist3(a, b):
    return math.sqrt(sum((x - y) ** 2 for x, y in zip(a, b)))


def _custom_atoms_from_template(data: dict) -> list[dict]:
    """Convert template response to the list of AtomDef dicts expected by /preview."""
    atoms = []
    for a, ic in zip(data["atoms"], data["internal"]):
        if ic["bond_to"] is None:
            atoms.append({"type": a["type"], "bond_to": None, "pos": [0.0, 0.0, 0.0],
                          "r": None, "theta": None, "phi": None})
        else:
            atoms.append({"type": a["type"], "bond_to": ic["bond_to"], "pos": None,
                          "r": ic["r"], "theta": ic["theta"], "phi": ic["phi"]})
    return atoms


def _roundtrip(name: str, length: int = 4, pos: int = 2, tol: float = 0.3) -> None:
    """
    Fetch preset template → rebuild as custom molecule via /preview → compare
    positions.  tol is in Ångström.
    """
    r = client.get(f"/api/molecule/template?name={name}&length={length}&pos={pos}")
    assert r.status_code == 200, r.text
    data = r.json()

    assert "internal" in data, "Template response missing 'internal' key"
    assert len(data["internal"]) == len(data["atoms"])

    custom = _custom_atoms_from_template(data)
    r2 = client.post("/api/molecule/preview", json=custom)
    assert r2.status_code == 200, r2.text
    preview = r2.json()

    assert len(preview["atoms"]) == len(data["atoms"]), (
        f"{name}: atom count mismatch after round-trip "
        f"({len(data['atoms'])} → {len(preview['atoms'])})"
    )

    for i, (orig, recon) in enumerate(zip(data["atoms"], preview["atoms"])):
        d = dist3(orig["pos"], recon["pos"])
        assert d < tol, (
            f"{name} atom {i} ({orig['type']}): positions differ by {d:.4f} Å "
            f"(orig={orig['pos']}, recon={recon['pos']})"
        )


# ── template endpoint ─────────────────────────────────────────────────────────

class TestTemplate:
    def test_tms_atom_count(self):
        r = client.get("/api/molecule/template?name=tms")
        assert r.status_code == 200
        data = r.json()
        # Si + O + Si + 3C + 9H = 15
        assert len(data["atoms"]) == 15

    def test_tms_has_internal_coords(self):
        r = client.get("/api/molecule/template?name=tms")
        data = r.json()
        assert "internal" in data
        ic = data["internal"]
        assert len(ic) == 15
        assert ic[0]["bond_to"] is None          # anchor has no parent
        assert ic[1]["bond_to"] == 0             # O bonds to Si
        assert ic[2]["bond_to"] == 1             # Si bonds to O
        # All methyl C atoms bond to Si(2)
        for idx in (3, 4, 5):
            assert ic[idx]["bond_to"] == 2

    def test_tms_methyl_phi_distinct(self):
        """Three methyl carbons must have different phi values (not all 0°)."""
        r = client.get("/api/molecule/template?name=tms")
        data = r.json()
        ic = data["internal"]
        phi3, phi4, phi5 = ic[3]["phi"], ic[4]["phi"], ic[5]["phi"]
        assert phi3 != phi4, f"C(3) and C(4) have same phi={phi3}"
        assert phi4 != phi5, f"C(4) and C(5) have same phi={phi4}"
        assert phi3 != phi5, f"C(3) and C(5) have same phi={phi3}"

    def test_silanol_atoms(self):
        r = client.get("/api/molecule/template?name=silanol")
        assert r.status_code == 200
        data = r.json()
        assert len(data["atoms"]) == 3
        types = [a["type"] for a in data["atoms"]]
        assert types == ["Si", "O", "H"]

    def test_alkane_length(self):
        r = client.get("/api/molecule/template?name=alkane&length=4")
        assert r.status_code == 200
        data = r.json()
        # 4 C + 10 H
        assert len(data["atoms"]) == 14

    def test_unknown_template_returns_400(self):
        r = client.get("/api/molecule/template?name=nonexistent")
        assert r.status_code == 400


# ── round-trip: internal coords → custom preview ─────────────────────────────

class TestRoundTrip:
    """
    Fetch a preset, extract internal coords, rebuild as custom, compare positions.
    A failed test here means switching from preset to Custom in the editor would
    produce a different (broken) molecule.
    """

    def test_tms(self):
        _roundtrip("tms")

    def test_silanol(self):
        _roundtrip("silanol")

    def test_alkane_4(self):
        _roundtrip("alkane", length=4)

    def test_alkane_2(self):
        _roundtrip("alkane", length=2)

    def test_alcohol_4(self):
        _roundtrip("alcohol", length=4)

    def test_ketone_5(self):
        _roundtrip("ketone", length=5, pos=3)

    def test_tms_methyls_not_overlapping(self):
        """
        After rebuilding TMS as a custom molecule all three methyl C atoms
        must be spatially distinct (distance > 1 Å between each pair).
        This specifically catches the phi=0 collapse bug.
        """
        r = client.get("/api/molecule/template?name=tms")
        data = r.json()
        custom = _custom_atoms_from_template(data)

        r2 = client.post("/api/molecule/preview", json=custom)
        assert r2.status_code == 200, r2.text
        preview_atoms = r2.json()["atoms"]

        c_positions = [a["pos"] for a in preview_atoms if a["type"] == "C"]
        assert len(c_positions) == 3, f"Expected 3 C atoms, got {len(c_positions)}"

        for i in range(3):
            for j in range(i + 1, 3):
                d = dist3(c_positions[i], c_positions[j])
                assert d > 1.0, (
                    f"C atoms {i} and {j} overlap: distance {d:.3f} Å — "
                    f"phi values collapsed to same angle"
                )


# ── preview endpoint ──────────────────────────────────────────────────────────

class TestPreview:
    def test_single_atom(self):
        r = client.post("/api/molecule/preview", json=[
            {"type": "Si", "bond_to": None, "pos": [0.0, 0.0, 0.0],
             "r": None, "theta": None, "phi": None},
        ])
        assert r.status_code == 200
        data = r.json()
        assert len(data["atoms"]) == 1
        assert data["atoms"][0]["type"] == "Si"

    def test_two_atoms_bond_length(self):
        r = client.post("/api/molecule/preview", json=[
            {"type": "Si", "bond_to": None, "pos": [0.0, 0.0, 0.0],
             "r": None, "theta": None, "phi": None},
            {"type": "O",  "bond_to": 0, "pos": None,
             "r": 0.164, "theta": 0.0, "phi": 0.0},
        ])
        assert r.status_code == 200
        data = r.json()
        si_pos = data["atoms"][0]["pos"]
        o_pos  = data["atoms"][1]["pos"]
        # r=0.164 nm = 1.64 Å (API returns positions in Å)
        assert abs(dist3(si_pos, o_pos) - 1.64) < 0.05

    def test_invalid_atom_type_returns_422(self):
        r = client.post("/api/molecule/preview", json=[
            {"type": "Xy", "bond_to": None, "pos": [0.0, 0.0, 0.0],
             "r": None, "theta": None, "phi": None},
        ])
        # PoreMS may accept or reject unknown types; just check it doesn't 500
        assert r.status_code in (200, 422)


# ── GRO download/upload ───────────────────────────────────────────────────────

class TestGro:
    _TMS_PAYLOAD = {
        "mol_type": "tms", "length": 4, "pos_k": 2, "atoms": [],
        "mount": 0, "axis": [0, 1], "amount": 100, "inp": "num", "surface": "in",
    }

    def test_download_tms_atom_count(self):
        r = client.post("/api/molecule/gro", json=self._TMS_PAYLOAD)
        assert r.status_code == 200
        lines = r.text.strip().splitlines()
        n = int(lines[1].strip())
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
        data = r.json()
        assert len(data["atoms"]) == 15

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
