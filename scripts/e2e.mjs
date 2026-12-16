// Сквозная проверка приложения в настоящем браузере.
// Требует установленный Playwright: npm install --no-save playwright && npx playwright install chromium
// Для запуска с уже установленным Chromium: CHROMIUM_EXECUTABLE=/путь/к/chromium node scripts/e2e.mjs

import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const SHOTS = fileURLToPath(new URL('../docs/screenshots/', import.meta.url));
const DEMO_PATH = fileURLToPath(new URL('../demo_repairs.json', import.meta.url));

const MIME_TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
};

const server = createServer(async (request, response) => {
  try {
    const requestUrl = new URL(request.url ?? '/', 'http://127.0.0.1');
    const pathname = decodeURIComponent(requestUrl.pathname === '/' ? '/index.html' : requestUrl.pathname);
    const filePath = path.resolve(ROOT, `.${pathname}`);
    if (!filePath.startsWith(ROOT)) {
      response.writeHead(403);
      response.end('Forbidden');
      return;
    }
    const info = await stat(filePath);
    if (!info.isFile()) {
      response.writeHead(404);
      response.end('Not found');
      return;
    }
    response.writeHead(200, {
      'Content-Type': MIME_TYPES[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    createReadStream(filePath).pipe(response);
  } catch {
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('Not found');
  }
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const BASE_URL = `http://127.0.0.1:${server.address().port}/`;
await mkdir(SHOTS, { recursive: true });

const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHROMIUM_EXECUTABLE
    ? { executablePath: process.env.CHROMIUM_EXECUTABLE, args: ['--no-sandbox'] }
    : {}),
});

const failures = [];
const check = (condition, message) => {
  try {
    assert.ok(condition, message);
    console.log(`PASS  ${message}`);
  } catch {
    failures.push(message);
    console.log(`FAIL  ${message}`);
  }
};

const normalized = (text) => text.replaceAll('\u00a0', ' ').replaceAll('\u202f', ' ');

async function createPage(
  viewport = { width: 1440, height: 1020 },
  { ignoreFailedRequests = false } = {},
) {
  const context = await browser.newContext({
    viewport,
    locale: 'ru-RU',
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  const page = await context.newPage();
  page.on('console', (message) => {
    if (message.type() === 'error') {
      if (ignoreFailedRequests && message.text().includes('Failed to load resource')) {
        return;
      }
      failures.push(`console error: ${message.text()}`);
      console.log(`CONSOLE ERROR  ${message.text()}`);
    }
  });
  page.on('pageerror', (error) => {
    failures.push(`page error: ${error.message}`);
    console.log(`PAGE ERROR  ${error.message}`);
  });
  return { context, page };
}

const { context, page } = await createPage();
await page.goto(BASE_URL, { waitUntil: 'networkidle' });

check((await page.locator('#estimate-status').innerText()) === 'Ожидает данные', 'начальное состояние: «Ожидает данные»');
check(await page.locator('#download-button').isDisabled(), 'кнопки сохранения заблокированы без данных');
check(await page.locator('#catalog-empty').isVisible(), 'показана подсказка для пустого прайса');

await page.locator('#demo-button').click();
await page.locator('.service-card').first().waitFor({ state: 'visible' });
check((await page.locator('.service-card').count()) === 3, 'демо-прайс содержит 3 услуги');
check((await page.locator('#preview-workshop').innerText()) === 'Паяльник', 'название мастерской попало в смету');
check((await page.locator('#preview-contact').innerText()).includes('client@example.com'), 'контакт попал в смету');
check((await page.locator('#estimate-status').innerText()) === 'Черновик', 'без выбранных услуг смета в статусе «Черновик»');
check(await page.locator('#copy-button').isDisabled(), 'без выбранных услуг экспорт недоступен');

await page.locator('#service-0').check();
await page.locator('#service-1').check();
await page.locator('#service-2').check();
check(await page.locator('#preview-total-row').isVisible(), 'итог появился после выбора услуг');
check(normalized(await page.locator('#preview-total').innerText()) === '4 600 ₽', 'три услуги по одной = 4 600 ₽');

const thirdCard = page.locator('.service-card').nth(2);
await thirdCard.locator('[data-action="inc"]').click();
check((await thirdCard.locator('[data-role="qty"]').inputValue()) === '2', 'кнопка «+» увеличила количество до 2');
check(normalized(await page.locator('#preview-total').innerText()) === '6 800 ₽', 'основной сценарий: итог 6 800 ₽');
check(normalized(await thirdCard.locator('[data-role="line-total"]').innerText()) === '4 400 ₽', 'сумма строки «Замена батареи» = 4 400 ₽');
check((await page.locator('.paper-line').count()) === 3, 'в смете три строки');
check((await page.locator('#preview-lines').innerText()).includes('За работу'), 'примечание услуги выведено в смете');
check((await page.locator('#estimate-status').innerText()) === 'Готова к отправке', 'смета готова к отправке');
check(!(await page.locator('#download-button').isDisabled()), 'кнопки сохранения доступны');
await page.screenshot({ path: path.join(SHOTS, '01-main.png'), fullPage: true });
console.log('SHOT  docs/screenshots/01-main.png');

const downloadPromise = page.waitForEvent('download');
await page.locator('#download-button').click();
const download = await downloadPromise;
check(/^smeta-\d{4}-\d{2}-\d{2}\.txt$/.test(download.suggestedFilename()), 'имя скачанного файла соответствует шаблону');
const downloaded = normalized(await readFile(await download.path(), 'utf8'));
check(downloaded.includes('Мастерская: Паяльник'), 'в файле есть название мастерской');
check(downloaded.includes('3. Замена батареи (За работу) — 2 200 ₽ × 2 = 4 400 ₽'), 'в файле есть строка с примечанием и количеством');
check(downloaded.includes('Итого: 6 800 ₽'), 'в файле верный итог');

await page.locator('#copy-button').click();
await page.waitForTimeout(150);
check((await page.locator('#toast').innerText()).includes('Смета скопирована'), 'копирование сообщает об успехе');
const clipboardText = normalized(await page.evaluate(() => navigator.clipboard.readText()));
check(clipboardText.includes('Итого: 6 800 ₽'), 'в буфере обмена оказалась смета с итогом');

await page.reload({ waitUntil: 'networkidle' });
check((await page.locator('#catalog .service-card').count()) === 3, 'после перезагрузки прайс восстановлен');
check(normalized(await page.locator('#preview-total').innerText()) === '6 800 ₽', 'после перезагрузки выбор и итог восстановлены');
check((await page.locator('#service-2').isChecked()) === true, 'после перезагрузки отмечена третья услуга');
check((await page.locator('.service-card').nth(2).locator('[data-role="qty"]').inputValue()) === '2', 'после перезагрузки восстановлено количество 2');
check((await page.locator('#data-status').innerText()).includes('Восстановлены последние данные'), 'пользователь видит, что данные восстановлены');

const qtyInput = page.locator('.service-card').nth(2).locator('[data-role="qty"]');
await qtyInput.fill('100');
await qtyInput.blur();
check((await qtyInput.inputValue()) === '99', 'количество 100 ограничено значением 99');
check(normalized(await page.locator('#preview-total').innerText()) === '220 200 ₽', 'итог при количестве 99 рассчитан верно');
check(await page.locator('.service-card').nth(2).locator('[data-action="inc"]').isDisabled(), 'кнопка «+» блокируется на границе 99');
await qtyInput.fill('0');
await qtyInput.blur();
check((await qtyInput.inputValue()) === '1', 'количество 0 заменено на 1');
check(normalized(await page.locator('#preview-total').innerText()) === '4 600 ₽', 'итог при количестве 1 рассчитан верно');
check(await page.locator('.service-card').nth(2).locator('[data-action="dec"]').isDisabled(), 'кнопка «−» блокируется на границе 1');
await qtyInput.fill('2');
await qtyInput.blur();
check(normalized(await page.locator('#preview-total').innerText()) === '6 800 ₽', 'после возврата количества 2 итог снова 6 800 ₽');

await page.locator('#data-input').fill('{"workshop": "Паяльник",');
await page.locator('#apply-button').click();
check(await page.locator('#data-errors').isVisible(), 'некорректный JSON показывает блок ошибок');
check((await page.locator('#data-errors').innerText()).includes('Не удалось прочитать JSON'), 'ошибка JSON понятна пользователю');
check((await page.locator('.service-card').count()) === 3, 'при ошибке сохраняется прошлый рабочий прайс');
check(normalized(await page.locator('#preview-total').innerText()) === '6 800 ₽', 'при ошибке выбранная смета не сбрасывается');
await page.screenshot({ path: path.join(SHOTS, '02-validation.png'), fullPage: true });
console.log('SHOT  docs/screenshots/02-validation.png');

await page.locator('.service-card').nth(2).locator('[data-action="inc"]').click();
check(normalized(await page.locator('#preview-total').innerText()) === '9 000 ₽', 'после ошибки JSON рабочий прайс продолжает считать выбор');
const savedAfterError = JSON.parse(await page.evaluate(() => localStorage.getItem('pajalnik-estimate-v1')));
check(savedAfterError.raw.includes('"workshop": "Паяльник"'), 'в хранилище остаётся последний применённый JSON, а не ошибочный черновик');
await page.reload({ waitUntil: 'networkidle' });
check((await page.locator('.service-card').count()) === 3, 'после перезагрузки рабочий прайс не теряется');
check(normalized(await page.locator('#preview-total').innerText()) === '9 000 ₽', 'после перезагрузки сохраняется изменённый выбор');
check((await page.locator('#data-errors').isVisible()) === false, 'после перезагрузки ошибка черновика не восстанавливается');
await page.locator('.service-card').nth(2).locator('[data-action="dec"]').click();
check(normalized(await page.locator('#preview-total').innerText()) === '6 800 ₽', 'после возврата количества итог снова 6 800 ₽');

await page.locator('#file-input').setInputFiles(DEMO_PATH);
await page.waitForFunction(() => document.querySelector('#data-status')?.textContent.includes('Файл «demo_repairs.json» загружен'));
check((await page.locator('#data-errors').isVisible()) === false, 'после загрузки корректного файла ошибка скрыта');
check((await page.locator('.service-card').count()) === 3, 'загрузка файла применяет прайс');
check(await page.locator('#preview-total-row').isHidden(), 'загрузка нового прайса сбрасывает прежний выбор');

await page.locator('#service-0').check();
await page.locator('#service-1').check();
await page.locator('#service-2').check();
await page.locator('.service-card').nth(2).locator('[data-action="inc"]').click();
await page.evaluate(() => {
  window.__printCalled = false;
  window.print = () => {
    window.__printCalled = true;
  };
});
await page.locator('#print-button').click();
check(await page.evaluate(() => window.__printCalled === true), 'кнопка печати вызывает window.print()');
await page.emulateMedia({ media: 'print' });
check(await page.locator('.workspace').isHidden(), 'при печати скрыты исходные данные и прайс');
check(await page.locator('#estimate-preview').isVisible(), 'при печати остаётся только смета');
await page.screenshot({ path: path.join(SHOTS, '03-print.png'), fullPage: true });
console.log('SHOT  docs/screenshots/03-print.png');
await page.emulateMedia({ media: 'screen' });

const pdf = await page.pdf({ format: 'A4', printBackground: true });
check(pdf.subarray(0, 4).toString() === '%PDF', 'печатная версия сохраняется в PDF');

await page.locator('#reset-button').click();
check((await page.locator('.service-card').count()) === 0, 'сброс очищает прайс');
check((await page.locator('#estimate-status').innerText()) === 'Ожидает данные', 'сброс возвращает начальный статус');
await page.reload({ waitUntil: 'networkidle' });
check((await page.locator('#catalog-empty').isVisible()) === true, 'после сброса состояние не восстанавливается');

await page.locator('#apply-button').click();
check((await page.locator('#data-errors').innerText()).includes('Введите JSON'), 'пустой JSON объясняет, что ввести');

const unavailable = await createPage(undefined, { ignoreFailedRequests: true });
await unavailable.page.route('**/demo_repairs.json', (route) =>
  route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not found' }),
);
await unavailable.page.goto(BASE_URL, { waitUntil: 'networkidle' });
await unavailable.page.locator('#demo-button').click();
await unavailable.page.locator('#data-errors').waitFor({ state: 'visible' });
check(
  (await unavailable.page.locator('#data-errors').innerText()).includes('Не удалось открыть demo_repairs.json'),
  'недоступный файл демо показывает понятную ошибку',
);
check(
  (await unavailable.page.locator('#estimate-status').innerText()) === 'Ожидает данные',
  'при недоступном демо-файле приложение остаётся в исходном состоянии',
);
await unavailable.context.close();

const safety = await createPage();
await safety.page.goto(BASE_URL, { waitUntil: 'networkidle' });
const maliciousData = JSON.stringify({
  workshop: '<img src=x onerror="window.__xss=1">',
  currency: 'RUB',
  contact: 'client@example.com',
  services: [{ name: '<script>window.__xss=2</script>', price: 100 }],
});
await safety.page.locator('#data-input').fill(maliciousData);
await safety.page.locator('#apply-button').click();
await safety.page.locator('#service-0').check();
check((await safety.page.evaluate(() => window.__xss)) === undefined, 'HTML в данных выводится как текст и не исполняется');
check((await safety.page.locator('#preview-workshop').innerText()).includes('<img'), 'название мастерской с HTML показано как текст');
check(
  (await safety.page.locator('.paper-line-name').innerText()) === '<script>window.__xss=2</script>',
  'название услуги с HTML показано как текст',
);
await safety.context.close();

await context.close();

const mobile = await createPage({ width: 390, height: 844 });
await mobile.page.goto(BASE_URL, { waitUntil: 'networkidle' });
await mobile.page.locator('#demo-button').click();
await mobile.page.locator('.service-card').first().waitFor({ state: 'visible' });
await mobile.page.locator('#service-0').check();
await mobile.page.locator('#service-1').check();
await mobile.page.locator('#service-2').check();
await mobile.page.locator('.service-card').nth(2).locator('[data-action="inc"]').click();
const overflow = await mobile.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
check(overflow <= 0, 'на ширине 390 px нет горизонтальной прокрутки');
check(normalized(await mobile.page.locator('#preview-total').innerText()) === '6 800 ₽', 'мобильный сценарий считает ту же сумму');
await mobile.page.screenshot({ path: path.join(SHOTS, '04-mobile.png'), fullPage: true });
console.log('SHOT  docs/screenshots/04-mobile.png');
await mobile.page.setViewportSize({ width: 320, height: 720 });
const overflow320 = await mobile.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
check(overflow320 <= 0, 'на ширине 320 px нет горизонтальной прокрутки');
await mobile.context.close();

await browser.close();
await new Promise((resolve) => server.close(resolve));

if (failures.length > 0) {
  console.error(`\n${failures.length} проверок не прошло:`);
  for (const failure of failures) {
    console.error(` - ${failure}`);
  }
  process.exit(1);
}
console.log('\nВсе браузерные проверки прошли.');
