#!/usr/bin/env node
/**
 * Prints the /resume pages to PDF: public/cv.pdf (EN) and public/cv-pt.pdf (PT), and copies them into dist/.
 * Run `npm run cv` (it builds first). The CV comes from content/profile like everything else, so it never drifts
 * from the site, and it never contains a phone number: the script fails if anything phone-like appears.
 */
import { spawn } from 'node:child_process';
import { copyFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';

const PORT = 4322;
const server = spawn(process.execPath, [new URL('../e2e/serve.mjs', import.meta.url).pathname], { stdio: 'ignore' });
// Wait until the server answers instead of guessing how long it takes to start (slow CI runners).
for (let i = 0; !(await fetch(`http://localhost:${PORT}/`).then(() => true, () => false)); i++) {
  if (i === 50) throw new Error(`e2e/serve.mjs did not answer on port ${PORT}`);
  await new Promise((r) => setTimeout(r, 100));
}

// Brazilian numbers in every common spelling: +55…, (DD) 9xxxx-xxxx, 9xxxx-xxxx / 9xxxx xxxx / 9xxxxxxxx, and any
// run of 10–13 digits (area code + number, with or without the 55 country code).
const PHONE = [/\+\s?55[\s().-]*\d{2}/, /\(\d{2,3}\)\s?\d{4,5}[-\s]\d{4}/, /\b9\d{4}[\s.-]?\d{4}\b/, /\b\d{10,13}\b/];
const browser = await chromium.launch({ channel: process.env.CI ? undefined : 'chrome' });
try {
  for (const [path, file] of [['/resume', 'cv.pdf'], ['/pt/resume', 'cv-pt.pdf']]) {
    const page = await browser.newPage();
    await page.emulateMedia({ media: 'print', reducedMotion: 'reduce' });
    const res = await page.goto(`http://localhost:${PORT}${path}`, { waitUntil: 'networkidle' });
    if (!res?.ok()) throw new Error(`${path}: HTTP ${res?.status()}`);
    const text = await page.locator('article.resume').innerText();
    const hit = PHONE.find((re) => re.test(text));
    if (hit) throw new Error(`${path}: phone-like text matched ${hit}; refusing to publish a CV with a phone number`);
    const out = new URL(`../public/${file}`, import.meta.url).pathname;
    await page.pdf({ path: out, format: 'A4', printBackground: true, preferCSSPageSize: true, tagged: true, outline: true });
    await copyFile(out, new URL(`../dist/${file}`, import.meta.url).pathname);
    console.log(`✓ ${file} from ${path}`);
    await page.close();
  }
} finally {
  await browser.close();
  server.kill();
}
