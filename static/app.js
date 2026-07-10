// ── State ─────────────────────────────────────────────────────────────────────

const S = {
  step: 1,
  structure: 'beta',
  dims: [8, 8, 10],
  direction: 'z',
  shape: 'cylinder',
  diameter: 6.0,
  diameter_2: 2.0,
  neckLength: 3.0,
  coneLength: 1.0,
  reservoir: 0,
  hydroIn: 4.0,
  hydroEx: 4.0,
  amorphousDegree: 0,
  attachments: [],
  library: [],
  jobId: null,
  pollTimer: null,
};

let attIdSeq = 0;

// ── Helpers ───────────────────────────────────────────────────────────────────

function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

// ── Step navigation ───────────────────────────────────────────────────────────

window.goStep = function(n) {
  document.querySelectorAll('.step-section').forEach(el => el.classList.remove('active'));
  document.getElementById(`step-${n}`).classList.add('active');

  document.querySelectorAll('.step-item').forEach((el, i) => {
    el.classList.remove('active', 'done');
    if (i + 1 < n) el.classList.add('done');
    if (i + 1 === n) el.classList.add('active');
  });

  document.querySelectorAll('.step-item.done .step-dot').forEach(dot => {
    if (!dot.dataset.orig) dot.dataset.orig = dot.textContent;
    dot.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="M20 6L9 17l-5-5"/></svg>`;
  });
  document.querySelectorAll('.step-item:not(.done) .step-dot').forEach(dot => {
    if (dot.dataset.orig) dot.textContent = dot.dataset.orig;
  });

  S.step = n;
  if (n === 3) buildSummary();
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
  if (S.shape === 'bottleneck') getShapeDiameter();
  updateDimWarning();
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

document.getElementById('disorder-slider').addEventListener('input', e => {
  const v = parseInt(e.target.value, 10);
  S.amorphousDegree = v / 100;
  document.getElementById('disorder-label').textContent = v + '%';
});

['reservoir','hydro-in','hydro-ex'].forEach(id => {
  document.getElementById(id).addEventListener('input', e => {
    const v = parseFloat(e.target.value) || 0;
    if (id === 'reservoir') S.reservoir = v;
    if (id === 'hydro-in')  S.hydroIn = v;
    if (id === 'hydro-ex')  S.hydroEx = v;
  });
});

// called by oninput on shape param inputs and dim inputs
window.onShapeParamChange = function() {
  ['x','y','z'].forEach((ax, i) => {
    S.dims[i] = parseFloat(document.getElementById(`dim-${ax}`).value) || 4;
  });
  // refresh auto wide-length display whenever bottleneck params or dims change
  if (S.shape === 'bottleneck') getShapeDiameter();
  updateDimWarning();
};

function updateDimWarning() {
  const el  = document.getElementById('dim-warning');
  const msg = document.getElementById('dim-warning-msg');
  if (!el) return;

  const [dx, dy, dz] = S.dims;
  const shape = S.shape;
  const issues = [];

  if (shape === 'cylinder') {
    const d = parseFloat(document.getElementById('diam-cyl')?.value) || 0;
    if (d >= dx || d >= dy) issues.push(`Cylinder diameter ${d} nm ≥ block X/Y (${dx}×${dy} nm)`);
  } else if (shape === 'slit') {
    const d = parseFloat(document.getElementById('diam-slit')?.value) || 0;
    if (d >= dz) issues.push(`Slit height ${d} nm ≥ block Z (${dz} nm)`);
  } else if (shape === 'bottleneck') {
    const d  = parseFloat(document.getElementById('diam-btn-wide')?.value)  || 0;
    const nl = parseFloat(document.getElementById('diam-btn-neckl')?.value) || 0;
    const cl = parseFloat(document.getElementById('diam-btn-conel')?.value) || 0;
    const used = 2 * cl + nl;
    const wide_l = (dz - used) / 2;
    if (d >= dx || d >= dy) issues.push(`Wide ⌀ ${d} nm ≥ block X/Y (${dx}×${dy} nm)`);
    if (wide_l <= 0) issues.push(`Cone+neck (${used.toFixed(1)} nm) fills entire Z (${dz} nm) — no room for wide sections`);
    else if (wide_l < 0.5) issues.push(`Wide sections auto-length ${wide_l.toFixed(2)} nm is very short — increase block Z or shorten cone/neck`);
  } else if (shape === 'cone') {
    const d1 = parseFloat(document.getElementById('diam-cone1')?.value) || 0;
    if (d1 >= dx || d1 >= dy) issues.push(`Cone wide end ${d1} nm ≥ block X/Y`);
  } else if (shape === 'constriction') {
    const d1 = parseFloat(document.getElementById('diam-cstr1')?.value) || 0;
    if (d1 >= dx || d1 >= dy) issues.push(`Constriction outer ${d1} nm ≥ block X/Y`);
  } else if (shape === 'parallel') {
    const d  = parseFloat(document.getElementById('diam-par')?.value) || 0;
    const sp = parseFloat(document.getElementById('diam-par-sep')?.value) || 0;
    const needed = d + sp;
    if (needed >= dx) issues.push(`Parallel channels need ${needed.toFixed(1)} nm but block X = ${dx} nm`);
  }

  if (issues.length) {
    msg.textContent = issues[0];
    el.classList.add('show');
  } else {
    el.classList.remove('show');
  }
}

// ── Attachments ───────────────────────────────────────────────────────────────

function _populateLibSelect(sel, placeholder) {
  sel.innerHTML = `<option value="">${placeholder}</option>`;
  const cats = {};
  S.library.forEach(m => { if (!cats[m.category]) cats[m.category] = []; cats[m.category].push(m); });
  Object.keys(cats).forEach(cat => {
    const grp = document.createElement('optgroup');
    grp.label = cat;
    cats[cat].forEach(m => {
      const opt = document.createElement('option');
      opt.value = m.id;
      opt.textContent = m.name;
      grp.appendChild(opt);
    });
    sel.appendChild(grp);
  });
}

function _shortFromName(name) {
  return name.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 4);
}

window.addFromLibrary = function(sel) {
  const id = sel.value;
  if (!id) return;
  sel.value = '';
  const entry = S.library.find(m => m.id === id);
  fetch('/api/library/load?id=' + encodeURIComponent(id))
    .then(r => r.json())
    .then(data => {
      const name = entry ? entry.name : data.name;
      const att = {
        id: ++attIdSeq,
        mol_type: 'custom',
        mol_name: name,
        mol_short: _shortFromName(name),
        length: 4,
        pos_k: 2,
        atoms: data.atoms,
        mount: 0,
        axis: [0, 1],
        amount: 2.0,
        inp: 'molar',
        surface: 'in',
        is_special: false,
        symmetry: 'point',
      };
      S.attachments.push(att);
      renderAttachments();
    })
    .catch(err => console.error('Library load failed:', err));
};

window.addCustomAttachment = function() {
  const att = {
    id: ++attIdSeq,
    mol_type: 'custom',
    mol_name: '',
    mol_short: '',
    length: 4,
    pos_k: 2,
    atoms: [{ type: 'Si', bond_to: null, pos: [0, 0, 0], r: null, theta: null, phi: null }],
    mount: 0,
    axis: [0, 1],
    amount: 2.0,
    inp: 'molar',
    surface: 'in',
    is_special: false,
    symmetry: 'point',
  };
  S.attachments.push(att);
  renderAttachments();
  openEditorFor(att.id);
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
  const list  = document.getElementById('attachment-list');
  const empty = document.getElementById('attachment-empty');

  if (S.attachments.length === 0) {
    list.innerHTML = '';
    empty.classList.remove('hidden');
    return;
  }
  empty.classList.add('hidden');

  list.innerHTML = S.attachments.map(att => {
    const molDisplay = att.mol_name || 'Custom';
    return `
    <div class="att-card" id="att-card-${att.id}">
      <div class="d-flex justify-content-between align-items-center mb-3">
        <span class="fw-semibold small" style="color:#90CAF9">${molDisplay}
          ${att.atoms.length > 0 ? `<span class="text-secondary" style="font-size:10px;font-weight:400;margin-left:6px">${att.atoms.length} atoms</span>` : ''}
        </span>
        <div class="d-flex gap-2">
          <button class="btn btn-outline-secondary btn-sm d-inline-flex align-items-center gap-1" onclick="openEditorFor(${att.id})">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
            Edit
          </button>
          <button class="btn btn-outline-danger btn-sm" onclick="removeAttachment(${att.id})">Remove</button>
        </div>
      </div>
      <div class="row g-2 mb-2">
        <div class="col-6">
          <label class="form-label small text-secondary mb-1">Name <span class="text-secondary" style="font-size:10px;font-weight:400">(optional)</span></label>
          <input type="text" class="form-control form-control-sm" placeholder="e.g. TMS-grafted" value="${att.mol_name}" oninput="updateAttStr(${att.id},'mol_name',this.value)">
        </div>
        <div class="col-6">
          <label class="form-label small text-secondary mb-1">Short name <span class="text-secondary" style="font-size:10px;font-weight:400">(≤4 chars)</span></label>
          <input type="text" class="form-control form-control-sm" placeholder="e.g. TMS" maxlength="4" value="${att.mol_short}" oninput="updateAttStr(${att.id},'mol_short',this.value)">
        </div>
      </div>
      <div class="row g-2 mb-2">
        <div class="col-6 col-sm-4">
          <label class="form-label small text-secondary mb-1">${att.is_special ? 'Count (positions)' : 'Amount'}</label>
          <input type="number" class="form-control form-control-sm" value="${att.amount}" min="${att.is_special?1:0}" step="${att.is_special?1:0.5}" onchange="updateAtt(${att.id},'amount',+this.value)">
        </div>
        ${!att.is_special ? `
        <div class="col-6 col-sm-4">
          <label class="form-label small text-secondary mb-1">Unit</label>
          <select class="form-select form-select-sm" onchange="updateAtt(${att.id},'inp',this.value)">
            <option value="num"    ${att.inp==='num'    ?'selected':''}>Count</option>
            <option value="molar"  ${att.inp==='molar'  ?'selected':''}>µmol/m²</option>
            <option value="percent"${att.inp==='percent'?'selected':''}>Percent</option>
          </select>
        </div>` : ''}
        ${!att.is_special ? `
        <div class="col-6 col-sm-4">
          <label class="form-label small text-secondary mb-1">Surface</label>
          <select class="form-select form-select-sm" onchange="updateAtt(${att.id},'surface',this.value)">
            <option value="in" ${att.surface==='in'?'selected':''}>Interior</option>
            <option value="ex" ${att.surface==='ex'?'selected':''}>Exterior</option>
          </select>
        </div>` : ''}
      </div>
      <div class="row g-2 mb-2">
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
      <div class="row g-2 align-items-center">
        <div class="col-auto">
          <div class="form-check form-switch mb-0">
            <input class="form-check-input" type="checkbox" id="special-${att.id}" ${att.is_special?'checked':''} onchange="updateAtt(${att.id},'is_special',this.checked);renderAttachments()">
            <label class="form-check-label small text-secondary" for="special-${att.id}">Catalyst placement</label>
          </div>
        </div>
        ${att.is_special ? `
        <div class="col-auto">
          <select class="form-select form-select-sm" style="width:auto" onchange="updateAtt(${att.id},'symmetry',this.value)">
            <option value="point"  ${att.symmetry==='point' ?'selected':''}>Opposing sides (alternating)</option>
            <option value="mirror" ${att.symmetry==='mirror'?'selected':''}>Same side</option>
          </select>
        </div>
        <div class="col-auto small text-secondary" style="font-size:11px">Count = number of attachment positions along z</div>
        ` : ''}
      </div>
    </div>
  `}).join('');
  _initTooltips(document.getElementById('attachment-list'));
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

window.updateAttStr = function(id, key, val) {
  const att = S.attachments.find(a => a.id === id);
  if (!att) return;
  att[key] = val;
};

// ── Tooltips ──────────────────────────────────────────────────────────────────

function _initTooltips(root) {
  const scope = root || document;
  scope.querySelectorAll('[data-bs-toggle="tooltip"]:not([data-tt-init])').forEach(el => {
    new bootstrap.Tooltip(el, { trigger: 'hover', boundary: 'window' });
    el.dataset.ttInit = '1';
  });
}

// ── Summary ───────────────────────────────────────────────────────────────────

function buildSummary() {
  const structLabel = S.structure === 'alpha' ? 'α-Cristobalite' : S.structure === 'beta' ? 'β-Cristobalite' : 'Amorphous (Vink et al.)';
  const shapeLabels = { cylinder:'Cylinder', slit:'Slit', bottleneck:'Bottleneck', cone:'Cone', constriction:'Constriction', parallel:'Parallel channels' };
  const shapeLabel  = shapeLabels[S.shape] || S.shape;

  const dimVal = getShapeDiameter();

  const shapeIcons = {
    cylinder:    `<svg width="16" height="16" viewBox="0 0 80 80" fill="none" stroke="currentColor" stroke-width="2"><ellipse cx="40" cy="18" rx="28" ry="7"/><line x1="12" y1="18" x2="12" y2="62"/><line x1="68" y1="18" x2="68" y2="62"/><ellipse cx="40" cy="62" rx="28" ry="7"/></svg>`,
    slit:        `<svg width="16" height="16" viewBox="0 0 80 80" fill="none" stroke="currentColor" stroke-width="2"><rect x="6" y="6" width="68" height="24" rx="3"/><rect x="6" y="50" width="68" height="24" rx="3"/></svg>`,
    bottleneck:  `<svg width="16" height="16" viewBox="0 0 80 80" fill="none" stroke="currentColor" stroke-width="2"><polyline points="4,16 20,16 32,32 48,32 60,16 76,16"/><polyline points="4,64 20,64 32,48 48,48 60,64 76,64"/></svg>`,
    cone:        `<svg width="16" height="16" viewBox="0 0 80 80" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 12 L62 12 L52 68 L28 68 Z"/></svg>`,
    constriction:`<svg width="16" height="16" viewBox="0 0 80 80" fill="none" stroke="currentColor" stroke-width="2"><ellipse cx="40" cy="10" rx="28" ry="6"/><path d="M12 10 Q12 40 27 40 Q12 40 12 70"/><path d="M68 10 Q68 40 53 40 Q68 40 68 70"/><ellipse cx="40" cy="70" rx="28" ry="6"/></svg>`,
    parallel:    `<svg width="16" height="16" viewBox="0 0 80 80" fill="none" stroke="currentColor" stroke-width="2"><ellipse cx="24" cy="14" rx="14" ry="5"/><line x1="10" y1="14" x2="10" y2="66"/><line x1="38" y1="14" x2="38" y2="66"/><ellipse cx="24" cy="66" rx="14" ry="5"/><ellipse cx="56" cy="14" rx="14" ry="5"/><line x1="42" y1="14" x2="42" y2="66"/><line x1="70" y1="14" x2="70" y2="66"/><ellipse cx="56" cy="66" rx="14" ry="5"/></svg>`,
  };
  const structIcons = {
    alpha:     `<svg width="16" height="16" viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="32" cy="32" r="4" fill="currentColor"/><circle cx="10" cy="10" r="2" fill="currentColor" opacity=".6"/><circle cx="54" cy="10" r="2" fill="currentColor" opacity=".6"/><circle cx="10" cy="54" r="2" fill="currentColor" opacity=".6"/><circle cx="54" cy="54" r="2" fill="currentColor" opacity=".6"/><line x1="10" y1="10" x2="32" y2="32"/><line x1="54" y1="10" x2="32" y2="32"/><line x1="10" y1="54" x2="32" y2="32"/><line x1="54" y1="54" x2="32" y2="32"/></svg>`,
    beta:      `<svg width="16" height="16" viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="32" cy="32" r="4" fill="currentColor"/><circle cx="32" cy="8" r="2" fill="currentColor" opacity=".6"/><circle cx="8" cy="44" r="2" fill="currentColor" opacity=".6"/><circle cx="56" cy="44" r="2" fill="currentColor" opacity=".6"/><line x1="32" y1="8" x2="32" y2="32"/><line x1="8" y1="44" x2="32" y2="32"/><line x1="56" y1="44" x2="32" y2="32"/></svg>`,
    amorphous: `<svg width="16" height="16" viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="14" cy="16" r="2" fill="currentColor" opacity=".7"/><circle cx="32" cy="9" r="2" fill="currentColor" opacity=".7"/><circle cx="50" cy="20" r="2" fill="currentColor" opacity=".7"/><circle cx="10" cy="36" r="2" fill="currentColor" opacity=".7"/><circle cx="26" cy="30" r="2" fill="currentColor" opacity=".7"/><circle cx="46" cy="26" r="2" fill="currentColor" opacity=".7"/><circle cx="54" cy="42" r="2" fill="currentColor" opacity=".7"/><circle cx="18" cy="52" r="2" fill="currentColor" opacity=".7"/><circle cx="38" cy="46" r="2" fill="currentColor" opacity=".7"/><line x1="14" y1="16" x2="32" y2="9"/><line x1="32" y1="9" x2="50" y2="20"/><line x1="14" y1="16" x2="26" y2="30"/><line x1="26" y1="30" x2="46" y2="26"/><line x1="46" y1="26" x2="50" y2="20"/><line x1="26" y1="30" x2="10" y2="36"/><line x1="10" y1="36" x2="18" y2="52"/><line x1="26" y1="30" x2="38" y2="46"/><line x1="38" y1="46" x2="54" y2="42"/></svg>`,
  };

  const row = (lbl, val) =>
    `<div class="sum-row"><span class="sum-lbl">${lbl}</span><span class="sum-val">${val}</span></div>`;

  // Shape-specific geometry rows
  let geomRows;
  if (S.shape === 'bottleneck') {
    const wl = Math.max(0, (S.dims[2] - 2 * S.coneLength - S.neckLength) / 2);
    geomRows = `
      ${row('Wide ⌀', `${dimVal.d1} nm`)}
      ${row('Wide L', `${wl.toFixed(2)} nm`)}
      ${row('Cone L', `${S.coneLength} nm`)}
      ${row('Neck ⌀', `${dimVal.d2} nm`)}
      ${row('Neck L', `${S.neckLength} nm`)}`;
  } else if (S.shape === 'cone') {
    geomRows = `${row('Entry ⌀', `${dimVal.d1} nm`)}${row('Exit ⌀', `${dimVal.d2} nm`)}`;
  } else if (S.shape === 'constriction') {
    geomRows = `${row('Outer ⌀', `${dimVal.d1} nm`)}${row('Waist ⌀', `${dimVal.d2} nm`)}`;
  } else if (S.shape === 'parallel') {
    geomRows = `${row('Channel ⌀', `${dimVal.d1} nm`)}${row('Separation', `${dimVal.d2} nm`)}`;
  } else {
    geomRows = row('Diameter', `${dimVal.d1} nm`);
  }

  // Attachment rows with colored surface-type dots
  const surfDot = color => `<svg width="7" height="7" viewBox="0 0 8 8" style="flex-shrink:0;margin-top:1px"><circle cx="4" cy="4" r="3.5" fill="${color}" opacity=".9"/></svg>`;
  const attRows = S.attachments.length === 0
    ? `<div class="sum-row"><span class="sum-lbl">None</span><span class="sum-val" style="color:#637a96">–</span></div>`
    : S.attachments.map(a => {
        const label = a.mol_name || 'Custom';
        const short = a.mol_short ? ` [${a.mol_short}]` : '';
        const surfStr = a.is_special ? `Catalyst` : ({ in: 'Interior', ex: 'Exterior' }[a.surface] || a.surface);
        const dotColor = a.is_special ? '#FFA726' : (a.surface === 'ex' ? '#26C6DA' : '#42A5F5');
        const amtStr  = a.is_special
          ? `${a.amount} pos.`
          : `${a.amount}${a.inp==='molar' ? ' µmol/m²' : a.inp==='percent' ? '%' : ''}`;
        return `<div style="display:grid;grid-template-columns:auto 1fr;gap:4px 6px;padding:4px 0;border-bottom:1px solid #131c2c;font-size:11px">
          <span style="grid-row:1/3;padding-top:2px">${surfDot(dotColor)}</span>
          <span style="font-weight:600;color:#90CAF9">${label}<span style="color:#637a96;font-weight:400">${short}</span></span>
          <span style="color:#637a96">${amtStr} · ${surfStr} · Mount&nbsp;${a.mount} · Axis&nbsp;[${a.axis[0]},${a.axis[1]}]</span>
        </div>`;
      }).join('');

  document.getElementById('summary-grid').innerHTML = `
    <div class="sum-section">
      <div class="sum-hdr">${structIcons[S.structure] || ''} Crystal</div>
      ${row('Structure', structLabel)}
      ${row('Direction', S.direction.toUpperCase() + '-axis')}
      ${S.amorphousDegree > 0 ? row('Disorder', Math.round(S.amorphousDegree * 100) + '%') : ''}
    </div>
    <div class="sum-section">
      <div class="sum-hdr">${shapeIcons[S.shape] || ''} Geometry</div>
      ${row('Shape', shapeLabel)}
      ${geomRows}
      ${row('Block', `${S.dims[0]} × ${S.dims[1]} × ${S.dims[2]} nm`)}
      ${S.reservoir > 0 ? row('Reservoir', `${S.reservoir} nm`) : ''}
    </div>
    <div class="sum-section">
      <div class="sum-hdr">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01"/></svg>
        Surface
      </div>
      ${row('Hydroxyl in', S.hydroIn > 0 ? `${S.hydroIn} µmol/m²` : '–')}
      ${row('Hydroxyl ex', S.hydroEx > 0 ? `${S.hydroEx} µmol/m²` : '–')}
    </div>
    <div class="sum-section">
      <div class="sum-hdr">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/></svg>
        Attachments
      </div>
      ${attRows}
    </div>
  `;

  document.getElementById('gen-idle').classList.remove('hidden');
  document.getElementById('gen-progress').classList.add('hidden');
  document.getElementById('gen-results').classList.add('hidden');
  document.getElementById('gen-error').classList.add('hidden');
}

// ── Generate ──────────────────────────────────────────────────────────────────

window.startGenerate = function() {
  const diamVal = getShapeDiameter();

  const payload = {
    structure: S.structure,
    dims: S.dims,
    direction: S.direction,
    shape: S.shape,
    diameter: diamVal.d1,
    diameter_2: diamVal.d2,
    neck_length: S.neckLength,
    cone_length: S.coneLength,
    reservoir: S.reservoir,
    hydro_in: S.hydroIn,
    hydro_ex: S.hydroEx,
    amorphous_degree: S.amorphousDegree,
    attachments: S.attachments.map(a => ({
      mol_type: a.mol_type,
      mol_name: a.mol_name || '',
      mol_short: a.mol_short || '',
      length: a.length,
      pos_k: a.pos_k,
      atoms: a.atoms,
      mount: a.mount,
      axis: a.axis,
      amount: a.amount,
      inp: a.inp,
      surface: a.surface,
      is_special: a.is_special,
      symmetry: a.symmetry,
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
  .then(data => { S.jobId = data.job_id; pollJob(); })
  .catch(err => showGenError(err.message));
};

function getShapeDiameter() {
  const s = S.shape;
  if (s === 'cone') {
    return {
      d1: parseFloat(document.getElementById('diam-cone1').value) || 3,
      d2: parseFloat(document.getElementById('diam-cone2').value) || 1,
    };
  }
  if (s === 'constriction') {
    return {
      d1: parseFloat(document.getElementById('diam-cstr1').value) || 3,
      d2: parseFloat(document.getElementById('diam-cstr2').value) || 1.5,
    };
  }
  if (s === 'bottleneck') {
    S.neckLength = parseFloat(document.getElementById('diam-btn-neckl')?.value) || 2;
    S.coneLength = parseFloat(document.getElementById('diam-btn-conel')?.value) || 1;
    const wide_l = Math.max(0, (S.dims[2] - 2 * S.coneLength - S.neckLength) / 2);
    const autoEl = document.getElementById('diam-btn-widel-auto');
    if (autoEl) autoEl.value = wide_l.toFixed(2);
    return {
      d1: parseFloat(document.getElementById('diam-btn-wide').value) || 6,
      d2: parseFloat(document.getElementById('diam-btn-neck').value) || 2,
    };
  }
  if (s === 'parallel') {
    return {
      d1: parseFloat(document.getElementById('diam-par').value) || 1.5,
      d2: parseFloat(document.getElementById('diam-par-sep').value) || 2,
    };
  }
  const map = { cylinder: 'diam-cyl', slit: 'diam-slit' };
  const v = parseFloat(document.getElementById(map[s] || 'diam-cyl').value) || 6;
  return { d1: v, d2: 2 };
}

function pollJob() {
  fetch(`/api/jobs/${S.jobId}`)
    .then(r => r.json())
    .then(job => {
      const pct = job.progress || 0;
      const amorph = S.amorphousDegree > 0;
      const msgs = {
        queued:  'Queued…',
        running: pct < 8  ? 'Building crystal structure…'
                 : (amorph && pct < 35) ? `Displacing atoms… (${pct}%)`
                 : pct < 45 ? 'Carving pore shape…'
                 : pct < 65 ? 'Preparing surface…'
                 : pct < 82 ? 'Attaching molecules…'
                 : 'Finalizing…',
        done:  'Done!',
        error: 'Error',
      };
      setProgress(pct, msgs[job.status] || '');
      if (job.status === 'done')       showResults(job);
      else if (job.status === 'error') showGenError(job.error || 'Unknown error');
      else                             S.pollTimer = setTimeout(pollJob, 800);
    })
    .catch(() => { S.pollTimer = setTimeout(pollJob, 1500); });
}

function setProgress(pct, msg) {
  document.getElementById('progress-fill').style.width = `${pct}%`;
  document.getElementById('progress-pct').textContent = `${pct}%`;
  document.getElementById('progress-msg').textContent = msg;
  if (pct >= 100) document.getElementById('progress-fill').classList.remove('pulse');
}

function showResults(job) {
  document.getElementById('gen-progress').classList.add('hidden');
  document.getElementById('gen-results').classList.remove('hidden');

  const rows = job.table || [];
  _saveTableRows(rows);
  if (rows.length > 0) {
    const cols  = Object.keys(rows[0]);
    const vCols = cols.slice(1);

    const isSection = r => vCols.every(c => (r[c] ?? '').toString().trim() === '');
    const isSub     = r => (r[cols[0]] ?? '').startsWith('    ');

    const fmtProp = raw => {
      const s = raw.trimStart();
      const m = s.match(/^(.*?)\s*(\([^)]+\))\s*$/);
      if (!m) return `<span>${s}</span>`;
      const unit = m[2]
        .replace('mumol', 'µmol')
        .replace('^3', '³')
        .replace('^2', '²');
      return `<span>${m[1]}</span><span class="prop-unit">${unit}</span>`;
    };

    const fmtVal = v => {
      const s = (v ?? '').toString().trim();
      if (!s || s === ' ') return `<span class="tbl-empty">—</span>`;
      return s;
    };

    const thead = `<tr>
      <th>Property</th>
      ${vCols.map(c => `<th>${c}</th>`).join('')}
    </tr>`;

    const tbody = rows.map(r => {
      if (isSection(r)) {
        return `<tr class="tbl-section"><td colspan="${cols.length}">${(r[cols[0]] ?? '').trim()}</td></tr>`;
      }
      const sub   = isSub(r);
      const cls   = sub ? ' class="tbl-sub"' : '';
      const cells = vCols.map(c => `<td>${fmtVal(r[c])}</td>`).join('');
      return `<tr${cls}><td>${fmtProp(r[cols[0]])}</td>${cells}</tr>`;
    }).join('');

    document.getElementById('results-table-wrap').innerHTML =
      `<table class="tbl-results"><thead>${thead}</thead><tbody>${tbody}</tbody></table>`;
  }
  document.getElementById('download-btn').href = `/api/download/${S.jobId}`;
  document.getElementById('download-excel-btn').href = `/api/download/${S.jobId}/excel`;
  document.getElementById('download-script-btn').href = `/api/jobs/${S.jobId}/script`;
}

// ── Table export helpers ──────────────────────────────────────────────────────

let _tableRows = [];

function _saveTableRows(rows) { _tableRows = rows; }

function _triggerFileDownload(content, filename, mime) {
  const blob = new Blob([content], { type: mime });
  const url  = URL.createObjectURL(blob);
  Object.assign(document.createElement('a'), { href: url, download: filename }).click();
  URL.revokeObjectURL(url);
}

window.downloadTableCSV = function() {
  if (!_tableRows.length) return;
  const cols = Object.keys(_tableRows[0]);
  const esc  = v => `"${(v ?? '').toString().replace(/"/g, '""')}"`;
  const lines = [
    cols.map(esc).join(','),
    ..._tableRows.map(r => cols.map(c => esc(r[c] ?? '')).join(',')),
  ];
  _triggerFileDownload(lines.join('\r\n'), 'pore_properties.csv', 'text/csv');
};

window.downloadTableLatex = function() {
  if (!_tableRows.length) return;
  const cols  = Object.keys(_tableRows[0]);
  const vCols = cols.slice(1);
  const isSection = r => vCols.every(c => (r[c] ?? '').toString().trim() === '');

  const escTex = s => (s ?? '').toString()
    .replace(/\\/g, '\\textbackslash{}')
    .replace(/([&%$#_{}~^])/g, '\\$1')
    .replace('mumol', '\\textmu{}mol')
    .replace('^2',    '$^{2}$')
    .replace('^3',    '$^{3}$');

  const colSpec = `p{8cm}rr`;
  const header  = cols.map(c => `\\textbf{${escTex(c)}}`).join(' & ');

  const bodyLines = _tableRows.map(r => {
    if (isSection(r)) {
      return `\\midrule\n\\multicolumn{${cols.length}}{l}{\\textit{${escTex((r[cols[0]] ?? '').trim())}}} \\\\`;
    }
    const prop = escTex((r[cols[0]] ?? '').trim());
    const vals = vCols.map(c => {
      const v = (r[c] ?? '').toString().trim();
      return v && v !== ' ' ? escTex(v) : '---';
    });
    return `${prop} & ${vals.join(' & ')} \\\\`;
  });

  const tex = [
    '\\begin{longtable}{' + colSpec + '}',
    '\\toprule',
    header + ' \\\\',
    '\\midrule',
    '\\endfirsthead',
    '\\toprule',
    header + ' \\\\',
    '\\midrule',
    '\\endhead',
    '\\bottomrule',
    '\\endfoot',
    ...bodyLines,
    '\\bottomrule',
    '\\end{longtable}',
  ].join('\n');

  _triggerFileDownload(tex, 'pore_properties.tex', 'text/plain');
};

function showGenError(msg) {
  document.getElementById('gen-progress').classList.add('hidden');
  document.getElementById('gen-error').classList.remove('hidden');
  document.getElementById('gen-error').innerHTML = `
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align:middle;margin-right:6px"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>
    ${msg}<br><br>
    <button class="btn btn-ghost btn-sm" onclick="document.getElementById('gen-idle').classList.remove('hidden');document.getElementById('gen-error').classList.add('hidden')">Try again</button>
  `;
}

// ── Molecule Editor ───────────────────────────────────────────────────────────

let editorAttId    = null;
let viewer3d       = null;
let pickMode       = null;
let _currentAtoms  = [];

const _debouncedPreview = debounce(() => previewMolecule(), 280);

// Live-update atom table → re-preview + mark as modified
document.getElementById('atom-tbody').addEventListener('input', () => {
  const lbl = document.getElementById('editor-mol-label');
  if (lbl && !lbl.textContent.includes('(modified)')) {
    lbl.textContent = lbl.textContent + ' (modified)';
  }
  _debouncedPreview();
});

// Mount / axis changes → re-highlight + arrow + bracket
document.getElementById('ed-mount').addEventListener('input',  _onAxisInput);
document.getElementById('ed-axis0').addEventListener('input',  _onAxisInput);
document.getElementById('ed-axis1').addEventListener('input',  _onAxisInput);

function _onAxisInput() {
  updateAxisDisplay();
  if (viewer3d && _currentAtoms.length) {
    _applyStyles();
    _drawAxisArrow();
    viewer3d.render();
  }
}

function openEditor(att) {
  editorAttId = att.id;
  document.getElementById('editor-mol-label').textContent =
    `— ${att.mol_name || 'Custom'} (#${att.id})`;

  const atoms = att.atoms.length > 0
    ? att.atoms
    : [{ type: 'Si', bond_to: null, pos: [0, 0, 0], r: null, theta: null, phi: null }];
  setAtomTable(atoms);

  document.getElementById('ed-mount').value = att.mount;
  document.getElementById('ed-axis0').value = att.axis[0];
  document.getElementById('ed-axis1').value = att.axis[1];
  setPickMode(null);
  updateAxisDisplay();

  const card = document.getElementById('editor-card');
  card.classList.add('visible');
  card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

  setTimeout(() => {
    initViewerIfNeeded();
    if (viewer3d) viewer3d.resize();
    previewMolecule();
  }, 60);
}

window.closeEditor = function() {
  setPickMode(null);
  document.getElementById('editor-card').classList.remove('visible');
};

window.saveEditor = function() {
  const att = S.attachments.find(a => a.id === editorAttId);
  if (att) {
    att.mol_type = 'custom';
    att.atoms  = readAtomTable();
    att.mount  = parseInt(document.getElementById('ed-mount').value) || 0;
    att.axis   = [
      parseInt(document.getElementById('ed-axis0').value) || 0,
      parseInt(document.getElementById('ed-axis1').value) || 1,
    ];
  }
  closeEditor();
  renderAttachments();
};

// ── GRO file upload ───────────────────────────────────────────────────────────

window.loadGroFile = function(input) {
  const file = input.files[0];
  if (!file) return;
  const fd = new FormData();
  fd.append('file', file);
  fetch('/api/molecule/from-gro', { method: 'POST', body: fd })
    .then(r => r.json())
    .then(data => {
      setAtomTable(data.atoms);
      showCanvasStatus(`Loaded ${file.name} · ${data.atoms.length} atoms`);
      previewMolecule();
    })
    .catch(err => showCanvasStatus(`Error: ${err.message}`));
  input.value = '';
};

// ── GRO file download ─────────────────────────────────────────────────────────

window.downloadMoleculeGro = function() {
  const att = S.attachments.find(a => a.id === editorAttId);
  if (!att) return;

  const payload = {
    mol_type: 'custom',
    atoms:    readAtomTable(),
    mount: 0, axis: [0,1], amount: 100, inp: 'num', surface: 'in',
  };

  fetch('/api/molecule/gro', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  .then(async r => {
    const blob = await r.blob();
    const cd   = r.headers.get('content-disposition') || '';
    const name = (cd.match(/filename="([^"]+)"/) || [])[1] || 'molecule.gro';
    const url  = URL.createObjectURL(blob);
    const a    = Object.assign(document.createElement('a'), { href: url, download: name });
    a.click();
    URL.revokeObjectURL(url);
  })
  .catch(err => showCanvasStatus(`GRO error: ${err.message}`));
};

// ── Atom table ────────────────────────────────────────────────────────────────

window.addAtomRow = function() {
  const tbody = document.getElementById('atom-tbody');
  const idx   = tbody.rows.length;
  appendAtomRow({ type: 'C', bond_to: Math.max(0, idx-1), pos: null, r: 0.1530, theta: 30.0, phi: 0.0 }, idx);
  _debouncedPreview();
};

window.deleteAtomRow = function(btn) {
  btn.closest('tr').remove();
  renumberAtomTable();
  _debouncedPreview();
};

function appendAtomRow(atom, idx) {
  const tbody   = document.getElementById('atom-tbody');
  const isFirst = idx === 0;
  const tr      = document.createElement('tr');
  tr.innerHTML = `
    <td class="idx-cell">${idx}</td>
    <td><input type="text"   class="atom-type"   value="${atom.type || 'C'}" maxlength="3"></td>
    <td>${isFirst
      ? `<span style="font-size:11px;padding:0 4px;color:#637a96">—</span>`
      : `<input type="number" class="atom-bondto" value="${atom.bond_to ?? Math.max(0,idx-1)}" min="0" max="${idx-1}">`}</td>
    <td>${isFirst ? '—' : `<input type="number" class="atom-r"     value="${(atom.r ?? 0.1530).toFixed(4)}" step="0.0001" min="0">`}</td>
    <td>${isFirst ? '—' : `<input type="number" class="atom-angle" value="${(atom.theta ?? 0).toFixed(3)}" step="0.001">`}</td>
    <td>${isFirst ? '—' : `<input type="number" class="atom-angle" value="${(atom.phi ?? 0).toFixed(3)}" step="0.001">`}</td>
    <td><button class="del-atom-btn" onclick="deleteAtomRow(this)" title="Remove"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg></button></td>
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
      const r      = parseFloat(tr.querySelectorAll('input[type=number]')[1]?.value) || 0.153;
      const angles = tr.querySelectorAll('.atom-angle');
      atoms.push({
        type, bond_to: bondTo, pos: null, r,
        theta: parseFloat(angles[0]?.value) || 0,
        phi:   parseFloat(angles[1]?.value) || 0,
      });
    }
  });
  return atoms;
}

// ── Molecule preview ──────────────────────────────────────────────────────────

window.previewMolecule = function() {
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
  .catch(() => showCanvasStatus('Preview error'));
};

function showCanvasStatus(msg) {
  const el = document.getElementById('canvas-status');
  el.textContent = msg;
  el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 2500);
}

// ── Axis display ──────────────────────────────────────────────────────────────

function updateAxisDisplay() {
  const a0 = parseInt(document.getElementById('ed-axis0').value) || 0;
  const a1 = parseInt(document.getElementById('ed-axis1').value) || 1;
  document.getElementById('axis-display').textContent = `[${a0}, ${a1}]`;
}

// ── 3Dmol viewer ──────────────────────────────────────────────────────────────

function initViewerIfNeeded() {
  if (viewer3d) return;
  if (typeof $3Dmol === 'undefined') { showCanvasStatus('3Dmol not loaded'); return; }
  const container = document.getElementById('mol-viewer');
  viewer3d = $3Dmol.createViewer(container, { backgroundColor: '#080d18' });
  new ResizeObserver(() => { if (viewer3d) viewer3d.resize(); }).observe(container);
}

function renderMolecule(atoms, bonds) {
  if (!viewer3d) return;
  _currentAtoms = atoms;
  viewer3d.clear();
  if (atoms.length === 0) { viewer3d.render(); return; }

  const lines = [`${atoms.length}`, 'mol'];
  atoms.forEach(a => lines.push(`${a.type}  ${a.pos[0].toFixed(4)}  ${a.pos[1].toFixed(4)}  ${a.pos[2].toFixed(4)}`));
  viewer3d.addModel(lines.join('\n'), 'xyz');

  _applyStyles();
  _drawAxisArrow();

  viewer3d.setClickable({}, true, function(atom) {
    if (pickMode === null) return;
    const idx = atom.serial;
    if (pickMode === 'mount') document.getElementById('ed-mount').value = idx;
    if (pickMode === 'axis0') document.getElementById('ed-axis0').value = idx;
    if (pickMode === 'axis1') document.getElementById('ed-axis1').value = idx;
    setPickMode(null);
    updateAxisDisplay();
    _applyStyles();
    _drawAxisArrow();
    viewer3d.render();
  });

  viewer3d.zoomTo();
  viewer3d.render();
  setTimeout(function() { if (viewer3d) { viewer3d.zoomTo(); viewer3d.render(); } }, 80);
}

function _applyStyles() {
  if (!viewer3d) return;
  const mount = parseInt(document.getElementById('ed-mount').value) || 0;
  const axis0 = parseInt(document.getElementById('ed-axis0').value) || 0;
  const axis1 = parseInt(document.getElementById('ed-axis1').value) || 1;

  viewer3d.setStyle({}, {
    sphere: { colorscheme: 'Jmol', scale: 0.25 },
    stick:  { colorscheme: 'Jmol', radius: 0.08 },
  });
  viewer3d.setStyle({ serial: mount }, {
    sphere: { color: '#FFD600', scale: 0.35 },
    stick:  { colorscheme: 'Jmol', radius: 0.08 },
  });
  const seen = new Set([mount]);
  [axis0, axis1].forEach(idx => {
    if (seen.has(idx)) return;
    seen.add(idx);
    viewer3d.setStyle({ serial: idx }, {
      sphere: { color: '#00BCD4', scale: 0.30 },
      stick:  { colorscheme: 'Jmol', radius: 0.08 },
    });
  });
}

function _drawAxisArrow() {
  if (!viewer3d || _currentAtoms.length === 0) return;
  const axis0 = parseInt(document.getElementById('ed-axis0').value) || 0;
  const axis1 = parseInt(document.getElementById('ed-axis1').value) || 1;
  if (axis0 >= _currentAtoms.length || axis1 >= _currentAtoms.length || axis0 === axis1) return;

  viewer3d.removeAllShapes();
  const a0 = _currentAtoms[axis0];
  const a1 = _currentAtoms[axis1];

  const dx = a1.pos[0] - a0.pos[0];
  const dy = a1.pos[1] - a0.pos[1];
  const dz = a1.pos[2] - a0.pos[2];
  const len = Math.sqrt(dx*dx + dy*dy + dz*dz) || 1;
  const nx = dx / len, ny = dy / len, nz = dz / len;

  const EXTEND = 4.0;
  viewer3d.addArrow({
    start:       { x: a0.pos[0], y: a0.pos[1], z: a0.pos[2] },
    end:         { x: a1.pos[0] + nx * EXTEND, y: a1.pos[1] + ny * EXTEND, z: a1.pos[2] + nz * EXTEND },
    radius:      0.07,
    radiusRatio: 2.0,
    mid:         0.88,
    color:       '#FF9800',
  });
}

// ── Pick mode ─────────────────────────────────────────────────────────────────

window.startPick = function(mode) {
  pickMode = mode;
  ['mount', 'axis0', 'axis1'].forEach(m => {
    document.getElementById(`pick-${m}`)?.classList.toggle('picking', m === mode);
  });
  const hint  = document.querySelector('.canvas-hint');
  const label = { mount: 'mount point', axis0: 'axis atom 1', axis1: 'axis atom 2' }[mode];
  if (hint) { hint.textContent = `Click an atom to set ${label}`; hint.classList.add('pick-active'); }
};

function setPickMode(mode) {
  pickMode = mode;
  ['mount', 'axis0', 'axis1'].forEach(m => {
    document.getElementById(`pick-${m}`)?.classList.remove('picking');
  });
  const hint = document.querySelector('.canvas-hint');
  if (hint) { hint.textContent = 'Scroll · Drag · Click atom to pick'; hint.classList.remove('pick-active'); }
}

// ── Init ──────────────────────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', () => {
  _initTooltips();

  // ── Topology library ────────────────────────────────────────────────────────
  fetch('/api/library')
    .then(r => r.json())
    .then(data => {
      if (!data.available || !data.molecules.length) return;
      S.library = data.molecules;

      // Populate attachment library picker
      const attSel = document.getElementById('att-lib-select');
      if (attSel) _populateLibSelect(attSel, 'Add from library…');

      // Populate editor library select
      const edSel = document.getElementById('lib-select');
      if (edSel) _populateLibSelect(edSel, 'Switch molecule…');
    })
    .catch(err => console.error('Library fetch failed:', err));

  // Editor library select: load molecule into current editor session
  const edSel = document.getElementById('lib-select');
  if (edSel) {
    edSel.addEventListener('change', function() {
      const id = this.value;
      if (!id) return;
      this.value = '';
      const entry = S.library.find(m => m.id === id);
      fetch('/api/library/load?id=' + encodeURIComponent(id))
        .then(r => r.json())
        .then(data => {
          const molName = entry ? entry.name : data.name;
          setAtomTable(data.atoms);
          showCanvasStatus(molName + ' · ' + data.atoms.length + ' atoms');
          previewMolecule();
          // Update attachment name and short name
          const att = S.attachments.find(a => a.id === editorAttId);
          if (att) {
            att.mol_name  = molName;
            att.mol_short = _shortFromName(molName);
            document.getElementById('editor-mol-label').textContent =
              `— ${molName} (#${att.id})`;
          }
        })
        .catch(err => showCanvasStatus('Error: ' + err.message));
    });
  }
});
