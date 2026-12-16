/**
 * The parts of the contracts the UI and the server call.
 *
 * Hand-written rather than generated, so neither package has to depend on a Foundry
 * build — and checked against the compiled artifact by `test/abi.test.ts`, which fails if
 * a signature here drifts from the contract.
 */
export const VAULT_ABI = [
  {
    type: 'function',
    name: 'execute',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'target', type: 'address' },
      { name: 'value', type: 'uint256' },
      { name: 'data', type: 'bytes' },
    ],
    outputs: [{ type: 'bytes' }],
  },
  {
    type: 'function',
    name: 'setPolicy',
    stateMutability: 'nonpayable',
    inputs: [
      {
        name: 'p',
        type: 'tuple',
        components: [
          { name: 'version', type: 'uint64' },
          { name: 'maxNativePerCall', type: 'uint256' },
          { name: 'postageStamp', type: 'address' },
          { name: 'postageToken', type: 'address' },
          {
            name: 'calls',
            type: 'tuple[]',
            components: [
              { name: 'target', type: 'address' },
              { name: 'selector', type: 'bytes4' },
            ],
          },
          { name: 'recipients', type: 'address[]' },
          {
            name: 'caps',
            type: 'tuple[]',
            components: [
              { name: 'token', type: 'address' },
              { name: 'perDay', type: 'uint256' },
            ],
          },
          {
            name: 'limits',
            type: 'tuple[]',
            components: [
              { name: 'token', type: 'address' },
              { name: 'who', type: 'address' },
              { name: 'perDay', type: 'uint256' },
            ],
          },
        ],
      },
      { name: 'nonce_', type: 'uint256' },
      { name: 'deadline', type: 'uint256' },
      { name: 'root', type: 'bytes32' },
      { name: 'proof', type: 'bytes32[]' },
      { name: 'sig', type: 'bytes' },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'policyLeaf',
    stateMutability: 'pure',
    inputs: [
      { name: 'chainId', type: 'uint256' },
      { name: 'vault', type: 'address' },
      { name: 'h', type: 'bytes32' },
      { name: 'nonce_', type: 'uint256' },
    ],
    outputs: [{ type: 'bytes32' }],
  },
  {
    type: 'function',
    name: 'setPolicyDigest',
    stateMutability: 'pure',
    inputs: [
      { name: 'root', type: 'bytes32' },
      { name: 'deadline', type: 'uint256' },
    ],
    outputs: [{ type: 'bytes32' }],
  },
  { type: 'error', name: 'NotInRoot', inputs: [{ name: 'leaf', type: 'bytes32' }] },
  {
    type: 'function',
    name: 'setHotKey',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'newHotKey', type: 'address' },
      { name: 'nonce_', type: 'uint256' },
      { name: 'deadline', type: 'uint256' },
      { name: 'sig', type: 'bytes' },
    ],
    outputs: [],
  },
  { type: 'function', name: 'freeze', stateMutability: 'nonpayable', inputs: [], outputs: [] },
  {
    type: 'function',
    name: 'unfreeze',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'nonce_', type: 'uint256' },
      { name: 'deadline', type: 'uint256' },
      { name: 'sig', type: 'bytes' },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'proposeDabao',
    stateMutability: 'nonpayable',
    inputs: [{ name: 'newDabao', type: 'address' }],
    outputs: [],
  },
  { type: 'function', name: 'cancelDabao', stateMutability: 'nonpayable', inputs: [], outputs: [] },
  {
    type: 'function',
    name: 'confirmDabao',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'nonce_', type: 'uint256' },
      { name: 'deadline', type: 'uint256' },
      { name: 'sig', type: 'bytes' },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'withdraw',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'token', type: 'address' },
      { name: 'to', type: 'address' },
      { name: 'amount', type: 'uint256' },
    ],
    outputs: [],
  },
  { type: 'function', name: 'owner', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
  { type: 'function', name: 'dabao', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
  { type: 'function', name: 'hotKey', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
  { type: 'function', name: 'frozen', stateMutability: 'view', inputs: [], outputs: [{ type: 'bool' }] },
  { type: 'function', name: 'nonce', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'epoch', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
  {
    type: 'function',
    name: 'currentPolicyHash',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ type: 'bytes32' }],
  },
  { type: 'function', name: 'today', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
  {
    type: 'function',
    name: 'pendingDabao',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ type: 'address' }],
  },
  {
    type: 'function',
    name: 'pendingDabaoAt',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'replaceDelay',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'remaining',
    stateMutability: 'view',
    inputs: [
      { name: 'token', type: 'address' },
      { name: 'who', type: 'address' },
    ],
    outputs: [
      { name: 'tokenLeft', type: 'uint256' },
      { name: 'addressLeft', type: 'uint256' },
      { name: 'capped', type: 'bool' },
    ],
  },
  {
    type: 'function',
    name: 'dailyCap',
    stateMutability: 'view',
    inputs: [
      { name: 'epoch', type: 'uint256' },
      { name: 'token', type: 'address' },
    ],
    outputs: [{ type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'spentToday',
    stateMutability: 'view',
    inputs: [
      { name: 'token', type: 'address' },
      { name: 'day', type: 'uint256' },
    ],
    outputs: [{ type: 'uint256' }],
  },
  { type: 'function', name: 'domainSeparator', stateMutability: 'view', inputs: [], outputs: [{ type: 'bytes32' }] },
  {
    type: 'function',
    name: 'postageStamp',
    stateMutability: 'view',
    inputs: [{ name: 'epoch', type: 'uint256' }],
    outputs: [{ type: 'address' }],
  },
  {
    type: 'function',
    name: 'postageToken',
    stateMutability: 'view',
    inputs: [{ name: 'epoch', type: 'uint256' }],
    outputs: [{ type: 'address' }],
  },
  // The vault's own errors, so a refusal reads as "DailyCapExceeded" rather than as an
  // undecodable selector. This is the text an operator sees when something is wrong, so
  // it is worth carrying.
  {
    type: 'error',
    name: 'CallNotAllowed',
    inputs: [
      { name: 'target', type: 'address' },
      { name: 'selector', type: 'bytes4' },
    ],
  },
  { type: 'error', name: 'RecipientNotAllowed', inputs: [{ name: 'recipient', type: 'address' }] },
  { type: 'error', name: 'SelectorNotSupported', inputs: [{ name: 'selector', type: 'bytes4' }] },
  {
    type: 'error',
    name: 'NativeValueTooLarge',
    inputs: [
      { name: 'value', type: 'uint256' },
      { name: 'limit', type: 'uint256' },
    ],
  },
  { type: 'error', name: 'NoCapForToken', inputs: [{ name: 'token', type: 'address' }] },
  {
    type: 'error',
    name: 'DailyCapExceeded',
    inputs: [
      { name: 'token', type: 'address' },
      { name: 'wouldBe', type: 'uint256' },
      { name: 'cap', type: 'uint256' },
    ],
  },
  {
    type: 'error',
    name: 'AddressCapExceeded',
    inputs: [
      { name: 'token', type: 'address' },
      { name: 'who', type: 'address' },
      { name: 'wouldBe', type: 'uint256' },
      { name: 'cap', type: 'uint256' },
    ],
  },
  { type: 'error', name: 'NotOwner', inputs: [] },
  { type: 'error', name: 'NotHotKey', inputs: [] },
  { type: 'error', name: 'IsFrozen', inputs: [] },
  { type: 'error', name: 'NotFrozen', inputs: [] },
  { type: 'error', name: 'BadSignature', inputs: [] },
  { type: 'error', name: 'BadNonce', inputs: [{ name: 'expected', type: 'uint256' }] },
  { type: 'error', name: 'Expired', inputs: [] },
  { type: 'error', name: 'ZeroAddress', inputs: [] },
  { type: 'error', name: 'ReentrantCall', inputs: [] },
  { type: 'error', name: 'MalformedCalldata', inputs: [] },
  { type: 'error', name: 'BatchNotOurs', inputs: [{ name: 'batchId', type: 'bytes32' }] },
  { type: 'error', name: 'NoPendingDabao', inputs: [] },
  { type: 'error', name: 'TimelockPending', inputs: [{ name: 'executableAt', type: 'uint256' }] },
  { type: 'error', name: 'CallReverted', inputs: [{ name: 'returndata', type: 'bytes' }] },
  { type: 'error', name: 'TransferFailed', inputs: [] },
  {
    type: 'function',
    name: 'allowedRecipient',
    stateMutability: 'view',
    inputs: [
      { name: 'epoch', type: 'uint256' },
      { name: 'recipient', type: 'address' },
    ],
    outputs: [{ type: 'bool' }],
  },
] as const

export const FACTORY_ABI = [
  {
    type: 'function',
    name: 'deploy',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'owner', type: 'address' },
      { name: 'dabao', type: 'address' },
      { name: 'hotKey', type: 'address' },
      { name: 'replaceDelay', type: 'uint256' },
      { name: 'userSalt', type: 'bytes32' },
    ],
    outputs: [{ type: 'address' }],
  },
  {
    type: 'function',
    name: 'vaultFor',
    stateMutability: 'view',
    inputs: [
      { name: 'owner', type: 'address' },
      { name: 'dabao', type: 'address' },
      { name: 'hotKey', type: 'address' },
      { name: 'replaceDelay', type: 'uint256' },
      { name: 'userSalt', type: 'bytes32' },
    ],
    outputs: [{ type: 'address' }],
  },
] as const

export const ERC20_ABI = [
  {
    type: 'function',
    name: 'transfer',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'to', type: 'address' },
      { name: 'amount', type: 'uint256' },
    ],
    outputs: [{ type: 'bool' }],
  },
  {
    type: 'function',
    name: 'approve',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'spender', type: 'address' },
      { name: 'amount', type: 'uint256' },
    ],
    outputs: [{ type: 'bool' }],
  },
  {
    type: 'function',
    name: 'balanceOf',
    stateMutability: 'view',
    inputs: [{ name: 'who', type: 'address' }],
    outputs: [{ type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'allowance',
    stateMutability: 'view',
    inputs: [
      { name: 'owner', type: 'address' },
      { name: 'spender', type: 'address' },
    ],
    outputs: [{ type: 'uint256' }],
  },
  { type: 'function', name: 'decimals', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint8' }] },
  { type: 'function', name: 'symbol', stateMutability: 'view', inputs: [], outputs: [{ type: 'string' }] },
] as const

export const POSTAGE_ABI = [
  {
    type: 'function',
    name: 'topUp',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'batchId', type: 'bytes32' },
      { name: 'amount', type: 'uint256' },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'batches',
    stateMutability: 'view',
    inputs: [{ name: 'batchId', type: 'bytes32' }],
    outputs: [
      { name: 'owner', type: 'address' },
      { name: 'depth', type: 'uint8' },
      { name: 'bucketDepth', type: 'uint8' },
      { name: 'immutableFlag', type: 'bool' },
      { name: 'normalisedBalance', type: 'uint256' },
      { name: 'lastUpdatedBlockNumber', type: 'uint256' },
    ],
  },
] as const
