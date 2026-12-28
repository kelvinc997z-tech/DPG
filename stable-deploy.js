import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { ContractFactory, JsonRpcProvider, getAddress } from 'ethers'

const require = createRequire(import.meta.url)
let artifacts

async function compile() {
  const { default: solc } = await import('solc')
  const input = {
    language: 'Solidity',
    sources: { 'Stable.sol': { content: readFileSync(new URL('./Stable.sol', import.meta.url), 'utf8') } },
    settings: {
      optimizer: { enabled: true, runs: 200 },
      evmVersion: 'shanghai',
      outputSelection: { 'Stable.sol': { '*': ['abi', 'evm.bytecode.object'] } }
    }
  }
  const output = JSON.parse(solc.compile(JSON.stringify(input), {
    import(path) {
      if (!path.startsWith('@openzeppelin/contracts/') || path.includes('..')) {
        return { error: 'Unexpected Solidity dependency' }
      }
      return { contents: readFileSync(require.resolve(path), 'utf8') }
    }
  }))
  const errors = output.errors?.filter(e => e.severity === 'error') ?? []
  if (errors.length) throw new Error(errors.map(e => e.formattedMessage).join('\n'))
  return output.contracts['Stable.sol']
}

// Unlocked accounts are only used on a loopback Anvil instance.
export async function deployStable(url, address, localPayer) {
  const rpc = new URL(url)
  if (rpc.protocol !== 'http:' || rpc.hostname !== '127.0.0.1') throw new Error('Expected loopback Anvil')
  const merchant = getAddress(address)
  const payer = getAddress(localPayer)
  if (merchant === payer) throw new Error('Merchant and payer must be distinct')
  const provider = new JsonRpcProvider(url, 31337, { batchMaxCount: 1, pollingInterval: 100 })
  try {
    if ((await provider.getNetwork()).chainId !== 31337n) throw new Error('Expected Anvil chain 31337')
    const signer = await provider.getSigner(merchant)
    const contracts = await (artifacts ??= compile())
    async function deploy(name, ...args) {
      const { abi, evm } = contracts[name]
      const instance = await new ContractFactory(abi, evm.bytecode.object, signer).deploy(...args)
      await instance.waitForDeployment()
      return (await instance.getAddress()).toLowerCase()
    }
    const USDT = await deploy('MockStable', 'USDT', payer)
    const USDC = await deploy('MockStable', 'USDC', payer)
    const contract = await deploy('Stable', merchant, USDT, USDC)
    return { contract, tokens: { USDT, USDC } }
  } finally {
    provider.destroy()
  }
}
