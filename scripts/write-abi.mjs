// Copies the parts of the contracts that the website needs. Runs after every compile.
import { readFileSync, writeFileSync } from 'node:fs';

const read = (name) =>
  JSON.parse(readFileSync(new URL(`../artifacts/contracts/${name}.sol/${name}.json`, import.meta.url), 'utf8')).abi;

const text = `// Written by scripts/write-abi.mjs. Do not change it by hand.
export const cardsAbi = ${JSON.stringify(read('LuckyShield'))} as const;
export const usdtAbi = ${JSON.stringify(read('TestUSDT'))} as const;
`;
writeFileSync(new URL('../web/src/abi.ts', import.meta.url), text);
