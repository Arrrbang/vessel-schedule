import { mkdir, readFile, writeFile } from 'node:fs/promises';

const sourceId = '4370b101-91ce-8061-a24f-000bbcc2ec70';
const searchUrl = 'https://moc.oocl.com/nj_prs_wss/#/sailing_schedules/search?PREFER_LANGUAGE=en-US';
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
const destinations = {
  gdansk: { city: 'Gdansk', query: 'Gdan', label: 'Gdansk, Pomorskie, Poland CY/Door' },
  koper: { city: 'Koper', query: 'Koper', label: 'Koper, Slovenia CY/Door' },
  southampton: { city: 'Southampton', query: 'Southampton', label: /^Southampton,(?:[^,]+,)*\s*(?:United Kingdom|UK|Great Britain)\s+CY\/Door$/i },
  budapest: { city: 'Budapest', query: 'Budapest', label: /^Budapest,(?:[^,]+,)*\s*Hungary\s+CY\/Door$/i },
  hamburg: { city: 'Hamburg', query: 'Hamburg', label: /^Hamburg,(?:\s*Hamburg,)?\s*Germany CY\/Door$/i },
};
const port = destinations[process.env.OOCL_DESTINATION];
const city = port?.city;
const destination = city?.toUpperCase();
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
  let page;
  const requestErrors = new Set();
  const scriptErrors = new Set();
  try {
    page = await browser.newPage({ acceptDownloads: true, timezoneId: 'Asia/Seoul' });
    const endpoint = value => {
      const url = new URL(value);
      return `${url.hostname}${url.pathname}`;
    };
    page.on('response', response => {
      if (response.status() >= 400) requestErrors.add(`HTTP ${response.status()} ${endpoint(response.url())}`);
    });
    page.on('requestfailed', request => {
      requestErrors.add(`${request.failure()?.errorText ?? 'FAILED'} ${endpoint(request.url())}`);
    });
    page.on('pageerror', error => scriptErrors.add(error.message.slice(0, 250)));
    page.setDefaultTimeout(30_000);
    const response = await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    console.log(`OOCL 초기 페이지 HTTP: ${response?.status() ?? '응답 없음'}`);
    if (response && !response.ok()) throw new Error(`OOCL 초기 페이지 HTTP ${response.status()}`);
    const searchOrigin = page.locator('input[name="origin"]:visible');
    await searchOrigin.waitFor({ state: 'visible', timeout: 60_000 });
    await searchOrigin.fill('Busan');
    await page.getByRole('option', { name: 'Busan, South Korea CY/Door', exact: true }).click();

    await page.locator('input[name="destination"]').fill(port.query);
    await page.getByRole('option', { name: port.label, exact: true }).click();
    console.log(`OOCL 조회: Busan → ${city}`);
    await page.getByRole('button', { name: 'Search', exact: true }).click();

    await page.getByText(city, { exact: true }).first().waitFor({ state: 'visible', timeout: 60_000 });
    await page.getByText('Busan', { exact: true }).first().waitFor({ state: 'visible' });
    const exportButton = page.getByRole('button', { name: 'Download as Excel', exact: true });
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 60_000 }),
      exportButton.click(),
    ]);
    const originalName = download.suggestedFilename();
    const extension = originalName.match(/\.(xlsx|xls)$/i)?.[1].toLowerCase();
    if (!extension) throw new Error(`OOCL 다운로드 형식 확인 필요: ${originalName}`);
    const bytes = await readFile(await download.path());
    const signature = Buffer.from(fileFormats[extension].signature, 'hex');
    const html = bytes.toString('utf8');
    const htmlWorkbook = extension === 'xls' && /<table(?:\s|>)/i.test(html)
      && /Busan/i.test(html) && html.toLowerCase().includes(city.toLowerCase());
    if (!bytes.subarray(0, signature.length).equals(signature) && !htmlWorkbook) {
      throw new Error(`OOCL 다운로드 내용이 .${extension} 형식과 일치하지 않습니다.`);
    }
    return { bytes, extension, filename: `OOCL_BUSAN_${destination}_${day}.${extension}` };
  } catch (error) {
    if (page && !page.isClosed()) {
      console.error(`OOCL 페이지 제목: ${await page.title().catch(() => '(확인 불가)')}`);
      console.error(`OOCL 최종 주소: ${page.url().split('?')[0]}`);
      const body = await page.locator('body').innerText({ timeout: 3_000 }).catch(() => '');
      console.error(`OOCL 화면 문구: ${body.replace(/\s+/g, ' ').trim().slice(0, 600) || '(없음)'}`);
      console.error(`OOCL 요청 오류: ${[...requestErrors].slice(0, 8).join(' | ') || '(없음)'}`);
      console.error(`OOCL 페이지 오류: ${[...scriptErrors].slice(0, 4).join(' | ') || '(없음)'}`);
    }
    throw error;
  } finally {
    await browser.close();
  }
}

async function attachSchedule({ bytes, extension, filename }) {
  const title = `${day} | OOCL | ${origin} → ${destination}`;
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
    선사: { select: { name: 'OOCL' } },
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
  if (!checkNotion && !city) throw new Error('OOCL_DESTINATION을 확인하세요.');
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
  console.log(`OOCL 원본 다운로드 확인: .${schedule.extension}, ${schedule.bytes.length} bytes`);
  if (fileOnly) {
    await mkdir('oocl-downloads', { recursive: true });
    await writeFile(`oocl-downloads/${schedule.filename}`, schedule.bytes);
    return;
  }
  await attachSchedule(schedule);
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
