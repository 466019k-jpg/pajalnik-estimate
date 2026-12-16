export const LIMITS = Object.freeze({
  maxServices: 50,
  maxWorkshopLength: 80,
  maxContactLength: 120,
  maxNameLength: 120,
  maxNoteLength: 200,
  maxQuantity: 99,
  maxPrice: 10_000_000,
});

const SUPPORTED_CURRENCY = 'RUB';

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function cleanText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function isPricePrecisionValid(price) {
  const cents = price * 100;
  return Math.abs(cents - Math.round(cents)) <= 1e-9;
}

/**
 * Проверяет JSON-строку или готовый объект с данными мастерской.
 * Возвращает либо { ok: true, dataset }, либо { ok: false, errors }.
 */
export function parseDataset(input) {
  let source = input;

  if (typeof input === 'string') {
    const text = input.trim();
    if (!text) {
      return { ok: false, errors: ['Введите JSON с данными мастерской.'] };
    }
    try {
      source = JSON.parse(text);
    } catch {
      return {
        ok: false,
        errors: ['Не удалось прочитать JSON. Проверьте кавычки, запятые и скобки.'],
      };
    }
  }

  if (!isPlainObject(source)) {
    return { ok: false, errors: ['Корневой элемент JSON должен быть объектом.'] };
  }

  const errors = [];

  const workshop = cleanText(source.workshop);
  if (!workshop) {
    errors.push('Укажите название мастерской в поле "workshop".');
  } else if (workshop.length > LIMITS.maxWorkshopLength) {
    errors.push(`Название мастерской длиннее ${LIMITS.maxWorkshopLength} символов.`);
  }

  const contact = cleanText(source.contact);
  if (!contact) {
    errors.push('Укажите контакт для клиента в поле "contact".');
  } else if (contact.length > LIMITS.maxContactLength) {
    errors.push(`Контакт длиннее ${LIMITS.maxContactLength} символов.`);
  }

  const currency = cleanText(source.currency).toUpperCase();
  if (!currency) {
    errors.push('Укажите валюту в поле "currency".');
  } else if (currency !== SUPPORTED_CURRENCY) {
    errors.push('Поддерживается только валюта RUB.');
  }

  const services = [];
  const seenNames = new Set();

  if (!Array.isArray(source.services) || source.services.length === 0) {
    errors.push('Добавьте хотя бы одну услугу в массив "services".');
  } else if (source.services.length > LIMITS.maxServices) {
    errors.push(`В прайсе может быть не больше ${LIMITS.maxServices} услуг.`);
  } else {
    source.services.forEach((item, index) => {
      const label = `Услуга №${index + 1}`;

      if (!isPlainObject(item)) {
        errors.push(`${label}: ожидается объект с полями "name" и "price".`);
        return;
      }

      const name = cleanText(item.name);
      if (!name) {
        errors.push(`${label}: укажите название в поле "name".`);
      } else if (name.length > LIMITS.maxNameLength) {
        errors.push(`${label}: название длиннее ${LIMITS.maxNameLength} символов.`);
      } else if (seenNames.has(name)) {
        errors.push(`${label}: название «${name}» уже встречается в прайсе.`);
      }
      if (name) {
        seenNames.add(name);
      }

      let note = '';
      if (item.note !== undefined && item.note !== null) {
        if (typeof item.note !== 'string') {
          errors.push(`${label}: примечание "note" должно быть строкой.`);
        } else {
          note = item.note.trim();
          if (note.length > LIMITS.maxNoteLength) {
            errors.push(`${label}: примечание длиннее ${LIMITS.maxNoteLength} символов.`);
          }
        }
      }

      const price = item.price;
      if (typeof price !== 'number' || !Number.isFinite(price)) {
        errors.push(`${label}: цена "price" должна быть числом.`);
      } else if (price < 0) {
        errors.push(`${label}: цена не может быть отрицательной.`);
      } else if (price > LIMITS.maxPrice) {
        errors.push(`${label}: цена больше допустимого максимума ${LIMITS.maxPrice} ₽.`);
      } else if (!isPricePrecisionValid(price)) {
        errors.push(`${label}: цена может содержать не более двух знаков после запятой.`);
      }

      services.push({ name, price, ...(note ? { note } : {}) });
    });
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    dataset: { workshop, currency: SUPPORTED_CURRENCY, contact, services },
  };
}

/**
 * Считает смету в копейках, чтобы избежать ошибок округления.
 * selection: { "0": 1, "2": 2 } — номер услуги и количество (1..99).
 */
export function calculateEstimate(dataset, selection = {}) {
  if (!isPlainObject(dataset) || !Array.isArray(dataset.services)) {
    throw new Error('Некорректные данные мастерской.');
  }
  if (!isPlainObject(selection)) {
    throw new Error('Некорректный выбор услуг.');
  }

  const lines = [];
  let totalCents = 0;

  for (const [key, quantity] of Object.entries(selection)) {
    const index = Number(key);
    if (!Number.isInteger(index) || index < 0 || index >= dataset.services.length) {
      throw new Error(`Нет услуги с номером ${key}.`);
    }
    if (
      !Number.isInteger(quantity) ||
      quantity < 1 ||
      quantity > LIMITS.maxQuantity
    ) {
      throw new Error(
        `Количество для услуги «${dataset.services[index].name}» должно быть целым числом от 1 до ${LIMITS.maxQuantity}.`,
      );
    }

    const service = dataset.services[index];
    const unitPriceCents = Math.round(service.price * 100);
    const sumCents = unitPriceCents * quantity;
    totalCents += sumCents;

    lines.push({
      index,
      name: service.name,
      ...(service.note ? { note: service.note } : {}),
      unitPriceCents,
      quantity,
      sumCents,
    });
  }

  lines.sort((a, b) => a.index - b.index);

  return {
    lines,
    totalCents,
    positionCount: lines.length,
    itemCount: lines.reduce((sum, line) => sum + line.quantity, 0),
  };
}

export function formatMoney(cents, currency = SUPPORTED_CURRENCY) {
  if (!Number.isFinite(cents)) {
    throw new Error('Сумма должна быть числом.');
  }
  const hasKopecks = Math.round(cents) % 100 !== 0;
  return new Intl.NumberFormat('ru-RU', {
    style: 'currency',
    currency,
    minimumFractionDigits: hasKopecks ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(cents / 100);
}

export function formatDateRu(date = new Date()) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    throw new Error('Некорректная дата.');
  }
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  return `${day}.${month}.${date.getFullYear()}`;
}

/**
 * Готовит текст сметы для копирования, скачивания и печати.
 */
export function buildEstimateText(dataset, estimate, date = new Date()) {
  const lineTexts = estimate.lines.map((line, position) => {
    const note = line.note ? ` (${line.note})` : '';
    return `${position + 1}. ${line.name}${note} — ${formatMoney(line.unitPriceCents)} × ${line.quantity} = ${formatMoney(line.sumCents)}`;
  });

  const body = lineTexts.length > 0 ? lineTexts.join('\n') : 'Позиции не выбраны.';

  return [
    'Смета',
    `Мастерская: ${dataset.workshop}`,
    `Контакт: ${dataset.contact}`,
    `Дата: ${formatDateRu(date)}`,
    '',
    body,
    '',
    `Итого: ${formatMoney(estimate.totalCents)}`,
    '',
  ].join('\n');
}
