import { mkdir, readFile, writeFile } from 'node:fs/promises';

const sourceId = '4370b101-91ce-8061-a24f-000bbcc2ec70';
const searchUrl = 'https://esvc.smlines.com/smline/CUP_HOM_3001.do?sessLocale=ko';
const token = process.env.NOTION_TOKEN;
const fileFormats = {
  pdf: { signature: '255044462d', contentType: 'application/pdf' },
  xlsx: {
    signature: '504b0304',
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  },
  xls: { signature: 'd0cf11e0a1b11ae1', contentType: 'application/vnd.ms-excel' },
};
const fileOnly = process.argv.includes('--download-only');
const checkNotion = process.argv.includes('--check-notion');
const origin = 'BUSAN';
const destinations = {
  'los-angeles': { name: 'LOS ANGELES', state: 'CA' },
  chicago: { name: 'CHICAGO', state: 'IL' },
};
const port = destinations[process.env.SMLINE_DESTINATION];
const destination = port?.name;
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

async function downloadSchedule() {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ acceptDownloads: true, timezoneId: 'Asia/Seoul' });
    page.setDefaultTimeout(30_000);
    const failedRequests = new Set();
    page.on('response', response => {
      const url = new URL(response.url());
      if (url.origin === new URL(searchUrl).origin && response.status() >= 400) {
        failedRequests.add(`${response.status()} ${url.pathname}`);
      }
    });
    await page.goto(searchUrl, { waitUntil: 'load', timeout: 60_000 });
    await page.waitForFunction(() => /^\d{4}$/.test(document.querySelector('#year')?.value ?? ''));

    const selectPort = async (selector, query, label) => {
      const field = page.locator(selector);
      const option = page.getByRole('menuitem', { name: label })
        .or(page.locator('.ui-autocomplete .ui-menu-item').filter({ hasText: label }))
        .filter({ visible: true }).first();
      await field.click();
      await field.fill('');
      await field.pressSequentially(query, { delay: 90 });
      try {
        await option.click({ timeout: 20_000 });
      } catch (error) {
        const candidates = await page.locator('.ui-autocomplete .ui-menu-item').allTextContents();
        console.error(`SM LINE 자동완성 입력값: ${await field.inputValue()}`);
        console.error(`SM LINE 자동완성 후보: ${candidates.slice(0, 12).map(value => value.trim()).join(' | ') || '(없음)'}`);
        if (failedRequests.size) console.error(`SM LINE HTTP 응답: ${[...failedRequests].slice(0, 8).join(' | ')}`);
        throw new Error(`SM LINE 자동완성 선택 실패: ${query}`, { cause: error });
      }
      console.log(`SM LINE 자동완성 선택 완료: ${query}`);
    };
    await selectPort('#oriLocNm_0', 'BUSAN', /^\s*BUSAN\s*,\s*KOREA\s*,\s*REPUBLIC OF\s*$/i);
    const portLabel = new RegExp(String.raw`^\s*${destination}\s*,\s*${port.state}\s*,\s*UNITED STATES\s*$`, 'i');
    await selectPort('#destLocNm_0', destination, portLabel);

    await page.locator('label[for="typeL"]').click();
    const start = page.locator('#frmDt');
    const end = page.locator('#toDt');
    const endDate = new Date(`${day}T00:00:00Z`);
    endDate.setUTCDate(endDate.getUTCDate() + 30);
    const through = endDate.toISOString().slice(0, 10);
    await start.fill(day);
    await start.press('Tab');
    await end.fill(through);
    await end.press('Tab');
    if (await start.inputValue() !== day || await end.inputValue() !== through) {
      throw new Error('SM LINE List 조회 기간을 설정하지 못했습니다.');
    }
    console.log(`SM LINE List 조회 기간: ${day} ~ ${through}`);
    await page.getByRole('button', { name: '조회', exact: true }).click();
    await page.getByRole('grid', { name: /Cargo Closing Time.*Departure Date.*Vessel/i }).first()
      .waitFor({ state: 'visible', timeout: 60_000 });
    const exportButton = page.getByRole('button', { name: '다운로드', exact: true });
    await exportButton.waitFor({ state: 'visible', timeout: 60_000 });
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 60_000 }),
      exportButton.click(),
    ]);
    const originalName = download.suggestedFilename();
    const extension = originalName.match(/\.(pdf|xlsx|xls)$/i)?.[1].toLowerCase();
    if (!extension) throw new Error(`SM LINE 다운로드 형식 확인 필요: ${originalName}`);
    const bytes = await readFile(await download.path());
    const signature = Buffer.from(fileFormats[extension].signature, 'hex');
    const htmlWorkbook = extension === 'xls' &&
      /<table(?:\s|>)/i.test(bytes.toString('utf8')) &&
      /<tr(?:\s|>)/i.test(bytes.toString('utf8')) &&
      /BUSAN/i.test(bytes.toString('utf8')) && /Cargo Closing Time|Discharging Port/i.test(bytes.toString('utf8'));
    if (!bytes.subarray(0, signature.length).equals(signature) && !htmlWorkbook) {
      throw new Error(`다운로드된 파일의 내용이 .${extension} 형식과 일치하지 않습니다.`);
    }
    const filename = `SM_LINE_BUSAN_${destination.replace(/ /g, '_')}_${day}.${extension}`;
    return { bytes, extension, filename };
  } finally {
    await browser.close();
  }
}

async function attachSchedule({ bytes, extension, filename }) {
  const title = `${day} | SM LINE | ${origin} → ${destination}`;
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
    선사: { select: { name: 'SM LINE' } },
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
  if (!checkNotion && !port) throw new Error('SMLINE_DESTINATION을 확인하세요.');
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
  console.log(`SM LINE 원본 다운로드 확인: .${schedule.extension}, ${schedule.bytes.length} bytes`);
  if (fileOnly) {
    await mkdir('smline-downloads', { recursive: true });
    await writeFile(`smline-downloads/${schedule.filename}`, schedule.bytes);
    return;
  }
  await attachSchedule(schedule);
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
