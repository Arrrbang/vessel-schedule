import { mkdir, readFile, writeFile } from 'node:fs/promises';

const sourceId = '4370b101-91ce-8061-a24f-000bbcc2ec70';
const searchUrl = 'https://www.one-line.com/one-ecom/schedule/point-to-point-schedule';
const token = process.env.NOTION_TOKEN;
const fileFormats = {
  xlsx: {
    signature: '504b0304',
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  },
  xls: { signature: 'd0cf11e0a1b11ae1', contentType: 'application/vnd.ms-excel' },
};
const fileOnly = process.argv.includes('--download-only');
const checkNotion = process.argv.includes('--check-notion');
const origin = 'BUSAN';
const destination = process.env.ONE_DESTINATION || 'HAMBURG';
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
const portLabels = {
  HAMBURG: 'HAMBURG, HH, GERMANY (CY)',
  ROTTERDAM: 'ROTTERDAM, NETHERLANDS (CY)',
  AUCKLAND: 'AUCKLAND, NEW ZEALAND (CY)',
  'LE HAVRE': 'LE HAVRE, SEINE-MARITIME, FRANCE (CY)',
  CALLAO: 'CALLAO, PERU (CY)',
  RODMAN: 'RODMAN, PANAMA (CY)',
  MADRID: 'MADRID, SPAIN (CY)',
  BUENAVENTURA: 'BUENAVENTURA, COLOMBIA (CY)',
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

async function downloadSchedule() {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ acceptDownloads: true, timezoneId: 'Asia/Seoul' });
    page.setDefaultTimeout(30_000);
    const response = await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    if (response && !response.ok()) throw new Error(`ONE 페이지 HTTP ${response.status()}`);
    const essentialOnly = page.getByRole('button', { name: 'Essential Only', exact: true });
    try {
      await essentialOnly.click({ timeout: 12_000 });
      await essentialOnly.waitFor({ state: 'hidden' });
    } catch (error) {
      if (error.name !== 'TimeoutError' || await essentialOnly.isVisible()) throw error;
    }

    await page.locator('#tag-input-origin').fill('PUSAN');
    await page.getByRole('option', { name: 'PUSAN, REPUBLIC OF KOREA (CY)', exact: true }).click();
    await page.locator('#tag-input-destination').fill(destination);
    await page.getByRole('option', { name: portLabels[destination], exact: true }).click();

    const period = page.getByRole('combobox', { name: 'Next', exact: true });
    await period.click();
    await page.getByRole('option', { name: '8 Weeks', exact: true }).click();
    await period.filter({ hasText: /^\s*8 Weeks\s*$/ }).waitFor({ state: 'visible' });

    const search = page.getByRole('button', { name: 'Search', exact: true })
      .filter({ visible: true }).last();
    console.log(`ONE 조회: PUSAN CY → ${destination} CY, 8 Weeks`);
    await search.click();
    await page.getByText(/^Total\s+[1-9]\d*\s+results?$/i).waitFor({ state: 'visible', timeout: 60_000 });
    await page.getByRole('button', { name: 'Download', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: /Download File/ });
    await dialog.getByRole('radio', { name: 'Excel File', exact: true }).waitFor({ state: 'visible' });
    const excel = dialog.getByRole('radio', { name: 'Excel File', exact: true });
    if (!(await excel.isChecked())) await excel.click();
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 60_000 }),
      dialog.getByRole('button', { name: 'Download', exact: true }).click(),
    ]);
    const originalName = download.suggestedFilename();
    const extension = originalName.match(/\.(xlsx|xls)$/i)?.[1].toLowerCase();
    if (!extension) throw new Error(`ONE 다운로드 형식 확인 필요: ${originalName}`);
    const bytes = await readFile(await download.path());
    const signature = Buffer.from(fileFormats[extension].signature, 'hex');
    const html = bytes.toString('utf8');
    const htmlWorkbook = extension === 'xls' && /<table(?:\s|>)/i.test(html)
      && /Pusan|Busan/i.test(html) && html.toUpperCase().includes(destination);
    if (!bytes.subarray(0, signature.length).equals(signature) && !htmlWorkbook) {
      throw new Error(`ONE 다운로드 내용이 .${extension} 형식과 일치하지 않습니다.`);
    }
    return { bytes, extension, filename: `ONE_BUSAN_${destination.replace(/ /g, '_')}_${day}.${extension}` };
  } finally {
    await browser.close();
  }
}

async function attachSchedule({ bytes, extension, filename }) {
  const title = `${day} | ONE | ${origin} → ${destination}`;
  const existing = await notion(`/data_sources/${sourceId}/query`, 'POST', {
    page_size: 2,
    filter: { property: '제목', title: { equals: title } },
  });
  if (existing.results.length > 1 || existing.has_more) throw new Error('같은 제목의 노션 행이 두 개 이상입니다.');
  if (bytes.length > 20 * 1024 * 1024) throw new Error('파일이 Notion 단일 업로드 한도를 초과합니다.');
  const { contentType } = fileFormats[extension];

  const upload = await notion('/file_uploads', 'POST', { filename, content_type: contentType });
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: contentType }), filename);
  const sent = await notion(`/file_uploads/${upload.id}/send`, 'POST', form);
  if (sent.status !== 'uploaded') throw new Error(`Notion 파일 상태: ${sent.status}`);

  if (!portCodes[destination]) throw new Error(`POE 코드 미등록: ${destination}`);
  const properties = {
    제목: { title: [{ text: { content: title } }] },
    조회일: { date: { start: day } },
    선사: { select: { name: 'ONE' } },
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
  if (!Object.hasOwn(portLabels, destination)) throw new Error(`ONE 도착지 설정 오류: ${destination}`);
  if (!fileOnly) {
    if (!token) throw new Error('GitHub Actions secret NOTION_TOKEN을 설정하세요.');
    const source = await notion(`/data_sources/${sourceId}`);
    for (const [name, type] of Object.entries(propertyTypes)) {
      if (source.properties?.[name]?.type !== type) throw new Error(`Notion 속성 확인 필요: ${name} (${type})`);
    }
    console.log('Notion DB 접근 및 속성 확인 완료');
    if (checkNotion) return;
  }
  const schedule = await downloadSchedule();
  console.log(`ONE 원본 다운로드 확인: .${schedule.extension}, ${schedule.bytes.length} bytes`);
  if (fileOnly) {
    await mkdir('one-downloads', { recursive: true });
    await writeFile(`one-downloads/${schedule.filename}`, schedule.bytes);
    return;
  }
  await attachSchedule(schedule);
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
