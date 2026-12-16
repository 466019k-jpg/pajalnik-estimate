import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  LIMITS,
  parseDataset,
  calculateEstimate,
  formatMoney,
  formatDateRu,
  buildEstimateText,
} from '../core.mjs';

const demoText = await readFile(new URL('../demo_repairs.json', import.meta.url), 'utf8');
const demoData = JSON.parse(demoText);
const demoResult = parseDataset(demoText);

function normalized(text) {
  return text.replaceAll('\u00a0', ' ').replaceAll('\u202f', ' ');
}

test('демо-файл проходит проверку и содержит три услуги', () => {
  assert.equal(demoResult.ok, true);
  assert.equal(demoResult.dataset.workshop, 'Паяльник');
  assert.equal(demoResult.dataset.contact, 'client@example.com');
  assert.equal(demoResult.dataset.currency, 'RUB');
  assert.equal(demoResult.dataset.services.length, 3);
  assert.deepEqual(demoResult.dataset.services[2], {
    name: 'Замена батареи',
    price: 2200,
    note: 'За работу',
  });
});

test('основной сценарий: 1 диагностика, 1 чистка и 2 замены батареи = 6 800 ₽', () => {
  const estimate = calculateEstimate(demoResult.dataset, { 0: 1, 1: 1, 2: 2 });

  assert.equal(estimate.totalCents, 680_000);
  assert.equal(estimate.positionCount, 3);
  assert.equal(estimate.itemCount, 4);
  assert.deepEqual(
    estimate.lines.map((line) => [line.name, line.quantity, line.sumCents]),
    [
      ['Диагностика', 1, 90_000],
      ['Чистка ноутбука', 1, 150_000],
      ['Замена батареи', 2, 440_000],
    ],
  );
});

test('пустой выбор даёт нулевую смету без позиций', () => {
  const estimate = calculateEstimate(demoResult.dataset, {});
  assert.equal(estimate.totalCents, 0);
  assert.equal(estimate.lines.length, 0);
  assert.equal(estimate.positionCount, 0);
  assert.equal(estimate.itemCount, 0);
});

test('текст сметы содержит мастерскую, строки, примечание, дату и итог', () => {
  const estimate = calculateEstimate(demoResult.dataset, { 0: 1, 1: 1, 2: 2 });
  const date = new Date(2026, 11, 16, 12, 0, 0);
  const text = normalized(buildEstimateText(demoResult.dataset, estimate, date));

  assert.match(text, /^Смета\n/);
  assert.ok(text.includes('Мастерская: Паяльник'));
  assert.ok(text.includes('Контакт: client@example.com'));
  assert.ok(text.includes('Дата: 16.12.2026'));
  assert.ok(text.includes('3. Замена батареи (За работу) — 2 200 ₽ × 2 = 4 400 ₽'));
  assert.ok(text.includes('Итого: 6 800 ₽'));
});

test('текст для пустой сметы явно сообщает об отсутствии позиций', () => {
  const estimate = calculateEstimate(demoResult.dataset, {});
  const text = normalized(buildEstimateText(demoResult.dataset, estimate, new Date(2026, 11, 16)));

  assert.ok(text.includes('Позиции не выбраны.'));
  assert.ok(text.includes('Итого: 0 ₽'));
});

test('денежный формат и дата', () => {
  assert.equal(normalized(formatMoney(680_000)), '6 800 ₽');
  assert.equal(normalized(formatMoney(1250)), '12,50 ₽');
  assert.equal(normalized(formatMoney(0)), '0 ₽');
  assert.equal(formatDateRu(new Date(2026, 0, 5)), '05.01.2026');
  assert.throws(() => formatDateRu(new Date('invalid')), /Некорректная дата/);
  assert.throws(() => formatMoney(Number.NaN), /Сумма должна быть числом/);
});

test('цена 0 и дробная цена с двумя знаками допустимы', () => {
  const zero = parseDataset({ ...demoData, services: [{ name: 'Консультация', price: 0 }] });
  assert.equal(zero.ok, true);
  assert.equal(calculateEstimate(zero.dataset, { 0: 99 }).totalCents, 0);

  const decimal = parseDataset({ ...demoData, services: [{ name: 'Мелкий ремонт', price: 10.05 }] });
  assert.equal(decimal.ok, true);
  assert.equal(calculateEstimate(decimal.dataset, { 0: 2 }).totalCents, 2010);
});

test('количество: границы 1 и 99 допустимы, остальные значения отклоняются', () => {
  const dataset = demoResult.dataset;
  assert.equal(calculateEstimate(dataset, { 0: 1 }).totalCents, 90_000);
  assert.equal(calculateEstimate(dataset, { 0: 99 }).totalCents, 8_910_000);

  for (const badQuantity of [0, -1, 100, 1.5, '2', null]) {
    assert.throws(
      () => calculateEstimate(dataset, { 0: badQuantity }),
      /должно быть целым числом от 1 до 99/,
      `количество ${badQuantity} должно отклоняться`,
    );
  }
  assert.throws(() => calculateEstimate(dataset, { 3: 1 }), /Нет услуги с номером 3/);
  assert.throws(() => calculateEstimate(dataset, { abc: 1 }), /Нет услуги с номером abc/);
});

test('некорректный JSON и пустой ввод отклоняются с понятными сообщениями', () => {
  assert.deepEqual(parseDataset(''), {
    ok: false,
    errors: ['Введите JSON с данными мастерской.'],
  });

  const broken = parseDataset('{"workshop": "Паяльник",');
  assert.equal(broken.ok, false);
  assert.match(broken.errors[0], /Не удалось прочитать JSON/);

  for (const value of ['[]', 'null', '"текст"', '42']) {
    const result = parseDataset(value);
    assert.equal(result.ok, false);
    assert.match(result.errors[0], /должен быть объектом/);
  }
});

test('ошибки структуры собираются в один список', () => {
  const result = parseDataset({
    workshop: '   ',
    currency: 'USD',
    contact: '',
    services: [],
  });

  assert.equal(result.ok, false);
  const text = result.errors.join('\n');
  assert.match(text, /название мастерской/);
  assert.match(text, /контакт/);
  assert.match(text, /хотя бы одну услугу/);
  assert.match(text, /только валюта RUB/);

  const withoutCurrency = parseDataset({ ...demoData, currency: '' });
  assert.equal(withoutCurrency.ok, false);
  assert.match(withoutCurrency.errors.join('\n'), /Укажите валюту/);
});

test('ошибки в услугах: имя, дубликат, цена, примечание', () => {
  const result = parseDataset({
    ...demoData,
    services: [
      { name: '', price: 100 },
      { name: 'Диагностика', price: -1, note: 42 },
      { name: 'Диагностика', price: 10.005 },
      { name: 'Слишком дорого', price: LIMITS.maxPrice + 1 },
      { name: 'Не число', price: '100' },
      'не объект',
    ],
  });

  assert.equal(result.ok, false);
  const text = result.errors.join('\n');
  assert.match(text, /Услуга №1: укажите название/);
  assert.match(text, /Услуга №2: примечание "note" должно быть строкой/);
  assert.match(text, /Услуга №2: цена не может быть отрицательной/);
  assert.match(text, /Услуга №3: название «Диагностика» уже встречается/);
  assert.match(text, /Услуга №3: цена может содержать не более двух знаков/);
  assert.match(text, /Услуга №4: цена больше допустимого максимума/);
  assert.match(text, /Услуга №5: цена "price" должна быть числом/);
  assert.match(text, /Услуга №6: ожидается объект/);
});

test('слишком длинные строки и слишком много услуг отклоняются', () => {
  const longName = 'я'.repeat(LIMITS.maxNameLength + 1);
  const longResult = parseDataset({
    ...demoData,
    workshop: 'м'.repeat(LIMITS.maxWorkshopLength + 1),
    contact: 'к'.repeat(LIMITS.maxContactLength + 1),
    services: [{ name: longName, price: 10, note: 'п'.repeat(LIMITS.maxNoteLength + 1) }],
  });
  assert.equal(longResult.ok, false);
  const text = longResult.errors.join('\n');
  assert.match(text, /Название мастерской длиннее/);
  assert.match(text, /Контакт длиннее/);
  assert.match(text, /название длиннее/);
  assert.match(text, /примечание длиннее/);

  const manyServices = parseDataset({
    ...demoData,
    services: Array.from({ length: LIMITS.maxServices + 1 }, (_, index) => ({
      name: `Услуга ${index + 1}`,
      price: 1,
    })),
  });
  assert.equal(manyServices.ok, false);
  assert.match(manyServices.errors.join('\n'), /не больше 50 услуг/);
});

test('данные и выбор не изменяются при расчёте', () => {
  const dataset = structuredClone(demoResult.dataset);
  const before = JSON.stringify(dataset);
  const selection = { 2: 2, 0: 1 };
  const selectionBefore = JSON.stringify(selection);

  calculateEstimate(dataset, selection);

  assert.equal(JSON.stringify(dataset), before);
  assert.equal(JSON.stringify(selection), selectionBefore);
});
