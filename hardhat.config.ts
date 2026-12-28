import hardhatToolboxViem from '@nomicfoundation/hardhat-toolbox-viem';
import { defineConfig } from 'hardhat/config';

const compiler = { version: '0.8.27', settings: { optimizer: { enabled: true, runs: 200 } } };

export default defineConfig({
  plugins: [hardhatToolboxViem],
  // The tests use the same settings as the test network, so they check the same code.
  solidity: { profiles: { default: compiler, production: compiler } },
});
