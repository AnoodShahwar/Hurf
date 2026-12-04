// Grab references to the four screens and interactive elements
const homeScreen = document.getElementById('home-screen');
const loadingScreen = document.getElementById('loading-screen');
const confirmScreen = document.getElementById('confirm-screen');
const explainScreen = document.getElementById('explain-screen');

const cameraInput = document.getElementById('camera-input');
const galleryInput = document.getElementById('gallery-input');
const takePhotoBtn = document.getElementById('take-photo-btn');
const galleryBtn = document.getElementById('gallery-btn');
const retryBtn = document.getElementById('retry-btn');
const backBtn = document.getElementById('back-btn');
const addMedicineBtn = document.getElementById('add-medicine-btn');
const continueBtn = document.getElementById('continue-btn');
const scanAnotherBtn = document.getElementById('scan-another-btn');
const explainRetryBtn = document.getElementById('explain-retry-btn');
const explainBackBtn = document.getElementById('explain-back-btn');
const explainScanAnotherBtn = document.getElementById('explain-scan-another-btn');
const langEnBtn = document.getElementById('lang-en-btn');
const langUrBtn = document.getElementById('lang-ur-btn');
const copyNamesBtn = document.getElementById('copy-names-btn');
const copyNamesLabel = document.getElementById('copy-names-label');

const errorBox = document.getElementById('error-box');
const errorMessage = document.getElementById('error-message');
const confirmErrorBox = document.getElementById('confirm-error-box');
const confirmErrorMessage = document.getElementById('confirm-error-message');
const loadingPreview = document.getElementById('loading-preview');
const loadingText = document.getElementById('loading-text');
const loadingHint = document.getElementById('loading-hint');
const confirmPhoto = document.getElementById('confirm-photo');
const medicinesList = document.getElementById('medicines-list');
const instructionsList = document.getElementById('instructions-list');

const explainContent = document.getElementById('explain-content');
const explainCards = document.getElementById('explain-cards');
const explainInstructionsHeading = document.getElementById('explain-instructions-heading');
const explainInstructionsList = document.getElementById('explain-instructions-list');

const MAX_IMAGE_SIDE_PX = 1600;
const TOTAL_UPLOAD_TIMEOUT_MS = 185_000; // About 3 minutes total limit per request

// Keep app state in memory so Retry, Back, and language toggle work smoothly
let currentPhotoUrl = null;
let lastPreparedFile = null;
let lastReadData = null;
let lastExplainData = null;
let currentLang = 'en';
let editingMedicineIndex = null;
let isAddingNewMedicine = false;

// Helper: switch between "home", "loading", "confirm", and "explain" screens
function showScreen(screenName) {
  homeScreen.hidden = screenName !== 'home';
  loadingScreen.hidden = screenName !== 'loading';
  confirmScreen.hidden = screenName !== 'confirm';
  explainScreen.hidden = screenName !== 'explain';
}

// Helper: reset back to the home screen and clear old photo/prescription state
function goHome() {
  if (currentPhotoUrl) {
    URL.revokeObjectURL(currentPhotoUrl);
    currentPhotoUrl = null;
  }
  lastPreparedFile = null;
  lastReadData = null;
  lastExplainData = null;
  editingMedicineIndex = null;
  isAddingNewMedicine = false;
  cameraInput.value = '';
  galleryInput.value = '';
  errorBox.hidden = true;
  confirmErrorBox.hidden = true;
  showScreen('home');
}

// Helper: show an error on the Home screen (with Retry if allowed)
function showHomeError(message, allowRetry = true) {
  showScreen('home');
  errorMessage.textContent = message;
  retryBtn.hidden = !(allowRetry && lastPreparedFile);
  errorBox.hidden = false;
}

// Helper: show an error on the Confirm screen (with Retry if allowed)
function showConfirmError(message, allowRetry = true) {
  showScreen('confirm');
  confirmErrorMessage.textContent = message;
  explainRetryBtn.hidden = !(allowRetry && lastReadData);
  confirmErrorBox.hidden = false;
}

// Helper: resize an image so its longest side is at most 1600px before uploading.
async function resizeImageIfNeeded(file, maxSide = MAX_IMAGE_SIDE_PX) {
  try {
    const bitmap = await createImageBitmap(file);
    const { width, height } = bitmap;
    const longestSide = Math.max(width, height);

    if (longestSide <= maxSide && file.type === 'image/jpeg' && file.size <= 1_500_000) {
      bitmap.close();
      return file;
    }

    const scale = Math.min(1, maxSide / longestSide);
    const targetWidth = Math.max(1, Math.round(width * scale));
    const targetHeight = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;

    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0, targetWidth, targetHeight);
    bitmap.close();

    const resizedBlob = await new Promise((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.85)
    );

    if (!resizedBlob) {
      return file;
    }

    return new File([resizedBlob], 'prescription.jpg', { type: 'image/jpeg' });
  } catch {
    return file;
  }
}

// Helper: build a pill or warning SVG icon for Confirm rows and Explain cards
function createRowIcon(variant) {
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', '0 0 28 28');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('row-icon');

  if (variant === 'warning') {
    svg.innerHTML =
      '<path d="M14 4L3.5 23h21L14 4Z" fill="#FEF3C7" stroke="#D97706" stroke-width="2" stroke-linejoin="round"/>' +
      '<path d="M14 11v5" stroke="#92400E" stroke-width="2.2" stroke-linecap="round"/>' +
      '<circle cx="14" cy="19.3" r="1.3" fill="#92400E"/>';
    return svg;
  }

  const accent = variant === 'crossed' ? '#94A3B8' : '#0F6B5D';
  const fill = variant === 'crossed' ? '#E2E8F0' : '#FFFFFF';
  svg.innerHTML =
    `<g transform="rotate(-38 14 14)">` +
    `<rect x="8.5" y="3.5" width="11" height="21" rx="5.5" fill="${fill}" stroke="${accent}" stroke-width="2"/>` +
    `<path d="M9.5 14H18.5V19C18.5 21.485 16.485 23.5 14 23.5C11.515 23.5 9.5 21.485 9.5 19V14Z" fill="${accent}"/>` +
    `</g>`;
  return svg;
}

// Helper: turn backend status values into friendly labels for the Confirm screen
function formatStatusLabel(status) {
  if (status === 'please_check') return 'Please check';
  if (status === 'crossed_out') return 'Crossed out';
  return 'OK';
}

// Helper: build one labeled text input inside the inline medicine editor
function createEditField(labelText, value, placeholder) {
  const field = document.createElement('div');
  field.className = 'edit-field';

  const label = document.createElement('label');
  label.textContent = labelText;

  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'edit-input';
  input.value = value || '';
  input.placeholder = placeholder;

  field.appendChild(label);
  field.appendChild(input);
  return { field, input };
}

// Helper: build the inline Edit/Add card for one medicine row
function createEditMedicineRow(med, index) {
  const row = document.createElement('div');
  row.className = 'medicine-row is-editing';

  const grid = document.createElement('div');
  grid.className = 'edit-form-grid';

  const nameField = createEditField('Medicine name', med.name_as_written, 'e.g. written medicine name');
  const strengthField = createEditField('Strength', med.strength, 'e.g. 500 mg (optional)');
  const dosingField = createEditField('Dosing', med.dosing_as_written, 'e.g. 1 tab BD (optional)');
  const durationField = createEditField('Duration', med.duration, 'e.g. 5 days (optional)');

  grid.appendChild(nameField.field);
  grid.appendChild(strengthField.field);
  grid.appendChild(dosingField.field);
  grid.appendChild(durationField.field);

  const validationMsg = document.createElement('p');
  validationMsg.className = 'edit-validation';
  validationMsg.hidden = true;

  const actions = document.createElement('div');
  actions.className = 'edit-actions';

  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'btn btn-primary';
  saveBtn.textContent = 'Save';

  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'btn btn-secondary';
  cancelBtn.textContent = 'Cancel';

  saveBtn.addEventListener('click', () => {
    const cleanedName = nameField.input.value.trim();
    if (!cleanedName) {
      validationMsg.textContent = 'Please enter a medicine name.';
      validationMsg.hidden = false;
      nameField.input.focus();
      return;
    }

    // Saved user edits count as confirmed ("ok") and show "Edited by you"
    lastReadData.medicines[index] = {
      name_as_written: cleanedName,
      strength: strengthField.input.value.trim(),
      dosing_as_written: dosingField.input.value.trim(),
      duration: durationField.input.value.trim(),
      status: 'ok',
      editedByUser: true,
    };

    editingMedicineIndex = null;
    isAddingNewMedicine = false;
    renderConfirmMedicinesList();
  });

  cancelBtn.addEventListener('click', () => {
    if (isAddingNewMedicine) {
      lastReadData.medicines.splice(index, 1);
    }
    editingMedicineIndex = null;
    isAddingNewMedicine = false;
    renderConfirmMedicinesList();
  });

  actions.appendChild(saveBtn);
  actions.appendChild(cancelBtn);

  row.appendChild(grid);
  row.appendChild(validationMsg);
  row.appendChild(actions);

  return { row, nameInput: nameField.input };
}

// Re-render only the medicines list on the Confirm screen (used after Edit, Save, Remove, Add)
function renderConfirmMedicinesList(focusNewName = false) {
  medicinesList.innerHTML = '';

  const medicines = Array.isArray(lastReadData?.medicines) ? lastReadData.medicines : [];
  const instructions = Array.isArray(lastReadData?.other_instructions)
    ? lastReadData.other_instructions.filter((item) => item && item.trim() !== '')
    : [];

  let inputToFocus = null;

  if (medicines.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'empty-note';
    empty.textContent = 'No medicines listed. Tap below to add one if Hurf missed it.';
    medicinesList.appendChild(empty);
  } else {
    medicines.forEach((med, index) => {
      if (index === editingMedicineIndex) {
        const { row, nameInput } = createEditMedicineRow(med, index);
        medicinesList.appendChild(row);
        if (focusNewName) {
          inputToFocus = nameInput;
        }
        return;
      }

      const status = med.status || 'please_check';

      const row = document.createElement('div');
      row.className = `medicine-row status-${status}`;

      const iconVariant =
        status === 'please_check' ? 'warning' : status === 'crossed_out' ? 'crossed' : 'pill';
      row.appendChild(createRowIcon(iconVariant));

      const info = document.createElement('div');
      info.className = 'medicine-info';

      const nameEl = document.createElement('div');
      nameEl.className = 'medicine-name';
      nameEl.textContent = med.name_as_written || '[unclear]';

      const detailsEl = document.createElement('div');
      detailsEl.className = 'medicine-details';

      const parts = [
        med.strength ? `Strength: ${med.strength}` : null,
        med.dosing_as_written ? `Dosing: ${med.dosing_as_written}` : null,
        med.duration ? `Duration: ${med.duration}` : null,
      ].filter(Boolean);

      if (parts.length > 0) {
        for (const text of parts) {
          const span = document.createElement('span');
          span.textContent = text;
          detailsEl.appendChild(span);
        }
      } else {
        const span = document.createElement('span');
        span.textContent = 'No strength/dosing/duration written';
        detailsEl.appendChild(span);
      }

      const badgesEl = document.createElement('div');
      badgesEl.className = 'medicine-badges';

      const badge = document.createElement('span');
      badge.className = `status-badge badge-${status}`;
      badge.textContent = formatStatusLabel(status);
      badgesEl.appendChild(badge);

      if (med.editedByUser) {
        const editedBadge = document.createElement('span');
        editedBadge.className = 'status-badge badge-edited';
        editedBadge.textContent = 'Edited by you';
        badgesEl.appendChild(editedBadge);
      }

      info.appendChild(nameEl);
      info.appendChild(detailsEl);
      info.appendChild(badgesEl);

      // Edit and Remove buttons on each row
      const rowActions = document.createElement('div');
      rowActions.className = 'medicine-row-actions';

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'btn-chip btn-chip-edit';
      editBtn.textContent = 'Edit';
      editBtn.addEventListener('click', () => {
        if (isAddingNewMedicine && editingMedicineIndex !== null) {
          lastReadData.medicines.splice(editingMedicineIndex, 1);
          if (editingMedicineIndex < index) {
            index -= 1;
          }
        }
        isAddingNewMedicine = false;
        editingMedicineIndex = index;
        renderConfirmMedicinesList(true);
      });

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'btn-chip btn-chip-remove';
      removeBtn.textContent = 'Remove';
      removeBtn.addEventListener('click', () => {
        lastReadData.medicines.splice(index, 1);
        if (editingMedicineIndex !== null) {
          if (editingMedicineIndex === index) {
            editingMedicineIndex = null;
            isAddingNewMedicine = false;
          } else if (editingMedicineIndex > index) {
            editingMedicineIndex -= 1;
          }
        }
        renderConfirmMedicinesList();
      });

      rowActions.appendChild(editBtn);
      rowActions.appendChild(removeBtn);

      row.appendChild(info);
      row.appendChild(rowActions);
      medicinesList.appendChild(row);
    });
  }

  const activeMedicines = medicines.filter(
    (m) => m && m.status !== 'crossed_out' && (m.name_as_written || '').trim() !== ''
  );
  // Keep Continue disabled while an inline edit is open or when nothing active remains
  continueBtn.disabled =
    editingMedicineIndex !== null || (activeMedicines.length === 0 && instructions.length === 0);

  if (inputToFocus) {
    inputToFocus.focus();
  }
}

// Render the Confirm screen using the photo and JSON from /api/read-prescription
function renderConfirmScreen(photoUrl, data) {
  lastReadData = {
    medicines: Array.isArray(data?.medicines) ? data.medicines.map((m) => ({ ...m })) : [],
    other_instructions: Array.isArray(data?.other_instructions)
      ? [...data.other_instructions]
      : [],
  };
  editingMedicineIndex = null;
  isAddingNewMedicine = false;
  confirmErrorBox.hidden = true;
  confirmPhoto.src = photoUrl;
  instructionsList.innerHTML = '';

  renderConfirmMedicinesList();

  const instructions = lastReadData.other_instructions.filter((item) => item && item.trim() !== '');

  const existingNote = instructionsList.parentElement.querySelector('.empty-note');
  if (existingNote) existingNote.remove();

  if (instructions.length === 0) {
    instructionsList.hidden = true;
    const emptyNote = document.createElement('p');
    emptyNote.className = 'empty-note';
    emptyNote.textContent = 'No other instructions listed.';
    instructionsList.parentElement.appendChild(emptyNote);
  } else {
    instructionsList.hidden = false;
    for (const instruction of instructions) {
      const li = document.createElement('li');
      li.textContent = instruction;
      instructionsList.appendChild(li);
    }
  }

  showScreen('confirm');
}

// Add a blank medicine row in edit mode when the user taps "Add a medicine Hurf missed"
function handleAddMissingMedicine() {
  if (!lastReadData) return;

  if (isAddingNewMedicine && editingMedicineIndex !== null) {
    const firstInput = medicinesList.querySelector('.is-editing .edit-input');
    if (firstInput) firstInput.focus();
    return;
  }

  lastReadData.medicines.push({
    name_as_written: '',
    strength: '',
    dosing_as_written: '',
    duration: '',
    status: 'ok',
    editedByUser: true,
  });

  isAddingNewMedicine = true;
  editingMedicineIndex = lastReadData.medicines.length - 1;
  renderConfirmMedicinesList(true);
}

// Helper: add one labeled section inside a medicine explanation card
function createExplainField(labelText, valueText, isLtrValue = false) {
  const field = document.createElement('div');
  field.className = 'explain-field';

  const label = document.createElement('div');
  label.className = 'explain-label';
  label.textContent = labelText;

  const value = document.createElement('div');
  value.className = 'explain-value';
  if (isLtrValue) {
    value.dir = 'ltr';
  }
  value.textContent = valueText || '—';

  field.appendChild(label);
  field.appendChild(value);
  return field;
}

// Render the Explanation screen in either English ("en") or Urdu ("ur")
function renderExplainScreen() {
  if (!lastExplainData) return;

  const isUrdu = currentLang === 'ur';
  langEnBtn.classList.toggle('active', !isUrdu);
  langUrBtn.classList.toggle('active', isUrdu);

  // Switch reading direction and language for Urdu vs English
  explainContent.dir = isUrdu ? 'rtl' : 'ltr';
  explainContent.lang = isUrdu ? 'ur' : 'en';

  explainCards.innerHTML = '';
  explainInstructionsList.innerHTML = '';

  const medicines = Array.isArray(lastExplainData.medicines) ? lastExplainData.medicines : [];

  if (medicines.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'empty-note';
    empty.textContent = isUrdu
      ? 'اس نسخے میں کوئی فعال دوا شامل نہیں ہے۔'
      : 'No active medicines to explain.';
    explainCards.appendChild(empty);
  } else {
    for (const med of medicines) {
      const card = document.createElement('article');
      card.className = med.uncertain ? 'explain-card uncertain' : 'explain-card';

      // Card header: pill/warning icon + medicine name + Urdu/English alternate + Likely tag
      const header = document.createElement('div');
      header.className = 'explain-card-header';
      header.appendChild(createRowIcon(med.uncertain ? 'warning' : 'pill'));

      const titles = document.createElement('div');
      titles.className = 'explain-card-titles';

      const titleRow = document.createElement('div');
      titleRow.className = 'explain-title-row';

      const title = document.createElement('div');
      title.className = 'explain-title';
      title.textContent = isUrdu
        ? med.urdu_name || med.name_as_written
        : med.name_as_written;

      const altName = document.createElement('div');
      altName.className = isUrdu ? 'explain-alt-name' : 'explain-alt-name urdu-font';
      altName.dir = isUrdu ? 'ltr' : 'rtl';
      altName.lang = isUrdu ? 'en' : 'ur';
      altName.textContent = isUrdu ? med.name_as_written : med.urdu_name || '';

      titleRow.appendChild(title);
      if (altName.textContent) {
        titleRow.appendChild(altName);
      }

      const likelyPill = document.createElement('span');
      likelyPill.className = 'likely-pill';
      likelyPill.textContent = isUrdu ? 'ممکنہ فعال جزو' : 'Likely';

      titles.appendChild(titleRow);
      titles.appendChild(likelyPill);
      header.appendChild(titles);
      card.appendChild(header);

      // Highlight uncertain items clearly
      if (med.uncertain) {
        const warn = document.createElement('div');
        warn.className = 'uncertain-banner';
        warn.textContent = isUrdu
          ? med.uncertainty_note_ur ||
            'یہ حصہ واضح نہیں ہے — براہِ کرم ڈاکٹر یا فارماسسٹ سے تصدیق کریں۔'
          : med.uncertainty_note_en ||
            'Uncertain — please verify this medicine with your doctor or pharmacist.';
        card.appendChild(warn);
      }

      card.appendChild(
        createExplainField(
          isUrdu
            ? 'ممکنہ فعال جزو (یقینی نہیں)'
            : 'Likely active ingredient (not certain)',
          med.likely_active_ingredient,
          isUrdu
        )
      );

      card.appendChild(
        createExplainField(
          isUrdu ? 'خوراک اور مدت' : 'Dosing & duration',
          isUrdu ? med.dosing_and_duration_ur : med.dosing_and_duration_en
        )
      );

      card.appendChild(
        createExplainField(
          isUrdu ? 'عمومی استعمال' : 'Generally used for',
          isUrdu ? med.general_use_ur : med.general_use_en
        )
      );

      card.appendChild(
        createExplainField(
          isUrdu ? 'عام احتیاطیں' : 'Common cautions',
          isUrdu ? med.common_cautions_ur : med.common_cautions_en
        )
      );

      explainCards.appendChild(card);
    }
  }

  // Render summary of other instructions in the chosen language
  explainInstructionsHeading.textContent = isUrdu ? 'دیگر ہدایات' : 'Other instructions';
  const summaryList = isUrdu
    ? lastExplainData.other_instructions_summary_ur
    : lastExplainData.other_instructions_summary_en;
  const instructions = Array.isArray(summaryList)
    ? summaryList.filter((item) => item && item.trim() !== '')
    : [];

  const existingNote = explainInstructionsList.parentElement.querySelector('.empty-note');
  if (existingNote) existingNote.remove();

  if (instructions.length === 0) {
    explainInstructionsList.hidden = true;
    const emptyNote = document.createElement('p');
    emptyNote.className = 'empty-note';
    emptyNote.textContent = isUrdu
      ? 'کوئی دیگر ہدایات درج نہیں ہیں۔'
      : 'No other instructions listed.';
    explainInstructionsList.parentElement.appendChild(emptyNote);
  } else {
    explainInstructionsList.hidden = false;
    for (const item of instructions) {
      const li = document.createElement('li');
      li.textContent = item;
      explainInstructionsList.appendChild(li);
    }
  }

  copyNamesBtn.disabled = medicines.length === 0;
  showScreen('explain');
}

// Read the streaming NDJSON response from the backend so we can show live retry updates
async function readNdjsonStream(response) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const handleEvent = (event) => {
    if (event.type === 'status') {
      loadingText.textContent = event.message;
      loadingHint.textContent = 'Hang tight — this can happen when traffic is high.';
      return null;
    }
    if (event.type === 'result') {
      return event.data;
    }
    if (event.type === 'error') {
      const err = new Error(event.error);
      err.retryable = event.retryable !== false;
      throw err;
    }
    return null;
  };

  while (true) {
    const { value, done } = await reader.read();

    if (value) {
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop();

      for (const line of lines) {
        if (!line.trim()) continue;
        const result = handleEvent(JSON.parse(line));
        if (result !== null) return result;
      }
    }

    if (done) {
      if (buffer.trim()) {
        const result = handleEvent(JSON.parse(buffer));
        if (result !== null) return result;
      }
      throw new Error('The connection closed before a result was received.');
    }
  }
}

// Shared helper for calling both /api/read-prescription and /api/explain
async function callStreamingEndpoint(url, fetchOptions, loadingMessage) {
  loadingText.textContent = loadingMessage;
  loadingHint.textContent = 'Please wait a few seconds.';
  showScreen('loading');

  const controller = new AbortController();
  const totalTimer = setTimeout(() => controller.abort(), TOTAL_UPLOAD_TIMEOUT_MS);

  try {
    const headers = { ...(fetchOptions.headers || {}), Accept: 'application/x-ndjson' };
    const response = await fetch(url, {
      ...fetchOptions,
      headers,
      signal: controller.signal,
    });

    const contentType = response.headers.get('content-type') || '';

    if (!contentType.includes('application/x-ndjson')) {
      const data = await response.json();
      if (!response.ok) {
        const err = new Error(data.error || 'Request failed.');
        err.retryable = data.retryable !== false;
        throw err;
      }
      return data;
    }

    return await readNdjsonStream(response);
  } catch (err) {
    if (err.name === 'AbortError') {
      const timeoutErr = new Error(
        'This request took longer than 3 minutes and timed out. Please tap Retry.'
      );
      timeoutErr.retryable = true;
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(totalTimer);
  }
}

// Upload a prepared photo to /api/read-prescription
async function uploadAndRead(fileToSend) {
  errorBox.hidden = true;
  try {
    const formData = new FormData();
    formData.append('photo', fileToSend);
    const data = await callStreamingEndpoint(
      '/api/read-prescription',
      { method: 'POST', body: formData },
      'Reading prescription...'
    );
    renderConfirmScreen(currentPhotoUrl, data);
  } catch (err) {
    showHomeError(err.message || 'Something went wrong. Please tap Retry.', err.retryable !== false);
  }
}

// Send confirmed medicines (skipping crossed_out) to /api/explain
async function requestExplanation() {
  if (!lastReadData) return;
  confirmErrorBox.hidden = true;

  const allMedicines = Array.isArray(lastReadData.medicines) ? lastReadData.medicines : [];
  const activeMedicines = allMedicines
    .filter((med) => med && med.status !== 'crossed_out' && (med.name_as_written || '').trim() !== '')
    .map(({ name_as_written, strength, dosing_as_written, duration, status }) => ({
      name_as_written,
      strength,
      dosing_as_written,
      duration,
      status,
    }));
  const otherInstructions = Array.isArray(lastReadData.other_instructions)
    ? lastReadData.other_instructions
    : [];

  try {
    const data = await callStreamingEndpoint(
      '/api/explain',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          medicines: activeMedicines,
          other_instructions: otherInstructions,
        }),
      },
      'Explaining your medicines...'
    );
    lastExplainData = data;
    renderExplainScreen();
  } catch (err) {
    showConfirmError(
      err.message || 'Could not explain this prescription. Please tap Retry.',
      err.retryable !== false
    );
  }
}

// Copy all active medicine names from the explanation screen
async function copyAllMedicineNames() {
  if (!lastExplainData || !Array.isArray(lastExplainData.medicines)) return;
  const names = lastExplainData.medicines
    .map((m) => m.name_as_written)
    .filter(Boolean)
    .join('\n');

  if (!names) return;

  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(names);
    } else {
      const textarea = document.createElement('textarea');
      textarea.value = names;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      textarea.remove();
    }
    copyNamesLabel.textContent = 'Copied!';
    setTimeout(() => {
      copyNamesLabel.textContent = 'Copy medicine names';
    }, 2000);
  } catch {
    copyNamesLabel.textContent = 'Copy failed';
    setTimeout(() => {
      copyNamesLabel.textContent = 'Copy medicine names';
    }, 2000);
  }
}

// Called when the user takes a photo or picks one from the gallery
async function handlePhotoSelected(file) {
  if (!file) return;

  errorBox.hidden = true;

  if (currentPhotoUrl) {
    URL.revokeObjectURL(currentPhotoUrl);
  }
  currentPhotoUrl = URL.createObjectURL(file);
  loadingPreview.src = currentPhotoUrl;
  loadingText.textContent = 'Preparing photo...';
  loadingHint.textContent = 'Resizing for a faster upload.';
  showScreen('loading');

  lastPreparedFile = await resizeImageIfNeeded(file, MAX_IMAGE_SIDE_PX);
  await uploadAndRead(lastPreparedFile);
}

// Wire up buttons and toggles
takePhotoBtn.addEventListener('click', () => cameraInput.click());
galleryBtn.addEventListener('click', () => galleryInput.click());

cameraInput.addEventListener('change', (event) => {
  handlePhotoSelected(event.target.files[0]);
});

galleryInput.addEventListener('change', (event) => {
  handlePhotoSelected(event.target.files[0]);
});

retryBtn.addEventListener('click', () => {
  if (lastPreparedFile) {
    uploadAndRead(lastPreparedFile);
  }
});

addMedicineBtn.addEventListener('click', handleAddMissingMedicine);
continueBtn.addEventListener('click', requestExplanation);
explainRetryBtn.addEventListener('click', requestExplanation);

langEnBtn.addEventListener('click', () => {
  currentLang = 'en';
  renderExplainScreen();
});

langUrBtn.addEventListener('click', () => {
  currentLang = 'ur';
  renderExplainScreen();
});

copyNamesBtn.addEventListener('click', copyAllMedicineNames);

backBtn.addEventListener('click', goHome);
scanAnotherBtn.addEventListener('click', goHome);
explainBackBtn.addEventListener('click', () => showScreen('confirm'));
explainScanAnotherBtn.addEventListener('click', goHome);
