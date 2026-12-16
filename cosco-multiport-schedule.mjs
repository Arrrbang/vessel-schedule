import { mkdir, readFile, writeFile } from 'node:fs/promises';

const sourceId = '4370b101-91ce-8061-a24f-000bbcc2ec70';
const searchUrl = 'https://elines.coscoshipping.com/ebusiness/sailingSchedule/searchByCity';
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
const routes = {
  koper: { name: 'KOPER', queries: ['Koper, , ,Slovenia', 'Koper'], option: 'Koper, , ,Slovenia', direct: true },
  alexandria: { name: 'ALEXANDRIA', queries: ['Alexandria, ,Al Iskandariyah,Egypt', 'Alexandria'], option: 'Alexandria, ,Al Iskandariyah,Egypt' },
  ostrava: { name: 'OSTRAVA', queries: ['Ostrava'], option: 'Ostrava, ,Severomoravsky,Czech Republic' },
  sydney: { name: 'SYDNEY', queries: ['Sydney'], option: 'Sydney, ,New South Wales,Australia' },
  praha: { name: 'PRAHA', queries: ['Praha'], option: 'Praha, ,Praha,Czech Republic' },
};
const route = routes[process.env.COSCO_DESTINATION];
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
const originLabel = 'Busan, ,Busan,South Korea';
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

async function makeDirectPdf(browser, rows) {
  const schedules = await rows.evaluateAll(elements => elements.map(row =>
    Array.from(row.cells, cell => cell.innerText.trim()),
  ));
  if (!schedules.length || schedules.some(cells => cells.length !== 8)) {
    throw new Error('COSCO 직항 결과표의 열을 확인할 수 없습니다.');
  }

  const report = await browser.newPage();
  try {
    await report.setContent(`<!doctype html><html lang="en"><meta charset="utf-8">
      <style>
        body { font: 11px Arial, sans-serif; }
        table { width: 100%; border-collapse: collapse; }
        th, td { border: 1px solid #a8b2bf; padding: 6px; vertical-align: top; white-space: pre-line; }
        th { background: #eaf1f8; }
        tr { break-inside: avoid; }
      </style>
      <h1>COSCO | BUSAN → KOPER | DIRECT</h1>
      <p>Source: COSCO Sailing Schedules · Three Months · ${day}</p>
      <table><thead><tr><th>Cargo Nature</th><th>Cut Off</th><th>Vessel/Service/Voyage</th>
      <th>Voyage Info</th><th>Available</th><th>OB Haulage</th><th>IB Haulage</th>
      </tr></thead><tbody></tbody></table></html>`);
    await report.evaluate(schedules => {
      const body = document.querySelector('tbody');
      for (const schedule of schedules) {
        const row = body.insertRow();
        for (const value of schedule.slice(0, 7)) row.insertCell().textContent = value;
      }
    }, schedules);
    return await report.pdf({
      format: 'A4', landscape: true, printBackground: true,
      margin: { top: '12mm', bottom: '12mm', left: '12mm', right: '12mm' },
    });
  } finally {
    await report.close();
  }
}

async function downloadSchedule() {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ headless: true });
  let page;
  try {
    page = await browser.newPage({ acceptDownloads: true });
    page.setDefaultTimeout(15_000);
    const input = (setting, placeholderPattern) => process.env[setting]
      ? page.locator(process.env[setting])
      : page.getByPlaceholder(placeholderPattern);
    const city = async (field, queries, label) => {
      const dropdown = field.locator('xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " ivu-select ")][1]');
      const options = dropdown.locator('.ivu-select-dropdown-list .ivu-select-item');
      const option = options.and(page.getByText(label, { exact: true }));
      await field.click();
      for (const [index, query] of queries.entries()) {
        await field.fill('');
        if (query === 'Sydney') await field.fill(query);
        else await field.pressSequentially(query);
        try {
          await option.waitFor({ state: 'attached', timeout: index === queries.length - 1 ? 15_000 : 5_000 });
        } catch (error) {
          if (error.name !== 'TimeoutError') throw error;
          if (index === queries.length - 1) {
            const candidates = (await options.allTextContents()).map(text => text.trim()).join(' | ');
            throw new Error(`COSCO 자동완성에서 '${label}'을 찾지 못했습니다. 후보: ${candidates || '(없음)'}`, { cause: error });
          }
          continue;
        }
        if (!await option.isVisible()) await field.click();
        await option.click();
        return;
      }
    };
    const modal = page.locator('.ivu-modal-wrap:visible');
    const reject = page.getByRole('button', { name: 'Reject All', exact: true }).filter({ visible: true });
    const cookieConfirmation = modal.filter({ hasText: /Rejecting all cookie selections/i });
    await page.goto(process.env.COSCO_URL || searchUrl, { waitUntil: 'domcontentloaded', timeout: 45_000 });
    const cookieShown = await reject.first().waitFor({ state: 'visible', timeout: 4_000 }).then(
      () => true,
      error => {
        if (error.name !== 'TimeoutError') throw error;
        return false;
      },
    );
    if (cookieShown) {
      console.log('COSCO 쿠키 배너 처리');
      await reject.first().click();
      const confirmationShown = await cookieConfirmation.waitFor({ state: 'visible', timeout: 4_000 }).then(
        () => true,
        error => {
          if (error.name !== 'TimeoutError') throw error;
          return false;
        },
      );
      if (confirmationShown) {
        await cookieConfirmation.getByRole('button', { name: 'Reject All', exact: true }).click();
        await cookieConfirmation.waitFor({ state: 'hidden' });
      }
      await reject.first().waitFor({ state: 'hidden' });
    }

    const busy = page.getByText(/The website is busy now/i);
    const from = input('COSCO_ORIGIN_INPUT', /Place of Origin|Origin City|Departure City|^From$/i);
    try {
      await from.or(busy).first().waitFor({ state: 'visible' });
    } catch (error) {
      throw new Error('COSCO 검색 입력창을 찾지 못했습니다. 검색 화면 URL을 확인하고 COSCO_URL 또는 COSCO_ORIGIN_INPUT을 설정하세요.', { cause: error });
    }
    if (await busy.isVisible()) throw new Error('COSCO 응답: The website is busy now, please try later.');

    console.log('COSCO 부산 자동완성 선택');
    await city(from, [originLabel, 'Busan'], originLabel);
    console.log(`COSCO 도착지 선택: ${destination}`);
    await city(input('COSCO_DESTINATION_INPUT', /Place of Destination|Destination City|Arrival City|^To$/i), route.queries, route.option);
    const currentPeriod = page.locator('.ivu-select-selected-value:visible');
    await currentPeriod.filter({ hasText: /^\s*Four Weeks\s*$/ }).click();
    await page.locator('li.ivu-select-item:visible').filter({ hasText: /^\s*Three Months\s*$/ }).click();
    await currentPeriod.filter({ hasText: /^\s*Three Months\s*$/ }).waitFor({ state: 'visible' });
    console.log('COSCO 조회 기간: Three Months');

    const search = process.env.COSCO_SEARCH_BUTTON
      ? page.locator(process.env.COSCO_SEARCH_BUTTON)
      : page.getByRole('button', { name: /^(Search|Query)$/i });
    console.log('COSCO 항로 조회');
    await search.click();
    await page.getByText(/Shortest Transit Time:/i).waitFor({ state: 'visible', timeout: 45_000 });
    const transportationPath = page.locator('.filter-cascader');
    if (route.direct) {
      await transportationPath.locator('.ivu-cascader-rel').click();
      await transportationPath.locator('.ivu-cascader-menu-item').filter({ hasText: /^\s*Direct\s*$/i }).click();
      await transportationPath.locator('.filterCascad').filter({ hasText: /^\s*Direct\s*$/i }).waitFor({ state: 'visible' });

      const directRows = page.getByRole('row').filter({ hasText: /Transit\s*\d+\s*Days?\s*Direct/i });
      await directRows.first().waitFor({ state: 'visible' });
      const transshipmentRows = page.getByRole('row').filter({ hasText: /Transit\s*\d+\s*Days?\s*\d+\s*T\/S/i });
      await transshipmentRows.first().waitFor({ state: 'hidden' });
      const bytes = await makeDirectPdf(browser, directRows.filter({ visible: true }));
      console.log(`COSCO Direct 결과 PDF 생성 (${await directRows.count()}건)`);
      return { bytes, extension: 'pdf', filename: `COSCO_${origin}_${destination}_DIRECT_${day}.pdf` };
    }

    await transportationPath.locator('.filterCascad').filter({ hasText: /^\s*All\s*$/i }).waitFor({ state: 'visible' });
    console.log('COSCO Transportation path: All');

    const exportButton = page.locator(process.env.COSCO_EXPORT_BUTTON || '.ivu-icon-ios-download-outline');
    await exportButton.waitFor({ state: 'visible', timeout: 45_000 });
    console.log('COSCO 결과 표시 완료. 다운로드 아이콘 클릭');
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 45_000 }),
      exportButton.click(),
    ]);
    const extension = download.suggestedFilename().match(/\.(pdf|xlsx|xls)$/i)?.[1].toLowerCase();
    if (!extension) throw new Error('COSCO가 .pdf, .xlsx 또는 .xls 파일을 반환하지 않았습니다.');
    const bytes = await readFile(await download.path());
    const { signature } = fileFormats[extension];
    if (!bytes.subarray(0, signature.length / 2).equals(Buffer.from(signature, 'hex'))) {
      throw new Error(`다운로드된 파일의 내용이 .${extension} 형식과 일치하지 않습니다.`);
    }
    const filename = `COSCO_${origin}_${destination}_${day}.${extension}`;
    return { bytes, extension, filename };
  } catch (error) {
    if (page && !page.isClosed()) {
      const dialogs = await page.locator('.ivu-modal-wrap:visible').allTextContents().catch(() => []);
      for (const dialog of dialogs) {
        console.error(`COSCO 팝업: ${dialog.replace(/\s+/g, ' ').trim().slice(0, 500)}`);
      }
    }
    throw error;
  } finally {
    await browser.close();
  }
}

async function attachSchedule({ bytes, extension, filename }) {
  const title = `${day} | COSCO | ${origin} → ${destination}${route.direct ? ' | DIRECT' : ''}`;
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
    선사: { select: { name: 'COSCO' } },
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
  if (!checkNotion && !route) throw new Error('COSCO_DESTINATION을 확인하세요.');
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
  console.log(`COSCO 파일 확인: ${schedule.filename}, ${schedule.bytes.length} bytes`);
  if (fileOnly) {
    await mkdir('cosco-downloads', { recursive: true });
    await writeFile(`cosco-downloads/${schedule.filename}`, schedule.bytes);
    return;
  }
  await attachSchedule(schedule);
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
