import { mkdir, writeFile } from 'node:fs/promises';

const sourceId = '4370b101-91ce-8061-a24f-000bbcc2ec70';
const searchUrl = 'https://www.yangming.com/en/ebusiness/schedule/point_to_point_search';
const token = process.env.NOTION_TOKEN;
const contentType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const fileOnly = process.argv.includes('--download-only');
const checkNotion = process.argv.includes('--check-notion');
const origin = 'BUSAN';
const routes = {
  HAMBURG: { query: 'HAMBURG', code: 'DEHAM', name: 'HAMBURG' },
  ROTTERDAM: { query: 'ROTTERDAM', code: 'NLRTM', name: 'ROTTERDAM' },
  KOPER: { query: 'SIKOP', code: 'SIKOP', name: 'KOPER' },
  GENOA: { query: 'GENOA', code: 'ITGOA', name: 'GENOA' },
  USCHI: { query: 'USCHI', code: 'USCHI', name: 'CHICAGO' },
  'LE HAVRE': { query: 'LE HAVRE', code: 'FRLEH', name: 'LE HAVRE' },
  HUBUD: { query: 'HUBUD', code: 'HUBUD', name: 'BUDAPEST', door: true },
  CZPRG: { query: 'CZPRG', code: 'CZPRG', name: 'PRAHA', door: true },
};
const route = routes[process.env.YANGMING_DESTINATION];
const destination = route?.name;
const portCodes = {
  'HAMBURG': 'DEHAM',
  'KOPER': 'SIKOP',
  'ALEXANDRIA': 'EGALE',
  'LOS ANGELES': 'USLGB',
  'CHICAGO': 'USCHI(VIA LA)',
  'OSTRAVA': 'CZOSR',
  'SYDNEY': 'AUSYD',
  'PRAHA': 'CZPRG',
  'SOUTHAMPTON': 'GBSOU',
  'ROTTERDAM': 'NLRTM',
  'BUDAPEST': 'HUBUD',
  'GDANSK': 'PLGDN',
  'AUCKLAND': 'NZAKL',
  'LE HAVRE': 'FRLEH',
  'CALLAO': 'PECLL',
  'RODMAN': 'PAROM',
  'MADRID': 'ESMAD',
  'BUENAVENTURA': 'COBUN',
  'GENOA': 'ITGOA',
  'JEDDAH': 'SAJED',
};
const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul', dateStyle: 'short' }).format(new Date());
const propertyTypes = {
  제목: 'title', 조회일: 'date', 선사: 'select',
  출발항: 'select', POE: 'select', '파일과 미디어': 'files',
};

async function notion(path, method = 'GET', data) {
  const headers = { Authorization: `Bearer ${token}`, 'Notion-Version': '2026-03-11' };
  const multipart = data instanceof FormData;
  if (data && !multipart) headers['Content-Type'] = 'application/json';
  const response = await fetch(`https://api.notion.com/v1${path}`, {
    method,
    headers,
    body: multipart ? data : data && JSON.stringify(data),
    signal: AbortSignal.timeout(30_000),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(`Notion ${method} ${path}: ${response.status} ${result.code ?? ''} ${result.message ?? ''}`);
  return result;
}

async function collectSchedule() {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ headless: true });
  const through = new Date(Date.parse(day + 'T00:00:00Z') + 30 * 86_400_000).toISOString().slice(0, 10);
  try {
    const page = await browser.newPage({ timezoneId: 'Asia/Seoul' });
    page.setDefaultTimeout(30_000);
    const response = await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    if (response && !response.ok()) throw new Error(`Yang Ming HTTP ${response.status()}`);
    const agree = page.getByRole('button', { name: 'Agree', exact: true });
    try {
      await agree.click({ timeout: 8_000 });
    } catch (error) {
      if (error.name !== 'TimeoutError' || await agree.isVisible()) throw error;
    }

    const fields = page.getByRole('combobox');
    await fields.first().fill('PUSAN');
    await page.getByRole('option', { name: 'PUSAN (KRPUS)', exact: true }).click();
    const terms = page.getByRole('radiogroup', { name: 'Service Term:', exact: true });
    const destinationTerm = route.door ? 'Store door' : 'Container yard';
    await terms.nth(1).getByRole('radio', { name: destinationTerm, exact: true }).check();
    await fields.nth(1).fill(route.query);
    await page.getByRole('option', { name: new RegExp(String.raw`\(${route.code}\)$`, 'i') }).click();

    const dates = page.locator('input.w-24');
    for (const [i, value] of [day, through].entries()) {
      await dates.nth(i).fill(value.replaceAll('-', '/'));
      await dates.nth(i).press('Tab');
    }
    await page.getByRole('button', { name: 'Search', exact: true }).click();

    const cards = page.getByRole('button', { name: 'Toggle route details', exact: true });
    await cards.first().waitFor({ state: 'visible', timeout: 60_000 });
    const count = await cards.count();
    for (let i = 0; i < count; i++) {
      const toggle = cards.nth(i);
      if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
    }
    const raw = await cards.evaluateAll(buttons => buttons.map(button => ({
      summary: button.parentElement.innerText,
      detail: button.parentElement.parentElement.innerText,
    })));
    const date = token => new Date(token.replaceAll('/', '-') + 'T00:00:00Z');
    const rows = raw.map(({ summary, detail }) => {
      const fields = summary.split('\n').map(x => x.trim()).filter(Boolean);
      const dates = fields.filter(x => /^\d{4}\/\d{2}\/\d{2}$/.test(x));
      const vesselLabel = fields.indexOf('Vsl Name - Com.voy');
      const codeLabel = fields.indexOf('Voyage Code');
      const transit = fields.find(x => /^\d+\s*Days?$/i.test(x));
      const vessel = fields[vesselLabel + 1]?.match(/^(.+)\s*-\s*([A-Z0-9]+)$/i);
      if (dates.length !== 2 || vesselLabel < 0 || codeLabel < 0 || !transit || !vessel) {
        throw new Error(`양밍 항차 카드 형식 확인 필요: ${summary.replaceAll('\n', ' ').slice(0, 220)}`);
      }
      const cutoffs = detail.split('\n').map(x => x.trim()).filter(Boolean);
      const cutoff = label => {
        const i = cutoffs.findIndex(x => x.startsWith(label));
        return i < 0 ? null : cutoffs[i + 1] ?? null;
      };
      const via = fields.slice(fields.indexOf(dates[0]) + 1, fields.indexOf(dates[1]))
        .filter(x => /^[A-Z]{2}[A-Z0-9]{3}$/.test(x)).join(', ');
      return [date(dates[0]), date(dates[1]), vessel[1].trim(), vessel[2], fields[codeLabel + 1],
        via || null, Number.parseInt(transit, 10), cutoff('CY Cut-off (Dry)'), cutoff('VGM Cut-off'), cutoff('SI Cut-off')];
    }).sort((a, b) => a[0] - b[0] || a[1] - b[1]);

    const { default: ExcelJS } = await import('exceljs');
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Schedule', { views: [{ state: 'frozen', ySplit: 5 }] });
    sheet.columns = [14, 14, 26, 13, 16, 17, 10, 23, 23, 23].map(width => ({ width }));
    sheet.addRow([`Yang Ming BUSAN → ${destination}`]).font = { bold: true, size: 14 };
    sheet.addRow([`출항일 ${day} ~ ${through} | 부산 CY → ${destinationTerm} | 전체 | ${rows.length}건`]);
    sheet.addRow(['출처', searchUrl]);
    sheet.addRow(['마감은 조회 화면 표시값이며, 확정 시간은 부킹 확인서 기준입니다.']);
    const header = sheet.addRow(['부산 ETD', '도착 ETA', '선명', '항차', 'Voyage Code', '환적항 코드',
      '소요일', 'CY Cut-off (Dry)', 'VGM Cut-off', 'SI Cut-off']);
    header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF233B50' } };
    sheet.addRows(rows);
    sheet.getColumn(1).numFmt = 'yyyy-mm-dd';
    sheet.getColumn(2).numFmt = 'yyyy-mm-dd';
    sheet.autoFilter = 'A5:J5';
    const bytes = Buffer.from(await workbook.xlsx.writeBuffer());
    return { bytes, filename: `YANGMING_BUSAN_${destination.replaceAll(' ', '_')}_${day}.xlsx` };
  } finally {
    await browser.close();
  }
}

async function attachSchedule({ bytes, filename }) {
  const title = `${day} | YANG MING | ${origin} → ${destination}`;
  const existing = await notion(`/data_sources/${sourceId}/query`, 'POST', {
    page_size: 2,
    filter: { property: '제목', title: { equals: title } },
  });
  if (existing.results.length > 1 || existing.has_more) throw new Error('같은 제목의 노션 행이 두 개 이상입니다.');
  if (bytes.length > 20 * 1024 * 1024) throw new Error('파일이 Notion 단일 업로드 한도를 초과합니다.');

  const upload = await notion('/file_uploads', 'POST', { filename, content_type: contentType });
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: contentType }), filename);
  const sent = await notion(`/file_uploads/${upload.id}/send`, 'POST', form);
  if (sent.status !== 'uploaded') throw new Error(`Notion 파일 상태: ${sent.status}`);

  if (!portCodes[destination]) throw new Error(`POE 코드 미등록: ${destination}`);
  const properties = {
    제목: { title: [{ text: { content: title } }] },
    조회일: { date: { start: day } },
    선사: { select: { name: 'YANG MING' } },
    출발항: { select: { name: origin } },
    POE: { select: { name: portCodes[destination] } },
    '파일과 미디어': { files: [{ name: filename, type: 'file_upload', file_upload: { id: upload.id } }] },
  };
  const row = existing.results[0];
  const saved = row
    ? await notion(`/pages/${row.id}`, 'PATCH', { properties })
    : await notion('/pages', 'POST', { parent: { type: 'data_source_id', data_source_id: sourceId }, properties });
  if (!saved.properties?.['파일과 미디어']?.files?.some(file => file.name === filename)) {
    throw new Error('노션 응답에서 첨부 파일을 확인하지 못했습니다.');
  }
  console.log(`Notion 저장 완료: ${saved.url}`);
}

async function main() {
  if (!checkNotion && !route) throw new Error('YANGMING_DESTINATION을 확인하세요.');
  if (!fileOnly) {
    if (!token) throw new Error('GitHub Actions secret NOTION_TOKEN을 설정하세요.');
    const source = await notion(`/data_sources/${sourceId}`);
    for (const [name, type] of Object.entries(propertyTypes)) {
      if (source.properties?.[name]?.type !== type) throw new Error(`Notion 속성 확인 필요: ${name} (${type})`);
    }
    if (checkNotion) return;
  }

  const schedule = await collectSchedule();
  console.log(`Yang Ming XLSX 생성 완료: ${schedule.filename}`);
  if (fileOnly) {
    await mkdir('yangming-downloads', { recursive: true });
    await writeFile(`yangming-downloads/${schedule.filename}`, schedule.bytes);
    return;
  }
  await attachSchedule(schedule);
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
