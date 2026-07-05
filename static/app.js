import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

// ── State ─────────────────────────────────────────────────────────────────────

const S = {
  step: 1,
  structure: 'alpha',
  dims: [4, 4, 4],
  direction: 'z',
  shape: 'cylinder',
  diameter: 2.0,
  diameter_2: 1.0,
  reservoir: 0,
  hydroIn: 0,
  hydroEx: 0,
  attachments: [],
  jobId: null,
  pollTimer: null,
};

let attIdSeq = 0;

// ── Step navigation ───────────────────────────────────────────────────────────

window.goStep = function(n) {
  document.querySelectorAll('.step-section').forEach(el => el.classList.remove('active'));
  document.getElementById(`step-${n}`).classList.add('active');

  document.querySelectorAll('.step-item').forEach((el, i) => {
    el.classList.remove('active', 'done');
    if (i + 1 < n) el.classList.add('done');
    if (i + 1 === n) el.classList.add('active');
  });

  // Swap checkmark for done steps
  document.querySelectorAll('.step-item.done .step-dot').forEach(dot => {
    if (!dot.dataset.orig) dot.dataset.orig = dot.textContent;
    dot.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="M20 6L9 17l-5-5"/></svg>`;
  });
  document.querySelectorAll('.step-item:not(.done) .step-dot').forEach(dot => {
    if (dot.dataset.orig) dot.textContent = dot.dataset.orig;
  });

  S.step = n;
  if (n === 4) buildSummary();
};

// ── Selection grids ───────────────────────────────────────────────────────────

document.getElementById('structure-grid').addEventListener('click', e => {
  const card = e.target.closest('.sel-card');
  if (!card) return;
  document.querySelectorAll('#structure-grid .sel-card').forEach(c => c.classList.remove('selected'));
  card.classList.add('selected');
  S.structure = card.dataset.val;
});

document.getElementById('shape-grid').addEventListener('click', e => {
  const card = e.target.closest('.sel-card');
  if (!card) return;
  document.querySelectorAll('#shape-grid .sel-card').forEach(c => c.classList.remove('selected'));
  card.classList.add('selected');
  S.shape = card.dataset.val;
});

document.getElementById('direction-ctrl').addEventListener('click', e => {
  const btn = e.target.closest('.seg-btn');
  if (!btn) return;
  document.querySelectorAll('#direction-ctrl .seg-btn').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  S.direction = btn.dataset.val;
});

// ── Dimension inputs ──────────────────────────────────────────────────────────

['x','y','z'].forEach((ax, i) => {
  document.getElementById(`dim-${ax}`).addEventListener('input', e => {
    S.dims[i] = parseFloat(e.target.value) || 4;
  });
});

['reservoir','hydro-in','hydro-ex'].forEach(id => {
  document.getElementById(id).addEventListener('input', e => {
    const v = parseFloat(e.target.value) || 0;
    if (id === 'reservoir') S.reservoir = v;
    if (id === 'hydro-in')  S.hydroIn = v;
    if (id === 'hydro-ex')  S.hydroEx = v;
  });
});

// ── Attachments ───────────────────────────────────────────────────────────────

window.addAttachment = function() {
  const att = {
    id: ++attIdSeq,
    mol_type: 'tms',
    length: 4,
    pos_k: 2,
    atoms: [],
    mount: 0,
    axis: [0, 1],
    amount: 100,
    inp: 'num',
    surface: 'in',
  };
  S.attachments.push(att);
  renderAttachments();
};

window.removeAttachment = function(id) {
  S.attachments = S.attachments.filter(a => a.id !== id);
  renderAttachments();
};

window.openEditorFor = function(id) {
  const att = S.attachments.find(a => a.id === id);
  if (!att) return;
  openEditor(att);
};

function renderAttachments() {
  const list = document.getElementById('attachment-list');
  const empty = document.getElementById('attachment-empty');

  if (S.attachments.length === 0) {
    list.innerHTML = '';
    empty.classList.remove('hidden');
    return;
  }
  empty.classList.add('hidden');

  list.innerHTML = S.attachments.map(att => `
    <div class="att-card" id="att-card-${att.id}">
      <div class="d-flex justify-content-between align-items-center mb-3">
        <span class="fw-semibold small" style="color:#90CAF9">Attachment #${att.id}</span>
        <div class="d-flex gap-2">
          <button class="btn btn-outline-secondary btn-sm d-inline-flex align-items-center gap-1" onclick="openEditorFor(${att.id})">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
            Edit
          </button>
          <button class="btn btn-outline-danger btn-sm" onclick="removeAttachment(${att.id})">Remove</button>
        </div>
      </div>
      <div class="row g-2 mb-2">
        <div class="col-12 col-sm-4">
          <label class="form-label small text-secondary mb-1">Molecule</label>
          <select class="form-select form-select-sm" onchange="updateAtt(${att.id},'mol_type',this.value)">
            ${['tms','silanol','alkane','alcohol','ketone','custom'].map(t =>
              `<option value="${t}" ${att.mol_type===t?'selected':''}>${t.charAt(0).toUpperCase()+t.slice(1)}</option>`
            ).join('')}
          </select>
        </div>
        ${['alkane','alcohol','ketone'].includes(att.mol_type) ? `
        <div class="col-6 col-sm-4">
          <label class="form-label small text-secondary mb-1">Length (n)</label>
          <input type="number" class="form-control form-control-sm" value="${att.length}" min="1" max="20" onchange="updateAtt(${att.id},'length',+this.value)">
        </div>` : ''}
        ${att.mol_type==='ketone' ? `
        <div class="col-6 col-sm-4">
          <label class="form-label small text-secondary mb-1">Keto pos</label>
          <input type="number" class="form-control form-control-sm" value="${att.pos_k}" min="1" max="${att.length-1}" onchange="updateAtt(${att.id},'pos_k',+this.value)">
        </div>` : ''}
      </div>
      <div class="row g-2 mb-2">
        <div class="col-6 col-sm-4">
          <label class="form-label small text-secondary mb-1">Amount</label>
          <input type="number" class="form-control form-control-sm" value="${att.amount}" min="0" step="10" onchange="updateAtt(${att.id},'amount',+this.value)">
        </div>
        <div class="col-6 col-sm-4">
          <label class="form-label small text-secondary mb-1">Unit</label>
          <select class="form-select form-select-sm" onchange="updateAtt(${att.id},'inp',this.value)">
            <option value="num"    ${att.inp==='num'    ?'selected':''}>Count</option>
            <option value="molar"  ${att.inp==='molar'  ?'selected':''}>Molar</option>
            <option value="percent"${att.inp==='percent'?'selected':''}>Percent</option>
          </select>
        </div>
        <div class="col-6 col-sm-4">
          <label class="form-label small text-secondary mb-1">Surface</label>
          <select class="form-select form-select-sm" onchange="updateAtt(${att.id},'surface',this.value)">
            <option value="in" ${att.surface==='in' ?'selected':''}>Interior</option>
            <option value="ex" ${att.surface==='ex' ?'selected':''}>Exterior</option>
            <option value="all"${att.surface==='all'?'selected':''}>All</option>
          </select>
        </div>
      </div>
      <div class="row g-2">
        <div class="col-4">
          <label class="form-label small text-secondary mb-1">Mount</label>
          <input type="number" class="form-control form-control-sm" value="${att.mount}" min="0" onchange="updateAtt(${att.id},'mount',+this.value)">
        </div>
        <div class="col-4">
          <label class="form-label small text-secondary mb-1">Axis 1</label>
          <input type="number" class="form-control form-control-sm" value="${att.axis[0]}" min="0" onchange="updateAttAxis(${att.id},0,+this.value)">
        </div>
        <div class="col-4">
          <label class="form-label small text-secondary mb-1">Axis 2</label>
          <input type="number" class="form-control form-control-sm" value="${att.axis[1]}" min="0" onchange="updateAttAxis(${att.id},1,+this.value)">
        </div>
      </div>
      ${att.mol_type==='custom'&&att.atoms.length>0?`<div class="mt-2 small text-secondary">${att.atoms.length} atoms defined</div>`:''}
    </div>
  `).join('');
}

window.updateAtt = function(id, key, val) {
  const att = S.attachments.find(a => a.id === id);
  if (!att) return;
  att[key] = val;
  renderAttachments();
};

window.updateAttAxis = function(id, idx, val) {
  const att = S.attachments.find(a => a.id === id);
  if (!att) return;
  att.axis[idx] = val;
};

// ── Summary ───────────────────────────────────────────────────────────────────

function buildSummary() {
  const shapeLabel = { cylinder:'Cylinder', slit:'Slit', sphere:'Sphere', cone:'Cone' }[S.shape];
  const structLabel = S.structure === 'alpha' ? 'α-Cristobalite' : 'β-Cristobalite';
  let diamStr = S.shape === 'cone'
    ? `${S.diameter} / ${S.diameter_2} nm`
    : `${S.diameter} nm`;

  const items = [
    { label: 'Structure',   value: structLabel },
    { label: 'Dimensions',  value: `${S.dims.join(' × ')} nm` },
    { label: 'Direction',   value: S.direction.toUpperCase() },
    { label: 'Shape',       value: shapeLabel },
    { label: 'Diameter',    value: diamStr },
    { label: 'Reservoir',   value: S.reservoir > 0 ? `${S.reservoir} nm` : 'None' },
    { label: 'Hydroxyl (in)', value: S.hydroIn > 0 ? `${S.hydroIn} μmol/m²` : 'Default' },
    { label: 'Hydroxyl (ex)', value: S.hydroEx > 0 ? `${S.hydroEx} μmol/m²` : 'Default' },
    { label: 'Attachments', value: S.attachments.length === 0 ? 'None' : `${S.attachments.length} molecule type${S.attachments.length>1?'s':''}` },
  ];

  document.getElementById('summary-grid').innerHTML = items.map(it =>
    `<dl class="summary-item"><dt>${it.label}</dt><dd>${it.value}</dd></dl>`
  ).join('');

  // Reset generate panel
  document.getElementById('gen-idle').classList.remove('hidden');
  document.getElementById('gen-progress').classList.add('hidden');
  document.getElementById('gen-results').classList.add('hidden');
  document.getElementById('gen-error').classList.add('hidden');
}

// ── Generate ──────────────────────────────────────────────────────────────────

window.startGenerate = function() {
  // Read current diameter from visible shape card
  const diamVal = getShapeDiameter();

  const payload = {
    structure: S.structure,
    dims: S.dims,
    direction: S.direction,
    shape: S.shape,
    diameter: diamVal.d1,
    diameter_2: diamVal.d2,
    reservoir: S.reservoir,
    hydro_in: S.hydroIn,
    hydro_ex: S.hydroEx,
    attachments: S.attachments.map(a => ({
      mol_type: a.mol_type,
      length: a.length,
      pos_k: a.pos_k,
      atoms: a.atoms,
      mount: a.mount,
      axis: a.axis,
      amount: a.amount,
      inp: a.inp,
      surface: a.surface,
    })),
  };

  document.getElementById('gen-idle').classList.add('hidden');
  document.getElementById('gen-progress').classList.remove('hidden');
  setProgress(0, 'Queuing job…');

  fetch('/api/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  .then(r => r.json())
  .then(data => {
    S.jobId = data.job_id;
    pollJob();
  })
  .catch(err => showGenError(err.message));
};

function getShapeDiameter() {
  const map = { cylinder: 'diam-cyl', slit: 'diam-slit', sphere: 'diam-sph' };
  if (S.shape === 'cone') {
    return {
      d1: parseFloat(document.getElementById('diam-cone1').value) || 2,
      d2: parseFloat(document.getElementById('diam-cone2').value) || 1,
    };
  }
  const id = map[S.shape] || 'diam-cyl';
  const v = parseFloat(document.getElementById(id).value) || 2;
  return { d1: v, d2: 1 };
}

function pollJob() {
  fetch(`/api/jobs/${S.jobId}`)
    .then(r => r.json())
    .then(job => {
      const pct = job.progress || 0;
      const msgs = {
        queued: 'Queued…',
        running: pct < 25 ? 'Building crystal structure…'
                 : pct < 45 ? 'Adding pore shape…'
                 : pct < 65 ? 'Preparing surface…'
                 : pct < 82 ? 'Attaching molecules…'
                 : 'Finalizing…',
        done: 'Done!',
        error: 'Error',
      };
      setProgress(pct, msgs[job.status] || '');

      if (job.status === 'done') {
        showResults(job);
      } else if (job.status === 'error') {
        showGenError(job.error || 'Unknown error');
      } else {
        S.pollTimer = setTimeout(pollJob, 800);
      }
    })
    .catch(err => {
      S.pollTimer = setTimeout(pollJob, 1500);
    });
}

function setProgress(pct, msg) {
  document.getElementById('progress-fill').style.width = `${pct}%`;
  document.getElementById('progress-pct').textContent = `${pct}%`;
  document.getElementById('progress-msg').textContent = msg;
  if (pct >= 100) {
    document.getElementById('progress-fill').classList.remove('pulse');
  }
}

function showResults(job) {
  document.getElementById('gen-progress').classList.add('hidden');
  document.getElementById('gen-results').classList.remove('hidden');

  const rows = job.table || [];
  if (rows.length > 0) {
    const cols = Object.keys(rows[0]);
    const thead = `<tr>${cols.map(c => `<th>${c}</th>`).join('')}</tr>`;
    const tbody = rows.map(r =>
      `<tr>${cols.map(c => `<td>${r[c] !== null && r[c] !== undefined ? r[c] : '—'}</td>`).join('')}</tr>`
    ).join('');
    document.getElementById('results-table-wrap').innerHTML =
      `<table class="table table-sm table-dark table-hover tbl-results mb-0"><thead>${thead}</thead><tbody>${tbody}</tbody></table>`;
  }

  document.getElementById('download-btn').href = `/api/download/${S.jobId}`;
}

function showGenError(msg) {
  document.getElementById('gen-progress').classList.add('hidden');
  document.getElementById('gen-error').classList.remove('hidden');
  document.getElementById('gen-error').innerHTML = `
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align:middle;margin-right:6px"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>
    ${msg}
    <br><br>
    <button class="btn btn-ghost btn-sm" onclick="document.getElementById('gen-idle').classList.remove('hidden');document.getElementById('gen-error').classList.add('hidden')">Try again</button>
  `;
}

// ── Molecule Editor ───────────────────────────────────────────────────────────

let editorAttId = null;
let three = null;
let pendingPreview = false;

// Init Three.js after offcanvas slide-in animation completes
document.getElementById('editor-panel').addEventListener('shown.bs.offcanvas', () => {
  initThreeIfNeeded();
  if (pendingPreview) { pendingPreview = false; previewMolecule(); }
});

function openEditor(att) {
  editorAttId = att.id;

  document.getElementById('editor-mol-label').textContent =
    att.mol_type === 'custom' ? 'Custom molecule' : att.mol_type.toUpperCase();

  // Populate atom table from attachment atoms (for custom) or clear
  const atoms = att.atoms.length > 0 ? att.atoms : defaultAtoms(att.mol_type);
  setAtomTable(atoms);

  document.getElementById('ed-mount').value = att.mount;
  document.getElementById('ed-axis0').value = att.axis[0];
  document.getElementById('ed-axis1').value = att.axis[1];

  // Highlight preset button
  document.querySelectorAll('.preset-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.preset === att.mol_type);
  });
  syncPresetParamsUI(att.mol_type, att.length, att.pos_k);

  pendingPreview = true;
  bootstrap.Offcanvas.getOrCreateInstance(document.getElementById('editor-panel')).show();
}

function defaultAtoms(mol_type) {
  if (mol_type === 'custom') {
    return [{ type: 'Si', bond_to: null, pos: [0, 0, 0], r: null, theta: null, phi: null }];
  }
  return [];
}

window.closeEditor = function() {
  bootstrap.Offcanvas.getOrCreateInstance(document.getElementById('editor-panel')).hide();
};

window.saveEditor = function() {
  const att = S.attachments.find(a => a.id === editorAttId);
  if (att) {
    const activeBtn = document.querySelector('.preset-btn.active');
    const preset = activeBtn?.dataset.preset || att.mol_type;
    att.mol_type = preset;
    if (['alkane','alcohol','ketone'].includes(preset)) {
      att.length = parseInt(document.getElementById('pp-length').value) || 4;
      if (preset === 'ketone') att.pos_k = parseInt(document.getElementById('pp-pos').value) || 2;
    }
    att.atoms = preset === 'custom' ? readAtomTable() : [];
    att.mount = parseInt(document.getElementById('ed-mount').value) || 0;
    att.axis = [
      parseInt(document.getElementById('ed-axis0').value) || 0,
      parseInt(document.getElementById('ed-axis1').value) || 1,
    ];
  }
  closeEditor();
  renderAttachments();
};

// ── Preset buttons in editor ──────────────────────────────────────────────────

document.querySelectorAll('.preset-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const preset = btn.dataset.preset;
    document.querySelectorAll('.preset-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    syncPresetParamsUI(preset, 4, 2);

    if (['alkane','alcohol','ketone'].includes(preset)) {
      document.getElementById('preset-params').classList.remove('hidden');
    } else {
      document.getElementById('preset-params').classList.add('hidden');
      loadPresetAtoms(preset);
    }
  });
});

function syncPresetParamsUI(preset, length, pos_k) {
  const pp = document.getElementById('preset-params');
  const ppLen = document.getElementById('pp-length-wrap');
  const ppPos = document.getElementById('pp-pos-wrap');

  if (['alkane','alcohol','ketone'].includes(preset)) {
    pp.classList.remove('hidden');
    ppLen.classList.remove('hidden');
    document.getElementById('pp-length').value = length || 4;
    if (preset === 'ketone') {
      ppPos.classList.remove('hidden');
      document.getElementById('pp-pos').value = pos_k || 2;
    } else {
      ppPos.classList.add('hidden');
    }
  } else {
    pp.classList.add('hidden');
  }
}

window.loadPresetAtoms = function(preset) {
  const activeBtn = document.querySelector('.preset-btn.active');
  const name = preset || (activeBtn ? activeBtn.dataset.preset : 'tms');
  const length = parseInt(document.getElementById('pp-length').value) || 4;
  const pos = parseInt(document.getElementById('pp-pos').value) || 2;

  if (name === 'custom') {
    setAtomTable([{ type: 'Si', bond_to: null, pos: [0, 0, 0], r: null, theta: null, phi: null }]);
    return;
  }

  fetch(`/api/molecule/template?name=${name}&length=${length}&pos=${pos}`)
    .then(r => r.json())
    .then(data => {
      showCanvasStatus(`Loaded ${name} (${data.atoms.length} atoms)`);
      renderMolecule(data.atoms, data.bonds);
      // For display: show atoms in table as read-only from template
      // We keep the table clear for custom; for templates just update preview
    })
    .catch(err => showCanvasStatus('Error loading preset'));
};

// ── Atom table ────────────────────────────────────────────────────────────────

window.addAtomRow = function() {
  const tbody = document.getElementById('atom-tbody');
  const idx = tbody.rows.length;
  appendAtomRow({ type: 'C', bond_to: Math.max(0, idx - 1), pos: null, r: 0.153, theta: 30, phi: 0 }, idx);
};

window.deleteAtomRow = function(btn) {
  btn.closest('tr').remove();
  renumberAtomTable();
};

function appendAtomRow(atom, idx) {
  const tbody = document.getElementById('atom-tbody');
  const isFirst = idx === 0;
  const tr = document.createElement('tr');
  tr.innerHTML = `
    <td class="idx-cell">${idx}</td>
    <td><input type="text" class="atom-type" value="${atom.type || 'C'}" maxlength="3"></td>
    <td>${isFirst
      ? `<span style="color:var(--muted);font-size:11px;padding:0 4px">—</span>`
      : `<input type="number" class="atom-bondto" value="${atom.bond_to ?? Math.max(0,idx-1)}" min="0" max="${idx-1}">`}</td>
    <td>${isFirst ? '—' : `<input type="number" class="atom-r" value="${atom.r ?? 0.153}" step="0.001" min="0">`}</td>
    <td>${isFirst ? '—' : `<input type="number" class="atom-angle" value="${atom.theta ?? 0}" step="5">`}</td>
    <td>${isFirst ? '—' : `<input type="number" class="atom-angle" value="${atom.phi ?? 0}" step="15">`}</td>
    <td><button class="del-atom-btn" onclick="deleteAtomRow(this)" title="Remove">✕</button></td>
  `;
  tbody.appendChild(tr);
}

function setAtomTable(atoms) {
  document.getElementById('atom-tbody').innerHTML = '';
  atoms.forEach((atom, i) => appendAtomRow(atom, i));
}

function renumberAtomTable() {
  document.querySelectorAll('#atom-tbody tr').forEach((tr, i) => {
    tr.querySelector('.idx-cell').textContent = i;
  });
}

function readAtomTable() {
  const atoms = [];
  document.querySelectorAll('#atom-tbody tr').forEach((tr, i) => {
    const type = tr.querySelector('.atom-type').value.trim() || 'C';
    if (i === 0) {
      atoms.push({ type, bond_to: null, pos: [0, 0, 0], r: null, theta: null, phi: null });
    } else {
      const bondTo = parseInt(tr.querySelector('.atom-bondto')?.value) ?? i - 1;
      const r = parseFloat(tr.querySelectorAll('input[type=number]')[1]?.value) || 0.153;
      const angles = tr.querySelectorAll('.atom-angle');
      const theta = parseFloat(angles[0]?.value) || 0;
      const phi   = parseFloat(angles[1]?.value) || 0;
      atoms.push({ type, bond_to: bondTo, pos: null, r, theta, phi });
    }
  });
  return atoms;
}

// ── Molecule preview ──────────────────────────────────────────────────────────

window.previewMolecule = function() {
  const activeBtn = document.querySelector('.preset-btn.active');
  const preset = activeBtn?.dataset.preset;

  if (preset && preset !== 'custom') {
    loadPresetAtoms(preset);
    return;
  }

  const atoms = readAtomTable();
  if (atoms.length === 0) return;

  fetch('/api/molecule/preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(atoms),
  })
  .then(r => r.json())
  .then(data => {
    showCanvasStatus(`${data.atoms.length} atoms`);
    renderMolecule(data.atoms, data.bonds);
  })
  .catch(err => showCanvasStatus('Preview error'));
};

function showCanvasStatus(msg) {
  const el = document.getElementById('canvas-status');
  el.textContent = msg;
  el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 2000);
}

// ── Three.js ──────────────────────────────────────────────────────────────────

const ELEMENT_COLORS = {
  H:  0xfafafa,  C:  0x555555,  N:  0x3355ff,
  O:  0xff2200,  F:  0x88ee44,  Si: 0xf0c88a,
  P:  0xff8800,  S:  0xeeee00,  Cl: 0x22ee22,
  Br: 0xaa2222,  default: 0xbb88ff,
};

const ELEMENT_RADII = {
  H: 0.28, C: 0.68, N: 0.65, O: 0.62,
  Si: 1.00, P: 0.92, S: 0.88, default: 0.80,
};

function initThreeIfNeeded() {
  if (three) return;

  const canvas = document.getElementById('mol-canvas');
  const wrap = canvas.parentElement;
  const w = wrap.clientWidth || 360;
  const h = wrap.clientHeight || 400;

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setSize(w, h, false);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setClearColor(0x080d18, 1);

  const scene = new THREE.Scene();

  const camera = new THREE.PerspectiveCamera(45, w / h, 0.01, 500);
  camera.position.set(0, 0, 10);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.rotateSpeed = 0.7;

  scene.add(new THREE.AmbientLight(0xffffff, 0.5));
  const dl = new THREE.DirectionalLight(0xffffff, 0.9);
  dl.position.set(5, 8, 7);
  scene.add(dl);
  const dl2 = new THREE.DirectionalLight(0x8ab4f8, 0.25);
  dl2.position.set(-4, -4, -4);
  scene.add(dl2);

  function animate() {
    requestAnimationFrame(animate);
    controls.update();
    renderer.render(scene, camera);
  }
  animate();

  const ro = new ResizeObserver(() => {
    const w2 = wrap.clientWidth, h2 = wrap.clientHeight;
    if (w2 && h2) {
      renderer.setSize(w2, h2, false);
      camera.aspect = w2 / h2;
      camera.updateProjectionMatrix();
    }
  });
  ro.observe(wrap);

  three = { renderer, scene, camera, controls };
}

function renderMolecule(atoms, bonds) {
  if (!three) return;
  const { scene, camera, controls } = three;

  // Remove old objects
  const old = [];
  scene.traverse(o => { if (o.userData.mol) old.push(o); });
  old.forEach(o => scene.remove(o));

  if (atoms.length === 0) return;

  // Centroid
  const cx = atoms.reduce((s, a) => s + a.pos[0], 0) / atoms.length;
  const cy = atoms.reduce((s, a) => s + a.pos[1], 0) / atoms.length;
  const cz = atoms.reduce((s, a) => s + a.pos[2], 0) / atoms.length;

  const SCALE = 0.1; // Å → scene units (10 Å = 1 unit)

  // Atoms
  atoms.forEach(atom => {
    const color = ELEMENT_COLORS[atom.type] ?? ELEMENT_COLORS.default;
    const r = (ELEMENT_RADII[atom.type] ?? ELEMENT_RADII.default) * SCALE;
    const geo = new THREE.SphereGeometry(r, 20, 16);
    const mat = new THREE.MeshPhongMaterial({ color, shininess: 70 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(
      (atom.pos[0] - cx) * SCALE,
      (atom.pos[1] - cy) * SCALE,
      (atom.pos[2] - cz) * SCALE,
    );
    mesh.userData.mol = true;
    scene.add(mesh);
  });

  // Bonds
  (bonds || []).forEach(([i, j]) => {
    const a = atoms[i], b = atoms[j];
    const start = new THREE.Vector3(
      (a.pos[0] - cx) * SCALE, (a.pos[1] - cy) * SCALE, (a.pos[2] - cz) * SCALE
    );
    const end = new THREE.Vector3(
      (b.pos[0] - cx) * SCALE, (b.pos[1] - cy) * SCALE, (b.pos[2] - cz) * SCALE
    );
    const mid = new THREE.Vector3().addVectors(start, end).multiplyScalar(0.5);
    const len = start.distanceTo(end);
    const dir = new THREE.Vector3().subVectors(end, start).normalize();

    const geo = new THREE.CylinderGeometry(0.025, 0.025, len, 8);
    const mat = new THREE.MeshPhongMaterial({ color: 0x99aabb, shininess: 30 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(mid);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    mesh.userData.mol = true;
    scene.add(mesh);
  });

  // Fit camera
  const maxR = Math.max(
    ...atoms.map(a =>
      Math.sqrt(
        Math.pow((a.pos[0] - cx) * SCALE, 2) +
        Math.pow((a.pos[1] - cy) * SCALE, 2) +
        Math.pow((a.pos[2] - cz) * SCALE, 2)
      )
    ),
    0.5
  );
  const dist = maxR * 3.2;
  camera.position.set(0, 0, dist);
  controls.target.set(0, 0, 0);
  controls.update();
}
