import puppeteer from 'puppeteer-core';
import { preview } from 'vite';
import { resolve } from 'node:path';
import { access } from 'node:fs/promises';

export function launchBrowser(options = {}) {
  const mac = process.platform === 'darwin';
  return puppeteer.launch({
    executablePath:
      process.env.CHROME ||
      (mac ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/google-chrome'),
    args: ['--enable-gpu', '--ignore-gpu-blocklist', ...(mac ? ['--use-angle=metal'] : [])],
    ...options,
  });
}

/** Run against a standalone build, never a possibly stale dev server or port. */
export async function withBuild(dir, run) {
  const outDir = resolve(dir);
  for (const file of ['index.html', 'tifos/index.json', 'stadiums/teddy/stadium.json'])
    await access(resolve(outDir, file));
  const server = await preview({
    configFile: false,
    logLevel: 'error',
    build: { outDir },
    preview: { host: '127.0.0.1', port: 0 },
  });
  try {
    return await run(server.resolvedUrls.local[0]);
  } finally {
    await server.close();
  }
}

export function watchErrors(page) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (msg) => {
    if (/Shader Error|VALIDATE_STATUS|WebGL: CONTEXT_LOST|GL_INVALID_OPERATION/.test(msg.text()))
      errors.push(msg.text());
  });
  page.on('response', (res) => {
    if (res.status() >= 400 && !res.url().endsWith('/favicon.ico')) errors.push(`${res.status()} ${res.url()}`);
  });
  return errors;
}
