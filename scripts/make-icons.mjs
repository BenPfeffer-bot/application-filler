// Renders public/icons/*.svg to the PNG sizes Chrome wants (16/32/48/128). Run after editing the SVGs:
//   node scripts/make-icons.mjs
import { readFileSync } from "node:fs";
import { chromium } from "playwright";

const sizes = [
  [16, "icon-small.svg"],
  [32, "icon.svg"],
  [48, "icon.svg"],
  [128, "icon.svg"],
];
const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
for (const [size, file] of sizes) {
  const svg = readFileSync(`public/icons/${file}`, "utf8").replace("<svg ", `<svg width="${size}" height="${size}" `);
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg}</body></html>`);
  await page.locator("svg").screenshot({ path: `public/icons/icon-${size}.png`, omitBackground: true });
}
await browser.close();
console.error("icons written");
