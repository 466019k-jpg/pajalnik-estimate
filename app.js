import {
  LIMITS,
  parseDataset,
  calculateEstimate,
  formatMoney,
  formatDateRu,
  buildEstimateText,
} from './core.mjs';

const STORAGE_KEY = 'pajalnik-estimate-v1';
const MAX_FILE_BYTES = 512 * 1024;

const elements = {
  dataInput: document.querySelector('#data-input'),
  applyButton: document.querySelector('#apply-button'),
  fileInput: document.querySelector('#file-input'),
  demoButton: document.querySelector('#demo-button'),
  resetButton: document.querySelector('#reset-button'),
  dataStatus: document.querySelector('#data-status'),
  dataErrors: document.querySelector('#data-errors'),
  catalog: document.querySelector('#catalog'),
  catalogEmpty: document.querySelector('#catalog-empty'),
  catalogCount: document.querySelector('#catalog-count'),
  statusPill: document.querySelector('#estimate-status'),
  paper: document.querySelector('#estimate-preview'),
  previewDate: document.querySelector('#preview-date'),
  previewWorkshop: document.querySelector('#preview-workshop'),
  previewContact: document.querySelector('#preview-contact'),
  previewLines: document.querySelector('#preview-lines'),
  previewTotalRow: document.querySelector('#preview-total-row'),
  previewTotal: document.querySelector('#preview-total'),
  previewFoot: document.querySelector('#preview-foot'),
  copyButton: document.querySelector('#copy-button'),
  downloadButton: document.querySelector('#download-button'),
  printButton: document.querySelector('#print-button'),
  toast: document.querySelector('#toast'),
};

const state = {
  dataset: null,
  selection: new Map(),
  estimate: emptyEstimate(),
  appliedRaw: '',
};

let toastTimer;

function emptyEstimate() {
  return { lines: [], totalCents: 0, positionCount: 0, itemCount: 0 };
}

function createElement(tag, className, text) {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

function pluralize(count, forms) {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) {
    return forms[0];
  }
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
    return forms[1];
  }
  return forms[2];
}

function servicesLabel(dataset) {
  const count = dataset.services.length;
  return `${count} ${pluralize(count, ['услуга', 'услуги', 'услуг'])}`;
}

function formatDatasetForEditor(dataset) {
  const lines = [
    '{',
    `  "workshop": ${JSON.stringify(dataset.workshop)},`,
    `  "currency": ${JSON.stringify(dataset.currency)},`,
    '  "services": [',
  ];
  dataset.services.forEach((service, index) => {
    const comma = index === dataset.services.length - 1 ? '' : ',';
    lines.push(`    ${JSON.stringify(service)}${comma}`);
  });
  lines.push('  ],', `  "contact": ${JSON.stringify(dataset.contact)}`, '}');
  return lines.join('\n');
}

function clampQuantity(value, fallback = 1) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return fallback;
  }
  return Math.min(LIMITS.maxQuantity, Math.max(1, Math.round(numeric)));
}

function setDataStatus(message, tone = 'info') {
  elements.dataStatus.textContent = message;
  if (tone === 'info') {
    elements.dataStatus.removeAttribute('data-tone');
  } else {
    elements.dataStatus.dataset.tone = tone;
  }
}

function showErrors(errors) {
  elements.dataErrors.replaceChildren(
    ...errors.map((message) => createElement('li', null, message)),
  );
  elements.dataErrors.hidden = false;
}

function hideErrors() {
  elements.dataErrors.hidden = true;
  elements.dataErrors.replaceChildren();
}

function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    elements.toast.classList.remove('is-visible');
  }, 2800);
}

function persist() {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        raw: state.appliedRaw,
        selection: Object.fromEntries(state.selection),
      }),
    );
  } catch {
    // Хранилище может быть отключено в приватном режиме — приложение продолжает работать.
  }
}

function applyRaw(raw, { announce = true } = {}) {
  const parsed = parseDataset(String(raw ?? ''));
  if (!parsed.ok) {
    showErrors(parsed.errors);
    if (announce) {
      setDataStatus('Данные не применены: исправьте ошибки в JSON.', 'error');
    }
    return false;
  }

  hideErrors();
  state.appliedRaw = String(raw ?? '');
  state.dataset = parsed.dataset;
  state.selection = new Map();
  state.estimate = calculateEstimate(parsed.dataset, {});

  renderCatalog();
  renderPreview();

  if (announce) {
    setDataStatus(`Данные применены: ${servicesLabel(parsed.dataset)}.`, 'success');
  }
  persist();
  return true;
}

function renderCatalog() {
  const { dataset } = state;
  elements.catalog.replaceChildren();

  if (!dataset) {
    elements.catalogEmpty.hidden = false;
    elements.catalogCount.hidden = true;
    elements.catalogCount.textContent = '';
    return;
  }

  elements.catalogEmpty.hidden = true;
  elements.catalogCount.hidden = false;
  elements.catalogCount.textContent = servicesLabel(dataset);

  const fragment = document.createDocumentFragment();

  dataset.services.forEach((service, index) => {
    const card = createElement('article', 'service-card');
    card.dataset.index = String(index);

    const topRow = createElement('div', 'service-row');

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.className = 'service-select';
    checkbox.id = `service-${index}`;
    checkbox.dataset.role = 'select';
    checkbox.dataset.index = String(index);

    const text = createElement('div', 'service-text');
    const name = createElement('label', 'service-name', service.name);
    name.htmlFor = checkbox.id;
    text.append(name);
    if (service.note) {
      text.append(createElement('p', 'service-note', service.note));
    }

    const price = createElement('div', 'service-price');
    price.append(
      createElement('strong', null, formatMoney(Math.round(service.price * 100))),
      createElement('span', null, 'за услугу'),
    );

    topRow.append(checkbox, text, price);

    const bottomRow = createElement('div', 'service-row service-row--bottom');
    const qtyControl = createElement('div', 'qty-control');
    qtyControl.setAttribute('role', 'group');
    qtyControl.setAttribute('aria-label', `Количество услуги «${service.name}»`);

    const decrement = createElement('button', 'qty-button', '−');
    decrement.type = 'button';
    decrement.dataset.action = 'dec';
    decrement.dataset.index = String(index);
    decrement.setAttribute('aria-label', `Уменьшить количество: ${service.name}`);

    const qtyInput = document.createElement('input');
    qtyInput.type = 'number';
    qtyInput.className = 'qty-input';
    qtyInput.min = '1';
    qtyInput.max = String(LIMITS.maxQuantity);
    qtyInput.step = '1';
    qtyInput.value = '1';
    qtyInput.inputMode = 'numeric';
    qtyInput.dataset.role = 'qty';
    qtyInput.dataset.index = String(index);
    qtyInput.setAttribute('aria-label', `Количество: ${service.name}`);

    const increment = createElement('button', 'qty-button', '+');
    increment.type = 'button';
    increment.dataset.action = 'inc';
    increment.dataset.index = String(index);
    increment.setAttribute('aria-label', `Увеличить количество: ${service.name}`);

    qtyControl.append(decrement, qtyInput, increment);

    const lineTotal = createElement('div', 'line-total', 'Не выбрано');
    lineTotal.dataset.role = 'line-total';
    lineTotal.dataset.index = String(index);

    bottomRow.append(qtyControl, lineTotal);
    card.append(topRow, bottomRow);
    fragment.append(card);
  });

  elements.catalog.append(fragment);
  dataset.services.forEach((_, index) => updateCard(index));
}

function getCard(index) {
  return elements.catalog.querySelector(`.service-card[data-index="${index}"]`);
}

function updateLineTotal(index) {
  const card = getCard(index);
  if (!card || !state.dataset) {
    return;
  }
  const lineTotal = card.querySelector('[data-role="line-total"]');
  if (!state.selection.has(index)) {
    lineTotal.textContent = 'Не выбрано';
    lineTotal.classList.remove('is-active');
    return;
  }
  const quantity = state.selection.get(index);
  const unitPriceCents = Math.round(state.dataset.services[index].price * 100);
  lineTotal.textContent = formatMoney(unitPriceCents * quantity);
  lineTotal.classList.add('is-active');
}

function updateCard(index) {
  const card = getCard(index);
  if (!card) {
    return;
  }

  const selected = state.selection.has(index);
  const quantity = state.selection.get(index) ?? 1;

  card.classList.toggle('is-selected', selected);
  card.querySelector('[data-role="select"]').checked = selected;

  const qtyInput = card.querySelector('[data-role="qty"]');
  qtyInput.disabled = !selected;
  qtyInput.value = String(quantity);

  const decrement = card.querySelector('[data-action="dec"]');
  const increment = card.querySelector('[data-action="inc"]');
  decrement.disabled = !selected || quantity <= 1;
  increment.disabled = !selected || quantity >= LIMITS.maxQuantity;

  updateLineTotal(index);
}

function renderPreview() {
  const { dataset, estimate } = state;
  const hasItems = Boolean(dataset) && estimate.lines.length > 0;

  elements.paper.classList.toggle('is-empty', !hasItems);
  elements.previewDate.textContent = dataset ? formatDateRu(new Date()) : '';
  elements.previewWorkshop.textContent = dataset
    ? dataset.workshop
    : 'Здесь появится смета';
  elements.previewContact.textContent = dataset
    ? `Контакт: ${dataset.contact}`
    : 'Загрузите прайс, отметьте услуги — и расчёт появится на этом листе.';

  elements.previewLines.replaceChildren();

  if (!dataset) {
    elements.previewLines.append(
      createPaperEmpty('Прайс ещё не загружен', 'Нажмите «Загрузить демо» или примените свой JSON.'),
    );
  } else if (!hasItems) {
    elements.previewLines.append(
      createPaperEmpty('Смета пока пустая', 'Отметьте услуги слева — строки и итог появятся сразу.'),
    );
  } else {
    estimate.lines.forEach((line, position) => {
      const item = createElement('div', 'paper-line');
      const head = createElement('div', 'paper-line-head');
      const title = createElement('div', 'paper-line-title');
      title.append(
        createElement('span', 'paper-line-num', String(position + 1).padStart(2, '0')),
        createElement('span', 'paper-line-name', line.name),
      );
      head.append(title, createElement('span', 'paper-line-sum', formatMoney(line.sumCents)));

      const metaParts = [`${line.quantity} × ${formatMoney(line.unitPriceCents)}`];
      if (line.note) {
        metaParts.push(line.note);
      }
      item.append(head, createElement('p', 'paper-line-meta', metaParts.join(' · ')));
      elements.previewLines.append(item);
    });
  }

  elements.previewTotalRow.hidden = !hasItems;
  elements.previewFoot.hidden = !hasItems;
  elements.previewTotal.textContent = formatMoney(estimate.totalCents);

  if (!dataset) {
    setStatusPill('Ожидает данные', 'empty');
  } else if (!hasItems) {
    setStatusPill('Черновик', 'draft');
  } else {
    setStatusPill('Готова к отправке', 'ready');
  }

  const actionsDisabled = !hasItems;
  elements.copyButton.disabled = actionsDisabled;
  elements.downloadButton.disabled = actionsDisabled;
  elements.printButton.disabled = actionsDisabled;
}

function createPaperEmpty(title, hint) {
  const box = createElement('div', 'paper-empty');
  box.append(createElement('strong', null, title), createElement('span', null, hint));
  return box;
}

function setStatusPill(text, stateName) {
  elements.statusPill.textContent = text;
  elements.statusPill.dataset.state = stateName;
}

function refreshEstimate() {
  if (!state.dataset) {
    state.estimate = emptyEstimate();
    renderPreview();
    return;
  }
  state.estimate = calculateEstimate(state.dataset, Object.fromEntries(state.selection));
  renderPreview();
  persist();
}

function handleCatalogChange(event) {
  const target = event.target;
  if (!(target instanceof HTMLElement)) {
    return;
  }
  const index = Number(target.dataset.index);
  if (!Number.isInteger(index)) {
    return;
  }

  if (target.dataset.role === 'select') {
    if (target.checked) {
      const qtyInput = getCard(index)?.querySelector('[data-role="qty"]');
      state.selection.set(index, clampQuantity(qtyInput?.value ?? 1));
    } else {
      state.selection.delete(index);
    }
    updateCard(index);
    refreshEstimate();
    return;
  }

  if (target.dataset.role === 'qty' && state.selection.has(index)) {
    state.selection.set(index, clampQuantity(target.value, state.selection.get(index)));
    updateCard(index);
    refreshEstimate();
  }
}

function handleCatalogInput(event) {
  const target = event.target;
  if (
    !(target instanceof HTMLInputElement) ||
    target.dataset.role !== 'qty' ||
    !state.selection.has(Number(target.dataset.index))
  ) {
    return;
  }

  const index = Number(target.dataset.index);
  const value = Number(target.value);
  if (!Number.isInteger(value) || value < 1 || value > LIMITS.maxQuantity) {
    return;
  }

  state.selection.set(index, value);
  updateLineTotal(index);
  refreshEstimate();
}

function handleCatalogClick(event) {
  const target = event.target;
  if (!(target instanceof Element)) {
    return;
  }
  const button = target.closest('button[data-action]');
  if (!(button instanceof HTMLButtonElement)) {
    return;
  }

  const index = Number(button.dataset.index);
  if (!Number.isInteger(index) || !state.selection.has(index)) {
    return;
  }

  const current = state.selection.get(index);
  const next = clampQuantity(current + (button.dataset.action === 'inc' ? 1 : -1), current);
  if (next === current) {
    return;
  }

  state.selection.set(index, next);
  updateCard(index);
  refreshEstimate();
}

function applyFromTextarea() {
  applyRaw(elements.dataInput.value);
}

async function loadDemo() {
  const originalLabel = elements.demoButton.textContent;
  elements.demoButton.disabled = true;
  elements.demoButton.textContent = 'Загружаю…';

  try {
    const response = await fetch('demo_repairs.json', { cache: 'no-store' });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const parsed = parseDataset(await response.text());
    if (!parsed.ok) {
      showErrors(parsed.errors);
      setDataStatus('Демо-данные не загружены.', 'error');
      return;
    }
    const editorText = formatDatasetForEditor(parsed.dataset);
    elements.dataInput.value = editorText;
    if (applyRaw(editorText, { announce: false })) {
      setDataStatus(`Демо-данные загружены: ${servicesLabel(state.dataset)}.`, 'success');
    }
  } catch {
    const message =
      'Не удалось открыть demo_repairs.json. Запустите проект через локальный сервер (см. README) или выберите файл кнопкой «Выбрать JSON».';
    showErrors([message]);
    setDataStatus('Демо-данные не загружены.', 'error');
  } finally {
    elements.demoButton.disabled = false;
    elements.demoButton.textContent = originalLabel;
  }
}

async function handleFileChange() {
  const file = elements.fileInput.files?.[0];
  if (!file) {
    return;
  }

  try {
    if (file.size > MAX_FILE_BYTES) {
      showErrors([`Файл больше ${MAX_FILE_BYTES / 1024} КБ. Для прайса из 50 услуг это не требуется.`]);
      setDataStatus('Файл не загружен.', 'error');
      return;
    }
    const text = (await file.text()).trimEnd();
    elements.dataInput.value = text;
    if (applyRaw(text, { announce: false })) {
      setDataStatus(`Файл «${file.name}» загружен: ${servicesLabel(state.dataset)}.`, 'success');
    }
  } catch {
    showErrors(['Не удалось прочитать выбранный файл.']);
    setDataStatus('Файл не загружен.', 'error');
  } finally {
    elements.fileInput.value = '';
  }
}

function resetAll() {
  state.dataset = null;
  state.selection.clear();
  state.estimate = emptyEstimate();
  state.appliedRaw = '';
  elements.dataInput.value = '';
  hideErrors();
  setDataStatus('');
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Если хранилище недоступно, очищать нечего.
  }
  renderCatalog();
  renderPreview();
  elements.dataInput.focus();
  showToast('Форма очищена.');
}

function currentEstimateText() {
  if (!state.dataset || state.estimate.lines.length === 0) {
    return '';
  }
  return buildEstimateText(state.dataset, state.estimate, new Date());
}

function isoDate() {
  return formatDateRu(new Date()).split('.').reverse().join('-');
}

function downloadEstimate() {
  const text = currentEstimateText();
  if (!text) {
    return;
  }

  const blob = new Blob(['\uFEFF', text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `smeta-${isoDate()}.txt`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast('Файл со сметой скачан.');
}

function legacyCopy(text) {
  const helper = document.createElement('textarea');
  helper.value = text;
  helper.setAttribute('readonly', '');
  helper.style.position = 'fixed';
  helper.style.top = '0';
  helper.style.left = '-9999px';
  document.body.append(helper);
  helper.focus();
  helper.select();
  helper.setSelectionRange(0, helper.value.length);

  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  }
  helper.remove();
  return copied;
}

async function copyEstimate() {
  const text = currentEstimateText();
  if (!text) {
    return;
  }

  let copied = legacyCopy(text);
  if (!copied && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch {
      copied = false;
    }
  }

  showToast(
    copied
      ? 'Смета скопирована в буфер обмена.'
      : 'Не удалось скопировать. Скачайте файл .txt.',
  );
}

function printEstimate() {
  if (!currentEstimateText()) {
    return;
  }
  window.print();
}

function restoreState() {
  let saved;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return false;
    }
    saved = JSON.parse(raw);
  } catch {
    return false;
  }

  if (!saved || typeof saved.raw !== 'string') {
    return false;
  }

  const parsed = parseDataset(saved.raw);
  if (!parsed.ok) {
    return false;
  }

  const selection = new Map();
  if (saved.selection && typeof saved.selection === 'object' && !Array.isArray(saved.selection)) {
    for (const [key, quantity] of Object.entries(saved.selection)) {
      const index = Number(key);
      if (
        Number.isInteger(index) &&
        index >= 0 &&
        index < parsed.dataset.services.length &&
        Number.isInteger(quantity) &&
        quantity >= 1 &&
        quantity <= LIMITS.maxQuantity
      ) {
        selection.set(index, quantity);
      }
    }
  }

  state.dataset = parsed.dataset;
  state.selection = selection;
  state.estimate = calculateEstimate(parsed.dataset, Object.fromEntries(selection));
  state.appliedRaw = saved.raw;
  elements.dataInput.value = saved.raw;

  renderCatalog();
  renderPreview();
  setDataStatus(`Восстановлены последние данные: ${servicesLabel(parsed.dataset)}.`);
  return true;
}

function bindEvents() {
  elements.applyButton.addEventListener('click', applyFromTextarea);
  elements.demoButton.addEventListener('click', loadDemo);
  elements.resetButton.addEventListener('click', resetAll);
  elements.fileInput.addEventListener('change', handleFileChange);

  elements.dataInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      applyFromTextarea();
    }
  });

  elements.catalog.addEventListener('change', handleCatalogChange);
  elements.catalog.addEventListener('input', handleCatalogInput);
  elements.catalog.addEventListener('click', handleCatalogClick);

  elements.copyButton.addEventListener('click', copyEstimate);
  elements.downloadButton.addEventListener('click', downloadEstimate);
  elements.printButton.addEventListener('click', printEstimate);
}

function init() {
  bindEvents();
  if (!restoreState()) {
    renderCatalog();
    renderPreview();
  }
}

init();
